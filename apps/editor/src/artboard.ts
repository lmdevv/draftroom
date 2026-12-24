import { Result, Schema } from "effect";
import type { Layer } from "@draftroom/core";
import { enclosingBox } from "./hierarchy.ts";

export type ArtboardSpec = Pick<Layer, "name" | "width" | "height">;

type PresetGroup = {
  readonly name: string;
  readonly presets: readonly ArtboardSpec[];
};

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
