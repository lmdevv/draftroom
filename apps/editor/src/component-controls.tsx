import { Predicate } from "effect";
import { useState, type ReactNode } from "react";
import {
  Component,
  Hexagon,
  ArrowUpRight,
  Unlink,
  RotateCcw,
  Plus,
  SquareDashed,
} from "lucide-react";
import {
  canBeContentSlot,
  canResetContentSlots,
  ComponentPropId,
  enclosingInstanceOf,
  LayerId,
  indexBranches,
  instanceStructure,
  isInstanceContentSlot,
  isInstanceModified,
  nextContentSlotName,
  variantValue,
  type Layer,
  type ComponentCommand,
  type DesignFile,
  type SlotOverrides,
} from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { nextArtboardX } from "./artboard.ts";
import { SelectField } from "./inspector-fields.tsx";
import { session } from "./session.ts";
import "./component-controls.css";

type Run = (command: ComponentCommand) => void;

type Controls = {
  design: DesignFile;
  scene: Scene;
  layer: Layer | undefined;
  focusLayer: (id: LayerId) => void;
};

function fieldText(data: FormData, key: string) {
  const value = data.get(key);

  return Predicate.isString(value) ? value : "";
}

function Field({
  label,
  value,
  save,
}: {
  label: string;
  value: string;
  save: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        key={value}
        aria-label={label}
        defaultValue={value}
        onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.value = value;

          if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
        }}
        onBlur={(event) => {
          const next = event.currentTarget.value;
          event.currentTarget.value = value;

          if (next !== value) save(next);
        }}
      />
    </label>
  );
}

function Definitions({
  main,
  frame,
  branch,
  run,
}: {
  main: Layer;
  frame: Layer;
  branch: readonly Layer[];
  run: Run;
}) {
  const [kind, setKind] = useState<"text" | "boolean">("text");
  const [axis, setAxis] = useState("State");
  const props = main.componentProps ?? [];
  const known = props.find((prop) => prop.kind === "variant" && prop.name === axis);

  const slots = branch.filter(
    (node) => node.id !== main.id && (kind === "boolean" || node.kind === "Text"),
  );

  return (
    <>
      {props.map((prop) => (
        <div key={prop.id} className="component-property">
          {frame === main ? (
            <Field
              label={prop.kind === "variant" ? "Axis name" : "Property name"}
              value={prop.name}
              save={(name) =>
                run({ kind: "property", id: main.id, property: { ...prop, name: name.trim() } })
              }
            />
          ) : null}
          {prop.kind === "variant" ? (
            <Field
              label={prop.name}
              value={variantValue(frame, prop)}
              save={(value) =>
                run({ kind: "option", id: frame.id, axis: prop.id, value: value.trim() })
              }
            />
          ) : frame === main ? (
            <SelectField
              label={prop.kind === "text" ? "Text layer" : "Visibility layer"}
              value={prop.slot}
              options={branch.flatMap((item) =>
                item.id !== main.id && (prop.kind === "boolean" || item.kind === "Text")
                  ? [{ value: item.id, label: item.name }]
                  : [],
              )}
              onChange={(slot) =>
                run({ kind: "property", id: main.id, property: { ...prop, slot } })
              }
            />
          ) : null}
        </div>
      ))}
      <details>
        <summary>Add variant</summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            run({
              kind: "variant",
              source: frame.id,
              id: LayerId.make(crypto.randomUUID()),
              axis,
              defaultValue: fieldText(data, "default"),
              option: fieldText(data, "option"),
            });
          }}
        >
          <label className="field">
            <span>Axis</span>
            <input
              aria-label="Variant axis"
              required
              value={axis}
              onChange={(event) => setAxis(event.currentTarget.value)}
            />
          </label>
          {!known ? (
            <label className="field">
              <span>Default</span>
              <input required aria-label="Default option" name="default" defaultValue="Default" />
            </label>
          ) : null}
          <label className="field">
            <span>Option</span>
            <input required aria-label="New option" name="option" placeholder="Hover" />
          </label>
          <button type="submit">
            <Plus />
            Create variant
          </button>
        </form>
      </details>
      {frame === main ? (
        <details>
          <summary>Add property</summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const slot = slots.find((node) => node.id === data.get("slot"));

              if (slot)
                run({
                  kind: "property",
                  id: main.id,
                  property: {
                    id: ComponentPropId.make(crypto.randomUUID()),
                    kind,
                    slot: slot.id,
                    name: fieldText(data, "name").trim(),
                  },
                });
            }}
          >
            <SelectField
              label="Property type"
              options={[
                { value: "text", label: "Text" },
                { value: "boolean", label: "Visibility" },
              ]}
              value={kind}
              onChange={setKind}
            />
            <label className="field frame-select">
              <span>Layer</span>
              <select aria-label="Property layer" name="slot" required>
                {slots.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    {slot.name}
                  </option>
                ))}
              </select>
            </label>
            <input
              required
              name="name"
              aria-label="New property name"
              className="wide"
              placeholder="Property name"
            />
            {slots.length === 0 ? <small>Add a matching layer to this frame first.</small> : null}
            <button type="submit" disabled={slots.length === 0}>
              <Plus />
              Create property
            </button>
          </form>
        </details>
      ) : null}
    </>
  );
}

/** Whether `edits` overrides the width value, width sizing rule, or a width/limit token binding. */
export function hasWidthOverride(edits: SlotOverrides | undefined): boolean {
  return (
    edits !== undefined &&
    (edits.width !== undefined ||
      edits.widthSizing !== undefined ||
      edits.numberBindings?.width !== undefined ||
      edits.tokenBindings?.width !== undefined ||
      edits.tokenBindings?.minWidth !== undefined ||
      edits.tokenBindings?.maxWidth !== undefined)
  );
}

/** Whether `edits` overrides the height value, height sizing rule, or a height variable binding. */
export function hasHeightOverride(edits: SlotOverrides | undefined): boolean {
  return (
    edits !== undefined &&
    (edits.height !== undefined ||
      edits.heightSizing !== undefined ||
      edits.numberBindings?.height !== undefined)
  );
}

const keys: readonly (keyof SlotOverrides)[] = [
  "text",
  "fill",
  "hidden",
  "typography",
  "opacity",
  "border",
  "radius",
  "outline",
  "shadows",
  "filters",
  "layout",
  "exports",
];

const resetLabels: Partial<Record<keyof SlotOverrides, string>> = {
  hidden: "visibility",
};

function Instance({
  design,
  main,
  root,
  layer,
  frames,
  branch,
  run,
  focusLayer,
}: {
  design: DesignFile;
  main: Layer;
  root: Layer;
  layer: Layer;
  frames: readonly Layer[];
  branch: readonly Layer[];
  run: Run;
  focusLayer: Controls["focusLayer"];
}) {
  const id = root.id;
  const props = main.componentProps ?? [];
  const axes = props.filter((prop) => prop.kind === "variant");
  const controls: ReactNode[] = [];
  const structural = instanceStructure(branch);
  const slotTarget = layer === root ? undefined : isInstanceContentSlot(layer) ? layer.id : null;

  const showResetSlots = slotTarget !== null && canResetContentSlots(design, root.id, slotTarget);

  if (layer === root)
    for (const prop of props) {
      if (prop.kind === "variant") {
        const options = Array.from(
          new Set(frames.map((frame) => variantValue(frame, prop))),
          (value) => ({ value, label: value }),
        );

        controls.push(
          <SelectField
            key={prop.id}
            label={prop.name}
            options={options}
            value={variantValue(root, prop)}
            onChange={(value) => {
              const choices = frames.filter((frame) => variantValue(frame, prop) === value);

              const match =
                choices.find((frame) =>
                  axes.every(
                    (other) =>
                      other === prop || variantValue(frame, other) === variantValue(root, other),
                  ),
                ) ?? choices[0];

              if (match) run({ kind: "switch", id, frame: match.id });
            }}
          />,
        );
        continue;
      }

      const target = structural.find((node) => node.sourceNodeId === prop.slot);

      if (!target) continue;
      const slot = prop.slot;
      controls.push(
        prop.kind === "text" ? (
          <Field
            key={prop.id}
            label={prop.name}
            value={target.text}
            save={(text) => run({ kind: "override", id, slot, value: { text } })}
          />
        ) : (
          <label key={prop.id} className="canvas-option">
            <input
              type="checkbox"
              checked={!target.hidden}
              onChange={(event) =>
                run({ kind: "override", id, slot, value: { hidden: !event.currentTarget.checked } })
              }
            />
            {prop.name}
          </label>
        ),
      );
    }

  return (
    <>
      <h2 className="instance-heading">
        <Hexagon className="instance-icon" /> {root === layer ? "Instance" : "Instance layer"}
      </h2>
      <button onClick={() => focusLayer(main.id)} title={main.name}>
        <ArrowUpRight />
        Go to main component
      </button>
      {controls}
      {(layer === root ? structural : [layer]).map((node) => {
        const slot = node.sourceNodeId ?? main.id;
        const edits = root.overrides?.[slot];
        const widthSet = hasWidthOverride(edits);
        const heightSet = hasHeightOverride(edits);

        return (
          <span key={node.id} style={{ display: "contents" }}>
            {widthSet && heightSet ? (
              <button
                className="component-reset"
                onClick={() =>
                  run({
                    kind: "resetSlots",
                    id,
                    slots: [slot],
                    keys: ["width", "widthSizing", "height", "heightSizing"],
                  })
                }
              >
                <RotateCcw />
                Reset size
                <small>{node.name}</small>
              </button>
            ) : null}
            {widthSet ? (
              <button
                className="component-reset"
                onClick={() =>
                  run({
                    kind: "resetSlots",
                    id,
                    slots: [slot],
                    keys: ["width", "widthSizing"],
                  })
                }
              >
                <RotateCcw />
                Reset width
                <small>{node.name}</small>
              </button>
            ) : null}
            {heightSet ? (
              <button
                className="component-reset"
                onClick={() =>
                  run({
                    kind: "resetSlots",
                    id,
                    slots: [slot],
                    keys: ["height", "heightSizing"],
                  })
                }
              >
                <RotateCcw />
                Reset height
                <small>{node.name}</small>
              </button>
            ) : null}
            {keys.map((key) =>
              edits?.[key] === undefined ? null : (
                <button
                  key={node.id + key}
                  className="component-reset"
                  onClick={() => run({ kind: "reset", id, field: { slot, key } })}
                >
                  <RotateCcw />
                  Reset {resetLabels[key] ?? key}
                  <small>{node.name}</small>
                </button>
              ),
            )}
          </span>
        );
      })}
      {showResetSlots ? (
        <button
          onClick={() =>
            run({
              kind: "resetContentSlots",
              id,
              ...(slotTarget !== undefined && { slotLayerId: slotTarget }),
            })
          }
        >
          <RotateCcw />
          Reset slots
        </button>
      ) : null}
      <button disabled={!isInstanceModified(root)} onClick={() => run({ kind: "reset", id })}>
        Reset all overrides
      </button>
    </>
  );
}

/** Header row at the top of the inspector for a selected component instance. */
export function InstanceInspectorHeader({
  main,
  root,
}: {
  readonly main: Layer;
  readonly root: Layer;
}): ReactNode {
  const modified = isInstanceModified(root);

  return (
    <section className="instance-inspector-header" aria-label="Component instance">
      <div className="instance-header-row">
        <span className="instance-header-title" title={main.name}>
          <Hexagon aria-hidden="true" className="instance-icon" />
          <span>{main.name}</span>
        </span>
        <div className="instance-header-actions">
          <button
            type="button"
            aria-label="Detach instance"
            title="Detach instance"
            onClick={() => session.component({ kind: "detach", id: root.id })}
          >
            <Unlink aria-hidden="true" />
          </button>
          {modified ? (
            <button
              type="button"
              aria-label="Reset instance"
              title="Reset instance"
              onClick={() => session.component({ kind: "reset", id: root.id })}
            >
              <RotateCcw aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** Components use the same selection, command history and ordinary style fields as other layers. */
export function ComponentControls({ design, scene, layer, focusLayer }: Controls): ReactNode {
  const [error, setError] = useState<string>();

  if (layer === undefined || layer.group === true) return null;

  if (layer.kind !== "Frame" && !layer.sourceNodeId) return null;
  const all = design.pages.flatMap((page) => page.layers);
  const mains = all.filter((node) => node.componentId !== undefined);
  const root = enclosingInstanceOf(scene.byId, layer);
  const slotOwner = canBeContentSlot(scene.byId, layer);
  const component = root?.instanceOf ?? layer.componentId ?? layer.variantOf;
  const main = mains.find((node) => node.componentId === component);

  function run(command: ComponentCommand) {
    const message = session.component(command);
    setError(message);

    if (message === undefined && command.kind === "promote" && layer !== undefined)
      session.reportNotice("Created component " + layer.name + ".");

    if (message === undefined && (command.kind === "instantiate" || command.kind === "variant"))
      focusLayer(command.id);
  }

  function insert(item: Layer, parent: Layer | null) {
    run({
      kind: "instantiate",
      id: LayerId.make(crypto.randomUUID()),
      source: item.id,
      parent: parent?.id ?? null,
      x: parent ? 0 : nextArtboardX(scene.byId.values()),
      y: parent ? 0 : item.y,
    });
  }

  const lookup = indexBranches(design);

  return (
    <section className="component-controls components-selection" aria-label="Selected component">
      {root && main ? (
        <Instance
          design={design}
          main={main}
          root={root}
          layer={layer}
          frames={[main, ...all.filter((frame) => frame.variantOf === main.componentId)]}
          branch={lookup(root.id) ?? []}
          run={run}
          focusLayer={focusLayer}
        />
      ) : main ? (
        <>
          <h2>
            <Component />
            {layer.variantOf ? "Variant" : "Main component"}
          </h2>
          <button className="component-primary" onClick={() => insert(layer, null)}>
            <Hexagon />
            Create instance
          </button>
          {layer.variantOf ? (
            <button onClick={() => focusLayer(main.id)}>
              <ArrowUpRight />
              Go to main component
            </button>
          ) : null}
          <Definitions main={main} frame={layer} branch={lookup(main.id) ?? []} run={run} />
        </>
      ) : (
        <>
          {slotOwner !== undefined ? (
            layer.contentSlot !== undefined ? (
              <>
                <h2>
                  <SquareDashed />
                  Content slot
                </h2>
                <Field
                  label="Slot name"
                  value={layer.contentSlot}
                  save={(name) => run({ kind: "setContentSlot", id: layer.id, name: name.trim() })}
                />
                <button onClick={() => run({ kind: "setContentSlot", id: layer.id, name: null })}>
                  Stop using as slot
                </button>
              </>
            ) : (
              <button
                onClick={() =>
                  run({
                    kind: "setContentSlot",
                    id: layer.id,
                    name: nextContentSlotName(design, slotOwner, layer.name),
                  })
                }
              >
                <SquareDashed />
                Use as slot
              </button>
            )
          ) : null}
          <button
            className="component-primary"
            onClick={() => run({ kind: "promote", id: layer.id })}
          >
            <Component />
            Create component
          </button>
        </>
      )}
      {error !== undefined ? <p role="alert">{error}</p> : null}
    </section>
  );
}
