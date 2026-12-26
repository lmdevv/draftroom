import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
  desktopIpcChannels,
  ShellStatePayload,
  type IpcShellActionPayload,
  type IpcShellShortcut,
} from "@draftroom/editor/desktop-protocol";
import { Option, Predicate, Schema } from "effect";

const decodeShellState = Schema.decodeUnknownOption(ShellStatePayload);

const shellApi = {
  platform: process.platform,
  sendAction: (action: typeof IpcShellActionPayload.Type) => {
    ipcRenderer.send(desktopIpcChannels.shellAction, action);
  },
  sendShortcut: (action: typeof IpcShellShortcut.Type) => {
    ipcRenderer.send(desktopIpcChannels.shellShortcut, { action });
  },
  onState: (listener: (state: typeof ShellStatePayload.Type) => void) => {
    const handler = (_event: IpcRendererEvent, payload: Schema.Json) => {
      const parsed = decodeShellState(payload);

      if (Option.isSome(parsed)) listener(parsed.value);
    };

    ipcRenderer.on(desktopIpcChannels.shellState, handler);

    return () => {
      ipcRenderer.off(desktopIpcChannels.shellState, handler);
    };
  },
  onStartRename: (listener: (tabId: string) => void) => {
    const handler = (_event: IpcRendererEvent, tabId: string) => {
      if (Predicate.isString(tabId) && tabId.length > 0) listener(tabId);
    };

    ipcRenderer.on(desktopIpcChannels.shellStartRename, handler);

    return () => {
      ipcRenderer.off(desktopIpcChannels.shellStartRename, handler);
    };
  },
};

contextBridge.exposeInMainWorld("draftroomShell", shellApi);
