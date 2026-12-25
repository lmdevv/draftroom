import { orderedFills } from "./fill-stack.ts";
import { hasStack, stackStyle } from "./stack-style.ts";
import { shaderCssComment } from "./shader-render.ts";
import { borderOverlay } from "./borders.ts";
import { Predicate, Struct } from "effect";
import type { CSSProperties } from "react";
import { isShaderFill, typographyOf, typeStyleOf, type Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { declarations } from "./export-html.ts";
import { frameStyle, layerStyle } from "./layer-style.ts";
import { tokenTypeStyle } from "./theme-css.ts";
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

    if (hasStack(layer)) Object.assign(base, stackStyle(layer, paint));
    else if (layer.kind === "Text") base.color = paint;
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

      const properties =
        layer.typographyToken === undefined
          ? {
              fontSize: layer.fontSize,
              ...typeStyle(type),
              whiteSpace: "pre-wrap",
              ...Struct.omit(textBox(type), ["maxHeight"]),
            }
          : tokenTypeStyle(typeStyleOf(layer));

      return { ...base, margin: 0, overflowWrap: "break-word", ...properties };
    }

    case "Rectangle":
    case "Path":
    case "Ellipse":
      return base;
  }

  return layer.kind satisfies never;
}

function pixel(id: string | undefined, fallback: string) {
  return id === undefined ? fallback : "var(--number-" + id + ", " + fallback + ")";
}

function numberCss(layer: Layer, property: string, value: string) {
  const bindings = layer.numberBindings;

  if (!bindings) return value;

  switch (property) {
    case "width":
    case "height":
    case "padding":
      return pixel(bindings[property], value);
    case "border-radius": {
      const radius = layer.radius;

      if (Predicate.isNumber(radius)) return pixel(bindings.radius, value);

      return (["topLeft", "topRight", "bottomRight", "bottomLeft"] as const)
        .map((key) => pixel(bindings[key], String(radius[key]) + "px"))
        .join(" ");
    }

    case "gap": {
      const layout = layer.layout;

      if (layout?.direction === "grid")
        return (
          pixel(bindings.lineGap, String(layout.grid.rowGap) + "px") +
          " " +
          pixel(bindings.gap, String(layout.gap) + "px")
        );

      if (layout?.wrap?.enabled !== true) return pixel(bindings.gap, value);
      const gap = pixel(bindings.gap, String(layout.gap) + "px");
      const line = pixel(bindings.lineGap, String(layout.wrap.gap) + "px");

      return layout.direction === "row" ? line + " " + gap : gap + " " + line;
    }

    default:
      return value;
  }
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
  "display",
  "-webkit-box-orient",
  "-webkit-line-clamp",
  "text-overflow",
  "white-space",
  "overflow",
]);

/** Serialize one layer into a self-contained CSS rule preserving parent-relative layout and sizing. */
export function layerCss(scene: Scene, layer: Layer): string {
  const parent = layer.parent === null ? undefined : scene.byId.get(layer.parent);

  const edge = borderOverlay(layer);
  const properties = layerProperties(layer, parent);

  if (edge) properties.overflow = "visible";

  const lines = Array.from(declarations(properties), ([property, value]) => {
    const css =
      layer.typographyToken !== undefined && tokenProperties.has(property)
        ? "var(--type-" +
          layer.typographyToken +
          "-" +
          property.replace(/^-webkit-/, "") +
          ", " +
          value +
          ")"
        : numberCss(layer, property, value);

    return "  " + property + ": " + css + ";";
  });

  const shaderComments =
    layer.group === true
      ? []
      : orderedFills(layer).flatMap((row) =>
          row.fillEnabled && isShaderFill(row.fill)
            ? ["  " + shaderCssComment(row.fill, row.fillOpacity)]
            : [],
        );

  const selector = ".layer-" + selectorSlug(layer);
  const rules = [selector + " {", ...shaderComments, ...lines, "}"];

  if (edge)
    rules.push(
      selector + "::after {",
      '  content: "";',
      ...Array.from(declarations(edge), ([key, value]) => "  " + key + ": " + value + ";"),
      "}",
    );

  return rules.join("\n");
}
