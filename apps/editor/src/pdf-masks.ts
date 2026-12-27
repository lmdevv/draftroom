import { Struct } from "effect";
import { activeOtherStyles, type Layer, type OtherStyles } from "@draftroom/core";
import { surfaceSvg } from "./raster.ts";

/** Bounds the memory for one mask. A larger one is drawn with fewer pixels. */
const maxMaskPixels = 8 * 1024 * 1024;

const maskProperties = [
  "mask-image",
  "mask-size",
  "mask-position",
  "mask-repeat",
  "mask-composite",
  "mask-mode",
] as const;

/** Color spaces and color functions that print as if they were mixed in sRGB. */
const wideColor = /\bin\s+[a-z]|\b(?:lab|lch|oklab|oklch|color)\(/i;

/**
 * The switched-on mask of a layer when Chromium would print it wrong.
 *
 * Print adds mask layers together whatever `mask-composite` says, and it scales image masks
 * without smoothing. Gradients that only add up print as they look.
 */
export function unprintableMask(layer: Layer): OtherStyles | undefined {
  const styles = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled);
  const image = styles?.["mask-image"];

  if (styles === undefined || image === undefined || image === "none") return undefined;
  const operators = (styles["mask-composite"] ?? "add").split(",").map((item) => item.trim());

  return image.includes("url(") ||
    wideColor.test(image) ||
    operators.some((operator) => operator !== "add")
    ? styles
    : undefined;
}

async function drawMask(layer: Layer, styles: OtherStyles, scale: number) {
  const width = Math.max(1, layer.width);
  const height = Math.max(1, layer.height);
  const sharpness = Math.min(scale, Math.sqrt(maxMaskPixels / (width * height)));
  const box = document.createElement("div");
  box.style.width = String(width) + "px";
  box.style.height = String(height) + "px";
  // Mask sizes can be in `em`.
  box.style.fontSize = String(layer.fontSize) + "px";
  box.style.background = "black";

  for (const property of maskProperties) {
    const value = styles[property];

    if (value !== undefined) box.style.setProperty(property, value);
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * sharpness));
  canvas.height = Math.max(1, Math.round(height * sharpness));
  const context = canvas.getContext("2d");

  if (context === null) return undefined;

  const svg = surfaceSvg({
    css: document.createElement("style"),
    selected: box,
    width: canvas.width,
    height: canvas.height,
    area: { x: 0, y: 0, width, height },
    bounds: { width, height },
  });

  try {
    const image = new Image();
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await image.decode();
    context.drawImage(image, 0, 0);

    return canvas.toDataURL("image/png");
  } catch {
    return undefined;
  }
}

/**
 * Replace a mask with one picture of it, so print has nothing left to combine or scale.
 *
 * Only the mask becomes an image. What it covers keeps its text and vector outlines. Returns
 * undefined when the browser cannot draw the mask.
 */
export async function flattenMask(
  layer: Layer,
  styles: OtherStyles,
  scale: number,
): Promise<Layer | undefined> {
  const picture = await drawMask(layer, styles, scale);

  if (picture === undefined) return undefined;

  // Switched-off styles do not print, and one of them could switch off a part of the new mask.
  return {
    ...Struct.omit(layer, ["otherStylesDisabled"]),
    otherStyles: {
      ...Struct.omit(styles, maskProperties),
      "mask-image": 'url("' + picture + '")',
      "mask-size": "100% 100%",
      "mask-position": "0 0",
      "mask-repeat": "no-repeat",
    },
  };
}

/** Explain that a mask prints as an image, or that it could not be drawn for the PDF. */
export function maskWarningText(layerName: string, drawn: boolean): string {
  const mask = "Mask on “" + (layerName.trim() || "Layer") + "” ";

  return drawn
    ? mask + "exported as an image. The text and shapes it covers stay selectable and vector."
    : mask + "could not be drawn for PDF; it may look different there.";
}
