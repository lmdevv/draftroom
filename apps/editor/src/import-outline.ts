import { outlineStyles, type Outline } from "@draftroom/core";
import { importColor, importStroke } from "./import-paint.ts";

const keywordWidths = new Map([
  ["thin", 1],
  ["medium", 3],
  ["thick", 5],
  ["", 3],
  ["initial", 3],
]);

function pixelOffset(raw: string): number | undefined {
  const trimmed = raw.trim();

  if (trimmed === "" || trimmed === "0" || trimmed === "0px" || trimmed === "initial") return 0;

  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(trimmed)) return undefined;
  const parsed = Number.parseFloat(trimmed);

  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Read CSS `outline-*` longhands into Draftroom's outline model. */
export function importOutline(
  style: CSSStyleDeclaration,
  current: { readonly color: string; readonly opacity: number },
) {
  const kind = style.getPropertyValue("outline-style");

  if (["", "none", "hidden", "initial"].includes(kind)) {
    return { outline: undefined, skipped: false };
  }

  const pattern = outlineStyles.find((value) => value === kind);
  const rawWidth = style.getPropertyValue("outline-width");
  const rawColor = style.getPropertyValue("outline-color");
  const rawOffset = style.getPropertyValue("outline-offset");
  const color = importColor(rawColor);
  const paint = color ?? current;
  const size = rawWidth.endsWith("px") ? Number.parseFloat(rawWidth) : keywordWidths.get(rawWidth);
  const offset = pixelOffset(rawOffset);

  if (
    pattern === undefined ||
    size === undefined ||
    !Number.isFinite(size) ||
    size < 0 ||
    offset === undefined ||
    (color === undefined &&
      !["", "currentcolor", "initial", "invert"].includes(rawColor.toLowerCase()))
  ) {
    return { outline: undefined, skipped: true };
  }

  if (size === 0) return { outline: undefined, skipped: false };

  const base = importStroke(size, paint);
  let outline: Outline = base;

  if (pattern !== "solid") outline = { ...outline, style: pattern };

  if (offset !== 0) outline = { ...outline, offset };

  return { outline, skipped: false };
}
