import type { Layer, WebSnapshotRect } from "@draftroom/core";
import { round } from "@draftroom/page-snapshot";
import type { LayoutNote } from "./snapshot-lines.ts";

const sides = ["top", "right", "bottom", "left"] as const;

/** Box of a child with the room that its margins take in the layout. */
export function withMargins(rect: WebSnapshotRect, note: LayoutNote | undefined): WebSnapshotRect {
  if (note?.margins === undefined) return rect;
  const { top = 0, right = 0, bottom = 0, left = 0 } = note.margins;

  return {
    x: round(rect.x - left),
    y: round(rect.y - top),
    width: Math.max(0, round(rect.width + left + right)),
    height: Math.max(0, round(rect.height + top + bottom)),
  };
}

const fill = { mode: "fill", min: null, max: null } as const;

/** Give a layer in a layout the margins and the size that its place needs. */
export function withLayoutNote(layer: Layer, note: LayoutNote | undefined): Layer {
  if (note === undefined) return layer;

  const margins = sides.flatMap((side): readonly (readonly [string, string])[] => {
    const margin = note.margins?.[side] ?? 0;

    return Math.abs(margin) > 0.1 ? [["margin-" + side, String(round(margin)) + "px"]] : [];
  });

  const styles = {
    ...layer.otherStyles,
    ...Object.fromEntries(margins),
    ...(note.pinned === true && { "align-self": "flex-start" }),
  };

  return {
    ...layer,
    ...(Object.keys(styles).length > 0 && { otherStyles: styles }),
    ...(note.fills === true && { widthSizing: fill, heightSizing: fill }),
  };
}

/** Give the grid of a table the tracks that pasted tables have, so a longer text makes room. */
export function withTracks(layer: Layer, note: LayoutNote | undefined): Layer {
  if (note?.tracks === undefined || layer.layout?.grid === undefined) return layer;
  const { columns, rows } = note.tracks;

  return {
    ...layer,
    heightSizing: { mode: "hug", min: null, max: null },
    layout: { ...layer.layout, grid: { ...layer.layout.grid, columns, rows } },
  };
}
