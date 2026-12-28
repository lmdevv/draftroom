import type { FontMetrics } from "./fonts.ts";
import { attribute, drawnChildren, isElement, localName } from "./dom.ts";

export type Marker =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "bullet"; readonly bullet: "disc" | "circle" | "square" };

const romans: readonly (readonly [number, string])[] = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

function roman(value: number): string {
  let rest = value;
  let text = "";

  for (const [size, numeral] of romans)
    while (rest >= size) {
      text += numeral;
      rest -= size;
    }

  return text;
}

function letters(value: number, alphabet: string): string {
  let rest = value;
  let text = "";

  while (rest > 0) {
    rest -= 1;
    text = (alphabet[rest % alphabet.length] ?? "") + text;
    rest = Math.floor(rest / alphabet.length);
  }

  return text;
}

const latin = "abcdefghijklmnopqrstuvwxyz";

const greek = "αβγδεζηθικλμνξοπρστυφχψω";

/** Write the number of a list item in the style of its list. */
export function counterText(style: string, value: number): string {
  const count = String(value);

  if (value <= 0 || value > 3_999) return count;

  switch (style) {
    case "decimal-leading-zero":
      return count.padStart(2, "0");
    case "lower-alpha":
    case "lower-latin":
      return letters(value, latin);
    case "upper-alpha":
    case "upper-latin":
      return letters(value, latin).toUpperCase();
    case "lower-greek":
      return letters(value, greek);
    case "lower-roman":
      return roman(value);
    case "upper-roman":
      return roman(value).toUpperCase();
    default:
      return count;
  }
}

/** Numbers of the items of one list. A long list would otherwise be counted once per item. */
export type ListNumbers = WeakMap<Element, ReadonlyMap<Element, number>>;

/** Number the items as the browser does from `start`, `value` and `reversed`. */
function numberItems(list: Element): ReadonlyMap<Element, number> {
  const items = drawnChildren(list).filter(
    (node): node is Element => isElement(node) && localName(node) === "li",
  );

  const reversed = list.matches("[reversed]");
  const start = Number.parseInt(attribute(list, "start") ?? "", 10);
  const numbers = new Map<Element, number>();
  let value = Number.isFinite(start) ? start : reversed ? items.length : 1;

  for (const [index, item] of items.entries()) {
    const own = Number.parseInt(attribute(item, "value") ?? "", 10);

    if (Number.isFinite(own)) value = own;
    else if (index > 0) value += reversed ? -1 : 1;
    numbers.set(item, value);
  }

  return numbers;
}

/** The bullet or number of a list item. The page only draws it, so it is not in its text. */
export function readMarker(
  item: Element,
  style: CSSStyleDeclaration,
  parent: Element | undefined,
  lists: ListNumbers,
): Marker | undefined {
  const type = style.listStyleType;

  if (!style.display.includes("list-item") || type === "none") return undefined;

  if (type === "disc" || type === "circle" || type === "square")
    return { kind: "bullet", bullet: type };

  if (type === "disclosure-closed") return { kind: "text", text: "▸" };

  if (type === "disclosure-open") return { kind: "text", text: "▾" };
  const written = /^["'](.*)["']$/s.exec(type)?.[1];

  if (written !== undefined) return { kind: "text", text: written };
  let numbers = parent === undefined ? undefined : lists.get(parent);

  if (parent !== undefined && numbers === undefined) {
    numbers = numberItems(parent);
    lists.set(parent, numbers);
  }

  return { kind: "text", text: counterText(type, numbers?.get(item) ?? 1) + "." };
}

/** Size and place of a bullet next to a line, as Chromium draws it from the font. */
export function bulletBox({ ascent }: FontMetrics) {
  const offset = Math.trunc((ascent * 2) / 3);
  const size = Math.trunc((offset + 1) / 2);

  return { size, top: Math.trunc((3 * (ascent - offset)) / 2), before: offset + 7 };
}
