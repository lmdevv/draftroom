import {
  lineHeightFactor,
  nameFromText,
  typographyOf,
  type Layer,
  type Point,
} from "@draftroom/core";
import type { LayerSource } from "./copy-layer.ts";
import { readsSlowly } from "./import-limits.ts";
import { cssFontFamily } from "./typography.ts";

/** Anything else, such as a box, a picture or a table, is worth keeping as layers. */
const wordTags = new Set(
  (
    "html head meta title body p br span b strong i em u s small sub sup mark a font code " +
    "h1 h2 h3 h4 h5 h6 ul ol li blockquote pre"
  )
    .toUpperCase()
    .split(" "),
);

function onlyWords(html: string) {
  if (readsSlowly(html)) return false;
  const { documentElement } = new DOMParser().parseFromString(html, "text/html");

  return Array.from(documentElement.querySelectorAll("*")).every((item) =>
    wordTags.has(item.tagName),
  );
}

/** The clipboard's words when it holds nothing richer, such as a sentence copied from a page. */
export function pastedWords(plain: string, source: LayerSource): string | undefined {
  if (plain.trim() === "") return undefined;

  const words =
    source.format === "unsupported" ||
    (source.format === "html" && source.text !== plain && onlyWords(source.text));

  return words ? plain.replaceAll(/\r\n?/g, "\n") : undefined;
}

/** Fit a new text layer to its words, with its middle at the given point. */
export async function pastedText(draft: Layer, text: string, middle: Point): Promise<Layer> {
  const { family, weight, italic, letterSpacing, lineHeight } = typographyOf(draft);
  const { fontSize } = draft;
  const slant = italic === true ? "italic " : "";
  const font = slant + String(weight) + " " + String(fontSize) + "px " + cssFontFamily(family);
  const lines = text.split("\n");
  const context = document.createElement("canvas").getContext("2d");
  let width = 1;

  if (context !== null) {
    // The words still arrive when the font does not. They are then a little off center.
    await document.fonts.load(font, text).catch(() => []);
    const spacing = Number.parseFloat(letterSpacing);
    const tracking = letterSpacing.endsWith("%") ? (spacing / 100) * fontSize : spacing;
    context.font = font;
    context.letterSpacing = String(tracking) + "px";
    width = Math.max(1, ...lines.map((line) => Math.ceil(context.measureText(line).width)));
  }

  const height = lines.length * lineHeightFactor(lineHeight, fontSize) * fontSize;

  return {
    ...draft,
    name: nameFromText(text),
    text,
    x: Math.round(middle.x - width / 2),
    y: Math.round(middle.y - height / 2),
    width,
    height,
  };
}
