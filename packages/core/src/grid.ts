import { Schema } from "effect";

// Track values cross the file, clipboard, CSS and component export boundaries.
// Keep the accepted grammar independent of any particular DOM implementation.
const fixed = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|%|rem|em|vh|vw))$/;

const fractional = /^(?:\d+(?:\.\d+)?|\.\d+)fr$/;

const intrinsic = new Set(["auto", "min-content", "max-content"]);

function breadth(value: string) {
  return fixed.test(value) || intrinsic.has(value);
}

function track(value: string) {
  if (breadth(value) || fractional.test(value)) return true;
  const fit = /^fit-content\(\s*([^()\s]+)\s*\)$/.exec(value)?.[1];

  if (fit !== undefined) return fixed.test(fit);
  const pair = /^minmax\(\s*([^,()\s]+)\s*,\s*([^,()\s]+)\s*\)$/.exec(value);
  const min = pair?.[1];
  const max = pair?.[2];

  return (
    min !== undefined && max !== undefined && breadth(min) && (breadth(max) || fractional.test(max))
  );
}

// Split a track list only at spaces outside minmax(), fit-content() and repeat().
function parts(source: string) {
  const result: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < source.length; i++) {
    const char = source.charAt(i);

    if (char === "(") depth++;

    if (char === ")") depth--;

    if (depth < 0 || depth > 2) return [];

    if (depth === 0 && /\s/.test(char)) {
      if (i > start) result.push(source.slice(start, i));
      start = i + 1;
    }
  }

  if (depth !== 0) return [];

  if (start < source.length) result.push(source.slice(start));

  return result;
}

function validTracks(value: string) {
  if (value === "none") return true;
  const tracks = parts(value);
  let auto = false;
  let onlyFixed = true;
  let count = 0;

  for (const item of tracks) {
    if (track(item)) {
      onlyFixed &&= fixedTrack(item);
      count++;
      continue;
    }

    const repeat = /^repeat\(\s*([1-9]\d*|auto-fit|auto-fill)\s*,\s*(.+)\)$/.exec(item);
    const times = repeat?.[1];
    const body = repeat?.[2];

    if (times === undefined || body === undefined) return false;
    const children = parts(body);

    if (children.length === 0 || !children.every(track)) return false;

    onlyFixed &&= children.every(fixedTrack);

    if (times === "auto-fit" || times === "auto-fill") {
      if (auto) return false;
      auto = true;
      count += children.length;
    } else count += Number(times) * children.length;
  }

  // Bound expansion before a document can ask the browser to allocate a large explicit grid.
  return count > 0 && count <= 1000 && (!auto || onlyFixed);
}

function fixedTrack(value: string) {
  if (fixed.test(value)) return true;
  const pair = /^minmax\(([^,]+),([^,]+)\)$/.exec(value);

  return pair !== null && (fixed.test(pair[1]?.trim() ?? "") || fixed.test(pair[2]?.trim() ?? ""));
}

/** A safe CSS track list including fractional tracks, minmax and bounded repeats. */
export const GridTracks = Schema.String.check(Schema.makeFilter(validTracks));

/** Sizes for implicit tracks cycle without explicit line names or repeat functions. */
export const GridAutoTracks = Schema.String.check(
  Schema.makeFilter((value) => {
    const sizes = parts(value);

    return sizes.length > 0 && sizes.length <= 1000 && sizes.every(track);
  }),
);

function validLine(value: string) {
  return (
    value === "auto" ||
    /^(?:span\s+|-)?[1-9]\d{0,2}$/.test(value) ||
    /^(?:span\s+|-)?1000$/.test(value)
  );
}

/** A grid line or span, optionally followed by an explicit end line. */
export const GridPlacement = Schema.String.check(
  Schema.makeFilter((value) => {
    const lines = value.split("/").map((line) => line.trim());

    return (
      lines.length <= 2 &&
      lines.every(validLine) &&
      (lines.length === 1 || !lines.every((line) => line.startsWith("span")))
    );
  }),
);
