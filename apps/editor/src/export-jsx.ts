import { Effect } from "effect";
import { variantValue, type ComponentProp, type Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { tailwindClass } from "./tailwind.ts";
import { declarations, standalone } from "./export-html.ts";
import type { CSSProperties } from "react";

const attributes = [
  "href",
  "rel",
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
  "vector-effect",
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
  bindings?: ReadonlyMap<Element, { prop: ComponentProp; hidden: boolean }>,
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
            /^(stroke|fill|vector)-([a-z])/,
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
      const binding = bindings?.get(element);

      if (binding?.prop.kind === "text")
        return (
          opening +
          ">{props[" +
          literal(binding.prop.name) +
          "] ?? " +
          literal(content) +
          "}" +
          closing
        );

      return content === "" ? opening + " />" : opening + ">{" + literal(content) + "}" + closing;
    }

    const body = children.map((child) => {
      const binding = bindings?.get(child);

      if (binding?.prop.kind !== "boolean") return serialize(child, depth + 1);

      const condition = "props[" + literal(binding.prop.name) + "] ?? " + String(!binding.hidden);

      return [pad + "  {(" + condition + ") && (", serialize(child, depth + 2), pad + "  )}"].join(
        "\n",
      );
    });

    const binding = bindings?.get(element);

    if (binding?.prop.kind === "text")
      return [
        opening + ">{props[" + literal(binding.prop.name) + "] ?? (<>",
        ...body,
        pad + "</>)}" + closing,
      ].join("\n");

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
  const definitions = node.componentProps ?? [];

  const variants = node.componentId
    ? Array.from(scene.byId.values()).filter((layer) => layer.variantOf === node.componentId)
    : [];

  const axes = definitions.filter((prop) => prop.kind === "variant");
  const lines: string[] = [];

  if (definitions.length > 0) {
    lines.push("export type DraftroomProps = {");

    for (const prop of definitions) {
      const type =
        prop.kind === "variant"
          ? Array.from(
              new Set([node, ...variants].map((frame) => literal(variantValue(frame, prop)))),
            ).join(" | ")
          : { boolean: "boolean", text: "string" }[prop.kind];

      lines.push("  " + literal(prop.name) + "?: " + type + ";");
    }

    lines.push("};", "", "export default function DraftroomLayer(props: DraftroomProps = {}) {");
  } else lines.push("export default function DraftroomLayer() {");
  const fonts = new Set<string>();

  for (const frame of [...variants, node]) {
    const { selected, css, props, bindings } = yield* standalone(scene, frame, "tsx", {
      definitions,
    });

    fonts.add(css.textContent);

    const body = exportJsx(selected, props, styles, bindings)
      .split("\n")
      .map((line) => "      " + line);

    const condition = axes
      .map(
        (axis) =>
          "(props[" +
          literal(axis.name) +
          "] ?? " +
          literal(axis.defaultValue) +
          ") === " +
          literal(variantValue(frame, axis)),
      )
      .join(" && ");

    const guard = frame === node ? "" : "if (" + condition + ") ";
    lines.push(
      "  " + guard + "return (",
      "    <>",
      "      <style>{styles}</style>",
      ...body,
      "    </>",
      "  );",
    );
  }

  return [
    ...lines,
    "}",
    "",
    "const styles = " + literal(Array.from(fonts).join("\n")) + ";",
    "",
  ].join("\n");
});
