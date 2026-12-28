import {
  ImageFill,
  borderStyles,
  colorSpaceOf,
  outlineStyles,
  webSnapshotBackgroundUrl,
  type Border,
  type BorderEdge,
  type GradientBox,
  type Layer,
  type Outline,
  type WebSnapshotImage,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { round } from "@draftroom/page-snapshot";
import { Equal, Option, Predicate, Schema } from "effect";
import { parseRadius } from "./corners.ts";
import { importBackgrounds } from "./import-backgrounds.ts";
import { importColor, importStroke } from "./import-paint.ts";
import { pixels } from "./snapshot-type.ts";

type SnapshotBorder = { readonly border: Border | undefined; readonly skipped: boolean };

type SnapshotRadius = { readonly radius: Layer["radius"]; readonly supported: boolean };

/** Styles that a browser draws with two shades of one color. */
const shadedBorders = new Set(["groove", "ridge", "inset", "outset"]);

/** Border of an element, with an edge of its own for every side that differs. */
export function snapshotBorder(
  style: WebSnapshotStyle,
  current: { readonly color: string; readonly opacity: number },
): SnapshotBorder {
  let skipped = false;

  function readEdge(widthRaw: string, styleRaw: string, colorRaw: string): BorderEdge {
    const kind = styleRaw.trim().toLowerCase();
    const color = importColor(colorRaw);
    const paint = color ?? current;

    if (kind === "" || kind === "none" || kind === "hidden" || kind === "initial")
      return importStroke(0, paint);

    const pattern = shadedBorders.has(kind)
      ? "solid"
      : borderStyles.find((value) => value === kind);

    const size = pixels(widthRaw);

    if (!pattern || size === undefined || size < 0) {
      skipped = true;

      return importStroke(0, paint);
    }

    if (size === 0) return importStroke(0, paint);
    const stroke = importStroke(round(size), paint);

    return pattern === "solid" ? stroke : { ...stroke, style: pattern };
  }

  const top = readEdge(style.borderTopWidth, style.borderTopStyle, style.borderTopColor);
  const right = readEdge(style.borderRightWidth, style.borderRightStyle, style.borderRightColor);

  const bottom = readEdge(
    style.borderBottomWidth,
    style.borderBottomStyle,
    style.borderBottomColor,
  );

  const left = readEdge(style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor);
  const sides = [right, bottom, left];

  if (top.width === 0 && sides.every((edge) => edge.width === 0))
    return { border: undefined, skipped };

  const border: Border = sides.every((edge) => Equal.equals(edge, top))
    ? top
    : { ...top, sides: { right, bottom, left } };

  return { border, skipped };
}

/** Address that the background reader accepts, in place of the short one inside a snapshot. */
const ownPicture = "https://image.invalid/";

/** Backgrounds of an element. A capture holds one picture per element. */
export function snapshotBackgrounds(
  style: WebSnapshotStyle,
  asset: WebSnapshotImage | undefined,
  overColor: boolean,
  box: GradientBox,
) {
  return importBackgrounds(
    {
      image: style.backgroundImage.replaceAll(webSnapshotBackgroundUrl, ownPicture),
      blendMode: style.backgroundBlendMode ?? "",
      size: style.backgroundSize,
      position: style.backgroundPosition,
      repeat: style.backgroundRepeat,
      clip: style.backgroundClip,
    },
    {
      overColor,
      box,
      padded: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].some(
        (side) => Number.parseFloat(side) > 0,
      ),
      loadImage: (url) =>
        asset !== undefined && (url === ownPicture || asset.src === url)
          ? decodeImageFill(asset, "cover")
          : undefined,
    },
  );
}

function resolveCornerRadius(raw: string, reference: number): number | undefined {
  const first = raw.trim().split(/\s+/)[0] ?? "0px";

  if (first === "" || first === "0") return 0;

  if (first.endsWith("%")) {
    const pct = Number.parseFloat(first);

    return Number.isFinite(pct) && pct >= 0 ? round((reference * pct) / 100) : undefined;
  }

  const px = pixels(first);

  return px !== undefined && px >= 0 ? round(px) : undefined;
}

/** Whether the corners turn a box into a circle. */
export function isCircularCorners(style: WebSnapshotStyle, width: number, height: number): boolean {
  const corners = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ];

  const minSide = Math.min(width, height);

  if (minSide <= 0) return false;

  return corners.every((raw) => {
    const first = raw.trim().split(/\s+/)[0] ?? "";

    if (first === "50%") return true;
    const px = pixels(first);

    return px !== undefined && px >= minSide / 2 - 0.5 && Math.abs(width - height) <= 1;
  });
}

/** Corners of a layer. */
export function snapshotRadius(
  style: WebSnapshotStyle,
  width: number,
  height: number,
  kind: Layer["kind"],
): SnapshotRadius {
  if (kind === "Ellipse") return { radius: 0, supported: true };
  const ref = Math.min(width, height);

  const values = [
    resolveCornerRadius(style.borderTopLeftRadius, ref),
    resolveCornerRadius(style.borderTopRightRadius, ref),
    resolveCornerRadius(style.borderBottomRightRadius, ref),
    resolveCornerRadius(style.borderBottomLeftRadius, ref),
  ];

  if (values.some((value) => value === undefined)) return { radius: 0, supported: false };

  const parsed = parseRadius(values.filter(Predicate.isNumber));

  if (parsed === undefined) return { radius: 0, supported: false };

  if (!Predicate.isNumber(parsed) && kind !== "Frame" && kind !== "Rectangle")
    return { radius: 0, supported: false };

  return { radius: parsed, supported: true };
}

/** Outline of an element. */
export function snapshotOutline(
  style: WebSnapshotStyle,
  current: { readonly color: string; readonly opacity: number },
): Outline | undefined {
  const kind = (style.outlineStyle ?? "").trim().toLowerCase();

  if (kind === "" || kind === "none" || kind === "auto") return undefined;
  const matched = outlineStyles.find((value) => value === kind);
  const width = pixels(style.outlineWidth ?? "");

  if (matched === undefined || width === undefined || width <= 0) return undefined;
  const paint = importColor(style.outlineColor ?? "") ?? current;
  const offset = pixels(style.outlineOffset ?? "");

  return {
    width: round(width),
    color: paint.color,
    enabled: true,
    ...(matched !== "solid" && { style: matched }),
    ...(paint.opacity < 1 && { opacity: paint.opacity }),
    ...(offset !== undefined && offset !== 0 && { offset: round(offset) }),
  };
}

/** How a picture fills its box. */
export function imageFitFromObjectFit(value: string): ImageFill["fit"] {
  if (value === "contain") return "contain";

  if (value === "fill") return "fill";

  return "cover";
}

/** How a background picture fills its box. */
export function imageFitFromBackgroundSize(value: string): ImageFill["fit"] {
  const lower = value.trim().toLowerCase();

  if (lower === "contain") return "contain";

  if (lower === "100% 100%") return "fill";

  return "cover";
}

/** Fill for a picture that arrived with a snapshot. */
export function decodeImageFill(
  asset: WebSnapshotImage,
  fit: ImageFill["fit"],
): ImageFill | undefined {
  const decoded = Schema.decodeOption(ImageFill)({
    kind: "image",
    src: asset.src,
    width: asset.width,
    height: asset.height,
    fit,
  });

  return Option.isSome(decoded) ? decoded.value : undefined;
}

/** Whether a color can be seen at all. */
export function isOpaqueOrVisibleSolid(
  paint: { readonly color: string; readonly opacity: number } | undefined,
): paint is { readonly color: string; readonly opacity: number } {
  return paint !== undefined && !(paint.opacity === 0 && colorSpaceOf(paint.color) === "srgb");
}
