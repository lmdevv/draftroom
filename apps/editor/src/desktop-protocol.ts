import { LayerId, LocalFamily, PageId, PdfQuality, RoomId } from "@draftroom/core";
import { Schema } from "effect";
import { everyFileReachable, fileLocation, storedLocation } from "./file-directory.ts";
import { Folders } from "./file-folders.ts";
import type { IpcMcpSetupRequest, IpcMcpSetupResponse } from "./mcp-relay-protocol.ts";

export { PdfQuality };

/** Position is signed so monitors to the left of the primary display work. */
export const WindowBounds = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int.check(Schema.isGreaterThan(0)),
  height: Schema.Int.check(Schema.isGreaterThan(0)),
});

/** A short-lived handle to a face discovered by this host. */
export const FontId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("FontId"));

/** Canvas font metadata excludes filesystem paths. */
export const DesktopFont = Schema.Struct({
  id: FontId,
  family: LocalFamily,
  weight: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
  italic: Schema.Boolean,
});

/** Commands are routed through the active window even when triggered by shortcuts. */
export const DesktopCommand = Schema.Literals([
  "New",
  "Open",
  "Save",
  "Save As",
  "Copy Link",
  "Undo",
  "Redo",
  "Zoom In",
  "Zoom Out",
  "Zoom Reset",
  "Dashboard",
  "RenameSelection",
  "PasteReplace",
]);

/** Single standalone HTML artboard page sent to Chromium's print-to-PDF engine. */
export const IpcPrintPdfPage = Schema.Struct({
  html: Schema.NonEmptyString,
  width: Schema.Finite.check(Schema.isGreaterThan(0)),
  height: Schema.Finite.check(Schema.isGreaterThan(0)),
});

/** Validated renderer-to-main vector PDF print request payload. */
export const IpcPrintPdfPayload = Schema.Struct({
  pages: Schema.NonEmptyArray(IpcPrintPdfPage),
});

/** How many files of a batch export the editor handed over for saving. */
export const IpcExportFinishedPayload = Schema.Struct({
  files: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** IPC channels shared between the Electron preload bridge and main process. */
export const desktopIpcChannels = {
  command: "desktop:command",
  openExternal: "desktop:open-external",
  chooseOpenFile: "desktop:choose-open-file",
  chooseSaveFile: "desktop:choose-save-file",
  chooseExportFolder: "desktop:choose-export-folder",
  exportFinished: "desktop:export-finished",
  confirm: "desktop:confirm",
  tabState: "desktop:tab-state",
  renameDocument: "desktop:rename-document",
  shellState: "desktop:shell-state",
  shellAction: "desktop:shell-action",
  shellStartRename: "desktop:shell-start-rename",
  shellShortcut: "desktop:shortcut",
  printPdf: "desktop:print-pdf",
  prepareReload: "desktop:prepare-reload",
  snapshot: "desktop:snapshot",
  saveResult: "desktop:save-result",
  mcpSetup: "desktop:mcp-setup",
  collabServers: "desktop:collab-servers",
  prepareCollabServer: "desktop:prepare-collab-server",
  removeCollabServer: "desktop:remove-collab-server",
  takeCollabContinuation: "desktop:take-collab-continuation",
  roomState: "desktop:room-state",
  roomLinkWaiting: "desktop:room-link-waiting",
  takeRoomLinks: "desktop:take-room-links",
} as const;

/**
 * Settlement outcome reported by the editor after a Save or Save As attempt. `other-files` means
 * the open file was saved, but another file in this tab still holds unsaved work.
 */
export const IpcSaveOutcome = Schema.Literals([
  "saved",
  "cancelled",
  "failed",
  "dirty",
  "other-files",
]);

/** Validated renderer-to-main save settlement payload. */
export const IpcSaveResultPayload = Schema.Struct({
  outcome: IpcSaveOutcome,
});

/** Serialized single-user history snapshot preserved in host memory across a CSP reload. */
export const IpcHistorySnapshotEntry = Schema.Struct({
  source: Schema.String,
  returnPage: Schema.NonEmptyString,
});

/** A file of the tab that is not open, with what is known about its copy on disk. */
const TabFile = Schema.Struct({
  ...storedLocation.fields,
  source: Schema.String,
  /** Empty until the file has its own place on disk. */
  path: Schema.String,
  dirty: Schema.Boolean,
  conflict: Schema.Boolean,
});

/**
 * The dashboard of one tab. The content of the open file travels in a snapshot, or lives in its
 * room, so only its location is here.
 */
export const TabFiles = Schema.Struct({
  current: fileLocation,
  files: Schema.Array(TabFile),
  folders: Folders,
}).check(Schema.makeFilter(everyFileReachable));

/** The dashboard of one tab. */
export type TabFiles = typeof TabFiles.Type;

/** In-memory local document state carried across a CSP reload (never written to URLs or disk). */
export const IpcReloadDocumentState = Schema.Struct({
  path: Schema.String,
  source: Schema.String,
  dirty: Schema.Boolean,
  conflict: Schema.Boolean,
  files: Schema.optionalKey(TabFiles),
  past: Schema.Array(IpcHistorySnapshotEntry),
  future: Schema.Array(IpcHistorySnapshotEntry),
});

/** Pending user-initiated collaboration action resumed immediately after a CSP reload. */
export const IpcCollabContinuationAction = Schema.TaggedUnion({
  Upload: {
    httpUrl: Schema.NonEmptyString,
    wsUrl: Schema.NonEmptyString,
    ownerName: Schema.String,
    ownerEmail: Schema.String,
    linkAccess: Schema.Literals(["team", "anyone"]),
    adminToken: Schema.optionalKey(Schema.String),
  },
  Join: {
    rawLink: Schema.NonEmptyString,
  },
  Invite: {
    rawLink: Schema.NonEmptyString,
  },
});

/** Validated renderer-to-main request to approve and/or activate a collaboration server in this tab. */
export const IpcPrepareCollabServerPayload = Schema.Struct({
  serverUrl: Schema.NonEmptyString,
  document: Schema.optionalKey(IpcReloadDocumentState),
  continuation: Schema.optionalKey(IpcCollabContinuationAction),
});

/** Structured host response to `prepareCollabServer`. */
export const IpcPrepareCollabServerResult = Schema.TaggedUnion({
  Ready: {
    httpOrigin: Schema.NonEmptyString,
    wsOrigin: Schema.NonEmptyString,
  },
  Reloading: {
    httpOrigin: Schema.NonEmptyString,
    wsOrigin: Schema.NonEmptyString,
  },
  Denied: {
    message: Schema.String,
  },
  Invalid: {
    reason: Schema.Literals(["invalid", "insecure"]),
    message: Schema.String,
  },
});

/** Validated renderer-to-main request to remove a remembered collaboration server. */
export const IpcRemoveCollabServerPayload = Schema.Struct({
  serverUrl: Schema.NonEmptyString,
});

/** One-shot in-memory continuation returned to a reloaded tab after CSP widens. */
export const IpcCollabContinuationPayload = Schema.Struct({
  past: Schema.Array(IpcHistorySnapshotEntry),
  future: Schema.Array(IpcHistorySnapshotEntry),
  action: IpcCollabContinuationAction,
});

/** Non-sensitive room metadata persisted for quit-and-reopen restoration (never contains tokens). */
export const DesktopRoomInfo = Schema.Struct({
  roomId: RoomId,
  httpOrigin: Schema.NonEmptyString,
  wsUrl: Schema.NonEmptyString,
  title: Schema.String,
  name: Schema.String,
  color: Schema.String,
});

/** Validated renderer-to-main notification when a tab enters, updates, or leaves a room. */
export const IpcRoomStatePayload = Schema.Struct({
  room: Schema.NullOr(DesktopRoomInfo),
  /** The room shows its file, so it no longer counts as opening. */
  loaded: Schema.optionalKey(Schema.Boolean),
  localSource: Schema.optionalKey(Schema.String),
  /** The local copy holds edits that the room never received. */
  localDirty: Schema.optionalKey(Schema.Boolean),
  reloadToTightenCsp: Schema.optionalKey(Schema.Boolean),
});

/** Validated renderer-to-main document snapshot payload used for reload and crash recovery. */
export const IpcSnapshotPayload = Schema.Struct({
  requestId: Schema.optionalKey(Schema.NonEmptyString),
  path: Schema.String,
  source: Schema.String,
  dirty: Schema.Boolean,
  conflict: Schema.Boolean,
  files: Schema.optionalKey(TabFiles),
});

/** Validated shell shortcut action forwarded from renderer or shell keydown. */
export const IpcShellShortcut = Schema.Literals([
  "new-file",
  "new-tab",
  "close-tab",
  "reopen-closed-tab",
  "next-tab",
  "previous-tab",
  "new-window",
  "close-window",
  "dashboard",
  "copy-link",
  "reload",
  "force-reload",
  "tab-1",
  "tab-2",
  "tab-3",
  "tab-4",
  "tab-5",
  "tab-6",
  "tab-7",
  "tab-8",
  "tab-9",
]);

/** Validated shortcut IPC payload. */
export const IpcShellShortcutPayload = Schema.Struct({
  action: IpcShellShortcut,
});

/** Validated renderer-to-main command dispatch payload. */
export const IpcCommandPayload = Schema.Struct({
  command: DesktopCommand,
});

/** Validated renderer-to-main external link payload. */
export const IpcOpenExternalPayload = Schema.Struct({
  url: Schema.NonEmptyString,
});

/** Validated renderer-to-main file dialog options payload. */
export const IpcDialogPathPayload = Schema.Struct({
  defaultPath: Schema.optionalKey(Schema.String),
});

/** Validated renderer-to-main confirmation dialog payload. */
export const IpcConfirmPayload = Schema.Struct({
  message: Schema.NonEmptyString,
  detail: Schema.optionalKey(Schema.String),
  confirmLabel: Schema.NonEmptyString,
  cancelLabel: Schema.optionalKey(Schema.NonEmptyString),
});

/** Validated result returned by a save file dialog. */
export const IpcSaveDialogResult = Schema.Struct({
  path: Schema.NullOr(Schema.NonEmptyString),
  overwrite: Schema.Boolean,
});

/** Validated editor-to-main tab metadata synchronization payload. */
export const IpcTabStatePayload = Schema.Struct({
  title: Schema.String,
  path: Schema.String,
  /** Whether any file of the tab holds unsaved work. */
  dirty: Schema.Boolean,
  openFileDirty: Schema.Boolean,
  hasSelection: Schema.Boolean,
});

/** Validated main-to-editor document rename payload. */
export const IpcRenameDocumentPayload = Schema.Struct({
  name: Schema.NonEmptyString,
});

/** A link to the room of a tab. The editor takes it once the room has loaded. */
export const IpcRoomLink = Schema.Struct({
  roomId: RoomId,
  token: Schema.optionalKey(Schema.NonEmptyString),
  fromMember: Schema.optionalKey(Schema.Literal(true)),
  pageId: Schema.optionalKey(PageId),
  layerId: Schema.optionalKey(LayerId),
});

/** The links that wait for a tab, oldest first. */
export const IpcRoomLinks = Schema.Array(IpcRoomLink);

/** Tab summary rendered inside the Electron window tab strip. */
export const ShellTabSummary = Schema.Struct({
  id: Schema.NonEmptyString,
  title: Schema.String,
  path: Schema.String,
  dirty: Schema.Boolean,
  active: Schema.Boolean,
});

/** Complete tab strip state pushed from Electron main to a window's shell chrome. */
export const ShellStatePayload = Schema.Struct({
  tabs: Schema.Array(ShellTabSummary),
  canReopenClosed: Schema.Boolean,
});

/** Validated actions sent from a window's tab strip chrome to the Electron main process. */
export const IpcShellActionPayload = Schema.TaggedUnion({
  NewTab: {},
  SelectTab: { tabId: Schema.NonEmptyString },
  CloseTab: { tabId: Schema.NonEmptyString },
  ReorderTab: {
    tabId: Schema.NonEmptyString,
    targetIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  },
  RenameTab: { tabId: Schema.NonEmptyString, name: Schema.NonEmptyString },
  ContextMenu: { tabId: Schema.NonEmptyString },
  Ready: {},
});

/** Minimal preload bridge exposed to the sandboxed Electron editor renderer. */
export type DesktopPreload = {
  readonly platform: string;
  readonly sendCommand: (command: typeof DesktopCommand.Type) => Promise<void>;
  readonly onCommand: (listener: (command: string) => void) => () => void;
  readonly openExternal: (url: string) => Promise<boolean>;
  readonly chooseOpenFile: (defaultPath?: string) => Promise<string | null>;
  readonly chooseSaveFile: (defaultPath?: string) => Promise<typeof IpcSaveDialogResult.Type>;
  /** Ask once where the files of a batch go. False when the person cancels. */
  readonly chooseExportFolder: () => Promise<boolean>;
  /** Later downloads ask for their own location again. */
  readonly exportFinished: (files: number) => void;
  readonly confirm: (options: typeof IpcConfirmPayload.Type) => Promise<boolean>;
  readonly reportTabState: (state: typeof IpcTabStatePayload.Type) => void;
  readonly onRenameDocument: (listener: (name: string) => void) => () => void;
  readonly sendShortcut: (action: typeof IpcShellShortcut.Type) => void;
  readonly printPdf: (payload: typeof IpcPrintPdfPayload.Type) => Promise<string | null>;
  readonly onPrepareReload: (listener: (requestId: string) => void) => () => void;
  readonly sendSnapshot: (payload: typeof IpcSnapshotPayload.Type) => void;
  readonly reportSaveResult: (outcome: typeof IpcSaveOutcome.Type) => void;
  readonly mcpSetup: (request: IpcMcpSetupRequest) => Promise<IpcMcpSetupResponse>;
  readonly listCollabServers: () => Promise<readonly string[]>;
  readonly prepareCollabServer: (
    payload: typeof IpcPrepareCollabServerPayload.Type,
  ) => Promise<typeof IpcPrepareCollabServerResult.Type>;
  readonly removeCollabServer: (serverUrl: string) => Promise<readonly string[]>;
  readonly takeCollabContinuation: () => Promise<typeof IpcCollabContinuationPayload.Type | null>;
  readonly reportRoomState: (payload: typeof IpcRoomStatePayload.Type) => void;
  /** Called when a link to this tab's room waits for `takeRoomLinks`. */
  readonly onRoomLinkWaiting: (listener: () => void) => () => void;
  readonly takeRoomLinks: () => Promise<typeof IpcRoomLinks.Type>;
};

/** Only the launched editor may send file operations. */
export const DesktopRequest = Schema.TaggedUnion({
  Command: { command: DesktopCommand },
  Bounds: { bounds: WindowBounds },
  Dirty: { dirty: Schema.Boolean },
  Snapshot: {
    path: Schema.String,
    source: Schema.String,
    dirty: Schema.Boolean,
    conflict: Schema.Boolean,
    location: Schema.optionalKey(fileLocation),
  },
  /** The other files of the tab. Sent before a snapshot of a newly opened file. */
  Files: { files: TabFiles },
  /** The open file has no copy on disk. */
  Detach: {},
  /** Another file of the tab is open now. An empty path means it is not on disk yet. */
  Attach: { path: Schema.String },
  Open: { path: Schema.NonEmptyString },
  Keep: { path: Schema.NonEmptyString },
  /** The person chose the artboard that stands for a file on disk. */
  Cover: { path: Schema.NonEmptyString, cover: LayerId },
  Save: {
    path: Schema.NonEmptyString,
    source: Schema.String,
    overwrite: Schema.Boolean,
    /** The thumbnail choice of the tab, or null for none. It counts only for a new path. */
    cover: Schema.optionalKey(Schema.NullOr(LayerId)),
  },
  SaveCopy: { path: Schema.NonEmptyString, source: Schema.String, overwrite: Schema.Boolean },
  RefreshFonts: {},
});

/** An acknowledgement only applies to the revision the editor sent. */
export const DesktopEvent = Schema.TaggedUnion({
  Ready: {
    recent: Schema.Array(Schema.String),
    fonts: Schema.Array(DesktopFont),
    /** The app still lists the installed fonts and sends them later. */
    fontsPending: Schema.optionalKey(Schema.Boolean),
    activeCollabOrigin: Schema.optionalKey(Schema.NonEmptyString),
  },
  Fonts: {
    fonts: Schema.Array(DesktopFont),
  },
  Restored: {
    path: Schema.String,
    source: Schema.String,
    dirty: Schema.Boolean,
    conflict: Schema.Boolean,
    files: Schema.optionalKey(TabFiles),
    recent: Schema.Array(Schema.String),
  },
  RoomRestored: {
    room: DesktopRoomInfo,
    files: Schema.optionalKey(TabFiles),
    recent: Schema.Array(Schema.String),
  },
  ContinuationReady: {},
  Command: { command: DesktopCommand },
  Opened: {
    path: Schema.String,
    source: Schema.String,
    cover: Schema.optionalKey(LayerId),
    recent: Schema.Array(Schema.String),
  },
  /** Another tab changed the thumbnail choice of a file, or a new file without one replaced it. */
  CoverChanged: { path: Schema.String, cover: Schema.NullOr(LayerId) },
  Saved: { path: Schema.String, recent: Schema.Array(Schema.String) },
  SavedCopy: { path: Schema.String, recent: Schema.Array(Schema.String) },
  Exists: { path: Schema.String },
  Changed: { path: Schema.String },
  SaveConflict: { path: Schema.String },
  Warning: { message: Schema.String },
  Kept: { path: Schema.String },
  Error: { message: Schema.String },
});
