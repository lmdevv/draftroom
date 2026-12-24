import "./frame-controls.css";
import { useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Eye,
  EyeOff,
  Frame,
  Hand,
  Lock,
  LockOpen,
  MousePointer2,
  Pin as PinIcon,
  Square,
  Trash2,
  Type,
} from "lucide-react";
import type { LayerId, Layer, Patch, Sheet } from "@draftroom/core";
import { axis, flowAxis, type Scene } from "./geometry.ts";
import { session } from "./session.ts";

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

function update(id: LayerId, edit: Patch) {
  session.dispatch({ kind: "change", edits: new Map([[id, edit]]) });
}

type LayerProps = {
  scene: Scene;
  parent: LayerId | null;
  depth: number;
  selected: ReadonlySet<LayerId>;
  select: (layer: Layer, extend: boolean) => void;
};

export function Layers(props: LayerProps) {
  const { scene, parent, depth, selected, select } = props;
  const [folded, setFolded] = useState(new Set<LayerId>());

  return scene.children
    .get(parent)
    ?.toReversed()
    .map((layer) => {
      const { id, kind, hidden, locked } = layer;
      const Icon = icons[kind];
      const closed = folded.has(id);

      return (
        <div key={id}>
          <div
            className={"row" + (selected.has(id) ? " chosen" : "")}
            style={{ paddingLeft: depth * 14 + 5 }}
          >
            {scene.children.has(id) ? (
              <button
                aria-label={closed ? "Expand" : "Collapse"}
                onClick={() => {
                  const next = new Set(folded);

                  if (closed) next.delete(id);
                  else next.add(id);
                  setFolded(next);
                }}
              >
                {closed ? <ChevronRight /> : <ChevronDown />}
              </button>
            ) : (
              <span className="spacer" />
            )}
            <button
              className="item"
              aria-pressed={selected.has(id)}
              onClick={(e) => select(layer, e.shiftKey)}
              style={{ opacity: hidden ? 0.45 : 1 }}
            >
              <Icon />
              <span>{layer.name}</span>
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
          {closed ? null : <Layers {...props} parent={id} depth={depth + 1} />}
        </div>
      );
    });
}

type Metric = "x" | "y" | "width" | "height" | "rotation" | "radius" | "fontSize" | "opacity";

type FrameLayout = NonNullable<Layer["layout"]>;

type LayoutDirection = FrameLayout["direction"];

type LayoutAlign = FrameLayout["align"];

type LayoutJustify = FrameLayout["justify"];

type FrameOverflow = NonNullable<Layer["overflow"]>;

type LayerPins = NonNullable<Layer["pins"]>;

type Pin = LayerPins["horizontal"];

type PositionMode = "flow" | "absolute";

type Choice<T extends string> = { readonly value: T; readonly label: string };

const defaultPins: LayerPins = { horizontal: "start", vertical: "start" };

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

function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly Choice<T>[];
  onChange: (next: T) => void;
}) {
  return (
    <label className="field frame-select">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          const picked = options.find((option) => option.value === e.currentTarget.value);

          if (picked !== undefined && picked.value !== value) onChange(picked.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SpacingInput({
  label,
  value,
  onCommit,
}: {
  label: "Gap" | "Padding";
  value: number;
  onCommit: (next: number) => void;
}) {
  const formatted = Number(value.toFixed(2));

  return (
    <label className="field">
      <span>{label}</span>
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

function MetricInput({ label, field, layer }: { label: string; field: Metric; layer: Layer }) {
  const percent = field === "opacity";
  const value = layer[field] * (percent ? 100 : 1);

  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        aria-label={field}
        key={value}
        defaultValue={Number(value.toFixed(2))}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber;

          if (!Number.isFinite(next) || next === Number(value.toFixed(2))) {
            e.currentTarget.value = String(value);

            return;
          }

          const result = percent
            ? Math.max(0, Math.min(100, next)) / 100
            : field === "width" || field === "height" || field === "fontSize"
              ? Math.max(1, next)
              : field === "radius"
                ? Math.max(0, next)
                : next;

          e.currentTarget.value = String(percent ? result * 100 : result);

          if (result !== layer[field]) update(layer.id, { [field]: result });
        }}
      />
      {percent ? "%" : null}
    </label>
  );
}

export function editable(nodes: readonly Layer[], selected: ReadonlySet<LayerId>) {
  const blocked = new Set<LayerId>();
  const result: Layer[] = [];

  for (const layer of nodes) {
    if (layer.locked || (layer.parent !== null && blocked.has(layer.parent))) {
      blocked.add(layer.id);
      continue;
    }

    if (selected.has(layer.id)) {
      blocked.add(layer.id);
      result.push(layer);
    }
  }

  return result;
}

type Details = {
  doc: Sheet;
  selection: ReadonlySet<LayerId>;
  duplicate: () => void;
  remove: () => void;
  setAbsolute: (layer: Layer, mode: PositionMode) => void;
};

export function Inspector({ doc, selection, duplicate, remove, setAbsolute }: Details) {
  const layers = editable(doc.layers, selection);
  const first = layers[0];

  if (first === undefined)
    return (
      <aside className="right">
        <section>
          <h2>{selection.size > 0 ? "Locked layer" : "Canvas"}</h2>
          <p>
            {selection.size > 0
              ? "Unlock this layer in the Layers panel to edit it."
              : "Select a layer to edit its properties."}
          </p>
        </section>
        <section>
          <h2>Shortcuts</h2>
          {[
            ["Select", "V"],
            ["Frame", "F"],
            ["Rectangle", "R"],
            ["Ellipse", "O"],
            ["Text", "T"],
            ["Pan", "Space"],
            ["Zoom to fit", "Shift 1"],
            ["Duplicate", "⌘ / Ctrl D"],
          ].map(([label, key]) => (
            <div className="shortcut" key={label}>
              {label}
              <kbd>{key}</kbd>
            </div>
          ))}
        </section>
      </aside>
    );
  const { id, kind } = first;
  const Icon = icons[kind];

  const parent =
    first.parent === null ? undefined : doc.layers.find((layer) => layer.id === first.parent);

  const inStack = axis(parent) !== undefined;
  const inFlow = flowAxis(parent, first) !== undefined;
  const pins = first.pins ?? defaultPins;

  return (
    <aside className="right" key={id}>
      <section>
        <h2>
          <Icon size={15} />
          {layers.length === 1 ? kind : String(layers.length) + " layers"}
        </h2>
        {layers.length === 1 ? (
          <input
            className="wide"
            aria-label="Layer name"
            defaultValue={first.name}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const name = e.currentTarget.value.trim() || first.kind;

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
          {layers.length === 1 ? (
            <>
              <button
                aria-label="Bring to front"
                title="Bring to front"
                onClick={() => session.dispatch({ kind: "order", id, direction: "front" })}
              >
                <ArrowUpToLine />
              </button>
              <button
                aria-label="Send to back"
                title="Send to back"
                onClick={() => session.dispatch({ kind: "order", id, direction: "back" })}
              >
                <ArrowDownToLine />
              </button>
            </>
          ) : null}
        </div>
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
              <MetricInput label="W" field="width" layer={first} />
              <MetricInput label="H" field="height" layer={first} />
              <MetricInput label="°" field="rotation" layer={first} />
              {kind === "Ellipse" ? null : (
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
          {kind === "Frame" ? <FrameControls layer={first} /> : null}
          <section>
            <h2>{kind === "Text" ? "Color" : "Fill"}</h2>
            <div className="fields">
              <label className="field">
                <input
                  type="color"
                  aria-label="Color"
                  value={first.fill}
                  onChange={(e) => update(id, { fill: e.target.value })}
                />
                {first.fill.slice(1).toUpperCase()}
              </label>
              <MetricInput label="α" field="opacity" layer={first} />
            </div>
          </section>
          {kind === "Text" ? (
            <section>
              <h2>Typography</h2>
              <textarea
                aria-label="Text content"
                key={first.text}
                defaultValue={first.text}
                onBlur={(e) => {
                  const text = e.currentTarget.value;

                  if (text !== first.text) update(id, { text });
                }}
              />
              <div className="fields">
                <MetricInput field="fontSize" label="Size" layer={first} />
                <button
                  className="field"
                  aria-pressed={first.bold}
                  onClick={() => update(id, { bold: !first.bold })}
                >
                  Bold
                </button>
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </aside>
  );
}
