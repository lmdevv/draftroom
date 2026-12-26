import { Schema } from "effect";
import {
  OtherStyles,
  maxOtherStyleCount,
  maxOtherStylesTotalChars,
  parseOtherStyleDeclaration,
} from "@draftroom/core";

const isOtherStyles = Schema.is(OtherStyles);

/**
 * Extract allowlisted extra CSS declarations from an imported HTML element's inline style.
 * Native inspector properties and any unsafe/disallowed properties are ignored here.
 */
export function importOtherStyles(
  style: CSSStyleDeclaration,
  rawStyleAttribute: string | null,
): OtherStyles | undefined {
  const collected: Record<string, string> = {};
  let totalChars = 0;

  function tryAdd(rawProperty: string, rawValue: string) {
    const parsed = parseOtherStyleDeclaration(rawProperty, rawValue);

    if (parsed === undefined) return;
    const prev = collected[parsed.property];

    if (prev === undefined && Object.keys(collected).length >= maxOtherStyleCount) return;

    const delta =
      parsed.value.length + (prev === undefined ? parsed.property.length : -prev.length);

    if (totalChars + delta > maxOtherStylesTotalChars) return;
    collected[parsed.property] = parsed.value;
    totalChars += delta;
  }

  for (let index = 0; index < style.length; index += 1) {
    const property = style.item(index);

    if (property === "") continue;
    tryAdd(property, style.getPropertyValue(property));
  }

  // Also scan raw inline style text for vendor-prefixed properties that CSSOM may omit.
  if (rawStyleAttribute !== null) {
    for (const part of rawStyleAttribute.split(";")) {
      const colon = part.indexOf(":");

      if (colon < 0) continue;
      const property = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim();

      if (property !== "" && value !== "" && collected[property] === undefined) {
        tryAdd(property, value);
      }
    }
  }

  if (Object.keys(collected).length === 0) return undefined;

  return isOtherStyles(collected) ? collected : undefined;
}
