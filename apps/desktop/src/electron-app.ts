import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  session,
  shell,
  safeStorage,
  WebContentsView,
  type Rectangle,
  type WebContents,
} from "electron";
import { Effect, Exit, Option, Predicate, Redacted, Result, Schema, Scope } from "effect";
import type { RoomId } from "@draftroom/core";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildDesktopRoomLink,
  DESKTOP_LINK_SCHEME,
  parseDesktopLink,
  toInviteFragment,
  toRoomFragment,
  type DesktopRoomLink,
} from "@draftroom/editor/desktop-link";
import {
  desktopIpcChannels,
  IpcCollabContinuationAction,
  IpcPrepareCollabServerResult,
  IpcShellActionPayload,
  WindowBounds,
  type DesktopCommand,
  type IpcCollabContinuationPayload,
  type IpcHistorySnapshotEntry,
  type IpcRoomLinks,
  type IpcSaveOutcome,
} from "@draftroom/editor/desktop-protocol";
import {
  parseCollabServerOrigin,
  parseCollabWsUrl,
  type CollabHttpOrigin,
  type PersistedRoomTab,
} from "./collab-servers.ts";
import { electronDialogs, type DialogProvider } from "./dialogs.ts";
import { nextExportPath, startExportBatch, type ExportBatch } from "./export-batch.ts";
import { startDesktop } from "./host.ts";
import {
  decodeCommandPayload,
  decodeConfirmPayload,
  decodeDialogPathPayload,
  decodeExportFinished,
  decodeOpenExternalPayload,
  decodePrepareCollabServerPayload,
  decodePrintPdfPayload,
  decodeRemoveCollabServerPayload,
  decodeRoomStatePayload,
  decodeSaveResultPayload,
  decodeShellActionPayload,
  decodeShellShortcutPayload,
  decodeSnapshotPayload,
  decodeTabStatePayload,
  ensureDraftroomExtension,
  extractLaunchTargets,
  navigationDecision,
} from "./ipc.ts";
import {
  createLinkQueue,
  createRecentRefusals,
  MAX_WAITING_LINKS,
  type LinkOutcome,
} from "./link-queue.ts";
import { installApplicationMenu } from "./menu.ts";
import {
  buildTabContextMenuItems,
  toElectronContextMenuTemplate,
  type TabContextMenuItem,
} from "./menu-template.ts";
import { printPdfPages } from "./pdf-print.ts";
import type { ArtworkEncryption } from "./artwork-key.ts";
import { handleMcpSetupIpc, unauthorizedMcpSetupResponse } from "./mcp-setup-ipc.ts";
import { detectNodeBinary, detectPackagedAppBinary, installRelayCli } from "./relay-install.ts";
import { holdsUnsavedWork, type RecoveryRecord, type RecoveryScan } from "./recovery.ts";
import { TAB_BAR_HEIGHT } from "./shell-html.ts";
import {
  adjacentTabId,
  ipcShortcutToAction,
  matchShellShortcut,
  nextActiveTabAfterClose,
  pushClosedTab,
  reorderTabIds,
  tabIdForDigit,
  targetTabIdsForClose,
  type ClosedTabRecord,
  type ShellShortcutAction,
  type TabCloseScope,
} from "./tabs.ts";

export type ElectronAppOptions = {
  readonly profileDirectory?: string;
  readonly editorDist?: string;
  readonly dialogs?: DialogProvider;
  readonly openExternal?: (url: string) => Promise<void>;
  readonly popupMenu?: (win: BrowserWindow, items: readonly TabContextMenuItem[]) => void;
  readonly artworkEncryption?: ArtworkEncryption;
  readonly figmaBaseUrl?: string;
};

type SaveOutcome = typeof IpcSaveOutcome.Type;

type StoredContinuationAction =
  | {
      readonly kind: "upload";
      readonly httpUrl: string;
      readonly wsUrl: string;
      readonly ownerName: string;
      readonly ownerEmail: string;
      readonly linkAccess: "team" | "anyone";
      readonly adminToken?: Redacted.Redacted;
    }
  | {
      readonly kind: "join";
      readonly rawLink: Redacted.Redacted;
    }
  | {
      readonly kind: "invite";
      readonly rawLink: Redacted.Redacted;
    };

type StoredContinuation = {
  readonly past: readonly (typeof IpcHistorySnapshotEntry.Type)[];
  readonly future: readonly (typeof IpcHistorySnapshotEntry.Type)[];
  readonly action: StoredContinuationAction;
};

type PendingRoomTarget = {
  readonly roomId: RoomId;
  readonly httpOrigin: CollabHttpOrigin;
};

type TabEntry = {
  readonly id: string;
  webContentsId: number;
  view: WebContentsView;
  window: DesktopWindow;
  title: string;
  path: string;
  room: PersistedRoomTab | null;
  pendingRoom: PendingRoomTarget | null;
  /** Links to this tab's room, kept until the editor can use them. */
  links: readonly DesktopRoomLink[];
  /** When a link opened this tab, until the tab shows a file. */
  linkOpenedAt: number | null;
  /** Whether any file of the tab holds unsaved work. */
  dirty: boolean;
  openFileDirty: boolean;
  dirtyRevision: number;
  hasSelection: boolean;
  readonly saveWaiters: Set<(outcome: SaveOutcome) => void>;
};

type DesktopWindow = {
  readonly win: BrowserWindow;
  tabs: TabEntry[];
  activeTabId: string;
  forceClose: boolean;
  closingPrompt: boolean;
  saveTimer: ReturnType<typeof setTimeout> | undefined;
};

/** After this time, a tab that never showed its file no longer holds back new links. */
const LINK_TAB_WAIT_MS = 30_000;

const shortcutsHelpDetail = [
  "Cmd/Ctrl+N — New File",
  "Cmd/Ctrl+T — New Tab",
  "Cmd/Ctrl+W — Close Tab",
  "Cmd/Ctrl+Shift+T — Reopen Closed Tab",
  "Ctrl+Tab / Ctrl+Shift+Tab — Next / Previous Tab",
  "Cmd/Ctrl+Option+Right / Left — Next / Previous Tab",
  "Cmd/Ctrl+1..8 / Cmd/Ctrl+9 — Switch to Tab / Last Tab",
  "Cmd/Ctrl+Shift+N — New Window",
  "Cmd/Ctrl+Shift+W — Close Window",
  "Cmd/Ctrl+Shift+D — Dashboard",
  "Cmd/Ctrl+L — Copy File Link",
  "Cmd/Ctrl+R — Reload (Renames selected layer)",
  "Cmd/Ctrl+Shift+R — Force Reload (Paste to replace when selected)",
].join("\n");

function resolveProfileDirectory(override?: string): string {
  const fromEnv = process.env.DRAFTROOM_PROFILE;

  const target =
    override ??
    (fromEnv !== undefined && fromEnv.length > 0 ? fromEnv : join(homedir(), ".draftroom"));

  return resolve(target);
}

function resolveEditorDist(override?: string): string {
  if (override !== undefined) return resolve(override);

  if (app.isPackaged) return join(process.resourcesPath, "editor");

  return resolve(import.meta.dirname, "../../editor/dist");
}

function parseBounds(bounds: Rectangle): typeof WindowBounds.Type | undefined {
  return Option.getOrUndefined(
    Schema.decodeOption(WindowBounds)({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    }),
  );
}

function tabLink(tab: TabEntry): string | undefined {
  if (tab.room !== null) {
    return buildDesktopRoomLink({ roomId: tab.room.roomId, wsUrl: tab.room.wsUrl });
  }

  return tab.path.length > 0 ? pathToFileURL(tab.path).href : undefined;
}

function toIpcRoomLink(link: DesktopRoomLink): (typeof IpcRoomLinks.Type)[number] {
  return {
    roomId: link.roomId,
    ...(link.token !== undefined && { token: Redacted.value(link.token) }),
    ...(link.fromMember !== undefined && { fromMember: link.fromMember }),
    ...(link.pageId !== undefined && { pageId: link.pageId }),
    ...(link.layerId !== undefined && { layerId: link.layerId }),
  };
}

function makeTabView(): WebContentsView {
  return new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      preload: join(import.meta.dirname, "preload.cjs"),
    },
  });
}

/** Boot the multi-tab, multi-window Electron shell around the loopback desktop host. */
export async function startElectronApp(options: ElectronAppOptions = {}): Promise<void> {
  const profileDirectory = resolveProfileDirectory(options.profileDirectory);
  const editorDist = resolveEditorDist(options.editorDist);
  const dialogs = options.dialogs ?? electronDialogs();
  const openExternal = options.openExternal ?? ((url: string) => shell.openExternal(url));

  const popupMenu =
    options.popupMenu ??
    ((win: BrowserWindow, items: readonly TabContextMenuItem[]) => {
      Menu.buildFromTemplate(toElectronContextMenuTemplate(items)).popup({ window: win });
    });

  // Keep Chromium profile data and single-instance lock scoped to the Draftroom profile directory.
  app.setPath("userData", join(profileDirectory, "electron"));

  const gotSingleInstanceLock = app.requestSingleInstanceLock();

  if (!gotSingleInstanceLock) {
    app.exit(0);

    return;
  }

  const initialTargets = extractLaunchTargets(process.argv, process.cwd());
  const pendingOpenPaths: string[] = [...initialTargets.paths];
  const pendingOpenUrls: string[] = [...initialTargets.urls];
  let handleExternalOpen: ((paths: readonly string[]) => void) | undefined;
  let handleExternalUrls: ((urls: readonly string[]) => void) | undefined;

  // Register macOS open-file and open-url before app.whenReady so launch-time opens are captured.
  app.on("open-file", (event, filePath) => {
    event.preventDefault();

    if (!/\.draftroom$/i.test(filePath) || filePath.includes("\0")) return;

    if (handleExternalOpen !== undefined) handleExternalOpen([filePath]);
    else if (!pendingOpenPaths.includes(filePath)) pendingOpenPaths.push(filePath);
  });

  app.on("open-url", (event, url) => {
    event.preventDefault();

    if (handleExternalUrls !== undefined) handleExternalUrls([url]);
    else if (!pendingOpenUrls.includes(url)) pendingOpenUrls.push(url);
  });

  app.on("second-instance", (_event, argv, workingDirectory) => {
    const incoming = extractLaunchTargets(argv, workingDirectory);

    if (handleExternalOpen !== undefined && handleExternalUrls !== undefined) {
      if (incoming.paths.length > 0 || incoming.urls.length === 0) {
        handleExternalOpen(incoming.paths);
      }

      if (incoming.urls.length > 0) {
        handleExternalUrls(incoming.urls);
      }
    } else {
      for (const filePath of incoming.paths) {
        if (!pendingOpenPaths.includes(filePath)) pendingOpenPaths.push(filePath);
      }

      for (const url of incoming.urls) {
        if (!pendingOpenUrls.includes(url)) pendingOpenUrls.push(url);
      }
    }
  });

  await app.whenReady();

  // Register the draftroom:// scheme with the OS only in packaged builds, never in dev or tests.
  if (app.isPackaged) {
    app.setAsDefaultProtocolClient(DESKTOP_LINK_SCHEME);
  }

  const scope = Scope.makeUnsafe();
  const windows = new Set<DesktopWindow>();

  function findTabById(tabId: string): TabEntry | undefined {
    for (const dw of windows) {
      const match = dw.tabs.find((item) => item.id === tabId);

      if (match !== undefined) return match;
    }

    return undefined;
  }

  const relayBundleSource = app.isPackaged
    ? join(process.resourcesPath, "mcp-relay.mjs")
    : join(import.meta.dirname, "mcp-relay.mjs");

  const nodeBinary = await detectNodeBinary();
  const appBinary = detectPackagedAppBinary(app.isPackaged);

  const installedRelayCli = await Effect.runPromise(
    installRelayCli({
      profileDirectory,
      relayBundleSource,
      nodeBinary,
      appBinary,
    }).pipe(
      Effect.match({
        onFailure: () => undefined,
        onSuccess: (result) => result.cliPath,
      }),
    ),
  );

  const host = await Effect.runPromise(
    Scope.provide(
      startDesktop(profileDirectory, editorDist, {
        artworkEncryption: options.artworkEncryption ?? safeStorage,
        ...(options.figmaBaseUrl !== undefined && { figmaBaseUrl: options.figmaBaseUrl }),
        relayCliPath: installedRelayCli,
        onTabDirtyChange: (tabId, nextDirty) => {
          const tab = findTabById(tabId);

          if (tab === undefined) return;
          tab.dirty = nextDirty;

          if (nextDirty) tab.dirtyRevision += 1;
          pushShellState(tab.window);
        },
      }),
      scope,
    ),
  );

  const tabsByWebContentsId = new Map<number, TabEntry>();
  const exportBatches = new WeakMap<Electron.WebContents, ExportBatch>();
  const windowsByWebContentsId = new Map<number, DesktopWindow>();
  const pendingReloadFlushes = new Map<string, () => void>();
  const pendingContinuations = new Map<string, StoredContinuation>();
  let closedTabs: readonly ClosedTabRecord[] = [];
  let lastFocusedWindow: DesktopWindow | undefined;
  let closed = false;
  let closingHost = false;
  let quitState: "idle" | "prompting" | "confirmed" = "idle";
  let pendingBoundsSave: Promise<void> = Promise.resolve();

  function queueBoundsSave(next: typeof WindowBounds.Type): Promise<void> {
    const previous = pendingBoundsSave;

    const run = async () => {
      await previous;
      await Effect.runPromise(
        host.moveBounds(next).pipe(Effect.catchTag("DiskError", () => Effect.void)),
      );
    };

    pendingBoundsSave = run();

    return pendingBoundsSave;
  }

  function focusWindow(dw: DesktopWindow) {
    if (dw.win.isDestroyed()) return;

    if (dw.win.isMinimized()) dw.win.restore();
    dw.win.show();
    dw.win.focus();
  }

  function resolveTabSaveWaiters(tab: TabEntry, outcome: SaveOutcome) {
    for (const resolveWaiter of tab.saveWaiters) resolveWaiter(outcome);
    tab.saveWaiters.clear();
  }

  function focusedDesktopWindow(): DesktopWindow | undefined {
    const focused = BrowserWindow.getFocusedWindow();

    if (focused !== null) {
      const match = windowsByWebContentsId.get(focused.webContents.id);

      if (match !== undefined) return match;
    }

    if (lastFocusedWindow !== undefined && !lastFocusedWindow.win.isDestroyed()) {
      return lastFocusedWindow;
    }

    return Array.from(windows)[0];
  }

  function activeTabOf(dw: DesktopWindow | undefined): TabEntry | undefined {
    if (dw === undefined) return undefined;

    return dw.tabs.find((item) => item.id === dw.activeTabId) ?? dw.tabs[0];
  }

  function layoutWindow(dw: DesktopWindow) {
    if (dw.win.isDestroyed()) return;
    const { width, height } = dw.win.getContentBounds();
    const contentWidth = Math.max(1, width);
    const contentHeight = Math.max(1, height - TAB_BAR_HEIGHT);

    for (const tab of dw.tabs) {
      tab.view.setBounds({
        x: 0,
        y: TAB_BAR_HEIGHT,
        width: contentWidth,
        height: contentHeight,
      });
      tab.view.setVisible(tab.id === dw.activeTabId);
    }
  }

  function syncRelayActiveTab() {
    host.setActiveTab(activeTabOf(focusedDesktopWindow())?.id ?? null);
  }

  function pushShellState(dw: DesktopWindow) {
    if (dw.win.isDestroyed()) return;

    const active = activeTabOf(dw);
    const title = active !== undefined ? (active.dirty ? "• " : "") + active.title : "Draftroom";
    dw.win.setTitle(title + " — Draftroom");

    dw.win.webContents.send(desktopIpcChannels.shellState, {
      tabs: dw.tabs.map((tab) => ({
        id: tab.id,
        title: tab.title,
        path: tab.path,
        dirty: tab.dirty,
        active: tab.id === dw.activeTabId,
      })),
      canReopenClosed: closedTabs.length > 0,
    });
    syncRelayActiveTab();
  }

  function activateTab(dw: DesktopWindow, tabId: string, focusEditor = true) {
    const target = dw.tabs.find((item) => item.id === tabId);

    if (target === undefined) return;
    dw.activeTabId = target.id;
    layoutWindow(dw);
    pushShellState(dw);

    if (focusEditor && !target.view.webContents.isDestroyed()) {
      target.view.webContents.focus();
    }
  }

  function dispatchCommandToTab(tab: TabEntry | undefined, command: typeof DesktopCommand.Type) {
    if (tab === undefined || tab.view.webContents.isDestroyed()) return;
    tab.view.webContents.send(desktopIpcChannels.command, command);
  }

  async function flushTabSnapshot(tab: TabEntry): Promise<void> {
    if (tab.view.webContents.isDestroyed()) return;
    const requestId = crypto.randomUUID();

    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        pendingReloadFlushes.delete(requestId);
        done();
      }, 400);

      pendingReloadFlushes.set(requestId, () => {
        clearTimeout(timer);
        pendingReloadFlushes.delete(requestId);
        done();
      });

      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.send(desktopIpcChannels.prepareReload, requestId);
      } else {
        clearTimeout(timer);
        pendingReloadFlushes.delete(requestId);
        done();
      }
    });
  }

  async function reloadTab(tab: TabEntry, force: boolean): Promise<void> {
    if (tab.view.webContents.isDestroyed()) return;
    await flushTabSnapshot(tab);

    if (tab.view.webContents.isDestroyed()) return;

    if (force) tab.view.webContents.reloadIgnoringCache();
    else tab.view.webContents.reload();
  }

  function handleReload(dw: DesktopWindow | undefined, force: boolean, fromAccelerator: boolean) {
    const tab = activeTabOf(dw);

    if (tab === undefined || tab.view.webContents.isDestroyed()) return;

    if (fromAccelerator && tab.hasSelection) {
      dispatchCommandToTab(tab, force ? "PasteReplace" : "RenameSelection");

      return;
    }

    void reloadTab(tab, force);
  }

  function copyTabLink(tab: TabEntry | undefined) {
    if (tab === undefined) return;
    const link = tabLink(tab);

    if (link !== undefined) void clipboard.writeText(link);
    dispatchCommandToTab(tab, "Copy Link");
  }

  function dispatchShellShortcut(dw: DesktopWindow, action: ShellShortcutAction) {
    switch (action.kind) {
      case "new-file":
        dispatchCommandToTab(activeTabOf(dw), "New");
        break;
      case "new-tab":
        void createTab(dw);
        break;
      case "close-tab":
        void closeTabs(dw, [dw.activeTabId]);
        break;
      case "reopen-closed-tab":
        void reopenClosedTab(dw);
        break;
      case "next-tab": {
        const next = adjacentTabId(
          dw.tabs.map((item) => item.id),
          dw.activeTabId,
          1,
        );

        if (next !== undefined) activateTab(dw, next);
        break;
      }

      case "previous-tab": {
        const prev = adjacentTabId(
          dw.tabs.map((item) => item.id),
          dw.activeTabId,
          -1,
        );

        if (prev !== undefined) activateTab(dw, prev);
        break;
      }

      case "select-tab-digit": {
        const target = tabIdForDigit(
          dw.tabs.map((item) => item.id),
          action.digit,
        );

        if (target !== undefined) activateTab(dw, target);
        break;
      }

      case "new-window":
        void createWindow({ offset: true });
        break;
      case "close-window":
        void requestCloseWindow(dw);
        break;
      case "dashboard":
        dispatchCommandToTab(activeTabOf(dw), "Dashboard");
        break;
      case "copy-link":
        copyTabLink(activeTabOf(dw));
        break;
      case "reload-or-rename":
        handleReload(dw, false, true);
        break;
      case "force-reload-or-paste-replace":
        handleReload(dw, true, true);
        break;
    }
  }

  function attachShortcuts(contents: WebContents, resolveWindow: () => DesktopWindow | undefined) {
    contents.on("before-input-event", (event, input) => {
      const action = matchShellShortcut(input, process.platform);

      if (action === undefined) return;
      const dw = resolveWindow();

      if (dw === undefined) return;
      event.preventDefault();
      dispatchShellShortcut(dw, action);
    });
  }

  async function saveTabBeforeClose(tab: TabEntry): Promise<boolean> {
    if (!tab.dirty) return true;

    if (
      tab.view.webContents.isDestroyed() ||
      tab.view.webContents.isCrashed() ||
      !host.isTabConnected(tab.id)
    )
      return false;

    const settled = new Promise<SaveOutcome>((done) => {
      tab.saveWaiters.add(done);
    });

    // Saving the open file, or a copy of a room, would not help the files that need it.
    if (tab.openFileDirty) dispatchCommandToTab(tab, "Save");
    else resolveTabSaveWaiters(tab, "other-files");
    const outcome = await settled;

    if (outcome === "saved") {
      tab.dirty = false;
      pushShellState(tab.window);

      return true;
    }

    if (outcome === "dirty" || outcome === "other-files") {
      tab.dirty = true;
      tab.dirtyRevision += 1;
      pushShellState(tab.window);

      if (outcome === "other-files" && dialogs.showInfo !== undefined) {
        await Effect.runPromise(
          dialogs.showInfo(tab.window.win, {
            title: "Unsaved Files",
            message: "Other files in this tab are not saved yet.",
            detail:
              (tab.room === null
                ? "Open each of them from the dashboard and save it."
                : "Leave the shared room, then open each of them from the dashboard and save it.") +
              " To close without them, close again and discard the changes.",
          }),
        );
      }

      return false;
    }

    return false;
  }

  function destroyTab(tab: TabEntry, optionsForDispose?: { readonly preserveRoom?: boolean }) {
    resolveTabSaveWaiters(tab, "failed");
    pendingContinuations.delete(tab.id);
    tabsByWebContentsId.delete(tab.webContentsId);
    host.disposeTab(tab.id, optionsForDispose);

    if (!tab.window.win.isDestroyed()) {
      tab.window.win.contentView.removeChildView(tab.view);
    }

    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close({ waitForBeforeUnload: false });
    }
  }

  async function closeTabs(
    dw: DesktopWindow,
    targetIds: readonly string[],
    optionsForClose?: { readonly skipUnsavedPrompt?: boolean },
  ): Promise<boolean> {
    const targets = targetIds.flatMap((id) => {
      const match = dw.tabs.find((item) => item.id === id);

      return match !== undefined ? [match] : [];
    });

    if (targets.length === 0) return true;

    const approved: TabEntry[] = [];

    const confirmSequentially = async (index: number): Promise<boolean> => {
      const tab = targets[index];

      if (tab === undefined) return true;

      if (tab.dirty && optionsForClose?.skipUnsavedPrompt !== true) {
        activateTab(dw, tab.id, false);

        const choice = await Effect.runPromise(
          dialogs.confirmUnsavedClose(dw.win, {
            message: "Do you want to save changes to " + tab.title + " before closing?",
            detail: "Your changes will be lost if you don’t save them.",
          }),
        );

        if (choice === "cancel") return false;

        if (choice === "save") {
          const didSave = await saveTabBeforeClose(tab);

          if (!didSave) return false;
        }
      }

      approved.push(tab);

      return await confirmSequentially(index + 1);
    };

    if (!(await confirmSequentially(0))) return false;

    const closingSet = new Set(approved.map((item) => item.id));
    const currentIds = dw.tabs.map((item) => item.id);
    const nextActive = nextActiveTabAfterClose(currentIds, closingSet, dw.activeTabId);

    for (const tab of approved) {
      closedTabs = pushClosedTab(closedTabs, {
        title: tab.title,
        path: tab.path,
        ...(tab.room !== null && { room: tab.room }),
      });
      destroyTab(tab);
    }

    dw.tabs = dw.tabs.filter((item) => !closingSet.has(item.id));
    refreshMenu();

    if (dw.tabs.length === 0) {
      dw.forceClose = true;

      if (!dw.win.isDestroyed()) dw.win.close();

      return true;
    }

    if (nextActive !== undefined) activateTab(dw, nextActive);
    else pushShellState(dw);

    return true;
  }

  async function approveWindowDirtyTabs(
    dw: DesktopWindow,
    decidedRevisions?: Map<string, number>,
  ): Promise<boolean> {
    if (dw.win.isDestroyed()) return true;

    const dirtyTabs = dw.tabs.filter(
      (tab) => tab.dirty && decidedRevisions?.get(tab.id) !== tab.dirtyRevision,
    );

    if (dirtyTabs.length === 0) return true;
    focusWindow(dw);

    const message =
      dirtyTabs.length === 1
        ? "Do you want to save changes to " + (dirtyTabs[0]?.title ?? "Untitled") + "?"
        : "Save changes to " + String(dirtyTabs.length) + " modified tabs before closing?";

    const choice = await Effect.runPromise(
      dialogs.confirmUnsavedClose(dw.win, {
        message,
        detail: "Your changes will be lost if you close this window without saving.",
      }),
    );

    if (choice === "cancel") return false;

    if (choice === "discard") {
      for (const tab of dirtyTabs) {
        decidedRevisions?.set(tab.id, tab.dirtyRevision);
      }

      return true;
    }

    const saveSequentially = async (index: number): Promise<boolean> => {
      const tab = dirtyTabs[index];

      if (tab === undefined) return true;
      activateTab(dw, tab.id, false);
      const didSave = await saveTabBeforeClose(tab);

      if (!didSave) return false;

      return await saveSequentially(index + 1);
    };

    return await saveSequentially(0);
  }

  async function requestCloseWindow(dw: DesktopWindow): Promise<boolean> {
    if (dw.win.isDestroyed() || dw.closingPrompt) return false;
    dw.closingPrompt = true;

    try {
      if (!(await approveWindowDirtyTabs(dw))) return false;
    } finally {
      dw.closingPrompt = false;
    }

    dw.forceClose = true;

    if (!dw.win.isDestroyed()) dw.win.close();

    return true;
  }

  async function runQuitSequence(): Promise<void> {
    try {
      const decidedRevisions = new Map<string, number>();

      const approveUntilClean = async (): Promise<boolean> => {
        const openWindows = Array.from(windows);

        const approvePass = async (index: number): Promise<boolean> => {
          const dw = openWindows[index];

          if (dw === undefined) return true;

          if (dw.win.isDestroyed()) return await approvePass(index + 1);

          if (dw.saveTimer !== undefined) {
            clearTimeout(dw.saveTimer);
            dw.saveTimer = undefined;
          }

          if (!dw.win.isMinimized() && !dw.win.isMaximized()) {
            const next = parseBounds(dw.win.getBounds());

            if (next !== undefined) void queueBoundsSave(next);
          }

          dw.closingPrompt = true;

          try {
            if (!(await approveWindowDirtyTabs(dw, decidedRevisions))) return false;
          } finally {
            dw.closingPrompt = false;
          }

          return await approvePass(index + 1);
        };

        if (!(await approvePass(0))) return false;

        // Re-check all open windows in case a user or MCP edit dirtied a tab while a prompt was open.
        const hasUndecidedDirty = Array.from(windows).some(
          (dw) =>
            !dw.win.isDestroyed() &&
            dw.tabs.some((tab) => tab.dirty && decidedRevisions.get(tab.id) !== tab.dirtyRevision),
        );

        return hasUndecidedDirty ? await approveUntilClean() : true;
      };

      const approved = await approveUntilClean();

      if (!approved) {
        quitState = "idle";

        return;
      }

      quitState = "confirmed";

      // Flush IndexedDB offline queues in every open room tab before tearing down views.
      const roomFlushes: Promise<void>[] = [];

      for (const dw of windows) {
        for (const tab of dw.tabs) {
          if (tab.room !== null) roomFlushes.push(flushTabSnapshot(tab));
        }
      }

      await Promise.all(roomFlushes);

      for (const dw of windows) {
        dw.forceClose = true;

        for (const tab of dw.tabs) {
          host.disposeTab(tab.id, { preserveRoom: true });
        }
      }

      if (!closed && !closingHost) {
        closingHost = true;

        try {
          await pendingBoundsSave;
          await Effect.runPromise(host.flushRecoveries());
          await shutdown();
        } finally {
          app.exit(0);
        }
      }
    } catch {
      quitState = "idle";
    }
  }

  app.on("before-quit", (event) => {
    if (quitState === "confirmed") return;
    event.preventDefault();

    if (quitState === "prompting") return;
    quitState = "prompting";
    void runQuitSequence();
  });

  function wireTabView(entry: TabEntry, view: WebContentsView) {
    attachShortcuts(view.webContents, () => entry.window);

    view.webContents.on("destroyed", () => {
      resolveTabSaveWaiters(entry, "failed");
    });

    view.webContents.on("render-process-gone", (_event, details) => {
      resolveTabSaveWaiters(entry, "failed");

      if (
        details.reason === "clean-exit" ||
        quitState === "confirmed" ||
        closed ||
        entry.window.win.isDestroyed() ||
        !entry.window.tabs.includes(entry)
      ) {
        return;
      }

      const handleCrash = async () => {
        const restore = await Effect.runPromise(
          dialogs.confirm(entry.window.win, {
            message: "Tab “" + entry.title + "” stopped unexpectedly.",
            detail: "Restore your document and reload this tab?",
            confirmLabel: "Restore Tab",
            cancelLabel: "Close Tab",
          }),
        );

        if (entry.window.win.isDestroyed() || !entry.window.tabs.includes(entry)) return;

        if (!restore) {
          await closeTabs(entry.window, [entry.id], { skipUnsavedPrompt: true });

          return;
        }

        const oldView = entry.view;
        const oldId = entry.webContentsId;
        tabsByWebContentsId.delete(oldId);
        entry.window.win.contentView.removeChildView(oldView);

        if (!oldView.webContents.isDestroyed()) {
          oldView.webContents.close({ waitForBeforeUnload: false });
        }

        const freshView = makeTabView();
        entry.view = freshView;
        entry.webContentsId = freshView.webContents.id;
        tabsByWebContentsId.set(entry.webContentsId, entry);
        entry.window.win.contentView.addChildView(freshView);
        wireTabView(entry, freshView);
        layoutWindow(entry.window);

        if (!(await loadTabPage(entry, freshView))) return;

        if (entry.window.activeTabId === entry.id && !freshView.webContents.isDestroyed()) {
          freshView.webContents.focus();
        }
      };

      void handleCrash();
    });
  }

  /** Load the editor in a tab. False when the tab or its view was closed before that. */
  async function loadTabPage(entry: TabEntry, view: WebContentsView): Promise<boolean> {
    const isOpen = () =>
      !entry.window.win.isDestroyed() &&
      entry.window.tabs.includes(entry) &&
      entry.view === view &&
      !view.webContents.isDestroyed();

    try {
      await view.webContents.loadURL(Redacted.value(host.tabUrl(entry.id)));
    } catch (error) {
      // Closing or reloading a tab stops its first load, which is not a failure.
      const aborted = Predicate.hasProperty(error, "code") && error.code === "ERR_ABORTED";

      if (isOpen() && !aborted) throw error;
    }

    return isOpen();
  }

  /** Null when the window or the tab was closed before the tab had loaded. */
  async function createTab(
    dw: DesktopWindow,
    optionsForTab?: {
      readonly openPath?: string;
      readonly recovery?: RecoveryRecord;
      readonly room?: PersistedRoomTab;
      readonly collabContinuation?: {
        readonly httpOrigin: CollabHttpOrigin;
        readonly action: StoredContinuationAction;
        readonly pendingRoom?: PendingRoomTarget;
        readonly links: readonly DesktopRoomLink[];
      };
      readonly activate?: boolean;
    },
  ): Promise<TabEntry | null> {
    if (dw.win.isDestroyed()) return null;

    const seededRoom =
      optionsForTab?.room !== undefined &&
      host.isCollabServerApproved(optionsForTab.room.httpOrigin)
        ? optionsForTab.room
        : undefined;

    const recovery = optionsForTab?.recovery;
    const recoveredDirty = recovery !== undefined && holdsUnsavedWork(recovery);
    const tabId = seededRoom?.tabId ?? recovery?.tabId ?? crypto.randomUUID();
    const view = makeTabView();
    const continuation = optionsForTab?.collabContinuation;

    const entry: TabEntry = {
      id: tabId,
      webContentsId: view.webContents.id,
      view,
      window: dw,
      title: seededRoom?.title ?? recovery?.title ?? "Untitled",
      path: seededRoom !== undefined || continuation !== undefined ? "" : (recovery?.path ?? ""),
      room: seededRoom ?? null,
      pendingRoom: continuation?.pendingRoom ?? null,
      links: continuation?.links ?? [],
      linkOpenedAt: continuation === undefined ? null : Date.now(),
      dirty: recoveredDirty,
      openFileDirty:
        seededRoom === undefined && continuation === undefined && recovery?.dirty === true,
      dirtyRevision: recoveredDirty ? 1 : 0,
      hasSelection: false,
      saveWaiters: new Set(),
    };

    tabsByWebContentsId.set(entry.webContentsId, entry);
    dw.tabs.push(entry);
    dw.win.contentView.addChildView(view);
    wireTabView(entry, view);

    if (continuation !== undefined && host.isCollabServerApproved(continuation.httpOrigin)) {
      pendingContinuations.set(tabId, {
        past: [],
        future: [],
        action: continuation.action,
      });
      host.setTabCollabOrigin(tabId, continuation.httpOrigin);
      host.setTabHasContinuation(tabId, true);
    } else if (seededRoom !== undefined) {
      host.seedRoomTab(tabId, seededRoom, recovery);
    } else if (recovery !== undefined) {
      host.seedRecoveredTab(tabId, recovery);
    } else if (optionsForTab?.openPath !== undefined && optionsForTab.openPath.length > 0) {
      host.openFileInTab(tabId, optionsForTab.openPath);
    }

    if (optionsForTab?.activate !== false) {
      dw.activeTabId = tabId;
    }

    layoutWindow(dw);
    pushShellState(dw);

    if (!(await loadTabPage(entry, view))) return null;

    if (entry.window.activeTabId === tabId) view.webContents.focus();

    return entry;
  }

  function findTabForRoom(roomId: RoomId, httpOrigin: CollabHttpOrigin): TabEntry | undefined {
    for (const dw of windows) {
      const match = dw.tabs.find(
        (tab) =>
          (tab.room !== null && tab.room.roomId === roomId && tab.room.httpOrigin === httpOrigin) ||
          (tab.pendingRoom !== null &&
            tab.pendingRoom.roomId === roomId &&
            tab.pendingRoom.httpOrigin === httpOrigin),
      );

      if (match !== undefined) return match;
    }

    return undefined;
  }

  const recentRefusals = createRecentRefusals();

  function openingLinkTabs(): number {
    const since = Date.now() - LINK_TAB_WAIT_MS;

    return Array.from(windows)
      .flatMap((dw) => dw.tabs)
      .filter((tab) => tab.linkOpenedAt !== null && tab.linkOpenedAt > since).length;
  }

  async function reportDesktopLink(message: {
    readonly title: string;
    readonly message: string;
    readonly detail: string;
  }): Promise<void> {
    const parent = focusedDesktopWindow();

    if (parent !== undefined) focusWindow(parent);

    if (dialogs.showInfo !== undefined) {
      await Effect.runPromise(dialogs.showInfo(parent?.win, message));
    }
  }

  async function reportInvalidDesktopLink(message: string): Promise<LinkOutcome> {
    await reportDesktopLink({
      title: "Invalid Draftroom Link",
      message: "Could not open Draftroom link.",
      detail: message,
    });

    return "done";
  }

  async function openDesktopLink({
    url,
    replaceBlankTab,
  }: {
    readonly url: string;
    readonly replaceBlankTab: boolean;
  }): Promise<LinkOutcome> {
    const parsed = parseDesktopLink(url);

    if (Result.isFailure(parsed)) return await reportInvalidDesktopLink(parsed.failure.message);

    const link = parsed.success;
    const originCheck = parseCollabServerOrigin(link.httpOrigin);

    if (!originCheck.ok) return await reportInvalidDesktopLink(originCheck.message);

    const validatedWs = parseCollabWsUrl(link.wsUrl, originCheck.httpOrigin);

    if (validatedWs === null) {
      return await reportInvalidDesktopLink(
        "The collaboration server address in this Draftroom link is not valid.",
      );
    }

    if (!host.isCollabServerApproved(originCheck.httpOrigin)) {
      if (recentRefusals.has(originCheck.httpOrigin)) return "done";
      const targetWindow = focusedDesktopWindow() ?? (await createWindow());

      if (targetWindow.win.isDestroyed()) return "done";
      focusWindow(targetWindow);

      const actionDescription =
        link.kind === "invite"
          ? "A link asked Draftroom to open a team invitation on "
          : "A link asked Draftroom to open a shared room on ";

      const confirmed = await Effect.runPromise(
        dialogs.confirm(targetWindow.win, {
          message: "Allow Draftroom to connect to this collaboration server?",
          detail:
            originCheck.httpOrigin +
            "\n\n" +
            actionDescription +
            originCheck.httpOrigin +
            " (" +
            originCheck.wsOrigin +
            "). Only allow servers you trust. You can remove approved servers at any time from the Share dialog.",
          confirmLabel: "Allow Server",
          cancelLabel: "Cancel",
        }),
      );

      if (!confirmed) {
        recentRefusals.add(originCheck.httpOrigin);

        return "done";
      }

      const saved = await Effect.runPromise(
        host.approveCollabServer(originCheck.httpOrigin).pipe(
          Effect.catchTag("DiskError", () =>
            Effect.succeed({
              ok: false as const,
              reason: "invalid" as const,
              message: "Could not save approved collaboration server.",
            }),
          ),
        ),
      );

      if (!saved.ok) return await reportInvalidDesktopLink(saved.message);
    }

    if (link.kind === "room") {
      const existing = findTabForRoom(link.roomId, originCheck.httpOrigin);

      if (existing !== undefined) {
        activateTab(existing.window, existing.id);
        focusWindow(existing.window);
        existing.links = [...existing.links, link].slice(-MAX_WAITING_LINKS);

        if (!existing.view.webContents.isDestroyed()) {
          existing.view.webContents.send(desktopIpcChannels.roomLinkWaiting);
        }

        return "done";
      }
    }

    if (openingLinkTabs() >= MAX_WAITING_LINKS) return "full";

    const targetWindow = focusedDesktopWindow() ?? (await createWindow());
    focusWindow(targetWindow);

    const candidatePlaceholder =
      replaceBlankTab && targetWindow.tabs.length === 1 ? targetWindow.tabs[0] : undefined;

    const placeholder =
      candidatePlaceholder !== undefined &&
      candidatePlaceholder.path.length === 0 &&
      candidatePlaceholder.room === null &&
      candidatePlaceholder.pendingRoom === null &&
      !candidatePlaceholder.dirty
        ? candidatePlaceholder
        : undefined;

    const action: StoredContinuationAction =
      link.kind === "room"
        ? {
            kind: "join",
            rawLink: toRoomFragment({ ...link, wsUrl: validatedWs }),
          }
        : {
            kind: "invite",
            rawLink: toInviteFragment({ ...link, wsUrl: validatedWs }),
          };

    const opened = await createTab(targetWindow, {
      collabContinuation: {
        httpOrigin: originCheck.httpOrigin,
        action,
        links: link.kind === "room" ? [link] : [],
        ...(link.kind === "room" && {
          pendingRoom: { roomId: link.roomId, httpOrigin: originCheck.httpOrigin },
        }),
      },
    });

    if (
      opened !== null &&
      placeholder !== undefined &&
      targetWindow.tabs.includes(placeholder) &&
      placeholder.path.length === 0 &&
      placeholder.room === null &&
      placeholder.pendingRoom === null &&
      !placeholder.dirty
    ) {
      destroyTab(placeholder);
      targetWindow.tabs = targetWindow.tabs.filter((item) => item.id !== placeholder.id);
      layoutWindow(targetWindow);
      pushShellState(targetWindow);
    }

    if (opened !== null) focusWindow(targetWindow);

    return "done";
  }

  const linkQueue = createLinkQueue({
    open: openDesktopLink,
    reportFailed: () =>
      reportDesktopLink({
        title: "Draftroom Link Not Opened",
        message: "Could not open Draftroom link.",
        detail: "The tab for this link did not load. Click the link again to retry.",
      }),
    reportIgnored: () =>
      reportDesktopLink({
        title: "Draftroom Links Ignored",
        message: "Some Draftroom links were not opened.",
        detail: "Too many links arrived at once. Click a link again to open its file.",
      }),
  });

  async function openPathsInApp(paths: readonly string[]): Promise<void> {
    const targetWindow = focusedDesktopWindow() ?? (await createWindow());

    focusWindow(targetWindow);

    if (paths.length === 0) return;

    const openSequentially = async (index: number): Promise<void> => {
      const filePath = paths[index];

      if (filePath === undefined) return;
      const existing = targetWindow.tabs.find((tab) => tab.path === filePath);

      if (existing !== undefined) {
        activateTab(targetWindow, existing.id);
      } else {
        const active = activeTabOf(targetWindow);

        if (
          active !== undefined &&
          targetWindow.tabs.length === 1 &&
          active.path.length === 0 &&
          active.room === null &&
          active.pendingRoom === null &&
          !active.dirty
        ) {
          host.openFileInTab(active.id, filePath);
          activateTab(targetWindow, active.id);
        } else {
          await createTab(targetWindow, { openPath: filePath });
        }
      }

      await openSequentially(index + 1);
    };

    await openSequentially(0);
  }

  async function reopenClosedTab(dw: DesktopWindow): Promise<void> {
    const last = closedTabs.at(-1);

    if (last === undefined) return;
    closedTabs = closedTabs.slice(0, -1);
    refreshMenu();

    if (last.room !== undefined && host.isCollabServerApproved(last.room.httpOrigin)) {
      await createTab(dw, { room: last.room });

      return;
    }

    await createTab(dw, last.path.length > 0 ? { openPath: last.path } : undefined);
  }

  async function moveTabToNewWindow(dw: DesktopWindow, tabId: string): Promise<void> {
    const tab = dw.tabs.find((item) => item.id === tabId);

    if (tab === undefined || dw.tabs.length <= 1) return;

    const currentIds = dw.tabs.map((item) => item.id);
    const nextActive = nextActiveTabAfterClose(currentIds, new Set([tab.id]), dw.activeTabId);

    dw.win.contentView.removeChildView(tab.view);
    dw.tabs = dw.tabs.filter((item) => item.id !== tab.id);

    if (nextActive !== undefined) activateTab(dw, nextActive, false);
    else pushShellState(dw);

    const nextWindow = await createWindow({ existingTab: tab });
    activateTab(nextWindow, tab.id, true);
  }

  function showTabContextMenu(dw: DesktopWindow, tabId: string) {
    const tab = dw.tabs.find((item) => item.id === tabId);

    if (tab === undefined) return;
    const ids = dw.tabs.map((item) => item.id);
    const others = targetTabIdsForClose(ids, tab.id, "others");
    const right = targetTabIdsForClose(ids, tab.id, "right");
    const link = tabLink(tab);

    const closeWithScope = (closeScope: TabCloseScope) => {
      const targets = targetTabIdsForClose(
        dw.tabs.map((item) => item.id),
        tab.id,
        closeScope,
      );

      void closeTabs(dw, targets);
    };

    const items = buildTabContextMenuItems({
      canCopyLink: link !== undefined,
      canCloseOthers: others.length > 0,
      canCloseRight: right.length > 0,
      canMoveToNewWindow: dw.tabs.length > 1,
      onRename: () => {
        if (!dw.win.isDestroyed()) {
          dw.win.webContents.send(desktopIpcChannels.shellStartRename, tab.id);
        }
      },
      onReload: () => {
        void reloadTab(tab, false);
      },
      onCopyLink: () => {
        copyTabLink(tab);
      },
      onMoveToNewWindow: () => {
        void moveTabToNewWindow(dw, tab.id);
      },
      onClose: () => closeWithScope("single"),
      onCloseOthers: () => closeWithScope("others"),
      onCloseRight: () => closeWithScope("right"),
    });

    popupMenu(dw.win, items);
  }

  async function createWindow(init?: {
    readonly existingTab?: TabEntry;
    readonly openPaths?: readonly string[];
    readonly recoveries?: readonly RecoveryRecord[];
    readonly roomTabs?: readonly PersistedRoomTab[];
    readonly offset?: boolean;
  }): Promise<DesktopWindow> {
    const baseBounds = host.bounds;
    const shift = init?.offset === true || windows.size > 0 ? 28 : 0;

    const win = new BrowserWindow({
      x: baseBounds.x + shift,
      y: baseBounds.y + shift,
      width: baseBounds.width,
      height: baseBounds.height,
      minWidth: 640,
      minHeight: 420,
      title: "Draftroom",
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        preload: join(import.meta.dirname, "preload-shell.cjs"),
      },
    });

    const dw: DesktopWindow = {
      win,
      tabs: [],
      activeTabId: "",
      forceClose: false,
      closingPrompt: false,
      saveTimer: undefined,
    };

    const winContentsId = win.webContents.id;
    windows.add(dw);
    windowsByWebContentsId.set(winContentsId, dw);
    lastFocusedWindow = dw;
    attachShortcuts(win.webContents, () => dw);

    const persistBounds = () => {
      if (win.isDestroyed() || win.isMinimized() || win.isMaximized()) return;
      const next = parseBounds(win.getBounds());

      if (next === undefined) return;
      void queueBoundsSave(next);
    };

    const schedulePersistBounds = () => {
      if (dw.saveTimer !== undefined) clearTimeout(dw.saveTimer);
      dw.saveTimer = setTimeout(() => {
        dw.saveTimer = undefined;
        persistBounds();
      }, 250);
    };

    win.on("focus", () => {
      lastFocusedWindow = dw;
      syncRelayActiveTab();
    });
    win.on("move", schedulePersistBounds);
    win.on("resize", () => {
      layoutWindow(dw);
      schedulePersistBounds();
    });
    win.on("close", (event) => {
      if (dw.saveTimer !== undefined) {
        clearTimeout(dw.saveTimer);
        dw.saveTimer = undefined;
      }

      persistBounds();

      if (!dw.forceClose && quitState !== "confirmed" && dw.tabs.some((tab) => tab.dirty)) {
        event.preventDefault();
        void requestCloseWindow(dw);

        return;
      }

      if (quitState !== "confirmed") {
        const preserveRoom = windows.size === 1 && process.platform !== "darwin";

        for (const tab of dw.tabs) destroyTab(tab, { preserveRoom });
        dw.tabs = [];
      }
    });
    win.on("closed", () => {
      for (const tab of dw.tabs) {
        resolveTabSaveWaiters(tab, "failed");
        pendingContinuations.delete(tab.id);
        tabsByWebContentsId.delete(tab.webContentsId);
        host.disposeTab(tab.id, { preserveRoom: quitState === "confirmed" });
      }

      dw.tabs = [];
      windowsByWebContentsId.delete(winContentsId);
      windows.delete(dw);

      if (lastFocusedWindow === dw) lastFocusedWindow = Array.from(windows)[0];
      syncRelayActiveTab();
    });

    if (init?.existingTab !== undefined) {
      const moved = init.existingTab;
      moved.window = dw;
      dw.tabs.push(moved);
      dw.activeTabId = moved.id;
      win.contentView.addChildView(moved.view);
      layoutWindow(dw);
    }

    try {
      await win.loadURL(Redacted.value(host.shellUrl()));
    } catch (error) {
      // Closing the window stops its page from loading, which is not a failure.
      if (!win.isDestroyed()) throw error;
    }

    if (win.isDestroyed()) return dw;

    if (init?.existingTab !== undefined) {
      layoutWindow(dw);
      pushShellState(dw);
    } else if (
      (init?.roomTabs !== undefined && init.roomTabs.length > 0) ||
      (init?.recoveries !== undefined && init.recoveries.length > 0)
    ) {
      const roomTabs = init.roomTabs ?? [];
      const roomIds = new Set(roomTabs.map((item) => item.tabId));
      const recoveries = new Map(init.recoveries?.map((item) => [item.tabId, item]));
      const localRecoveries = (init.recoveries ?? []).filter((item) => !roomIds.has(item.tabId));

      const restoredSpecs: {
        readonly room?: PersistedRoomTab;
        readonly recovery?: RecoveryRecord;
      }[] = [
        ...roomTabs.map((room) => {
          const recovery = recoveries.get(room.tabId);

          return recovery === undefined ? { room } : { room, recovery };
        }),
        ...localRecoveries.map((recovery) => ({ recovery })),
      ];

      const openRestoredSequentially = async (index: number): Promise<void> => {
        const spec = restoredSpecs[index];

        if (spec === undefined) return;
        await createTab(dw, { ...spec, activate: index === 0 });
        await openRestoredSequentially(index + 1);
      };

      if (restoredSpecs.length > 0) await openRestoredSequentially(0);
      else await createTab(dw);
    } else if (init?.openPaths !== undefined && init.openPaths.length > 0) {
      const openSequentially = async (index: number): Promise<void> => {
        const filePath = init.openPaths?.[index];

        if (filePath === undefined) return;
        await createTab(dw, { openPath: filePath, activate: index === 0 });
        await openSequentially(index + 1);
      };

      await openSequentially(0);
    } else {
      await createTab(dw);
    }

    return dw;
  }

  function refreshMenu() {
    installApplicationMenu({
      isMac: process.platform === "darwin",
      recent: host.recent(),
      canReopenClosed: closedTabs.length > 0,
      onNewFile: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "New"),
      onNewTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void createTab(dw);
        else void createWindow();
      },
      onNewWindow: () => {
        void createWindow({ offset: true });
      },
      onOpen: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Open"),
      onOpenRecent: (filePath) => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void createTab(dw, { openPath: filePath });
        else void createWindow({ openPaths: [filePath] });
      },
      onSave: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Save"),
      onSaveAs: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Save As"),
      onCopyLink: () => copyTabLink(activeTabOf(focusedDesktopWindow())),
      onCloseTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void closeTabs(dw, [dw.activeTabId]);
      },
      onReopenClosedTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void reopenClosedTab(dw);
      },
      onCloseWindow: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void requestCloseWindow(dw);
      },
      onUndo: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Undo"),
      onRedo: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Redo"),
      onDashboard: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Dashboard"),
      onReload: (fromAccelerator) => handleReload(focusedDesktopWindow(), false, fromAccelerator),
      onForceReload: (fromAccelerator) =>
        handleReload(focusedDesktopWindow(), true, fromAccelerator),
      onZoomIn: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Zoom In"),
      onZoomOut: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Zoom Out"),
      onZoomReset: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Zoom Reset"),
      onNextTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) dispatchShellShortcut(dw, { kind: "next-tab" });
      },
      onPreviousTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) dispatchShellShortcut(dw, { kind: "previous-tab" });
      },
      onMoveTabToNewWindow: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void moveTabToNewWindow(dw, dw.activeTabId);
      },
      onShowShortcuts: () => {
        const parent = focusedDesktopWindow()?.win;

        if (dialogs.showInfo !== undefined) {
          Effect.runFork(
            dialogs.showInfo(parent, {
              title: "Draftroom Keyboard Shortcuts",
              message: "Desktop Keyboard Shortcuts",
              detail: shortcutsHelpDetail,
            }),
          );
        }
      },
    });
  }

  const stopRecentUpdates = host.onRecentChange(() => refreshMenu());

  const shutdown = async () => {
    if (closed) return;
    closed = true;
    stopRecentUpdates();
    ipcMain.removeHandler(desktopIpcChannels.command);
    ipcMain.removeHandler(desktopIpcChannels.openExternal);
    ipcMain.removeHandler(desktopIpcChannels.chooseOpenFile);
    ipcMain.removeHandler(desktopIpcChannels.chooseSaveFile);
    ipcMain.removeHandler(desktopIpcChannels.chooseExportFolder);
    ipcMain.removeAllListeners(desktopIpcChannels.exportFinished);
    ipcMain.removeHandler(desktopIpcChannels.confirm);
    ipcMain.removeHandler(desktopIpcChannels.printPdf);
    ipcMain.removeHandler(desktopIpcChannels.mcpSetup);
    ipcMain.removeHandler(desktopIpcChannels.collabServers);
    ipcMain.removeHandler(desktopIpcChannels.prepareCollabServer);
    ipcMain.removeHandler(desktopIpcChannels.removeCollabServer);
    ipcMain.removeHandler(desktopIpcChannels.takeCollabContinuation);
    ipcMain.removeHandler(desktopIpcChannels.takeRoomLinks);
    ipcMain.removeAllListeners(desktopIpcChannels.tabState);
    ipcMain.removeAllListeners(desktopIpcChannels.shellAction);
    ipcMain.removeAllListeners(desktopIpcChannels.shellShortcut);
    ipcMain.removeAllListeners(desktopIpcChannels.snapshot);
    ipcMain.removeAllListeners(desktopIpcChannels.saveResult);
    ipcMain.removeAllListeners(desktopIpcChannels.roomState);
    pendingContinuations.clear();
    await pendingBoundsSave;
    await Effect.runPromise(Scope.close(scope, Exit.void));
  };

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => {
      event.preventDefault();
    });

    contents.on("will-navigate", (event, url) => {
      const decision = navigationDecision(url, host.origin);

      if (decision === "allow") return;
      event.preventDefault();

      if (decision === "external") void openExternal(url);
    });

    contents.setWindowOpenHandler(({ url }) => {
      if (navigationDecision(url, host.origin) === "external") void openExternal(url);

      return { action: "deny" };
    });
  });

  ipcMain.handle(desktopIpcChannels.command, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    await Effect.runPromise(
      decodeCommandPayload(payload).pipe(
        Effect.tap(({ command }) => Effect.sync(() => host.dispatchToTab(tab.id, command))),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.openExternal, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return false;

    return await Effect.runPromise(
      decodeOpenExternalPayload(payload).pipe(
        Effect.flatMap(({ url }) => {
          if (navigationDecision(url, host.origin) !== "external") return Effect.succeed(false);

          return Effect.tryPromise({
            try: async () => {
              await openExternal(url);

              return true;
            },
            catch: () => "OpenExternalFailed" as const,
          }).pipe(Effect.orElseSucceed(() => false));
        }),
        Effect.catchTag("SchemaError", () => Effect.succeed(false)),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.chooseOpenFile, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return null;
    const tab = tabsByWebContentsId.get(event.sender.id);
    const parent = tab?.window.win ?? BrowserWindow.fromWebContents(event.sender) ?? undefined;

    return await Effect.runPromise(
      decodeDialogPathPayload(payload).pipe(
        Effect.flatMap((decoded) => dialogs.openFile(parent, decoded)),
        Effect.map((chosen) => Option.getOrNull(chosen)),
        Effect.catchTag("SchemaError", () => Effect.succeed(null)),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.chooseSaveFile, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow")
      return { path: null, overwrite: false };
    const tab = tabsByWebContentsId.get(event.sender.id);
    const parent = tab?.window.win ?? BrowserWindow.fromWebContents(event.sender) ?? undefined;

    return await Effect.runPromise(
      decodeDialogPathPayload(payload).pipe(
        Effect.flatMap((decoded) => dialogs.saveFile(parent, decoded)),
        Effect.map((chosen) =>
          Option.isSome(chosen)
            ? {
                path: ensureDraftroomExtension(chosen.value.path),
                overwrite: chosen.value.overwrite,
              }
            : { path: null, overwrite: false },
        ),
        Effect.catchTag("SchemaError", () => Effect.succeed({ path: null, overwrite: false })),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.chooseExportFolder, async (event) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return false;
    const { sender } = event;
    const tab = tabsByWebContentsId.get(sender.id);
    const parent = tab?.window.win ?? BrowserWindow.fromWebContents(sender) ?? undefined;
    const folder = Option.getOrUndefined(await Effect.runPromise(dialogs.chooseFolder(parent)));

    if (folder === undefined) return false;
    exportBatches.set(sender, startExportBatch(folder));

    return true;
  });

  ipcMain.on(desktopIpcChannels.exportFinished, (event, payload: Schema.Json) => {
    const batch = exportBatches.get(event.sender);
    const finished = Option.getOrUndefined(decodeExportFinished(payload));

    // The last files can still be on their way here.
    if (batch === undefined || finished === undefined) return;

    if (batch.saved >= finished.files) exportBatches.delete(event.sender);
    else batch.expected = finished.files;
  });

  ipcMain.handle(desktopIpcChannels.confirm, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return false;
    const tab = tabsByWebContentsId.get(event.sender.id);
    const parent = tab?.window.win ?? BrowserWindow.fromWebContents(event.sender) ?? undefined;

    return await Effect.runPromise(
      decodeConfirmPayload(payload).pipe(
        Effect.flatMap((decoded) => dialogs.confirm(parent, decoded)),
        Effect.catchTag("SchemaError", () => Effect.succeed(false)),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.printPdf, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return null;

    return await Effect.runPromise(
      decodePrintPdfPayload(payload).pipe(
        Effect.flatMap(({ pages }) => printPdfPages(pages, host.registerPrintDocument)),
        Effect.catchTags({
          SchemaError: () => Effect.succeed(null),
          PdfPrintError: () => Effect.succeed(null),
        }),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.mcpSetup, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") {
      return unauthorizedMcpSetupResponse();
    }

    return await handleMcpSetupIpc(payload, installedRelayCli ?? "");
  });

  ipcMain.handle(desktopIpcChannels.collabServers, (event) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return [];

    return [...host.approvedCollabServers()];
  });

  ipcMain.handle(desktopIpcChannels.prepareCollabServer, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") {
      return IpcPrepareCollabServerResult.cases.Denied.make({
        message: "Unauthorized desktop origin.",
      });
    }

    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) {
      return IpcPrepareCollabServerResult.cases.Denied.make({
        message: "Active desktop tab not found.",
      });
    }

    const decoded = await Effect.runPromise(
      decodePrepareCollabServerPayload(payload).pipe(Effect.option),
    );

    if (Option.isNone(decoded)) {
      return IpcPrepareCollabServerResult.cases.Invalid.make({
        reason: "invalid",
        message: "Invalid collaboration server request.",
      });
    }

    const parsed = parseCollabServerOrigin(decoded.value.serverUrl);

    if (!parsed.ok) {
      return IpcPrepareCollabServerResult.cases.Invalid.make({
        reason: parsed.reason,
        message: parsed.message,
      });
    }

    if (!host.isCollabServerApproved(parsed.httpOrigin)) {
      const confirmed = await Effect.runPromise(
        dialogs.confirm(tab.window.win, {
          message: "Allow Draftroom to connect to this collaboration server?",
          detail:
            parsed.httpOrigin +
            "\n\nThis allows the current tab to exchange document data with " +
            parsed.httpOrigin +
            " and " +
            parsed.wsOrigin +
            ". You can remove approved servers at any time from the Share dialog.",
          confirmLabel: "Allow Server",
          cancelLabel: "Cancel",
        }),
      );

      if (!confirmed) {
        return IpcPrepareCollabServerResult.cases.Denied.make({
          message: "Connection to " + parsed.httpOrigin + " was canceled.",
        });
      }

      const saved = await Effect.runPromise(
        host.approveCollabServer(parsed.httpOrigin).pipe(
          Effect.catchTag("DiskError", () =>
            Effect.succeed({
              ok: false as const,
              reason: "invalid" as const,
              message: "Could not save approved collaboration server.",
            }),
          ),
        ),
      );

      if (!saved.ok) {
        return IpcPrepareCollabServerResult.cases.Invalid.make({
          reason: saved.reason,
          message: saved.message,
        });
      }
    }

    if (host.getTabCollabOrigin(tab.id) === parsed.httpOrigin) {
      return IpcPrepareCollabServerResult.cases.Ready.make({
        httpOrigin: parsed.httpOrigin,
        wsOrigin: parsed.wsOrigin,
      });
    }

    const docState = decoded.value.document;

    if (docState !== undefined) {
      host.updateTabSnapshot(
        tab.id,
        {
          title: tab.title,
          path: docState.path,
          source: docState.source,
          dirty: docState.dirty,
          conflict: docState.conflict,
        },
        docState.files,
      );
    }

    const cont = decoded.value.continuation;

    if (cont !== undefined) {
      let storedAction: StoredContinuationAction;

      if (IpcCollabContinuationAction.guards.Upload(cont)) {
        storedAction = {
          kind: "upload",
          httpUrl: cont.httpUrl,
          wsUrl: cont.wsUrl,
          ownerName: cont.ownerName,
          ownerEmail: cont.ownerEmail,
          linkAccess: cont.linkAccess,
          ...(cont.adminToken !== undefined && {
            adminToken: Redacted.make(cont.adminToken),
          }),
        };
      } else if (IpcCollabContinuationAction.guards.Join(cont)) {
        storedAction = { kind: "join", rawLink: Redacted.make(cont.rawLink) };
      } else {
        storedAction = { kind: "invite", rawLink: Redacted.make(cont.rawLink) };
      }

      pendingContinuations.set(tab.id, {
        past: docState?.past ?? [],
        future: docState?.future ?? [],
        action: storedAction,
      });
      host.setTabHasContinuation(tab.id, true);
    }

    if (!host.setTabCollabOrigin(tab.id, parsed.httpOrigin)) {
      pendingContinuations.delete(tab.id);
      host.setTabHasContinuation(tab.id, false);

      return IpcPrepareCollabServerResult.cases.Denied.make({
        message: "Collaboration server is not approved.",
      });
    }

    // Reload after returning so the IPC promise settles cleanly before navigation.
    setTimeout(() => {
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.reload();
    }, 0);

    return IpcPrepareCollabServerResult.cases.Reloading.make({
      httpOrigin: parsed.httpOrigin,
      wsOrigin: parsed.wsOrigin,
    });
  });

  ipcMain.handle(desktopIpcChannels.takeCollabContinuation, (event) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return null;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return null;
    const stored = pendingContinuations.get(tab.id);
    pendingContinuations.delete(tab.id);
    host.setTabHasContinuation(tab.id, false);

    if (stored === undefined) return null;

    let action: typeof IpcCollabContinuationAction.Type;

    switch (stored.action.kind) {
      case "upload":
        action = IpcCollabContinuationAction.cases.Upload.make({
          httpUrl: stored.action.httpUrl,
          wsUrl: stored.action.wsUrl,
          ownerName: stored.action.ownerName,
          ownerEmail: stored.action.ownerEmail,
          linkAccess: stored.action.linkAccess,
          ...(stored.action.adminToken !== undefined && {
            adminToken: Redacted.value(stored.action.adminToken),
          }),
        });
        break;
      case "join":
        action = IpcCollabContinuationAction.cases.Join.make({
          rawLink: Redacted.value(stored.action.rawLink),
        });
        break;
      case "invite":
        action = IpcCollabContinuationAction.cases.Invite.make({
          rawLink: Redacted.value(stored.action.rawLink),
        });
        break;
    }

    const payload: typeof IpcCollabContinuationPayload.Type = {
      past: [...stored.past],
      future: [...stored.future],
      action,
    };

    return payload;
  });

  ipcMain.handle(desktopIpcChannels.takeRoomLinks, (event): typeof IpcRoomLinks.Type => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return [];
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return [];
    const { links } = tab;
    tab.links = [];

    return links.map(toIpcRoomLink);
  });

  ipcMain.handle(desktopIpcChannels.removeCollabServer, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") {
      return [...host.approvedCollabServers()];
    }

    const decoded = await Effect.runPromise(
      decodeRemoveCollabServerPayload(payload).pipe(Effect.option),
    );

    if (Option.isNone(decoded)) return [...host.approvedCollabServers()];

    const emptyTabs: string[] = [];

    const affectedTabIds = await Effect.runPromise(
      host
        .removeCollabServer(decoded.value.serverUrl)
        .pipe(Effect.catchTag("DiskError", () => Effect.succeed(emptyTabs))),
    );

    const affectedTabs: TabEntry[] = [];

    for (const affectedTabId of affectedTabIds) {
      const affectedTab = findTabById(affectedTabId);

      if (affectedTab === undefined) continue;
      pendingContinuations.delete(affectedTabId);
      affectedTab.room = null;
      affectedTab.pendingRoom = null;
      affectedTab.links = [];
      affectedTab.linkOpenedAt = null;
      affectedTab.dirty = host.isTabDirty(affectedTabId);
      pushShellState(affectedTab.window);
      affectedTabs.push(affectedTab);
    }

    await Promise.all(affectedTabs.map((affectedTab) => flushTabSnapshot(affectedTab)));

    for (const affectedTab of affectedTabs) {
      if (!affectedTab.view.webContents.isDestroyed()) {
        setTimeout(() => {
          if (!affectedTab.view.webContents.isDestroyed()) affectedTab.view.webContents.reload();
        }, 0);
      }
    }

    return [...host.approvedCollabServers()];
  });

  ipcMain.on(desktopIpcChannels.roomState, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    Effect.runFork(
      decodeRoomStatePayload(payload).pipe(
        Effect.flatMap((decoded) => {
          if (decoded.room === null) {
            tab.room = null;
            tab.pendingRoom = null;
            tab.links = [];
            tab.linkOpenedAt = null;
            host.setTabCollabOrigin(tab.id, null);

            return host.setTabRoom(tab.id, null).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  pushShellState(tab.window);

                  if (decoded.reloadToTightenCsp === true) {
                    if (decoded.localSource !== undefined) {
                      host.updateTabSnapshot(tab.id, {
                        title: tab.title,
                        path: "",
                        source: decoded.localSource,
                        dirty: decoded.localDirty === true,
                        conflict: false,
                      });
                    }

                    setTimeout(() => {
                      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.reload();
                    }, 0);
                  }
                }),
              ),
              Effect.catchTag("DiskError", () => Effect.void),
            );
          }

          const originCheck = parseCollabServerOrigin(decoded.room.httpOrigin);

          if (!originCheck.ok || !host.isCollabServerApproved(originCheck.httpOrigin)) {
            return Effect.void;
          }

          const validatedWs = parseCollabWsUrl(decoded.room.wsUrl, originCheck.httpOrigin);

          if (validatedWs === null) return Effect.void;

          const persisted: PersistedRoomTab = {
            tabId: tab.id,
            roomId: decoded.room.roomId,
            httpOrigin: originCheck.httpOrigin,
            wsUrl: validatedWs,
            title: decoded.room.title,
            name: decoded.room.name,
            color: decoded.room.color,
          };

          // Links to a room with the same ID on another server are not for this room.
          if ((tab.room ?? tab.pendingRoom)?.httpOrigin !== persisted.httpOrigin) tab.links = [];

          if (decoded.loaded === true) tab.linkOpenedAt = null;
          tab.room = persisted;
          tab.pendingRoom = null;
          tab.path = "";
          pushShellState(tab.window);

          return host
            .setTabRoom(tab.id, persisted)
            .pipe(Effect.catchTag("DiskError", () => Effect.void));
        }),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.tabState, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    Effect.runFork(
      decodeTabStatePayload(payload).pipe(
        Effect.tap((next) =>
          Effect.sync(() => {
            const nextTitle = next.title.length > 0 ? next.title : "Untitled";

            if (next.dirty && (!tab.dirty || nextTitle !== tab.title || next.path !== tab.path)) {
              tab.dirtyRevision += 1;
            }

            tab.title = nextTitle;
            tab.path = next.path;
            tab.dirty = next.dirty;
            tab.openFileDirty = next.openFileDirty;
            tab.hasSelection = next.hasSelection;
            pushShellState(tab.window);
          }),
        ),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.snapshot, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    Effect.runFork(
      decodeSnapshotPayload(payload).pipe(
        Effect.tap((next) =>
          Effect.sync(() => {
            if (next.dirty) tab.dirtyRevision += 1;
            host.updateTabSnapshot(
              tab.id,
              {
                title: tab.title,
                path: next.path,
                source: next.source,
                dirty: next.dirty,
                conflict: next.conflict,
              },
              next.files,
            );

            if (next.requestId !== undefined) {
              pendingReloadFlushes.get(next.requestId)?.();
            }
          }),
        ),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.saveResult, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    Effect.runFork(
      decodeSaveResultPayload(payload).pipe(
        Effect.tap(({ outcome }) => Effect.sync(() => resolveTabSaveWaiters(tab, outcome))),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.shellAction, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const dw = windowsByWebContentsId.get(event.sender.id);

    if (dw === undefined) return;

    Effect.runFork(
      decodeShellActionPayload(payload).pipe(
        Effect.tap((action) =>
          Effect.sync(() => {
            IpcShellActionPayload.match(action, {
              Ready: () => pushShellState(dw),
              NewTab: () => {
                void createTab(dw);
              },
              SelectTab: ({ tabId }) => activateTab(dw, tabId),
              CloseTab: ({ tabId }) => {
                void closeTabs(dw, [tabId]);
              },
              ReorderTab: ({ tabId, targetIndex }) => {
                const orderedIds = reorderTabIds(
                  dw.tabs.map((item) => item.id),
                  tabId,
                  targetIndex,
                );

                const byId = new Map(dw.tabs.map((item) => [item.id, item]));
                dw.tabs = orderedIds.flatMap((id) => {
                  const item = byId.get(id);

                  return item !== undefined ? [item] : [];
                });
                pushShellState(dw);
              },
              RenameTab: ({ tabId, name }) => {
                const target = dw.tabs.find((item) => item.id === tabId);

                if (target !== undefined && !target.view.webContents.isDestroyed()) {
                  target.view.webContents.send(desktopIpcChannels.renameDocument, { name });
                }
              },
              ContextMenu: ({ tabId }) => showTabContextMenu(dw, tabId),
            });
          }),
        ),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.shellShortcut, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;

    const dw =
      windowsByWebContentsId.get(event.sender.id) ??
      tabsByWebContentsId.get(event.sender.id)?.window;

    if (dw === undefined) return;

    Effect.runFork(
      decodeShellShortcutPayload(payload).pipe(
        Effect.tap(({ action }) =>
          Effect.sync(() => dispatchShellShortcut(dw, ipcShortcutToAction(action))),
        ),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  app.on("activate", () => {
    if (windows.size === 0) void createWindow();
  });

  app.on("window-all-closed", () => {
    if (quitState === "idle") app.quit();
  });

  app.on("will-quit", (event) => {
    if (closed) return;
    event.preventDefault();
    void shutdown().finally(() => app.quit());
  });

  session.defaultSession.on("will-download", (_event, item, contents) => {
    const safeName = basename(item.getFilename() || "export");
    const batch = exportBatches.get(contents);

    if (batch !== undefined) {
      item.setSavePath(nextExportPath(batch, safeName));

      if (batch.expected !== undefined && batch.saved >= batch.expected)
        exportBatches.delete(contents);
    } else if (options.dialogs !== undefined) {
      item.setSavePath(join(profileDirectory, "download-" + safeName));
    }
  });

  refreshMenu();

  const emptyScan: RecoveryScan = {
    records: [],
    unreadable: [],
    directory: join(profileDirectory, "recovery"),
  };

  const scanned = await Effect.runPromise(
    host.scanRecoveries().pipe(Effect.orElseSucceed(() => emptyScan)),
  );

  const restoredRoomTabs = host.openRoomTabs();
  const roomTabIds = new Set(restoredRoomTabs.map((room) => room.tabId));
  const recoveries = scanned.records.filter(holdsUnsavedWork);

  // Room tabs open again without asking, and so do their other files when all of them are saved.
  const saved = scanned.records.filter((record) => !holdsUnsavedWork(record));
  const reopened = saved.filter((record) => roomTabIds.has(record.tabId));
  const outdated = saved.filter((record) => !roomTabIds.has(record.tabId));
  let restoredRecords: readonly RecoveryRecord[] = reopened;

  const removeRecords = (records: readonly RecoveryRecord[]) =>
    Effect.runPromise(
      host
        .removeRecoveries(records.map((record) => record.tabId))
        .pipe(Effect.catchTag("DiskError", () => Effect.void)),
    );

  if (outdated.length > 0) await removeRecords(outdated);

  if (recoveries.length > 0) {
    const firstTitle = recoveries[0]?.title ?? "Untitled";

    const restoreApproved = await Effect.runPromise(
      dialogs.confirm(undefined, {
        message: "Restore unsaved work from the previous session?",
        detail:
          recoveries.length === 1
            ? "Found 1 unsaved tab (“" + firstTitle + "”). Your files on disk were not modified."
            : "Found " +
              String(recoveries.length) +
              " unsaved tabs. Your files on disk were not modified.",
        confirmLabel: "Restore",
        cancelLabel: "Discard",
      }),
    );

    if (restoreApproved) {
      restoredRecords = [...recoveries, ...reopened];
    } else {
      await removeRecords(recoveries);
    }
  }

  if (scanned.unreadable.length > 0 && dialogs.showInfo !== undefined) {
    await Effect.runPromise(
      dialogs.showInfo(undefined, {
        title: "Unreadable Recovery Files Preserved",
        message:
          scanned.unreadable.length === 1
            ? "1 recovery file could not be read and was kept on disk."
            : String(scanned.unreadable.length) +
              " recovery files could not be read and were kept on disk.",
        detail:
          "Draftroom did not delete unreadable recovery data. Inspect or move these files in " +
          scanned.directory +
          ":\n" +
          scanned.unreadable.join("\n"),
      }),
    );
  }

  const launchPaths = pendingOpenPaths.splice(0);

  if (restoredRoomTabs.length > 0 || restoredRecords.length > 0) {
    const firstWindow = await createWindow({
      roomTabs: restoredRoomTabs,
      recoveries: restoredRecords,
    });

    if (launchPaths.length > 0) {
      const openLaunchSequentially = async (index: number): Promise<void> => {
        const filePath = launchPaths[index];

        if (filePath === undefined) return;
        await createTab(firstWindow, { openPath: filePath });
        await openLaunchSequentially(index + 1);
      };

      await openLaunchSequentially(0);
    }
  } else {
    await createWindow(launchPaths.length > 0 ? { openPaths: launchPaths } : undefined);
  }

  handleExternalOpen = (paths) => {
    void openPathsInApp(paths);
  };

  handleExternalUrls = (urls) => {
    void linkQueue.enqueue(urls, false);
  };

  const latePaths = pendingOpenPaths.splice(0);

  if (latePaths.length > 0) {
    await openPathsInApp(latePaths);
  }

  const launchUrls = pendingOpenUrls.splice(0);

  if (launchUrls.length > 0) {
    await linkQueue.enqueue(
      launchUrls,
      restoredRoomTabs.length === 0 &&
        restoredRecords.length === 0 &&
        launchPaths.length === 0 &&
        latePaths.length === 0,
    );
  }
}
