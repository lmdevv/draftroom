import { Effect, Predicate, Schema } from "effect";
import {
  activeOtherStyles,
  canStyleLayer,
  cropStops,
  dropShadows,
  flattenGradientStops,
  hasVisibleFilters,
  isFillEnabled,
  isShaderFill,
  isSizedRadial,
  itemStyleProperties,
  layerSvgTransform,
  orderedFills,
  paintOrder,
  visibleOutline,
  visibleStroke,
  type Fill,
  type Layer,
} from "@draftroom/core";
import { borderInsets } from "./borders.ts";
import { standalone } from "./export-html.ts";
import { contentOffset, type Scene } from "./geometry.ts";
import { gradientTrack } from "./gradient-motion.ts";
import { exportBounds } from "./hierarchy.ts";
import { pathElement } from "./path-art.tsx";
import { surfaceSvg } from "./raster.ts";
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

function paintFill(defs: Element, layer: Layer, fill: Fill): string | undefined {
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

/** Whether an extra style does more than place the layer. The scene has the place and size already. */
function changesLook(layer: Layer): boolean {
  const styles = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled) ?? {};

  return Object.keys(styles).some(
    (name) => !itemStyleProperties.has(name) && name !== "aspect-ratio" && name !== "isolation",
  );
}

function isOpaqueSolidFill(
  rows: readonly { readonly fill: Fill; readonly fillOpacity: number }[],
): boolean {
  return rows.some(
    (row) => Predicate.isString(row.fill) && row.fillOpacity >= 1 && row.fill.length <= 7,
  );
}

function nativeSvg(scene: Scene, source: Layer) {
  const bounds = exportBounds({ ...source, x: 0, y: 0 }, scene);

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
      hasVisibleFilters(layer.filters) ||
      changesLook(layer) ||
      (layer.blendMode && layer.blendMode !== "normal")
    )
      return undefined;

    const visibleShadows = (layer.shadows ?? []).filter((shadow) => shadow.visible);

    if (visibleShadows.some((shadow) => shadow.inset)) return undefined;

    const outline = visibleOutline(layer.outline);

    if (outline !== undefined && outline.style !== undefined && outline.style !== "solid")
      return undefined;

    const group = element("g", {
      "aria-label": layer.name,
      opacity: layer.opacity,
      transform: layerSvgTransform(layer, x, y),
    });

    if (layer.shadowType === "drop" && visibleShadows.length > 0) {
      const drops = dropShadows(layer);

      const filter = element("filter", {
        x: "-200%",
        y: "-200%",
        width: "500%",
        height: "500%",
        "color-interpolation-filters": "sRGB",
      });

      for (const shadow of drops) {
        filter.append(
          element("feDropShadow", {
            dx: shadow.x,
            dy: shadow.y,
            stdDeviation: shadow.blur,
            "flood-color": shadow.color,
            "flood-opacity": shadow.opacity,
          }),
        );
      }

      group.setAttribute("filter", reference(defs, filter));
    }

    if (layer.path) {
      if (
        layer.fillStack !== undefined &&
        (layer.fillStack.above.length > 0 || layer.fillStack.below.length > 0)
      )
        return undefined;

      const fill = !isFillEnabled(layer) ? "none" : paintFill(defs, layer, layer.fill);

      if (fill === undefined) return undefined;
      const path = pathElement(document, { ...layer, fill }, layer.path).querySelector("path");

      if (!path) return undefined;
      group.append(path);

      return group;
    }

    const stylable = canStyleLayer(layer, scene.svgGroups);

    const visibleFills = stylable
      ? orderedFills(layer)
          .toReversed()
          .filter((row) => row.fillEnabled)
      : [];

    if (
      visibleFills.some((row) => row.fillBlendMode !== undefined && row.fillBlendMode !== "normal")
    )
      return undefined;

    const paintedFills: { readonly paint: string; readonly opacity: number }[] = [];

    for (const row of visibleFills) {
      const resolved = paintFill(defs, layer, row.fill);

      if (resolved === undefined) return undefined;
      paintedFills.push({ paint: resolved, opacity: row.fillOpacity });
    }

    const stroke = visibleStroke(layer.border);

    if (stroke?.sides || (stroke?.style && stroke.style !== "solid")) return undefined;
    const d = svgOutline(layer, 0);

    if (d === undefined) return undefined;

    // Outer box shadows paint behind the fill.
    if (layer.shadowType !== "drop" && visibleShadows.length > 0) {
      const opaque = isOpaqueSolidFill(visibleFills);
      let cutoutRef: string | undefined;

      if (!opaque) {
        const pad = visibleShadows.reduce(
          (max, shadow) =>
            Math.max(
              max,
              Math.abs(shadow.x) +
                Math.abs(shadow.y) +
                Math.ceil(shadow.blur * 3) +
                Math.max(0, shadow.spread) +
                16,
            ),
          16,
        );

        const outer = [
          "M",
          -pad,
          -pad,
          "H",
          layer.width + pad,
          "V",
          layer.height + pad,
          "H",
          -pad,
          "Z",
        ].join(" ");

        const clip = element("clipPath");
        clip.append(element("path", { d: outer + " " + d, "clip-rule": "evenodd" }));
        cutoutRef = reference(defs, clip);
      }

      for (const shadow of visibleShadows.toReversed()) {
        const sd = svgOutline(layer, -shadow.spread);

        if (sd === undefined) return undefined;

        const transform =
          shadow.x !== 0 || shadow.y !== 0
            ? "translate(" + String(shadow.x) + " " + String(shadow.y) + ")"
            : undefined;

        let blurRef: string | undefined;

        if (shadow.blur > 0) {
          const pad = Math.ceil(shadow.blur * 3) + Math.max(0, shadow.spread) + 4;

          const blurFilter = element("filter", {
            filterUnits: "userSpaceOnUse",
            x: -pad,
            y: -pad,
            width: layer.width + pad * 2,
            height: layer.height + pad * 2,
            "color-interpolation-filters": "sRGB",
          });

          blurFilter.append(element("feGaussianBlur", { stdDeviation: shadow.blur / 2 }));
          blurRef = reference(defs, blurFilter);
        }

        const shadowPath = element("path", {
          d: sd,
          fill: shadow.color,
          "fill-opacity": shadow.opacity,
          ...(transform !== undefined && { transform }),
          ...(blurRef !== undefined && { filter: blurRef }),
        });

        if (cutoutRef !== undefined) {
          const masked = element("g", { "clip-path": cutoutRef });
          masked.append(shadowPath);
          group.append(masked);
        } else {
          group.append(shadowPath);
        }
      }
    }

    for (const row of paintedFills) {
      group.append(element("path", { d, fill: row.paint, "fill-opacity": row.opacity }));
    }

    const appendBorder = () => {
      if (!stroke) return true;

      const inset =
        { inside: 0.5, center: 0, outside: -0.5 }[stroke.placement ?? "inside"] * stroke.width;

      const borderPath = svgOutline(layer, inset);

      if (borderPath === undefined) return false;
      group.append(
        element("path", {
          d: borderPath,
          fill: "none",
          stroke: stroke.color,
          "stroke-opacity": stroke.opacity ?? 1,
          "stroke-width": stroke.width,
        }),
      );

      return true;
    };

    const borderAboveChildren =
      stroke !== undefined && (stroke.placement === "outside" || stroke.placement === "center");

    if (!borderAboveChildren && !appendBorder()) return undefined;

    const children = paintOrder(
      layer,
      (scene.children.get(layer.id) ?? []).filter((child) => !child.hidden),
    );

    if (children.length > 0) {
      const offset = contentOffset(scene, layer);
      const content = element("g");

      if (layer.overflow !== "visible") {
        const inset = borderInsets(layer.border);

        if (Predicate.isNumber(layer.radius)) {
          const clip = element("clipPath");
          clip.append(
            element("rect", {
              x: inset.left,
              y: inset.top,
              width: Math.max(0, layer.width - inset.left - inset.right),
              height: Math.max(0, layer.height - inset.top - inset.bottom),
              rx: Math.max(0, layer.radius - inset.left),
            }),
          );
          content.setAttribute("clip-path", reference(defs, clip));
        } else if (
          inset.left === inset.right &&
          inset.top === inset.bottom &&
          inset.left === inset.top
        ) {
          const clipPathD = svgOutline(layer, inset.left);

          if (clipPathD === undefined) return undefined;
          const clip = element("clipPath");
          clip.append(element("path", { d: clipPathD }));
          content.setAttribute("clip-path", reference(defs, clip));
        } else {
          return undefined;
        }
      }

      for (const entry of children) {
        const child = scene.byId.get(entry.id) ?? entry;
        const item = branch(child, child.x - offset.x, child.y - offset.y);

        if (!item) return undefined;
        content.append(item);
      }

      group.append(content);
    }

    if (borderAboveChildren && !appendBorder()) return undefined;

    if (outline !== undefined) {
      const outlinePath = svgOutline(layer, -((outline.offset ?? 0) + outline.width / 2));

      if (outlinePath === undefined) return undefined;
      group.append(
        element("path", {
          d: outlinePath,
          fill: "none",
          stroke: outline.color,
          "stroke-opacity": outline.opacity ?? 1,
          "stroke-width": outline.width,
        }),
      );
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
    const none: readonly string[] = [];

    return { svg: native, missingFonts: none, embeddedFonts: none };
  }

  const { css, selected, missingFonts, embeddedFonts } = yield* standalone(scene, layer, "image", {
    localFonts: "file",
  });

  const bounds = exportBounds(layer, scene);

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

  return { svg, missingFonts, embeddedFonts };
});
