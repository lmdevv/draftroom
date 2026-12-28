import type { Layer } from "@draftroom/core";

/**
 * Pairs of direction changes in the same line that a browser lays out at once. It compares every
 * change with all others of the line, and 20,000 of them in one line take a minute.
 */
const mostWork = 25_000_000;

/** Invisible characters that only change the direction of a text. */
const signs = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const rightToLeft = String.raw`[\u0590-\u061b\u061d-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]`;

const changes = new RegExp(signs.source + "|" + rightToLeft, "u");

const parts = new RegExp(`(${signs.source})|(${rightToLeft})|[\\p{L}\\p{N}]`, "gu");

const isWritten = new RegExp(rightToLeft, "u");

/** Work of a browser for the directions of a text. A text in one direction has none. */
function directionWork(text: string): number {
  if (!changes.test(text)) return 0;
  let work = 0;

  for (const line of text.split("\n")) {
    if (!changes.test(line)) continue;
    let found = 0;
    let before = "";

    for (const [part, sign] of line.matchAll(parts)) {
      const direction = sign ?? (isWritten.test(part) ? "right" : "left");

      if (sign !== undefined || direction !== before) found += 1;
      before = direction;
    }

    work += found ** 2;
  }

  return work;
}

/**
 * Text without the invisible characters for its direction, when they are so many that a browser
 * would stand still.
 *
 * @returns Nothing when the letters themselves change their direction too often.
 */
export function calmDirections(text: string): string | undefined {
  if (directionWork(text) <= mostWork) return text;
  const calm = text.replace(signs, "");

  return directionWork(calm) <= mostWork ? calm : undefined;
}

/** Told about a text that a browser could not lay out in time. */
export const slowDirections =
  "This text changes its direction too often to show. Nothing was added.";

/** Whether all texts of these layers can be laid out without a pause. */
export function hasSlowDirections(layers: readonly Pick<Layer, "text">[]): boolean {
  let work = 0;

  for (const { text } of layers) {
    work += directionWork(text);

    if (work > mostWork) return true;
  }

  return false;
}
