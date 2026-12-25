import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
  desktopIpcChannels,
  IpcSaveDialogResult,
  type DesktopCommand,
  type DesktopPreload,
  type IpcConfirmPayload,
} from "@draftroom/editor/desktop-protocol";
import { Option, Predicate, Schema } from "effect";

const decodeSaveResult = Schema.decodeUnknownOption(IpcSaveDialogResult);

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
  confirm: async (options: typeof IpcConfirmPayload.Type) => {
    const result: unknown = await ipcRenderer.invoke(desktopIpcChannels.confirm, options);

    return result === true;
  },
};

contextBridge.exposeInMainWorld("draftroomDesktop", api);
