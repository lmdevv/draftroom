import { Match } from "effect";
import { flowAxis } from "./layer-style.ts";
import type { Layer, LayerId } from "./model.ts";
import { parentContentBox } from "./resize.ts";
import { axisFields, constrained } from "./stretch.ts";

/** The box of a layer in the coordinates of its parent. */
export type Box = Pick<Layer, "x" | "y" | "width" | "height">;

const across = { horizontal: "vertical", vertical: "horizontal" } as const;

type Axis = (typeof axisFields)[keyof typeof axisFields];

/** The space before the content when `free` pixels are left over. */
const leadOf = Match.type<string>().pipe(
  Match.when("end", () => (free: number) => free),
  Match.when("center", () => (free: number) => free / 2),
  Match.orElse(() => () => 0),
);

function childBoxes(
  parent: Layer,
  size: Pick<Layer, "width" | "height">,
  children: readonly Layer[],
): ReadonlyMap<LayerId, Box> {
  const { layout } = parent;
  const boxes = new Map<LayerId, Box>();

  if (layout === undefined || layout.direction === "free") return boxes;
  const content = parentContentBox({ ...parent, ...size }, true);
  const corner = { x: layout.paddingSides?.left ?? layout.padding, y: layout.padding };

  if (layout.direction === "grid") {
    // Tracks need a browser, so a grid only tells where its content starts.
    for (const { id, width, height } of children) boxes.set(id, { ...corner, width, height });

    return boxes;
  }

  const main = layout.direction === "row" ? "horizontal" : "vertical";
  const along = axisFields[main];
  const other = axisFields[across[main]];

  const relative = (layer: Layer, { length, sizing }: Axis) => {
    const rule = layer[sizing];

    return rule?.mode === "relative"
      ? constrained((content[length] * rule.percent) / 100, rule)
      : layer[length];
  };

  const grows = (layer: Layer) => layer[along.sizing]?.mode === "fill";
  const fixed = children.filter((layer) => !grows(layer));
  const gaps = layout.gap * Math.max(0, children.length - 1);
  const used = fixed.reduce((sum, layer) => sum + relative(layer, along), gaps);
  const share = Math.max(0, content[along.length] - used) / (children.length - fixed.length || 1);
  const lengthOf = (layer: Layer) => (grows(layer) ? share : relative(layer, along));
  const free = fixed.length < children.length ? 0 : content[along.length] - used;
  const between = layout.justify === "space-between";
  const step = between ? Math.max(0, free) / Math.max(1, children.length - 1) : 0;
  let cursor = corner[along.origin] + leadOf(layout.justify)(free);

  for (const layer of children) {
    const length = lengthOf(layer);
    const fills = layer[other.sizing]?.mode === "fill";
    const breadth = fills ? content[other.length] : relative(layer, other);
    const start = corner[other.origin] + leadOf(layout.align)(content[other.length] - breadth);

    boxes.set(
      layer.id,
      main === "horizontal"
        ? { x: cursor, y: start, width: length, height: breadth }
        : { x: start, y: cursor, width: breadth, height: length },
    );

    cursor += length + layout.gap + step;
  }

  return boxes;
}

/**
 * Work out where stacks put their children, from the saved sizes alone.
 *
 * Everyone in a shared room has to reach the same result, so this cannot ask a browser. It is exact
 * for one line of layers with saved, filling or relative sizes. A line that wraps counts as one line.
 *
 * @param layers - The layers of one page, parents and siblings in order.
 * @returns The box of a layer. A layer outside the flow of a stack has its saved box.
 */
export function stackBoxes(layers: readonly Layer[]): (layer: Layer) => Box {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const flowing = new Map<LayerId, Layer[]>();
  const known = new Map<LayerId, ReadonlyMap<LayerId, Box>>();

  for (const layer of layers) {
    if (layer.parent === null || layer.hidden) continue;
    const parent = byId.get(layer.parent);

    if (parent === undefined || flowAxis(parent, layer) === undefined) continue;
    const siblings = flowing.get(parent.id);

    if (siblings === undefined) flowing.set(parent.id, [layer]);
    else siblings.push(layer);
  }

  const boxOf = (layer: Layer): Box => {
    // A layer that changed since, because it moved to another place, says itself where it is.
    if (layer.parent === null || byId.get(layer.id) !== layer) return layer;
    const parent = byId.get(layer.parent);

    if (parent === undefined || flowAxis(parent, layer) === undefined) return layer;
    let boxes = known.get(parent.id);

    if (boxes === undefined) {
      boxes = childBoxes(parent, boxOf(parent), flowing.get(parent.id) ?? []);
      known.set(parent.id, boxes);
    }

    return boxes.get(layer.id) ?? layer;
  };

  return boxOf;
}
