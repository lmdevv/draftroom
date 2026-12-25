import { Schema } from "effect";

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const BASE = DIGITS.length;

/** Lexicographically ordered base-62 fractional index key that never ends in `'0'`. */
export const OrderKey = Schema.NonEmptyString.check(
  Schema.isPattern(/^[0-9A-Za-z]*[1-9A-Za-z]$/),
).pipe(Schema.brand("OrderKey"));

/** Branded fractional order key for sibling and page ordering. */
export type OrderKey = typeof OrderKey.Type;

/** Code-unit string comparison matching UTF-16 lexicographic order across all locales. */
export function compareOrderKeys(a: OrderKey, b: OrderKey): number {
  if (a < b) return -1;

  if (a > b) return 1;

  return 0;
}

function digitAt(key: string | null, index: number, fallback: number): number {
  if (key === null || index >= key.length) return fallback;
  const code = key.charCodeAt(index);

  if (code >= 48 && code <= 57) return code - 48;

  if (code >= 65 && code <= 90) return code - 55;

  if (code >= 97 && code <= 122) return code - 61;

  return fallback;
}

/**
 * Compute a fractional order key strictly between `before` and `after`.
 *
 * Precondition: when both bounds are provided, `before < after`.
 */
export function orderKeyBetween(before: OrderKey | null, after: OrderKey | null): OrderKey {
  if (before === null && after === null) return OrderKey.make("V");

  let result = "";
  let index = 0;
  let upper: string | null = after;

  for (;;) {
    const lo = digitAt(before, index, 0);
    const hi = upper === null ? BASE : digitAt(upper, index, 0);

    if (lo === hi) {
      result += DIGITS[lo] ?? "0";
      index += 1;
      continue;
    }

    if (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      result += DIGITS[mid] ?? "V";

      return OrderKey.make(result);
    }

    // Adjacent digits: match `lo` so we stay strictly below `upper`, then drop the upper bound.
    result += DIGITS[lo] ?? "0";
    upper = null;
    index += 1;
  }
}

/** Generate `count` strictly ascending order keys between `before` and `after`. */
export function orderKeysBetween(
  count: number,
  before: OrderKey | null,
  after: OrderKey | null,
): readonly OrderKey[] {
  if (count <= 0) return [];

  if (count === 1) return [orderKeyBetween(before, after)];

  const midIndex = Math.floor(count / 2);
  const mid = orderKeyBetween(before, after);
  const left = orderKeysBetween(midIndex, before, mid);
  const right = orderKeysBetween(count - midIndex - 1, mid, after);

  return [...left, mid, ...right];
}

/** Generate `count` evenly spaced initial order keys for a sequence. */
export function initialOrderKeys(count: number): readonly OrderKey[] {
  return orderKeysBetween(count, null, null);
}
