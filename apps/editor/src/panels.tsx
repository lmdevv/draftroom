import { Struct } from "effect";
import { ComponentControls } from "./component-controls.tsx";
import { GridControls, GridCellControls } from "./grid-controls.tsx";
import "./frame-controls.css";
import "./layer-tree.css";
import {
  memo,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type RefObject,
  type Ref,
} from "react";
import {
  ChevronDown,
  ChevronRight,
  Circle,
  Component,
  Diamond,
  CodeXml,
  Copy,
  Eye,
  EyeOff,
  Frame,
  Group,
  Hand,
  Link2,
  Lock,
  LockOpen,
  MessageCircle,
  MousePointer2,
  PenTool,
  Pin as PinIcon,
  Sparkles,
  Spline,
  Square,
  Trash2,
  Type,
  Ungroup,
  Wand2,
} from "lucide-react";
import {
  activePage,
  formatFilterCss,
  isBreakpointArtboard,
  typographyOf,
  type DesignFile,
  type ImageFill,
  movableLayer,
  type Layer,
  type LayerId,
  type LayerOrder,
} from "@draftroom/core";
import type { AiBarMode } from "./ai-bar.tsx";
import { BreakpointControls } from "./breakpoint-controls.tsx";
import { CornerControls } from "./corner-controls.tsx";
import { axis, flowAxis, type Scene } from "./geometry.ts";
import { ResizeControls, RenderedSize } from "./resize-controls.tsx";
import type { ResizeAction } from "./resize-selection.ts";
import { foldedSelection } from "./layer-folds.ts";
import type { SampleTarget } from "./eyedropper.tsx";
import type { DeepSelection, GoogleFontsPreference, WheelSettings } from "./preferences.ts";
import { GuideControls, type GuideVisibility } from "./guide-controls.tsx";
import { LayerName } from "./layer-name.tsx";
import type { StyleAction } from "./layer-transfer.ts";
import { PaintControls, SampleButton, type PaintMode } from "./paint-controls.tsx";
import { PageFillControls } from "./page-fill-controls.tsx";
import { SelectionColorsControls } from "./selection-colors.tsx";
import { StackControls } from "./stack-controls.tsx";
import { ActiveMode } from "./token-controls.tsx";
import { ThemeControls, currentMode } from "./theme-controls.tsx";
import { NumberVariables } from "./number-variables.tsx";
import { OtherStylesControls } from "./other-styles-controls.tsx";
import { ArrangeControls, type ArrangeControlsProps } from "./arrange-controls.tsx";
import { ExportControls, type ExportControlsProps } from "./export-controls.tsx";
import { TransformControls } from "./transform-controls.tsx";
import { TypographyControls } from "./typography-controls.tsx";
import { MetricInput, NumberField, SelectField, update, type Choice } from "./inspector-fields.tsx";
import { session } from "./session.ts";
import { isNudgeDistance, type NudgeSettings } from "./nudge.ts";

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

export const keys = new Map<string, Tool>([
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
  aiMode = null,
  onToggleAi,
}: {
  tool: Tool;
  choose: (tool: Tool) => void;
  shadersOpen?: boolean;
  onToggleShaders?: () => void;
  aiMode?: AiBarMode | null;
  onToggleAi?: (mode: AiBarMode) => void;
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
            aria-pressed={name === tool && !shadersOpen && aiMode === null}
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
          onClick={onToggleShaders}
        >
          <Sparkles size={19} />
        </button>
      ) : null}
      {onToggleAi !== undefined ? (
        <>
          <button
            type="button"
            data-ai-trigger="image"
            aria-label="Create image"
            aria-keyshortcuts="Control+Shift+I Meta+Shift+I"
            aria-pressed={aiMode === "image"}
            aria-expanded={aiMode === "image"}
            title="Create image (Shift+Cmd/Ctrl+I)"
            onClick={() => onToggleAi("image")}
          >
            <Wand2 size={19} />
          </button>
          <button
            type="button"
            data-ai-trigger="svg"
            aria-label="Create SVG"
            aria-keyshortcuts="Control+Shift+J Meta+Shift+J"
            aria-pressed={aiMode === "svg"}
            aria-expanded={aiMode === "svg"}
            title="Create SVG (Shift+Cmd/Ctrl+J)"
            onClick={() => onToggleAi("svg")}
          >
            <Spline size={19} />
          </button>
        </>
      ) : null}
    </div>
  );
}

type LayerProps = {
  readOnly?: boolean;
  folded: ReadonlySet<LayerId>;
  toggleFold: (id: LayerId) => void;
  scene: Scene;
  selected: ReadonlySet<LayerId>;
  select: (layer: Layer, extend: boolean) => void;
  reparent: (id: LayerId, parent: LayerId | null) => void;
  onCopyLink?: (layerId: LayerId) => void;
};

type Drop = { id: LayerId | null; edge: "inside" | "above" | "below" };

/** Drag state is local to the tree. External transfers cannot move document layers. */
export const Layers = memo(function Layers({
  readOnly = false,
  scene,
  selected,
  select,
  reparent,
  folded,
  toggleFold,
  onCopyLink,
}: LayerProps) {
  const containsSelection = foldedSelection(scene, selected, folded);
  const [dragging, setDragging] = useState<LayerId | null>(null);
  const [target, setTarget] = useState<Drop | undefined>(undefined);

  const [layerMenu, setLayerMenu] = useState<{
    readonly layerId: LayerId;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  const layerMenuRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const menu = layerMenuRef.current;

    if (layerMenu === null || menu === null) return;

    if (!menu.matches(":popover-open")) menu.showPopover();
    menu.style.left =
      String(Math.max(0, Math.min(layerMenu.x, window.innerWidth - menu.offsetWidth))) + "px";
    menu.style.top =
      String(Math.max(0, Math.min(layerMenu.y, window.innerHeight - menu.offsetHeight))) + "px";
    menu.querySelector("button")?.focus();
  }, [layerMenu]);

  function endDrag() {
    setDragging(null);
    setTarget(undefined);
  }

  function dropEvents(id: LayerId | null) {
    if (dragging === null || dragging === id) return {};
    const source = scene.byId.get(dragging);

    if (source === undefined) return {};
    const row = id === null ? undefined : scene.byId.get(id);
    const canNest = movableLayer(scene.byId, dragging, id) !== undefined;

    const siblings =
      row !== undefined && row.parent === source.parent
        ? scene.children.get(source.parent)
        : undefined;

    if (!canNest && siblings === undefined) return {};

    function edgeAt(event: DragEvent<HTMLElement>): Drop["edge"] | undefined {
      if (siblings !== undefined) {
        const box = event.currentTarget.getBoundingClientRect();
        const ratio = (event.clientY - box.top) / box.height;

        if (ratio < (canNest ? 0.25 : 0.5)) return "above";

        if (ratio > (canNest ? 0.75 : 0.5) || !canNest) return "below";
      }

      return canNest ? "inside" : undefined;
    }

    function over(event: DragEvent<HTMLElement>) {
      const edge = edgeAt(event);

      if (edge === undefined) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setTarget((current) =>
        current?.id === id && current.edge === edge ? current : { id, edge },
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
        setTarget((current) => (current?.id === id ? undefined : current));
      },
      onDrop(event: DragEvent<HTMLElement>) {
        event.preventDefault();
        endDrag();
        const edge = edgeAt(event);

        if (edge === "inside") reparent(source.id, id);
        else if (edge !== undefined && siblings !== undefined) {
          // The tree lists the last painted sibling first.
          const at = siblings.findIndex((layer) => layer.id === id) + (edge === "above" ? 1 : 0);
          const before = siblings[at]?.id ?? null;

          if (before === source.id || siblings[at - 1]?.id === source.id) return;
          session.dispatch({ kind: "insert", id: source.id, before });
          select(source, false);
        }
      },
    };
  }

  function branch(parent: LayerId | null, depth: number, ancestorBlocked: boolean): ReactNode {
    return scene.children
      .get(parent)
      ?.toReversed()
      .map((layer) => {
        const { id, kind, hidden, locked } = layer;

        const Icon =
          layer.componentId || layer.variantOf
            ? Component
            : layer.instanceOf
              ? Diamond
              : layer.group === true
                ? Group
                : icons[kind];

        const closed = folded.has(id);
        const blockedBranch = ancestorBlocked || locked || hidden;
        const isDragging = dragging === id;
        const edge = target?.id === id ? target.edge : undefined;
        const isDropTarget = edge === "inside";

        return (
          <div key={id}>
            <div
              className={"row" + (selected.has(id) ? " chosen" : "")}
              style={{ paddingLeft: depth * 14 + 5 }}
            >
              {scene.children.has(id) ? (
                <button
                  aria-expanded={!closed}
                  aria-label={closed ? "Expand" : "Collapse"}
                  onClick={() => toggleFold(id)}
                >
                  {closed ? <ChevronRight /> : <ChevronDown />}
                </button>
              ) : (
                <span className="spacer" />
              )}
              <button
                className={
                  "item" + (isDragging ? " dragging" : "") + (isDropTarget ? " drop-target" : "")
                }
                aria-pressed={selected.has(id)}
                title={containsSelection.has(id) ? "Contains selection" : undefined}
                draggable={!readOnly && !blockedBranch}
                data-edge={edge}
                data-dragging={isDragging ? "true" : undefined}
                data-drop-target={isDropTarget ? "true" : undefined}
                onClick={(e) => select(layer, e.shiftKey)}
                onContextMenu={(event) => {
                  if (onCopyLink === undefined) return;
                  event.preventDefault();
                  select(layer, false);
                  setLayerMenu({ layerId: layer.id, x: event.clientX, y: event.clientY });
                }}
                onDragStart={(e) => {
                  if (readOnly || blockedBranch) {
                    e.preventDefault();

                    return;
                  }

                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", id);
                  setDragging(id);
                }}
                onDragEnd={endDrag}
                {...(readOnly ? {} : dropEvents(id))}
                style={{ opacity: hidden || isDragging ? 0.45 : 1 }}
              >
                <Icon
                  className={
                    layer.componentId || layer.variantOf || layer.instanceOf
                      ? "component-icon"
                      : undefined
                  }
                />
                <span>{layer.name}</span>
                {containsSelection.has(id) ? (
                  <span className="selection-dot" aria-hidden="true" />
                ) : null}
                {layer.pins != null ? (
                  <span className="pin" title="Absolute position">
                    <PinIcon aria-hidden="true" />
                  </span>
                ) : null}
              </button>
              {readOnly ? null : (
                <>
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
                </>
              )}
            </div>
            {closed ? null : branch(id, depth + 1, blockedBranch)}
          </div>
        );
      });
  }

  return (
    <>
      {branch(null, 0, false)}
      {dragging !== null && movableLayer(scene.byId, dragging, null) !== undefined ? (
        <div
          className={"drop-root" + (target?.id === null ? " drop-target" : "")}
          data-testid="drop-root"
          data-drop-target={target?.id === null ? "true" : undefined}
          {...dropEvents(null)}
        >
          Move to canvas
        </div>
      ) : null}
      {layerMenu !== null && onCopyLink !== undefined ? (
        <dialog
          ref={layerMenuRef}
          className="layer-tree-menu"
          popover="auto"
          aria-label="Layer actions"
          onToggle={(event) => {
            if (event.newState === "closed") setLayerMenu(null);
          }}
        >
          <button
            type="button"
            className="layer-tree-menu-item"
            onKeyDown={(event) => {
              event.stopPropagation();

              if (event.key === "Escape") {
                event.preventDefault();
                layerMenuRef.current?.hidePopover();
              }
            }}
            onClick={() => {
              const targetId = layerMenu.layerId;
              layerMenuRef.current?.hidePopover();
              onCopyLink(targetId);
            }}
          >
            <Link2 size={14} aria-hidden="true" />
            Copy link
          </button>
        </dialog>
      ) : null}
    </>
  );
});

type FrameLayout = NonNullable<Layer["layout"]>;

type LayoutDirection = FrameLayout["direction"];

type LayoutAlign = FrameLayout["align"];

type LayoutJustify = FrameLayout["justify"];

type FrameOverflow = NonNullable<Layer["overflow"]>;

type LayerPins = NonNullable<Layer["pins"]>;

type Pin = LayerPins["horizontal"];

type LayerSizing = NonNullable<Layer["widthSizing"]>;

type SizingMode = LayerSizing["mode"];

type PositionMode = "flow" | "absolute";

const defaultPins: LayerPins = { horizontal: "start", vertical: "start" };

const defaultSizing: LayerSizing = { mode: "fixed", min: null, max: null };

const allSizingOptions: readonly Choice<SizingMode>[] = [
  { value: "fixed", label: "Fixed" },
  { value: "hug", label: "Hug" },
  { value: "fill", label: "Fill" },
];

function sizingOptions(canHug: boolean, canFill: boolean): readonly Choice<SizingMode>[] {
  return allSizingOptions.filter(
    (option) =>
      option.value === "fixed" ||
      (option.value === "hug" && canHug) ||
      (option.value === "fill" && canFill),
  );
}

/** Stored hug/fill modes fall back to fixed whenever the layer cannot use them. */
function effectiveSizingMode(
  sizing: LayerSizing | undefined,
  canHug: boolean,
  canFill: boolean,
): SizingMode {
  const mode = sizing?.mode ?? "fixed";

  if ((mode === "hug" && !canHug) || (mode === "fill" && !canFill)) return "fixed";

  return mode;
}

function formatLimit(value: number | null) {
  if (value === null) return "";

  return String(value < 0.01 ? value : Number(value.toFixed(2)));
}

const positionOptions: readonly Choice<PositionMode>[] = [
  { value: "flow", label: "Flow" },
  { value: "absolute", label: "Absolute" },
];

const horizontalPinOptions: readonly Choice<Pin>[] = [
  { value: "start", label: "Left" },
  { value: "center", label: "Center" },
  { value: "end", label: "Right" },
  { value: "stretch", label: "Left & right" },
];

const verticalPinOptions: readonly Choice<Pin>[] = [
  { value: "start", label: "Top" },
  { value: "center", label: "Center" },
  { value: "end", label: "Bottom" },
  { value: "stretch", label: "Top & bottom" },
];

const starterLayout: Omit<FrameLayout, "direction"> = {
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

const alignOptions: readonly Choice<LayoutAlign>[] = [
  { value: "start", label: "Start" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
];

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

function FrameControls({ layer }: { layer: Layer }) {
  const current = layer.layout;
  const direction: LayoutDirection = current?.direction ?? "free";
  const overflow: FrameOverflow = layer.overflow ?? "hidden";

  const stack =
    current?.direction === "row" || current?.direction === "column" ? current : undefined;

  const wrap = stack?.wrap;
  const row = direction === "row";

  function changeDirection(next: LayoutDirection) {
    const base = current ?? starterLayout;

    const layout: FrameLayout =
      next === "grid"
        ? {
            ...base,
            direction: next,
            grid: base.grid ?? {
              columns: "repeat(2, 1fr)",
              rows: "auto",
              rowGap: base.wrap?.gap ?? base.gap,
              autoFlow: "row",
            },
          }
        : { ...base, direction: next };

    update(layer.id, { layout });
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
        {current?.direction === "grid" ? (
          <GridControls packing={lineOptions} key={layer.id} layer={layer} layout={current} />
        ) : null}
        {stack !== undefined ? (
          <>
            <label className="canvas-option wrap-lines">
              <input
                type="checkbox"
                checked={wrap?.enabled ?? false}
                onChange={(event) =>
                  update(layer.id, {
                    layout: {
                      ...stack,
                      wrap: {
                        enabled: event.currentTarget.checked,
                        gap: wrap?.gap ?? stack.gap,
                        align: wrap?.align ?? "start",
                      },
                    },
                  })
                }
              />
              Wrap lines
            </label>
            <NumberField
              label={wrap?.enabled === true ? (row ? "Column gap" : "Row gap") : "Gap"}
              value={stack.gap}
              onCommit={(gap) => update(layer.id, { layout: { ...stack, gap } })}
            />
            {wrap?.enabled === true ? (
              <NumberField
                label={row ? "Row gap" : "Column gap"}
                value={wrap.gap}
                onCommit={(gap) =>
                  update(layer.id, { layout: { ...stack, wrap: { ...wrap, gap } } })
                }
              />
            ) : null}
            <NumberField
              label="Padding"
              value={stack.padding}
              onCommit={(padding) =>
                update(layer.id, { layout: { ...Struct.omit(stack, ["paddingSides"]), padding } })
              }
            />
            {wrap?.enabled === true ? (
              <SelectField
                label="Pack lines"
                options={lineOptions}
                value={wrap.align}
                onChange={(align) =>
                  update(layer.id, { layout: { ...stack, wrap: { ...wrap, align } } })
                }
              />
            ) : null}
            <SelectField
              label="Align"
              value={stack.align}
              options={alignOptions}
              onChange={(align) => update(layer.id, { layout: { ...stack, align } })}
            />
            <SelectField
              label="Justify"
              value={stack.justify}
              options={justifyOptions}
              onChange={(justify) => update(layer.id, { layout: { ...stack, justify } })}
            />
          </>
        ) : null}
        <SelectField
          label="Overflow"
          shortcut="Alt+C"
          value={overflow}
          options={overflowOptions}
          onChange={(next) => update(layer.id, { overflow: next })}
        />
      </div>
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
  value: number | null;
  bound: "min" | "max";
  other: number | null;
  onCommit: (next: number | null) => void;
}) {
  const formatted = formatLimit(value);

  return (
    <label className="field limit-field">
      <span>{label}</span>
      <input
        type="number"
        step="any"
        aria-label={ariaLabel}
        placeholder="—"
        key={value ?? "none"}
        defaultValue={formatted}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          // Browsers report empty value for malformed numeric text, so check badInput before clearing.
          if (e.currentTarget.validity.badInput) {
            e.currentTarget.value = formatted;

            return;
          }

          const raw = e.currentTarget.value.trim();

          if (raw === "") {
            e.currentTarget.value = "";

            if (value !== null) onCommit(null);

            return;
          }

          const next = Number(raw);
          const outOfOrder = other !== null && (bound === "min" ? next > other : next < other);

          if (!Number.isFinite(next) || next <= 0 || outOfOrder) {
            e.currentTarget.value = formatted;

            return;
          }

          if (value !== null && next === Number(formatted)) {
            e.currentTarget.value = formatted;

            return;
          }

          e.currentTarget.value = formatLimit(next);

          if (next !== value) onCommit(next);
        }}
      />
    </label>
  );
}

function SizeLimits({
  id,
  widthSizing,
  heightSizing,
}: {
  id: LayerId;
  widthSizing: LayerSizing;
  heightSizing: LayerSizing;
}) {
  const hasLimits =
    widthSizing.min !== null ||
    widthSizing.max !== null ||
    heightSizing.min !== null ||
    heightSizing.max !== null;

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
          <LimitInput
            label="Min W"
            ariaLabel="Min width"
            value={widthSizing.min}
            bound="min"
            other={widthSizing.max}
            onCommit={(min) => update(id, { widthSizing: { ...widthSizing, min } })}
          />
          <LimitInput
            label="Max W"
            ariaLabel="Max width"
            value={widthSizing.max}
            bound="max"
            other={widthSizing.min}
            onCommit={(max) => update(id, { widthSizing: { ...widthSizing, max } })}
          />
          <LimitInput
            label="Min H"
            ariaLabel="Min height"
            value={heightSizing.min}
            bound="min"
            other={heightSizing.max}
            onCommit={(min) => update(id, { heightSizing: { ...heightSizing, min } })}
          />
          <LimitInput
            label="Max H"
            ariaLabel="Max height"
            value={heightSizing.max}
            bound="max"
            other={heightSizing.min}
            onCommit={(max) => update(id, { heightSizing: { ...heightSizing, max } })}
          />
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
  design: DesignFile;
  cssHostRef: Ref<HTMLDivElement>;
  paintMode: PaintMode;
  guides: GuideVisibility;
  styles: (action: StyleAction) => void;
  stage: RefObject<HTMLElement | null>;
  resizeSelection: (action: ResizeAction) => void;
  sample: (channel: SampleTarget) => void;
  swap: () => void;
  nameRef: Ref<HTMLInputElement>;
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
  setAbsolute: (layer: Layer, mode: PositionMode) => void;
  group: (() => void) | undefined;
  ungroup: (() => void) | undefined;
  wrap: ((mode: "frame" | "flex") => void) | undefined;
  removeLayout: (() => void) | undefined;
  onExtractColors?: ((layer: Layer, fill: ImageFill) => void) | undefined;
  onRemoveBackground?: (() => void) | undefined;
};

/** Right-side inspector showing actions and editable properties for the active selection. */
export function Inspector({
  readOnly = false,
  focusLayer,
  design,
  cssHostRef,
  paintMode,
  guides,
  styles,
  stage,
  resizeSelection,
  swap,
  sample,
  nameRef,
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
  group,
  ungroup,
  wrap,
  removeLayout,
  onExtractColors,
  onRemoveBackground,
}: Details) {
  const { colorTokens, typographyTokens, numberVariables } = design;
  const first = layers[0];
  const [showCss, setShowCss] = useState(false);

  const [selectedId] = selection;
  const target = selection.size === 1 && selectedId ? scene.byId.get(selectedId) : undefined;

  const components =
    selection.size === 0 || (target && (first || target.sourceNodeId)) ? (
      <ComponentControls
        key={target?.id}
        design={design}
        scene={scene}
        layer={target}
        focusLayer={focusLayer}
      />
    ) : null;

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
                      {Math.round(inspected.width)} × {Math.round(inspected.height)}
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
            {selection.size === 1 && inspected !== undefined ? (
              <ExportControls {...exportControls} stage={stage} layer={inspected} />
            ) : null}
          </>
        )}
      </aside>
    );
  }

  if (first === undefined) {
    const concealed = [...selection].some((id) => scene.byId.get(id)?.hidden === true);

    return (
      <aside className="right">
        <section>
          <div className="fill-head">
            <h2>
              {selection.size > 0 ? (concealed ? "Hidden layer" : "Protected layer") : "Canvas"}
            </h2>
            {selection.size === 0 ? (
              <SampleButton name="Sample and copy color" sample={() => sample("clipboard")} />
            ) : null}
          </div>
          <p>
            {selection.size > 0
              ? "Show or unlock this layer and its parents in Layers to edit it."
              : "Select a layer to edit its properties."}
          </p>
        </section>
        {components}
        {css}
        {selection.size === 0 ? (
          <>
            <PageFillControls page={activePage(design)} />
            <ThemeControls design={design} />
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

  const inStack = axis(parent) !== undefined;
  const inFlow = flowAxis(parent, first) !== undefined;
  const pins = first.pins ?? defaultPins;
  const widthSizing = first.widthSizing ?? defaultSizing;
  const heightSizing = first.heightSizing ?? defaultSizing;
  const canHug = kind === "Text" || axis(first) !== undefined;
  const canFill = first.parent !== null;
  const sizingChoices = sizingOptions(canHug, canFill);
  const widthMode = effectiveSizingMode(first.widthSizing, canHug, canFill);
  const heightMode = effectiveSizingMode(first.heightSizing, canHug, canFill);
  const isFrame = kind === "Frame" && first.group !== true;
  const theme = currentMode(design, scene, first);

  return (
    <aside className="right" key={id}>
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
          <LayerName key={first.name} layer={first} field={{ kind: "inspector", input: nameRef }} />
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
                  title="Wrap in flex (Shift+A)"
                  aria-keyshortcuts="Shift+A"
                  onClick={() => wrap("flex")}
                >
                  Wrap in flex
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
      {components}
      {css}
      <ActiveMode value={theme}>
        {layers.length === 1 ? (
          <>
            <section>
              <div className="fill-head">
                <h2>Layout</h2>
                {widthMode !== "fixed" || heightMode !== "fixed" ? (
                  <RenderedSize key={id} layer={first} stage={stage} />
                ) : null}
              </div>
              <div className="fields">
                {inStack ? (
                  <SelectField
                    label="Position"
                    value={inFlow ? "flow" : "absolute"}
                    options={positionOptions}
                    onChange={(mode) => setAbsolute(first, mode)}
                  />
                ) : null}
                {inFlow && parent?.layout?.direction === "grid" ? (
                  <GridCellControls key={first.id} layer={first} />
                ) : null}
                {inFlow ? null : (
                  <>
                    <MetricInput label="X" field="x" layer={first} />
                    <MetricInput label="Y" field="y" layer={first} />
                  </>
                )}
                {widthMode === "fixed" ? (
                  <MetricInput label="W" field="width" layer={first} />
                ) : null}
                {heightMode === "fixed" ? (
                  <MetricInput label="H" field="height" layer={first} />
                ) : null}
                <SelectField
                  label="Width sizing"
                  value={widthMode}
                  options={sizingChoices}
                  onChange={(mode) => update(id, { widthSizing: { ...widthSizing, mode } })}
                />
                <SelectField
                  label="Height sizing"
                  value={heightMode}
                  options={sizingChoices}
                  onChange={(mode) => update(id, { heightSizing: { ...heightSizing, mode } })}
                />
                <SizeLimits id={id} widthSizing={widthSizing} heightSizing={heightSizing} />
                <MetricInput label="°" field="rotation" layer={first} />
                <TransformControls scene={scene} members={layers} />
                {kind === "Path" ||
                kind === "Ellipse" ||
                kind === "Text" ||
                first.group === true ? null : (
                  <CornerControls layer={first} />
                )}
                {parent !== undefined && !inFlow ? (
                  <>
                    <SelectField
                      label="Horizontal pin"
                      value={pins.horizontal}
                      options={horizontalPinOptions}
                      onChange={(horizontal) => update(id, { pins: { ...pins, horizontal } })}
                    />
                    <SelectField
                      label="Vertical pin"
                      value={pins.vertical}
                      options={verticalPinOptions}
                      onChange={(vertical) => update(id, { pins: { ...pins, vertical } })}
                    />
                  </>
                ) : null}
              </div>
            </section>
            {isFrame ? <FrameControls layer={first} /> : null}
            {isBreakpointArtboard(first) ? (
              <BreakpointControls
                key={"breakpoints-" + id}
                layer={first}
                previewing={breakpointPreview.has(id)}
                onTogglePreview={() => toggleBreakpointPreview(id)}
              />
            ) : null}
            {isFrame ? <ThemeControls design={design} frame={first} /> : null}
            <NumberVariables layer={first} variables={numberVariables ?? []} />
            {isFrame ? <GuideControls key={id} layer={first} visibility={guides} /> : null}
          </>
        ) : (
          <section>
            <h2>Layout</h2>
            <TransformControls scene={scene} members={layers} />
          </section>
        )}
        <PaintControls
          colorTokens={colorTokens}
          paintMode={paintMode}
          styles={styles}
          sample={sample}
          layers={layers}
          selection={selection}
          swap={swap}
          focusLayer={focusLayer}
          rendered={scene.byId.get(first.id)}
          hasChildren={scene.children.has(first.id)}
          inFlow={inFlow}
          onExtractColors={onExtractColors}
          onRemoveBackground={onRemoveBackground}
        />
        <SelectionColorsControls scene={scene} roots={layers} colorTokens={colorTokens} />
        {layers.length === 1 && kind === "Text" ? (
          <TypographyControls
            layer={first}
            tokens={typographyTokens ?? []}
            design={design}
            googleFontsEnabled={googleFonts.enabled}
          />
        ) : null}
        {layers.length === 1 ? <OtherStylesControls layer={first} /> : null}
      </ActiveMode>
      {selection.size === 1 ? (
        <ExportControls {...exportControls} stage={stage} layer={first} />
      ) : null}
    </aside>
  );
}
