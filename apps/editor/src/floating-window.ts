import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

/** Top-left coordinate of a floating window inside its containing bounds. */
type WindowPoint = { readonly left: number; readonly top: number };

/** Width and height of a floating window or its containing bounds. */
type WindowSize = { readonly width: number; readonly height: number };

/** Clamp a floating window position so the whole window stays inside its containing view. */
export function clampFloatingPosition(
  position: WindowPoint,
  size: WindowSize,
  bounds: WindowSize,
  margin = 8,
): WindowPoint {
  const maxLeft = Math.max(margin, bounds.width - size.width - margin);
  const maxTop = Math.max(margin, bounds.height - size.height - margin);

  return {
    left: Math.round(Math.max(margin, Math.min(position.left, maxLeft))),
    top: Math.round(Math.max(margin, Math.min(position.top, maxTop))),
  };
}

/** Compute the clamped position after dragging a floating window by a pointer delta. */
export function movedFloatingPosition(
  start: WindowPoint,
  delta: { readonly x: number; readonly y: number },
  size: WindowSize,
  bounds: WindowSize,
  margin = 8,
): WindowPoint {
  return clampFloatingPosition(
    { left: start.left + delta.x, top: start.top + delta.y },
    size,
    bounds,
    margin,
  );
}

const enterRoles =
  'button, a[href], select, textarea, [contenteditable="true"], [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="combobox"], [role="listbox"], [role="textbox"], [role="spinbutton"], [role="searchbox"]';

const handleControls =
  'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="combobox"]';

const nonTextInputTypes = new Set(["range", "checkbox", "radio"]);

/** Whether the focused or targeted element consumes Enter itself (fields, buttons, menus). */
export function needsEnterKey(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;

  if (target instanceof HTMLInputElement) {
    return !nonTextInputTypes.has(target.type.toLowerCase());
  }

  if (target instanceof HTMLElement && target.isContentEditable) return true;

  return target.closest(enterRoles) !== null;
}

/** Run something for a plain Enter that no field, button or menu takes, before the canvas gets it. */
export function useEnterKey(press: () => void, enabled = true) {
  const handle = useEffectEvent((event: KeyboardEvent) => {
    if (
      !enabled ||
      event.key !== "Enter" ||
      event.repeat ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing ||
      needsEnterKey(event.target)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    press();
  });

  useEffect(() => {
    const listen = (event: KeyboardEvent) => handle(event);
    window.addEventListener("keydown", listen, true);

    return () => window.removeEventListener("keydown", listen, true);
  }, []);
}

/** Whether a pointer event inside a floating window title bar hit an interactive control. */
function isInteractiveHandleTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(handleControls) !== null;
}

/** The focus stays where it was, so that a person can go on typing. */
function keepFocus(event: ReactMouseEvent<HTMLElement>) {
  if (!isInteractiveHandleTarget(event.target)) event.preventDefault();
}

type DragState = {
  readonly pointerId: number;
  readonly start: WindowPoint;
  readonly origin: { readonly x: number; readonly y: number };
  readonly size: WindowSize;
  moved: boolean;
};

function defaultBounds(): WindowSize {
  return { width: window.innerWidth, height: window.innerHeight };
}

function positionInContainer(panel: HTMLElement): WindowPoint {
  const rect = panel.getBoundingClientRect();
  const parent = panel.offsetParent;

  if (parent instanceof HTMLElement && getComputedStyle(panel).position !== "fixed") {
    const parentRect = parent.getBoundingClientRect();

    return { left: rect.left - parentRect.left, top: rect.top - parentRect.top };
  }

  return { left: rect.left, top: rect.top };
}

/**
 * Shared title-bar drag, viewport clamping, and double-click-to-reset behavior for floating windows.
 */
export function useFloatingWindow({
  panelRef,
  bounds = defaultBounds,
  margin = 8,
  resetKey,
}: {
  readonly panelRef: RefObject<HTMLElement | null>;
  readonly bounds?: () => WindowSize;
  readonly margin?: number;
  readonly resetKey?: unknown;
}) {
  const [moved, setMoved] = useState<WindowPoint | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const readBounds = useEffectEvent(bounds);
  const isMoved = moved !== null;

  useEffect(() => {
    setMoved(null);
    dragRef.current = null;
    setDragging(false);
  }, [resetKey]);

  useLayoutEffect(() => {
    if (!isMoved) return undefined;

    function clampCurrent() {
      const panel = panelRef.current;

      if (panel === null) return;
      const rect = panel.getBoundingClientRect();
      const currentBounds = readBounds();

      setMoved((current) => {
        if (current === null) return null;

        const next = clampFloatingPosition(
          current,
          { width: rect.width, height: rect.height },
          currentBounds,
          margin,
        );

        return next.left === current.left && next.top === current.top ? current : next;
      });
    }

    clampCurrent();
    window.addEventListener("resize", clampCurrent);

    return () => window.removeEventListener("resize", clampCurrent);
  }, [isMoved, margin, panelRef]);

  function onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || isInteractiveHandleTarget(event.target)) return;
    const panel = panelRef.current;

    if (panel === null) return;
    event.preventDefault();
    event.stopPropagation();

    const rect = panel.getBoundingClientRect();

    dragRef.current = {
      pointerId: event.pointerId,
      start: positionInContainer(panel),
      origin: { x: event.clientX, y: event.clientY },
      size: { width: rect.width, height: rect.height },
      moved: false,
    };

    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;

    if (drag === null || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const delta = { x: event.clientX - drag.origin.x, y: event.clientY - drag.origin.y };

    if (!drag.moved && Math.hypot(delta.x, delta.y) < 3) return;
    drag.moved = true;

    setMoved(movedFloatingPosition(drag.start, delta, drag.size, bounds(), margin));
  }

  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;

    if (drag === null || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = null;
    setDragging(false);
  }

  function onDoubleClick(event: ReactMouseEvent<HTMLElement>) {
    if (isInteractiveHandleTarget(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = null;
    setDragging(false);
    setMoved(null);
  }

  const style: CSSProperties | undefined =
    moved === null
      ? undefined
      : { left: moved.left, top: moved.top, right: "auto", bottom: "auto", transform: "none" };

  return {
    style,
    dragging,
    handleProps: {
      onMouseDown: keepFocus,
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture: endDrag,
      onDoubleClick,
    },
  };
}
