import { Result, Schema } from "effect";
import type { Layer } from "@draftroom/core";
import { enclosingBox } from "./hierarchy.ts";

export type ArtboardSpec = Pick<Layer, "name" | "width" | "height">;

type PresetGroup = {
  readonly name: string;
  readonly presets: readonly ArtboardSpec[];
};

// Paper sizes use 96 pixels per inch, as CSS does.
export const artboardGroups: readonly PresetGroup[] = [
  {
    name: "Desktop",
    presets: [
      { name: "Desktop", width: 1440, height: 900 },
      { name: "Laptop", width: 1280, height: 800 },
    ],
  },
  {
    name: "Tablet",
    presets: [
      { name: "Portrait tablet", width: 768, height: 1024 },
      { name: "Landscape tablet", width: 1024, height: 768 },
    ],
  },
  {
    name: "Mobile",
    presets: [
      { name: "Phone", width: 390, height: 844 },
      { name: "Compact phone", width: 375, height: 667 },
    ],
  },
  {
    name: "Social",
    presets: [
      { name: "Square post", width: 1080, height: 1080 },
      { name: "YouTube thumbnail", width: 1280, height: 720 },
    ],
  },
  {
    name: "Presentation",
    presets: [
      { name: "Slide 16:9", width: 1920, height: 1080 },
      { name: "Slide 4:3", width: 1024, height: 768 },
    ],
  },
  {
    name: "Smartwatch",
    presets: [
      { name: "Large watch", width: 208, height: 248 },
      { name: "Small watch", width: 176, height: 215 },
    ],
  },
  {
    name: "Paper",
    presets: [
      { name: "A4", width: 794, height: 1123 },
      { name: "A5", width: 559, height: 794 },
      { name: "US Letter", width: 816, height: 1056 },
      { name: "US Legal", width: 816, height: 1344 },
    ],
  },
];

export const maxArtboardDimension = 10000;

const isPixelSize = Schema.is(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxArtboardDimension })),
);

export function customArtboard(
  width: number,
  height: number,
): Result.Result<ArtboardSpec, "width" | "height"> {
  if (!isPixelSize(width)) return Result.fail("width");

  if (!isPixelSize(height)) return Result.fail("height");

  return Result.succeed({ name: "Artboard", width, height });
}

/** Keep the MCP tool's 40 px gutter and reserve space for hidden roots when they reappear. */
export function nextArtboardX(layers: Iterable<Layer>) {
  const roots = Array.from(layers).filter((layer) => layer.parent === null);

  if (roots.length === 0) return 0;
  const box = enclosingBox(roots);

  return Math.max(0, Math.ceil(box.x + box.width + 40));
}

/** Tops this close to the first artboard of a row still belong to that row. */
const rowTolerance = 16;

/** Rows from the top down, each from left to right. */
export function readingOrder(artboards: readonly Layer[]): readonly Layer[] {
  const rows: { readonly top: number; readonly items: Layer[] }[] = [];

  for (const layer of artboards.toSorted((a, b) => a.y - b.y)) {
    const row = rows.at(-1);

    if (row !== undefined && layer.y - row.top <= rowTolerance) row.items.push(layer);
    else rows.push({ top: layer.y, items: [layer] });
  }

  return rows.flatMap((row) => row.items.toSorted((a, b) => a.x - b.x));
}
