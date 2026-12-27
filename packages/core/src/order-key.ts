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

/** Code-unit comparison, so every replica sorts alike. */
export function stableCompare(a: string, b: string): number {
  if (a < b) return -1;

  if (a > b) return 1;

  return 0;
}

/** Sort by order key. Entries that people added at the same place at once sort by ID. */
export function compareByOrderThenId<T extends { readonly order: OrderKey; readonly id: string }>(
  a: T,
  b: T,
): number {
  const ord = compareOrderKeys(a.order, b.order);

  return ord !== 0 ? ord : stableCompare(a.id, b.id);
}

/** Longest strictly increasing subsequence indices by `OrderKey` comparison. */
function lisIndices(keys: readonly OrderKey[]): ReadonlySet<number> {
  const n = keys.length;

  if (n === 0) return new Set();

  const tails: number[] = [];
  const prev = Array.from({ length: n }, () => -1);

  for (let i = 0; i < n; i++) {
    const key = keys[i];

    if (key === undefined) continue;
    let lo = 0;
    let hi = tails.length;

    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const tailIndex = tails[mid];
      const tailKey = tailIndex === undefined ? undefined : keys[tailIndex];

      if (tailKey !== undefined && compareOrderKeys(tailKey, key) < 0) lo = mid + 1;
      else hi = mid;
    }

    if (lo > 0) {
      const predecessor = tails[lo - 1];

      if (predecessor !== undefined) prev[i] = predecessor;
    }

    tails[lo] = i;
  }

  const kept = new Set<number>();
  let cursor = tails.at(-1) ?? -1;

  while (cursor !== -1) {
    kept.add(cursor);
    cursor = prev[cursor] ?? -1;
  }

  return kept;
}

/**
 * Assign fractional order keys to `desiredIds` while preserving as many existing order keys
 * from `existing` as possible (minimal order-key writes on reorder).
 */
export function planOrderKeys<Id extends string>(
  desiredIds: readonly Id[],
  existing: ReadonlyMap<Id, OrderKey>,
): ReadonlyMap<Id, OrderKey> {
  const presentPositions: number[] = [];
  const presentKeys: OrderKey[] = [];

  for (let i = 0; i < desiredIds.length; i++) {
    const id = desiredIds[i];
    const key = id === undefined ? undefined : existing.get(id);

    if (key !== undefined) {
      presentPositions.push(i);
      presentKeys.push(key);
    }
  }

  const keptPresent = lisIndices(presentKeys);
  const assigned = Array.from<OrderKey | undefined>({ length: desiredIds.length });

  for (const posIndex of keptPresent) {
    const desiredIndex = presentPositions[posIndex];
    const key = presentKeys[posIndex];

    if (desiredIndex !== undefined && key !== undefined) assigned[desiredIndex] = key;
  }

  let i = 0;

  while (i < desiredIds.length) {
    if (assigned[i] !== undefined) {
      i += 1;
      continue;
    }

    const start = i;

    while (i < desiredIds.length && assigned[i] === undefined) i += 1;
    const end = i;
    const before = start > 0 ? (assigned[start - 1] ?? null) : null;
    const after = end < desiredIds.length ? (assigned[end] ?? null) : null;
    const generated = orderKeysBetween(end - start, before, after);

    for (let j = 0; j < generated.length; j++) assigned[start + j] = generated[j];
  }

  const result = new Map<Id, OrderKey>();

  for (let idx = 0; idx < desiredIds.length; idx++) {
    const id = desiredIds[idx];
    const key = assigned[idx];

    if (id !== undefined && key !== undefined) result.set(id, key);
  }

  return result;
}
