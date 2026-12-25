import { parseDesktopKey } from "./deep-link.ts";

/** A loopback URL by itself never enables filesystem access. */
export const desktopKey =
  "document" in globalThis &&
  document.querySelector('meta[name="draftroom-desktop"]') &&
  location.hostname === "127.0.0.1" &&
  location.protocol === "http:"
    ? parseDesktopKey(location.hash)
    : undefined;
