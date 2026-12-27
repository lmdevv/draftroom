import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
  desktopIpcChannels,
  IpcCollabContinuationPayload,
  IpcDeepLinkTargetPayload,
  IpcPrepareCollabServerResult,
  IpcRenameDocumentPayload,
  IpcSaveDialogResult,
  type DesktopCommand,
  type DesktopPreload,
  type IpcConfirmPayload,
  type IpcPrepareCollabServerPayload,
  type IpcPrintPdfPayload,
  type IpcRoomStatePayload,
  type IpcSaveOutcome,
  type IpcShellShortcut,
  type IpcSnapshotPayload,
  type IpcTabStatePayload,
} from "@draftroom/editor/desktop-protocol";
import { IpcMcpSetupResponse, type IpcMcpSetupRequest } from "@draftroom/editor/mcp-relay-protocol";
import { Option, Predicate, Schema } from "effect";

const decodeSaveResult = Schema.decodeUnknownOption(IpcSaveDialogResult);

const decodeRename = Schema.decodeUnknownOption(IpcRenameDocumentPayload);

const decodeMcpSetupResponse = Schema.decodeUnknownOption(IpcMcpSetupResponse);

const decodeCollabServers = Schema.decodeUnknownOption(Schema.Array(Schema.NonEmptyString));

const decodePrepareCollabResult = Schema.decodeUnknownOption(IpcPrepareCollabServerResult);

const decodeCollabContinuation = Schema.decodeUnknownOption(IpcCollabContinuationPayload);

const decodeDeepLinkTarget = Schema.decodeUnknownOption(IpcDeepLinkTargetPayload, {
  onExcessProperty: "error",
});

const api: DesktopPreload = {
  platform: process.platform,
  sendCommand: (command: typeof DesktopCommand.Type) =>
    ipcRenderer.invoke(desktopIpcChannels.command, { command }).then(() => undefined),
  onCommand: (listener: (command: string) => void) => {
    const handler = (_event: IpcRendererEvent, command: string) => {
      if (Predicate.isString(command)) listener(command);
    };

    ipcRenderer.on(desktopIpcChannels.command, handler);

    return () => {
      ipcRenderer.off(desktopIpcChannels.command, handler);
    };
  },
  openExternal: async (url: string) => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.openExternal, { url });

    return result === true;
  },
  chooseOpenFile: async (defaultPath?: string) => {
    const payload = defaultPath !== undefined ? { defaultPath } : {};
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.chooseOpenFile, payload);

    return Predicate.isString(result) && result.length > 0 ? result : null;
  },
  chooseSaveFile: async (defaultPath?: string) => {
    const payload = defaultPath !== undefined ? { defaultPath } : {};
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.chooseSaveFile, payload);
    const parsed = decodeSaveResult(result);

    return Option.isSome(parsed) ? parsed.value : { path: null, overwrite: false };
  },
  chooseExportFolder: async () => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.chooseExportFolder);

    return result === true;
  },
  exportFinished: (files: number) => {
    ipcRenderer.send(desktopIpcChannels.exportFinished, { files });
  },
  confirm: async (options: typeof IpcConfirmPayload.Type) => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.confirm, options);

    return result === true;
  },
  reportTabState: (state: typeof IpcTabStatePayload.Type) => {
    ipcRenderer.send(desktopIpcChannels.tabState, state);
  },
  onRenameDocument: (listener: (name: string) => void) => {
    const handler = (_event: IpcRendererEvent, payload: Schema.Json) => {
      const parsed = decodeRename(payload);

      if (Option.isSome(parsed)) listener(parsed.value.name);
    };

    ipcRenderer.on(desktopIpcChannels.renameDocument, handler);

    return () => {
      ipcRenderer.off(desktopIpcChannels.renameDocument, handler);
    };
  },
  sendShortcut: (action: typeof IpcShellShortcut.Type) => {
    ipcRenderer.send(desktopIpcChannels.shellShortcut, { action });
  },
  printPdf: async (payload: typeof IpcPrintPdfPayload.Type) => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.printPdf, payload);

    return Predicate.isString(result) && result.length > 0 ? result : null;
  },
  onPrepareReload: (listener: (requestId: string) => void) => {
    const handler = (_event: IpcRendererEvent, requestId: string) => {
      if (Predicate.isString(requestId) && requestId.length > 0) listener(requestId);
    };

    ipcRenderer.on(desktopIpcChannels.prepareReload, handler);

    return () => {
      ipcRenderer.off(desktopIpcChannels.prepareReload, handler);
    };
  },
  sendSnapshot: (payload: typeof IpcSnapshotPayload.Type) => {
    ipcRenderer.send(desktopIpcChannels.snapshot, payload);
  },
  reportSaveResult: (outcome: typeof IpcSaveOutcome.Type) => {
    ipcRenderer.send(desktopIpcChannels.saveResult, { outcome });
  },
  mcpSetup: async (request: IpcMcpSetupRequest) => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.mcpSetup, request);
    const parsed = decodeMcpSetupResponse(result);

    if (Option.isSome(parsed)) return parsed.value;

    return IpcMcpSetupResponse.cases.SetupError.make({
      code: "InvalidRequest",
      message: "Unexpected response from Draftroom desktop setup handler.",
    });
  },
  listCollabServers: async () => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.collabServers);
    const parsed = decodeCollabServers(result);

    return Option.isSome(parsed) ? parsed.value : [];
  },
  prepareCollabServer: async (payload: typeof IpcPrepareCollabServerPayload.Type) => {
    const result: unknown = await ipcRenderer.invoke(
      desktopIpcChannels.prepareCollabServer,
      payload,
    );

    const parsed = decodePrepareCollabResult(result);

    return Option.isSome(parsed)
      ? parsed.value
      : IpcPrepareCollabServerResult.cases.Invalid.make({
          reason: "invalid",
          message: "Could not authorize collaboration server.",
        });
  },
  removeCollabServer: async (serverUrl: string) => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.removeCollabServer, {
      serverUrl,
    });

    const parsed = decodeCollabServers(result);

    return Option.isSome(parsed) ? parsed.value : [];
  },
  takeCollabContinuation: async () => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.takeCollabContinuation);

    if (result === null || result === undefined) return null;
    const parsed = decodeCollabContinuation(result);

    return Option.isSome(parsed) ? parsed.value : null;
  },
  reportRoomState: (payload: typeof IpcRoomStatePayload.Type) => {
    ipcRenderer.send(desktopIpcChannels.roomState, payload);
  },
  onDeepLinkTarget: (listener: (target: typeof IpcDeepLinkTargetPayload.Type) => void) => {
    const handler = (_event: IpcRendererEvent, payload: Schema.Json) => {
      const parsed = decodeDeepLinkTarget(payload);

      if (Option.isSome(parsed)) listener(parsed.value);
    };

    ipcRenderer.on(desktopIpcChannels.deepLinkTarget, handler);

    return () => {
      ipcRenderer.off(desktopIpcChannels.deepLinkTarget, handler);
    };
  },
};

contextBridge.exposeInMainWorld("draftroomDesktop", api);
