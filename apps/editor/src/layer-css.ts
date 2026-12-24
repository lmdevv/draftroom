import { Predicate, Struct } from "effect";
import type { CSSProperties } from "react";
import { typographyOf, type Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { declarations } from "./export-html.ts";
import { frameStyle, layerStyle } from "./layer-style.ts";
import { textBox, typeStyle } from "./typography.ts";

function selectorSlug(layer: Layer): string {
  const runs = layer.name
    .toLowerCase()
    .normalize("NFC")
    .match(/[\p{L}\p{N}]+/gu);

  return runs === null ? layer.kind.toLowerCase() : runs.join("-");
}

function layerProperties(layer: Layer, parent: Layer | undefined): CSSProperties {
  const base: CSSProperties = {
    boxSizing: "border-box",
    ...layerStyle(layer, parent),
  };

  if (
    layer.fillToken !== undefined &&
    layer.fillEnabled !== false &&
    Predicate.isString(layer.fill)
  ) {
    const variable = "var(--color-" + layer.fillToken + ", " + layer.fill + ")";
    const alpha = layer.fillOpacity ?? 1;

    const paint =
      alpha === 1
        ? variable
        : "color-mix(in srgb, " + variable + " " + String(alpha * 100) + "%, transparent)";

    if (layer.kind === "Text") base.color = paint;
    else base.backgroundColor = paint;
  }

  if (parent === undefined) {
    base.position = "relative";
    base.left = undefined;
    base.top = undefined;
  }

  switch (layer.kind) {
    case "Frame":
      return { ...base, ...frameStyle(layer) };

    case "Text": {
      const type = typographyOf(layer);

      return {
        ...base,
        margin: 0,
        fontSize: layer.fontSize,
        ...typeStyle(type),
        whiteSpace: "pre-wrap",
        overflowWrap: "break-word",
        ...Struct.omit(textBox(type), ["maxHeight"]),
      };
    }

    case "Rectangle":
    case "Ellipse":
      return base;
  }

  return layer.kind satisfies never;
}

const tokenProperties = new Set([
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "letter-spacing",
  "line-height",
  "text-align",
  "text-transform",
  "text-decoration",
  "-webkit-line-clamp",
  "text-overflow",
  "white-space",
  "overflow",
]);

/** Serialize one layer into a self-contained CSS rule preserving parent-relative layout and sizing. */
export function layerCss(scene: Scene, layer: Layer): string {
  const parent = layer.parent === null ? undefined : scene.byId.get(layer.parent);

  const lines = Array.from(declarations(layerProperties(layer, parent)), ([property, value]) => {
    const css =
      layer.typographyToken !== undefined && tokenProperties.has(property)
        ? "var(--type-" +
          layer.typographyToken +
          "-" +
          property.replace(/^-webkit-/, "") +
          ", " +
          value +
          ")"
        : value;

    return "  " + property + ": " + css + ";";
  });

  return [".layer-" + selectorSlug(layer) + " {", ...lines, "}"].join("\n");
}
