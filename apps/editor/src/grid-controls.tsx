import { cssGap, GridAutoTracks, GridPlacement, GridTracks, type Layer } from "@draftroom/core";
import { Schema, Struct } from "effect";
import { useState } from "react";
import { NumberField, SelectField, update, type Choice } from "./inspector-fields.tsx";
import "./grid-controls.css";

type GridLayout = Extract<NonNullable<Layer["layout"]>, { direction: "grid" }>;

type Definition = GridLayout["grid"];

const flows: readonly Choice<Definition["autoFlow"]>[] = [
  { value: "row", label: "Rows" },
  { value: "column", label: "Columns" },
  { value: "dense", label: "Dense rows" },
  { value: "column dense", label: "Dense columns" },
];

const inputs = {
  track: { schema: GridTracks, hint: "Use tracks such as 80px 1fr or repeat(3, 1fr)." },
  implicit: { schema: GridAutoTracks, hint: "Use one or more sizes such as 80px auto." },
  placement: { schema: GridPlacement, hint: "Use auto, span 2 or 1 / 3." },
};

function GridField({
  label,
  value,
  kind = "track",
  commit,
}: {
  label: string;
  value: string;
  kind?: keyof typeof inputs;
  commit: (next: string) => void;
}) {
  const [invalid, setInvalid] = useState(false);

  const { schema, hint } = inputs[kind];

  return (
    <div className="grid-input">
      <label>
        <span>{label}</span>
        <textarea
          rows={1}
          defaultValue={value}
          key={value}
          className="wide"
          aria-label={label}
          title={hint}
          spellCheck={false}
          onChange={() => setInvalid(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") event.currentTarget.value = value;

            if (event.key === "Escape" || event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          onBlur={(event) => {
            const input = event.currentTarget;
            const next = input.value.trim().replace(/\s+/g, " ");
            input.value = value;

            if (next === value) return;

            if (!Schema.is(schema)(next)) {
              setInvalid(true);

              return;
            }

            commit(next);
          }}
        />
      </label>
      {invalid ? <small role="alert">Kept the previous value. {hint}</small> : null}
    </div>
  );
}

/** Edit CSS tracks without rewriting the frame's inactive wrap settings. */
export function GridControls({
  layer,
  layout,
  packing,
}: {
  layer: Layer;
  layout: GridLayout;
  packing: readonly Choice<NonNullable<Definition["packColumns"]>>[];
}) {
  const { grid } = layout;

  const change = (patch: Partial<Definition>) =>
    update(layer.id, { layout: { ...layout, grid: { ...grid, ...patch } } });

  return (
    <>
      <GridField
        label="Grid columns"
        value={grid.columns}
        commit={(columns) => change({ columns })}
      />
      <GridField label="Grid rows" value={grid.rows} commit={(rows) => change({ rows })} />
      <SelectField
        label="Auto flow"
        options={flows}
        value={grid.autoFlow === "row dense" ? "dense" : grid.autoFlow}
        onChange={(autoFlow) => change({ autoFlow })}
      />
      <details className="grid-implicit">
        <summary>Implicit tracks</summary>
        <GridField
          kind="implicit"
          label="Auto columns"
          value={grid.autoColumns ?? "auto"}
          commit={(autoColumns) => change({ autoColumns })}
        />
        <GridField
          kind="implicit"
          label="Auto rows"
          value={grid.autoRows ?? "auto"}
          commit={(autoRows) => change({ autoRows })}
        />
      </details>
      <div className="grid-spacing">
        <NumberField
          label="Column gap"
          value={cssGap(layout.gap)}
          onCommit={(gap) => update(layer.id, { layout: { ...layout, gap } })}
        />
        <NumberField
          label="Row gap"
          value={cssGap(grid.rowGap)}
          onCommit={(rowGap) => change({ rowGap })}
        />
      </div>
      <SelectField
        label="Pack columns"
        options={packing}
        value={grid.packColumns ?? "stretch"}
        onChange={(packColumns) => change({ packColumns })}
      />
      <SelectField
        label="Pack rows"
        options={packing}
        value={grid.packRows ?? "stretch"}
        onChange={(packRows) => change({ packRows })}
      />
      <NumberField
        label="Padding"
        value={layout.padding}
        onCommit={(padding) =>
          update(layer.id, { layout: { ...Struct.omit(layout, ["paddingSides"]), padding } })
        }
      />
    </>
  );
}

/** Placement stays on the child while an absolute override takes it out of flow. */
export function GridCellControls({ layer }: { layer: Layer }) {
  const cell = layer.gridCell ?? { column: "auto", row: "auto" };

  return (
    <>
      <GridField
        kind="placement"
        label="Grid column"
        value={cell.column}
        commit={(column) => update(layer.id, { gridCell: { ...cell, column } })}
      />
      <GridField
        kind="placement"
        label="Grid row"
        value={cell.row}
        commit={(row) => update(layer.id, { gridCell: { ...cell, row } })}
      />
      <small className="grid-hint">Use auto, span 2 or lines like 1 / 3.</small>
    </>
  );
}
