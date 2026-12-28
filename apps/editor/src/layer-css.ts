import { orderedFills } from "./fill-stack.ts";
import { shaderCssComment, shaderSurface } from "./shader-render.ts";
import { borderOverlay } from "./borders.ts";
import { Predicate, Struct } from "effect";
import type { CSSProperties } from "react";
import {
  colorSpaceOf,
  freePlacement,
  hasStack,
  isBreakpointArtboard,
  isShaderFill,
  resizeArtboardToWidth,
  sortBreakpoints,
  stackStyle,
  typographyOf,
  textWrapCss,
  typeStyleOf,
  type Layer,
  isHollow,
} from "@draftroom/core";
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

function formatPx(value: number): string {
  return String(Number(value.toFixed(2))) + "px";
}

function safeComment(label: string): string {
  return label.replaceAll("*/", "* /").replaceAll(/[\r\n]+/g, " ");
}

function collectVisibleSubtree(scene: Scene, root: Layer): Layer[] {
  const result: Layer[] = [];
  const stack: Layer[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) break;
    result.push(current);
    const children = scene.children.get(current.id);

    if (children === undefined) continue;

    for (let index = children.length - 1; index >= 0; index--) {
      const child = children[index];

      if (child !== undefined && !child.hidden) stack.push(child);
    }
  }

  return result;
}

function breakpointMediaRules(scene: Scene, layer: Layer, rootSelector: string): string[] {
  if (
    !isBreakpointArtboard(layer) ||
    layer.breakpoints === undefined ||
    layer.breakpoints.length === 0
  )
    return [];

  const subtree = collectVisibleSubtree(scene, layer);
  const baseById = new Map(subtree.map((item) => [item.id, item]));
  const slugCounts = new Map<string, number>();

  for (const item of subtree.slice(1)) {
    const slug = selectorSlug(item);
    slugCounts.set(slug, (slugCounts.get(slug) ?? 0) + 1);
  }

  const blocks: string[] = [];

  for (const breakpoint of sortBreakpoints(layer.breakpoints).toReversed()) {
    const resized = resizeArtboardToWidth(
      { version: 1, name: layer.name, layers: subtree },
      layer.id,
      breakpoint.width,
    );

    const width = formatPx(breakpoint.width);

    const inner: string[] = [
      "  " + rootSelector + " {",
      "    width: " + width + ";",
      "    max-width: 100%;",
      "  }",
    ];

    for (const item of resized.layers.slice(1)) {
      if (item.pins == null || item.pins.horizontal === "scale") continue;
      const base = baseById.get(item.id);

      if (base === undefined) continue;
      const slug = selectorSlug(item);

      if (slugCounts.get(slug) !== 1) continue;
      const changes: string[] = [];

      if (item.x !== base.x) {
        const parent = base.parent === null ? undefined : baseById.get(base.parent);
        const { shift } = freePlacement(base, parent, "code");
        changes.push("    left: " + formatPx(item.x - shift.x) + ";");
      }

      // The percentage of a Relative side covers every width.
      if (item.width !== base.width && item.widthSizing?.mode !== "relative")
        changes.push("    width: " + formatPx(item.width) + ";");

      if (changes.length > 0) {
        inner.push("  " + rootSelector + " .layer-" + slug + " {", ...changes, "  }");
      }
    }

    blocks.push(
      "/* Breakpoint: " +
        safeComment(breakpoint.label) +
        " (" +
        width +
        ") */\n@media (max-width: " +
        width +
        ") {\n" +
        inner.join("\n") +
        "\n}",
    );
  }

  return blocks;
}

function layerProperties(layer: Layer, parent: Layer | undefined, hollow: boolean): CSSProperties {
  const base: CSSProperties = {
    boxSizing: "border-box",
    ...layerStyle(layer, parent, { hollow }),
  };

  if (
    layer.fillEnabled !== false &&
    Predicate.isString(layer.fill) &&
    (layer.fillToken !== undefined || layer.tokenBindings?.fillOpacity !== undefined)
  ) {
    const colorExpr =
      layer.fillToken !== undefined
        ? "var(--color-" + layer.fillToken + ", " + layer.fill + ")"
        : layer.fill;

    const alpha = layer.fillOpacity ?? 1;
    const alphaPct = String(Number((alpha * 100).toFixed(4))) + "%";

    const fillOpacityExpr =
      layer.tokenBindings?.fillOpacity !== undefined
        ? "var(--opacity-" + layer.tokenBindings.fillOpacity + ", " + alphaPct + ")"
        : alphaPct;

    const paint =
      alpha === 1 && layer.tokenBindings?.fillOpacity === undefined
        ? colorExpr
        : "color-mix(in " +
          colorSpaceOf(layer.fill) +
          ", " +
          colorExpr +
          " " +
          fillOpacityExpr +
          ", transparent)";

    if (hasStack(layer)) Object.assign(base, stackStyle(layer, shaderSurface(), paint));
    else if (layer.kind === "Text") base.color = paint;
    else base.backgroundColor = paint;
  }

  if (layer.tokenBindings?.opacity !== undefined && base.opacity === undefined) {
    base.opacity = layer.opacity;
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

      return {
        margin: 0,
        ...base,
        overflowWrap: "break-word",
        ...properties,
        ...textWrapCss(layer, type),
      };
    }

    case "Rectangle":
    case "Path":
    case "Ellipse":
      return base;
  }

  return layer.kind satisfies never;
}

function cssVar(prefix: string, id: string | undefined, fallback: string) {
  return id === undefined ? fallback : "var(--" + prefix + "-" + id + ", " + fallback + ")";
}

function boundValue(
  prefix: string,
  typedId: string | undefined,
  numberId: string | undefined,
  fallback: string,
) {
  if (typedId !== undefined) return cssVar(prefix, typedId, fallback);

  return cssVar("number", numberId, fallback);
}

function tokenCss(layer: Layer, property: string, value: string) {
  const numbers = layer.numberBindings;
  const tokens = layer.tokenBindings;

  if (!numbers && !tokens) return value;

  switch (property) {
    case "opacity": {
      const pct = String(Number((layer.opacity * 100).toFixed(4))) + "%";

      return cssVar("opacity", tokens?.opacity, pct);
    }

    case "width":
      return boundValue("container", tokens?.width, numbers?.width, value);
    case "min-width":
      return cssVar("container", tokens?.minWidth, value);
    case "max-width":
      return cssVar("container", tokens?.maxWidth, value);
    case "height":
      return cssVar("number", numbers?.height, value);
    case "padding":
      return boundValue("spacing", tokens?.padding, numbers?.padding, value);
    case "border-radius": {
      const radius = layer.radius;

      if (Predicate.isNumber(radius))
        return boundValue("radius", tokens?.radius, numbers?.radius, value);

      return (["topLeft", "topRight", "bottomRight", "bottomLeft"] as const)
        .map((key) =>
          boundValue("radius", tokens?.[key], numbers?.[key], String(radius[key]) + "px"),
        )
        .join(" ");
    }

    case "gap": {
      const layout = layer.layout;

      if (layout?.direction === "grid")
        return (
          boundValue(
            "spacing",
            tokens?.lineGap,
            numbers?.lineGap,
            String(layout.grid.rowGap) + "px",
          ) +
          " " +
          boundValue("spacing", tokens?.gap, numbers?.gap, String(layout.gap) + "px")
        );

      if (layout?.wrap?.enabled !== true)
        return boundValue("spacing", tokens?.gap, numbers?.gap, value);
      const gap = boundValue("spacing", tokens?.gap, numbers?.gap, String(layout.gap) + "px");

      const line = boundValue(
        "spacing",
        tokens?.lineGap,
        numbers?.lineGap,
        String(layout.wrap.gap) + "px",
      );

      return layout.direction === "row" ? line + " " + gap : gap + " " + line;
    }

    case "font-family":
      return cssVar("font", tokens?.fontFamily, value);
    case "font-weight":
      return cssVar("font-weight", tokens?.fontWeight, value);
    case "font-size":
      return cssVar("text", tokens?.fontSize, value);
    case "line-height":
      return cssVar("leading", tokens?.lineHeight, value);
    case "letter-spacing":
      return cssVar("tracking", tokens?.letterSpacing, value);
    default:
      return value;
  }
}

const tokenProperties = new Set([
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-optical-sizing",
  "font-variation-settings",
  "font-feature-settings",
  "letter-spacing",
  "line-height",
  "text-align",
  "text-transform",
  "text-decoration",
  "text-decoration-color",
  "text-decoration-thickness",
  "text-underline-offset",
  "text-decoration-style",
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
  const properties = layerProperties(layer, parent, isHollow(layer, scene.children.get(layer.id)));

  const hasBreakpoints =
    isBreakpointArtboard(layer) && layer.breakpoints !== undefined && layer.breakpoints.length > 0;

  if (hasBreakpoints && properties.maxWidth === undefined) properties.maxWidth = "100%";

  if (edge) properties.overflow = "visible";

  const lines = Array.from(declarations(properties), ([property, value]) => {
    const css =
      layer.typographyToken !== undefined &&
      tokenProperties.has(property) &&
      // Themes set how a style wraps, but a layer that never wraps overrides every one of them.
      !(property === "white-space" && layer.textWrap === "none")
        ? "var(--type-" +
          layer.typographyToken +
          "-" +
          property.replace(/^-webkit-/, "") +
          ", " +
          value +
          ")"
        : tokenCss(layer, property, value);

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

  const media = breakpointMediaRules(scene, layer, selector);

  if (media.length > 0) rules.push("", ...media);

  return rules.join("\n");
}
