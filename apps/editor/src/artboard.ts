import { Result, Schema } from "effect";
import type { Layer } from "@draftroom/core";
import { enclosingBox } from "./hierarchy.ts";

export type ArtboardSpec = Pick<Layer, "name" | "width" | "height">;

type PresetGroup = {
  readonly name: string;
  readonly presets: readonly ArtboardSpec[];
};

// Screens use their size in points, and paper sizes use 72 points per inch.
export const artboardGroups: readonly PresetGroup[] = [
  {
    name: "Phone",
    presets: [
      { name: "iPhone 18 Pro", width: 402, height: 874 },
      { name: "iPhone 18 Pro Max", width: 440, height: 956 },
      { name: "iPhone Duo", width: 466, height: 678 },
      { name: "iPhone Duo unfolded", width: 890, height: 626 },
      { name: "iPhone 17", width: 402, height: 874 },
      { name: "iPhone Air", width: 420, height: 912 },
      { name: "iPhone 16", width: 393, height: 852 },
      { name: "iPhone 16 Plus", width: 430, height: 932 },
      { name: "iPhone 16e", width: 390, height: 844 },
      { name: "iPhone 13 mini", width: 375, height: 812 },
      { name: "iPhone SE", width: 375, height: 667 },
      { name: "Google Pixel 11", width: 412, height: 924 },
      { name: "Google Pixel 11 Pro", width: 410, height: 914 },
      { name: "Google Pixel 11 Pro XL", width: 448, height: 997 },
      { name: "Google Pixel 11 Pro Fold", width: 791, height: 820 },
    ],
  },
  {
    name: "Tablet",
    presets: [
      { name: "iPad mini 8.3″", width: 744, height: 1133 },
      { name: "iPad Air 11″", width: 820, height: 1180 },
      { name: "iPad Air 13″", width: 1024, height: 1366 },
      { name: "iPad Pro 11″", width: 834, height: 1210 },
      { name: "iPad Pro 13″", width: 1032, height: 1376 },
      { name: "Google Pixel Tablet", width: 1280, height: 800 },
      { name: "Surface Pro 11", width: 1440, height: 960 },
    ],
  },
  {
    name: "Desktop",
    presets: [
      { name: "MacBook Air", width: 1280, height: 832 },
      { name: "MacBook Pro 14″", width: 1512, height: 982 },
      { name: "MacBook Pro 16″", width: 1728, height: 1117 },
      { name: "iMac 24″", width: 2240, height: 1260 },
      { name: "Studio Display 27″", width: 2560, height: 1440 },
      { name: "Full HD", width: 1920, height: 1080 },
      { name: "Wireframe", width: 1440, height: 1024 },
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
      { name: "Apple Watch Ultra 3", width: 211, height: 257 },
      { name: "Apple Watch 46mm", width: 208, height: 248 },
      { name: "Apple Watch 45mm", width: 198, height: 242 },
      { name: "Apple Watch 44mm", width: 184, height: 224 },
      { name: "Apple Watch 42mm", width: 187, height: 223 },
      { name: "Apple Watch 41mm", width: 176, height: 215 },
      { name: "Apple Watch 40mm", width: 162, height: 197 },
    ],
  },
  {
    name: "Paper",
    presets: [
      { name: "A4", width: 595, height: 842 },
      { name: "A5", width: 420, height: 595 },
      { name: "A6", width: 297, height: 420 },
      { name: "Letter", width: 612, height: 792 },
      { name: "Tabloid", width: 792, height: 1224 },
    ],
  },
  {
    name: "Social media",
    presets: [
      { name: "X post", width: 1200, height: 675 },
      { name: "X header", width: 1500, height: 500 },
      { name: "Facebook post", width: 1200, height: 630 },
      { name: "Facebook cover", width: 820, height: 312 },
      { name: "Instagram post", width: 1080, height: 1350 },
      { name: "Instagram square", width: 1080, height: 1080 },
      { name: "Instagram story", width: 1080, height: 1920 },
      { name: "Dribbble shot", width: 1600, height: 1200 },
      { name: "LinkedIn cover", width: 1584, height: 396 },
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

/** Tops this close to the first artboard of a row still belong to that row. */
const rowTolerance = 16;

/** Whether a layer is a visible top-level artboard frame. */
export function isVisibleArtboard(layer: Layer): boolean {
  return layer.parent === null && layer.kind === "Frame" && layer.group !== true && !layer.hidden;
}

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
