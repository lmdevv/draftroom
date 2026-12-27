import { Schema } from "effect";
import {
  OtherStyles,
  expandOtherStyleShorthand,
  isZeroCssLength,
  itemStyleProperties,
  marginProperties,
  maxOtherStyleCount,
  maxOtherStylesTotalChars,
  normalizeOtherStyleProperty,
  otherStyleShorthands,
  parseOtherStyleDeclaration,
  pixels,
  settleCssLengths,
  type CssLengthContext,
} from "@draftroom/core";

const isOtherStyles = Schema.is(OtherStyles);

const maskOrClipTrackedProperties = new Set([
  "mask",
  "-webkit-mask",
  "mask-image",
  "-webkit-mask-image",
  "clip-path",
]);

const maskLonghands = [
  "mask-image",
  "mask-size",
  "mask-position",
  "mask-repeat",
  "mask-composite",
  "mask-mode",
] as const;

/** Split an inline CSS style string on top-level semicolons without breaking data URIs or quotes. */
export function splitInlineDeclarations(raw: string): readonly string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let start = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];

    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      if (depth > 0) depth -= 1;
    } else if (depth === 0 && ch === ";") {
      const piece = raw.slice(start, i).trim();

      if (piece.length > 0) parts.push(piece);
      start = i + 1;
    }
  }

  const tail = raw.slice(start).trim();

  if (tail.length > 0) parts.push(tail);

  return parts;
}

/** Result of extracting safe extra CSS declarations from an imported HTML element. */
type ImportedOtherStyles = {
  readonly otherStyles: OtherStyles | undefined;
  readonly skipped: boolean;
};

const sizeLimitProps = new Set(["min-width", "max-width", "min-height", "max-height"]);

const initialIgnoredByProperty: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["min-width", new Set(["auto"])],
  ["min-height", new Set(["auto"])],
  ["max-width", new Set(["none"])],
  ["max-height", new Set(["none"])],
  ["translate", new Set(["none"])],
  ["align-self", new Set(["auto", "normal"])],
  ["justify-self", new Set(["auto", "normal"])],
  ["z-index", new Set(["auto"])],
]);

function shouldSkipImportedOtherStyle(property: string, value: string): boolean {
  const lower = value.toLowerCase();

  if (marginProperties.has(property) && isZeroCssLength(value)) return true;

  if (sizeLimitProps.has(property)) {
    const px = pixels(value);

    if (px !== undefined && px > 0) return true;
  }

  return initialIgnoredByProperty.get(property)?.has(lower) === true;
}

/** Properties whose lengths follow the font or the window, which can differ where the layer goes. */
const settledProperties: ReadonlySet<string> = new Set([
  ...itemStyleProperties,
  ...otherStyleShorthands.keys(),
  "clip-path",
  "mask-position",
  "mask-size",
  "perspective",
]);

/** The side that a logical margin means. Imported text runs from left to right. */
const marginSides: ReadonlyMap<string, string> = new Map([
  ["margin-block-start", "margin-top"],
  ["margin-inline-end", "margin-right"],
  ["margin-block-end", "margin-bottom"],
  ["margin-inline-start", "margin-left"],
]);

/**
 * Extract allowlisted extra CSS declarations from an imported HTML element's inline style.
 * Native inspector properties and any unsafe/disallowed properties are ignored here.
 * Flags `skipped` when an explicit mask or clip-path declaration is refused (e.g. a remote URL).
 */
export function importOtherStyles(
  style: CSSStyleDeclaration,
  rawStyleAttribute: string | null,
  lengths: CssLengthContext,
): ImportedOtherStyles {
  const collected: Record<string, string> = {};
  /** The last margin on each side, including zeros, because those replace an earlier one. */
  const margins = new Map<string, readonly [property: string, value: string]>();
  let totalChars = 0;
  let skipped = false;

  function tryAdd(rawProperty: string, rawValue: string): boolean {
    const name = normalizeOtherStyleProperty(rawProperty);

    const settled =
      name !== undefined && settledProperties.has(name)
        ? settleCssLengths(rawValue, lengths)
        : rawValue;

    const parsed = parseOtherStyleDeclaration(rawProperty, settled);

    if (parsed === undefined) return false;

    if (shouldSkipImportedOtherStyle(parsed.property, parsed.value)) return true;

    const prev = collected[parsed.property];

    if (prev === undefined && Object.keys(collected).length >= maxOtherStyleCount) return false;

    if (parsed.property !== "mask-image") {
      const delta =
        parsed.value.length + (prev === undefined ? parsed.property.length : -prev.length);

      if (totalChars + delta > maxOtherStylesTotalChars) return false;
      totalChars += delta;
    }

    collected[parsed.property] = parsed.value;

    return true;
  }

  for (let index = 0; index < style.length; index += 1) {
    const property = style.item(index);

    if (property === "") continue;

    // `transform` is parsed separately in `import-html.ts` so rotation/flip and translate compose cleanly.
    if (property.toLowerCase() === "transform") continue;
    const value = style.getPropertyValue(property);

    if (marginProperties.has(property)) {
      margins.set(marginSides.get(property) ?? property, [property, value]);
      continue;
    }

    const added = tryAdd(property, value);

    if (
      !added &&
      maskOrClipTrackedProperties.has(property.toLowerCase()) &&
      value.trim() !== "" &&
      value.trim().toLowerCase() !== "initial"
    ) {
      skipped = true;
    }
  }

  for (const [property, value] of margins.values()) tryAdd(property, value);

  // Read mask longhands directly too, since CSSOM may omit `mask-position` from enumeration when expanded.
  for (const property of maskLonghands) {
    if (collected[property] !== undefined) continue;
    const value = style.getPropertyValue(property).trim();

    if (value === "" || value.toLowerCase() === "initial") continue;
    tryAdd(property, value);
  }

  // Also scan raw inline style text for vendor-prefixed properties, logical shorthands, or values CSSOM omits/rejects.
  if (rawStyleAttribute !== null) {
    for (const part of splitInlineDeclarations(rawStyleAttribute)) {
      const colon = part.indexOf(":");

      if (colon < 0) continue;
      const property = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim();

      if (property === "" || value === "" || property === "transform") continue;
      const canonical = normalizeOtherStyleProperty(property);

      if (canonical !== undefined && otherStyleShorthands.has(canonical)) {
        const expanded = expandOtherStyleShorthand(canonical, settleCssLengths(value, lengths));

        for (const [longhand, val] of expanded ?? []) {
          // The browser already said which declaration of this side wins.
          if (style.getPropertyValue(longhand) !== "") continue;

          if (
            collected[longhand] === undefined &&
            !margins.has(marginSides.get(longhand) ?? longhand)
          )
            tryAdd(longhand, val);
        }

        continue;
      }

      if (canonical !== undefined && collected[canonical] !== undefined) continue;

      if (canonical !== undefined && margins.has(marginSides.get(canonical) ?? canonical)) continue;
      const added = tryAdd(property, value);

      if (!added && maskOrClipTrackedProperties.has(property)) {
        // `mask` shorthand is valid if CSSOM expanded it into accepted `mask-image` or other mask longhands.
        const expandedMask =
          (property === "mask" || property === "-webkit-mask") &&
          maskLonghands.some((key) => collected[key] !== undefined);

        if (!expandedMask && value.toLowerCase() !== "initial") skipped = true;
      }
    }
  }

  if (Object.keys(collected).length === 0) return { otherStyles: undefined, skipped };

  return { otherStyles: isOtherStyles(collected) ? collected : undefined, skipped };
}
