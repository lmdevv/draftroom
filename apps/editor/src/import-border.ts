import { Equal } from "effect";
import { borderStyles, type BorderEdge } from "@draftroom/core";
import { importColor, importStroke } from "./import-paint.ts";

const keywordWidths = new Map([
  ["thin", 1],
  ["medium", 3],
  ["thick", 5],
  ["", 3],
  ["initial", 3],
]);

/** Read longhands because a browser returns an empty shorthand for mixed sides. */
export function importBorder(
  style: CSSStyleDeclaration,
  current: { readonly color: string; readonly opacity: number },
) {
  let skipped = false;

  function read(side: string): BorderEdge {
    const key = "border-" + side + "-";
    const kind = style.getPropertyValue(key + "style");
    const rawColor = style.getPropertyValue(key + "color");
    const color = importColor(rawColor);
    const paint = color ?? current;

    if (["", "none", "hidden", "initial"].includes(kind)) return importStroke(0, paint);
    const pattern = borderStyles.find((value) => value === kind);
    const width = style.getPropertyValue(key + "width");

    const size = width.endsWith("px") ? Number.parseFloat(width) : keywordWidths.get(width);

    if (
      !pattern ||
      size === undefined ||
      !Number.isFinite(size) ||
      (!color && !["", "currentcolor", "initial"].includes(rawColor.toLowerCase()))
    ) {
      skipped = true;

      return importStroke(0, paint);
    }

    const stroke = importStroke(size, paint);

    return pattern === "solid" ? stroke : { ...stroke, style: pattern };
  }

  const top = read("top");
  const right = read("right");
  const bottom = read("bottom");
  const left = read("left");
  const sides = [right, bottom, left];

  if (!top.width && sides.every((edge) => edge.width === 0)) return { border: undefined, skipped };

  const border = sides.every((edge) => Equal.equals(edge, top))
    ? top
    : { ...top, sides: { right, bottom, left } };

  return { border, skipped };
}
