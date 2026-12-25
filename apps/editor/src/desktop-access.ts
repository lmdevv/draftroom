import { Redacted, Schema } from "effect";
import type { DesktopFont, DesktopPreload } from "./desktop-protocol.ts";

declare global {
  interface Window {
    readonly draftroomDesktop?: DesktopPreload;
  }
}

const validKey = Schema.is(Schema.String.check(Schema.isUUID()));

/** A loopback URL by itself never enables filesystem access. */
export const desktopKey =
  "document" in globalThis &&
  document.querySelector('meta[name="draftroom-desktop"]') &&
  location.hostname === "127.0.0.1" &&
  location.protocol === "http:" &&
  validKey(location.hash.slice(1))
    ? Redacted.make(location.hash.slice(1))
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

let activeDesktopFonts: readonly (typeof DesktopFont.Type)[] = [];

/** Update the active desktop local font descriptors for vector PDF printing. */
export function setDesktopFonts(fonts: readonly (typeof DesktopFont.Type)[]) {
  activeDesktopFonts = fonts;
}

/** Return the currently registered desktop local font descriptors for vector PDF printing. */
export function currentDesktopFonts(): readonly (typeof DesktopFont.Type)[] {
  return activeDesktopFonts;
}
