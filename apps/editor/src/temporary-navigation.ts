/** A temporary override never replaces the drawing tool or selection. */
export type TemporaryNavigationMode = "pan" | "zoom-in" | "zoom-out" | null;

type HeldKeys = {
  readonly space: boolean;
  readonly zoomCode: string | null;
  readonly mode: Exclude<TemporaryNavigationMode, null>;
} | null;

const ctrlSpace = /\b(win|linux|x11|cros)/i.test(navigator.platform || navigator.userAgent);

type Key = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "type">;

function isSpace(event: Key) {
  return event.key === " " || event.code === "Space";
}

function isZoom(event: Key) {
  const key = event.key.toLowerCase();

  // Match the logical key on AZERTY and QWERTZ. Option+Z may produce omega.
  return key === "z" || (event.altKey && key === "ω");
}

/** Reserve only navigation shortcuts, leaving undo and system shortcuts alone. */
export function navigationShortcut(event: Key) {
  if (event.metaKey) return false;

  if (isSpace(event)) return event.ctrlKey ? ctrlSpace : !event.altKey;

  return !event.ctrlKey && isZoom(event);
}

/** Track key identity across modifier changes and reset on focus loss. */
export function navigationKeys(current: HeldKeys, event: Key | null): HeldKeys {
  if (event === null || event.metaKey) return null;
  const down = event.type === "keydown";
  let space = current?.space ?? false;
  let zoomCode = current?.zoomCode ?? null;

  if (isSpace(event)) space = down && navigationShortcut(event);

  if (event.ctrlKey) zoomCode = null;
  else if (down && isZoom(event)) zoomCode = event.code;
  else if (!down && (event.code === zoomCode || (zoomCode === "" && isZoom(event))))
    zoomCode = null;

  if (!space && zoomCode === null) return null;
  const zooming = zoomCode !== null || (space && event.ctrlKey && ctrlSpace);
  const mode = zooming ? (event.altKey ? "zoom-out" : "zoom-in") : "pan";

  if (current?.mode === mode && current.space === space && current.zoomCode === zoomCode)
    return current;

  return { space, zoomCode, mode };
}

/** Use the same scale steps as the zoom toolbar in either direction. */
export function temporaryZoomFactor(mode: TemporaryNavigationMode) {
  if (mode === "zoom-in") return 1.25;

  if (mode === "zoom-out") return 0.8;

  return undefined;
}
