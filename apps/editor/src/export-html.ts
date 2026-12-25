import { cssDeclaration } from "./react-css.ts";
import { pathElement } from "./path-art.tsx";
import { hasStack, stackMetadata } from "./stack-style.ts";
import { imageMetadata } from "./image-fill.ts";
import { borderOverlay } from "./borders.ts";
import { Effect, Predicate, Schema } from "effect";
import { typographyOf, type ComponentProp, type Camera, type Layer } from "@draftroom/core";
import type { CSSProperties } from "react";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { frameStyle, layerStyle } from "./layer-style.ts";
import { textBox, typeStyle } from "./typography.ts";

import { webFontFor, type WebFamily } from "./web-fonts.ts";

type FaceLoader = () => Promise<{
  readonly font: { readonly css: string; readonly license: string };
}>;

const fontLoaders = {
  "Inter Variable": {
    normal: () => import("./inter-normal.ts"),
    italic: () => import("./inter-italic.ts"),
  },
  "Source Serif 4 Variable": {
    normal: () => import("./source-serif-4-normal.ts"),
    italic: () => import("./source-serif-4-italic.ts"),
  },
  "JetBrains Mono Variable": {
    normal: () => import("./jetbrains-mono-normal.ts"),
    italic: () => import("./jetbrains-mono-italic.ts"),
  },
} satisfies Record<WebFamily, Record<"normal" | "italic", FaceLoader>>;

class HtmlFailure extends Schema.TaggedError<HtmlFailure, { readonly brand: unique symbol }>()(
  "HtmlFailure",
  { reason: Schema.String },
) {}

/** Normalize the renderer’s React properties for CSS and Tailwind output. */
export function* declarations(properties: CSSProperties) {
  for (const [name, value] of Object.entries<string | number | undefined>({ ...properties })) {
    if (value === undefined) continue;
    yield cssDeclaration(name, value);
  }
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

function render(
  scene: Scene,
  source: Layer | SampleViewport,
  target: Target,
  definitions: readonly ComponentProp[],
) {
  const doc = document.implementation.createHTMLDocument(
    "camera" in source ? "Viewport" : source.name,
  );

  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  doc.head.prepend(charset);
  doc.body.style.margin = "0";
  const styles = new Set<FaceLoader>();

  const props = new Map<HTMLElement, CSSProperties>();
  const bindings = new Map<Element, { prop: ComponentProp; hidden: boolean }>();

  function binding(layer: Layer, kind: "text" | "boolean") {
    return definitions.find(
      (prop) => prop.kind === kind && prop.slot === (layer.slotId ?? layer.id),
    );
  }

  function style(element: HTMLElement, properties: CSSProperties) {
    if (target === "jsx" || target === "tsx")
      props.set(element, { ...props.get(element), ...properties });
    else
      for (const [name, value] of declarations(properties)) element.style.setProperty(name, value);
  }

  function branch(node: Layer, parent?: Layer): HTMLElement {
    const text = node.kind === "Text";
    const element = doc.createElement(text ? "p" : parent === undefined ? "main" : "div");
    element.setAttribute("layer-name", node.name);

    if (target === "html") {
      element.setAttribute("data-draftroom-kind", node.kind);

      if (hasStack(node)) element.setAttribute("data-draftroom-fills", stackMetadata(node));
      else if (
        node.fillEnabled !== false &&
        !Predicate.isString(node.fill) &&
        node.fill.kind === "image"
      )
        element.setAttribute("data-draftroom-image", imageMetadata(node.fill, node.fillOpacity));
    }

    if (target === "jsx") element.id = node.id;

    if (node.locked) element.setAttribute("data-paper-locked", "");
    style(element, { boxSizing: "border-box", ...layerStyle(node, parent) });

    const edge = borderOverlay(node);

    if (node.path) element.append(pathElement(doc, node, node.path, style));
    else if (node.kind === "Frame") {
      const content = edge ? doc.createElement("div") : element;

      if (content !== element) {
        content.setAttribute("data-draftroom-contents", "");
        style(content, {
          boxSizing: "border-box",
          position: "relative",
          borderRadius: "inherit",
          height: node.heightSizing?.mode === "hug" ? undefined : "100%",
        });
        element.append(content);
      }

      style(content, frameStyle(node));

      const scroll = target === "image" ? scene.scroll.get(node.id) : undefined;

      if (target === "image" && node.overflow === "scroll") content.style.overflow = "hidden";

      for (const child of scene.children.get(node.id) ?? []) {
        const visible = binding(child, "boolean");

        if (child.hidden && !visible) continue;
        const item = branch(child, node);

        if (visible) bindings.set(item, { prop: visible, hidden: child.hidden });

        // A detached image has no interactive scrollport. Shift the painted children after flex layout.
        if (scroll !== undefined)
          item.style.translate = String(-scroll.x) + "px " + String(-scroll.y) + "px";
        content.append(item);
      }
    } else if (text) {
      const type = typographyOf(node);

      const family = webFontFor(type.family);

      if (family !== undefined)
        styles.add(fontLoaders[family][type.italic === true ? "italic" : "normal"]);
      style(element, { margin: 0, fontSize: node.fontSize, ...typeStyle(type) });
      const copy = doc.createElement("span");
      style(copy, {
        display: "block",
        whiteSpace: "pre-wrap",
        overflowWrap: "break-word",
        ...textBox(type),
      });
      copy.textContent = node.text;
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

    for (const root of scene.children.get(null) ?? []) {
      if (root.hidden) continue;
      camera.append(branch(root));
    }

    selected.append(camera);
  } else {
    // A selected child has no parent in the download. Preserve its visible size and rotation.
    const box = exportBounds(source);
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

  return { doc, styles, selected, props, bindings };
}

/** Render one layer subtree or visible viewport into an isolated HTML document. */
export function renderBranch(
  scene: Scene,
  source: Layer | SampleViewport,
  target: Target,
  definitions: readonly ComponentProp[] = [],
) {
  return Effect.try({
    try: () => render(scene, source, target, definitions),
    catch: () => new HtmlFailure({ reason: "Could not render HTML" }),
  });
}

/** Render a layer subtree or viewport together with its embedded font stylesheet. */
export const standalone = Effect.fn("html.standalone")(function* (
  scene: Scene,
  source: Layer | SampleViewport,
  target: "image" | "html" | "tsx",
  definitions: readonly ComponentProp[] = [],
) {
  const { doc, styles, selected, props, bindings } = yield* renderBranch(
    scene,
    source,
    target,
    definitions,
  );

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

  css.textContent = [
    '[data-final-line]::after { content: "\\200b" }',
    ...new Set(fonts.map((font) => font.license)),
    ...fonts.map((font) => font.css),
  ].join("\n");
  doc.head.append(css);

  return { doc, selected, css, props, bindings };
});

export const exportHtml = Effect.fn("html.export")(function* (scene: Scene, root: Layer) {
  const { doc } = yield* standalone(scene, root, "html");

  return "<!doctype html>\n" + doc.documentElement.outerHTML;
});
