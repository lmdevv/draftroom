import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import { stepResizeValue } from "./panel-sizes.ts";

/** WAI-ARIA Window Splitter role for a focusable, keyboard-operable resize edge. */
const SEPARATOR_ROLE = "separator" as const;

type ResizeSeparatorProps = {
  readonly orientation: "vertical" | "horizontal";
  readonly label: string;
  readonly controls: string;
  readonly className: string;
  readonly title: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  /** Read the starting size in pixels when a drag begins (defaults to `value`). */
  readonly readStart?: () => number;
  readonly onPreview: (value: number | null) => void;
  readonly onCommit: (value: number) => void;
  readonly onReset: () => void;
};

/**
 * Focusable panel resize edge supporting pointer drag, double-click reset, and arrow/Home/End keys.
 */
export function ResizeSeparator({
  orientation,
  label,
  controls,
  className,
  title,
  value,
  min,
  max,
  readStart,
  onPreview,
  onCommit,
  onReset,
}: ResizeSeparatorProps): ReactElement {
  const [resizing, setResizing] = useState(false);

  const dragRef = useRef<{
    readonly pointerId: number;
    readonly startCoord: number;
    readonly startValue: number;
    moved: boolean;
    latest: number;
  } | null>(null);

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);

    const rawStart = readStart === undefined ? value : readStart();
    const startValue = Math.round(Math.max(min, Math.min(max, rawStart)));

    dragRef.current = {
      pointerId: event.pointerId,
      startCoord: orientation === "vertical" ? event.clientX : event.clientY,
      startValue,
      moved: false,
      latest: startValue,
    };
    setResizing(true);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const active = dragRef.current;

    if (active === null || active.pointerId !== event.pointerId) return;
    const coord = orientation === "vertical" ? event.clientX : event.clientY;
    const delta = coord - active.startCoord;

    if (!active.moved && Math.abs(delta) < 1) return;
    active.moved = true;
    const next = Math.round(Math.max(min, Math.min(max, active.startValue + delta)));
    active.latest = next;
    onPreview(next);
  }

  function finishDrag(event: ReactPointerEvent<HTMLButtonElement>, commit: boolean) {
    const active = dragRef.current;

    if (active === null || active.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setResizing(false);

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    onPreview(null);

    if (commit && active.moved) onCommit(active.latest);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === " " || event.key === "Enter") {
      event.stopPropagation();

      return;
    }

    if (event.altKey || event.ctrlKey || event.metaKey) return;

    const next = stepResizeValue({
      current: value,
      min,
      max,
      key: event.key,
      shiftKey: event.shiftKey,
      orientation,
    });

    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();

    if (next !== value) onCommit(next);
  }

  return (
    <button
      type="button"
      role={SEPARATOR_ROLE}
      aria-orientation={orientation}
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      className={className}
      data-resizing={resizing ? "true" : undefined}
      title={title}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishDrag(event, true)}
      onPointerCancel={(event) => finishDrag(event, false)}
      onDoubleClick={() => {
        dragRef.current = null;
        setResizing(false);
        onPreview(null);
        onReset();
      }}
      onKeyDown={handleKeyDown}
    />
  );
}
