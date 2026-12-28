import { desktopKey, desktopPreload } from "./desktop-access.ts";
import { figmaJson, figmaPayload, importFigma, type MissingFigmaImage } from "./import-figma.ts";
import { decodeFigmaClipboard, isFigmaBinaryClipboard } from "./figma-clipboard.ts";
import { importFigmaArchive } from "./figma-kiwi-translate.ts";
import { remapMissingFigmaImages, type PendingFigmaImages } from "./figma-images.ts";
import { importSvg, svgMarkup } from "./import-svg.ts";
import { paintLayer, paintPatch } from "./fill-stack.ts";
import { readImage } from "./import-image.ts";
import { measureImageFile } from "./image-placeholders.ts";
import {
  Duration,
  Effect,
  Equal,
  Fiber,
  Match,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import { Base64 } from "effect/encoding";
import {
  assignExportFileNames,
  exportFileName,
  ClientId,
  OperationSeq,
  PageId,
  type ComponentCommand,
  type LayerExport,
  changeComponent,
  propagateComponents,
  commit,
  newLayer,
  encodeLayers,
  encodeStyles,
  encodeTheme,
  pasteStyles,
  pasteTheme,
  decodeLayers,
  pasteAtTargets,
  type PasteMode,
  editableRoots,
  activePage,
  canStyleLayer,
  svgGroupIds,
  type Box,
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  mergeUndoEntries,
  changePage,
  changeBreakpoint,
  changeColorToken,
  changeTheme,
  changeThemeToken,
  changeNumberVariable,
  convertNumberVariableKind,
  deleteTokens,
  duplicateTokens,
  formatTokensCss,
  isCompleteTokenCss,
  pasteCssTokens,
  pasteOverCssTokens,
  reorderTokens,
  themeClipboardMarker,
  designToReplica,
  diffReplica,
  normalizeReplica,
  reconcileTokens,
  findLostEdit,
  lostEditReason,
  settleEdit,
  changeTypographyToken,
  fromSheet,
  randomFileName,
  readDesign,
  readDesignWithComments,
  withSheet,
  writeDesign,
  writeDesignWithComments,
  dropLostOverrideTokens,
  importTokens,
  exportTokens,
  type BreakpointCommand,
  type Color,
  type ColorTokenId,
  type CommentThread,
  type DesignFile,
  type NumberVariableId,
  type NumberConversionEdit,
  type NumericThemeTokenKind,
  type ThemeTokenCommand,
  type OpId,
  type PageCommand,
  type RegisterDelta,
  type FillRenames,
  type Replica,
  type Sheet,
  type Shown,
  type ThemeModeId,
  type TokenMoveDirection,
  type TokenRef,
  type Command,
  type Patch,
  type Layer,
  type LayerId,
  type Point,
} from "@draftroom/core";
import { saveOpenEdit, saveOpenPageEdit } from "./open-edit.ts";
import { tokenId } from "./token-id.ts";
import { hiddenStyles } from "./hidden-styles.ts";
import { pasteMessage, pasteOverMessage, tokenCount } from "./token-messages.ts";
import { tailwindThemeCss, themeCss } from "./theme-css.ts";
import { applyStarterTheme } from "./starter-theme.ts";
import { importHtml } from "./import-html.ts";
import { importProblem, maxImportedLayers, tooManyTogether } from "./import-limits.ts";
import { jsxToHtml } from "./import-jsx.ts";
import { failedImagesText, resolveHtmlRemoteImages } from "./import-remote-images.ts";
import {
  defaultSnapshotViewportWidth,
  importClipboardSnapshot,
  importWebSnapshot,
  type SnapshotCaptureOptions,
} from "./import-snapshot.ts";
import { SnapshotImportError, type SnapshotImportResult } from "./snapshot-convert.ts";
import { isWebSnapshotMarkup } from "./snapshot-sandbox.ts";
import { placeBranches, targetedCopies } from "./layer-transfer.ts";
import { combineArtboards } from "./mcp-pdf.ts";
import { PdfFailure } from "./pdf.ts";
import { pdfQualityPresets } from "./pdf-vector.ts";
import { combinedPdfErrorMessage, planCombinedPdf } from "./combined-pdf.ts";
import {
  readClipboardText,
  writeClipboardText,
  copyLayer,
  type CopyCodeContext,
  type LayerSource,
  readPaste,
} from "./copy-layer.ts";
import { buildDeepLink, type DeepLinkContext } from "./deep-link.ts";
import { linkedComponentIndex } from "./export-html.ts";
import { exportLayer, exportOptionsFromRow, type ExportRequest } from "./export-layer.ts";
import { canVectorize } from "./vectorize.ts";
import { exportVideo, type VideoExportOptions } from "./export-video.ts";
import { indexScene, type Scene } from "./geometry.ts";
import { keepEmptiedStacks } from "./stack-size.ts";
import { tidyDrawings, tidyFileDrawings } from "./drawings.ts";
import { opacityValue } from "./numeric-shortcuts.ts";
import { LibraryFailure, planLibrary } from "./mcp-files.ts";
import type { FileCall } from "./mcp-protocol.ts";
import { archivedFolders } from "./file-folders.ts";
import { sample } from "./sample.ts";
import { fileAtStart } from "./address-sync.ts";
import { readPageStart } from "./address-storage.ts";
import {
  FileId,
  changeFile,
  firstFile,
  inArchive,
  withCover,
  type Directory,
  type FileEntry,
} from "./file-directory.ts";
import {
  changesList,
  loadFiles,
  openFileReplaced,
  refreshFiles,
  sameContent,
  saveFiles,
  StorageFailure,
  type FilesChanged,
} from "./local-files.ts";
import { collab } from "./collab-client.ts";
import { nextPaint } from "./next-paint.ts";
import { hasStorageRoom } from "./storage-room.ts";
import {
  accessEnded,
  contentToKeep,
  freeFileName,
  rememberRoomOrigin,
  roomOriginFile,
  type RoomAddress,
} from "./left-room.ts";
import { commentStore } from "./comment-store.ts";

/** Shown when an edit asks an instance for something that only its main component can change. */
export const STRUCTURE_NOTICE = "Edit the main component to change its structure.";

const ROOM_FILE_SWITCH_NOTICE =
  "Leave the collaborative room before opening, creating, or switching files.";

/** Quick repeats of the same edit, such as nudges, share one undo step. */
const mergeWindowMs = 1000;

type MergeOption = string | { readonly key: string; readonly session: true };

type HistoryMark = {
  /** Layers selected when this state was left, restored with it. */
  readonly selection: readonly LayerId[];
  /** Steps of one long edit that could not become a single entry. They undo and redo together. */
  readonly gesture?: string;
  readonly merge?: {
    readonly key: string;
    readonly at: number;
    readonly session?: true;
    /** The steps that could be redone before a text was opened, for a text that ends unchanged. */
    readonly redo?: readonly HistoryEntry[];
  };
};

type HistoryEntry = HistoryMark &
  (
    | {
        readonly kind: "snapshot";
        readonly design: DesignFile;
        readonly fileId: FileId;
        readonly returnPage: PageId;
      }
    | {
        readonly kind: "patch";
        readonly fileId: FileId;
        readonly returnPage: PageId;
        readonly beforePage: PageId;
        readonly deltas: readonly RegisterDelta[];
      }
  );

let selected: readonly LayerId[] = [];

/** The view measures the sizes that only a browser layout knows. */
let measure: (sheet: Sheet) => Scene = indexScene;

/**
 * The layers as they are on screen, measured once and only when an edit asks for them.
 *
 * @param scene - What a gesture measured at its start, because the canvas now shows its preview.
 */
function shownLayers(sheet: Sheet, scene?: Scene): Shown {
  let measured = scene;

  return () => (measured ??= measure(sheet)).byId;
}

function mark(merge: MergeOption | undefined, redo?: readonly HistoryEntry[]): HistoryMark {
  if (merge === undefined) return { selection: selected };

  if (Predicate.isString(merge))
    return { selection: selected, merge: { key: merge, at: Date.now() } };

  return {
    selection: selected,
    gesture: merge.key,
    merge: {
      key: merge.key,
      at: Date.now(),
      session: true,
      ...(redo !== undefined && { redo }),
    },
  };
}

/** The newest entry when it belongs to the same burst or gesture. Undo and redo end it. */
function burst(current: State, merge: MergeOption | undefined): HistoryEntry | undefined {
  if (merge === undefined) return undefined;
  const last = current.past.at(-1);
  const key = Predicate.isString(merge) ? merge : merge.key;
  const persistent = !Predicate.isString(merge) && merge.session;

  return last?.merge?.key === key &&
    current.future.length === 0 &&
    (persistent || Date.now() - last.merge.at < mergeWindowMs)
    ? last
    : undefined;
}

function project(design: DesignFile): Sheet {
  return { version: 1, name: design.name, layers: activePage(design).layers };
}

type State = {
  readonly file: symbol;
  readonly directory: Directory;
  readonly design: DesignFile;
  readonly replica: Replica | null;
  readonly sheet: Sheet;
  readonly message: string;
  /** `outdated` means another tab changed the stored files. */
  readonly autosave: "ready" | "paused" | "failed" | "outdated";
  /** The file that `design` belongs to, or null for the design of a room. Only this file is saved. */
  readonly designFile: FileId | null;
  /** The open design is the stored file that `directory` names. A design from a room is not. */
  readonly localFileOpen: boolean;
  /** The file that was open when this tab went into its room, or null when it started in a room. */
  readonly fileBeforeRoom: FileId | null;
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
};

/** Set while a batch of saved rows exports, so a second one cannot mix its files into it. */
let exportingRows = false;

/** Space consecutive browser downloads slightly so Chromium/Safari do not drop bursts. */
const multiDownloadDelay = Duration.millis(120);

const download = Effect.fn("document.download")(function* (blob: Blob, name: string) {
  yield* Effect.try({
    try: () => {
      const a = document.createElement("a");
      const url = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      a.href = url;
      a.download = name;
      a.click();
    },
    catch: () => new StorageFailure({ reason: "Download failed" }),
  });
});

/** Say which installed fonts went into a file, and which fonts are not there. */
function formatFonts(missing: readonly string[], embedded: readonly string[] = []): string {
  return (
    (embedded.length > 0 ? " (fonts included: " + embedded.join(", ") + ")" : "") +
    (missing.length > 0 ? " (missing fonts: " + missing.join(", ") + ")" : "")
  );
}

function formatDownloadSummary(
  name: string,
  missingFonts: readonly string[],
  warnings?: readonly string[],
  embeddedFonts?: readonly string[],
): string {
  const base = "Downloaded " + name + formatFonts(missingFonts, embeddedFonts);

  return warnings !== undefined && warnings.length > 0 ? base + " · " + warnings.join(" ") : base;
}

function layerCodeContext(current: State, layerId: LayerId): CopyCodeContext {
  let link: string | undefined;

  if (
    typeof window !== "undefined" &&
    window.location.origin !== "" &&
    window.location.origin !== "null"
  ) {
    const collabSnap = collab.getSnapshot();

    const context: DeepLinkContext = desktopKey
      ? { kind: "desktop" }
      : collabSnap.roomId !== null && collabSnap.wsUrl !== null
        ? { kind: "room", roomId: collabSnap.roomId, wsUrl: collabSnap.wsUrl }
        : { kind: "local", fileId: current.directory.current.id };

    link = buildDeepLink({
      origin: window.location.origin,
      pathname: window.location.pathname,
      context,
      pageId: current.design.activePageId,
      layerId,
    }).url;
  }

  return {
    ...(link !== undefined && { link }),
    linkedComponents: linkedComponentIndex(current.design),
  };
}

const sendLayer = Effect.fn("layer.send")(function* (
  scene: Scene,
  layer: Layer,
  request: ExportRequest,
  fileName?: string,
) {
  const current = yield* SubscriptionRef.get(state);
  const context = layerCodeContext(current, layer.id);

  if (request.destination === "clipboard") return yield* copyLayer(scene, layer, request, context);

  const exported = yield* exportLayer(scene, layer, request, fileName, context);
  yield* download(exported.blob, exported.name);
  const warnings = "warnings" in exported ? exported.warnings : undefined;
  const embedded = "embeddedFonts" in exported ? exported.embeddedFonts : undefined;

  return formatDownloadSummary(exported.name, exported.missingFonts, warnings, embedded);
});

const initial = desktopKey
  ? { design: fromSheet(sample), directory: firstFile(), readable: true, message: "" }
  : collab.isCollaborative()
    ? {
        design: fromSheet({ version: 1, name: "Connecting…", layers: [] }),
        directory: firstFile(),
        readable: true,
        message: "",
      }
    : Effect.runSync(
        loadFiles(typeof window === "undefined" ? undefined : fileAtStart(readPageStart())).pipe(
          Effect.match({
            onFailure: (error) => ({
              design: fromSheet(sample),
              directory: firstFile(),
              readable: false,
              message:
                (Predicate.isTagged(error, "StorageFailure") ? error.reason : "Could not load") +
                ". Autosave paused.",
            }),
            onSuccess: (files) => files,
          }),
        ),
      );

const state = Effect.runSync(
  SubscriptionRef.make<State>({
    file: Symbol(),
    design: initial.design,
    replica: collab.isCollaborative() ? designToReplica(initial.design) : null,
    directory: initial.directory,
    sheet: project(initial.design),
    message: initial.message,
    autosave: initial.readable ? "ready" : "paused",
    designFile: collab.isCollaborative() ? null : initial.directory.current.id,
    localFileOpen: desktopKey === undefined && !collab.isCollaborative() && initial.readable,
    fileBeforeRoom: null,
    past: [],
    future: [],
  }),
);

function saveProblem(error: StorageFailure | FilesChanged | Schema.SchemaError): string {
  if (Predicate.isTagged(error, "StorageFailure")) return error.reason;

  return Predicate.isTagged(error, "FilesChanged")
    ? "Files changed in another tab"
    : "Could not encode document";
}

function saveRefused({ autosave }: State): boolean {
  return autosave === "failed" || autosave === "outdated";
}

/** Why a change to the files was not stored, or undefined when it was. */
function libraryProblem({ autosave }: State): LibraryFailure | undefined {
  if (autosave === "ready") return undefined;

  return new LibraryFailure({ code: autosave === "outdated" ? "FilesChanged" : "SaveFailed" });
}

const persist = Effect.fn("document.persist")(function* (
  next: State,
  before: State,
  saveDirectory: boolean = before.directory !== next.directory,
) {
  if (desktopKey || collab.isCollaborative()) return { ...next, message: "" };

  if (next.autosave === "paused") return { ...next, message: "Autosave paused. Download a copy." };

  // Saving a design into another file would replace that file.
  if (next.designFile !== next.directory.current.id) {
    const message = "This design is not saved in My files. Download a copy.";

    return { ...next, autosave: "failed" as const, message };
  }

  return yield* saveFiles(before, next).pipe(
    Effect.match({
      onSuccess: (directory): State => ({
        ...next,
        directory,
        autosave: "ready",
        localFileOpen: true,
        message: "Saved locally",
      }),
      onFailure: (error): State => ({
        ...(saveDirectory ? before : next),
        autosave: Predicate.isTagged(error, "FilesChanged") ? "outdated" : "failed",
        message: saveProblem(error) + ". Download a copy.",
      }),
    }),
  );
});

function switchTo(current: State, target: FileEntry) {
  return {
    file: Symbol(),
    directory: changeFile(current.directory, current.design, target),
    design: target.design,
    designFile: target.id,
    replica: null,
    sheet: project(target.design),
  };
}

/** Change the steps that an open text keeps for redo in the same way as the history itself. */
function withRedo(
  entry: HistoryEntry,
  change: (history: readonly HistoryEntry[]) => readonly HistoryEntry[],
): HistoryEntry {
  const redo = entry.merge?.redo;

  return entry.merge === undefined || redo === undefined
    ? entry
    : { ...entry, merge: { ...entry.merge, redo: change(redo) } };
}

// A historical file switch must never reopen an archived or missing file or roll back a rename.
function libraryHistory(current: State, directory: Directory) {
  const hidden = archivedFolders(directory.folders);
  const names = new Map(current.directory.files.map((file) => [file.id, file.design.name]));
  const usable = new Set<FileId>([directory.current.id]);

  for (const file of directory.files) {
    const stale =
      file.archived === true ||
      (file.folder !== null && hidden.has(file.folder)) ||
      (names.get(file.id) ?? file.design.name) !== file.design.name;

    if (!stale) usable.add(file.id);
  }

  function trim(history: readonly HistoryEntry[]) {
    const last = history.findLastIndex((item) => !usable.has(item.fileId));

    return last < 0 ? history : history.slice(last + 1);
  }

  return {
    past: trim(current.past).map((entry) => withRedo(entry, trim)),
    future: trim(current.future),
  };
}

function renameSteps(
  history: readonly HistoryEntry[],
  fileId: FileId,
  from: string,
  name: string,
): readonly HistoryEntry[] {
  return history.map((item) => {
    const entry = withRedo(item, (redo) => renameSteps(redo, fileId, from, name));

    return entry.kind === "snapshot" && entry.fileId === fileId && entry.design.name === from
      ? { ...entry, design: { ...entry.design, name } }
      : entry;
  });
}

/** Bring in what other tabs did to the files. The open design stays as it is, except for its name. */
const withNews = Effect.fn("document.withNews")(function* (current: State) {
  const { directory, name, replaced, archived } = yield* refreshFiles(current);
  let next = current;

  if (directory !== current.directory)
    next = { ...current, directory, ...libraryHistory(current, directory) };

  if (name !== current.design.name) {
    const from = current.design.name;
    const design = { ...current.design, name };

    next = {
      ...next,
      design,
      sheet: project(design),
      past: renameSteps(next.past, directory.current.id, from, name),
      future: renameSteps(next.future, directory.current.id, from, name),
    };
  }

  if (replaced && current.autosave === "ready")
    next = {
      ...next,
      autosave: "outdated",
      message: "Files changed in another tab. Download a copy.",
    };

  return { next, archived };
});

function followsFiles(current: State): boolean {
  return (
    desktopKey === undefined &&
    !collab.isCollaborative() &&
    current.localFileOpen &&
    current.autosave !== "paused"
  );
}

/** The latest files, for a change to the list. Problems show up when that change is saved. */
function withLatestFiles(current: State): Effect.Effect<State> {
  if (!followsFiles(current)) return Effect.succeed(current);

  return withNews(current).pipe(
    Effect.map(({ next }) => next),
    Effect.orElseSucceed(() => current),
  );
}

/** Open a design as a new file. Undo goes back to the file before it. */
function openNewFile(current: State, design: DesignFile) {
  const entry: HistoryEntry = {
    ...mark(undefined),
    kind: "snapshot",
    design: current.design,
    fileId: current.directory.current.id,
    returnPage: design.activePageId,
  };

  const now = Date.now();

  return persist(
    {
      ...current,
      ...switchTo(current, {
        id: FileId.make(crypto.randomUUID()),
        folder: null,
        design,
        createdAt: now,
        updatedAt: now,
      }),
      past: [...current.past.slice(-99), entry],
      future: [],
    },
    current,
  );
}

/** Save an edit as one step of the history. */
function record(...edit: Parameters<typeof store>) {
  const [current] = edit;

  return store(...edit).pipe(
    Effect.map((next) => {
      const notice = saveRefused(next) ? undefined : hiddenStyles(current.sheet, next.sheet);

      return notice === undefined ? next : { ...next, message: notice };
    }),
  );
}

function store(
  current: State,
  design: DesignFile,
  fileChange = false,
  syncFrom?: Replica | null,
  merge?: MergeOption,
) {
  if (fileChange) {
    if (collab.isCollaborative()) {
      return Effect.succeed({ ...current, message: ROOM_FILE_SWITCH_NOTICE });
    }

    return withLatestFiles(current).pipe(Effect.flatMap((fresh) => openNewFile(fresh, design)));
  }

  // Outside a collaborative room, keep exact document snapshots without running diffReplica or normalizeReplica.
  if (!collab.isCollaborative()) {
    const joined = burst(current, merge);

    const reverted =
      joined?.kind === "snapshot" &&
      joined.merge?.session === true &&
      Equal.equals(design, joined.design);

    const redo = joined === undefined ? current.future : joined.merge?.redo;

    const entry: HistoryEntry = {
      ...mark(merge, redo),
      kind: "snapshot",
      design: current.design,
      fileId: current.directory.current.id,
      returnPage: design.activePageId,
    };

    const directory: Directory = {
      ...current.directory,
      current: { ...current.directory.current, updatedAt: Date.now() },
    };

    return persist(
      {
        ...current,
        directory,
        design,
        replica: null,
        sheet: project(design),
        past: reverted
          ? current.past.slice(0, -1)
          : joined?.kind === "snapshot"
            ? [
                ...current.past.slice(0, -1),
                { ...joined, ...mark(merge, redo), selection: joined.selection },
              ]
            : [...current.past.slice(-99), entry],
        future: reverted ? (redo ?? []) : [],
      },
      current,
      false,
    );
  }

  if (collab.isReadOnly()) {
    return Effect.succeed({ ...current, message: "View-only access: edits are disabled." });
  }

  const baseReplica = current.replica ?? designToReplica(current.design);
  const patch = diffReplica(baseReplica, design, collab.allocateOpId());

  const outgoing = syncFrom == null ? patch : diffReplica(syncFrom, design, collab.allocateOpId());

  if (outgoing.ops.length > 0) {
    const sizeCheck = collab.checkPatchSize(outgoing);

    if (!sizeCheck.ok) {
      return Effect.succeed({ ...current, message: sizeCheck.message });
    }
  }

  const deltas = captureUndoEntry(baseReplica, patch);
  const nextReplica = applyPatch(baseReplica, patch);

  if (outgoing.ops.length > 0) collab.enqueueLocalPatch(outgoing);

  const joined = burst(current, merge);

  const combined =
    joined?.kind === "patch"
      ? mergeUndoEntries(joined.deltas, deltas, nextReplica, {
          session: joined.merge?.session === true,
        })
      : undefined;

  const reverted =
    joined?.kind === "patch" &&
    joined.merge?.session === true &&
    combined !== undefined &&
    combined.length === 0;

  const redo = joined === undefined ? current.future : joined.merge?.redo;

  const entry: HistoryEntry = {
    ...mark(merge, redo),
    kind: "patch",
    fileId: current.directory.current.id,
    returnPage: design.activePageId,
    beforePage: current.design.activePageId,
    deltas: combined ?? deltas,
  };

  return persist(
    {
      ...current,
      design,
      replica: nextReplica,
      sheet: project(design),
      past: reverted
        ? current.past.slice(0, -1)
        : [...(combined ? current.past.slice(0, -1) : current.past.slice(-99)), entry],
      future: reverted ? (redo ?? []) : [],
    },
    current,
  );
}

type Replacement = {
  readonly syncFrom?: Replica | null | undefined;
  readonly merge?: MergeOption | undefined;
  readonly shown?: Shown;
};

function replace(
  current: State,
  sheet: Sheet,
  { syncFrom, merge, shown = shownLayers(current.sheet) }: Replacement = {},
) {
  const next = withSheet(current.design, tidyDrawings(current.sheet, sheet), shown);

  return next === current.design
    ? Effect.succeed({ ...current, message: STRUCTURE_NOTICE })
    : record(
        current,
        dropLostOverrideTokens(reconcileTokens(next, current.design)),
        false,
        syncFrom,
        merge,
      );
}

/** Apply one command to the open page. */
const runCommand = Effect.fnUntraced(function* (current: State, command: Command) {
  const shown = shownLayers(current.sheet);
  const sheet = yield* commit(current.sheet, command, shown);

  return yield* replace(current, sheet, { shown });
});

/** A second digit can replace the first only while its exact revision is current. */
export type OpacityEntry = {
  readonly before: State;
  readonly after: State;
  readonly selection: ReadonlySet<LayerId>;
  readonly digit: number;
  readonly at: number;
};

type OpacityInput =
  | { readonly kind: "value"; readonly opacity: number }
  | {
      readonly kind: "digit";
      readonly digit: number;
      readonly at: number;
      readonly previous: OpacityEntry | undefined;
    };

const digitWindowMs = 750;

const setOpacity = Effect.fn("document.setOpacity")(function* (
  selection: ReadonlySet<LayerId>,
  input: OpacityInput,
) {
  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      const pair =
        input.kind === "digit" &&
        input.previous?.after === current &&
        input.previous.selection === selection &&
        input.at >= input.previous.at &&
        input.at - input.previous.at <= digitWindowMs
          ? input.previous
          : undefined;

      const before = pair?.before ?? current;

      const opacity =
        input.kind === "value" ? input.opacity : opacityValue(input.digit, pair?.digit);

      const edits = new Map<LayerId, { opacity: number }>();

      for (const layer of editableRoots(before.sheet.layers, selection)) {
        if (layer.opacity !== opacity) edits.set(layer.id, { opacity });
      }

      let after = current;

      if (edits.size > 0) {
        const sheet = yield* commit(before.sheet, { kind: "change", edits });
        after = yield* replace(before, sheet, {
          syncFrom: pair !== undefined ? current.replica : undefined,
        });
      } else if (before !== current) {
        if (collab.isCollaborative()) {
          const base = current.replica ?? designToReplica(current.design);
          const revertPatch = diffReplica(base, before.design, collab.allocateOpId());

          if (revertPatch.ops.length > 0) collab.enqueueLocalPatch(revertPatch);
        }

        after = yield* persist(before, current);
      }

      const pending =
        input.kind === "digit" && pair === undefined
          ? { before, after, selection, digit: input.digit, at: input.at }
          : undefined;

      return [pending, after] as const;
    }).pipe(
      Effect.catchTag("SchemaError", () =>
        Effect.succeed([undefined, { ...current, message: "Invalid opacity" }] as const),
      ),
    ),
  );
});

function designAction<
  Action extends {
    readonly kind: string;
    readonly layerId?: LayerId;
    readonly frameId?: LayerId;
  },
  Failure extends { readonly reason: string },
>(change: (design: DesignFile, command: Action) => Effect.Effect<DesignFile, Failure>) {
  return (command: Action) => {
    return Effect.runSync(
      SubscriptionRef.modifyEffect(state, (current) =>
        change(current.design, command).pipe(
          Effect.matchEffect({
            onFailure: ({ reason }) => Effect.succeed([reason, current] as const),
            onSuccess: (design): Effect.Effect<readonly [string | undefined, State]> => {
              if (design === current.design) return Effect.succeed([undefined, current] as const);

              // Binding a token edits a single slot. Global token edits already update every use.
              const target = command.layerId ?? command.frameId;

              const linked =
                target === undefined
                  ? design
                  : propagateComponents(design, current.design, shownLayers(current.sheet));

              if (
                target !== undefined &&
                findLostEdit(current.design, design, linked, { changed: [target], removed: [] }) !==
                  undefined
              )
                return Effect.succeed([lostEditReason, current] as const);

              return record(
                current,
                dropLostOverrideTokens(
                  linked === design ? design : reconcileTokens(linked, design),
                ),
              ).pipe(Effect.map((next) => [undefined, next] as const));
            },
          }),
        ),
      ),
    );
  };
}

function pageCommand(command: PageCommand, merge?: string) {
  // A text that is open belongs to the page that goes away.
  if (command.kind === "select") saveOpenPageEdit();

  Effect.runSync(
    SubscriptionRef.updateEffect(state, (current) => {
      const design = changePage(current.design, command);

      if (design === current.design) return Effect.succeed(current);

      if (command.kind === "select")
        return persist({ ...current, design, sheet: project(design) }, current);

      return record(current, design, false, undefined, merge);
    }),
  );
}

/** Switch the active page in memory without writing to browser storage or undo history. */
function viewPage(id: PageId) {
  saveOpenPageEdit();

  Effect.runSync(
    SubscriptionRef.update(state, (current) => {
      const design = changePage(current.design, { kind: "select", id });

      if (design === current.design) return current;

      return { ...current, design, sheet: project(design) };
    }),
  );
}

/** Undo or redo opening a file. The file opens as storage has it, also after a change in another tab. */
const stepToFile = Effect.fn("document.stepToFile")(function* (shown: State, forward: boolean) {
  const current = yield* withLatestFiles(shown);
  const from = forward ? current.future : current.past;
  const entry = from.at(-1);
  const target = current.directory.files.find((file) => file.id === entry?.fileId);

  if (entry?.kind !== "snapshot" || target === undefined)
    return { ...current, message: "The file of this step is no longer in My files." };

  const previous: HistoryEntry = {
    ...mark(undefined),
    kind: "snapshot",
    design: changePage(current.design, { kind: "select", id: entry.returnPage }),
    fileId: current.directory.current.id,
    returnPage: entry.design.activePageId,
  };

  const unchanged = yield* Effect.orElseSucceed(
    sameContent(entry.design, target.design),
    () => false,
  );

  // Older steps of a file that another tab changed would take that change back.
  const rest = unchanged ? from.slice(0, -1) : [];

  return yield* persist(
    {
      ...current,
      ...switchTo(current, unchanged ? { ...target, design: entry.design } : target),
      past: forward ? [...current.past, previous] : rest,
      future: forward ? rest : [...current.future, previous],
    },
    current,
  );
});

/** Returns the layers to select again, or undefined when nothing was undone or redone. */
function stepOnce(forward: boolean): readonly LayerId[] | undefined {
  const before = Effect.runSync(SubscriptionRef.get(state));
  const latest = (forward ? before.future : before.past).at(-1);

  Effect.runSync(
    SubscriptionRef.updateEffect(state, (current) => {
      const from = forward ? current.future : current.past;
      const entry = from.at(-1);

      if (entry === undefined) return Effect.succeed(current);

      if (entry.kind === "snapshot" && entry.fileId !== current.directory.current.id)
        return stepToFile(current, forward);

      if (entry.kind === "snapshot") {
        const previous: HistoryEntry = {
          ...mark(undefined),
          kind: "snapshot",
          design: changePage(current.design, { kind: "select", id: entry.returnPage }),
          fileId: current.directory.current.id,
          returnPage: entry.design.activePageId,
        };

        return persist(
          {
            ...current,
            design: entry.design,
            replica: null,
            sheet: project(entry.design),
            past: forward ? [...current.past, previous] : from.slice(0, -1),
            future: forward ? from.slice(0, -1) : [...current.future, previous],
          },
          current,
        );
      }

      if (collab.isReadOnly()) {
        return Effect.succeed({ ...current, message: "View-only access: edits are disabled." });
      }

      const baseReplica = current.replica ?? designToReplica(current.design);
      const { patch, inverse } = buildUndoPatch(baseReplica, entry.deltas, collab.allocateOpId());

      if (collab.isCollaborative() && patch.ops.length > 0) {
        const sizeCheck = collab.checkPatchSize(patch);

        if (!sizeCheck.ok) return Effect.succeed({ ...current, message: sizeCheck.message });
        collab.enqueueLocalPatch(patch);
      }

      const nextReplica = applyPatch(baseReplica, patch);
      const nextDesign = normalizeReplica(nextReplica, entry.beforePage);

      const flipped: HistoryEntry = {
        ...mark(undefined),
        ...(entry.gesture !== undefined && { gesture: entry.gesture }),
        kind: "patch",
        fileId: current.directory.current.id,
        returnPage: entry.beforePage,
        beforePage: entry.returnPage,
        deltas: inverse,
      };

      return persist(
        {
          ...current,
          design: nextDesign,
          replica: nextReplica,
          sheet: project(nextDesign),
          past: forward ? [...current.past, flipped] : from.slice(0, -1),
          future: forward ? from.slice(0, -1) : [...current.future, flipped],
        },
        current,
      );
    }),
  );

  const after = Effect.runSync(SubscriptionRef.get(state));

  return latest === undefined || after.design === before.design ? undefined : latest.selection;
}

/** {@link stepOnce} for all steps of one long edit. */
function step(forward: boolean): readonly LayerId[] | undefined {
  const next = () => {
    const current = Effect.runSync(SubscriptionRef.get(state));

    return forward ? current.future : current.past;
  };

  const gesture = next().at(-1)?.gesture;
  const goesOn = () => gesture !== undefined && next().at(-1)?.gesture === gesture;
  let restored = stepOnce(forward);

  while (goesOn()) {
    const { length } = next();
    restored = stepOnce(forward) ?? restored;

    // A refused step stays where it is.
    if (next().length === length) break;
  }

  return restored;
}

function report(message: string) {
  return SubscriptionRef.update(state, (current) => ({ ...current, message }));
}

function readFile(file: File) {
  return Effect.tryPromise({
    try: () => file.text(),
    catch: () => new StorageFailure({ reason: "Read failed" }),
  });
}

const loadTokens = Effect.fn("document.importTokens")(function* (file: File) {
  const target = yield* SubscriptionRef.get(state);
  const source = yield* readFile(file);

  return yield* SubscriptionRef.updateEffect(state, (current) =>
    Effect.gen(function* () {
      if (target.file !== current.file || target.design !== current.design)
        return yield* new StaleDocument();
      const { design, skipped } = yield* importTokens(current.design, source);

      const left =
        skipped.length === 0
          ? ""
          : ". Could not read " + skipped.map(({ path }) => path).join(", ");

      if (design === current.design)
        return { ...current, message: "Tokens already imported" + left };
      const next = yield* record(current, design);

      return saveRefused(next) ? next : { ...next, message: "Imported tokens" + left };
    }),
  );
});

type ImageTarget =
  | {
      kind: "add";
      at: Point;
      density: number;
      fresh: () => LayerId;
      onMeasure?: (
        index: number,
        size: { readonly width: number; readonly height: number },
      ) => void;
      /** The file at `index` cannot be read, so its place in the row goes to the next one. */
      onFail?: (index: number) => void;
    }
  | { kind: "replace"; ids: readonly LayerId[]; index: number };

type ImageProblem = {
  readonly file: string;
  readonly reason: string;
  /** The file is fine, but what it holds has no place in the document. */
  readonly wasRead: boolean;
};

/** Say which files of a batch are missing, and why when it was one or when they could be read. */
function imageProblems(failures: readonly ImageProblem[]): string {
  const named = failures.filter(({ wasRead }) => wasRead || failures.length === 1);
  const unread = failures.filter((failure) => !named.includes(failure));

  return [
    ...Array.from(
      Map.groupBy(named, ({ reason }) => reason),
      ([reason, files]) => files.map(({ file }) => file).join(", ") + ": " + reason,
    ),
    ...(unread.length === 0 ? [] : ["Could not read " + unread.map(({ file }) => file).join(", ")]),
  ].join(" ");
}

const notRead = (reason: string) => ({ kind: "failed", reason, wasRead: false }) as const;

/**
 * Decode the batch before writing. The pictures land on the page they were given to, whatever
 * another person changed there meanwhile, and never on another page or file.
 */
const placeImages = Effect.fn("document.images")(function* (
  files: readonly File[],
  target: ImageTarget,
) {
  const before = yield* SubscriptionRef.get(state);

  if (target.kind === "add" && target.onMeasure !== undefined) {
    const density = Math.max(1, target.density);
    const reportMeasure = target.onMeasure;

    yield* Effect.forEach(
      files,
      (file, index) => {
        if (file.type === "image/svg+xml" || /\.svg$/i.test(file.name) || file.size < 16)
          return Effect.void;

        return Effect.tryPromise({
          try: () => measureImageFile(file),
          catch: () => undefined,
        }).pipe(
          Effect.tap((measured) =>
            Effect.sync(() => {
              if (measured !== undefined) {
                reportMeasure(index, {
                  width: measured.width / density,
                  height: measured.height / density,
                });
              }
            }),
          ),
          Effect.ignore,
        );
      },
      { concurrency: "unbounded" },
    );
  }

  const failures: ImageProblem[] = [];
  let vectorLayers = 0;
  let vectorChars = 0;

  const read = yield* Effect.forEach(files, (file, index) =>
    Effect.gen(function* () {
      const name = file.name.replace(/\.[^.]+$/, "") || "Image";

      if (target.kind === "add" && (file.type === "image/svg+xml" || /\.svg$/i.test(file.name))) {
        const { layers } = yield* importSvg(yield* readFile(file), target.at, target.fresh, name);

        if (vectorLayers + layers.length > maxImportedLayers)
          return { kind: "failed", reason: tooManyTogether, wasRead: true } as const;
        vectorChars += yield* refuseUnsavable(layers, vectorChars);
        vectorLayers += layers.length;
        const [root, ...children] = layers;
        target.onMeasure?.(index, { width: root.width, height: root.height });

        return { kind: "vector", width: root.width, height: root.height, root, children } as const;
      }

      const fill = yield* readImage(file);

      // A picture has as many pixels as the screen, so a screenshot keeps the size it had there.
      const density = target.kind === "add" ? Math.max(1, target.density) : 1;
      const width = fill.width / density;
      const height = fill.height / density;

      if (target.kind === "add") target.onMeasure?.(index, { width, height });

      return {
        kind: "raster",
        width,
        height,
        fill,
        name,
      } as const;
    }).pipe(
      Effect.catchTags({
        ImageFailure: ({ reason }) => Effect.succeed(notRead(reason)),
        SvgImportError: ({ reason }) => Effect.succeed(notRead(reason)),
        SnapshotImportError: ({ reason }) =>
          Effect.succeed({ kind: "failed", reason, wasRead: true } as const),
        StorageFailure: ({ reason }) => Effect.succeed(notRead(reason)),
      }),
      Effect.tap((result) =>
        Effect.sync(() => {
          if (result.kind !== "failed") return;
          failures.push({ file: file.name, reason: result.reason, wasRead: result.wasRead });

          if (target.kind === "add") target.onFail?.(index);
        }),
      ),
    ),
  );

  const images = read.filter((image) => image.kind !== "failed");

  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      if (
        current.file !== before.file ||
        current.design.activePageId !== before.design.activePageId
      )
        return yield* new StaleDocument();
      const first = images[0];

      if (!first) {
        const [only] = failures;

        if (only === undefined) return [[], current] as const;
        const message = files.length === 1 ? only.reason : imageProblems(failures);

        return [[], { ...current, message }] as const;
      }

      let command: Command;
      let ids: readonly LayerId[];

      if (target.kind === "replace") {
        const layers = editableRoots(current.sheet.layers, new Set(target.ids));
        const svgGroups = svgGroupIds(current.sheet.layers);

        if (
          first.kind !== "raster" ||
          layers.length !== target.ids.length ||
          layers.some((layer) => !canStyleLayer(layer, svgGroups)) ||
          images.length !== 1 ||
          !sameTargetFills(before.sheet.layers, layers, target.index)
        )
          return yield* new StaleDocument();

        ids = target.ids;
        const edits = new Map<LayerId, Patch>();

        for (const layer of layers) {
          const existing = paintLayer(layer, target.index).fill;

          const fit =
            !Predicate.isString(existing) && existing.kind === "image"
              ? existing.fit
              : first.fill.fit;

          const patch = paintPatch(layer, target.index, {
            fill: { ...first.fill, fit },
            fillEnabled: true,
          });

          // A layer that nobody has named takes the name of its picture.
          edits.set(layer.id, layer.name === layer.kind ? { ...patch, name: first.name } : patch);
        }

        command = { kind: "change", edits };
      } else {
        let left = target.at.x - first.width / 2;
        const layers: Layer[] = [];

        for (const image of images) {
          if (image.kind === "vector") layers.push({ ...image.root, x: left }, ...image.children);
          else {
            const { width, height, name, fill } = image;

            const layer = newLayer(target.fresh(), "Rectangle", {
              x: left,
              y: target.at.y - height / 2,
              width,
              height,
            });

            layers.push({ ...layer, name, fill });
          }

          left += image.width + 24;
        }

        ids = layers.flatMap((layer) => (layer.parent === null ? [layer.id] : []));
        command = { kind: "add", layers };
      }

      const next = yield* runCommand(current, command);

      if (failures.length === 0 || saveRefused(next)) return [ids, next] as const;
      const placed = next.message === "" ? "" : next.message + " · ";

      return [ids, { ...next, message: placed + imageProblems(failures) }] as const;
    }),
  );
});

/** Whether the fills to replace are still the ones the person saw when they chose the picture. */
function sameTargetFills(before: readonly Layer[], now: readonly Layer[], index: number): boolean {
  const seen = new Map(before.map((layer) => [layer.id, layer]));

  return now.every((layer) => {
    const earlier = seen.get(layer.id);

    return (
      earlier !== undefined &&
      Equal.equals(paintLayer(earlier, index).fill, paintLayer(layer, index).fill)
    );
  });
}

type SnapshotLosses = Pick<SnapshotImportResult, "omissions" | "copied">;

function withSnapshotOmissions(next: State, { omissions, copied }: SnapshotLosses): State {
  if (next.autosave !== "ready") return next;

  const notes = [
    // The desktop app says nothing about a change that it saves later.
    ...(next.message === "" ? [] : [next.message]),
    ...(copied === undefined
      ? []
      : [`Copied the first ${String(copied.elements)} of ${String(copied.total)} elements`]),
    ...(omissions.length === 0 ? [] : ["Web snapshot omitted " + omissions.join(", ")]),
  ];

  return { ...next, message: notes.join(" · ") };
}

/**
 * What cannot be saved would be gone after the next reload.
 *
 * @param before - Letters of the files before this one that are not saved yet.
 * @returns Letters that these layers take.
 */
const refuseUnsavable = Effect.fnUntraced(function* (layers: readonly Layer[], before: number = 0) {
  const problem = importProblem(layers);

  if (problem !== undefined) return yield* new SnapshotImportError({ reason: problem });
  const { localFileOpen } = yield* SubscriptionRef.get(state);

  const chars = JSON.stringify(layers).length;

  if (!localFileOpen || hasStorageRoom(before + chars)) return chars;

  return yield* new SnapshotImportError({
    reason:
      before > 0
        ? "This browser has no room left to save this file too."
        : "This browser has no room left to save this. Nothing was added. " +
          "Use a smaller part or delete files you no longer need.",
  });
});

const captureSnapshot = Effect.fn("document.webSnapshot")(function* (
  source: string | File,
  options: SnapshotCaptureOptions,
  fresh: () => LayerId,
) {
  const target = yield* SubscriptionRef.get(state);
  const html = source instanceof File ? yield* readFile(source) : source;
  const imported = yield* importWebSnapshot(html, options, fresh);
  yield* refuseUnsavable(imported.layers);

  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      if (
        current.file !== target.file ||
        current.design.activePageId !== target.design.activePageId
      )
        return yield* new StaleDocument();
      const next = yield* runCommand(current, { kind: "add", layers: imported.layers });

      return [imported.root, withSnapshotOmissions(next, imported)] as const;
    }),
  );
});

/** A paste with more elements or characters than this can stop the editor for some seconds. */
const largePaste = { elements: 1_000, characters: 1_000_000 };

/** Say that a large paste begins, and wait until the person can see it. */
const announceLarge = Effect.fnUntraced(function* (source: string) {
  const elements =
    source.length < largePaste.elements ? 0 : (source.match(/<[a-z]/gi)?.length ?? 0);

  if (elements < largePaste.elements && source.length < largePaste.characters) return;
  yield* report("Pasting a large page…");
  yield* Effect.promise(nextPaint);
});

/** Markup of a page or of copied code, together with the pictures that it names. */
const readMarkup = Effect.fnUntraced(function* (source: string) {
  yield* announceLarge(source);
  const markup = jsxToHtml(source) ?? source;

  return { markup, images: yield* resolveHtmlRemoteImages(markup) };
});

const paste = Effect.fn("document.paste")(function* (
  source: string | File,
  center: Point,
  fresh: () => LayerId,
) {
  const target = yield* SubscriptionRef.get(state);
  const html = source instanceof File ? yield* readFile(source) : source;

  if (isWebSnapshotMarkup(html)) {
    const fileName = source instanceof File ? source.name.replace(/\.[^.]+$/, "").trim() : "";

    const origin = {
      x: Math.round(center.x - defaultSnapshotViewportWidth / 2),
      y: Math.round(center.y - 450),
    };

    yield* announceLarge(html);

    const options: SnapshotCaptureOptions =
      fileName === ""
        ? { viewportWidth: defaultSnapshotViewportWidth, origin }
        : { viewportWidth: defaultSnapshotViewportWidth, origin, name: fileName };

    const imported = yield* importWebSnapshot(html, options, fresh);
    yield* refuseUnsavable(imported.layers);

    return yield* SubscriptionRef.modifyEffect(state, (current) =>
      Effect.gen(function* () {
        if (
          current.file !== target.file ||
          current.design.activePageId !== target.design.activePageId
        )
          return yield* new StaleDocument();
        const next = yield* runCommand(current, { kind: "add", layers: imported.layers });

        return [imported.root, withSnapshotOmissions(next, imported)] as const;
      }),
    );
  }

  const { markup, images } = yield* readMarkup(html);

  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      if (
        current.file !== target.file ||
        current.design.activePageId !== target.design.activePageId
      )
        return yield* new StaleDocument();

      const {
        layers,
        root,
        skipped,
        failedImages,
        notes: importNotes,
      } = yield* importHtml(markup, center, fresh, current.design, { images, page: true });

      yield* refuseUnsavable(layers);
      const next = yield* runCommand(current, { kind: "add", layers });
      const notes: string[] = [];

      if (failedImages.length > 0) notes.push(failedImagesText(failedImages));

      if (skipped) notes.push("Some HTML omitted");

      for (const note of importNotes) {
        if (!notes.includes(note)) notes.push(note);
      }

      const message = notes.length === 0 ? next.message : next.message + " · " + notes.join(" · ");

      return [root, { ...next, message }] as const;
    }),
  );
});

class StaleDocument extends Schema.TaggedError<StaleDocument, { readonly brand: unique symbol }>()(
  "StaleDocument",
  {},
) {}

/** A batch edits a private snapshot. Only publish it if the live file and revision still match. */
const edit = Effect.fn("document.edit")(function* (
  file: symbol,
  before: DesignFile,
  design: DesignFile,
  options?: { readonly propagated?: boolean },
) {
  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      if (current.file !== file || current.design !== before) return yield* new StaleDocument();

      const next =
        design === before
          ? current
          : yield* record(
              current,
              settleEdit(
                before,
                tidyFileDrawings(before, design),
                options?.propagated === true,
                shownLayers(current.sheet),
              ),
            );

      return [{ sheet: next.sheet, design: next.design }, next] as const;
    }),
  );
});

function withOmissions(next: State, omissions: readonly string[]): State {
  if (omissions.length === 0 || next.autosave !== "ready") return next;

  return { ...next, message: next.message + " · Figma import omitted " + omissions.join(", ") };
}

const figmaLayers = Effect.fn("document.figmaLayers")(function* (
  text: string,
  fresh: () => LayerId,
) {
  if (isFigmaBinaryClipboard(text)) {
    const archive = yield* decodeFigmaClipboard(text);
    const { design, omissions, missingImages } = yield* importFigmaArchive(archive, fresh);

    if (design.pages.length > 1) omissions.push("page boundaries");

    return {
      layers: design.pages.flatMap((page) => page.layers),
      omissions,
      missingImages,
      fileKey: archive.meta.fileKey ?? null,
    };
  }

  const payload = yield* figmaPayload(text);

  if (svgMarkup(payload)) {
    const { layers } = yield* importSvg(payload, { x: 0, y: 0 }, fresh, "Figma");

    return { layers, omissions: [], missingImages: noMissingImages, fileKey: null };
  }

  const { design, omissions, missingImages } = yield* importFigma(payload, fresh);

  if (design.pages.length > 1) omissions.push("page boundaries");

  return {
    layers: design.pages.flatMap((page) => page.layers),
    omissions,
    missingImages,
    fileKey: null,
  };
});

const noMissingImages: readonly MissingFigmaImage[] = [];

const noOmissions: readonly string[] = [];

const noFileKey: string | null = null;

const openFile = Effect.fn("document.open")(function* (file: File, fresh: () => LayerId) {
  const source = yield* readFile(file);

  const imported = figmaJson(source)
    ? { ...(yield* importFigma(source, fresh)), comments: [] as const }
    : {
        ...(yield* readDesignWithComments(source)),
        omissions: [],
        missingImages: noMissingImages,
      };

  yield* Effect.sync(saveOpenEdit);

  const nextFileId = yield* SubscriptionRef.modifyEffect(state, (current) =>
    record(current, imported.design, true).pipe(
      Effect.map((next) => {
        const final = withOmissions(next, imported.omissions);

        return [final.directory.current.id, final] as const;
      }),
    ),
  );

  commentStore.loadOpenedFileComments(nextFileId, imported.comments);

  return imported.missingImages;
});

type PasteOutcome = {
  readonly roots: readonly LayerId[];
  readonly pendingImages: PendingFigmaImages | null;
};

const pasteLayers = Effect.fn("document.pasteLayers")(function* (
  input: LayerSource,
  scene: Scene,
  selection: readonly Layer[],
  view: Box,
  fresh: () => LayerId,
) {
  const target = yield* SubscriptionRef.get(state);

  const imported = yield* Match.value(input.format).pipe(
    Match.when("figma", () => figmaLayers(input.text, fresh)),
    Match.when("snapshot", () =>
      importClipboardSnapshot(input.text, fresh).pipe(
        Effect.tap(({ layers }) => refuseUnsavable(layers)),
        Effect.map(({ layers, omissions, copied }) => ({
          layers,
          omissions,
          ...(copied !== undefined && { copied }),
          missingImages: noMissingImages,
          fileKey: noFileKey,
        })),
      ),
    ),
    Match.orElse(() =>
      decodeLayers(input.text).pipe(
        Effect.map((layers) => ({
          layers,
          omissions: noOmissions,
          missingImages: noMissingImages,
          fileKey: noFileKey,
        })),
      ),
    ),
  );

  const placed = placeBranches(imported.layers, scene, selection, view, fresh);
  const { roots, before } = placed;

  // The lines of a page are one pixel wide, and between two pixels they would blur.
  const layers =
    input.format === "snapshot"
      ? placed.layers.map((layer) =>
          roots.includes(layer.id)
            ? { ...layer, x: Math.round(layer.x), y: Math.round(layer.y) }
            : layer,
        )
      : placed.layers;

  const remapped = remapMissingFigmaImages(imported.layers, layers, imported.missingImages);

  const pendingImages: PendingFigmaImages | null =
    remapped.length > 0 ? { fileKey: imported.fileKey, items: remapped } : null;

  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      if (
        current.file !== target.file ||
        current.design.activePageId !== target.design.activePageId ||
        current.sheet !== target.sheet
      )
        return yield* new StaleDocument();
      const next = yield* runCommand(current, { kind: "add", layers, before });
      const outcome: PasteOutcome = { roots, pendingImages };

      const updated =
        input.format === "snapshot"
          ? withSnapshotOmissions(next, imported)
          : withOmissions(next, imported.omissions);

      return [outcome, updated] as const;
    }),
  );
});

class PasteSourceError extends Schema.TaggedError<
  PasteSourceError,
  { readonly brand: unique symbol }
>()("PasteSourceError", { reason: Schema.String }) {}

const targetSource = Effect.fn("document.targetSource")(function* (
  input: LayerSource,
  target: State,
  fresh: () => LayerId,
) {
  if (input.format === "native")
    return {
      layers: yield* decodeLayers(input.text),
      omissions: noOmissions,
      notes: noOmissions,
      missingImages: noMissingImages,
      fileKey: noFileKey,
    };

  if (input.format === "figma") {
    const imported = yield* figmaLayers(input.text, fresh);

    if (imported.layers.some((layer) => layer.parent === null && (layer.hidden || layer.locked)))
      return yield* new PasteSourceError({
        reason: "Cannot paste protected Figma layers here.",
      });

    return { ...imported, notes: noOmissions };
  }

  if (input.format === "snapshot") {
    const imported = yield* importClipboardSnapshot(input.text, fresh);
    yield* refuseUnsavable(imported.layers);

    if (imported.layers.some((layer) => layer.parent === null && (layer.hidden || layer.locked)))
      return yield* new PasteSourceError({
        reason: "Cannot paste protected snapshot layers here.",
      });

    return {
      layers: imported.layers,
      omissions: imported.omissions,
      notes: noOmissions,
      ...(imported.copied !== undefined && { copied: imported.copied }),
      missingImages: noMissingImages,
      fileKey: noFileKey,
    };
  }

  if (input.format === "unsupported")
    return yield* new PasteSourceError({ reason: "Copy layers, HTML or SVG before pasting." });
  const { markup, images } = yield* readMarkup(input.text);

  const imported = yield* importHtml(markup, { x: 0, y: 0 }, fresh, target.design, {
    images,
    page: true,
  });

  yield* refuseUnsavable(imported.layers);
  const [root] = imported.layers;

  if (imported.skipped || root.hidden || root.locked)
    return yield* new PasteSourceError({
      reason: "Cannot paste incomplete or protected markup here.",
    });

  if (imported.failedImages.length > 0)
    return yield* new PasteSourceError({ reason: failedImagesText(imported.failedImages) });

  return {
    layers: imported.layers,
    omissions: noOmissions,
    notes: imported.notes,
    missingImages: noMissingImages,
    fileKey: noFileKey,
  };
});

const pasteAt = Effect.fn("document.pasteAt")(function* (
  input: LayerSource,
  mode: PasteMode,
  selection: ReadonlySet<LayerId>,
  scene: Scene,
  fresh: () => LayerId,
) {
  const target = yield* SubscriptionRef.get(state);
  const imported = yield* targetSource(input, target, fresh);

  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      if (
        current.file !== target.file ||
        current.design.activePageId !== target.design.activePageId ||
        current.sheet !== target.sheet
      )
        return yield* new StaleDocument();
      const baseCopies = targetedCopies(imported.layers, scene, mode, fresh);
      const placedMissing: MissingFigmaImage[] = [];

      const copies = (targetLayer: Layer) => {
        const built = baseCopies(targetLayer);

        for (const item of remapMissingFigmaImages(
          imported.layers,
          built.layers,
          imported.missingImages,
        )) {
          placedMissing.push(item);
        }

        return built;
      };

      const result = yield* pasteAtTargets(current.sheet, selection, mode, copies);
      const next = yield* replace(current, result.sheet);

      const pendingImages: PendingFigmaImages | null =
        placedMissing.length > 0 ? { fileKey: imported.fileKey, items: placedMissing } : null;

      const outcome: PasteOutcome = { roots: result.roots, pendingImages };

      const told =
        input.format === "snapshot"
          ? withSnapshotOmissions(next, imported)
          : withOmissions(next, imported.omissions);

      const notes = Array.from(new Set(imported.notes), (note) => " · " + note).join("");

      return [outcome, { ...told, message: told.message + notes }] as const;
    }),
  );
});

function copySnapshot(
  encoded: Effect.Effect<string, Schema.SchemaError>,
  kind: "layers" | "styles",
) {
  return Effect.runPromise(
    encoded.pipe(
      Effect.flatMap(writeClipboardText),
      Effect.flatMap(() => report("Copied " + kind)),
      Effect.as(true),
      Effect.catchTags({
        ClipboardFailure: () =>
          Effect.as(report("Clipboard unavailable. Layers unchanged."), false),
        SchemaError: () => Effect.as(report("Could not copy " + kind + "."), false),
      }),
    ),
  );
}

const vectorizeTargetLayer = Effect.fn("document.vectorize")(function* (
  targetId: LayerId,
  replacement: readonly Layer[],
) {
  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    Effect.gen(function* () {
      const [editable] = editableRoots(current.sheet.layers, new Set([targetId]));
      const root = replacement[0];

      if (editable === undefined || root === undefined) return yield* new StaleDocument();

      const hasChildren = current.sheet.layers.some((layer) => layer.parent === targetId);

      // The layer may have changed while the dialog was open.
      if (!canVectorize(editable, hasChildren)) return yield* new StaleDocument();

      const withVectors = yield* commit(current.sheet, {
        kind: "add",
        layers: replacement,
        before: targetId,
      });

      const finalSheet = yield* commit(withVectors, {
        kind: "remove",
        ids: new Set([targetId]),
      });

      return [root.id, yield* replace(current, finalSheet)] as const;
    }),
  );
});

const applyTheme = Effect.fn("document.applyTheme")(function* (text: string) {
  yield* SubscriptionRef.updateEffect(state, (current) =>
    Effect.gen(function* () {
      const { design, summary } = yield* pasteTheme(current.design, text);
      const next = yield* record(current, design);
      const parts: string[] = [];

      if (summary.colorTokens > 0)
        parts.push(
          String(summary.colorTokens) + (summary.colorTokens === 1 ? " color" : " colors"),
        );

      if (summary.numberVariables > 0)
        parts.push(
          String(summary.numberVariables) +
            (summary.numberVariables === 1 ? " number" : " numbers"),
        );

      if (summary.typographyTokens > 0)
        parts.push(
          String(summary.typographyTokens) +
            (summary.typographyTokens === 1 ? " type token" : " type tokens"),
        );

      if (summary.themeTokens > 0)
        parts.push(
          String(summary.themeTokens) + (summary.themeTokens === 1 ? " token" : " tokens"),
        );

      if (summary.modesAdded > 0)
        parts.push(String(summary.modesAdded) + (summary.modesAdded === 1 ? " mode" : " modes"));

      const detail = parts.length > 0 ? " (" + parts.join(", ") + ")" : "";
      const renamed = summary.renamed > 0 ? " · " + String(summary.renamed) + " renamed" : "";

      return saveRefused(next) ? next : { ...next, message: "Pasted theme" + detail + renamed };
    }),
  );
});

/** A room keeps its ID for everyone in it. A file on this computer has only its own. */
const documentIdOf = (current: State): string =>
  collab.getSnapshot().roomId ?? current.directory.current.id;

const applyStyles = Effect.fn("document.applyStyles")(function* (
  text: string,
  selection: ReadonlySet<LayerId>,
) {
  yield* SubscriptionRef.updateEffect(state, (current) =>
    Effect.gen(function* () {
      const sheet = yield* pasteStyles(current.sheet, selection, text, {
        documentId: documentIdOf(current),
        design: current.design,
      });

      if (sheet === current.sheet) return { ...current, message: "Styles already match" };
      const next = yield* replace(current, sheet);

      return next.autosave === "ready" ? { ...next, message: "Pasted styles" } : next;
    }),
  );
});

const manageLibrary = Effect.fn("session.manageLibrary")(function* (call: FileCall) {
  if (call.name !== "list_files" && call.name !== "list_resources")
    yield* Effect.sync(saveOpenEdit);

  return yield* SubscriptionRef.modifyEffect(state, (shown) =>
    Effect.gen(function* () {
      const current = yield* withLatestFiles(shown);
      const readOnlyLibraryCall = call.name === "list_files" || call.name === "list_resources";

      if (collab.isCollaborative() && !readOnlyLibraryCall)
        return yield* new LibraryFailure({ code: "LibraryUnavailable" });

      if (current.autosave !== "ready")
        return yield* new LibraryFailure({ code: "LibraryUnavailable" });
      const plan = yield* planLibrary(call, current.directory, current.design);

      if (readOnlyLibraryCall) return [plan.data, current] as const;

      if (plan.openTarget !== undefined) {
        const next = yield* persist(
          { ...current, ...switchTo(current, plan.openTarget), past: [], future: [] },
          current,
        );

        const problem = libraryProblem(next);

        if (problem !== undefined) return yield* problem;

        return [plan.data, next] as const;
      }

      if (plan.directory === current.directory && plan.design === current.design)
        return [plan.data, current] as const;

      const next =
        plan.directory === current.directory
          ? yield* record(current, plan.design)
          : yield* persist(
              { ...current, directory: plan.directory, ...libraryHistory(current, plan.directory) },
              current,
            );

      const problem = libraryProblem(next);

      if (problem !== undefined) return yield* problem;

      return [plan.data, next] as const;
    }),
  );
});

type ConvertedRoomHistory = {
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
};

/**
 * Turn snapshots into register deltas, starting at the room's own state. Each step continues from
 * the replica before it, so list items that have no ID in the document keep the same name.
 */
function convertSnapshots(
  current: State,
  replica: Replica,
  entries: readonly HistoryEntry[],
  nextOpId: () => OpId,
): readonly HistoryEntry[] {
  const fileId = current.directory.current.id;
  const converted: HistoryEntry[] = [];
  let from = replica;
  let page = current.design.activePageId;

  for (const entry of entries.toReversed()) {
    if (entry.fileId !== fileId) break;

    if (entry.kind === "patch") {
      converted.push(entry);
      continue;
    }

    const patch = diffReplica(from, entry.design, nextOpId());
    const target = applyPatch(from, patch);
    const { inverse } = buildUndoPatch(target, captureUndoEntry(from, patch), nextOpId());

    converted.push({
      selection: entry.selection,
      kind: "patch",
      fileId,
      returnPage: page,
      beforePage: entry.design.activePageId,
      deltas: inverse,
    });

    from = target;
    page = entry.design.activePageId;
  }

  return converted.toReversed();
}

function convertHistoryForRoom(current: State, replica: Replica): ConvertedRoomHistory {
  const syntheticClient = ClientId.make("local-pre-share");
  let seq = 1;

  const nextOpId = () => ({ clientId: syntheticClient, seq: OperationSeq.make(seq++) });

  return {
    past: convertSnapshots(current, replica, current.past, nextOpId),
    future: convertSnapshots(current, replica, current.future, nextOpId),
  };
}

function serializeDesktopHistory(entries: readonly HistoryEntry[]) {
  const encoded: { readonly source: string; readonly returnPage: string }[] = [];

  for (const entry of entries) {
    if (entry.kind !== "snapshot") continue;
    const json = Effect.runSync(Effect.option(writeDesign(entry.design)));

    if (Option.isSome(json)) {
      encoded.push({ source: json.value, returnPage: entry.returnPage });
    }
  }

  return encoded;
}

const cutRefusal = "These tokens cannot be copied completely, so nothing was cut.";

/** Copied CSS that brings every token back, or undefined when cutting would lose something. */
function cuttableCss(
  design: DesignFile,
  refs: readonly TokenRef[],
  modeId: ThemeModeId | undefined,
): string | undefined {
  const css = formatTokensCss(design, refs, modeId);

  return isCompleteTokenCss(css) ? css : undefined;
}

const pasteTokens = Effect.fn("session.pasteTokens")(function* (text: string) {
  const empty: readonly TokenRef[] = [];

  return yield* SubscriptionRef.modifyEffect(state, (current) =>
    pasteCssTokens(current.design, text, tokenId).pipe(
      Effect.matchEffect({
        onFailure: (error) =>
          Effect.succeed([empty, { ...current, message: error.reason }] as const),
        onSuccess: (result) =>
          record(current, result.design).pipe(
            Effect.map(
              (next) =>
                [
                  result.created,
                  next.autosave === "failed" ? next : { ...next, message: pasteMessage(result) },
                ] as const,
            ),
          ),
      }),
    ),
  );
});

type LoadedFiles = Effect.Success<ReturnType<typeof loadFiles>>;

/** The notice about the file that was open before a room, for when it is not the room's own. */
function fileBeforeNotice({ design, directory }: LoadedFiles, kept: FileEntry): string {
  if (directory.current.id === kept.id) return "";
  const name = "“" + design.name + "”";

  return design.name === kept.design.name
    ? " The file that was open before is also named " +
        name +
        ". It is unchanged. Open it from My files."
    : " " + name + " is unchanged. Open it from My files.";
}

/**
 * Save what a room left behind, and tell where it is and how to get back to the file before it.
 *
 * @param before - The files with the one that was open before the room.
 */
const keepRoomContent = Effect.fn("session.keepRoomContent")(function* (
  current: State,
  before: LoadedFiles,
  content: DesignFile,
  own: FileEntry | undefined,
) {
  // Opening the room's own file first lets this save and any later one compare with what it replaces.
  const stored =
    own === undefined || own.id === before.directory.current.id
      ? before
      : yield* Effect.orElseSucceed(loadFiles(own.id), () => before);

  const { directory, design } = stored;
  const now = Date.now();

  const target: FileEntry =
    own === undefined
      ? {
          id: FileId.make(crypto.randomUUID()),
          folder: null,
          createdAt: now,
          updatedAt: now,
          design: {
            ...content,
            name: freeFileName(
              content.name,
              [{ design }, ...directory.files].map((file) => file.design.name),
            ),
          },
        }
      : { ...own, updatedAt: now, design: content };

  const name = "“" + target.design.name + "”";

  const next: State = {
    ...current,
    file: content === current.design ? current.file : Symbol(),
    directory:
      target.id === directory.current.id
        ? { ...directory, current: { ...directory.current, updatedAt: now } }
        : changeFile(directory, design, target),
    design: target.design,
    designFile: target.id,
    sheet: project(target.design),
    localFileOpen: false,
  };

  const others = fileBeforeNotice(before, target);

  return yield* saveFiles(stored, next).pipe(
    Effect.match({
      onSuccess: (saved): State => ({
        ...next,
        directory: saved,
        autosave: "ready",
        localFileOpen: true,
        message:
          (own === undefined
            ? name + " is now a file in My files."
            : name + " has the last content of the room.") + others,
      }),
      onFailure: (error): State => ({
        ...next,
        autosave: Predicate.isTagged(error, "FilesChanged") ? "outdated" : "failed",
        message: name + " is not saved. " + saveProblem(error) + ". Download a copy." + others,
      }),
    }),
  );
});

/** Go back to the files of this browser, with the comments of the room only next to its content. */
const closeRoom = Effect.fn("session.closeRoom")(function* () {
  yield* Effect.sync(saveOpenEdit);
  const room = collab.getSnapshot();
  const { complete: commentsComplete } = commentStore.getSnapshot();
  collab.leaveRoom();

  const kept = yield* SubscriptionRef.modifyEffect(state, (shown) =>
    Effect.gen(function* () {
      const current: State = {
        ...shown,
        replica: null,
        fileBeforeRoom: null,
        past: [],
        future: [],
      };

      const address: RoomAddress | undefined =
        room.roomId === null || room.wsUrl === null
          ? undefined
          : { roomId: room.roomId, wsUrl: room.wsUrl };

      const stored = yield* Effect.option(loadFiles(shown.fileBeforeRoom ?? undefined));

      if (Option.isNone(stored) || !stored.value.readable) {
        const content = contentToKeep(room, current.design, false);
        const files = Option.getOrUndefined(stored);
        const design = content ?? files?.design ?? fromSheet(sample);

        return [
          content !== undefined,
          {
            ...current,
            file: Symbol(),
            directory: firstFile(),
            design,
            designFile: null,
            sheet: project(design),
            autosave: "paused" as const,
            localFileOpen: false,
            message: "Could not load files. Autosave paused. Download a copy.",
          },
        ] as const;
      }

      const files = stored.value;

      // Only a room that was open here can say what its file contains now.
      const own =
        address !== undefined && room.documentLoaded
          ? roomOriginFile(address, files.design, files.directory)
          : undefined;

      const content = contentToKeep(room, current.design, own !== undefined);

      if (content === undefined) {
        const reason = accessEnded(room)
          ? "Your access to the shared file ended, so no copy of it was kept."
          : "The shared file never opened here.";

        return [
          false,
          {
            ...current,
            file: Symbol(),
            directory: files.directory,
            design: files.design,
            designFile: files.directory.current.id,
            sheet: project(files.design),
            autosave: "ready" as const,
            localFileOpen: true,
            message: reason + " “" + files.design.name + "” is open instead.",
          },
        ] as const;
      }

      const next = yield* keepRoomContent(current, files, content, own);
      commentStore.leaveRoomFor(next.directory.current.id, commentsComplete);

      if (address !== undefined && own !== undefined && next.autosave === "ready")
        rememberRoomOrigin(address, own.id, next.design, commentStore.getThreadsForExport());

      return [true, next] as const;
    }),
  );

  if (!kept) commentStore.dropRoomComments();
});

/** Run a change to the files on what storage has now. Returns the problem, or null. */
function changeFiles(
  change: (current: State) => Effect.Effect<State, StorageFailure>,
): string | null {
  return Effect.runSync(
    SubscriptionRef.modifyEffect(
      state,
      Effect.fnUntraced(function* (shown): Effect.fn.Return<readonly [string | null, State]> {
        if (collab.isCollaborative())
          return [ROOM_FILE_SWITCH_NOTICE, { ...shown, message: ROOM_FILE_SWITCH_NOTICE }];
        const current = yield* withLatestFiles(shown);

        if (current.autosave !== "ready") return [current.message, current];

        return yield* change(current).pipe(
          Effect.match({
            onSuccess: (next) => [next.autosave === "ready" ? null : next.message, next] as const,
            onFailure: ({ reason }) => [reason, current] as const,
          }),
        );
      }),
    ),
  );
}

/** The open file that the last look at storage found in the archive. */
let archivedFile: FileId | null = null;

/** Take over what other tabs changed. This never writes. */
function followOtherTabs() {
  Effect.runSync(
    SubscriptionRef.updateEffect(state, (current) => {
      if (!followsFiles(current)) return Effect.succeed(current);

      return withNews(current).pipe(
        Effect.map(({ next, archived }) => {
          const { id } = next.directory.current;
          const known = archivedFile === id;
          archivedFile = archived ? id : null;

          return archived && !known && next.autosave === "ready"
            ? {
                ...next,
                message:
                  "“" +
                  next.design.name +
                  "” was moved to the archive in another tab. Your changes are still saved in it.",
              }
            : next;
        }),
        // Unreadable files stop the next change to the list, which says so.
        Effect.orElseSucceed(() => current),
      );
    }),
  );
}

/** Another tab makes several small writes for one change. */
const otherTabDelayMs = 100;

if (desktopKey === undefined && typeof window !== "undefined") {
  let waiting: ReturnType<typeof setTimeout> | undefined;

  window.addEventListener("storage", ({ key, oldValue }) => {
    const replaced = Effect.runSync(openFileReplaced(key, oldValue));

    if (!replaced && !changesList(key)) return;
    clearTimeout(waiting);
    waiting = setTimeout(followOtherTabs, otherTabDelayMs);
  });
}

export const session = {
  clearMessage: () => Effect.runSync(report("")),
  reportNotice: (message: string) => Effect.runSync(report(message)),
  /**
   * Transition the current local document into a collaborative room without losing the
   * document state or undo safety: same-file snapshot history entries become operation-based
   * register deltas so post-share undo never reverts another collaborator's edits.
   *
   * @param uploaded - The state and the comments that the room was made from.
   */
  enterRoom: (
    room: RoomAddress,
    uploaded: { readonly state: State; readonly comments: readonly CommentThread[] },
  ): Replica =>
    Effect.runSync(
      SubscriptionRef.modify(state, (current) => {
        const { state: source, comments } = uploaded;

        if (current.file === source.file && source.localFileOpen && current.localFileOpen)
          rememberRoomOrigin(room, source.directory.current.id, source.design, comments);
        const replica = current.replica ?? designToReplica(current.design);
        const converted = convertHistoryForRoom(current, replica);

        return [
          replica,
          {
            ...current,
            replica,
            designFile: null,
            localFileOpen: false,
            fileBeforeRoom: current.designFile,
            past: converted.past,
            future: converted.future,
            message: "",
          },
        ] as const;
      }),
    ),
  /** Go into a room of someone else. Undo steps belong to the document that was open before it. */
  joinRoom: () =>
    Effect.runSync(
      SubscriptionRef.update(state, (current) => ({
        ...current,
        fileBeforeRoom: current.designFile ?? current.fileBeforeRoom,
        past: [],
        future: [],
      })),
    ),
  /**
   * Leave the room in a browser tab. Its content goes into the local file that the room started
   * from, or into a new one.
   */
  closeRoom: (): void => Effect.runSync(closeRoom()),
  /** Keep the document of a room in a desktop tab, as a file without a place on disk. */
  leaveRoomInDesktop: () =>
    Effect.runSync(
      SubscriptionRef.update(state, (current) => ({
        ...current,
        replica: null,
        past: [],
        future: [],
      })),
    ),
  /** Bring back the dashboard of a desktop tab. The open document is loaded on its own. */
  restoreDirectory: (directory: Directory) =>
    Effect.runSync(SubscriptionRef.update(state, (current) => ({ ...current, directory }))),
  /** Show the thumbnail choice that the desktop app keeps for these files. */
  showCover: (files: ReadonlySet<FileId>, cover: LayerId | undefined) =>
    Effect.runSync(
      SubscriptionRef.update(state, (current) => ({
        ...current,
        directory: withCover(current.directory, files, cover),
      })),
    ),
  /** Opening a disk document starts a new history and revokes the old editing capability. */
  loadDesktop: (design: DesignFile) => {
    saveOpenEdit();
    Effect.runSync(
      SubscriptionRef.update(state, (current) => ({
        ...current,
        design,
        replica: collab.isCollaborative() ? designToReplica(design) : null,
        sheet: project(design),
        file: Symbol(),
        past: [],
        future: [],
        message: "",
      })),
    );
  },
  /** Export single-user snapshot history so a desktop CSP reload preserves undo safety. */
  exportDesktopHistory: () => {
    const current = Effect.runSync(SubscriptionRef.get(state));

    return {
      past: serializeDesktopHistory(current.past),
      future: serializeDesktopHistory(current.future),
    };
  },
  /** Restore single-user snapshot history after a desktop CSP reload. */
  restoreDesktopHistory: (
    past: readonly { readonly source: string; readonly returnPage: string }[],
    future: readonly { readonly source: string; readonly returnPage: string }[],
  ) =>
    Effect.runSync(
      SubscriptionRef.update(state, (current) => {
        const fileId = current.directory.current.id;

        const hydrate = (
          entries: readonly { readonly source: string; readonly returnPage: string }[],
        ): readonly HistoryEntry[] => {
          const decoded: HistoryEntry[] = [];

          for (const item of entries) {
            const parsed = Effect.runSync(Effect.option(readDesign(item.source)));

            if (Option.isNone(parsed)) continue;
            decoded.push({
              selection: [],
              kind: "snapshot",
              design: parsed.value,
              fileId,
              returnPage: PageId.make(item.returnPage),
            });
          }

          return decoded;
        };

        return {
          ...current,
          past: hydrate(past),
          future: hydrate(future),
        };
      }),
    ),
  /** Apply a confirmed/rebased remote replica without touching undo history or local-file storage. */
  applyRemoteReplica: (replica: Replica, notice?: string) =>
    Effect.runSync(
      SubscriptionRef.update(state, (current) => {
        const design = normalizeReplica(replica, current.design.activePageId);

        return {
          ...current,
          design,
          designFile: null,
          localFileOpen: false,
          replica,
          sheet: project(design),
          ...(notice !== undefined && { message: notice }),
        };
      }),
    ),
  /** Let undo steps name the fills of a room like the server's copy does. */
  renameFills: (renames: FillRenames) => {
    const rename = (item: HistoryEntry): HistoryEntry => {
      const entry = withRedo(item, (redo) => redo.map(rename));

      return entry.kind === "patch" ? { ...entry, deltas: renames.deltas(entry.deltas) } : entry;
    };

    Effect.runSync(
      SubscriptionRef.update(state, (current) => ({
        ...current,
        past: current.past.map(rename),
        future: current.future.map(rename),
      })),
    );
  },
  manageLibrary,
  readPaste: () =>
    Effect.runPromise(
      readPaste().pipe(
        Effect.catchTag("ClipboardFailure", () => report("Clipboard unavailable. Nothing pasted.")),
      ),
    ),
  pasteAt: (
    input: LayerSource,
    mode: PasteMode,
    selection: ReadonlySet<LayerId>,
    scene: Scene,
    fresh: () => LayerId,
  ) =>
    Effect.runPromise(
      pasteAt(input, mode, selection, scene, fresh).pipe(
        Effect.catchTags({
          StaleDocument: () => report("Page changed. Paste again."),
          FigmaClipboardError: (error) => report(error.reason),
          FigmaImportError: (error) => report(error.reason),
          WebSnapshotError: (error) => report(error.reason),
          SnapshotImportError: (error) => report(error.reason),
          SvgImportError: (error) => report(error.reason),
          PasteTargetError: (error) => report(error.reason),
          HtmlImportError: (error) => report(error.reason),
          PasteSourceError: (error) => report(error.reason),
          SchemaError: () => report("Invalid Draftroom layers. Nothing pasted."),
        }),
      ),
    ),
  copyBranches: (layers: readonly Layer[]) => copySnapshot(encodeLayers(layers), "layers"),
  copyStyles: (layer: Layer) => {
    const source =
      layer.group === true && layer.fillEnabled === undefined
        ? { ...layer, fillEnabled: false }
        : layer;

    return copySnapshot(
      SubscriptionRef.get(state).pipe(
        Effect.flatMap((current) => encodeStyles(source, documentIdOf(current))),
      ),
      "styles",
    );
  },
  copyTheme: () =>
    Effect.runPromise(
      SubscriptionRef.get(state).pipe(
        Effect.flatMap(({ design }) => encodeTheme(design)),
        Effect.flatMap(writeClipboardText),
        Effect.flatMap(() => report("Copied theme")),
        Effect.as(true),
        Effect.catchTags({
          ClipboardFailure: () =>
            Effect.as(report("Clipboard unavailable. Theme not copied."), false),
          ThemeTransferError: (error) => Effect.as(report(error.reason), false),
        }),
      ),
    ),
  pasteTheme: () =>
    Effect.runPromise(
      readClipboardText.pipe(
        Effect.flatMap((text) => applyTheme(text)),
        Effect.catchTags({
          ClipboardFailure: () => report("Clipboard unavailable. Nothing pasted."),
          ThemeTransferError: (error) => report(error.reason),
        }),
      ),
    ),
  pasteThemeText: (text: string) =>
    Effect.runSync(
      applyTheme(text).pipe(Effect.catchTag("ThemeTransferError", (error) => report(error.reason))),
    ),
  readStyles: () =>
    Effect.runPromise(
      readClipboardText.pipe(
        Effect.catchTag("ClipboardFailure", () => report("Clipboard unavailable. Nothing pasted.")),
      ),
    ),
  pasteStyles: (text: string, selection: ReadonlySet<LayerId>) =>
    Effect.runSync(
      applyStyles(text, selection).pipe(
        Effect.catchTag("SchemaError", () => report("Copy valid Draftroom styles before pasting.")),
      ),
    ),
  pasteLayers: (
    input: LayerSource,
    scene: Scene,
    selection: readonly Layer[],
    view: Box,
    fresh: () => LayerId,
  ) =>
    Effect.runPromise(
      pasteLayers(input, scene, selection, view, fresh).pipe(
        Effect.catchTags({
          StaleDocument: () => report("Page changed. Paste again."),
          FigmaClipboardError: (error) => report(error.reason),
          FigmaImportError: (error) => report(error.reason),
          WebSnapshotError: (error) => report(error.reason),
          SnapshotImportError: (error) => report(error.reason),
          SvgImportError: (error) => report(error.reason),
          SchemaError: () => report("Invalid Draftroom layers. Nothing pasted."),
        }),
      ),
    ),
  sampleFailed: () => Effect.runSync(report("Could not sample canvas colors.")),
  copyColor: (hex: string) =>
    Effect.runPromise(
      writeClipboardText(hex).pipe(
        Effect.flatMap(() => report("Copied " + hex)),
        Effect.catchTag("ClipboardFailure", () => report("Clipboard unavailable. Color " + hex)),
      ),
    ),
  edit,
  applyFigmaImages: (file: symbol, before: DesignFile, design: DesignFile, summary: string) =>
    Effect.runSync(
      SubscriptionRef.modifyEffect(state, (current) =>
        Effect.gen(function* () {
          if (current.file !== file || current.design !== before) return [false, current] as const;
          const next = yield* record(current, design);

          return [true, next.autosave === "ready" ? { ...next, message: summary } : next] as const;
        }),
      ),
    ),
  setOpacity: (selection: ReadonlySet<LayerId>, input: OpacityInput) =>
    Effect.runSync(setOpacity(selection, input)),
  pageCommand,
  viewPage,
  breakpoint: (command: BreakpointCommand): string | null =>
    Effect.runSync(
      SubscriptionRef.modifyEffect(state, (current) =>
        changeBreakpoint(current.sheet, command).pipe(
          Effect.matchEffect({
            onFailure: (error) => Effect.succeed([error.reason, current] as const),
            onSuccess: (sheet) =>
              sheet === current.sheet
                ? Effect.succeed([null, current] as const)
                : replace(current, sheet).pipe(Effect.map((next) => [null, next] as const)),
          }),
        ),
      ),
    ),
  component: designAction((design, command: ComponentCommand) =>
    changeComponent(design, command, shownLayers(project(design))).pipe(
      Effect.map((next) => reconcileTokens(next, design)),
    ),
  ),
  /** Turn a layer into a frame, or put one around it, and make that a component in one undo step. */
  promoteAs: designAction(
    (
      design,
      {
        framing,
        id,
      }: { readonly kind: "promote"; readonly framing: Command; readonly id: LayerId },
    ) => {
      const shown = shownLayers(project(design));

      return commit(project(design), framing, shown).pipe(
        Effect.mapError(() => ({ reason: "Could not create the component. No layers changed." })),
        Effect.flatMap((sheet) =>
          changeComponent(withSheet(design, sheet, shown), { kind: "promote", id }, shown),
        ),
        Effect.map((next) => reconcileTokens(next, design)),
      );
    },
  ),
  numberVariable: designAction(changeNumberVariable),
  theme: designAction(changeTheme),
  colorToken: designAction(changeColorToken),
  createAndLinkColorToken: (() => {
    const run = designAction(
      (
        design,
        {
          id,
          name,
          value,
          edits,
          pageFill,
        }: {
          readonly kind: "define";
          readonly id: ColorTokenId;
          readonly name: string;
          readonly value: Color;
          readonly edits?: (tokenId: ColorTokenId) => ReadonlyMap<LayerId, Patch>;
          readonly pageFill?: { readonly pageId: PageId; readonly opacity: number };
        },
      ) =>
        changeColorToken(design, { kind: "define", id, name, value }).pipe(
          Effect.flatMap((next) => {
            if (pageFill !== undefined) {
              return Effect.succeed(
                changePage(next, {
                  kind: "fill",
                  id: pageFill.pageId,
                  fill: { color: value, colorToken: id, opacity: pageFill.opacity },
                }),
              );
            }

            if (edits === undefined) return Effect.succeed(next);
            const changes = edits(id);

            if (changes.size === 0) return Effect.succeed(next);
            const shown = shownLayers(project(next));

            return commit(project(next), { kind: "change", edits: changes }, shown).pipe(
              Effect.mapError(() => ({ reason: "Could not link the new color token." })),
              Effect.map((sheet) => withSheet(next, sheet, shown)),
            );
          }),
          Effect.map((next) => reconcileTokens(next, design)),
        ),
    );

    return (input: {
      readonly id: ColorTokenId;
      readonly name: string;
      readonly value: Color;
      readonly edits?: (tokenId: ColorTokenId) => ReadonlyMap<LayerId, Patch>;
      readonly pageFill?: { readonly pageId: PageId; readonly opacity: number };
    }) => run({ kind: "define", ...input });
  })(),
  typographyToken: designAction(changeTypographyToken),
  themeToken: designAction((design, command: ThemeTokenCommand) =>
    changeThemeToken(design, command, shownLayers(project(design))),
  ),
  convertNumberVariableKind: designAction(
    (
      design,
      command: {
        readonly kind: "convert";
        readonly id: NumberVariableId;
        readonly targetKind: NumericThemeTokenKind;
      } & NumberConversionEdit,
    ) => convertNumberVariableKind(design, command.id, command.targetKind, command),
  ),
  applyStarterTheme: (): number =>
    Effect.runSync(
      SubscriptionRef.modifyEffect(state, (current) =>
        Effect.gen(function* () {
          const { design, added } = applyStarterTheme(current.design);

          if (design === current.design) {
            return [0, { ...current, message: "Starter theme tokens already exist." }] as const;
          }

          const next = yield* record(current, design);

          return [
            added,
            saveRefused(next) ? next : { ...next, message: "Added the starter theme." },
          ] as const;
        }),
      ),
    ),
  reorderTokens: (refs: readonly TokenRef[], direction: TokenMoveDirection): boolean =>
    Effect.runSync(
      SubscriptionRef.modifyEffect(state, (current) =>
        Effect.gen(function* () {
          const design = reorderTokens(current.design, refs, direction);

          if (design === current.design) return [false, current] as const;
          const next = yield* record(current, design);

          return [true, next] as const;
        }),
      ),
    ),
  deleteTokens: (refs: readonly TokenRef[]): boolean =>
    Effect.runSync(
      SubscriptionRef.modifyEffect(state, (current) =>
        Effect.gen(function* () {
          const design = deleteTokens(current.design, refs);

          if (design === current.design) return [false, current] as const;
          const next = yield* record(current, design);

          return [true, next] as const;
        }),
      ),
    ),
  duplicateTokens: (refs: readonly TokenRef[]): readonly TokenRef[] => {
    const empty: readonly TokenRef[] = [];

    return Effect.runSync(
      SubscriptionRef.modifyEffect(state, (current) =>
        Effect.gen(function* () {
          const { design, created } = duplicateTokens(current.design, refs, tokenId);

          if (created.length === 0) return [empty, current] as const;
          const next = yield* record(current, design);

          return [created, next] as const;
        }),
      ),
    );
  },
  copyTokensCss: (refs: readonly TokenRef[], modeId?: ThemeModeId): Promise<boolean> =>
    Effect.runPromise(
      SubscriptionRef.get(state).pipe(
        Effect.flatMap(({ design }) => {
          const css = formatTokensCss(design, refs, modeId);

          if (css === "") return Effect.succeed(false);

          const label = "Copied " + tokenCount(refs.length);

          return writeClipboardText(css).pipe(
            Effect.flatMap(() => report(label)),
            Effect.as(true),
          );
        }),
        Effect.catchTag("ClipboardFailure", () =>
          Effect.as(report("Clipboard unavailable. Tokens not copied."), false),
        ),
      ),
    ),
  cutTokensCss: (refs: readonly TokenRef[], modeId?: ThemeModeId): Promise<boolean> =>
    Effect.runPromise(
      SubscriptionRef.get(state).pipe(
        Effect.flatMap(({ design }) => {
          const css = cuttableCss(design, refs, modeId);

          if (css === undefined) return Effect.as(report(cutRefusal), false);

          return writeClipboardText(css).pipe(
            Effect.flatMap(() =>
              SubscriptionRef.modifyEffect(state, (current) =>
                Effect.gen(function* () {
                  const updated = deleteTokens(current.design, refs);

                  if (updated === current.design) return [false, current] as const;
                  const next = yield* record(current, updated);

                  const label = "Cut " + tokenCount(refs.length);

                  return [
                    true,
                    next.autosave === "failed" ? next : { ...next, message: label },
                  ] as const;
                }),
              ),
            ),
          );
        }),
        Effect.catchTag("ClipboardFailure", () =>
          Effect.as(report("Clipboard unavailable. Tokens not cut."), false),
        ),
      ),
    ),
  /** Write tokens to a cut event. They are deleted only when pasting brings all of them back. */
  cutTokensTo: (data: DataTransfer, refs: readonly TokenRef[], modeId?: ThemeModeId): boolean => {
    const { design } = Effect.runSync(SubscriptionRef.get(state));
    const css = cuttableCss(design, refs, modeId);

    if (css === undefined) {
      Effect.runSync(report(cutRefusal));

      return false;
    }

    data.setData("text/plain", css);

    return true;
  },
  pasteCssTokensText: (text: string): readonly TokenRef[] => Effect.runSync(pasteTokens(text)),
  pasteTokensFromClipboard: (): Promise<readonly TokenRef[]> => {
    const empty: readonly TokenRef[] = [];

    return Effect.runPromise(
      readClipboardText.pipe(
        Effect.flatMap((text) =>
          text.startsWith(themeClipboardMarker)
            ? applyTheme(text).pipe(
                Effect.as(empty),
                Effect.catchTag("ThemeTransferError", (error) =>
                  Effect.as(report(error.reason), empty),
                ),
              )
            : pasteTokens(text),
        ),
        Effect.catchTag("ClipboardFailure", () =>
          Effect.as(report("Clipboard unavailable. Nothing pasted."), empty),
        ),
      ),
    );
  },
  pasteOverTokensFromClipboard: (
    targets: readonly TokenRef[],
    modeId?: ThemeModeId,
  ): Promise<boolean> =>
    Effect.runPromise(
      readClipboardText.pipe(
        Effect.flatMap((text) =>
          SubscriptionRef.modifyEffect(state, (current) =>
            pasteOverCssTokens(current.design, text, targets, modeId).pipe(
              Effect.matchEffect({
                onFailure: (error): Effect.Effect<readonly [boolean, State]> =>
                  Effect.succeed([false, { ...current, message: error.reason }]),
                onSuccess: (result): Effect.Effect<readonly [boolean, State]> => {
                  const message = pasteOverMessage(result);

                  if (result.design === current.design)
                    return Effect.succeed([false, { ...current, message }]);

                  return record(current, result.design).pipe(
                    Effect.map((next): readonly [boolean, State] => [
                      true,
                      next.autosave === "failed" ? next : { ...next, message },
                    ]),
                  );
                },
              }),
            ),
          ),
        ),
        Effect.catchTag("ClipboardFailure", () =>
          Effect.as(report("Clipboard unavailable. Nothing pasted."), false),
        ),
      ),
    ),
  get: () => Effect.runSync(SubscriptionRef.get(state)),
  subscribe: (listener: () => void) => {
    const fiber = Effect.runFork(
      Stream.runForEach(SubscriptionRef.changes(state), () => Effect.sync(listener)),
    );

    return () => {
      Effect.runFork(Fiber.interrupt(fiber));
    };
  },
  /** Insert a batch or replace a fill, returning the affected layer IDs after one commit. */
  importImages: (files: readonly File[], target: ImageTarget) =>
    Effect.runPromise(
      placeImages(files, target).pipe(
        Effect.catchTags({
          StaleDocument: () => report("Document changed. Import the image again."),
          SchemaError: () => report("Invalid image. No layers changed."),
        }),
      ),
    ),
  /** Replace one image layer with vectorized path layers in a single undoable commit. */
  vectorizeLayer: (targetId: LayerId, replacement: readonly Layer[]) =>
    Effect.runPromise(
      vectorizeTargetLayer(targetId, replacement).pipe(
        Effect.catchTags({
          StaleDocument: () => report("Layer changed or is locked. Vectorize again."),
          SchemaError: () => report("Invalid vector paths. No layers changed."),
        }),
      ),
    ),
  importHtml: (source: string | File, center: Point, fresh: () => LayerId) =>
    Effect.runPromise(
      paste(source, center, fresh).pipe(
        Effect.catchTags({
          StaleDocument: () => report("Page changed. Import the HTML again."),
          HtmlImportError: (error) => report(error.reason),
          SnapshotImportError: (error) => report(error.reason),
          StorageFailure: (error) => report(error.reason),
          SchemaError: () => report("Invalid HTML layer properties"),
        }),
      ),
    ),
  importWebSnapshot: (
    source: string | File,
    options: SnapshotCaptureOptions,
    fresh: () => LayerId,
  ): Promise<
    { readonly ok: true; readonly root: LayerId } | { readonly ok: false; readonly reason: string }
  > =>
    Effect.runPromise(
      captureSnapshot(source, options, fresh).pipe(
        Effect.map((root) => ({ ok: true as const, root })),
        Effect.catchTags({
          StaleDocument: () => {
            const reason = "Page changed. Import the web snapshot again.";

            return report(reason).pipe(Effect.as({ ok: false as const, reason }));
          },
          SnapshotImportError: (error) =>
            report(error.reason).pipe(Effect.as({ ok: false as const, reason: error.reason })),
          StorageFailure: (error) =>
            report(error.reason).pipe(Effect.as({ ok: false as const, reason: error.reason })),
          SchemaError: () => {
            const reason = "Invalid web snapshot layer properties.";

            return report(reason).pipe(Effect.as({ ok: false as const, reason }));
          },
        }),
      ),
    ),
  /** Undo entries remember the selection, so the view reports every change to it. */
  select: (ids: ReadonlySet<LayerId>) => {
    selected = [...ids];
  },
  measureWith: (measured: (sheet: Sheet) => Scene) => {
    measure = measured;

    return () => {
      measure = indexScene;
    };
  },
  /**
   * Edits that share a merge key within a second become one undo step.
   *
   * @param scene - What a gesture measured at its start. Its preview is still on the canvas.
   */
  dispatch: (
    command: Command,
    { merge, scene }: { readonly merge?: MergeOption; readonly scene?: Scene | undefined } = {},
  ) =>
    Effect.runSync(
      SubscriptionRef.updateEffect(state, (current) => {
        const shown = shownLayers(current.sheet, scene);

        return commit(current.sheet, command, shown).pipe(
          Effect.map((sheet) =>
            sheet === current.sheet
              ? sheet
              : keepEmptiedStacks(current.sheet, tidyDrawings(current.sheet, sheet), shown),
          ),
          Effect.matchEffect({
            onFailure: () => Effect.succeed({ ...current, message: "Invalid edit" }),
            onSuccess: (sheet) =>
              sheet === current.sheet
                ? Effect.succeed(current)
                : replace(current, sheet, { merge, shown }),
          }),
        );
      }),
    ),
  /**
   * Save a change to the list of files that was made from the directory `before`. What other tabs
   * changed since then stays. Returns the problem, or null.
   */
  manageFiles: (before: Directory, next: Directory) =>
    changeFiles((current) =>
      persist({ ...current, directory: next }, { ...current, directory: before }).pipe(
        Effect.map((saved) =>
          saved.autosave === "ready" ? saved : { ...saved, directory: current.directory },
        ),
      ),
    ),
  /** Open a file from the list, or a new one. Returns the problem, or null. */
  openStored: (file: FileEntry) => {
    saveOpenEdit();

    return changeFiles((current) => {
      const { files, folders, current: open } = current.directory;
      const stored = files.find((item) => item.id === file.id);

      if (open.id === file.id) return Effect.succeed(current);

      if (stored !== undefined && inArchive(stored, folders))
        return Effect.fail(
          new StorageFailure({ reason: "“" + stored.design.name + "” is in the archive now." }),
        );

      return persist(
        { ...current, ...switchTo(current, stored ?? file), past: [], future: [] },
        current,
      );
    });
  },
  /** Put a copy of the open file in My files, and stay in the open one. */
  duplicateFile: () => {
    Effect.runSync(
      SubscriptionRef.updateEffect(state, (shown) =>
        Effect.gen(function* () {
          if (collab.isCollaborative()) return { ...shown, message: ROOM_FILE_SWITCH_NOTICE };
          const current = yield* withLatestFiles(shown);

          if (current.autosave !== "ready") return current;
          const now = Date.now();
          const name = current.design.name + " copy";

          const copy: FileEntry = {
            ...current.directory.current,
            id: FileId.make(crypto.randomUUID()),
            design: { ...current.design, name },
            createdAt: now,
            updatedAt: now,
          };

          const directory = { ...current.directory, files: [copy, ...current.directory.files] };

          const next = yield* persist({ ...current, directory }, current);

          return next.autosave === "ready"
            ? { ...next, message: "Saved “" + name + "” in My files" }
            : next;
        }),
      ),
    );
  },
  /** The name of the open file when it has changes that storage refused, or null. */
  unsavedFile: (): string | null => {
    const current = Effect.runSync(SubscriptionRef.get(state));

    if (desktopKey !== undefined || collab.isCollaborative()) return null;

    const edited = current.past.length > 0 || current.future.length > 0;
    const unsaved = saveRefused(current) || (current.autosave === "paused" && edited);

    return unsaved ? current.design.name : null;
  },
  /** Show the latest files, for example when the dashboard opens. */
  followOtherTabs,
  undo: () => step(false),
  redo: () => step(true),
  empty: () => {
    saveOpenEdit();

    const nextFileId = Effect.runSync(
      SubscriptionRef.modifyEffect(state, (current) =>
        collab.isCollaborative()
          ? Effect.succeed([null, { ...current, message: ROOM_FILE_SWITCH_NOTICE }] as const)
          : record(
              current,
              fromSheet({ version: 1, name: randomFileName(), layers: [] }),
              true,
            ).pipe(Effect.map((next) => [next.directory.current.id, next] as const)),
      ),
    );

    if (nextFileId !== null) commentStore.loadOpenedFileComments(nextFileId, []);
  },
  open: (file: File, fresh: () => LayerId) =>
    collab.isCollaborative()
      ? Effect.runPromise(report(ROOM_FILE_SWITCH_NOTICE))
      : Effect.runPromise(
          openFile(file, fresh).pipe(
            Effect.catchTags({
              FigmaImportError: (error) => report(error.reason),
              StorageFailure: (error) => report(error.reason),
              SchemaError: () => report("Invalid Draftroom file"),
            }),
          ),
        ),
  /** Export every layer. The result tells whether all of them succeeded. */
  exportSelection: (scene: Scene, layers: readonly Layer[], request: ExportRequest) => {
    if (
      request.destination === "download" &&
      request.format === "pdf" &&
      request.combine === true
    ) {
      return Effect.runPromise(
        Effect.gen(function* () {
          const plan = planCombinedPdf(scene, layers);

          if (!plan.ok) {
            yield* report(plan.reason);

            return false;
          }

          const current = yield* SubscriptionRef.get(state);

          const targets = plan.artboards.map((layer) => ({
            node: scene.byId.get(layer.id) ?? layer,
            scene,
            pageId: current.design.activePageId,
          }));

          const result = yield* combineArtboards(
            current.design,
            targets,
            "canvas",
            pdfQualityPresets[request.quality].fallbackScale,
            request.quality,
          );

          const decoded = Base64.decode(result.attachment.data);

          if (Result.isFailure(decoded)) return yield* new PdfFailure();

          const name = exportFileName(current.design.name || "Combined", undefined, "pdf");

          yield* download(
            new Blob([new Uint8Array(decoded.success)], { type: "application/pdf" }),
            name,
          );

          const pageCount = result.data.pages.length;

          const warnings = [...(result.data.warnings ?? []), ...plan.warnings];

          yield* report(
            formatDownloadSummary(
              name + " (" + String(pageCount) + (pageCount === 1 ? " page" : " pages") + ")",
              result.data.missingFonts ?? [],
              warnings,
            ),
          );

          return true;
        }).pipe(
          Effect.catchTags({
            InvalidPdfExport: ({ reason }) =>
              report(combinedPdfErrorMessage(reason)).pipe(Effect.as(false)),
            PdfFailure: () => report("Could not export PDF.").pipe(Effect.as(false)),
            ShaderAssetFailure: ({ reason }) =>
              report(
                reason === "AssetTimeout"
                  ? "Timed out waiting for shader image to load."
                  : "Could not export because a shader image failed to load.",
              ).pipe(Effect.as(false)),
            RasterFailure: ({ reason }) =>
              report(
                {
                  InvalidRegion: "Image too small. Increase the scale.",
                  ImageTooLarge: "Image too large. Reduce the scale or layer size.",
                  RenderFailed: "Image export failed. Try another format.",
                }[reason],
              ).pipe(Effect.as(false)),
            StorageFailure: (error) => report(error.reason).pipe(Effect.as(false)),
          }),
        ),
      );
    }

    const names =
      request.destination === "download"
        ? assignExportFileNames(
            layers.map((layer) => ({
              layerName: layer.name,
              format: request.format,
            })),
          )
        : undefined;

    return Effect.runPromise(
      Effect.forEach(
        layers,
        (layer, index) =>
          Effect.gen(function* () {
            if (request.destination === "download" && index > 0)
              yield* Effect.sleep(multiDownloadDelay);

            const message = yield* sendLayer(
              scene,
              scene.byId.get(layer.id) ?? layer,
              request,
              names?.[index],
            );

            yield* report(message);
          }),
        { discard: true },
      ).pipe(
        Effect.as(true),
        Effect.catchTags({
          ClipboardFailure: () =>
            report(
              request.format === "css"
                ? "Clipboard unavailable. Select the text in Inspect CSS to copy it."
                : "Clipboard unavailable. Download the layer instead.",
            ),
          VectorFailure: () => report("Could not export SVG."),
          HtmlFailure: (error) => report(error.reason),
          PdfFailure: () => report("Could not export PDF."),
          ShaderAssetFailure: ({ reason }) =>
            report(
              reason === "AssetTimeout"
                ? "Timed out waiting for shader image to load."
                : "Could not export because a shader image failed to load.",
            ),
          RasterFailure: ({ reason }) =>
            report(
              {
                InvalidRegion: "Image too small. Increase the scale.",
                ImageTooLarge: "Image too large. Reduce the scale or layer size.",
                RenderFailed: "Image export failed. Try another format.",
              }[reason],
            ),
          StorageFailure: (error) => report(error.reason),
        }),
        Effect.map((done) => done === true),
      ),
    );
  },
  /**
   * Export saved rows across one or more layers. A failing row does not stop subsequent rows,
   * and the status message names every failure.
   */
  exportSavedRows: (
    scene: Scene,
    entries: readonly { readonly layer: Layer; readonly row: LayerExport }[],
    /** Names of selected layers without saved rows. */
    skipped: readonly string[],
  ) => {
    if (entries.length === 0) return Promise.resolve(false);

    if (exportingRows)
      return Effect.runPromise(
        report("Files are still exporting. Try again when they are done.").pipe(Effect.as(false)),
      );

    exportingRows = true;

    const names = assignExportFileNames(
      entries.map(({ layer, row }) => ({
        layerName: layer.name,
        suffix: row.suffix,
        format: row.format,
      })),
    );

    return Effect.runPromise(
      Effect.gen(function* () {
        const desktop = entries.length > 1 ? desktopPreload : undefined;

        if (desktop !== undefined && !(yield* Effect.promise(() => desktop.chooseExportFolder())))
          return false;

        const succeeded: {
          readonly name: string;
          readonly missingFonts: readonly string[];
          readonly embeddedFonts: readonly string[];
          readonly warnings: readonly string[];
        }[] = [];

        const failed: { readonly name: string; readonly reason: string }[] = [];

        for (const [index, entry] of entries.entries()) {
          const targetName = names[index] ?? entry.layer.name;
          const options = exportOptionsFromRow(entry.row);
          const measured = scene.byId.get(entry.layer.id) ?? entry.layer;

          const current = yield* SubscriptionRef.get(state);
          const context = layerCodeContext(current, measured.id);

          const outcome = yield* exportLayer(scene, measured, options, targetName, context).pipe(
            Effect.flatMap((exported) =>
              (succeeded.length > 0 ? Effect.sleep(multiDownloadDelay) : Effect.void).pipe(
                Effect.flatMap(() => download(exported.blob, exported.name)),
                Effect.as({
                  ok: true as const,
                  name: exported.name,
                  missingFonts: exported.missingFonts,
                  embeddedFonts: "embeddedFonts" in exported ? exported.embeddedFonts : [],
                  warnings: "warnings" in exported ? exported.warnings : [],
                }),
              ),
            ),
            Effect.catchTags({
              VectorFailure: () =>
                Effect.succeed({ ok: false as const, reason: "Could not export SVG." }),
              HtmlFailure: (error) => Effect.succeed({ ok: false as const, reason: error.reason }),
              PdfFailure: () =>
                Effect.succeed({ ok: false as const, reason: "Could not export PDF." }),
              ShaderAssetFailure: ({ reason }) =>
                Effect.succeed({
                  ok: false as const,
                  reason:
                    reason === "AssetTimeout"
                      ? "Timed out waiting for shader image to load."
                      : "Could not export because a shader image failed to load.",
                }),
              RasterFailure: ({ reason }) =>
                Effect.succeed({
                  ok: false as const,
                  reason: {
                    InvalidRegion: "Image too small. Increase the scale.",
                    ImageTooLarge: "Image too large. Reduce the scale or layer size.",
                    RenderFailed: "Image export failed. Try another format.",
                  }[reason],
                }),
              StorageFailure: (error) =>
                Effect.succeed({ ok: false as const, reason: error.reason }),
            }),
          );

          if (outcome.ok) {
            succeeded.push({
              name: outcome.name,
              missingFonts: outcome.missingFonts,
              embeddedFonts: outcome.embeddedFonts,
              warnings: outcome.warnings,
            });
          } else {
            failed.push({ name: targetName, reason: outcome.reason });
          }
        }

        desktop?.exportFinished(succeeded.length);

        const missingFonts = Array.from(new Set(succeeded.flatMap((item) => item.missingFonts)));
        const warnings = Array.from(new Set(succeeded.flatMap((item) => item.warnings)));
        const failedText = failed.map((item) => item.name + " (" + item.reason + ")").join(", ");

        const embedded = Array.from(new Set(succeeded.flatMap((item) => item.embeddedFonts)));
        const fonts = formatFonts(missingFonts, embedded);

        const notes = [...warnings];

        if (skipped.length === 1)
          notes.push((skipped[0] ?? "One layer") + " has no saved exports.");

        if (skipped.length > 1)
          notes.push(String(skipped.length) + " layers have no saved exports.");

        let message: string;

        if (failed.length === 0 && succeeded.length === 1 && succeeded[0] !== undefined) {
          message = "Downloaded " + succeeded[0].name + fonts;
        } else if (failed.length === 0) {
          message = "Exported " + String(succeeded.length) + " files" + fonts;
        } else if (succeeded.length === 0) {
          message = "Export failed: " + failedText;
        } else {
          message =
            "Exported " +
            String(succeeded.length) +
            " of " +
            String(entries.length) +
            " files" +
            fonts +
            ". Failed: " +
            failedText;
        }

        yield* report(notes.length > 0 ? message + " · " + notes.join(" ") : message);

        return failed.length === 0 && succeeded.length > 0;
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            exportingRows = false;
          }),
        ),
      ),
    );
  },
  /** Export videos. The result is false after a failure or when the person cancels. */
  exportVideoSelection: (scene: Scene, layers: readonly Layer[], options: VideoExportOptions) =>
    Effect.runPromise(
      Effect.forEach(
        layers,
        (layer) =>
          exportVideo(scene, scene.byId.get(layer.id) ?? layer, options).pipe(
            Effect.flatMap((result) =>
              download(result.blob, result.name).pipe(
                Effect.as(formatDownloadSummary(result.name, result.missingFonts)),
              ),
            ),
            Effect.flatMap(report),
          ),
        { discard: true },
      ).pipe(
        Effect.as(true),
        Effect.catchTags({
          VideoExportFailure: (error) => {
            if (error.reason === "Cancelled") return report("Video export cancelled.");

            return report(
              error.detail ??
                {
                  UnsupportedBrowser:
                    "Video export requires WebCodecs (VideoEncoder), which is unavailable in this browser.",
                  UnsupportedCodec: "No supported MP4 video codec is available in this browser.",
                  InvalidOptions: "Invalid video export settings.",
                  VideoTooLarge: "Video dimensions are too large. Reduce the scale or layer size.",
                  RenderFailed: "Could not render frames for video export.",
                  EncodeFailed:
                    "Video encoding failed. Try a smaller size or different frame rate.",
                }[error.reason],
            );
          },
          StorageFailure: (error) => report(error.reason),
        }),
        Effect.map((done) => done === true),
      ),
    ),
  importTokens: (file: File) =>
    Effect.runPromise(
      loadTokens(file).pipe(
        Effect.catchTags({
          StaleDocument: () => report("Document changed. Import tokens again."),
          StorageFailure: (error) => report(error.reason),
          TokenFileError: (error) => report(error.reason),
        }),
      ),
    ),
  downloadTokens: () =>
    Effect.runSync(
      SubscriptionRef.get(state).pipe(
        Effect.flatMap(({ design }) =>
          exportTokens(design).pipe(
            Effect.flatMap((json) =>
              download(
                new Blob([json], { type: "application/json" }),
                design.name + ".tokens.json",
              ),
            ),
          ),
        ),
        Effect.matchEffect({
          onSuccess: () => report("Downloaded tokens JSON"),
          onFailure: (error) =>
            report(
              Predicate.isTagged(error, "StorageFailure")
                ? error.reason
                : "Could not encode tokens",
            ),
        }),
      ),
    ),
  downloadThemes: () =>
    Effect.runSync(
      SubscriptionRef.get(state).pipe(
        Effect.flatMap(({ design }) =>
          download(new Blob([themeCss(design)], { type: "text/css" }), design.name + ".themes.css"),
        ),
        Effect.matchEffect({
          onSuccess: () => report("Downloaded theme CSS"),
          onFailure: (error) => report(error.reason),
        }),
      ),
    ),
  downloadTailwindTheme: () =>
    Effect.runSync(
      SubscriptionRef.get(state).pipe(
        Effect.flatMap(({ design }) =>
          download(
            new Blob([tailwindThemeCss(design)], { type: "text/css" }),
            design.name + ".tailwind.css",
          ),
        ),
        Effect.matchEffect({
          onSuccess: () => report("Downloaded Tailwind theme CSS"),
          onFailure: (error) => report(error.reason),
        }),
      ),
    ),
  downloadDesign: (design: DesignFile, suffix = "") =>
    Effect.runSync(
      writeDesign(design).pipe(
        Effect.flatMap((json) =>
          download(
            new Blob([json], { type: "application/json" }),
            design.name + suffix + ".draftroom.json",
          ),
        ),
        Effect.catchTags({
          StorageFailure: (error) => report(error.reason),
          SchemaError: () => report("Could not encode document"),
        }),
      ),
    ),
  download: () => {
    const { design } = Effect.runSync(SubscriptionRef.get(state));

    // Comments in a room refer to images on the server. Load them before writing the copy.
    void Effect.runPromise(
      Effect.promise(() => commentStore.loadThreadsForExport()).pipe(
        Effect.flatMap(({ threads, missingImages }) =>
          writeDesignWithComments(design, threads).pipe(
            Effect.flatMap((json) =>
              download(
                new Blob([json], { type: "application/json" }),
                design.name + ".draftroom.json",
              ),
            ),
            Effect.tap(() =>
              missingImages === 0
                ? Effect.void
                : report(
                    "Downloaded, but " +
                      String(missingImages) +
                      (missingImages === 1 ? " comment image" : " comment images") +
                      " could not be loaded from the server",
                  ),
            ),
          ),
        ),
        Effect.catchTags({
          StorageFailure: (error) => report(error.reason),
          SchemaError: () => report("Could not encode document"),
        }),
      ),
    );
  },
};
