import { Effect } from "effect";
import type { Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { tailwindClass } from "./tailwind.ts";
import { declarations, standalone } from "./export-html.ts";
import type { CSSProperties } from "react";

const attributes = [
  "viewBox",
  "width",
  "height",
  "preserveAspectRatio",
  "overflow",
  "d",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "id",
  "layer-name",
  "data-paper-locked",
  "data-final-line",
  "data-draftroom-shader",
];

function literal(value: string | CSSProperties) {
  return JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

/** Keep the original React style values, including numeric units, before CSS serialization. */
export function exportJsx(
  root: HTMLElement,
  props: ReadonlyMap<HTMLElement, CSSProperties>,
  styles: "inline" | "tailwind" = "inline",
): string {
  function serialize(element: Element, depth: number): string {
    const tag = element.localName;
    const pad = "  ".repeat(depth);
    const pairs = [];

    for (const key of attributes) {
      const value = element.getAttribute(key);

      if (value !== null)
        pairs.push(
          key.replace(
            /^(stroke|fill)-([a-z])/,
            (_match, prop: string, letter: string) => prop + letter.toUpperCase(),
          ) +
            "={" +
            literal(value) +
            "}",
        );
    }

    const properties = element instanceof HTMLElement ? (props.get(element) ?? {}) : {};

    if (styles === "tailwind") {
      const { backgroundImage, ...rest } = properties;
      const embedded = backgroundImage?.includes('url("data:image/') === true;

      if (embedded) pairs.push("style={" + literal({ backgroundImage }) + "}");

      const classes = Array.from(declarations(embedded ? rest : properties), ([name, value]) =>
        tailwindClass(name, value),
      );

      pairs.push("className={" + literal(classes.join(" ")) + "}");
    } else pairs.push("style={" + literal(properties) + "}");
    const opening = pad + "<" + tag + " " + pairs.join(" ");
    const closing = "</" + tag + ">";
    const children = Array.from(element.children);

    if (children.length === 0) {
      const content = element.textContent;

      return content === "" ? opening + " />" : opening + ">{" + literal(content) + "}" + closing;
    }

    const body = children.map((child) => serialize(child, depth + 1));

    return [opening + ">", ...body, pad + closing].join("\n");
  }

  return serialize(root, 0);
}

/** A reusable module omits editor IDs and includes the font faces used by this branch. */
export const exportComponent = Effect.fn("jsx.component")(function* (
  scene: Scene,
  node: Layer,
  styles: "inline" | "tailwind",
) {
  const { selected, css, props } = yield* standalone(scene, node, "tsx");

  const body = exportJsx(selected, props, styles)
    .split("\n")
    .map((line) => "      " + line);

  return [
    "export default function DraftroomLayer() {",
    "  return (",
    "    <>",
    "      <style>{styles}</style>",
    ...body,
    "    </>",
    "  );",
    "}",
    "",
    "const styles = " + literal(css.textContent) + ";",
    "",
  ].join("\n");
});
