import {
  FillPaint,
  ImageFill,
  isShaderFill,
  parseBackgroundBlendMode,
  stackSurface,
  type Layer,
} from "@draftroom/core";
import { Option, Predicate, Schema } from "effect";
import { orderedFills, primaryIndex } from "./fill-stack.ts";
import { shaderSurface } from "./shader-render.ts";

export { hasStack } from "@draftroom/core";

const wirePaint = Schema.Struct({
  ...FillPaint.fields,
  fill: Schema.Union([
    FillPaint.fields.fill,
    Schema.Struct({ ...ImageFill.fields, src: Schema.Null }),
  ]),
});

const stack = Schema.fromJsonString(
  Schema.Struct({
    paints: Schema.Array(wirePaint),
    primary: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
);

/** HTML contains visible paints only. The associated raster bytes live in CSS. */
export function stackMetadata(node: Layer) {
  const paints: (typeof wirePaint.Type)[] = [];
  let primary = 0;

  for (const [index, row] of orderedFills(node).entries()) {
    if (!row.fillEnabled) continue;

    if (index === primaryIndex(node)) primary = paints.length;
    const { fill } = row;
    paints.push(
      !Predicate.isString(fill) && fill.kind === "image"
        ? { ...row, fill: { ...fill, src: null } }
        : row,
    );
  }

  return JSON.stringify({ paints, primary });
}

function rawInlineBlendMode(element: HTMLElement): string {
  const fromCssom = element.style.getPropertyValue("background-blend-mode").trim();

  if (fromCssom !== "") return fromCssom;
  const raw = element.getAttribute("style");

  if (raw === null) return "";

  for (const part of raw.split(";")) {
    const colon = part.indexOf(":");

    if (colon < 0) continue;

    if (part.slice(0, colon).trim().toLowerCase() === "background-blend-mode")
      return part.slice(colon + 1).trim();
  }

  return "";
}

/** Accept metadata only when it reconstructs the exported inline background. */
export function importStack(element: HTMLElement) {
  const value = element.getAttribute("data-draftroom-fills");

  if (value === null) return undefined;
  const parsed = Schema.decodeOption(stack)(value);

  if (Option.isNone(parsed)) return undefined;

  const urls = element.style.backgroundImage.matchAll(
    /data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*/g,
  );

  const rows: FillPaint[] = [];

  for (const row of parsed.value.paints) {
    const { fill } = row;

    if (!row.fillEnabled) return undefined;

    if (!Predicate.isString(fill) && fill.kind === "image") {
      const src = urls.next().value?.[0];

      if (fill.src !== null || !Schema.is(ImageFill.fields.src)(src)) return undefined;
      rows.push({ ...row, fill: { ...fill, src } });
    } else if (isShaderFill(fill)) {
      const src = urls.next().value?.[0];

      if (src === undefined) return undefined;
      rows.push({ ...row, fill });
    } else rows.push({ ...row, fill });
  }

  const index = parsed.value.primary;
  const primary = rows[index];

  if (!primary) return undefined;
  const width = Number.parseFloat(element.style.width);
  const height = Number.parseFloat(element.style.height);

  const size =
    Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
      ? { width, height }
      : undefined;

  const expected = stackSurface(rows, shaderSurface(), size);
  const style = document.createElement("div").style;
  style.backgroundImage = expected.backgroundImage;

  if (!style.backgroundImage || style.backgroundImage !== element.style.backgroundImage)
    return undefined;

  // An older export can name a mode that works only on whole layers.
  const actualBlend = rawInlineBlendMode(element).replaceAll("plus-lighter", "normal");

  if ("backgroundBlendMode" in expected) {
    const actualModes = parseBackgroundBlendMode(actualBlend);

    if (actualModes === undefined || actualModes.join(", ") !== expected.backgroundBlendMode)
      return undefined;
  } else if (actualBlend !== "") {
    const actualModes = parseBackgroundBlendMode(actualBlend);

    if (actualModes === undefined || actualModes.some((mode) => mode !== "normal"))
      return undefined;
  }

  return { ...primary, fillStack: { above: rows.slice(0, index), below: rows.slice(index + 1) } };
}
