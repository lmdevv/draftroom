import { Schema } from "effect";
import { Color } from "./color.ts";
import { ColorTokenId } from "./token-ids.ts";
import { Typography } from "./typography.ts";

/** Only web, mail, phone and local fragment links may reach an exported anchor. */
export const SafeUrl = Schema.String.check(
  Schema.isPattern(/^(?:https?:\/\/|mailto:|tel:|#)[^\s\p{Cc}]+$/iu),
).pipe(Schema.brand("SafeUrl"));

/** A link checked at the document, clipboard or editing boundary. */
export type SafeUrl = typeof SafeUrl.Type;

const styleFields = {
  bold: Schema.optionalKey(Schema.Boolean),
  italic: Schema.optionalKey(Schema.Boolean),
  weight: Schema.optionalKey(Typography.fields.weight),
  color: Schema.optionalKey(Color),
  colorToken: Schema.optionalKey(ColorTokenId),
  /** Opacity of `color`. A run without a color of its own follows its layer. */
  colorOpacity: Schema.optionalKey(
    Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  ),
  decoration: Schema.optionalKey(Typography.fields.decoration),
  href: Schema.optionalKey(SafeUrl),
};

/** Half-open UTF-16 offsets match textarea selectionStart and selectionEnd. */
export const TextRun = Schema.Struct({
  start: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  end: Schema.Int,
  ...styleFields,
}).check(
  Schema.makeFilter(
    ({ start, end, color, colorToken }) =>
      start < end && (colorToken === undefined || color !== undefined),
  ),
);

/** A contiguous override of the layer's typography. */
export type TextRun = typeof TextRun.Type;

type Style = Omit<TextRun, "start" | "end">;

/** Null removes an override so the range follows the layer again. */
export type TextStylePatch = { readonly [Key in keyof Style]?: Style[Key] | null };

type Runs = readonly TextRun[];

function same(a: Style, b: Style) {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.weight === b.weight &&
    a.color === b.color &&
    a.colorToken === b.colorToken &&
    (a.colorOpacity ?? 1) === (b.colorOpacity ?? 1) &&
    a.decoration === b.decoration &&
    a.href === b.href
  );
}

/** Document runs must be sorted, disjoint, within the text and already coalesced. */
export function validTextRuns(text: string, runs: Runs): boolean {
  return runs.every((run, index) => {
    const prior = runs[index - 1];

    return (
      run.end <= text.length &&
      (!prior || prior.end < run.start || (prior.end === run.start && !same(prior, run)))
    );
  });
}

function append(result: TextRun[], run: TextRun) {
  if (run.start >= run.end || same(run, {})) return;
  const prior = result.at(-1);

  if (prior?.end === run.start && same(prior, run))
    result[result.length - 1] = { ...prior, end: run.end };
  else result.push(run);
}

/** Clip and rebase ordered text fragments, combining matching neighbors. */
export function sliceTextRuns(runs: Runs, start: number, end: number): Runs {
  const result: TextRun[] = [];

  for (const run of runs) {
    if (run.start >= end) break;

    if (run.end > start)
      append(result, {
        ...run,
        start: Math.max(0, run.start - start),
        end: Math.min(end, run.end) - start,
      });
  }

  return result;
}

/** Include unstyled gaps so each character is rendered exactly once. */
export function segmentText(
  text: string,
  runs: Runs = [],
): readonly (TextRun & { readonly text: string })[] {
  const segments = [];
  let start = 0;

  for (const run of runs) {
    if (start < run.start)
      segments.push({ start, end: run.start, text: text.slice(start, run.start) });
    segments.push({ ...run, text: text.slice(run.start, run.end) });
    start = run.end;
  }

  if (start < text.length) segments.push({ start, end: text.length, text: text.slice(start) });

  return segments;
}

const isRun = Schema.is(TextRun);

/** Apply only the supplied fields, splitting intersected runs and filling plain gaps. */
export function styleRange(
  text: string,
  runs: Runs = [],
  start: number,
  end: number,
  patch: TextStylePatch,
): Runs {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > text.length ||
    start >= end
  )
    return runs;
  const result: TextRun[] = [];

  for (const { text: _content, ...run } of segmentText(text, runs)) {
    if (run.end <= start || run.start >= end) {
      append(result, run);
      continue;
    }

    if (run.start < start) append(result, { ...run, end: start });

    const styled = {
      ...run,
      ...(patch.color !== undefined && patch.colorToken === undefined && { colorToken: null }),
      ...patch,
      start: Math.max(start, run.start),
      end: Math.min(end, run.end),
    };

    const next = Object.fromEntries(
      Object.entries(styled).filter(
        ([key, value]) =>
          value != null &&
          (key !== "colorOpacity" || styled.color != null) &&
          (key !== "colorToken" || styled.color != null),
      ),
    );

    if (!isRun(next)) return runs;
    append(result, next);

    if (run.end > end) append(result, { ...run, start: end });
  }

  return result;
}

/** Color, color token, opacity, or a combination to apply to a selected text range. */
export type TextRangePaint = {
  readonly color?: Color;
  readonly colorToken?: ColorTokenId | null;
  readonly opacity?: number;
};

/** Effective color, color token, and opacity summary for a non-empty list of selected text segments. */
export type SelectedRangePaint = {
  readonly color: Color;
  readonly colorMixed: boolean;
  /** Shared color token across the selected range, when every selected segment follows the same token. */
  readonly colorToken?: ColorTokenId;
  readonly colorTokenMixed: boolean;
  /** Present only when the layer has a solid fill or every selected character has its own color. */
  readonly opacity?: number;
  readonly opacityMixed: boolean;
};

type SharedRunToken = {
  readonly colorToken?: ColorTokenId;
  readonly colorTokenMixed: boolean;
};

function sharedRunToken(
  segments: readonly TextRun[],
  fallbackToken?: ColorTokenId,
): SharedRunToken {
  const first = segments[0];

  if (first === undefined) return { colorTokenMixed: false };

  const tokenOf = (run: TextRun) => (run.color === undefined ? fallbackToken : run.colorToken);
  const token = tokenOf(first);
  const mixed = segments.some((run) => tokenOf(run) !== token);

  return {
    ...(!mixed && token !== undefined && { colorToken: token }),
    colorTokenMixed: mixed,
  };
}

/** Summarize the effective color, token link, and opacity across selected text segments. */
export function readRangePaint(
  segments: readonly TextRun[],
  fallbackColor: Color | undefined,
  fallbackOpacity = 1,
  fallbackToken?: ColorTokenId,
): SelectedRangePaint {
  const first = segments[0];

  const tokenSummary = sharedRunToken(
    segments,
    fallbackColor === undefined ? undefined : fallbackToken,
  );

  if (fallbackColor === undefined) {
    const color = first?.color ?? "#000000";
    const firstKey = first?.color?.toLowerCase();
    const colorMixed = segments.some((run) => run.color?.toLowerCase() !== firstKey);

    if (segments.length === 0 || segments.some((run) => run.color === undefined)) {
      return { color, colorMixed, ...tokenSummary, opacityMixed: false };
    }

    const opacity = first?.colorOpacity ?? 1;
    const firstOpacityPercent = Math.round(opacity * 100);

    return {
      color,
      colorMixed,
      ...tokenSummary,
      opacity,
      opacityMixed: segments.some(
        (run) => Math.round((run.colorOpacity ?? 1) * 100) !== firstOpacityPercent,
      ),
    };
  }

  const effectiveColor = (run: TextRun) => run.color ?? fallbackColor;

  const effectiveOpacity = (run: TextRun) =>
    run.color === undefined ? fallbackOpacity : (run.colorOpacity ?? 1);

  const color = first === undefined ? fallbackColor : effectiveColor(first);
  const opacity = first === undefined ? fallbackOpacity : effectiveOpacity(first);
  const firstColorKey = color.toLowerCase();
  const firstOpacityPercent = Math.round(opacity * 100);

  return {
    color,
    colorMixed: segments.some((run) => effectiveColor(run).toLowerCase() !== firstColorKey),
    ...tokenSummary,
    opacity,
    opacityMixed: segments.some(
      (run) => Math.round(effectiveOpacity(run) * 100) !== firstOpacityPercent,
    ),
  };
}

/**
 * Apply color and/or opacity to a text range without overwriting existing colors when only
 * opacity changes. Uncolored characters inherit `fallbackColor` when the layer fill is solid;
 * when `fallbackColor` is absent (gradient, image or shader text), uncolored characters stay
 * untouched on opacity-only edits instead of turning into a solid color.
 */
export function styleRangePaint(
  text: string,
  runs: Runs = [],
  start: number,
  end: number,
  paint: TextRangePaint,
  fallbackColor: Color | undefined,
  fallbackOpacity = 1,
  fallbackToken?: ColorTokenId,
): Runs {
  if (
    (paint.color === undefined && paint.opacity === undefined && paint.colorToken === undefined) ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > text.length ||
    start >= end
  )
    return runs;

  const clampedOpacity =
    paint.opacity === undefined ? undefined : Math.max(0, Math.min(1, paint.opacity));

  const opacityPatch =
    clampedOpacity === undefined ? undefined : clampedOpacity >= 1 ? null : clampedOpacity;

  if (paint.color !== undefined) {
    return styleRange(text, runs, start, end, {
      color: paint.color,
      colorToken: paint.colorToken ?? null,
      ...(opacityPatch !== undefined && { colorOpacity: opacityPatch }),
    });
  }

  if (paint.colorToken === null && paint.opacity === undefined) {
    let next = runs;

    for (const segment of segmentText(text, runs)) {
      if (segment.end <= start || segment.start >= end) continue;
      const from = Math.max(start, segment.start);
      const to = Math.min(end, segment.end);

      if (segment.color !== undefined) {
        next = styleRange(text, next, from, to, { colorToken: null });
      } else if (fallbackColor !== undefined && fallbackToken !== undefined) {
        next = styleRange(text, next, from, to, {
          color: fallbackColor,
          colorToken: null,
          ...(fallbackOpacity < 1 && { colorOpacity: fallbackOpacity }),
        });
      }
    }

    return next;
  }

  let next = runs;

  for (const segment of segmentText(text, runs)) {
    if (segment.end <= start || segment.start >= end) continue;

    if (segment.color === undefined) {
      if (fallbackColor === undefined) continue;

      if (opacityPatch === null && fallbackOpacity >= 1) continue;
    }

    const from = Math.max(start, segment.start);
    const to = Math.min(end, segment.end);

    next = styleRange(text, next, from, to, {
      ...(segment.color === undefined && fallbackColor !== undefined && { color: fallbackColor }),
      colorOpacity: opacityPatch ?? null,
    });
  }

  return next;
}

/** Replace one selection. Typing strictly inside a run inherits it, typing at either edge does not. */
export function replaceTextRange(
  runs: Runs,
  start: number,
  end: number,
  length: number,
  pasted?: Runs,
): Runs {
  const result: TextRun[] = [];
  const delta = length - (end - start);

  for (const run of runs) {
    if (run.start >= start) break;
    append(result, { ...run, end: Math.min(run.end, start) });
  }

  if (pasted !== undefined) {
    for (const run of pasted)
      append(result, { ...run, start: run.start + start, end: run.end + start });
  } else if (length > 0) {
    const enclosing = runs.find((run) =>
      start === end ? run.start < start && end < run.end : run.start <= start && end <= run.end,
    );

    if (enclosing) append(result, { ...enclosing, start, end: start + length });
  }

  for (const run of runs) {
    if (run.end > end)
      append(result, { ...run, start: Math.max(end, run.start) + delta, end: run.end + delta });
  }

  return result;
}

/** Reconcile a single contiguous edit, using the resulting caret to disambiguate repeated letters. */
export function applyTextEdit(
  oldText: string,
  newText: string,
  runs: Runs = [],
  caret?: number,
): Runs {
  if (oldText === newText || runs.length === 0) return runs;
  let end = oldText.length;
  let nextEnd = newText.length;

  if (
    caret !== undefined &&
    caret >= 0 &&
    caret <= nextEnd &&
    oldText.endsWith(newText.slice(caret))
  ) {
    end -= nextEnd - caret;
    nextEnd = caret;
  }

  let start = 0;

  while (start < end && start < nextEnd && oldText[start] === newText[start]) start++;

  while (end > start && nextEnd > start && oldText[end - 1] === newText[nextEnd - 1]) {
    end--;
    nextEnd--;
  }

  return replaceTextRange(runs, start, end, nextEnd - start);
}
