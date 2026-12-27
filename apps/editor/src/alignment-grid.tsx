import "./alignment-grid.css";
import { useId, type ReactElement } from "react";
import {
  isBaselineAlign,
  setLayoutAlign,
  type BasicAlign,
  type FrameLayout,
} from "@draftroom/core";
import type { Layer } from "@draftroom/core";
import { editLayers, shared } from "./inspector-selection.ts";

type Stack = Extract<FrameLayout, { readonly direction: "row" | "column" }>;

type Cell = { readonly across: BasicAlign; readonly down: BasicAlign; readonly label: string };

const cells: readonly Cell[] = [
  { across: "start", down: "start", label: "Top left" },
  { across: "center", down: "start", label: "Top center" },
  { across: "end", down: "start", label: "Top right" },
  { across: "start", down: "center", label: "Middle left" },
  { across: "center", down: "center", label: "Middle center" },
  { across: "end", down: "center", label: "Middle right" },
  { across: "start", down: "end", label: "Bottom left" },
  { across: "center", down: "end", label: "Bottom center" },
  { across: "end", down: "end", label: "Bottom right" },
];

const isSpread = (stack: Stack) => stack.justify === "space-between";

/** The side of the cell along the stack, and the side across it. */
const sides = (stack: Stack, cell: Cell) =>
  stack.direction === "row"
    ? { main: cell.across, cross: cell.down }
    : { main: cell.down, cross: cell.across };

/** The children sit in this cell, or one of them does when they are spread out. */
function holds(stack: Stack, cell: Cell) {
  const { main, cross } = sides(stack, cell);
  const align = isBaselineAlign(stack.align) ? "start" : stack.align;

  return align === cross && (isSpread(stack) || stack.justify === main);
}

/** A spread stack keeps its spacing, so a cell only moves it across. */
function place(stack: Stack, cell: Cell): FrameLayout {
  const { main, cross } = sides(stack, cell);
  const placed = isSpread(stack) ? stack : { ...stack, justify: main };

  return setLayoutAlign(placed, cross) ?? placed;
}

const spread = (stack: Stack, cell: Cell): FrameLayout => ({
  ...stack,
  justify: isSpread(stack) ? sides(stack, cell).main : "space-between",
});

function edit(layers: readonly Layer[], change: (stack: Stack) => FrameLayout) {
  editLayers(layers, ({ layout }) =>
    layout?.direction === "row" || layout?.direction === "column" ? { layout: change(layout) } : {},
  );
}

/** Nine cells that place the children of a stack. A double-click spreads them out. */
export function AlignmentGrid({
  layers,
  stackOf,
}: {
  readonly layers: readonly Layer[];
  readonly stackOf: (layer: Layer) => Stack | undefined;
}): ReactElement {
  const name = useId();

  const every = (test: (stack: Stack) => boolean) =>
    shared(layers, (layer) => {
      const stack = stackOf(layer);

      return stack !== undefined && test(stack);
    }) === true;

  const spreadOut = every(isSpread);
  const direction = shared(layers, (layer) => stackOf(layer)?.direction);

  return (
    <fieldset
      className="alignment-grid"
      data-direction={direction}
      title="Double-click for space between"
    >
      <legend>Alignment</legend>
      {cells.map((cell) => {
        const held = every((stack) => holds(stack, cell));

        return (
          <label key={cell.label} data-held={held}>
            <input
              type="radio"
              name={name}
              aria-label={cell.label}
              checked={
                held && (!spreadOut || (direction === "row" ? cell.across : cell.down) === "center")
              }
              onChange={() => edit(layers, (stack) => place(stack, cell))}
              onDoubleClick={() => edit(layers, (stack) => spread(stack, cell))}
            />
            <span aria-hidden="true" />
          </label>
        );
      })}
    </fieldset>
  );
}
