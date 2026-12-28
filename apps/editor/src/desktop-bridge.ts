import {
  createContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Effect, Option, Redacted, Schema } from "effect";
import {
  fromSheet,
  randomFileName,
  readDesignWithComments,
  writeDesignWithComments,
  type CommentThread,
  type DesignFile,
  type LayerId,
  type LocalFamily,
} from "@draftroom/core";
import { commentStore } from "./comment-store.ts";
import { collab } from "./collab-client.ts";
import type { RoomConfig } from "./collab-config.ts";
import { packTabFiles, unpackTabFiles } from "./desktop-files.ts";
import { desktopKey, desktopPreload, desktopTabId } from "./desktop-access.ts";
import {
  DesktopEvent,
  DesktopRequest,
  DesktopCommand,
  type DesktopFont,
  type IpcCollabContinuationPayload,
  type IpcConfirmPayload,
  type IpcRoomLink,
  type IpcReloadDocumentState,
  type IpcSaveDialogResult,
  type IpcSaveOutcome,
  type IpcShellShortcut,
  type TabFiles,
} from "./desktop-protocol.ts";
import {
  changeDiskCopy,
  changeDiskPath,
  diskCopy,
  otherFilesUnsaved,
  type DiskCopies,
  type DiskCopy,
} from "./disk-copies.ts";
import type { Directory, FileId } from "./file-directory.ts";
import { setLocalFaces } from "./local-faces.ts";
import { saveOpenEdit } from "./open-edit.ts";
import { session } from "./session.ts";
import { clearTabRoomAuth, getTabRoomAuth, saveTabRoomAuth } from "./share-client.ts";

type Command = typeof DesktopCommand.Type;

type Family = typeof LocalFamily.Type;

const parseEvent = Schema.decodeOption(Schema.fromJsonString(DesktopEvent));

const request = DesktopRequest.cases;

const shortcuts = new Map<string, Command>([
  ["n", "New"],
  ["o", "Open"],
  ["s", "Save"],
  ["z", "Undo"],
  ["y", "Redo"],
  ["=", "Zoom In"],
  ["+", "Zoom In"],
  ["-", "Zoom Out"],
  ["0", "Zoom Reset"],
]);

/** Installed families are available only in a connected editor. */
export const DesktopFonts = createContext<readonly Family[]>([]);

export type ReloadLocalFontsResult =
  | { readonly ok: true; readonly count: number }
  | { readonly ok: false; readonly reason: string };

/** Trigger a live local font re-scan when the current runtime supports it without a page reload. */
export const ReloadLocalFonts = createContext<(() => Promise<ReloadLocalFontsResult>) | undefined>(
  undefined,
);

const registeredFonts = new Map<string, FontFace>();

/** Draw with these installed fonts. A font that stays is left alone, so its text does not flash. */
function registerFonts(fonts: readonly (typeof DesktopFont.Type)[]) {
  setLocalFaces(
    fonts.map((font) => ({
      ...font,
      address: 'url("/fonts/' + font.id + '")',
      read: async () => {
        const response = await fetch("/fonts/" + font.id);

        if (!response.ok) throw new Error("Font unavailable");

        return await response.arrayBuffer();
      },
    })),
  );

  for (const font of fonts) {
    if (registeredFonts.has(font.id)) continue;

    const face = new FontFace(font.family, 'url("/fonts/' + font.id + '")', {
      style: font.italic ? "italic" : "normal",
      weight: String(font.weight),
    });

    document.fonts.add(face);
    registeredFonts.set(font.id, face);
  }

  const current = new Set<string>(fonts.map((font) => font.id));

  for (const [id, face] of registeredFonts) {
    if (current.has(id)) continue;
    document.fonts.delete(face);
    registeredFonts.delete(id);
  }
}

type RoomLink = typeof IpcRoomLink.Type;

/** Remember how this tab opened its room, so that restoring the tab gives the same access. */
function rememberRoomAccess(config: RoomConfig) {
  const tabId = desktopTabId();

  if (tabId === undefined) return;
  saveTabRoomAuth(tabId, {
    httpUrl: config.httpUrl,
    roomId: config.roomId,
    ...(config.token !== undefined && { token: config.token }),
    ...(config.tokenKind !== undefined && { tokenKind: config.tokenKind }),
    ...(config.shareToken !== undefined && { shareToken: config.shareToken }),
    ...(config.fromMember !== undefined && { fromMember: config.fromMember }),
  });
}

type EditorActions = {
  step: (forward: boolean) => void;
  stepZoom: (direction: "in" | "out") => void;
  zoom: (factor: number) => void;
  scale: number;
  busy: () => boolean;
  hasSelection: boolean;
  openDashboard: () => void;
  renameSelection: () => void;
  pasteReplace: () => void;
  renameDocument: (name: string) => void;
  /** The open document now belongs to another file. */
  moved: (from: string, to: string) => void;
  onCollabContinuation?: (continuation: typeof IpcCollabContinuationPayload.Type) => void;
  onRoomLink?: (link: RoomLink) => void;
};

async function confirmDialog(options: typeof IpcConfirmPayload.Type): Promise<boolean> {
  if (desktopPreload !== undefined) return await desktopPreload.confirm(options);

  const text =
    options.detail !== undefined ? options.message + "\n\n" + options.detail : options.message;

  return window.confirm(text);
}

function confirmDiscard(): Promise<boolean> {
  return confirmDialog({
    message: "Discard unsaved changes to this document?",
    confirmLabel: "Discard",
    cancelLabel: "Cancel",
  });
}

function desktopSocketPath(): string {
  const tabId = new URLSearchParams(location.search).get("tab");

  if (tabId !== null && tabId.length > 0) return "/desktop?tab=" + encodeURIComponent(tabId);

  return "/desktop";
}

const digitShortcuts = new Map<string, typeof IpcShellShortcut.Type>([
  ["Digit1", "tab-1"],
  ["Digit2", "tab-2"],
  ["Digit3", "tab-3"],
  ["Digit4", "tab-4"],
  ["Digit5", "tab-5"],
  ["Digit6", "tab-6"],
  ["Digit7", "tab-7"],
  ["Digit8", "tab-8"],
  ["Digit9", "tab-9"],
  ["1", "tab-1"],
  ["2", "tab-2"],
  ["3", "tab-3"],
  ["4", "tab-4"],
  ["5", "tab-5"],
  ["6", "tab-6"],
  ["7", "tab-7"],
  ["8", "tab-8"],
  ["9", "tab-9"],
]);

function matchRendererShellShortcut(
  e: KeyboardEvent,
  hasSelection: boolean,
): typeof IpcShellShortcut.Type | undefined {
  const isMac = desktopPreload?.platform === "darwin";
  const primary = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const key = e.key.toLowerCase();

  if (e.ctrlKey && !e.metaKey && !e.altKey && (key === "tab" || e.code === "Tab")) {
    return e.shiftKey ? "previous-tab" : "next-tab";
  }

  if (primary && e.altKey && !e.shiftKey) {
    if (key === "arrowright" || e.code === "ArrowRight") return "next-tab";

    if (key === "arrowleft" || e.code === "ArrowLeft") return "previous-tab";

    return undefined;
  }

  if (!primary || e.altKey) return undefined;

  if (e.shiftKey) {
    if (key === "t" || e.code === "KeyT") return "reopen-closed-tab";

    if (key === "n" || e.code === "KeyN") return "new-window";

    if (key === "w" || e.code === "KeyW") return "close-window";

    if (key === "d" || e.code === "KeyD") return "dashboard";

    if ((key === "r" || e.code === "KeyR") && !hasSelection) return "force-reload";

    return undefined;
  }

  if (key === "t" || e.code === "KeyT") return "new-tab";

  if (key === "w" || e.code === "KeyW") return "close-tab";

  if (key === "l" || e.code === "KeyL") return "copy-link";

  if ((key === "r" || e.code === "KeyR") && !hasSelection) return "reload";

  return digitShortcuts.get(e.code) ?? digitShortcuts.get(key);
}

function openFileId(): FileId {
  return session.get().directory.current.id;
}

const ROOM_IMAGE_WAIT_MS = 5_000;

/** The desktop host waits 400 ms for a snapshot before it reloads the tab. */
const RELOAD_IMAGE_WAIT_MS = 200;

/** Comments with their room images, or without the images that did not load in `waitMs`. */
async function roomThreads(waitMs: number) {
  const threads = commentStore.getThreadsForExport();

  const missingImages = new Set(
    threads.flatMap((thread) =>
      thread.messages.flatMap((message) =>
        message.attachments.flatMap((item) => (item.dataUrl === undefined ? [item.id] : [])),
      ),
    ),
  ).size;

  return await Effect.runPromise(
    Effect.promise(() => commentStore.loadThreadsForExport()).pipe(
      Effect.timeoutOption(waitMs),
      Effect.map(Option.getOrElse(() => ({ threads, missingImages }))),
    ),
  );
}

/**
 * The disk baseline remains independent of undo history and browser autosave. Every file of the
 * dashboard has its own, so Save can never write one file over the copy of another.
 */
export function useDesktop(design: DesignFile, directory: Directory, actions: EditorActions) {
  const collabState = useSyncExternalStore(collab.subscribe, collab.getSnapshot);
  const inRoom = collabState.status !== "local";
  const fileId = directory.current.id;
  const socket = useRef<WebSocket | null>(null);
  const fontRefreshWaiters = useRef<Array<(result: ReloadLocalFontsResult) => void>>([]);
  const pending = useRef<DesignFile | null>(null);
  /** The file that `pending` belongs to. Another one can be open when the disk answers. */
  const pendingFile = useRef(fileId);
  const pendingSaveCopy = useRef(false);
  const pendingMissingImages = useRef(0);
  const leavingRoom = useRef(false);
  const saveInFlight = useRef(false);
  const dialogActive = useRef(false);
  const initialDesign = useRef(design);
  const snapshotSent = useRef(false);
  /** Unreadable files stay with the host, which must not be told that they are gone. */
  const filesUnreadable = useRef(false);
  const filesSent = useRef(false);
  const attachedFile = useRef(fileId);

  const [copies, setCopies] = useState<DiskCopies>(() =>
    changeDiskCopy(new Map(), fileId, { saved: desktopKey ? design : null }),
  );

  const { path, saved, conflict } = diskCopy(copies, fileId);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [recent, setRecent] = useState<readonly string[]>([]);
  const [families, setFamilies] = useState<readonly Family[]>([]);
  const [fontsPending, setFontsPending] = useState(false);
  const pendingComments = useRef(commentStore.getThreadsForExport());
  const comments = useSyncExternalStore(commentStore.subscribe, commentStore.getSnapshot);
  const [activeCollabOrigin, setActiveCollabOrigin] = useState<string | undefined>(undefined);
  const [linksWaiting, setLinksWaiting] = useState(0);
  const [offers, setOffers] = useState<readonly RoomLink[]>([]);
  const offering = useRef(false);

  // Room tabs sync through IndexedDB + the collaboration server; only mark dirty when offline durability failed or a backup awaits download.
  const dirty = inRoom
    ? collabState.storageWarning !== null || collabState.unsyncedBackup !== null
    : saved !== design || comments.unsaved;

  // The other files of the dashboard live only in this tab, so closing it would lose their changes.
  const tabDirty =
    dirty || otherFilesUnsaved(copies, directory, (id) => commentStore.isUnsaved(id));

  /** Record what is on disk for the open file. */
  function setDiskCopy(change: Partial<DiskCopy>) {
    const id = openFileId();
    setCopies((current) => changeDiskCopy(current, id, change));
  }

  /** The other files of the tab, for the host to keep across a reload, a crash or a restart. */
  function captureFiles(): TabFiles | undefined {
    const files = session.get().directory;

    // A page that has just loaded knows nothing yet. The host may have files to give back.
    if (filesUnreadable.current) return undefined;

    if (
      !filesSent.current &&
      files.files.length === 0 &&
      files.folders.length === 0 &&
      files.current.cover === undefined
    )
      return undefined;

    return Option.getOrUndefined(
      packTabFiles(files, copies, {
        threads: (id) => commentStore.getClosedThreads(id),
        unsaved: (id) => commentStore.isUnsaved(id),
      }),
    );
  }

  /** Bring back the files that the tab had before its page was loaded, with the disk copy of the open one. */
  function restoreFiles(
    files: TabFiles | undefined,
    openCopy: DiskCopy,
    threads: readonly CommentThread[],
  ) {
    const opened = files === undefined ? Option.none() : unpackTabFiles(files);

    if (Option.isNone(opened)) {
      if (files !== undefined) {
        filesUnreadable.current = true;
        setError("Could not restore the other files of this tab. Their recovery file was kept.");
      }

      setDiskCopy(openCopy);
      commentStore.loadOpenedFileComments(openFileId(), threads);

      return;
    }

    const { directory: restored, copies: others, comments: closed } = opened.value;
    filesSent.current = true;
    attachedFile.current = restored.current.id;
    session.restoreDirectory(restored);
    setCopies(changeDiskCopy(others, restored.current.id, openCopy));
    commentStore.loadOpenedFileComments(restored.current.id, threads);

    for (const [id, kept] of closed) commentStore.restoreClosedThreads(id, kept);
  }

  function settleSave(outcome: typeof IpcSaveOutcome.Type) {
    if (!saveInFlight.current) return;
    saveInFlight.current = false;
    desktopPreload?.reportSaveResult(outcome);
  }

  function send(message: typeof DesktopRequest.Type): boolean {
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify(message));

      return true;
    }

    setError("Desktop disconnected. Download a copy before closing.");

    return false;
  }

  function command(next: Command) {
    if (!actions.busy()) send(request.Command.make({ command: next }));
  }

  const captureShellShortcut = useEffectEvent((e: KeyboardEvent) => {
    if (desktopPreload === undefined || e.defaultPrevented || e.isComposing || e.key === "Process")
      return;
    const shellAction = matchRendererShellShortcut(e, actions.hasSelection);

    if (shellAction === undefined) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    desktopPreload.sendShortcut(shellAction);
  });

  function shortcut(e: KeyboardEvent) {
    if (e.altKey || !(e.ctrlKey || e.metaKey)) return false;
    const key = e.key.toLowerCase();

    const next =
      e.shiftKey && key === "s"
        ? "Save As"
        : e.shiftKey && key === "z"
          ? "Redo"
          : e.shiftKey && key === "d"
            ? "Dashboard"
            : e.shiftKey
              ? undefined
              : shortcuts.get(key);

    if (!next) return false;
    e.preventDefault();
    command(next);

    return true;
  }

  async function open(target: string) {
    if (!target || pending.current || dialogActive.current) return;

    if (dirty) {
      dialogActive.current = true;

      try {
        if (!(await confirmDiscard())) return;
      } finally {
        dialogActive.current = false;
      }
    }

    pending.current = session.get().design;
    send(request.Open.make({ path: target }));
  }

  function save(target: string, overwrite: boolean) {
    const current = session.get().design;

    const encoded = Effect.runSync(
      Effect.option(writeDesignWithComments(current, commentStore.getThreadsForExport())),
    );

    if (Option.isNone(encoded)) {
      setError("Could not encode this document.");
      settleSave("failed");

      return;
    }

    pending.current = current;
    pendingFile.current = openFileId();
    pendingComments.current = commentStore.getThreadsForExport();
    pendingSaveCopy.current = false;

    const cover = session.get().directory.current.cover ?? null;

    if (!send(request.Save.make({ path: target, source: encoded.value, overwrite, cover }))) {
      pending.current = null;
      settleSave("failed");
    }
  }

  /** The chosen place on disk was meant for the file that was open when the dialog appeared. */
  function otherFileOpened() {
    setError("Another file was opened meanwhile. Nothing was saved.");
    settleSave("failed");
  }

  async function saveCopy(target: string, overwrite: boolean) {
    // Edits the room refused are no longer on the canvas, so the copy must come from the backup.
    const current = collab.getSnapshot().unsyncedBackup?.design ?? session.get().design;
    pending.current = current;
    pendingSaveCopy.current = true;
    const { threads, missingImages } = await roomThreads(ROOM_IMAGE_WAIT_MS);
    pendingMissingImages.current = missingImages;

    // Losing the desktop connection while the images load settles this save as failed.
    if (!saveInFlight.current) return;
    const encoded = Effect.runSync(Effect.option(writeDesignWithComments(current, threads)));

    if (Option.isNone(encoded)) {
      pending.current = null;
      pendingSaveCopy.current = false;
      setError("Could not encode this document.");
      settleSave("failed");

      return;
    }

    if (!send(request.SaveCopy.make({ path: target, source: encoded.value, overwrite }))) {
      pending.current = null;
      pendingSaveCopy.current = false;
      settleSave("failed");
    }
  }

  async function perform(next: Command) {
    // Save and the question about unsaved changes must see an edit that is still open.
    if (next !== "Undo" && next !== "Redo") saveOpenEdit();

    if (next === "Dashboard") {
      actions.openDashboard();

      return;
    }

    if (next === "RenameSelection") {
      actions.renameSelection();

      return;
    }

    if (next === "PasteReplace") {
      actions.pasteReplace();

      return;
    }

    if (next === "Copy Link") {
      if (inRoom) {
        session.reportNotice(
          "Copied link. It opens for people who already have access to this file",
        );
      } else if (diskCopy(copies, openFileId()).path.length > 0) {
        session.reportNotice("Copied file link");
      } else {
        session.reportNotice("Save this file first to copy a link.");
      }

      return;
    }

    if (next === "Save" || next === "Save As") {
      // Reuse the in-flight save's settlement if one is already running.
      if (saveInFlight.current) return;

      if (actions.busy() || pending.current !== null || dialogActive.current) {
        desktopPreload?.reportSaveResult("failed");

        return;
      }

      setError("");
      saveInFlight.current = true;
      const target = openFileId();
      const ownPath = diskCopy(copies, target).path;

      if (!inRoom && next === "Save" && ownPath) {
        save(ownPath, false);

        return;
      }

      if (desktopPreload === undefined) {
        setError("Native file dialogs require the Draftroom desktop app.");
        settleSave("failed");

        return;
      }

      dialogActive.current = true;

      let chosen: typeof IpcSaveDialogResult.Type = {
        path: null,
        overwrite: false,
      };

      try {
        const defaultPath =
          (!inRoom ? ownPath : "") ||
          (session.get().design.name.trim() || "Untitled").replaceAll(/[/\\:*?"<>|]/g, "-") +
            ".draftroom";

        chosen = await desktopPreload.chooseSaveFile(defaultPath);
      } catch {
        settleSave("failed");

        return;
      } finally {
        dialogActive.current = false;
      }

      if (chosen.path !== null) {
        const targetPath = /\.draftroom$/i.test(chosen.path)
          ? chosen.path
          : chosen.path + ".draftroom";

        if (inRoom) await saveCopy(targetPath, chosen.overwrite);
        else if (openFileId() !== target) otherFileOpened();
        else save(targetPath, chosen.overwrite);
      } else {
        settleSave("cancelled");
      }

      return;
    }

    if (actions.busy() || pending.current || dialogActive.current) return;
    setError("");

    switch (next) {
      case "New": {
        if (inRoom) {
          session.reportNotice(
            "Leave the collaborative room before opening, creating, or switching files.",
          );
          break;
        }

        if (dirty) {
          dialogActive.current = true;

          try {
            if (!(await confirmDiscard())) return;
          } finally {
            dialogActive.current = false;
          }
        }

        const blank = fromSheet({ version: 1, name: randomFileName(), layers: [] });
        send(request.Detach.make({}));
        setDiskCopy({ path: "", saved: blank, conflict: false });
        session.loadDesktop(blank);
        session.showCover(new Set([openFileId()]), undefined);
        commentStore.loadOpenedFileComments(session.get().directory.current.id, []);
        break;
      }

      case "Open": {
        if (inRoom) {
          session.reportNotice(
            "Leave the collaborative room before opening, creating, or switching files.",
          );
          break;
        }

        if (desktopPreload === undefined) {
          setError("Native file dialogs require the Draftroom desktop app.");
          break;
        }

        dialogActive.current = true;

        let chosen: string | null = null;

        try {
          if (dirty && !(await confirmDiscard())) return;
          chosen = await desktopPreload.chooseOpenFile(path || undefined);
        } finally {
          dialogActive.current = false;
        }

        if (chosen !== null) {
          pending.current = session.get().design;
          send(request.Open.make({ path: chosen }));
        }

        break;
      }

      case "Undo":
        actions.step(false);
        break;
      case "Redo":
        actions.step(true);
        break;
      case "Zoom In":
        actions.stepZoom("in");
        break;
      case "Zoom Out":
        actions.stepZoom("out");
        break;
      case "Zoom Reset":
        actions.zoom(1 / actions.scale);
        break;
    }
  }

  const receive = useEffectEvent((message: typeof DesktopEvent.Type) => {
    DesktopEvent.match(message, {
      Ready: (next) => {
        setFamilies([...new Set(next.fonts.map((font) => font.family))]);
        setFontsPending(next.fontsPending === true);
        setRecent(next.recent);
        setActiveCollabOrigin(next.activeCollabOrigin);
        setReady(true);
      },
      Fonts: (next) => {
        const nextFamilies = [...new Set(next.fonts.map((font) => font.family))];
        setFamilies(nextFamilies);
        setFontsPending(false);
        const waiters = fontRefreshWaiters.current;
        fontRefreshWaiters.current = [];

        for (const resolve of waiters) resolve({ ok: true, count: nextFamilies.length });
      },
      Restored: (next) => {
        const parsed = Effect.runSync(Effect.option(readDesignWithComments(next.source)));

        if (Option.isNone(parsed)) {
          setError("Could not restore tab document.");

          return;
        }

        pending.current = null;
        setRecent(next.recent);
        setError("");
        restoreFiles(
          next.files,
          {
            path: next.path,
            saved: next.dirty ? null : parsed.value.design,
            conflict: next.conflict,
          },
          parsed.value.comments,
        );
        session.loadDesktop(parsed.value.design);
      },
      RoomRestored: (next) => {
        pending.current = null;
        pendingSaveCopy.current = false;
        setRecent(next.recent);
        setError("");
        restoreFiles(next.files, { path: "", saved: null, conflict: false }, []);
        const tabId = desktopTabId();

        const tabAuth =
          tabId !== undefined
            ? getTabRoomAuth(tabId, next.room.httpOrigin, next.room.roomId)
            : null;

        const roomConfig: RoomConfig = {
          roomId: next.room.roomId,
          httpUrl: next.room.httpOrigin,
          wsUrl: next.room.wsUrl,
          name: next.room.name,
          color: next.room.color,
          ...tabAuth,
        };

        void collab.openRoom(roomConfig);
      },
      ContinuationReady: () => {
        if (desktopPreload === undefined) return;
        const preload = desktopPreload;

        void (async () => {
          const continuation = await preload.takeCollabContinuation();

          if (continuation !== null) actions.onCollabContinuation?.(continuation);
        })();
      },
      Command: ({ command: next }) => {
        void perform(next);
      },
      Opened: (next) => {
        const expected = pending.current;
        pending.current = null;
        const parsed = Effect.runSync(Effect.option(readDesignWithComments(next.source)));

        const applyOpen = async () => {
          if (Option.isNone(parsed)) {
            send(request.Detach.make({}));
            setDiskCopy({ path: "", saved: null });
            setError("Open canceled. Save a copy of your changes.");

            return;
          }

          if (expected !== null && session.get().design !== expected && !(await confirmDiscard())) {
            send(request.Detach.make({}));
            setDiskCopy({ path: "", saved: null });
            setError("Open canceled. Save a copy of your changes.");

            return;
          }

          setDiskCopy({ path: next.path, saved: parsed.value.design, conflict: false });
          setRecent(next.recent);
          setError("");
          session.loadDesktop(parsed.value.design);
          session.showCover(new Set([openFileId()]), next.cover);
          commentStore.loadOpenedFileComments(
            session.get().directory.current.id,
            parsed.value.comments,
          );
        };

        void applyOpen();
      },
      CoverChanged: (next) => {
        const files = session.get().directory;

        const ids = [files.current, ...files.files].flatMap(({ id }) =>
          diskCopy(copies, id).path === next.path ? [id] : [],
        );

        if (ids.length > 0) session.showCover(new Set(ids), next.cover ?? undefined);
      },
      Exists: (next) => {
        const wasCopy = pendingSaveCopy.current;
        pending.current = null;
        pendingSaveCopy.current = false;

        const askOverwrite = async () => {
          try {
            const accepted = await confirmDialog({
              message: "Replace the existing document?",
              detail: next.path,
              confirmLabel: "Replace",
              cancelLabel: "Cancel",
            });

            if (accepted) {
              if (wasCopy) await saveCopy(next.path, true);
              else if (openFileId() !== pendingFile.current) otherFileOpened();
              else save(next.path, true);
            } else settleSave("cancelled");
          } catch {
            settleSave("failed");
          }
        };

        void askOverwrite();
      },
      Saved: (next) => {
        const id = pendingFile.current;
        const from = diskCopy(copies, id).path;

        const written = changeDiskCopy(copies, id, {
          path: next.path,
          saved: pending.current,
          conflict: false,
        });

        pending.current = null;
        pendingSaveCopy.current = false;
        session.clearMessage();
        commentStore.markSaved(id, pendingComments.current);
        const latest = session.get();

        const openDirty =
          diskCopy(written, openFileId()).saved !== latest.design ||
          commentStore.isUnsaved(openFileId());

        const othersDirty = otherFilesUnsaved(written, latest.directory, (file) =>
          commentStore.isUnsaved(file),
        );

        send(request.Dirty.make({ dirty: openDirty || othersDirty }));
        setCopies(written);

        if (next.path !== from) actions.moved(from, next.path);
        setRecent(next.recent);

        if (openDirty) settleSave("dirty");
        else settleSave(othersDirty ? "other-files" : "saved");
      },
      SavedCopy: (next) => {
        const backup = collab.getSnapshot().unsyncedBackup;
        const savedBackup = backup !== null && backup.design === pending.current;
        pending.current = null;
        pendingSaveCopy.current = false;
        setRecent(next.recent);

        if (savedBackup) collab.clearUnsyncedBackup();
        const missing = pendingMissingImages.current;

        session.reportNotice(
          (savedBackup ? "Saved copy with your unsynced edits" : "Saved copy") +
            (missing === 0
              ? ""
              : ", but " +
                String(missing) +
                (missing === 1 ? " comment image" : " comment images") +
                " could not be loaded from the server"),
        );

        const othersDirty = otherFilesUnsaved(copies, session.get().directory, (file) =>
          commentStore.isUnsaved(file),
        );

        settleSave(othersDirty ? "other-files" : "saved");
      },
      Changed: (next) => {
        setCopies((current) => changeDiskPath(current, next.path, { conflict: true }));
      },
      SaveConflict: (next) => {
        pending.current = null;
        pendingSaveCopy.current = false;
        setCopies((current) => changeDiskPath(current, next.path, { conflict: true }));
        settleSave("failed");
      },
      Warning: (next) => setError(next.message),
      Kept: (next) => {
        setCopies((current) =>
          changeDiskPath(current, next.path, { saved: null, conflict: false }),
        );
        setError("");
      },
      Error: (next) => {
        pending.current = null;
        pendingSaveCopy.current = false;
        setError(next.message);
        settleSave("failed");
      },
    });
  });

  const nativeCommand = useEffectEvent((detail: string) => {
    const item = Schema.decodeUnknownOption(DesktopCommand)(detail);

    if (Option.isSome(item)) void perform(item.value);
  });

  const nativeRename = useEffectEvent((nextName: string) => {
    actions.renameDocument(nextName);
  });

  const nativeRoomLinkWaiting = useEffectEvent(() => setLinksWaiting((count) => count + 1));

  const takeRoomLinks = useEffectEvent(async () => {
    const links = (await desktopPreload?.takeRoomLinks()) ?? [];
    const here = links.filter((link) => link.roomId === collab.getSnapshot().roomId);
    const target = here.findLast((link) => link.pageId !== undefined || link.layerId !== undefined);

    if (target !== undefined) actions.onRoomLink?.(target);

    if (here.length > 0) setOffers((current) => [...current, ...here]);
  });

  /** One at a time, because each link is compared with the access that the last one gave. */
  const offerNextLink = useEffectEvent(async () => {
    const [link] = offers;

    if (link === undefined || offering.current) return;
    offering.current = true;

    try {
      const changed = await collab.offerLink({
        ...(link.token !== undefined && { token: Redacted.make(link.token) }),
        ...(link.fromMember !== undefined && { fromMember: link.fromMember }),
      });

      if (changed !== null) rememberRoomAccess(changed);
    } finally {
      offering.current = false;
      setOffers((current) => current.filter((item) => item !== link));
    }
  });

  const handlePrepareReload = useEffectEvent((requestId: string) => {
    if (desktopPreload === undefined) return;
    saveOpenEdit();

    void (async () => {
      if (collab.isCollaborative()) {
        await collab.flushStorage();
      }

      const { threads } = await roomThreads(RELOAD_IMAGE_WAIT_MS);
      const current = session.get().design;
      const encoded = Effect.runSync(Effect.option(writeDesignWithComments(current, threads)));

      if (Option.isNone(encoded)) return;
      const files = captureFiles();
      desktopPreload.sendSnapshot({
        requestId,
        path: collab.isCollaborative() ? "" : path,
        source: encoded.value,
        dirty,
        conflict: collab.isCollaborative() ? false : conflict,
        ...(files !== undefined && { files }),
      });
    })();
  });

  useEffect(() => {
    if (!desktopKey) return undefined;

    const ws = new WebSocket(
      "ws://" + location.host + desktopSocketPath(),
      Redacted.value(desktopKey),
    );

    socket.current = ws;
    let last = "";

    function bounds() {
      if (desktopPreload !== undefined) return;

      if (ws.readyState !== WebSocket.OPEN || window.outerWidth <= 0 || window.outerHeight <= 0)
        return;

      const data = JSON.stringify(
        request.Bounds.make({
          bounds: {
            x: window.screenX,
            y: window.screenY,
            width: window.outerWidth,
            height: window.outerHeight,
          },
        }),
      );

      if (data !== last) ws.send(data);
      last = data;
    }

    ws.addEventListener("message", (event: MessageEvent<string>) => {
      const parsed = parseEvent(event.data);

      if (Option.isNone(parsed)) return ws.close();

      if (DesktopEvent.guards.Ready(parsed.value) || DesktopEvent.guards.Fonts(parsed.value)) {
        registerFonts(parsed.value.fonts);

        if (DesktopEvent.guards.Ready(parsed.value)) bounds();
      }

      receive(parsed.value);
    });

    function disconnected() {
      setReady(false);
      setError("Desktop disconnected. Download a copy before closing.");
      settleSave("failed");
      const waiters = fontRefreshWaiters.current;
      fontRefreshWaiters.current = [];

      for (const resolve of waiters) {
        resolve({
          ok: false,
          reason: "Desktop host disconnected. Restart Draftroom to reload fonts.",
        });
      }
    }

    ws.addEventListener("close", disconnected);
    const timer = window.setInterval(bounds, 500);
    window.addEventListener("pagehide", bounds);
    window.addEventListener("keydown", captureShellShortcut, true);
    const unsubscribeCommand = desktopPreload?.onCommand(nativeCommand);
    const unsubscribeRename = desktopPreload?.onRenameDocument(nativeRename);
    const unsubscribePrepareReload = desktopPreload?.onPrepareReload(handlePrepareReload);
    const unsubscribeRoomLinks = desktopPreload?.onRoomLinkWaiting(nativeRoomLinkWaiting);

    return () => {
      window.removeEventListener("keydown", captureShellShortcut, true);
      unsubscribeRoomLinks?.();
      unsubscribePrepareReload?.();
      unsubscribeRename?.();
      unsubscribeCommand?.();
      window.removeEventListener("pagehide", bounds);
      window.clearInterval(timer);
      registerFonts([]);
      ws.removeEventListener("close", disconnected);
      ws.close();
    };
  }, []);

  const attach = useEffectEvent(() => {
    if (!desktopKey || inRoom || attachedFile.current === fileId) return;
    attachedFile.current = fileId;
    send(request.Attach.make({ path }));
  });

  // The host watches the copy on disk of the open file only.
  useEffect(() => attach(), [fileId]);

  useEffect(() => {
    if (!desktopKey) return undefined;

    if (ready) send(request.Dirty.make({ dirty: tabDirty }));
    document.title = (tabDirty ? "• " : "") + design.name + " — Draftroom";

    desktopPreload?.reportTabState({
      title: design.name,
      path,
      dirty: tabDirty,
      openFileDirty: dirty,
      hasSelection: actions.hasSelection,
    });

    if (!tabDirty || desktopPreload !== undefined) return undefined;

    function protect(event: BeforeUnloadEvent) {
      event.preventDefault();
    }

    window.addEventListener("beforeunload", protect);

    return () => window.removeEventListener("beforeunload", protect);
    // The host forgets unsaved work when it opens or closes a copy on disk, so tell it again.
  }, [tabDirty, dirty, saved, ready, design.name, path, actions.hasSelection]);

  const pushFiles = useEffectEvent(() => {
    const files = captureFiles();

    if (files === undefined) return;
    filesSent.current = true;
    send(request.Files.make({ files }));
  });

  const { current: openFile, files: otherFiles, folders } = directory;

  // Before the snapshot, which belongs to the file that is open in this list.
  useEffect(() => {
    if (!desktopKey || !ready) return undefined;
    const timer = window.setTimeout(() => pushFiles(), 120);

    return () => window.clearTimeout(timer);
  }, [ready, openFile.id, openFile.folder, openFile.cover, otherFiles, folders, copies]);

  useEffect(() => {
    if (!desktopKey || !ready || inRoom) return undefined;

    if (
      !snapshotSent.current &&
      design === initialDesign.current &&
      path.length === 0 &&
      !dirty &&
      !conflict
    ) {
      return undefined;
    }

    snapshotSent.current = true;

    const pushSnapshot = () => {
      const encoded = Effect.runSync(
        Effect.option(writeDesignWithComments(design, commentStore.getThreadsForExport())),
      );

      if (Option.isNone(encoded)) return;
      send(
        request.Snapshot.make({ path, source: encoded.value, dirty, conflict, location: openFile }),
      );
    };

    const timer = window.setTimeout(pushSnapshot, 120);

    return () => window.clearTimeout(timer);
    // The host can have noted a finished save for the wrong file, so any change on disk counts.
  }, [design, comments.threads, path, dirty, conflict, ready, inRoom, copies, openFile]);

  // The desktop app keeps the links to this room until the room can use them.
  const { roomId, documentLoaded, connected } = collabState;
  const refused = collabState.accessError !== null;

  useEffect(() => {
    if (roomId !== null && (documentLoaded || refused)) void takeRoomLinks();
  }, [roomId, documentLoaded, refused, linksWaiting]);

  useEffect(() => {
    if (offers.length > 0 && (connected || refused)) void offerNextLink();
  }, [offers, connected, refused]);

  useEffect(() => setOffers([]), [roomId]);

  useEffect(() => {
    if (!desktopKey || !ready || !inRoom) return;

    if (collabState.roomId === null || collabState.httpUrl === null || collabState.wsUrl === null) {
      return;
    }

    desktopPreload?.reportRoomState({
      room: {
        roomId: collabState.roomId,
        httpOrigin: collabState.httpUrl,
        wsUrl: collabState.wsUrl,
        title: design.name,
        name: collabState.name,
        color: collabState.color,
      },
      loaded: documentLoaded,
    });
  }, [
    ready,
    inRoom,
    collabState.roomId,
    collabState.httpUrl,
    collabState.wsUrl,
    collabState.name,
    collabState.color,
    design.name,
    documentLoaded,
  ]);

  if (!desktopKey) return null;

  function captureReloadDocument(): typeof IpcReloadDocumentState.Type | undefined {
    const current = session.get().design;

    const encoded = Effect.runSync(
      Effect.option(writeDesignWithComments(current, commentStore.getThreadsForExport())),
    );

    if (Option.isNone(encoded)) return undefined;
    const history = session.exportDesktopHistory();
    const files = captureFiles();

    return {
      path: inRoom ? "" : path,
      source: encoded.value,
      dirty,
      conflict: inRoom ? false : conflict,
      ...(files !== undefined && { files }),
      past: [...history.past],
      future: [...history.future],
    };
  }

  function enterRoom(config: RoomConfig) {
    if (ready) send(request.Detach.make({}));
    pending.current = null;
    pendingSaveCopy.current = false;
    setDiskCopy({ path: "", saved: null, conflict: false });
    setError("");

    rememberRoomAccess(config);

    desktopPreload?.reportRoomState({
      room: {
        roomId: config.roomId,
        httpOrigin: config.httpUrl,
        wsUrl: config.wsUrl,
        title: session.get().design.name,
        name: config.name,
        color: config.color,
      },
    });
  }

  async function leaveRoom() {
    if (leavingRoom.current) return;
    leavingRoom.current = true;
    const room = collab.getSnapshot();

    // Edits the room refused are no longer on the canvas, so leaving would lose them.
    if (
      room.unsyncedBackup !== null &&
      !(await confirmDialog({
        message: "Leave this room without your unsynced edits?",
        detail: "The room refused them. Save a copy first to keep them.",
        confirmLabel: "Leave",
        cancelLabel: "Cancel",
      }))
    ) {
      leavingRoom.current = false;

      return;
    }

    // The local copy is then the only place with these edits, until the room is joined again.
    const localDirty = room.pendingCount > 0 || room.storageWarning !== null;

    // Leaving reloads the tab as a local file, so its comments and their images go with it.
    const { threads } = await roomThreads(ROOM_IMAGE_WAIT_MS);
    leavingRoom.current = false;
    const tabId = desktopTabId();

    if (tabId !== undefined) clearTabRoomAuth(tabId);
    const current = session.get().design;
    const encoded = Effect.runSync(Effect.option(writeDesignWithComments(current, threads)));
    collab.leaveRoom();
    session.leaveRoomInDesktop();
    setDiskCopy({ path: "", saved: localDirty ? null : current, conflict: false });

    desktopPreload?.reportRoomState({
      room: null,
      ...(Option.isSome(encoded) && { localSource: encoded.value }),
      localDirty,
      reloadToTightenCsp: activeCollabOrigin !== undefined,
    });
  }

  function releaseUnusedCollabOrigin() {
    if (collab.isCollaborative() || activeCollabOrigin === undefined) return;
    desktopPreload?.reportRoomState({ room: null, reloadToTightenCsp: false });
  }

  function refreshFonts(): Promise<ReloadLocalFontsResult> {
    if (!desktopKey || socket.current?.readyState !== WebSocket.OPEN) {
      return Promise.resolve({
        ok: false,
        reason: "Desktop host unavailable. Restart Draftroom to reload fonts.",
      });
    }

    return new Promise((resolve) => {
      fontRefreshWaiters.current.push(resolve);
      send(request.RefreshFonts.make({}));
    });
  }

  return {
    ready,
    dirty,
    path,
    recent,
    families,
    fontsPending,
    refreshFonts,
    error,
    conflict,
    activeCollabOrigin,
    command,
    shortcut,
    open: (target: string) => {
      void open(target);
    },
    keep: () => send(request.Keep.make({ path })),
    dismiss: () => setError(""),
    /** Keep the chosen thumbnail with the file on disk. Without one, it goes with the first save. */
    chooseCover: (id: FileId, cover: LayerId) => {
      const target = inRoom && id === openFileId() ? "" : diskCopy(copies, id).path;

      if (target !== "") send(request.Cover.make({ path: target, cover }));
    },
    captureReloadDocument,
    enterRoom,
    leaveRoom: () => {
      void leaveRoom();
    },
    releaseUnusedCollabOrigin,
  };
}
