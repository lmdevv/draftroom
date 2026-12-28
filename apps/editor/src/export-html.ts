import { pathElement } from "./path-art.tsx";
import { hasStack, stackMetadata } from "./stack-style.ts";
import { imageMetadata } from "./image-fill.ts";
import { shaderMetadata, shaderSurface } from "./shader-render.ts";
import { prepareShaderAssets } from "./shader-gl.ts";
import type { LiveShaderBinding } from "./shader-react.ts";
import { borderOverlay, innerMinHeight, innerRadius } from "./borders.ts";
import {
  applyLinkedBorderOverlayCss,
  applyLinkedColorCss,
  applyLinkedRunCss,
  cssLinkedColor,
} from "./color-token-css.ts";
import { Effect, Predicate, Schema } from "effect";
import {
  canStyleLayer,
  ownsAxis,
  cssDeclarations,
  freePlacement,
  googleFamilyName,
  isBreakpointArtboard,
  isFillEnabled,
  isGoogleFamily,
  isInstanceContentSlot,
  isOwnContentSlot,
  isShaderFill,
  resizeArtboardToWidth,
  sortBreakpoints,
  segmentText,
  textWrapCss,
  typographyOf,
  visibleDecoration,
  variantValue,
  type ComponentId,
  type ComponentLink,
  type ComponentProp,
  type Camera,
  type DesignFile,
  type Layer,
  type LayerId,
  isHollow,
} from "@draftroom/core";
import type { CSSProperties } from "react";
import { indexScene, type Scene } from "./geometry.ts";
import {
  embedGoogleFaces,
  trackGoogleExportFace,
  type GoogleExportFace,
} from "./google-fonts-export.ts";
import { exportBounds } from "./hierarchy.ts";
import {
  embedLocalFaces,
  trackLocalFace,
  type LocalFaceUse,
  type LocalFontUse,
} from "./local-faces.ts";
import { contentPerspective, frameStyle, layerStyle } from "./layer-style.ts";
import { runStyle, textBox, typeStyle } from "./typography.ts";

import { collectBundledLayerFonts, type FaceLoader } from "./export-fonts.ts";

/** Typed failure returned when HTML rendering or font embedding fails. */
export class HtmlFailure extends Schema.TaggedError<
  HtmlFailure,
  { readonly brand: unique symbol }
>()("HtmlFailure", { reason: Schema.String }) {}

/** Normalize the renderer’s React properties for CSS and Tailwind output. */
export function declarations(properties: CSSProperties) {
  return cssDeclarations({ ...properties });
}

type Target = "html" | "jsx" | "image" | "tsx";

/** Visible canvas viewport captured into an offscreen surface for color sampling. */
export type SampleViewport = {
  /** Stage camera transform mapping world artwork coordinates into CSS viewport pixels. */
  readonly camera: Camera;
  /** Viewport width in CSS pixels. */
  readonly width: number;
  /** Viewport height in CSS pixels. */
  readonly height: number;
  /** Requested device pixel ratio before texture-limit capping. */
  readonly ratio: number;
  /** Opaque CSS color painted behind the visible artwork. */
  readonly background: string;
};

function formatPx(value: number): string {
  return String(Number(value.toFixed(2))) + "px";
}

function safeComment(label: string): string {
  return label.replaceAll("*/", "* /").replaceAll(/[\r\n]+/g, " ");
}

/** Collect `root` and its visible descendants in document order for export and asset preparation. */
export function collectVisibleSubtree(scene: Scene, root: Layer): Layer[] {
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

/**
 * Say which linked components lose the size that their instance has here.
 *
 * Their tag comes from the project's own code, which may not take a size at all.
 */
export function linkedSizeWarnings(
  scene: Scene,
  root: Layer,
  linkedComponents: ReadonlyMap<ComponentId, LinkedComponentTarget> | undefined,
): readonly string[] {
  if (linkedComponents === undefined || linkedComponents.size === 0) return [];
  const names = new Set<string>();

  for (const layer of collectVisibleSubtree(scene, root)) {
    const target =
      layer.instanceOf === undefined ? undefined : linkedComponents.get(layer.instanceOf);

    const own = target === undefined ? undefined : layer.overrides?.[target.main.id];

    if (ownsAxis(own, "horizontal") || ownsAxis(own, "vertical")) names.add(layer.name);
  }

  if (names.size === 0) return [];

  return [
    "The code does not have the own size of " +
      Array.from(names).join(", ") +
      ", because a linked component takes its size from your project. Set it there.",
  ];
}

type ResponsiveExport = {
  readonly scene: Scene;
  readonly root: Layer;
  readonly targets: ReadonlyMap<
    LayerId,
    { readonly token: string; readonly varyX: boolean; readonly varyWidth: boolean }
  >;
  readonly css: string;
};

function buildResponsiveExport(scene: Scene, source: Layer): ResponsiveExport | undefined {
  if (
    !isBreakpointArtboard(source) ||
    source.breakpoints === undefined ||
    source.breakpoints.length === 0
  )
    return undefined;

  const descending = sortBreakpoints(source.breakpoints).toReversed();
  const widest = descending[0]?.width ?? source.width;
  const baseWidth = Math.max(source.width, widest);
  const subtree = collectVisibleSubtree(scene, source);

  const baseSheet = resizeArtboardToWidth(
    { version: 1, name: source.name, layers: subtree },
    source.id,
    baseWidth,
  );

  const baseScene = indexScene(baseSheet);
  const baseRoot = baseScene.byId.get(source.id) ?? source;
  const baseById = new Map(baseSheet.layers.map((item) => [item.id, item]));

  const variantSheets = descending.map((breakpoint) => ({
    breakpoint,
    byId: new Map(
      resizeArtboardToWidth(baseSheet, source.id, breakpoint.width).layers.map((item) => [
        item.id,
        item,
      ]),
    ),
  }));

  const targets = new Map<
    LayerId,
    { readonly token: string; readonly varyX: boolean; readonly varyWidth: boolean }
  >();

  let targetIndex = 0;

  for (const item of baseSheet.layers.slice(1)) {
    if (item.pins == null || item.pins.horizontal === "scale") continue;
    let varyX = false;
    let varyWidth = false;

    for (const variant of variantSheets) {
      const next = variant.byId.get(item.id);

      if (next === undefined) continue;

      if (next.x !== item.x) varyX = true;

      // The percentage of a Relative side covers every width.
      if (next.width !== item.width && item.widthSizing?.mode !== "relative") varyWidth = true;
    }

    if (varyX || varyWidth) {
      targets.set(item.id, { token: "bp-" + String(targetIndex++), varyX, varyWidth });
    }
  }

  // The styles in the page hold one margin and translation for every width.
  const leftOf = (layer: Layer, id: LayerId) => {
    const base = baseById.get(id) ?? layer;
    const parent = base.parent === null ? undefined : baseById.get(base.parent);

    return "left: " + formatPx(layer.x - freePlacement(base, parent, "code").shift.x) + ";";
  };

  const lines: string[] = [
    ".draftroom-artboard {",
    "  width: " + formatPx(baseWidth) + ";",
    "  max-width: 100%;",
    "}",
  ];

  for (const [id, target] of targets) {
    const base = baseById.get(id);

    if (base === undefined) continue;
    const decls: string[] = [];

    if (target.varyX) decls.push("  " + leftOf(base, id));

    if (target.varyWidth) decls.push("  width: " + formatPx(base.width) + ";");
    lines.push('[data-bp-target="' + target.token + '"] {', ...decls, "}");
  }

  for (const { breakpoint, byId } of variantSheets) {
    const width = formatPx(breakpoint.width);

    const inner: string[] = [
      "  .draftroom-artboard {",
      "    width: " + width + ";",
      "    max-width: 100%;",
      "  }",
    ];

    for (const [id, target] of targets) {
      const next = byId.get(id);

      if (next === undefined) continue;
      const decls: string[] = [];

      if (target.varyX) decls.push("    " + leftOf(next, id));

      if (target.varyWidth) decls.push("    width: " + formatPx(next.width) + ";");

      if (decls.length > 0) {
        inner.push('  [data-bp-target="' + target.token + '"] {', ...decls, "  }");
      }
    }

    lines.push(
      "/* Breakpoint: " + safeComment(breakpoint.label) + " (" + width + ") */",
      "@media (max-width: " + width + ") {",
      ...inner,
      "}",
    );
  }

  return { scene: baseScene, root: baseRoot, targets, css: lines.join("\n") };
}

/** Main component and its code export association used during linked JSX emission. */
export type LinkedComponentTarget = {
  readonly main: Layer;
  readonly link: ComponentLink;
};

/** Resolved component prop name and active value for one linked instance. */
export type LinkedPropValue = {
  readonly name: string;
  readonly value: string | boolean;
};

/** One filled or explicitly cleared content slot on a linked component instance. */
type LinkedSlotValue = {
  readonly name: string;
  readonly cleared: boolean;
  readonly children: readonly HTMLElement[];
};

/** Code link, resolved instance props, and custom slot children attached to a rendered placeholder element. */
export type LinkedInstance = {
  readonly link: ComponentLink;
  readonly props: readonly LinkedPropValue[];
  readonly slots: readonly LinkedSlotValue[];
};

/** Index all main components in the file that carry a code export link. */
export function linkedComponentIndex(
  file: DesignFile,
): ReadonlyMap<ComponentId, LinkedComponentTarget> {
  const index = new Map<ComponentId, LinkedComponentTarget>();

  for (const page of file.pages) {
    for (const layer of page.layers) {
      if (layer.componentId !== undefined && layer.componentLink !== undefined) {
        index.set(layer.componentId, { main: layer, link: layer.componentLink });
      }
    }
  }

  return index;
}

function findSlotLayer(
  scene: Scene,
  instance: Layer,
  mainId: LayerId,
  slot: LayerId,
): Layer | undefined {
  if (slot === mainId) return instance;
  const stack: Layer[] = [...(scene.children.get(instance.id) ?? [])];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || current.sourceNodeId === undefined) continue;

    if (current.sourceNodeId === slot) return current;
    const children = scene.children.get(current.id);

    if (children === undefined) continue;

    for (const child of children) stack.push(child);
  }

  return undefined;
}

function collectInstanceSlotFrames(scene: Scene, instance: Layer): readonly Layer[] {
  const result: Layer[] = [];
  const stack: Layer[] = [...(scene.children.get(instance.id) ?? [])].toReversed();

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || current.sourceNodeId === undefined) continue;

    if (isInstanceContentSlot(current)) result.push(current);
    const children = scene.children.get(current.id);

    if (children === undefined) continue;

    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];

      if (child !== undefined) stack.push(child);
    }
  }

  return result;
}

function resolveInstanceProps(
  scene: Scene,
  instance: Layer,
  main: Layer,
): readonly LinkedPropValue[] {
  const result: LinkedPropValue[] = [];

  for (const prop of main.componentProps ?? []) {
    if (prop.kind === "variant") {
      result.push({ name: prop.name, value: variantValue(instance, prop) });
      continue;
    }

    const slotLayer = findSlotLayer(scene, instance, main.id, prop.slot);

    if (prop.kind === "text") {
      result.push({
        name: prop.name,
        value: slotLayer?.text ?? instance.overrides?.[prop.slot]?.text ?? "",
      });
      continue;
    }

    const hidden = slotLayer?.hidden ?? instance.overrides?.[prop.slot]?.hidden ?? false;
    result.push({ name: prop.name, value: !hidden });
  }

  return result;
}

function cssVarRef(prefix: string, id: string | undefined, fallback: string) {
  return id === undefined ? fallback : "var(--" + prefix + "-" + id + ", " + fallback + ")";
}

/**
 * Write token variables into the styles of one element.
 *
 * A layer can export as several elements, and each token belongs on the one whose styles already
 * have its property. A path has no box paint, since its shape carries the fill.
 */
function applyTsxTokenVars(
  node: Layer,
  styles: CSSProperties,
  pixelRatio = 1,
  time?: number,
  svgGroups?: ReadonlySet<LayerId>,
): CSSProperties {
  const next: CSSProperties = applyLinkedColorCss(
    node,
    styles,
    shaderSurface(pixelRatio, time),
    svgGroups,
  );

  const tokens = node.tokenBindings;
  const numbers = node.numberBindings;

  if (tokens === undefined && numbers === undefined) return next;

  if (tokens?.opacity !== undefined && next.opacity !== undefined) {
    const pct = String(Number((node.opacity * 100).toFixed(4))) + "%";
    next.opacity = cssVarRef("opacity", tokens.opacity, pct);
  }

  if (tokens?.width !== undefined && next.width !== undefined) {
    next.width = cssVarRef("container", tokens.width, String(node.width) + "px");
  } else if (numbers?.width !== undefined && next.width !== undefined) {
    next.width = cssVarRef("number", numbers.width, String(node.width) + "px");
  }

  if (
    tokens?.minWidth !== undefined &&
    next.minWidth !== undefined &&
    node.widthSizing?.min != null
  ) {
    next.minWidth = cssVarRef("container", tokens.minWidth, String(node.widthSizing.min) + "px");
  }

  if (
    tokens?.maxWidth !== undefined &&
    next.maxWidth !== undefined &&
    node.widthSizing?.max != null
  ) {
    next.maxWidth = cssVarRef("container", tokens.maxWidth, String(node.widthSizing.max) + "px");
  }

  if (numbers?.height !== undefined && next.height !== undefined) {
    next.height = cssVarRef("number", numbers.height, String(node.height) + "px");
  }

  if (next.borderRadius !== undefined) {
    if (Predicate.isNumber(node.radius)) {
      if (tokens?.radius !== undefined)
        next.borderRadius = cssVarRef("radius", tokens.radius, String(node.radius) + "px");
      else if (numbers?.radius !== undefined)
        next.borderRadius = cssVarRef("number", numbers.radius, String(node.radius) + "px");
    } else if (
      tokens?.topLeft !== undefined ||
      tokens?.topRight !== undefined ||
      tokens?.bottomRight !== undefined ||
      tokens?.bottomLeft !== undefined ||
      numbers?.topLeft !== undefined ||
      numbers?.topRight !== undefined ||
      numbers?.bottomRight !== undefined ||
      numbers?.bottomLeft !== undefined
    ) {
      const r = node.radius;

      next.borderRadius = (["topLeft", "topRight", "bottomRight", "bottomLeft"] as const)
        .map((key) =>
          tokens?.[key] !== undefined
            ? cssVarRef("radius", tokens[key], String(r[key]) + "px")
            : cssVarRef("number", numbers?.[key], String(r[key]) + "px"),
        )
        .join(" ");
    }
  }

  if (next.padding !== undefined && node.layout !== undefined) {
    if (tokens?.padding !== undefined)
      next.padding = cssVarRef("spacing", tokens.padding, String(node.layout.padding) + "px");
    else if (numbers?.padding !== undefined)
      next.padding = cssVarRef("number", numbers.padding, String(node.layout.padding) + "px");
  }

  if (next.gap !== undefined && node.layout !== undefined) {
    const layout = node.layout;

    if (layout.direction === "grid") {
      if (
        tokens?.gap !== undefined ||
        tokens?.lineGap !== undefined ||
        numbers?.gap !== undefined ||
        numbers?.lineGap !== undefined
      ) {
        const rowExpr =
          tokens?.lineGap !== undefined
            ? cssVarRef("spacing", tokens.lineGap, String(layout.grid.rowGap) + "px")
            : cssVarRef("number", numbers?.lineGap, String(layout.grid.rowGap) + "px");

        const colExpr =
          tokens?.gap !== undefined
            ? cssVarRef("spacing", tokens.gap, String(layout.gap) + "px")
            : cssVarRef("number", numbers?.gap, String(layout.gap) + "px");

        next.gap = rowExpr + " " + colExpr;
      }
    } else if (layout.wrap?.enabled === true) {
      if (
        tokens?.gap !== undefined ||
        tokens?.lineGap !== undefined ||
        numbers?.gap !== undefined ||
        numbers?.lineGap !== undefined
      ) {
        const gapExpr =
          tokens?.gap !== undefined
            ? cssVarRef("spacing", tokens.gap, String(layout.gap) + "px")
            : cssVarRef("number", numbers?.gap, String(layout.gap) + "px");

        const lineExpr =
          tokens?.lineGap !== undefined
            ? cssVarRef("spacing", tokens.lineGap, String(layout.wrap.gap) + "px")
            : cssVarRef("number", numbers?.lineGap, String(layout.wrap.gap) + "px");

        next.gap = layout.direction === "row" ? lineExpr + " " + gapExpr : gapExpr + " " + lineExpr;
      }
    } else if (tokens?.gap !== undefined) {
      next.gap = cssVarRef("spacing", tokens.gap, String(layout.gap) + "px");
    } else if (numbers?.gap !== undefined) {
      next.gap = cssVarRef("number", numbers.gap, String(layout.gap) + "px");
    }
  }

  if (tokens?.fontFamily !== undefined && Predicate.isString(next.fontFamily)) {
    next.fontFamily = cssVarRef("font", tokens.fontFamily, next.fontFamily);
  }

  if (tokens?.fontWeight !== undefined && next.fontWeight !== undefined) {
    next.fontWeight = cssVarRef("font-weight", tokens.fontWeight, String(next.fontWeight));
  }

  if (tokens?.fontSize !== undefined && next.fontSize !== undefined) {
    next.fontSize = cssVarRef("text", tokens.fontSize, String(node.fontSize) + "px");
  }

  if (tokens?.lineHeight !== undefined && next.lineHeight !== undefined) {
    next.lineHeight = cssVarRef("leading", tokens.lineHeight, String(next.lineHeight));
  }

  if (tokens?.letterSpacing !== undefined && next.letterSpacing !== undefined) {
    const fallback = Predicate.isNumber(next.letterSpacing)
      ? String(next.letterSpacing) + "px"
      : next.letterSpacing;

    next.letterSpacing = cssVarRef("tracking", tokens.letterSpacing, fallback);
  }

  return next;
}

function render(
  scene: Scene,
  source: Layer | SampleViewport,
  target: Target,
  definitions: readonly ComponentProp[],
  pixelRatio = 1,
  linkedComponents?: ReadonlyMap<ComponentId, LinkedComponentTarget>,
  liveShaders = false,
  time?: number,
) {
  const responsive =
    target === "html" && !("camera" in source) ? buildResponsiveExport(scene, source) : undefined;

  const activeScene = responsive?.scene ?? scene;

  const doc = document.implementation.createHTMLDocument(
    "camera" in source ? "Viewport" : source.name,
  );

  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  doc.head.prepend(charset);

  if (responsive !== undefined) {
    const viewport = doc.createElement("meta");
    viewport.setAttribute("name", "viewport");
    viewport.setAttribute("content", "width=device-width, initial-scale=1");
    doc.head.append(viewport);
  }

  doc.body.style.margin = "0";
  const styles = new Set<FaceLoader>();
  const googleFaces = new Map<string, GoogleExportFace & { text: string }>();
  const localFaces = new Map<string, LocalFaceUse>();

  const props = new Map<HTMLElement, CSSProperties>();
  const webkitBackdrops = new Map<HTMLElement, string>();
  const preservedDecls = new Map<HTMLElement, [string, string][]>();
  const bindings = new Map<Element, { prop: ComponentProp; hidden: boolean }>();
  const slotBindings = new Map<Element, string>();
  const linked = new Map<Element, LinkedInstance>();
  const liveShaderBindings = new Map<Element, LiveShaderBinding>();
  const emitTokenVars = target === "tsx" || target === "html";

  function binding(layer: Layer, kind: "text" | "boolean") {
    return definitions.find(
      (prop) => prop.kind === kind && prop.slot === (layer.slotId ?? layer.id),
    );
  }

  function style(element: HTMLElement, properties: CSSProperties) {
    if (target === "jsx" || target === "tsx")
      props.set(element, { ...props.get(element), ...properties });
    else {
      for (const [name, value] of declarations(properties)) {
        element.style.setProperty(name, value);

        // JSDOM drops CSS Color 4 values like `color-mix()` or `background-blend-mode`; keep them in the output HTML.
        if (
          target === "html" &&
          element.style.getPropertyValue(name) === "" &&
          (name === "background-blend-mode" || value.includes("var(--"))
        ) {
          const list = preservedDecls.get(element) ?? [];
          list.push([name, value]);
          preservedDecls.set(element, list);
        }
      }

      if (target === "html" && Predicate.isString(properties.WebkitBackdropFilter))
        webkitBackdrops.set(element, properties.WebkitBackdropFilter);
    }
  }

  function styleForTarget(node: Layer, properties: CSSProperties): CSSProperties {
    if (target === "tsx")
      return applyTsxTokenVars(node, properties, pixelRatio, time, activeScene.svgGroups);

    if (target === "html")
      return applyLinkedColorCss(
        node,
        properties,
        shaderSurface(pixelRatio, time),
        activeScene.svgGroups,
      );

    return properties;
  }

  function branch(node: Layer, parent?: Layer): HTMLElement {
    if (
      (target === "jsx" || target === "tsx") &&
      node.instanceOf !== undefined &&
      linkedComponents !== undefined
    ) {
      const linkedTarget = linkedComponents.get(node.instanceOf);

      if (linkedTarget !== undefined) {
        const element = doc.createElement("div");
        const slots: LinkedSlotValue[] = [];

        for (const slotFrame of collectInstanceSlotFrames(activeScene, node)) {
          const slotName = slotFrame.contentSlot;

          if (slotName === undefined) continue;

          const own = (activeScene.children.get(slotFrame.id) ?? []).filter(
            (child) => child.sourceNodeId === undefined,
          );

          const custom = own.filter((child) => !child.hidden);

          if (custom.length > 0) {
            slots.push({
              name: slotName,
              cleared: false,
              children: custom.map((child) => branch(child, slotFrame)),
            });
          } else if (own.length > 0 || slotFrame.contentSlotCleared === true) {
            slots.push({ name: slotName, cleared: true, children: [] });
          }
        }

        linked.set(element, {
          link: linkedTarget.link,
          props: resolveInstanceProps(activeScene, node, linkedTarget.main),
          slots,
        });

        return element;
      }
    }

    const text = node.kind === "Text";
    const element = doc.createElement(text ? "p" : parent === undefined ? "main" : "div");
    element.setAttribute("layer-name", node.name);

    if (target === "html") {
      element.setAttribute("data-draftroom-kind", node.kind);

      if (hasStack(node)) element.setAttribute("data-draftroom-fills", stackMetadata(node));
      else if (isFillEnabled(node) && !Predicate.isString(node.fill) && node.fill.kind === "image")
        element.setAttribute("data-draftroom-image", imageMetadata(node.fill, node.fillOpacity));
    }

    if (
      (target === "html" || target === "jsx" || target === "tsx") &&
      !hasStack(node) &&
      isFillEnabled(node) &&
      canStyleLayer(node, activeScene.svgGroups) &&
      isShaderFill(node.fill)
    )
      element.setAttribute("data-draftroom-shader", shaderMetadata(node.fill, node.fillOpacity));

    if (target === "jsx") {
      element.id = node.id;

      if (node.contentSlot !== undefined)
        element.setAttribute("data-content-slot", node.contentSlot);

      if (node.contentSlotCleared === true)
        element.setAttribute("data-content-slot-cleared", "true");
    }

    if (node.locked) element.setAttribute("data-paper-locked", "");

    const emitLiveShader =
      liveShaders &&
      (target === "jsx" || target === "tsx") &&
      !node.path &&
      !text &&
      !hasStack(node) &&
      isFillEnabled(node) &&
      canStyleLayer(node, activeScene.svgGroups) &&
      isShaderFill(node.fill);

    if (emitLiveShader && isShaderFill(node.fill))
      liveShaderBindings.set(element, {
        fill: node.fill,
        opacity: node.fillOpacity ?? 1,
        radius: innerRadius(node),
      });

    const baseLayerStyle = layerStyle(node, parent, {
      pixelRatio,
      liveShader: emitLiveShader,
      hollow: isHollow(node, activeScene.children.get(node.id)),
      svgGroup: activeScene.svgGroups.has(node.id),
      roundRelative: target === "image",
      ...(time !== undefined && { time }),
    });

    const bpTarget = responsive?.targets.get(node.id);

    if (bpTarget !== undefined) {
      element.setAttribute("data-bp-target", bpTarget.token);

      if (bpTarget.varyX) baseLayerStyle.left = undefined;

      if (bpTarget.varyWidth) baseLayerStyle.width = undefined;
    }

    style(
      element,
      styleForTarget(node, {
        ...(text && { margin: 0 }),
        boxSizing: "border-box",
        ...baseLayerStyle,
      }),
    );

    const edge = emitTokenVars
      ? applyLinkedBorderOverlayCss(node, borderOverlay(node))
      : borderOverlay(node);

    if (node.path) {
      const svg = pathElement(doc, node, node.path, style, pixelRatio, time);

      if (emitTokenVars) {
        const pathEl = svg.querySelector("path");

        if (pathEl !== null) {
          if (node.fillToken !== undefined && Predicate.isString(node.fill) && !hasStack(node)) {
            const currentFill = pathEl.getAttribute("fill");

            if (currentFill !== null && currentFill !== "none" && currentFill !== "transparent")
              pathEl.setAttribute("fill", cssLinkedColor(node.fill, node.fillToken, 1));
          }

          if (node.border?.colorToken !== undefined) {
            const currentStroke = pathEl.getAttribute("stroke");

            if (currentStroke !== null && currentStroke !== "none")
              pathEl.setAttribute(
                "stroke",
                cssLinkedColor(node.border.color, node.border.colorToken, 1),
              );
          }
        }
      }

      element.append(svg);
    } else if (node.kind === "Frame") {
      const content = edge ? doc.createElement("div") : element;

      if (content !== element) {
        content.setAttribute("data-draftroom-contents", "");
        style(content, {
          boxSizing: "border-box",
          position: "relative",
          borderRadius: innerRadius(node),
          height: node.heightSizing?.mode === "hug" ? undefined : "100%",
          minHeight: innerMinHeight(node),
          ...contentPerspective(node),
        });
        element.append(content);
      }

      style(
        content,
        target === "tsx" ? applyTsxTokenVars(node, frameStyle(node)) : frameStyle(node),
      );

      if (target === "tsx" && isOwnContentSlot(node) && node.contentSlot !== undefined) {
        slotBindings.set(content, node.contentSlot);
      }

      const scroll = target === "image" ? activeScene.scroll.get(node.id) : undefined;

      if (target === "image" && node.overflow === "scroll") content.style.overflow = "hidden";

      for (const child of activeScene.children.get(node.id) ?? []) {
        const visible = binding(child, "boolean");

        if (child.hidden && !visible) continue;
        const item = branch(child, node);

        if (visible) bindings.set(item, { prop: visible, hidden: child.hidden });

        // A detached image has no interactive scrollport. Shift the painted children after flex layout.
        if (scroll !== undefined) {
          const dx = String(-scroll.x) + "px";
          const dy = String(-scroll.y) + "px";
          const current = item.style.translate.trim();

          if (current === "" || current.toLowerCase() === "none") {
            item.style.translate = dx + " " + dy;
          } else {
            const parts = current.split(/\s+/);
            const curX = parts[0] ?? "0px";
            const curY = parts[1] ?? "0px";
            const curZ = parts[2];

            item.style.translate =
              "calc(" +
              curX +
              " + " +
              dx +
              ") calc(" +
              curY +
              " + " +
              dy +
              ")" +
              (curZ !== undefined ? " " + curZ : "");
          }
        }

        content.append(item);
      }
    } else if (text) {
      const type = typographyOf(node);

      const isBundled = collectBundledLayerFonts(type, node.runs, styles);

      if (!isBundled && isGoogleFamily(type.family)) {
        trackGoogleExportFace(googleFaces, {
          family: googleFamilyName(type.family),
          style: type.italic === true ? "italic" : "normal",
          weight: type.weight,
          ...(type.axes !== undefined && { axes: type.axes }),
          ...(type.opticalSizing !== undefined && { opticalSizing: type.opticalSizing }),
          text: node.text,
        });
      } else if (!isBundled && type.family.startsWith("local:")) {
        trackLocalFace(localFaces, {
          family: type.family,
          italic: type.italic === true,
          weight: type.weight,
          text: node.text,
        });
      }

      const textStyles: CSSProperties = {
        fontSize: node.fontSize,
        ...typeStyle(type, node.runs),
      };

      style(element, styleForTarget(node, textStyles));

      const copy = doc.createElement("span");
      style(copy, {
        display: "block",
        whiteSpace: "pre-wrap",
        overflowWrap: "break-word",
        ...textWrapCss(node, type),
        ...textBox(type),
      });

      if (node.runs && node.runs.length > 0) {
        if (target === "html") copy.dataset.draftroomDecoration = visibleDecoration(type);

        for (const run of segmentText(node.text, node.runs)) {
          const part = doc.createElement(run.href === undefined ? "span" : "a");

          if (run.href !== undefined) {
            part.setAttribute("href", run.href);
            part.setAttribute("rel", "noopener noreferrer");
          }

          if (!isBundled && isGoogleFamily(type.family)) {
            const runItalic = run.italic ?? type.italic === true;

            const runWeight =
              run.weight ?? (run.bold === undefined ? type.weight : run.bold ? 800 : 400);

            if (runItalic !== (type.italic === true) || runWeight !== type.weight) {
              trackGoogleExportFace(googleFaces, {
                family: googleFamilyName(type.family),
                style: runItalic ? "italic" : "normal",
                weight: runWeight,
                ...(type.axes !== undefined && { axes: type.axes }),
                ...(type.opticalSizing !== undefined && { opticalSizing: type.opticalSizing }),
                text: run.text,
              });
            }
          } else if (!isBundled && type.family.startsWith("local:")) {
            trackLocalFace(localFaces, {
              family: type.family,
              italic: run.italic ?? type.italic === true,
              weight: run.weight ?? (run.bold === undefined ? type.weight : run.bold ? 800 : 400),
              text: run.text,
            });
          }

          if (target === "html") {
            if (run.bold !== undefined) {
              part.dataset.draftroomBold = String(run.bold);

              if (run.weight !== undefined) part.dataset.draftroomExplicitWeight = "";
            }

            if (run.decoration === undefined) part.dataset.draftroomInheritedDecoration = "";
          }

          style(
            part,
            emitTokenVars ? applyLinkedRunCss(run, type, runStyle(run, type)) : runStyle(run, type),
          );
          part.textContent = run.text;
          copy.append(part);
        }
      } else copy.textContent = node.text;
      const content = binding(node, "text");

      if (content) bindings.set(copy, { prop: content, hidden: false });

      if (node.text === "" || node.text.endsWith("\n")) copy.setAttribute("data-final-line", "");
      element.append(copy);
    }

    if (edge) {
      const line = doc.createElement("span");
      line.setAttribute("data-draftroom-border", node.border?.placement ?? "inside");
      line.setAttribute("aria-hidden", "true");
      style(line, edge);
      element.append(line);
    }

    return element;
  }

  let selected: HTMLElement;

  if ("camera" in source) {
    selected = doc.createElement("div");
    style(selected, {
      position: "relative",
      width: source.width,
      height: source.height,
      overflow: "hidden",
      background: source.background,
    });

    const camera = doc.createElement("div");
    style(camera, {
      position: "absolute",
      left: 0,
      top: 0,
      transformOrigin: "0 0",
      transform:
        "translate(" +
        String(source.camera.x) +
        "px," +
        String(source.camera.y) +
        "px) scale(" +
        String(source.camera.zoom) +
        ")",
    });

    for (const root of activeScene.children.get(null) ?? []) {
      if (root.hidden) continue;
      camera.append(branch(root));
    }

    selected.append(camera);
  } else if (responsive !== undefined) {
    const box = exportBounds(responsive.root, activeScene);
    selected = branch(responsive.root);
    selected.classList.add("draftroom-artboard");
    selected.style.removeProperty("width");
    style(selected, {
      position: "relative",
      left: responsive.root.x - box.x,
      top: responsive.root.y - box.y,
      height: responsive.root.height,
    });
  } else {
    // A selected child has no parent in the download. Preserve its visible size and rotation.
    const box = exportBounds(source, activeScene);
    selected = branch(source);
    style(selected, {
      position: "relative",
      left: source.x - box.x,
      top: source.y - box.y,
      width: source.width,
      height: source.height,
    });
  }

  doc.body.append(selected);

  for (const [element, value] of webkitBackdrops) {
    const current = element.getAttribute("style") ?? "";

    if (!current.includes("-webkit-backdrop-filter:")) {
      const separator = current === "" || current.trimEnd().endsWith(";") ? " " : "; ";
      element.setAttribute(
        "style",
        (current === "" ? "" : current + separator) + "-webkit-backdrop-filter: " + value + ";",
      );
    }
  }

  for (const [element, list] of preservedDecls) {
    let current = element.getAttribute("style") ?? "";

    for (const [name, value] of list) {
      if (!current.includes(name + ":")) {
        const separator = current === "" || current.trimEnd().endsWith(";") ? " " : "; ";
        current = (current === "" ? "" : current + separator) + name + ": " + value + ";";
      }
    }

    element.setAttribute("style", current);
  }

  return {
    doc,
    styles,
    googleFaces,
    localFaces,
    selected,
    props,
    bindings,
    slotBindings,
    linked,
    liveShaders: liveShaderBindings,
    responsiveCss: responsive?.css,
  };
}

type RenderOptions = {
  readonly definitions?: readonly ComponentProp[];
  readonly pixelRatio?: number;
  readonly linkedComponents?: ReadonlyMap<ComponentId, LinkedComponentTarget>;
  readonly liveShaders?: boolean;
  readonly time?: number;
  readonly skipAssetPrepare?: boolean;
  /** Where installed fonts go. Code names them only, and never holds font files. */
  readonly localFonts?: LocalFontUse;
};

/** Render one layer subtree or visible viewport into an isolated HTML document. */
export const renderBranch = Effect.fn("html.renderBranch")(function* (
  scene: Scene,
  source: Layer | SampleViewport,
  target: Target,
  options: RenderOptions = {},
) {
  const skipShaderRaster =
    options.skipAssetPrepare === true ||
    (options.liveShaders === true && (target === "jsx" || target === "tsx"));

  if (!skipShaderRaster) {
    const layers =
      "camera" in source
        ? Array.from(scene.byId.values()).filter((layer) => !layer.hidden)
        : collectVisibleSubtree(scene, source);

    yield* prepareShaderAssets(layers);
  }

  return yield* Effect.try({
    try: () =>
      render(
        scene,
        source,
        target,
        options.definitions ?? [],
        options.pixelRatio ?? 1,
        options.linkedComponents,
        options.liveShaders ?? false,
        options.time,
      ),
    catch: () => new HtmlFailure({ reason: "Could not render HTML" }),
  });
});

/** Render a layer subtree or viewport together with its embedded font stylesheet. */
export const standalone = Effect.fn("html.standalone")(function* (
  scene: Scene,
  source: Layer | SampleViewport,
  target: "image" | "html" | "tsx",
  options: RenderOptions = {},
) {
  const {
    doc,
    styles,
    googleFaces,
    localFaces,
    selected,
    props,
    bindings,
    slotBindings,
    linked,
    liveShaders,
    responsiveCss,
  } = yield* renderBranch(scene, source, target, options);

  const css = doc.createElement("style");

  const fonts = yield* Effect.forEach(
    styles,
    (face) =>
      Effect.tryPromise({
        try: async () => (await face()).font,
        catch: () => new HtmlFailure({ reason: "Could not embed fonts" }),
      }),
    { concurrency: 2 },
  );

  const google = yield* embedGoogleFaces(googleFaces);

  const local =
    target === "tsx"
      ? undefined
      : yield* embedLocalFaces(
          localFaces,
          options.localFonts ?? (target === "html" ? "file" : "picture"),
        );

  const allFonts = [...fonts, ...google.fonts, ...(local?.fonts ?? [])];
  const missingFonts = [...google.missing, ...(local?.missing ?? [])];
  const embeddedFonts = local?.embedded ?? [];

  css.textContent = [
    '[data-final-line]::after { content: "\\200b" }',
    ...(responsiveCss !== undefined ? [responsiveCss] : []),
    ...new Set(allFonts.flatMap((font) => (font.license === "" ? [] : [font.license]))),
    ...allFonts.map((font) => font.css),
  ].join("\n");
  doc.head.append(css);

  return {
    doc,
    selected,
    css,
    props,
    bindings,
    slotBindings,
    linked,
    liveShaders,
    missingFonts,
    embeddedFonts,
  };
});

export const exportHtml = Effect.fn("html.export")(function* (scene: Scene, root: Layer) {
  const { doc, missingFonts, embeddedFonts } = yield* standalone(scene, root, "html");

  return {
    html: "<!doctype html>\n" + doc.documentElement.outerHTML,
    missingFonts,
    embeddedFonts,
  };
});
