import { Effect, Predicate, Schema } from "effect";
import {
  activeOtherStyles,
  cropStops,
  flattenGradientStops,
  hasVisibleFilters,
  isShaderFill,
  isSizedRadial,
  itemStyleProperties,
  layerSvgTransform,
  paintOrder,
  visibleOutline,
  visibleStroke,
  type Layer,
} from "@draftroom/core";
import { borderInsets } from "./borders.ts";
import { standalone } from "./export-html.ts";
import { contentOffset, type Scene } from "./geometry.ts";
import { gradientTrack } from "./gradient-motion.ts";
import { exportBounds } from "./hierarchy.ts";
import { pathElement } from "./path-art.tsx";
import { surfaceSvg } from "./raster.ts";
import { hasStack } from "./stack-style.ts";
import { svgOutline } from "./svg-shape.ts";

class VectorFailure extends Schema.TaggedError<VectorFailure, { readonly brand: unique symbol }>()(
  "VectorFailure",
  {},
) {}

function element(tag: string, attributes: Record<string, string | number> = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);

  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));

  return node;
}

function reference(defs: Element, node: Element) {
  const id = "paint-" + String(defs.childElementCount + 1);
  node.setAttribute("id", id);
  defs.append(node);

  return "url(#" + id + ")";
}

function paint(defs: Element, layer: Layer) {
  if (layer.fillEnabled === false || layer.group === true) return "none";
  const fill = layer.fill;

  if (Predicate.isString(fill)) return fill;

  if (fill.kind === "image" || fill.kind === "conic" || isShaderFill(fill)) return undefined;
  let gradient: Element;
  let stops = flattenGradientStops(fill.stops, fill.mix);
  // SVG has no stops past 100%, so a radial gradient that uses them gets a larger circle.
  const reach = fill.kind === "radial" ? Math.max(1, (stops.at(-1)?.position ?? 100) / 100) : 1;

  if (reach > 1) stops = stops.map((stop) => ({ ...stop, position: stop.position / reach }));

  if (fill.kind === "linear") {
    const { start, end } = gradientTrack(fill, layer.width, layer.height, 1);
    gradient = element("linearGradient", { x1: start.x, y1: start.y, x2: end.x, y2: end.y });
  } else if (isSizedRadial(fill)) {
    const cx = (fill.x / 100) * layer.width;
    const cy = (fill.y / 100) * layer.height;
    const rx = (fill.radius.x / 100) * layer.width * reach;
    const ry = (fill.radius.y / 100) * layer.height * reach;

    gradient =
      rx <= 0 || ry <= 0
        ? element("radialGradient", { cx, cy, r: 0 })
        : element("radialGradient", {
            cx: 0,
            cy: 0,
            r: 1,
            gradientTransform: "matrix(" + [rx, 0, 0, ry, cx, cy].join(" ") + ")",
          });
  } else {
    const { start, end } = gradientTrack(fill, layer.width, layer.height, 1);

    const dx = Math.abs(end.x - start.x),
      dy = Math.abs(end.y - start.y);

    const radius = Math.hypot(dx, dy);
    const rx = (fill.contour === "ellipse" ? dx * Math.SQRT2 : radius) * reach;
    const ry = (fill.contour === "ellipse" ? dy * Math.SQRT2 : radius) * reach;

    gradient = element("radialGradient", {
      cx: 0,
      cy: 0,
      r: 1,
      gradientTransform: "matrix(" + [rx, 0, 0, ry, start.x, start.y].join(" ") + ")",
    });
  }

  gradient.setAttribute("gradientUnits", "userSpaceOnUse");

  for (const stop of cropStops(stops))
    gradient.append(
      element("stop", {
        offset: String(stop.position) + "%",
        "stop-color": stop.color,
        "stop-opacity": stop.opacity,
      }),
    );

  return reference(defs, gradient);
}

function nativeSvgBounds(scene: Scene, source: Layer) {
  const base = exportBounds({ ...source, x: 0, y: 0 });

  if (source.group !== true || source.overflow !== "visible") return base;
  const children = (scene.children.get(source.id) ?? []).filter((child) => !child.hidden);

  if (children.length === 0 || !children.every((child) => child.path !== undefined)) return base;
  const offset = contentOffset(scene, source);
  let left = base.x;
  let top = base.y;
  let right = base.x + base.width;
  let bottom = base.y + base.height;

  for (const child of children) {
    const childBounds = exportBounds({
      ...child,
      x: child.x - offset.x,
      y: child.y - offset.y,
    });

    left = Math.min(left, childBounds.x);
    top = Math.min(top, childBounds.y);
    right = Math.max(right, childBounds.x + childBounds.width);
    bottom = Math.max(bottom, childBounds.y + childBounds.height);
  }

  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Whether an extra style does more than place the layer. The scene has the place and size already. */
function changesLook(layer: Layer): boolean {
  const styles = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled) ?? {};

  return Object.keys(styles).some(
    (name) => !itemStyleProperties.has(name) && name !== "aspect-ratio" && name !== "isolation",
  );
}

function nativeSvg(scene: Scene, source: Layer) {
  const bounds = nativeSvgBounds(scene, source);

  const svg = element("svg", {
    width: bounds.width,
    height: bounds.height,
    viewBox: [bounds.x, bounds.y, bounds.width, bounds.height].join(" "),
    "aria-label": source.name,
  });

  const defs = element("defs");

  function branch(layer: Layer, x: number, y: number): Element | undefined {
    if (
      layer.kind === "Text" ||
      hasStack(layer) ||
      hasVisibleFilters(layer.filters) ||
      changesLook(layer) ||
      visibleOutline(layer.outline) !== undefined ||
      layer.shadows?.some((shadow) => shadow.visible) === true ||
      (layer.blendMode && layer.blendMode !== "normal")
    )
      return undefined;
    const fill = paint(defs, layer);

    if (fill === undefined) return undefined;

    const group = element("g", {
      "aria-label": layer.name,
      opacity: layer.opacity,
      transform: layerSvgTransform(layer, x, y),
    });

    if (layer.path) {
      const path = pathElement(document, { ...layer, fill }, layer.path).querySelector("path");

      if (!path) return undefined;
      group.append(path);

      return group;
    }

    const stroke = visibleStroke(layer.border);

    if (stroke?.sides || (stroke?.style && stroke.style !== "solid")) return undefined;
    const d = svgOutline(layer, 0);

    if (d === undefined) return undefined;

    if (fill !== "none")
      group.append(element("path", { d, fill, "fill-opacity": layer.fillOpacity ?? 1 }));

    if (stroke) {
      const inset =
        { inside: 0.5, center: 0, outside: -0.5 }[stroke.placement ?? "inside"] * stroke.width;

      const outline = svgOutline(layer, inset);

      if (outline === undefined) return undefined;
      group.append(
        element("path", {
          d: outline,
          fill: "none",
          stroke: stroke.color,
          "stroke-opacity": stroke.opacity ?? 1,
          "stroke-width": stroke.width,
        }),
      );
    }

    const children = paintOrder(
      layer,
      (scene.children.get(layer.id) ?? []).filter((child) => !child.hidden),
    );

    if (children.length > 0) {
      const offset = contentOffset(scene, layer);
      const content = element("g");

      if (layer.overflow !== "visible") {
        if (!Predicate.isNumber(layer.radius)) return undefined;
        const inset = borderInsets(layer.border);
        const clip = element("clipPath");
        clip.append(
          element("rect", {
            x: inset.left,
            y: inset.top,
            width: layer.width - inset.left - inset.right,
            height: layer.height - inset.top - inset.bottom,
            rx: Math.max(0, layer.radius - inset.left),
          }),
        );
        content.setAttribute("clip-path", reference(defs, clip));
      }

      for (const entry of children) {
        const child = scene.byId.get(entry.id) ?? entry;
        const item = branch(child, child.x - offset.x, child.y - offset.y);

        if (!item) return undefined;
        content.append(item);
      }

      group.append(content);
    }

    if (!group.childElementCount) group.append(element("path", { d, fill: "none" }));

    return group;
  }

  const root = branch(source, 0, 0);

  if (!root) return undefined;

  if (defs.childElementCount) svg.append(defs);
  svg.append(root);

  return new XMLSerializer().serializeToString(svg);
}

/** Prefer native shapes. Keep an unsupported branch together so CSS compositing and layout survive. */
export const exportSvg = Effect.fn("svg.export")(function* (scene: Scene, layer: Layer) {
  const native = yield* Effect.try({
    try: () => nativeSvg(scene, layer),
    catch: () => new VectorFailure(),
  });

  if (native !== undefined) {
    const missingFonts: readonly string[] = [];

    return { svg: native, missingFonts };
  }

  const { css, selected, missingFonts } = yield* standalone(scene, layer, "image");
  const bounds = exportBounds(layer);

  const svg = yield* Effect.try({
    try: () =>
      surfaceSvg({
        css,
        selected,
        bounds,
        width: bounds.width,
        height: bounds.height,
        area: { ...bounds, x: 0, y: 0 },
      }),
    catch: () => new VectorFailure(),
  });

  return { svg, missingFonts };
});
