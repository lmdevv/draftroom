/** Default width of the left sidebar on standard viewports. */
export const DEFAULT_SIDEBAR_WIDTH = 224;

/** Default width of the left sidebar on compact viewports (`<= 960px`). */
export const COMPACT_SIDEBAR_WIDTH = 184;

/** Viewport width at or below which compact sidebar defaults apply. */
const COMPACT_VIEWPORT_BREAKPOINT = 960;

/** Minimum width of the left sidebar in pixels. */
export const MIN_SIDEBAR_WIDTH = 180;

/** Maximum width of the left sidebar in pixels. */
export const MAX_SIDEBAR_WIDTH = 480;

/** Minimum canvas width preserved when the left sidebar is widened. */
const MIN_CANVAS_WIDTH = 320;

const RIGHT_SIDEBAR_WIDTH = 248;

const COMPACT_RIGHT_SIDEBAR_WIDTH = 220;

/** Default CSS max-height of the page list in pixels when not customized. */
export const DEFAULT_PAGE_LIST_MAX_HEIGHT = 158;

/** Minimum height of the resized page list in pixels. */
export const MIN_PAGE_LIST_HEIGHT = 48;

/** Maximum height of the resized page list in pixels. */
export const MAX_PAGE_LIST_HEIGHT = 560;

/** Vertical space reserved for the pages header, layers bar, and first layer rows. */
const MIN_LAYERS_AREA_HEIGHT = 180;

/** Single arrow-key step in pixels when resizing with the keyboard. */
export const RESIZE_STEP = 16;

/** Shift + arrow-key step in pixels when resizing with the keyboard. */
export const RESIZE_LARGE_STEP = 48;

/** Default left sidebar width for the given viewport width. */
export function defaultSidebarWidth(viewportWidth: number): number {
  return viewportWidth <= COMPACT_VIEWPORT_BREAKPOINT
    ? COMPACT_SIDEBAR_WIDTH
    : DEFAULT_SIDEBAR_WIDTH;
}

/** Maximum sensible left sidebar width for the given viewport width. */
export function maxSidebarWidth(viewportWidth: number): number {
  const rightWidth =
    viewportWidth <= COMPACT_VIEWPORT_BREAKPOINT
      ? COMPACT_RIGHT_SIDEBAR_WIDTH
      : RIGHT_SIDEBAR_WIDTH;

  const available = Math.floor(viewportWidth - rightWidth - MIN_CANVAS_WIDTH);

  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, available));
}

/** Clamp a preferred left sidebar width (or `null` for default) to the current viewport. */
export function clampSidebarWidth(preferred: number | null, viewportWidth: number): number {
  const max = maxSidebarWidth(viewportWidth);
  const target = preferred ?? defaultSidebarWidth(viewportWidth);

  return Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(max, target)));
}

/** Maximum sensible page list height for the given left-panel height. */
export function maxPageListHeight(sidebarHeight: number): number {
  const available = Math.floor(sidebarHeight - MIN_LAYERS_AREA_HEIGHT);

  return Math.max(MIN_PAGE_LIST_HEIGHT, Math.min(MAX_PAGE_LIST_HEIGHT, available));
}

/** Clamp a preferred page list height to the current left-panel height, preserving `null` as auto. */
export function clampPageListHeight(
  preferred: number | null,
  sidebarHeight: number,
): number | null {
  if (preferred === null) return null;
  const max = maxPageListHeight(sidebarHeight);

  return Math.round(Math.max(MIN_PAGE_LIST_HEIGHT, Math.min(max, preferred)));
}

/** Compute the next separator value for a keyboard resize event, or `null` if unhandled. */
export function stepResizeValue(input: {
  readonly current: number;
  readonly min: number;
  readonly max: number;
  readonly key: string;
  readonly shiftKey: boolean;
  readonly orientation: "vertical" | "horizontal";
}): number | null {
  const { current, min, max, key, shiftKey, orientation } = input;
  const step = shiftKey ? RESIZE_LARGE_STEP : RESIZE_STEP;

  if (key === "Home") return min;

  if (key === "End") return max;

  if (orientation === "vertical") {
    if (key === "ArrowRight") return Math.min(max, Math.max(min, Math.round(current + step)));

    if (key === "ArrowLeft") return Math.min(max, Math.max(min, Math.round(current - step)));

    return null;
  }

  if (key === "ArrowDown") return Math.min(max, Math.max(min, Math.round(current + step)));

  if (key === "ArrowUp") return Math.min(max, Math.max(min, Math.round(current - step)));

  return null;
}
