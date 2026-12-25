import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
  desktopIpcChannels,
  type DesktopCommand,
  type DesktopPreload,
} from "@draftroom/editor/desktop-protocol";
import { Predicate } from "effect";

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
};

contextBridge.exposeInMainWorld("draftroomDesktop", api);
