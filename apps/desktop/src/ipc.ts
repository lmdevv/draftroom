import {
  IpcCommandPayload,
  IpcConfirmPayload,
  IpcDialogPathPayload,
  IpcOpenExternalPayload,
  IpcPrintPdfPayload,
  IpcShellActionPayload,
  IpcShellShortcutPayload,
  IpcTabStatePayload,
} from "@draftroom/editor/desktop-protocol";
import { Schema } from "effect";

/** Decode a renderer-to-main command IPC payload with excess properties rejected. */
export const decodeCommandPayload = Schema.decodeUnknownEffect(IpcCommandPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main external link IPC payload with excess properties rejected. */
export const decodeOpenExternalPayload = Schema.decodeUnknownEffect(IpcOpenExternalPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main file dialog options payload with excess properties rejected. */
export const decodeDialogPathPayload = Schema.decodeUnknownEffect(IpcDialogPathPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main confirmation dialog payload with excess properties rejected. */
export const decodeConfirmPayload = Schema.decodeUnknownEffect(IpcConfirmPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main tab state sync payload with excess properties rejected. */
export const decodeTabStatePayload = Schema.decodeUnknownEffect(IpcTabStatePayload, {
  onExcessProperty: "error",
});

/** Decode a tab-bar chrome action IPC payload with excess properties rejected. */
export const decodeShellActionPayload = Schema.decodeUnknownEffect(IpcShellActionPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main shell shortcut IPC payload with excess properties rejected. */
export const decodeShellShortcutPayload = Schema.decodeUnknownEffect(IpcShellShortcutPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main vector PDF print payload with excess properties rejected. */
export const decodePrintPdfPayload = Schema.decodeUnknownEffect(IpcPrintPdfPayload, {
  onExcessProperty: "error",
});

/** Ensure chosen save paths carry the `.draftroom` suffix. */
export function ensureDraftroomExtension(filePath: string): string {
  return /\.draftroom$/i.test(filePath) ? filePath : filePath + ".draftroom";
}

/** Policy result for a navigation or `window.open` target URL. */
export type NavigationDecision = "allow" | "external" | "deny";

/**
 * Restrict in-app navigation to the exact loopback app origin.
 * External `http:` and `https:` URLs open in the OS browser; all other schemes are denied.
 */
export function navigationDecision(rawUrl: string, appOrigin: string): NavigationDecision {
  let target: URL;
  let origin: URL;

  try {
    target = new URL(rawUrl);
    origin = new URL(appOrigin);
  } catch {
    return "deny";
  }

  if (target.protocol === "http:" && target.origin === origin.origin) return "allow";

  if (target.protocol === "http:" || target.protocol === "https:") return "external";

  return "deny";
}
