import { stopActivationKeys } from "./activation-keys.ts";
import { FrameSizeMenu } from "./frame-size.tsx";
import { AlignmentGrid } from "./alignment-grid.tsx";
import { Schema, Struct } from "effect";
import { GridControls, GridCellControls } from "./grid-controls.tsx";
import "./frame-controls.css";
import "./layer-tree.css";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import {
  ChevronDown,
  ChevronRight,
  Circle,
  Component,
  Hexagon,
  CodeXml,
  Columns2,
  Copy,
  Eye,
  EyeOff,
  Frame,
  Grid2x2,
  Group,
  Hand,
  Image as ImageIcon,
  Lock,
  LockOpen,
  MessageCircle,
  MousePointer2,
  PenTool,
  Rows2,
  Sparkles,
  Square,
  SquareDashed,
  Trash2,
  Type,
  Ungroup,
} from "lucide-react";
import {
  activePage,
  editableRoots,
  effectiveStackGap,
  enclosingInstanceOf,
  formatFilterCss,
  isBaselineAlign,
  isBreakpointArtboard,
  negativeGapProperty,
  omitOtherStyles,
  OtherStyles,
  setLayoutAlign,
  setLayoutDirection,
  sizingLimits,
  stackGapEdits,
  typographyOf,
  type BasicAlign,
  type DesignFile,
  type FrameLayout,
  type LayoutDirection,
  type Layer,
  type LayerId,
  type LayerOrder,
  type LayerSizing,
  type Patch,
  type RowAlign,
  type SizingMode,
} from "@draftroom/core";
import { BreakpointControls } from "./breakpoint-controls.tsx";
import { NumberInput } from "./number-input.tsx";
import { LayerVisibility } from "./layer-visibility.tsx";
import { dispatchEdits, editLayers, shared } from "./inspector-selection.ts";
import { CornerControls } from "./corner-controls.tsx";
import { InstanceInspectorHeader } from "./component-controls.tsx";
import { axis, flowAxis, type Scene } from "./geometry.ts";
import { ResizeControls, RenderedSize, useRenderedLayers } from "./resize-controls.tsx";
import { shownSizing, type ShownSizing } from "./sizing.ts";
import type { ResizeAction } from "./resize-selection.ts";
import { foldedSelection } from "./layer-folds.ts";
import type { SampleTarget } from "./eyedropper.tsx";
import type { DeepSelection, GoogleFontsPreference, WheelSettings } from "./preferences.ts";
import { GuideControls, type GuideVisibility } from "./guide-controls.tsx";
import { LayerName } from "./layer-name.tsx";
import type { StyleAction } from "./layer-transfer.ts";
import type { RowClick } from "./selection.ts";
import { hasImage, hasShader } from "./fill-stack.ts";
import { PaintControls, SampleButton, type PaintMode } from "./paint-controls.tsx";
import { PageFillControls } from "./page-fill-controls.tsx";
import { SelectionColorsControls } from "./selection-colors.tsx";
import { StackControls } from "./stack-controls.tsx";
import { ActiveMode } from "./token-controls.tsx";
import { currentMode } from "./theme-controls.tsx";
import { NumberVariables } from "./number-variables.tsx";
import { TokenBindingSelect } from "./token-binding-select.tsx";
import { OtherStylesControls } from "./other-styles-controls.tsx";
import { ArrangeControls, type ArrangeControlsProps } from "./arrange-controls.tsx";
import { ExportControls, type ExportControlsProps } from "./export-controls.tsx";
import { TransformControls } from "./transform-controls.tsx";
import { TypographyControls } from "./typography-controls.tsx";
import {
  MetricInput,
  NumberField,
  SelectField,
  SizeInput,
  update,
  type Choice,
} from "./inspector-fields.tsx";
import type { SizeFieldValue } from "./number-entry.ts";
import {
  canDropIntoContentSlot,
  canMoveToCanvas,
  LAYER_INDENT,
  resolveRowDrop,
  type RowDrop,
} from "./row-drop.ts";
import { nextRenameTarget, RowName } from "./row-name.tsx";
import { isNudgeDistance, type NudgeSettings } from "./nudge.ts";
import {
  firstVisibleSelectedRow,
  flattenLayerTree,
  horizontalRevealScrollLeft,
  LAYER_ROW_HEIGHT,
  LAYER_VIRTUAL_THRESHOLD,
  layerListWidth,
  mountedRows,
  rowShift,
  verticalRevealScrollTop,
  visibleLayerWindow,
  type EmptySlotRow,
  type LayerListRow,
  type LayerRow,
  type LayerRowWindow,
  type MountedRow,
} from "./layer-list.ts";
import { useRowTextMeasure } from "./row-text.ts";

const icons = {
  Frame,
  Rectangle: Square,
  Ellipse: Circle,
  Path: PenTool,
  Text: Type,
  Select: MousePointer2,
  Hand,
  Comment: MessageCircle,
};

export type Tool = keyof typeof icons;

const keys = new Map<string, Tool>([
  ["v", "Select"],
  ["h", "Hand"],
  ["f", "Frame"],
  ["r", "Rectangle"],
  ["o", "Ellipse"],
  ["p", "Path"],
  ["t", "Text"],
  ["c", "Comment"],
]);

export function Toolbar({
  tool,
  choose,
  shadersOpen = false,
  onToggleShaders,
}: {
  tool: Tool;
  choose: (tool: Tool) => void;
  shadersOpen?: boolean;
  onToggleShaders?: () => void;
}) {
  return (
    <div className="toolbar">
      {Array.from(keys, ([key, name]) => {
        const Icon = icons[name];
        const label = name === "Path" ? "Pen" : name;

        return (
          <button
            key={name}
            aria-label={label}
            aria-pressed={name === tool && !shadersOpen}
            title={label + " (" + key.toUpperCase() + ")"}
            onClick={() => choose(name)}
          >
            <Icon size={19} />
          </button>
        );
      })}
      {onToggleShaders !== undefined ? (
        <button
          type="button"
          data-shader-trigger="true"
          aria-label="Shaders"
          aria-keyshortcuts="S"
          aria-pressed={shadersOpen}
          aria-expanded={shadersOpen}
          title="Shaders (S)"
          onKeyDown={stopActivationKeys}
          onClick={onToggleShaders}
        >
          <Sparkles size={19} />
        </button>
      ) : null}
    </div>
  );
}

type LayerProps = {
  readOnly?: boolean;
  design?: DesignFile;
  folded: ReadonlySet<LayerId>;
  toggleFold: (id: LayerId) => void;
  openFolds: (ids: readonly LayerId[]) => void;
  scene: Scene;
  selected: ReadonlySet<LayerId>;
  marqueeActive?: boolean;
  select: (layer: Layer, click: RowClick) => void;
  reparent: (ids: ReadonlySet<LayerId>, parent: LayerId | null, before?: LayerId | null) => void;
  renamingId: LayerId | null;
  startRename: (id: LayerId) => void;
  typeName: (id: LayerId, opened: string, typed: string) => void;
  stopRename: () => void;
  /** Open the layer menu at a point after making the row part of the selection. */
  openMenu: (at: { readonly x: number; readonly y: number }) => void;
};

type ActiveDrop =
  | { readonly kind: "row"; readonly row: LayerId; readonly drop: RowDrop }
  | { readonly kind: "slot"; readonly slotId: LayerId }
  | { readonly kind: "root" };

const stackIcons = new Map<string | undefined, typeof Rows2>([
  ["row", Columns2],
  ["column", Rows2],
  ["grid", Grid2x2],
]);

function rowIcon(layer: Layer) {
  if (layer.contentSlot !== undefined) return SquareDashed;

  if (layer.componentId || layer.variantOf) return Component;

  if (layer.instanceOf) return Hexagon;

  if (layer.group === true) return Group;

  if (hasShader(layer)) return Sparkles;

  if (hasImage(layer)) return ImageIcon;

  return stackIcons.get(layer.layout?.direction) ?? icons[layer.kind];
}

/** What the row shows beside its name. The name alone is what people and tools call the button. */
function rowDescription({ absolute, layer }: LayerRow, containsSelection: boolean) {
  const parts = [
    ...(absolute ? ["Absolute position"] : []),
    ...(layer.contentSlot !== undefined ? ["Slot: " + layer.contentSlot] : []),
    ...(containsSelection ? ["Contains selection"] : []),
  ];

  return parts.length === 0 ? undefined : parts.join(", ");
}

function LayerIcon({
  icon: Icon,
  className,
  absolute,
  shader,
}: {
  readonly icon: typeof Frame;
  readonly className: string | undefined;
  readonly absolute: boolean;
  readonly shader: boolean;
}) {
  const icon = (
    <Icon
      className={className}
      data-layer-icon={shader ? "shader" : undefined}
      aria-hidden="true"
    />
  );

  if (!absolute) return icon;

  return (
    <span
      className={"layer-icon-absolute" + (className !== undefined ? " " + className : "")}
      title="Absolute position"
    >
      {icon}
      <svg
        className="absolute-brackets"
        viewBox="0 0 20 20"
        fill="none"
        role="img"
        aria-label="Absolute position"
      >
        <path d="M1.25 5.25V1.25h4M14.75 1.25h4v4M18.75 14.75v4h-4M5.25 18.75h-4v-4" />
      </svg>
    </span>
  );
}

function sameSelectionIds(a: ReadonlySet<LayerId>, b: ReadonlySet<LayerId>): boolean {
  if (a.size !== b.size) return false;

  for (const id of a) {
    if (!b.has(id)) return false;
  }

  return true;
}

/** The rows that a drag moves, and the row under the pointer when it began. */
type RowDrag = { readonly source: LayerId; readonly ids: ReadonlySet<LayerId> };

/** A scroll position, and the rows that were visible there. */
type ListPlace = {
  readonly rows: readonly LayerListRow[];
  readonly scrollTop: number;
  readonly view: LayerRowWindow;
};

const layerScroller = (tree: HTMLElement | null) =>
  tree?.closest<HTMLElement>(".left-panel") ?? null;

const rowKeyOf = (target: EventTarget | null) =>
  target instanceof Element
    ? target.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey
    : undefined;

/** The row that has the focus. It stays the focused row while another window is in front. */
function useFocusedRow(treeRef: RefObject<HTMLElement | null>): string | null {
  const [focused, setFocused] = useState<string | null>(null);

  useEffect(() => {
    const tree = treeRef.current;

    if (tree === null) return undefined;

    function onFocusIn(event: FocusEvent) {
      setFocused(rowKeyOf(event.target) ?? null);
    }

    function onFocusOut(event: FocusEvent) {
      if (document.activeElement === event.target) return;
      const next = event.relatedTarget;

      if (!(next instanceof Node) || tree?.contains(next) !== true) setFocused(null);
    }

    tree.addEventListener("focusin", onFocusIn);
    tree.addEventListener("focusout", onFocusOut);

    return () => {
      tree.removeEventListener("focusin", onFocusIn);
      tree.removeEventListener("focusout", onFocusOut);
    };
  }, [treeRef]);

  return focused;
}

/** Drag state is local to the tree. External transfers cannot move document layers. */
export const Layers = memo(function Layers({
  readOnly = false,
  design,
  scene,
  selected,
  marqueeActive = false,
  select,
  reparent,
  folded,
  toggleFold,
  openFolds,
  renamingId,
  startRename,
  typeName,
  stopRename,
  openMenu,
}: LayerProps) {
  const containsSelection = useMemo(
    () => foldedSelection(scene, selected, folded),
    [scene, selected, folded],
  );

  const { rows, indexByKey } = useMemo(() => flattenLayerTree(scene, folded), [scene, folded]);
  const treeRef = useRef<HTMLUListElement>(null);
  const pointerInteractingRef = useRef(false);
  const prevSelectionRef = useRef<ReadonlySet<LayerId>>(selected);
  const pendingRevealRef = useRef<LayerId | null>(null);
  const listId = useId();
  const focusedRow = useFocusedRow(treeRef);
  const [drag, setDrag] = useState<RowDrag | null>(null);
  const [target, setTarget] = useState<ActiveDrop | undefined>(undefined);

  // Someone else can delete the dragged layer or move it into a closed frame. No `dragend` comes
  // from a row that is gone, and the drag must not go on when the row returns.
  if (drag !== null && !indexByKey.has(drag.source)) endDrag();

  const dragging = drag?.ids ?? null;

  const [visible, setVisible] = useState<LayerRowWindow>({
    start: 0,
    end: LAYER_VIRTUAL_THRESHOLD,
  });

  const virtualized = rows.length >= LAYER_VIRTUAL_THRESHOLD;
  const measureText = useRowTextMeasure();

  const listWidth = useMemo(
    () =>
      virtualized
        ? layerListWidth(rows, measureText, { actions: !readOnly, selectionDot: false })
        : 0,
    [virtualized, rows, measureText, readOnly],
  );

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      pointerInteractingRef.current =
        event.target instanceof Node && treeRef.current?.contains(event.target) === true;
    }

    function onKeyDown() {
      pointerInteractingRef.current = false;
    }

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  function endDrag() {
    setDrag(null);
    setTarget(undefined);
  }

  /** The rows in the panel now, and where they were when they last came to rest. */
  const shownRows = useRef(rows);
  const lastPlace = useRef<ListPlace | null>(null);
  const toggledRow = useRef<LayerId | null>(null);

  const syncWindow = useCallback(() => {
    const tree = treeRef.current;
    const scroller = layerScroller(tree);

    if (tree === null || scroller === null) return;
    const { scrollTop, clientHeight } = scroller;
    const { offsetTop } = tree;
    const count = shownRows.current.length;

    lastPlace.current = {
      rows: shownRows.current,
      scrollTop,
      view: {
        start: Math.max(0, Math.floor((scrollTop - offsetTop) / LAYER_ROW_HEIGHT)),
        end: Math.max(0, Math.ceil((scrollTop - offsetTop + clientHeight) / LAYER_ROW_HEIGHT)),
      },
    };

    const next = visibleLayerWindow(count, scrollTop, clientHeight, offsetTop);

    setVisible((current) =>
      next === null || (current.start === next.start && current.end === next.end) ? current : next,
    );
  }, []);

  const heldRow = renamingId ?? (target?.kind === "row" ? target.row : null);

  // Rows can come and go above the visible ones, by someone else or in a fold. The visible rows stay
  // where they are then. Browsers only do that for rows that are all mounted, and not in every one.
  useLayoutEffect(() => {
    const scroller = layerScroller(treeRef.current);
    const before = lastPlace.current;
    const toggled = toggledRow.current;
    shownRows.current = rows;
    toggledRow.current = null;

    if (scroller !== null && before !== null && before.rows !== rows && before.scrollTop > 0) {
      const shift = rowShift(before.rows, indexByKey, before.view, heldRow ?? toggled);
      const top = before.scrollTop + shift * LAYER_ROW_HEIGHT;

      if (scroller.scrollTop !== top) scroller.scrollTop = top;
    }

    syncWindow();
  }, [heldRow, indexByKey, rows, syncWindow]);

  useLayoutEffect(() => {
    const scroller = layerScroller(treeRef.current);

    if (scroller === null) return undefined;

    // Mount the rows before the browser paints the scrolled list, or a fast scroll shows gaps.
    const onScroll = () => flushSync(syncWindow);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(syncWindow);
    observer.observe(scroller);
    const pagesSection = scroller.querySelector(".pages-section");

    if (pagesSection !== null) observer.observe(pagesSection);

    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [syncWindow]);

  const mounted = mountedRows(rows.length, visible, [
    renamingId === null ? undefined : indexByKey.get(renamingId),
    dragging === null || drag === null ? undefined : indexByKey.get(drag.source),
    focusedRow === null ? undefined : indexByKey.get(focusedRow),
  ]);

  useLayoutEffect(() => {
    if (!marqueeActive) {
      const selectionChanged = !sameSelectionIds(prevSelectionRef.current, selected);

      if (selectionChanged) {
        prevSelectionRef.current = new Set(selected);

        if (dragging === null && !pointerInteractingRef.current) {
          pendingRevealRef.current =
            firstVisibleSelectedRow(rows, selected) ?? selected.values().next().value ?? null;
        } else {
          pendingRevealRef.current = null;
        }
      }
    }

    const treeEl = treeRef.current;
    const scroller = layerScroller(treeEl);

    if (
      treeEl === null ||
      scroller === null ||
      scroller.clientWidth <= 0 ||
      scroller.clientHeight <= 0
    )
      return;

    if (dragging !== null) return;

    const targetId = pendingRevealRef.current;

    if (targetId === null) return;

    if (!scene.byId.has(targetId)) {
      pendingRevealRef.current = null;

      return;
    }

    const rowIndex = indexByKey.get(targetId);

    // Wait for `fold({ kind: "reveal" })` to open any folded ancestor before scrolling.
    if (rowIndex === undefined) return;

    const nextTop = verticalRevealScrollTop({
      rowTop: treeEl.offsetTop + rowIndex * LAYER_ROW_HEIGHT,
      rowHeight: LAYER_ROW_HEIGHT,
      scrollTop: scroller.scrollTop,
      viewportHeight: scroller.clientHeight,
    });

    if (nextTop !== null) {
      scroller.scrollTop = nextTop;
      syncWindow();
    }

    const labelEl = treeEl.querySelector<HTMLElement>(
      '[data-row="' + CSS.escape(targetId) + '"] .layer-label',
    );

    // The row is not mounted yet. This runs again once the window has it.
    if (labelEl === null) return;

    const scrollerRect = scroller.getBoundingClientRect();
    const labelRect = labelEl.getBoundingClientRect();

    const nextLeft = horizontalRevealScrollLeft({
      nameLeft: labelRect.left - scrollerRect.left + scroller.scrollLeft,
      nameRight: labelRect.right - scrollerRect.left + scroller.scrollLeft,
      scrollLeft: scroller.scrollLeft,
      viewportWidth: scroller.clientWidth,
      maxScrollLeft: Math.max(0, scroller.scrollWidth - scroller.clientWidth),
    });

    if (nextLeft !== null) scroller.scrollLeft = nextLeft;
    pendingRevealRef.current = null;
  }, [dragging, indexByKey, marqueeActive, rows, scene, selected, syncWindow, visible]);

  function resolveAt(
    event: DragEvent<HTMLElement>,
    id: LayerId,
    depth: number,
  ): RowDrop | undefined {
    if (dragging === null) return undefined;
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
    const item = event.currentTarget.querySelector<HTMLElement>(".item");
    const iconLeft = item?.getBoundingClientRect().left ?? rect.left + depth * LAYER_INDENT + 27;

    return resolveRowDrop({
      scene,
      ...(design !== undefined && { design }),
      folded,
      dragged: dragging,
      target: id,
      fraction,
      x: event.clientX - iconLeft,
    });
  }

  function placeholderDropEvents(slotId: LayerId) {
    if (dragging === null || !canDropIntoContentSlot(scene, dragging, slotId, design)) return {};

    function over(event: DragEvent<HTMLElement>) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setTarget((current) =>
        current?.kind === "slot" && current.slotId === slotId ? current : { kind: "slot", slotId },
      );
    }

    return {
      onDragEnter: over,
      onDragOver: over,
      onDragLeave(event: DragEvent<HTMLElement>) {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        setTarget((current) =>
          current?.kind === "slot" && current.slotId === slotId ? undefined : current,
        );
      },
      onDrop(event: DragEvent<HTMLElement>) {
        event.preventDefault();
        const dragged = dragging;
        endDrag();

        if (!canDropIntoContentSlot(scene, dragged, slotId, design)) return;

        if (folded.has(slotId)) openFolds([slotId]);
        reparent(dragged, slotId, null);
      },
    };
  }

  function rowDropEvents(id: LayerId, depth: number) {
    if (dragging === null) return {};

    function over(event: DragEvent<HTMLElement>) {
      const drop = resolveAt(event, id, depth);

      if (drop === undefined) {
        setTarget((current) =>
          current?.kind === "row" && current.row === id ? undefined : current,
        );

        return;
      }

      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setTarget((current) =>
        current?.kind === "row" &&
        current.row === id &&
        current.drop.parent === drop.parent &&
        current.drop.before === drop.before &&
        current.drop.depth === drop.depth &&
        current.drop.indicator === drop.indicator
          ? current
          : { kind: "row", row: id, drop },
      );
    }

    return {
      onDragEnter: over,
      onDragOver: over,
      onDragLeave(event: DragEvent<HTMLElement>) {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        setTarget((current) =>
          current?.kind === "row" && current.row === id ? undefined : current,
        );
      },
      onDrop(event: DragEvent<HTMLElement>) {
        event.preventDefault();
        const dragged = dragging;
        const drop = resolveAt(event, id, depth);
        endDrag();

        if (drop === undefined) return;

        if (drop.parent !== null && folded.has(drop.parent)) openFolds([drop.parent]);
        reparent(dragged, drop.parent, drop.before);
      },
    };
  }

  function overRoot(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setTarget((current) => (current?.kind === "root" ? current : { kind: "root" }));
  }

  function rootDropEvents() {
    if (dragging === null || !canMoveToCanvas(scene, dragging)) return {};

    return {
      onDragEnter: overRoot,
      onDragOver: overRoot,
      onDragLeave(event: DragEvent<HTMLElement>) {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        setTarget((current) => (current?.kind === "root" ? undefined : current));
      },
      onDrop(event: DragEvent<HTMLElement>) {
        event.preventDefault();
        const dragged = dragging;
        endDrag();
        reparent(dragged, null);
      },
    };
  }

  /** What a screen reader needs to know about the place of a row, since not every row is mounted. */
  function rowPlace({ key, depth }: LayerListRow, { index, gapAbove }: MountedRow, indent: number) {
    return {
      "aria-level": depth + 1,
      "aria-posinset": index + 1,
      "aria-setsize": rows.length,
      "data-row-key": key,
      style: {
        paddingLeft: depth * LAYER_INDENT + indent,
        ...(gapAbove > 0 && { marginTop: gapAbove }),
      },
    };
  }

  function renderSlotRow(row: EmptySlotRow, place: MountedRow) {
    const { key, slot } = row;
    const isTarget = target?.kind === "slot" && target.slotId === slot.id;

    return (
      <li
        key={key}
        className="row slot-placeholder-row"
        {...rowPlace(row, place, 21)}
        {...(readOnly || renamingId !== null ? {} : placeholderDropEvents(slot.id))}
      >
        <button
          type="button"
          className={"slot-placeholder" + (isTarget ? " drop-target" : "")}
          data-slot-placeholder={slot.id}
          data-content-slot={slot.contentSlot}
          data-drop-target={isTarget ? "true" : undefined}
          onClick={(e) =>
            select(slot, e.shiftKey ? "range" : e.metaKey || e.ctrlKey ? "toggle" : "only")
          }
          onContextMenu={(event) => {
            event.preventDefault();

            if (!selected.has(slot.id)) select(slot, "only");
            openMenu({ x: event.clientX, y: event.clientY });
          }}
        >
          <SquareDashed size={13} aria-hidden="true" />
          <span>Empty slot</span>
        </button>
      </li>
    );
  }

  function renderRow(place: MountedRow) {
    const row = rows[place.index];

    if (row === undefined) return null;

    if (row.kind === "empty-slot") return renderSlotRow(row, place);
    const { layer, depth, blockedBranch, expandable, closed, absolute } = row;
    const { id, hidden, locked } = layer;
    const Icon = rowIcon(layer);
    const description = rowDescription(row, containsSelection.has(id));
    const descriptionId = listId + "-" + id;
    const isRenaming = !readOnly && !blockedBranch && renamingId === id;
    const isDragging = dragging?.has(id) === true;
    const activeDrop = target?.kind === "row" && target.row === id ? target.drop : undefined;
    const edge = activeDrop?.indicator;
    const isDropTarget = edge === "inside";
    const isDimmed = layer.sourceNodeId !== undefined && layer.contentSlot === undefined;
    const isMovable = !readOnly && !blockedBranch && layer.sourceNodeId === undefined;

    const iconClass =
      layer.contentSlot !== undefined
        ? "slot-icon"
        : layer.instanceOf
          ? "instance-icon"
          : layer.componentId || layer.variantOf
            ? "component-icon"
            : undefined;

    const layerIcon = (
      <LayerIcon icon={Icon} className={iconClass} absolute={absolute} shader={hasShader(layer)} />
    );

    return (
      <li
        key={id}
        className={"row" + (selected.has(id) ? " chosen" : "")}
        {...rowPlace(row, place, 5)}
        {...(readOnly || renamingId !== null ? {} : rowDropEvents(id, depth))}
      >
        {activeDrop !== undefined && activeDrop.indicator !== "inside" ? (
          <div
            className="drop-line"
            aria-hidden="true"
            data-edge={activeDrop.indicator}
            data-depth={activeDrop.depth}
            style={{ left: activeDrop.depth * LAYER_INDENT + 27 }}
          />
        ) : null}
        {expandable ? (
          <button
            aria-expanded={!closed}
            aria-label={closed ? "Expand" : "Collapse"}
            onClick={() => {
              toggledRow.current = id;
              toggleFold(id);
            }}
          >
            {closed ? <ChevronRight /> : <ChevronDown />}
          </button>
        ) : (
          <span className="spacer" />
        )}
        {isRenaming ? (
          <div className="item renaming" data-row={id}>
            {layerIcon}
            <RowName
              key={id}
              layer={layer}
              onType={typeName}
              onFinish={stopRename}
              onStep={(step) => {
                const next = nextRenameTarget(scene, folded, id, step);

                if (next === null) stopRename();
                else startRename(next);
              }}
            />
          </div>
        ) : (
          <button
            className={
              "item" +
              (isDimmed ? " dimmed" : "") +
              (isDragging ? " dragging" : "") +
              (isDropTarget ? " drop-target" : "")
            }
            aria-label={layer.name}
            aria-describedby={description === undefined ? undefined : descriptionId}
            aria-pressed={selected.has(id)}
            data-row={id}
            data-dimmed={isDimmed ? "true" : undefined}
            data-content-slot={layer.contentSlot}
            title={containsSelection.has(id) ? "Contains selection" : undefined}
            draggable={isMovable && renamingId === null}
            data-edge={edge}
            data-dragging={isDragging ? "true" : undefined}
            data-drop-target={isDropTarget ? "true" : undefined}
            onClick={(e) =>
              select(layer, e.shiftKey ? "range" : e.metaKey || e.ctrlKey ? "toggle" : "only")
            }
            onDoubleClick={(e) => {
              if (isMovable && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey)
                startRename(id);
            }}
            onContextMenu={(event) => {
              event.preventDefault();

              if (!selected.has(id)) select(layer, "only");
              openMenu({ x: event.clientX, y: event.clientY });
            }}
            onDragStart={(e) => {
              if (!isMovable || renamingId !== null) {
                e.preventDefault();

                return;
              }

              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", id);

              if (selected.has(id)) {
                // A row inside another selected layer moves with that layer, as on the canvas.
                setDrag({
                  source: id,
                  ids: new Set(
                    editableRoots([...scene.byId.values()], selected).map((item) => item.id),
                  ),
                });
              } else {
                select(layer, "only");
                setDrag({ source: id, ids: new Set([id]) });
              }
            }}
            onDragEnd={endDrag}
            style={{ opacity: hidden || isDragging ? 0.45 : isDimmed ? 0.58 : 1 }}
          >
            {layerIcon}
            <span className="layer-label">{layer.name}</span>
            {layer.contentSlot !== undefined ? (
              <span className="slot-badge" title={"Slot: " + layer.contentSlot}>
                {layer.contentSlot}
              </span>
            ) : null}
            {containsSelection.has(id) ? (
              <span className="selection-dot" aria-hidden="true" />
            ) : null}
          </button>
        )}
        {readOnly ? null : (
          <span className="row-actions" data-visible={locked || hidden ? "true" : undefined}>
            <button
              className={locked ? "" : "hover"}
              aria-label={locked ? "Unlock" : "Lock"}
              onClick={() => update(id, { locked: !locked })}
            >
              {locked ? <Lock /> : <LockOpen />}
            </button>
            <button
              className={hidden ? "" : "hover"}
              aria-label={hidden ? "Show" : "Hide"}
              onClick={() => update(id, { hidden: !hidden })}
            >
              {hidden ? <EyeOff /> : <Eye />}
            </button>
          </span>
        )}
        {description === undefined ? null : (
          <span id={descriptionId} hidden>
            {description}
          </span>
        )}
      </li>
    );
  }

  // A closed row with selected layers inside is a little wider, because it shows a dot.
  const dottedWidth = virtualized
    ? layerListWidth(
        [...containsSelection].flatMap((id) => rows[indexByKey.get(id) ?? -1] ?? []),
        measureText,
        { actions: !readOnly, selectionDot: true },
      )
    : 0;

  return (
    <>
      <ul
        ref={treeRef}
        className="layer-tree"
        // Safari takes a list without markers for no list.

        aria-label="Layers"
        data-virtualized={virtualized ? "true" : undefined}
        data-row-drag={dragging === null ? undefined : "true"}
        style={{
          paddingBottom: mounted.gapBelow,
          ...(virtualized && {
            minWidth: "max(100%, " + String(Math.max(listWidth, dottedWidth)) + "px)",
          }),
        }}
      >
        {mounted.rows.map(renderRow)}
      </ul>
      {dragging !== null && canMoveToCanvas(scene, dragging) ? (
        <div
          className={"drop-root" + (target?.kind === "root" ? " drop-target" : "")}
          data-testid="drop-root"
          data-drop-target={target?.kind === "root" ? "true" : undefined}
          {...rootDropEvents()}
        >
          Move to canvas
        </div>
      ) : null}
    </>
  );
});

type StackLayout = Extract<FrameLayout, { readonly direction: "row" | "column" }>;

type LayoutJustify = FrameLayout["justify"];

type FrameOverflow = NonNullable<Layer["overflow"]>;

type LayerPins = NonNullable<Layer["pins"]>;

type Pin = LayerPins["horizontal"];

export type { SizingMode };

type PositionMode = "flow" | "absolute";

const defaultPins: LayerPins = { horizontal: "start", vertical: "start" };

const allSizingOptions: readonly Choice<SizingMode>[] = [
  { value: "fixed", label: "Fixed" },
  { value: "fill", label: "Fill" },
  { value: "relative", label: "Relative" },
  { value: "hug", label: "Fit" },
];

function sizingOptions(canHug: boolean, canFill: boolean): readonly Choice<SizingMode>[] {
  return allSizingOptions.filter(
    (option) =>
      option.value === "fixed" ||
      (option.value === "hug" && canHug) ||
      ((option.value === "fill" || option.value === "relative") && canFill),
  );
}

/** The menu names flex sizing while a layer has it, but nobody can choose it there. */
function withFlex(
  options: readonly Choice<SizingMode>[],
  shown: ShownSizing | undefined,
): readonly Choice<ShownSizing>[] {
  return shown === "flex" ? [...options, { value: "flex", label: "Flex" }] : options;
}

/** Stored hug/fill/relative modes fall back to fixed whenever the layer cannot use them. */
function effectiveSizingMode(
  sizing: LayerSizing | undefined,
  canHug: boolean,
  canFill: boolean,
): SizingMode {
  const mode = sizing?.mode ?? "fixed";

  if ((mode === "hug" && !canHug) || ((mode === "fill" || mode === "relative") && !canFill))
    return "fixed";

  return mode;
}

const canHug = (layer: Layer) => layer.kind === "Text" || axis(layer) !== undefined;

const canFill = (layer: Layer) => layer.parent !== null;

const modeFor = (layer: Layer, field: "widthSizing" | "heightSizing") =>
  effectiveSizingMode(layer[field], canHug(layer), canFill(layer));

const sizeEditable = (layer: Layer, field: "widthSizing" | "heightSizing") => {
  const mode = modeFor(layer, field);

  return mode === "fixed" || mode === "relative";
};

const positionOptions: readonly Choice<PositionMode>[] = [
  { value: "flow", label: "Flow" },
  { value: "absolute", label: "Absolute" },
];

const horizontalPinOptions: readonly Choice<Pin>[] = [
  { value: "start", label: "Left" },
  { value: "end", label: "Right" },
  { value: "stretch", label: "Left + Right" },
  { value: "center", label: "Center" },
  { value: "scale", label: "Stretch" },
];

const verticalPinOptions: readonly Choice<Pin>[] = [
  { value: "start", label: "Top" },
  { value: "end", label: "Bottom" },
  { value: "stretch", label: "Top + Bottom" },
  { value: "center", label: "Center" },
  { value: "scale", label: "Stretch" },
];

const starterLayout: FrameLayout = {
  direction: "free",
  gap: 12,
  padding: 16,
  align: "start",
  justify: "start",
};

const directionOptions: readonly Choice<LayoutDirection>[] = [
  { value: "free", label: "Free" },
  { value: "row", label: "Row" },
  { value: "column", label: "Column" },
  { value: "grid", label: "Grid" },
];

const alignOptions: readonly Choice<BasicAlign>[] = [
  { value: "start", label: "Start" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
];

const rowAlignOptions: readonly Choice<RowAlign>[] = [
  ...alignOptions,
  { value: "baseline", label: "First baseline" },
  { value: "last baseline", label: "Last baseline" },
];

/** A column or free frame shows Start while it keeps the baseline setting of the row it was. */
const keptBaseline = "kept-baseline";

const keptBaselineOption = { value: keptBaseline, label: "Start (baseline in rows)" } as const;

function shownAlign(layer: Layer) {
  const layout = layer.layout;

  return layout?.direction === "column" && layout.baseline !== undefined
    ? keptBaseline
    : layout?.align;
}

const justifyOptions: readonly Choice<LayoutJustify>[] = [
  { value: "start", label: "Start" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
  { value: "space-between", label: "Space between" },
];

const lineOptions: readonly Choice<NonNullable<FrameLayout["wrap"]>["align"]>[] = [
  ...justifyOptions,
  { value: "space-around", label: "Space around" },
  { value: "space-evenly", label: "Space evenly" },
  { value: "stretch", label: "Stretch" },
];

const overflowOptions: readonly Choice<FrameOverflow>[] = [
  { value: "hidden", label: "Hidden" },
  { value: "visible", label: "Visible" },
  { value: "scroll", label: "Scroll" },
];

function stackOf(layer: Layer): StackLayout | undefined {
  const layout = layer.layout;

  return layout?.direction === "row" || layout?.direction === "column" ? layout : undefined;
}

function FrameControls({
  layers,
  scene,
  themeTokens,
}: {
  layers: readonly Layer[];
  scene: Scene;
  themeTokens?: DesignFile["themeTokens"];
}) {
  const first = layers[0];

  if (first === undefined) return null;
  const direction = shared(layers, (layer) => layer.layout?.direction ?? "free");
  const overflow = shared(layers, (layer) => layer.overflow ?? "hidden");

  const singleGrid =
    layers.length === 1 && first.layout?.direction === "grid" ? first.layout : undefined;

  const stacks = layers.filter((layer) => stackOf(layer) !== undefined);
  const flows = layers.filter((layer) => (layer.layout?.direction ?? "free") !== "free");
  const baselineFlows = flows.filter((layer) => layer.layout?.direction !== "column");
  const wrappedStacks = stacks.filter((layer) => stackOf(layer)?.wrap?.enabled === true);
  const allWrapped = stacks.length > 0 && wrappedStacks.length === stacks.length;
  const anyWrapped = wrappedStacks.length > 0;
  const stackDirection = shared(stacks, (layer) => stackOf(layer)?.direction);
  const row = stackDirection === "row";

  function changeDirection(next: LayoutDirection) {
    const edits = new Map<LayerId, Patch>();

    for (const layer of layers) {
      const current = layer.layout;
      const nextLayout = setLayoutDirection(current ?? starterLayout, next);
      edits.set(layer.id, { layout: nextLayout });

      if (
        (current?.direction === "row" || current?.direction === "column") &&
        (next === "row" || next === "column") &&
        current.direction !== next
      ) {
        const children = scene.children.get(layer.id) ?? [];
        const gap = effectiveStackGap(layer, children);

        if (gap < 0) {
          const oldProp = negativeGapProperty(current.direction);
          const newProp = negativeGapProperty(next);

          for (const child of children) {
            if (child.hidden || child.pins != null) continue;

            const oldVal = child.otherStyles?.[oldProp];

            if (oldVal === undefined) continue;
            const stripped = omitOtherStyles(child, new Set([oldProp]));
            const nextOther = { ...stripped?.otherStyles, [newProp]: oldVal };

            if (Schema.is(OtherStyles)(nextOther)) {
              edits.set(child.id, {
                otherStyles: nextOther,
                ...(stripped?.otherStylesDisabled !== undefined && {
                  otherStylesDisabled: stripped.otherStylesDisabled,
                }),
              });
            }
          }
        }
      }
    }

    dispatchEdits(edits);
  }

  const align = shared(flows, shownAlign);

  function changeAlign(next: RowAlign | typeof keptBaseline) {
    if (next === keptBaseline) return;
    const targets = isBaselineAlign(next) ? baselineFlows : flows;

    editLayers(targets, (layer) => {
      const current = layer.layout;

      if (current === undefined) return {};
      const layout = setLayoutAlign(current, next);

      return layout === undefined ? {} : { layout };
    });
  }

  return (
    <section>
      <h2>Frame layout</h2>
      <div className="fields">
        <SelectField
          label="Direction"
          value={direction}
          options={directionOptions}
          onChange={changeDirection}
        />
        {singleGrid !== undefined ? (
          <GridControls packing={lineOptions} key={first.id} layer={first} layout={singleGrid} />
        ) : null}
        {stacks.length > 0 ? (
          <>
            <AlignmentGrid layers={stacks} stackOf={stackOf} />
            <label className="canvas-option wrap-lines">
              <input
                type="checkbox"
                checked={allWrapped}
                ref={(input) => {
                  if (input !== null) input.indeterminate = anyWrapped && !allWrapped;
                }}
                onChange={(event) => {
                  const enabled = event.currentTarget.checked;

                  editLayers(stacks, (layer) => {
                    const stack = stackOf(layer);

                    if (stack === undefined) return {};
                    const wrap = stack.wrap;

                    return {
                      layout: {
                        ...stack,
                        wrap: {
                          enabled,
                          gap: wrap?.gap ?? stack.gap,
                          align: wrap?.align ?? "start",
                        },
                      },
                    };
                  });
                }}
              />
              Wrap lines
            </label>
            <NumberField
              label={
                anyWrapped
                  ? stackDirection === undefined
                    ? "Gap"
                    : row
                      ? "Column gap"
                      : "Row gap"
                  : "Gap"
              }
              min={anyWrapped ? 0 : -10000}
              value={shared(stacks, (layer) =>
                effectiveStackGap(layer, scene.children.get(layer.id) ?? []),
              )}
              onCommit={(gap) => {
                const edits = new Map<LayerId, Patch>();

                for (const layer of stacks) {
                  const batch = stackGapEdits(layer, scene.children.get(layer.id) ?? [], gap);

                  for (const [targetId, patch] of batch) edits.set(targetId, patch);
                }

                dispatchEdits(edits);
              }}
            />
            {anyWrapped ? (
              <NumberField
                label={stackDirection === undefined ? "Line gap" : row ? "Row gap" : "Column gap"}
                value={shared(wrappedStacks, (layer) => stackOf(layer)?.wrap?.gap)}
                onCommit={(gap) =>
                  editLayers(wrappedStacks, (layer) => {
                    const stack = stackOf(layer);

                    return stack?.wrap === undefined
                      ? {}
                      : { layout: { ...stack, wrap: { ...stack.wrap, gap } } };
                  })
                }
              />
            ) : null}
            <NumberField
              label="Padding"
              value={shared(stacks, (layer) => stackOf(layer)?.padding)}
              onCommit={(padding) =>
                editLayers(stacks, (layer) => {
                  const stack = stackOf(layer);

                  if (stack === undefined) return {};

                  return {
                    layout:
                      stack.direction === "row"
                        ? { ...Struct.omit(stack, ["paddingSides"]), padding }
                        : { ...Struct.omit(stack, ["paddingSides"]), padding },
                  };
                })
              }
            />
            {anyWrapped ? (
              <SelectField
                label="Pack lines"
                options={lineOptions}
                value={shared(wrappedStacks, (layer) => stackOf(layer)?.wrap?.align)}
                onChange={(lines) =>
                  editLayers(wrappedStacks, (layer) => {
                    const stack = stackOf(layer);

                    return stack?.wrap === undefined
                      ? {}
                      : { layout: { ...stack, wrap: { ...stack.wrap, align: lines } } };
                  })
                }
              />
            ) : null}
          </>
        ) : null}
        {flows.length > 0 ? (
          <SelectField
            label="Align"
            value={align}
            options={[
              ...(align === keptBaseline ? [keptBaselineOption] : []),
              ...(baselineFlows.length > 0 ? rowAlignOptions : alignOptions),
            ]}
            onChange={changeAlign}
          />
        ) : null}
        {stacks.length > 0 ? (
          <SelectField
            label="Justify"
            value={shared(stacks, (layer) => stackOf(layer)?.justify)}
            options={justifyOptions}
            onChange={(justify) =>
              editLayers(stacks, (layer) => {
                const stack = stackOf(layer);

                return stack === undefined ? {} : { layout: { ...stack, justify } };
              })
            }
          />
        ) : null}
        <SelectField
          label="Overflow"
          shortcut="Alt+C"
          value={overflow}
          options={overflowOptions}
          onChange={(next) => editLayers(layers, () => ({ overflow: next }))}
        />
      </div>
      {layers.length === 1 && first.layout !== undefined && first.layout.direction !== "free" ? (
        <>
          <TokenBindingSelect
            layerId={first.id}
            property="padding"
            label="Padding token"
            binding={first.tokenBindings?.padding}
            tokens={themeTokens}
          />
          <TokenBindingSelect
            layerId={first.id}
            property="gap"
            label="Gap token"
            binding={first.tokenBindings?.gap}
            tokens={themeTokens}
          />
          {first.layout.direction === "grid" || first.layout.wrap?.enabled === true ? (
            <TokenBindingSelect
              layerId={first.id}
              property="lineGap"
              label="Line gap token"
              binding={first.tokenBindings?.lineGap}
              tokens={themeTokens}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function LimitInput({
  label,
  ariaLabel,
  value,
  bound,
  other,
  onCommit,
}: {
  label: string;
  ariaLabel: string;
  value: number | null | undefined;
  bound: "min" | "max";
  other: number | null;
  onCommit: (next: number | null) => void;
}) {
  return (
    <label className="field limit-field">
      <span>{label}</span>
      <NumberInput
        label={ariaLabel}
        value={value}
        placeholder="—"
        unit="px"
        accepts={(next) =>
          next > 0 && (other === null || (bound === "min" ? next <= other : next >= other))
        }
        onClear={() => onCommit(null)}
        onCommit={onCommit}
      />
    </label>
  );
}

function SizeLimits({ layers }: { layers: readonly Layer[] }) {
  const hasLimits = layers.some((layer) =>
    [layer.widthSizing, layer.heightSizing].some(
      (sizing) => sizing?.min != null || sizing?.max != null,
    ),
  );

  const limit = (field: "widthSizing" | "heightSizing", bound: "min" | "max") => {
    const other = bound === "min" ? "max" : "min";
    const constraints = layers.flatMap((layer) => layer[field]?.[other] ?? []);

    const opposite =
      constraints.length === 0
        ? null
        : bound === "min"
          ? Math.min(...constraints)
          : Math.max(...constraints);

    return (
      <LimitInput
        label={(bound === "min" ? "Min " : "Max ") + (field === "widthSizing" ? "W" : "H")}
        ariaLabel={
          (bound === "min" ? "Min " : "Max ") + (field === "widthSizing" ? "width" : "height")
        }
        value={shared(layers, (layer) => layer[field]?.[bound] ?? null)}
        bound={bound}
        other={opposite}
        onCommit={(next) =>
          editLayers(layers, (layer) => ({
            [field]: sizingLimits(layer[field], { [bound]: next }),
          }))
        }
      />
    );
  };

  const [open, setOpen] = useState(hasLimits);
  const limitsId = useId();

  return (
    <div className="size-limits">
      <button
        type="button"
        className="size-limits-toggle"
        aria-expanded={open}
        aria-controls={open ? limitsId : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        <span>Size limits</span>
        {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </button>
      {open ? (
        <div className="fields" id={limitsId}>
          {limit("widthSizing", "min")}
          {limit("widthSizing", "max")}
          {limit("heightSizing", "min")}
          {limit("heightSizing", "max")}
        </div>
      ) : null}
    </div>
  );
}

function NudgeControls({ nudge }: { nudge: NudgeSettings }) {
  return (
    <section>
      <h2>Nudge settings</h2>
      <div className="nudge-fields">
        {(["small", "large"] as const).map((key) => {
          const value = nudge.steps[key];

          return (
            <label className="field limit-field" key={key}>
              <span>{key === "small" ? "Small · Arrows" : "Large · Shift + Arrows"}</span>
              <input
                type="number"
                step="any"
                aria-label={key === "small" ? "Small nudge" : "Large nudge"}
                key={value}
                defaultValue={value}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.currentTarget.value = String(value);
                    e.currentTarget.blur();
                  } else if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const next = e.currentTarget.valueAsNumber;

                  if (!isNudgeDistance(next) || next === value) {
                    e.currentTarget.value = String(value);

                    return;
                  }

                  nudge.update({ ...nudge.steps, [key]: next });
                }}
              />
              <span>px</span>
            </label>
          );
        })}
        {nudge.warning !== null ? <p role="alert">{nudge.warning}</p> : null}
      </div>
    </section>
  );
}

type Details = {
  readOnly?: boolean;
  focusLayer: (id: LayerId) => void;
  selectLayers: (ids: readonly LayerId[]) => void;
  design: DesignFile;
  cssHostRef: Ref<HTMLDivElement>;
  paintMode: PaintMode;
  guides: GuideVisibility;
  styles: (action: StyleAction) => void;
  stage: RefObject<HTMLElement | null>;
  resizeSelection: (action: ResizeAction) => void;
  sample: (channel: SampleTarget, layers?: readonly Layer[]) => void;
  swap: () => void;
  order: (direction: LayerOrder) => void;
  arrangement: ArrangeControlsProps | undefined;
  exportControls: ExportControlsProps;
  breakpointPreview: ReadonlySet<LayerId>;
  toggleBreakpointPreview: (id: LayerId) => void;
  scene: Scene;
  layers: readonly Layer[];
  selection: ReadonlySet<LayerId>;
  nudge: NudgeSettings;
  deepSelection: DeepSelection;
  wheel: WheelSettings;
  googleFonts: GoogleFontsPreference;
  duplicate: () => void;
  remove: () => void;
  setAbsolute: (layers: readonly Layer[], mode: PositionMode) => void;
  setSizing: (
    layers: readonly Layer[],
    field: "widthSizing" | "heightSizing",
    mode: SizingMode,
  ) => void;
  setSize: (layers: readonly Layer[], field: "width" | "height", next: SizeFieldValue) => void;
  previewSize: (
    layers: readonly Layer[],
    field: "width" | "height",
    next: SizeFieldValue | null,
  ) => void;
  group: (() => void) | undefined;
  ungroup: (() => void) | undefined;
  wrap: ((mode: "frame" | "flex") => void) | undefined;
  /** Flex applies to the selected frame itself, so nothing is wrapped. */
  addsFlex: boolean;
  removeLayout: (() => void) | undefined;
};

/** Right-side inspector showing actions and editable properties for the active selection. */
export function Inspector({
  readOnly = false,
  focusLayer,
  selectLayers,
  design,
  cssHostRef,
  paintMode,
  guides,
  styles,
  stage,
  resizeSelection,
  swap,
  sample,
  order,
  arrangement,
  exportControls,
  breakpointPreview,
  toggleBreakpointPreview,
  scene,
  layers,
  selection,
  nudge,
  deepSelection,
  wheel,
  googleFonts,
  duplicate,
  remove,
  setAbsolute,
  setSizing,
  setSize,
  previewSize,
  group,
  ungroup,
  wrap,
  addsFlex,
  removeLayout,
}: Details) {
  const { typographyTokens, numberVariables, themeTokens } = design;
  const first = layers[0];
  const [showCss, setShowCss] = useState(false);
  const rendered = useRenderedLayers(layers, stage);

  const [selectedId] = selection;
  const target = selection.size === 1 && selectedId ? scene.byId.get(selectedId) : undefined;

  const css =
    selection.size === 1 ? (
      <section className="css-inspector">
        <div className="css-actions">
          <button type="button" aria-expanded={showCss} onClick={() => setShowCss(!showCss)}>
            {showCss ? <ChevronDown /> : <ChevronRight />} Inspect CSS
          </button>
          <button
            type="button"
            aria-label="Copy CSS"
            title="Copy CSS"
            onClick={() =>
              void exportControls.onExport({ destination: "clipboard", format: "css" })
            }
          >
            <Copy />
            Copy
          </button>
        </div>
        {showCss ? <div ref={cssHostRef} /> : null}
      </section>
    ) : null;

  if (readOnly) {
    const inspected = target ?? first;
    const type = inspected?.kind === "Text" ? typographyOf(inspected) : undefined;

    const Icon =
      inspected === undefined
        ? undefined
        : inspected.instanceOf !== undefined
          ? Hexagon
          : inspected.group === true
            ? Group
            : icons[inspected.kind];

    return (
      <aside className="right" data-viewer-inspector="true">
        {selection.size === 0 ? (
          <>
            <section>
              <div className="fill-head">
                <h2>Viewer</h2>
                <SampleButton name="Sample and copy color" sample={() => sample("clipboard")} />
              </div>
              <p>Select a layer to inspect its layout, typography, and CSS.</p>
            </section>
            <section>
              <label className="canvas-option">
                <input
                  type="checkbox"
                  checked={deepSelection.enabled}
                  onChange={(event) => deepSelection.update(event.currentTarget.checked)}
                />
                Deep selection
              </label>
              <p>Select the innermost layer without holding Ctrl or Command.</p>
              {deepSelection.warning !== null ? <p role="alert">{deepSelection.warning}</p> : null}
            </section>
            <section>
              <label className="canvas-option">
                <input
                  type="checkbox"
                  checked={wheel.value.zoom}
                  onChange={(event) =>
                    wheel.update({ ...wheel.value, zoom: event.currentTarget.checked })
                  }
                />
                Scroll to zoom
              </label>
              <label className="canvas-option">
                <input
                  type="checkbox"
                  checked={wheel.value.invert}
                  disabled={!wheel.value.zoom}
                  onChange={(event) =>
                    wheel.update({ ...wheel.value, invert: event.currentTarget.checked })
                  }
                />
                Invert wheel zoom
              </label>
              <p>Hold Shift to pan horizontally.</p>
              {wheel.warning !== null ? <p role="alert">{wheel.warning}</p> : null}
            </section>
            <section>
              <label className="canvas-option">
                <input
                  type="checkbox"
                  checked={googleFonts.enabled}
                  onChange={(event) => googleFonts.update(event.currentTarget.checked)}
                />
                Allow Google Fonts
              </label>
              <p>Load Google Fonts on demand when a family is used or previewed.</p>
              {googleFonts.warning !== null ? <p role="alert">{googleFonts.warning}</p> : null}
            </section>
            <section>
              <h2>Shortcuts</h2>
              {[
                ["Pan", "Drag / Space"],
                ["Zoom in / out", "+ / - / Z"],
                ["Actual size", "0"],
                ["Zoom to fit", "Shift 1"],
                ["Zoom to selection", "Shift 2"],
                ["Collapse layers", "Alt / Option L"],
                ["Minimize interface", "Shift ."],
                ["Hide interface", "⌘ / Ctrl ."],
              ].map(([label, key]) => (
                <div className="shortcut" key={label}>
                  {label}
                  <kbd>{key}</kbd>
                </div>
              ))}
            </section>
          </>
        ) : (
          <>
            <section>
              <h2>
                {Icon !== undefined ? <Icon size={15} /> : null}
                {selection.size === 1 && inspected !== undefined
                  ? inspected.name
                  : String(selection.size) + " layers"}
              </h2>
              {selection.size === 1 && inspected !== undefined ? (
                <dl className="viewer-props">
                  <div>
                    <dt>Type</dt>
                    <dd>{inspected.group === true ? "Group" : inspected.kind}</dd>
                  </div>
                  <div>
                    <dt>Position</dt>
                    <dd>
                      {Math.round(inspected.x)}, {Math.round(inspected.y)}
                    </dd>
                  </div>
                  <div>
                    <dt>Size</dt>
                    <dd>
                      {inspected.widthSizing !== undefined ||
                      inspected.heightSizing !== undefined ? (
                        <RenderedSize key={inspected.id} layer={inspected} stage={stage} />
                      ) : (
                        <>
                          {Math.round(inspected.width)} × {Math.round(inspected.height)}
                        </>
                      )}
                    </dd>
                  </div>
                  {inspected.rotation !== 0 ? (
                    <div>
                      <dt>Rotation</dt>
                      <dd>{Number(inspected.rotation.toFixed(2))}°</dd>
                    </div>
                  ) : null}
                  {inspected.opacity < 1 ? (
                    <div>
                      <dt>Opacity</dt>
                      <dd>{Math.round(inspected.opacity * 100)}%</dd>
                    </div>
                  ) : null}
                  {inspected.kind === "Frame" ? (
                    <div>
                      <dt>Overflow</dt>
                      <dd>{inspected.overflow ?? "hidden"}</dd>
                    </div>
                  ) : null}
                  {formatFilterCss(inspected.filters, "backdrop") !== undefined ? (
                    <div>
                      <dt>Backdrop filter</dt>
                      <dd>{formatFilterCss(inspected.filters, "backdrop")}</dd>
                    </div>
                  ) : null}
                  {formatFilterCss(inspected.filters, "layer") !== undefined ? (
                    <div>
                      <dt>Filter</dt>
                      <dd>{formatFilterCss(inspected.filters, "layer")}</dd>
                    </div>
                  ) : null}
                  {type !== undefined ? (
                    <>
                      <div>
                        <dt>Font</dt>
                        <dd>{type.family}</dd>
                      </div>
                      <div>
                        <dt>Font size</dt>
                        <dd>{inspected.fontSize}px</dd>
                      </div>
                      <div>
                        <dt>Weight</dt>
                        <dd>{type.weight}</dd>
                      </div>
                    </>
                  ) : null}
                </dl>
              ) : (
                <p>Select a single layer to inspect its properties and CSS.</p>
              )}
            </section>
            {css}
            {(() => {
              const blocked = new Set<LayerId>();
              const visible: Layer[] = [];

              for (const item of activePage(design).layers) {
                if (item.hidden || (item.parent !== null && blocked.has(item.parent))) {
                  blocked.add(item.id);
                  continue;
                }

                if (selection.has(item.id)) {
                  blocked.add(item.id);
                  visible.push(item);
                }
              }

              const head = visible[0];

              return head !== undefined ? (
                <ExportControls
                  {...exportControls}
                  readOnly
                  stage={stage}
                  scene={scene}
                  layer={head}
                  layers={visible}
                />
              ) : null;
            })()}
          </>
        )}
      </aside>
    );
  }

  if (first === undefined) {
    // Someone else may have deleted what is still selected.
    const chosen = [...selection].some((id) => scene.byId.has(id));
    const concealed = [...selection].some((id) => scene.byId.get(id)?.hidden === true);

    return (
      <aside className="right">
        <section>
          <div className="fill-head">
            <h2>{chosen ? (concealed ? "Hidden layer" : "Protected layer") : "Canvas"}</h2>
            {!chosen ? (
              <SampleButton name="Sample and copy color" sample={() => sample("clipboard")} />
            ) : null}
          </div>
          <p>
            {chosen
              ? "Show or unlock this layer and its parents in Layers to edit it."
              : "Select a layer to edit its properties."}
          </p>
          {chosen ? <LayerVisibility scene={scene} selection={selection} /> : null}
        </section>
        {chosen ? css : null}
        {!chosen ? (
          <>
            <PageFillControls design={design} />
            <section>
              <label className="canvas-option">
                <input
                  type="checkbox"
                  checked={deepSelection.enabled}
                  onChange={(event) => deepSelection.update(event.currentTarget.checked)}
                />
                Deep selection
              </label>
              <p>Select the innermost layer without holding Ctrl or Command.</p>
              {deepSelection.warning !== null ? <p role="alert">{deepSelection.warning}</p> : null}
            </section>
            <section>
              <label className="canvas-option">
                <input
                  type="checkbox"
                  checked={wheel.value.zoom}
                  onChange={(event) =>
                    wheel.update({ ...wheel.value, zoom: event.currentTarget.checked })
                  }
                />
                Scroll to zoom
              </label>
              <label className="canvas-option">
                <input
                  type="checkbox"
                  checked={wheel.value.invert}
                  disabled={!wheel.value.zoom}
                  onChange={(event) =>
                    wheel.update({ ...wheel.value, invert: event.currentTarget.checked })
                  }
                />
                Invert wheel zoom
              </label>
              <p>Hold Shift to pan horizontally.</p>
              {wheel.warning !== null ? <p role="alert">{wheel.warning}</p> : null}
            </section>
            <section>
              <label className="canvas-option">
                <input
                  type="checkbox"
                  checked={googleFonts.enabled}
                  onChange={(event) => googleFonts.update(event.currentTarget.checked)}
                />
                Allow Google Fonts
              </label>
              <p>Load Google Fonts on demand when a family is used or previewed.</p>
              {googleFonts.warning !== null ? <p role="alert">{googleFonts.warning}</p> : null}
            </section>
            <NudgeControls nudge={nudge} />
          </>
        ) : null}
        <section>
          <h2>Shortcuts</h2>
          {[
            ["Select", "V"],
            ["Frame", "F"],
            ["Rectangle", "R"],
            ["Ellipse", "O"],
            ["Pen", "P"],
            ["Text", "T"],
            ["Shaders", "S"],
            ["Pan", "Space"],
            ["Zoom in / out", "Z / Alt Z"],
            ["Zoom to fit", "Shift 1"],
            ["Zoom to selection", "Shift 2"],
            ["Layout guides", "Shift G"],
            ["Copy / Cut", "⌘ / Ctrl C / X"],
            ["Paste", "⌘ / Ctrl V"],
            ["Duplicate", "⌘ / Ctrl D"],
            ["Rename layer", "⌘ / Ctrl R"],
            ["Lock / Unlock", "⌘ / Ctrl Shift L"],
            ["Unlock all", "⌘ / Ctrl Shift Alt L"],
            ["Hide / Show", "⌘ / Ctrl Shift H"],
            ["Collapse layers", "Alt / Option L"],
            ["Minimize interface", "Shift ."],
            ["Hide interface", "⌘ / Ctrl ."],
            ["Layer opacity", "0–9"],
            ["Swap fill and stroke", "Shift X"],
            ["Eyedropper", "I"],
          ].map(([label, key]) => (
            <div className="shortcut" key={label}>
              {label}
              <kbd>{key}</kbd>
            </div>
          ))}
        </section>
      </aside>
    );
  }

  const { id, kind } = first;
  const Icon = first.group === true ? Group : icons[kind];

  const parent = first.parent === null ? undefined : scene.byId.get(first.parent);

  const parentOf = (layer: Layer) =>
    layer.parent === null ? undefined : scene.byId.get(layer.parent);

  const inFlow = flowAxis(parent, first) !== undefined;
  const stackChildren = layers.filter((layer) => axis(parentOf(layer)) !== undefined);
  const isPositioned = (layer: Layer) => flowAxis(parentOf(layer), layer) === undefined;
  const positioned = layers.filter(isPositioned);
  const pinned = positioned.filter((layer) => layer.parent !== null);
  const sizingChoices = sizingOptions(layers.some(canHug), layers.some(canFill));

  const widthMode = shared(layers, (layer) => modeFor(layer, "widthSizing"));
  const heightMode = shared(layers, (layer) => modeFor(layer, "heightSizing"));
  const drawn = new Map(rendered.map((layer) => [layer.id, layer]));

  const shownMode = (layer: Layer, field: "widthSizing" | "heightSizing") => {
    const side = field === "widthSizing" ? "width" : "height";

    return shownSizing(modeFor(layer, field), layer, {
      parent: parentOf(layer),
      side,
      drawn: (drawn.get(layer.id) ?? layer)[side],
    });
  };

  const shownWidth = shared(layers, (layer) => shownMode(layer, "widthSizing"));
  const shownHeight = shared(layers, (layer) => shownMode(layer, "heightSizing"));

  const size = (field: "widthSizing" | "heightSizing", mode: SizingMode) =>
    setSizing(
      layers.filter(
        (layer) =>
          (mode !== "hug" || canHug(layer)) &&
          ((mode !== "fill" && mode !== "relative") || canFill(layer)) &&
          shownMode(layer, field) !== mode,
      ),
      field,
      mode,
    );

  const texts = layers.filter((layer) => layer.kind === "Text");
  const frames = layers.filter((layer) => layer.kind === "Frame" && layer.group !== true);
  const isFrame = kind === "Frame" && first.group !== true;
  const theme = currentMode(design, scene, first);

  const instanceRoot = layers.length === 1 ? enclosingInstanceOf(scene.byId, first) : undefined;

  const instanceMain =
    instanceRoot === undefined
      ? undefined
      : design.pages
          .flatMap((page) => page.layers)
          .find((node) => node.componentId === instanceRoot.instanceOf);

  return (
    <aside className="right" key={id}>
      {instanceRoot !== undefined && instanceMain !== undefined ? (
        <InstanceInspectorHeader main={instanceMain} root={instanceRoot} />
      ) : null}
      <section>
        <h2>
          <Icon size={15} />
          {layers.length === 1
            ? first.group === true
              ? "Group"
              : kind
            : String(layers.length) + " layers"}
        </h2>
        {layers.length === 1 ? (
          <LayerName key={first.name} layer={first} field={{ kind: "inspector" }} />
        ) : null}
        <div className="actions">
          <button title="Duplicate" aria-label="Duplicate" onClick={duplicate}>
            <Copy />
          </button>
          <button title="Delete" aria-label="Delete" onClick={remove}>
            <Trash2 />
          </button>
          <ResizeControls scene={scene} members={layers} resize={resizeSelection} />
          {group !== undefined ? (
            <button title="Group" aria-label="Group" onClick={group}>
              <Group />
            </button>
          ) : null}
          {ungroup !== undefined ? (
            <button
              title="Ungroup (Ctrl or Command + Backspace)"
              aria-label="Ungroup"
              aria-keyshortcuts="Meta+Backspace Control+Backspace Meta+Shift+G Control+Shift+G"
              onClick={ungroup}
            >
              <Ungroup />
            </button>
          ) : null}
          {selection.size === 1 ? (
            <button
              type="button"
              aria-label="Export HTML"
              title="Export HTML"
              onClick={() => {
                void exportControls.onExport({ destination: "download", format: "html" });
              }}
            >
              <CodeXml />
            </button>
          ) : null}
        </div>
        <StackControls scene={scene} members={layers} order={order} />
        {arrangement !== undefined ? <ArrangeControls {...arrangement} /> : null}
        {wrap !== undefined || removeLayout !== undefined ? (
          <div className="wrap-actions">
            {wrap !== undefined ? (
              <>
                <button
                  type="button"
                  title="Wrap in frame (Shift+F)"
                  aria-keyshortcuts="Shift+F"
                  onClick={() => wrap("frame")}
                >
                  Wrap in frame
                </button>
                <button
                  type="button"
                  title={(addsFlex ? "Add flex" : "Wrap in flex") + " (Shift+A)"}
                  aria-keyshortcuts="Shift+A"
                  onClick={() => wrap("flex")}
                >
                  {addsFlex ? "Add flex" : "Wrap in flex"}
                </button>
              </>
            ) : null}
            {removeLayout !== undefined ? (
              <button
                type="button"
                className="wrap-remove"
                title={
                  first.layout?.direction === "grid"
                    ? "Remove grid (Alt+Shift+A)"
                    : "Remove flex (Alt+Shift+A)"
                }
                aria-keyshortcuts="Alt+Shift+A"
                onClick={removeLayout}
              >
                {first.layout?.direction === "grid" ? "Remove grid" : "Remove flex"}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
      {css}
      <ActiveMode value={theme}>
        <section>
          <div className="fill-head">
            {frames.length === layers.length ? (
              <FrameSizeMenu frames={rendered} scene={scene} />
            ) : (
              <h2>Layout</h2>
            )}
            {layers.length === 1 && (widthMode !== "fixed" || heightMode !== "fixed") ? (
              <RenderedSize key={id} layer={first} stage={stage} />
            ) : null}
          </div>
          <div className="fields">
            {stackChildren.length > 0 ? (
              <SelectField
                label="Position"
                value={shared(stackChildren, (layer) => (layer.pins == null ? "flow" : "absolute"))}
                options={positionOptions}
                onChange={(mode) => setAbsolute(stackChildren, mode)}
              />
            ) : null}
            {layers.length === 1 && inFlow && parent?.layout?.direction === "grid" ? (
              <GridCellControls key={first.id} layer={first} />
            ) : null}
            <MetricInput
              label="X"
              field="x"
              layers={rendered.filter(isPositioned)}
              nudge={nudge.steps}
            />
            <MetricInput
              label="Y"
              field="y"
              layers={rendered.filter(isPositioned)}
              nudge={nudge.steps}
            />
            <SizeInput
              label="W"
              field="width"
              scene={scene}
              nudge={nudge.steps}
              layers={rendered.filter((layer) => sizeEditable(layer, "widthSizing"))}
              onPreview={previewSize}
              onCommit={setSize}
            />
            <SizeInput
              label="H"
              field="height"
              scene={scene}
              nudge={nudge.steps}
              layers={rendered.filter((layer) => sizeEditable(layer, "heightSizing"))}
              onPreview={previewSize}
              onCommit={setSize}
            />
            <SelectField
              label="Width sizing"
              value={shownWidth}
              options={withFlex(sizingChoices, shownWidth)}
              onChange={(mode) => {
                if (mode !== "flex") size("widthSizing", mode);
              }}
            />
            <SelectField
              label="Height sizing"
              value={shownHeight}
              options={withFlex(sizingChoices, shownHeight)}
              onChange={(mode) => {
                if (mode !== "flex") size("heightSizing", mode);
              }}
            />
            <SizeLimits layers={layers} />
            <MetricInput label="°" field="rotation" layers={layers} />
            <TransformControls scene={scene} members={layers} />
            {pinned.length > 0 ? (
              <>
                <SelectField
                  label="Horizontal pin"
                  value={shared(pinned, (layer) => (layer.pins ?? defaultPins).horizontal)}
                  options={horizontalPinOptions}
                  onChange={(horizontal) =>
                    editLayers(pinned, (layer) => ({
                      pins: { ...defaultPins, ...layer.pins, horizontal },
                    }))
                  }
                />
                <SelectField
                  label="Vertical pin"
                  value={shared(pinned, (layer) => (layer.pins ?? defaultPins).vertical)}
                  options={verticalPinOptions}
                  onChange={(vertical) =>
                    editLayers(pinned, (layer) => ({
                      pins: { ...defaultPins, ...layer.pins, vertical },
                    }))
                  }
                />
              </>
            ) : null}
          </div>
          {layers.length === 1 && first.group !== true ? (
            <>
              {widthMode === "fixed" || widthMode === "relative" ? (
                <TokenBindingSelect
                  layerId={first.id}
                  property="width"
                  label="Width token"
                  binding={first.tokenBindings?.width}
                  tokens={themeTokens}
                />
              ) : null}
              <TokenBindingSelect
                layerId={first.id}
                property="minWidth"
                label="Min width token"
                binding={first.tokenBindings?.minWidth}
                tokens={themeTokens}
              />
              <TokenBindingSelect
                layerId={first.id}
                property="maxWidth"
                label="Max width token"
                binding={first.tokenBindings?.maxWidth}
                tokens={themeTokens}
              />
            </>
          ) : null}
        </section>
        {frames.length > 0 ? (
          <FrameControls layers={frames} scene={scene} themeTokens={themeTokens} />
        ) : null}
        {layers.length === 1 ? (
          <>
            {isBreakpointArtboard(first) ? (
              <BreakpointControls
                key={"breakpoints-" + id}
                layer={first}
                previewing={breakpointPreview.has(id)}
                onTogglePreview={() => toggleBreakpointPreview(id)}
              />
            ) : null}
            <NumberVariables layer={first} variables={numberVariables ?? []} />
            {isFrame ? <GuideControls key={id} layer={first} visibility={guides} /> : null}
          </>
        ) : null}
        <CornerControls layers={layers} themeTokens={themeTokens} />
        <PaintControls
          visibility={<LayerVisibility scene={scene} selection={selection} />}
          design={design}
          paintMode={paintMode}
          styles={styles}
          sample={sample}
          layers={layers}
          selection={selection}
          swap={swap}
          focusLayer={focusLayer}
          rendered={scene.byId}
          hasChildren={scene.children.has(first.id)}
          inFlow={inFlow}
        />
        <SelectionColorsControls
          scene={scene}
          roots={layers}
          design={design}
          onSelectLayers={selectLayers}
        />
        {texts.length > 0 ? (
          <TypographyControls
            layers={texts}
            rendered={rendered.filter((layer) => layer.kind === "Text")}
            tokens={typographyTokens ?? []}
            themeTokens={themeTokens}
            design={design}
            googleFontsEnabled={googleFonts.enabled}
          />
        ) : null}
        {layers.length === 1 ? <OtherStylesControls layer={first} /> : null}
      </ActiveMode>
      <ExportControls
        {...exportControls}
        stage={stage}
        scene={scene}
        layer={first}
        layers={layers}
      />
    </aside>
  );
}
