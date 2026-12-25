import { IpcCommandPayload, IpcOpenExternalPayload } from "@draftroom/editor/desktop-protocol";
import { Schema } from "effect";

/** Decode a renderer-to-main command IPC payload with excess properties rejected. */
export const decodeCommandPayload = Schema.decodeUnknownEffect(IpcCommandPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main external link IPC payload with excess properties rejected. */
export const decodeOpenExternalPayload = Schema.decodeUnknownEffect(IpcOpenExternalPayload, {
  onExcessProperty: "error",
});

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
