import {
  pageFillOf,
  toSrgbHex,
  typographyOf,
  type Layer,
  type LayerId,
  type PageFill,
} from "@draftroom/core";
import { Predicate } from "effect";
import { ancestry, type Scene } from "./geometry.ts";

const dark = "#000000";

const light = "#ffffff";

/** Relative luminance from WCAG 2. */
function luminance(color: string) {
  const hex = toSrgbHex(color);

  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string) {
  const a = luminance(first) + 0.05;
  const b = luminance(second) + 0.05;

  return Math.max(a, b) / Math.min(a, b);
}

/** The solid color behind a new layer, or undefined over a gradient or an image. */
function backdrop(scene: Scene, parent: LayerId | null, page: PageFill | undefined) {
  for (const frame of ancestry(scene, parent)) {
    if (frame.group === true || frame.fillEnabled === false || frame.fillOpacity === 0) continue;

    return Predicate.isString(frame.fill) ? frame.fill : undefined;
  }

  return pageFillOf(page).color;
}

/** Black or white, whichever reads better on what is behind a new layer. */
export function readableColor(scene: Scene, parent: LayerId | null, page: PageFill | undefined) {
  const behind = backdrop(scene, parent, page) ?? light;

  return contrast(dark, behind) >= contrast(light, behind) ? dark : light;
}

/**
 * New text copies the style and color of the text that was selected last. A color that would
 * vanish against its background turns black or white instead. Decorations are not copied.
 */
export function textDefaults(
  draft: Layer,
  last: Layer | null,
  scene: Scene,
  page: PageFill | undefined,
): Layer {
  const behind = backdrop(scene, draft.parent, page) ?? light;
  const readable = readableColor(scene, draft.parent, page);

  if (last === null) return { ...draft, fill: readable };

  const {
    family,
    weight,
    italic,
    lineHeight,
    letterSpacing,
    align,
    opticalSizing,
    axes,
    features,
  } = typographyOf(last);

  const color = Predicate.isString(last.fill) ? last.fill : readable;

  return {
    ...draft,
    fill: contrast(color, behind) < 1.1 ? readable : color,
    fontSize: last.fontSize,
    typography: {
      ...typographyOf(draft),
      family,
      weight,
      lineHeight,
      letterSpacing,
      align,
      ...(italic !== undefined && { italic }),
      ...(opticalSizing !== undefined && { opticalSizing }),
      ...(axes !== undefined && { axes }),
      ...(features !== undefined && { features }),
    },
  };
}
