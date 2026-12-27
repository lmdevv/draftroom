import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from "react";
import { GripVertical } from "lucide-react";
import { stopActivationKeys } from "./activation-keys.ts";
import { dragRatio, dropEdgeOf, dropIndex, type DropEdge } from "./drag-order.ts";
import "./reorder-list.css";

type DropTarget = { readonly index: number; readonly edge: DropEdge };

type ReorderRowProps = {
  readonly "data-dragging": "true" | undefined;
  readonly "data-drop-edge": DropEdge | undefined;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDragLeave: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
};

export type ReorderHandleProps = {
  readonly index: number;
  readonly label: string;
  readonly draggable: boolean;
  readonly disabled: boolean;
  readonly onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  readonly onDragEnd: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
};

export type ReorderDrag = {
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly dragging: number | null;
  readonly rowProps: (index: number) => ReorderRowProps;
  readonly handleProps: (index: number, label: string) => ReorderHandleProps;
};

/**
 * Shared drag-to-reorder and arrow-key reordering state for inspector stacks
 * (filters, fills, shadows). Shows a landing line only where a drop changes order,
 * cancels cleanly on Escape, and restores focus to the moved handle after keyboard moves.
 */
export function useReorderDrag(
  count: number,
  onMove: (from: number, to: number) => void,
  { disabled = false }: { readonly disabled?: boolean } = {},
): ReorderDrag {
  const [dragging, setDragging] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | undefined>(undefined);
  const listRef = useRef<HTMLDivElement>(null);
  const canceledRef = useRef(false);
  const pendingFocusRef = useRef<number | null>(null);

  function endDrag() {
    setDragging(null);
    setDropTarget(undefined);
  }

  const handleEscape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || dragging === null) return;
    event.preventDefault();
    event.stopPropagation();
    canceledRef.current = true;
    endDrag();
  });

  useEffect(() => {
    if (dragging === null) return undefined;
    const listener = (event: globalThis.KeyboardEvent) => handleEscape(event);
    window.addEventListener("keydown", listener, true);

    return () => window.removeEventListener("keydown", listener, true);
  }, [dragging]);

  useLayoutEffect(() => {
    const targetIndex = pendingFocusRef.current;

    if (targetIndex === null) return;
    pendingFocusRef.current = null;
    listRef.current
      ?.querySelector<HTMLButtonElement>('[data-reorder-handle="' + String(targetIndex) + '"]')
      ?.focus();
  });

  function move(from: number, to: number, focusMoved = false) {
    if (disabled || from === to || from < 0 || from >= count || to < 0 || to >= count) return;

    if (focusMoved) pendingFocusRef.current = to;
    onMove(from, to);
  }

  function rowProps(index: number): ReorderRowProps {
    const isDragging = dragging === index;
    const dropEdge = dropTarget?.index === index ? dropTarget.edge : undefined;

    return {
      "data-dragging": isDragging ? "true" : undefined,
      "data-drop-edge": dropEdge,
      onDragOver: (event) => {
        if (disabled || dragging === null || dragging === index) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const edge = dropEdgeOf(dragging, index, dragRatio(event));
        const target = dropIndex(dragging, index, edge);

        if (target === dragging) {
          setDropTarget((current) => (current === undefined ? current : undefined));

          return;
        }

        setDropTarget((current) =>
          current?.index === index && current.edge === edge ? current : { index, edge },
        );
      },
      onDragLeave: (event) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        setDropTarget((current) => (current?.index === index ? undefined : current));
      },
      onDrop: (event) => {
        event.preventDefault();

        if (disabled || canceledRef.current) {
          canceledRef.current = false;
          endDrag();

          return;
        }

        const fallback = Number.parseInt(event.dataTransfer.getData("text/plain"), 10);
        const from = dragging ?? (Number.isInteger(fallback) ? fallback : null);
        const ratio = dragRatio(event);
        endDrag();

        if (from === null || from === index) return;
        move(from, dropIndex(from, index, dropEdgeOf(from, index, ratio)));
      },
    };
  }

  function handleProps(index: number, label: string): ReorderHandleProps {
    const canDrag = !disabled && count > 1;

    return {
      index,
      label,
      draggable: canDrag,
      disabled: !canDrag,
      onDragStart: (event) => {
        if (!canDrag) {
          event.preventDefault();

          return;
        }

        canceledRef.current = false;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(index));
        setDragging(index);
      },
      onDragEnd: () => {
        canceledRef.current = false;
        endDrag();
      },
      onKeyDown: (event) => {
        stopActivationKeys(event);

        if (event.key === "Escape" && dragging !== null) {
          event.preventDefault();
          event.stopPropagation();
          canceledRef.current = true;
          endDrag();
        } else if (event.key === "ArrowUp" && index > 0) {
          event.preventDefault();
          event.stopPropagation();
          move(index, index - 1, true);
        } else if (event.key === "ArrowDown" && index < count - 1) {
          event.preventDefault();
          event.stopPropagation();
          move(index, index + 1, true);
        }
      },
    };
  }

  return { listRef, dragging, rowProps, handleProps };
}

/** Grip button that drags a row or moves it with Up/Down arrow keys. */
export function ReorderHandle({
  index,
  label,
  className,
  draggable,
  disabled,
  onDragStart,
  onDragEnd,
  onKeyDown,
}: ReorderHandleProps & { readonly className?: string }): ReactElement {
  return (
    <button
      type="button"
      className={className === undefined ? "reorder-handle" : "reorder-handle " + className}
      data-reorder-handle={index}
      draggable={draggable}
      disabled={disabled}
      aria-label={label}
      title="Drag or use arrow keys to reorder"
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onKeyDown={onKeyDown}
    >
      <GripVertical aria-hidden="true" />
    </button>
  );
}
