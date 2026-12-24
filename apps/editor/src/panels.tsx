import "./frame-controls.css";
import "./layer-tree.css";
import { useId, useState, type DragEvent, type ReactNode, type Ref } from "react";
import {
  ChevronDown,
  ChevronRight,
  Circle,
  CodeXml,
  Copy,
  Eye,
  EyeOff,
  Frame,
  Group,
  Hand,
  Lock,
  LockOpen,
  MousePointer2,
  Pin as PinIcon,
  Square,
  Trash2,
  Type,
  Ungroup,
} from "lucide-react";
import { movableLayer, type Layer, type LayerId, type LayerOrder } from "@draftroom/core";
import { axis, flowAxis, type Scene } from "./geometry.ts";
import { foldedSelection } from "./layer-folds.ts";
import { StackControls } from "./stack-controls.tsx";
import { ArrangeControls, type ArrangeControlsProps } from "./arrange-controls.tsx";
import { ExportControls, type ExportControlsProps } from "./export-controls.tsx";
import { TypographyControls } from "./typography-controls.tsx";
import {
  MetricInput,
  OpacityInput,
  SelectField,
  update,
  type Choice,
} from "./inspector-fields.tsx";
import { session } from "./session.ts";
import { isNudgeDistance, type NudgeSettings } from "./nudge.ts";

const icons = {
  Frame,
  Rectangle: Square,
  Ellipse: Circle,
  Text: Type,
  Select: MousePointer2,
  Hand,
};

export type Tool = keyof typeof icons;

export const keys = new Map<string, Tool>([
  ["v", "Select"],
  ["h", "Hand"],
  ["f", "Frame"],
  ["r", "Rectangle"],
  ["o", "Ellipse"],
  ["t", "Text"],
]);

export function Toolbar({ tool, choose }: { tool: Tool; choose: (tool: Tool) => void }) {
  return (
    <div className="toolbar">
      {Array.from(keys, ([key, name]) => {
        const Icon = icons[name];

        return (
          <button
            key={name}
            aria-label={name}
            aria-pressed={name === tool}
            title={name + " (" + key.toUpperCase() + ")"}
            onClick={() => choose(name)}
          >
            <Icon size={19} />
          </button>
        );
      })}
    </div>
  );
}

type LayerProps = {
  folded: ReadonlySet<LayerId>;
  toggleFold: (id: LayerId) => void;
  scene: Scene;
  selected: ReadonlySet<LayerId>;
  select: (layer: Layer, extend: boolean) => void;
  reparent: (id: LayerId, parent: LayerId | null) => void;
};

type Drop = { id: LayerId | null; edge: "inside" | "above" | "below" };

/** Drag state is local to the tree. External transfers cannot move document layers. */
export function Layers({ scene, selected, select, reparent, folded, toggleFold }: LayerProps) {
  const containsSelection = foldedSelection(scene, selected, folded);
  const [dragging, setDragging] = useState<LayerId | null>(null);
  const [target, setTarget] = useState<Drop | undefined>(undefined);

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
        const Icon = layer.group === true ? Group : icons[kind];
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
                draggable={!blockedBranch}
                data-edge={edge}
                data-dragging={isDragging ? "true" : undefined}
                data-drop-target={isDropTarget ? "true" : undefined}
                onClick={(e) => select(layer, e.shiftKey)}
                onDragStart={(e) => {
                  if (blockedBranch) {
                    e.preventDefault();

                    return;
                  }

                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", id);
                  setDragging(id);
                }}
                onDragEnd={endDrag}
                {...dropEvents(id)}
                style={{ opacity: hidden || isDragging ? 0.45 : 1 }}
              >
                <Icon />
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
    </>
  );
}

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

const overflowOptions: readonly Choice<FrameOverflow>[] = [
  { value: "hidden", label: "Hidden" },
  { value: "visible", label: "Visible" },
  { value: "scroll", label: "Scroll" },
];

function SpacingInput({
  label,
  value,
  onCommit,
}: {
  label: "Gap" | "Padding" | "Border width";
  value: number;
  onCommit: (next: number) => void;
}) {
  const formatted = Number(value.toFixed(2));

  return (
    <label className="field">
      <span>{label === "Border width" ? "Width" : label}</span>
      <input
        type="number"
        min={0}
        aria-label={label}
        key={value}
        defaultValue={formatted}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber;

          if (!Number.isFinite(next) || next === formatted) {
            e.currentTarget.value = String(formatted);

            return;
          }

          const result = Math.max(0, next);
          e.currentTarget.value = String(result);

          if (result !== value) onCommit(result);
        }}
      />
    </label>
  );
}

function FrameControls({ layer }: { layer: Layer }) {
  const current = layer.layout;
  const direction: LayoutDirection = current?.direction ?? "free";
  const overflow: FrameOverflow = layer.overflow ?? "hidden";
  const stack = current !== undefined && current.direction !== "free" ? current : undefined;

  function changeDirection(next: LayoutDirection) {
    const layout: FrameLayout =
      current !== undefined
        ? { ...current, direction: next }
        : { ...starterLayout, direction: next };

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
        {stack !== undefined ? (
          <>
            <SpacingInput
              label="Gap"
              value={stack.gap}
              onCommit={(gap) => update(layer.id, { layout: { ...stack, gap } })}
            />
            <SpacingInput
              label="Padding"
              value={stack.padding}
              onCommit={(padding) => update(layer.id, { layout: { ...stack, padding } })}
            />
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
  nameRef: Ref<HTMLInputElement>;
  order: (direction: LayerOrder) => void;
  arrangement: ArrangeControlsProps | undefined;
  exportControls: ExportControlsProps;
  scene: Scene;
  layers: readonly Layer[];
  selection: ReadonlySet<LayerId>;
  nudge: NudgeSettings;
  duplicate: () => void;
  remove: () => void;
  setAbsolute: (layer: Layer, mode: PositionMode) => void;
  group: (() => void) | undefined;
  ungroup: (() => void) | undefined;
  wrap: ((mode: "frame" | "flex") => void) | undefined;
  removeFlex: (() => void) | undefined;
};

/** Right-side inspector showing actions and editable properties for the active selection. */
export function Inspector({
  nameRef,
  order,
  arrangement,
  exportControls,
  scene,
  layers,
  selection,
  nudge,
  duplicate,
  remove,
  setAbsolute,
  group,
  ungroup,
  wrap,
  removeFlex,
}: Details) {
  const first = layers[0];

  if (first === undefined) {
    const concealed = [...selection].some((id) => scene.byId.get(id)?.hidden === true);

    return (
      <aside className="right">
        <section>
          <h2>
            {selection.size > 0 ? (concealed ? "Hidden layer" : "Protected layer") : "Canvas"}
          </h2>
          <p>
            {selection.size > 0
              ? "Show or unlock this layer and its parents in Layers to edit it."
              : "Select a layer to edit its properties."}
          </p>
        </section>
        {selection.size === 0 ? <NudgeControls nudge={nudge} /> : null}
        <section>
          <h2>Shortcuts</h2>
          {[
            ["Select", "V"],
            ["Frame", "F"],
            ["Rectangle", "R"],
            ["Ellipse", "O"],
            ["Text", "T"],
            ["Pan", "Space"],
            ["Zoom in / out", "Z / Alt Z"],
            ["Zoom to fit", "Shift 1"],
            ["Zoom to selection", "Shift 2"],
            ["Duplicate", "⌘ / Ctrl D"],
            ["Rename layer", "⌘ / Ctrl R"],
            ["Collapse layers", "Alt / Option L"],
            ["Minimize interface", "Shift ."],
            ["Hide interface", "⌘ / Ctrl ."],
            ["Layer opacity", "0–9"],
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
  const border = first.border ?? { width: 0, color: "#202124" };
  const fillEnabled = first.fillEnabled !== false;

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
          <input
            ref={nameRef}
            key={first.name}
            className="wide"
            aria-label="Layer name"
            aria-keyshortcuts="Control+R Meta+R"
            defaultValue={first.name}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
              e.preventDefault();

              if (e.key === "Escape") e.currentTarget.value = first.name;
              e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const value = e.currentTarget.value;
              const name = value === first.name ? value : value.trim() || first.name;
              e.currentTarget.value = name;

              if (name !== first.name) update(id, { name });
            }}
          />
        ) : null}
        <div className="actions">
          <button title="Duplicate" aria-label="Duplicate" onClick={duplicate}>
            <Copy />
          </button>
          <button title="Delete" aria-label="Delete" onClick={remove}>
            <Trash2 />
          </button>
          {group !== undefined ? (
            <button title="Group" aria-label="Group" onClick={group}>
              <Group />
            </button>
          ) : null}
          {ungroup !== undefined ? (
            <button title="Ungroup" aria-label="Ungroup" onClick={ungroup}>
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
        {wrap !== undefined || removeFlex !== undefined ? (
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
            {removeFlex !== undefined ? (
              <button
                type="button"
                className="wrap-remove"
                title="Remove flex (Alt+Shift+A)"
                aria-keyshortcuts="Alt+Shift+A"
                onClick={removeFlex}
              >
                Remove flex
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
      {layers.length === 1 ? (
        <>
          <section>
            <h2>Layout</h2>
            <div className="fields">
              {inStack ? (
                <SelectField
                  label="Position"
                  value={inFlow ? "flow" : "absolute"}
                  options={positionOptions}
                  onChange={(mode) => setAbsolute(first, mode)}
                />
              ) : null}
              {inFlow ? null : (
                <>
                  <MetricInput label="X" field="x" layer={first} />
                  <MetricInput label="Y" field="y" layer={first} />
                </>
              )}
              {widthMode === "fixed" ? <MetricInput label="W" field="width" layer={first} /> : null}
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
              {kind === "Ellipse" || kind === "Text" || first.group === true ? null : (
                <MetricInput label="Radius" field="radius" layer={first} />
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
          <section>
            <div className="fill-head">
              <h2>{first.group === true ? "Appearance" : kind === "Text" ? "Color" : "Fill"}</h2>
              {isFrame ? (
                <button
                  type="button"
                  className="fill-toggle"
                  aria-label="Show fill"
                  aria-pressed={fillEnabled}
                  title="Show fill"
                  onClick={() => update(id, { fillEnabled: !fillEnabled })}
                >
                  {fillEnabled ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
                </button>
              ) : null}
            </div>
            <div className="fields">
              {first.group === true ? null : (
                <label className={"field" + (isFrame && !fillEnabled ? " fill-off" : "")}>
                  <input
                    type="color"
                    aria-label="Color"
                    value={first.fill}
                    onChange={(e) =>
                      update(
                        id,
                        isFrame && !fillEnabled
                          ? { fill: e.target.value, fillEnabled: true }
                          : { fill: e.target.value },
                      )
                    }
                  />
                  {first.fill.slice(1).toUpperCase()}
                </label>
              )}
              <OpacityInput layers={layers} selection={selection} />
            </div>
          </section>
          {kind !== "Text" && first.group !== true ? (
            <section>
              <h2>Border</h2>
              <div className="fields">
                <label className="field">
                  <input
                    type="color"
                    aria-label="Border color"
                    value={border.color}
                    onChange={(event) =>
                      update(id, {
                        border: { color: event.currentTarget.value, width: border.width || 1 },
                      })
                    }
                  />
                  {border.color.slice(1).toUpperCase()}
                </label>
                <SpacingInput
                  label="Border width"
                  value={border.width}
                  onCommit={(width) => update(id, { border: { ...border, width } })}
                />
              </div>
            </section>
          ) : null}
          {kind === "Text" ? <TypographyControls layer={first} /> : null}
          {selection.size === 1 ? <ExportControls {...exportControls} /> : null}
        </>
      ) : (
        <section>
          <h2>Opacity</h2>
          <OpacityInput layers={layers} selection={selection} />
        </section>
      )}
    </aside>
  );
}
