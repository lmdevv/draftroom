import { Effect, Predicate, Schema } from "effect";
import { typographyOf, type Layer } from "@draftroom/core";
import type { CSSProperties } from "react";
import type { Scene } from "./geometry.ts";
import { enclosingBox } from "./hierarchy.ts";
import { frameStyle, layerStyle } from "./layer-style.ts";
import { textBox, typeStyle } from "./typography.ts";

class HtmlFailure extends Schema.TaggedError<HtmlFailure, { readonly brand: unique symbol }>()(
  "HtmlFailure",
  { reason: Schema.String },
) {}

const unitless = new Set(["opacity", "zIndex", "fontWeight", "lineHeight", "WebkitLineClamp"]);

/** Normalize the renderer’s React properties for CSS and Tailwind output. */
export function* declarations(properties: CSSProperties) {
  for (const [name, value] of Object.entries<string | number | undefined>({ ...properties })) {
    if (value === undefined) continue;
    const css = name.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
    const unit = Predicate.isNumber(value) && !unitless.has(name) ? "px" : "";
    yield [css, String(value) + unit] as const;
  }
}

type Target = "html" | "jsx" | "image" | "tsx";

function render(scene: Scene, root: Layer, target: Target) {
  const doc = document.implementation.createHTMLDocument(root.name);
  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  doc.head.prepend(charset);
  doc.body.style.margin = "0";
  const styles = new Set<"normal" | "italic">();

  const props = new Map<HTMLElement, CSSProperties>();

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

    if (target === "html") element.setAttribute("data-draftroom-kind", node.kind);

    if (target === "jsx") element.id = node.id;

    if (node.locked) element.setAttribute("data-paper-locked", "");
    style(element, { boxSizing: "border-box", ...layerStyle(node, parent) });

    if (node.kind === "Frame") {
      style(element, frameStyle(node));

      const scroll = target === "image" ? scene.scroll.get(node.id) : undefined;

      if (target === "image" && node.overflow === "scroll") element.style.overflow = "hidden";

      for (const child of scene.children.get(node.id) ?? []) {
        if (child.hidden) continue;
        const item = branch(child, node);

        // A detached image has no interactive scrollport. Shift the painted children after flex layout.
        if (scroll !== undefined)
          item.style.translate = String(-scroll.x) + "px " + String(-scroll.y) + "px";
        element.append(item);
      }
    } else if (text) {
      const type = typographyOf(node);

      if (type.family === "Inter Variable") styles.add(type.italic === true ? "italic" : "normal");
      style(element, { margin: 0, fontSize: node.fontSize, ...typeStyle(type) });
      const copy = doc.createElement("span");
      style(copy, {
        display: "block",
        whiteSpace: "pre-wrap",
        overflowWrap: "break-word",
        ...textBox(type),
      });
      copy.textContent = node.text;

      if (node.text === "" || node.text.endsWith("\n")) copy.setAttribute("data-final-line", "");
      element.append(copy);
    }

    return element;
  }

  // A selected child has no parent in the download. Preserve its visible size and rotation.
  const box = enclosingBox([root]);
  const selected = branch(root);
  style(selected, {
    position: "relative",
    left: root.x - box.x,
    top: root.y - box.y,
    width: root.width,
    height: root.height,
  });
  doc.body.append(selected);

  return { doc, styles, selected, props };
}

export function renderBranch(scene: Scene, root: Layer, target: Target) {
  return Effect.try({
    try: () => render(scene, root, target),
    catch: () => new HtmlFailure({ reason: "Could not render HTML" }),
  });
}

export const standalone = Effect.fn("html.standalone")(function* (
  scene: Scene,
  root: Layer,
  target: "image" | "html" | "tsx",
) {
  const { doc, styles, selected, props } = yield* renderBranch(scene, root, target);
  const css = doc.createElement("style");

  const fonts = yield* Effect.forEach(
    styles,
    (face) =>
      Effect.tryPromise({
        try: async () =>
          face === "normal"
            ? (await import("./inter-normal.ts")).font
            : (await import("./inter-italic.ts")).font,
        catch: () => new HtmlFailure({ reason: "Could not embed fonts" }),
      }),
    { concurrency: 2 },
  );

  css.textContent = [
    '[data-final-line]::after { content: "\\200b" }',
    fonts[0]?.license ?? "",
    ...fonts.map((font) => font.css),
  ].join("\n");
  doc.head.append(css);

  return { doc, selected, css, props };
});

export const exportHtml = Effect.fn("html.export")(function* (scene: Scene, root: Layer) {
  const { doc } = yield* standalone(scene, root, "html");

  return "<!doctype html>\n" + doc.documentElement.outerHTML;
});
