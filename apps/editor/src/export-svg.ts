import { Effect, Predicate, Schema } from "effect";
import {
  activeOtherStyles,
  boxShadowCss,
  drawnLayer,
  hasStack,
  hasVisibleFilters,
  isFillEnabled,
  itemStyleProperties,
  layerSvgTransform,
  paintOrder,
  visibleOutline,
  type Layer,
} from "@draftroom/core";
import { standalone } from "./export-html.ts";
import { contentOffset, drawnScene, type Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { pathElement } from "./path-art.tsx";
import { surfaceSvg } from "./raster.ts";
import {
  boxAttribute,
  boxMetadata,
  contentsAttribute,
  dropShadowFilter,
  svgBox,
  svgElement,
  svgPaint,
  type SvgObstacle,
} from "./svg-box.ts";
import { svgOutline } from "./svg-shape.ts";

class VectorFailure extends Schema.TaggedError<VectorFailure, { readonly brand: unique symbol }>()(
  "VectorFailure",
  {},
) {}

/** Whether an extra style does more than place the layer. The scene has the place and size already. */
function changesLook(layer: Layer): boolean {
  const styles = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled) ?? {};

  return Object.keys(styles).some(
    (name) => !itemStyleProperties.has(name) && name !== "aspect-ratio" && name !== "isolation",
  );
}

function nativeSvg(scene: Scene, source: Layer): string | SvgObstacle {
  const bounds = exportBounds({ ...source, x: 0, y: 0 }, scene);

  const svg = svgElement("svg", {
    width: bounds.width,
    height: bounds.height,
    viewBox: [bounds.x, bounds.y, bounds.width, bounds.height].join(" "),
    "aria-label": source.name,
  });

  const defs = svgElement("defs");

  function branch(layer: Layer, x: number, y: number): Element | SvgObstacle {
    if (layer.kind === "Text") return { obstacle: "text" };

    if (hasVisibleFilters(layer.filters)) return { obstacle: "layer effects" };

    if (changesLook(layer)) return { obstacle: "extra styles" };

    if (layer.blendMode && layer.blendMode !== "normal") return { obstacle: "blend mode" };

    const group = svgElement("g", {
      "aria-label": layer.name,
      opacity: layer.opacity,
      transform: layerSvgTransform(layer, x, y),
      ...((layer.group === true || layer.path !== undefined) && {
        [boxAttribute]: boxMetadata(layer),
      }),
    });

    if (layer.path) {
      if (hasStack(layer)) return { obstacle: "stacked fills" };

      if (visibleOutline(layer.outline) !== undefined) return { obstacle: "outline of a path" };

      if (boxShadowCss(layer) !== undefined) return { obstacle: "box shadow of a path" };
      const fill = isFillEnabled(layer) ? svgPaint(defs, layer, layer.fill) : "none";

      if (!Predicate.isString(fill)) return fill;
      const path = pathElement(document, { ...layer, fill }, layer.path).querySelector("path");

      if (!path) return { obstacle: "path" };
      const shadow = dropShadowFilter(defs, layer);

      if (shadow !== undefined) group.setAttribute("filter", shadow);
      group.append(path);

      return group;
    }

    const box = svgBox(defs, layer);

    if ("obstacle" in box) return box;

    if (box.filter !== undefined) group.setAttribute("filter", box.filter);
    group.append(...box.below);

    const children = paintOrder(
      layer,
      (scene.children.get(layer.id) ?? []).filter((child) => !child.hidden),
    );

    if (children.length > 0) {
      const offset = contentOffset(scene, layer);
      const clip = box.clip();

      const content = svgElement("g", {
        ...(layer.group === true && { [contentsAttribute]: "" }),
        ...(clip !== undefined && { "clip-path": clip }),
      });

      for (const entry of children) {
        const child = scene.byId.get(entry.id) ?? entry;
        const item = branch(child, child.x - offset.x, child.y - offset.y);

        if ("obstacle" in item) return item;
        content.append(item);
      }

      group.append(content);
    }

    group.append(...box.above);

    if (!group.childElementCount)
      group.append(svgElement("path", { d: svgOutline(layer, 0) ?? "", fill: "none" }));

    return group;
  }

  const root = branch(source, 0, 0);

  if ("obstacle" in root) return root;

  if (defs.childElementCount) svg.append(defs);
  svg.append(root);

  return new XMLSerializer().serializeToString(svg);
}

/**
 * Prefer native shapes. Keep an unsupported branch together so CSS compositing and layout survive.
 *
 * @returns The file, and the style that native shapes cannot show, if there is one.
 */
export const exportSvg = Effect.fn("svg.export")(function* (source: Scene, target: Layer) {
  const scene = drawnScene(source);
  const layer = drawnLayer(target, source.svgGroups);

  const native = yield* Effect.try({
    try: () => nativeSvg(scene, layer),
    catch: () => new VectorFailure(),
  });

  if (Predicate.isString(native)) {
    const none: readonly string[] = [];

    return { svg: native, missingFonts: none, embeddedFonts: none, obstacle: undefined };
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

  return { svg, missingFonts, embeddedFonts, obstacle: native.obstacle };
});
