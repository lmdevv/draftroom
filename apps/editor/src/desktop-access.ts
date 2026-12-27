import { parseDesktopKey } from "./deep-link.ts";
import type { DesktopFont, DesktopPreload } from "./desktop-protocol.ts";

declare global {
  interface Window {
    readonly draftroomDesktop?: DesktopPreload;
  }
}

/** A loopback URL by itself never enables filesystem access. */
export const desktopKey =
  "document" in globalThis &&
  document.querySelector('meta[name="draftroom-desktop"]') &&
  location.hostname === "127.0.0.1" &&
  location.protocol === "http:"
    ? parseDesktopKey(location.hash)
    : undefined;

/** Typed preload bridge present only inside the Electron desktop shell. */
export const desktopPreload: DesktopPreload | undefined =
  desktopKey !== undefined && "window" in globalThis ? window.draftroomDesktop : undefined;

/** Return the active desktop tab identifier from `?tab=...`, or `undefined` outside desktop. */
export function desktopTabId(): string | undefined {
  if (desktopKey === undefined || !("location" in globalThis)) return undefined;
  const id = new URLSearchParams(location.search).get("tab");

  return id !== null && id.length > 0 ? id : "default";
}

/** Name a desktop document in this browser's storage. An unsaved one belongs to its tab. */
export function desktopFileKey(path: string): string {
  return path === "" ? "desktop-tab:" + (desktopTabId() ?? "") : "desktop:" + path;
}

let activeDesktopFonts: readonly (typeof DesktopFont.Type)[] = [];

/** Update the active desktop local font descriptors for vector PDF printing. */
export function setDesktopFonts(fonts: readonly (typeof DesktopFont.Type)[]) {
  activeDesktopFonts = fonts;
}

/** Return the currently registered desktop local font descriptors for vector PDF printing. */
export function currentDesktopFonts(): readonly (typeof DesktopFont.Type)[] {
  return activeDesktopFonts;
}
