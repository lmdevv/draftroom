import { matchFontWeight, type DesignFile } from "@draftroom/core";
import { Effect } from "effect";
import { fontEmbedding, isFontCollection, subsetFont, type FontEmbedding } from "./font-subset.ts";
import { bytesToBase64, detectFontFormat } from "./google-fonts-export.ts";

/** One installed font that this window can draw with and read. */
export type LocalFace = {
  /** Stays the same for as long as the font file does. */
  readonly id: string;
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  /** Tells the fonts of a collection apart when `read` returns the whole collection. */
  readonly postScriptName?: string;
  readonly read: () => Promise<ArrayBuffer>;
};

let currentFaces: readonly LocalFace[] = [];

/** Replace the installed fonts that pictures and exports can use. */
export function setLocalFaces(faces: readonly LocalFace[]): void {
  currentFaces = faces;
}

/** Name the installed fonts that a file uses and this window does not have. */
export function missingLocalFonts(
  pages: DesignFile["pages"],
  available: readonly string[],
): readonly string[] {
  const present = new Set(available);
  const missing = new Set<string>();

  for (const page of pages) {
    for (const layer of page.layers) {
      const family = layer.typography?.family;

      if (family?.startsWith("local:") === true && !present.has(family))
        missing.add(family.slice(6));
    }
  }

  return [...missing];
}

/** Text of one installed family, style and weight in a rendered tree. */
export type LocalFaceUse = {
  readonly family: string;
  readonly italic: boolean;
  readonly weight: number;
  text: string;
};

/** Collect the text drawn with each installed family, style and weight. */
export function trackLocalFace(target: Map<string, LocalFaceUse>, use: LocalFaceUse): void {
  const key = [use.family, String(use.italic), String(use.weight)].join("|");
  const existing = target.get(key);

  if (existing === undefined) target.set(key, { ...use });
  else existing.text += use.text;
}

/**
 * Where the fonts end up. A picture only needs them while it is drawn here. A file is passed on
 * with them inside, so it follows the license of the font and a smaller limit.
 */
export type LocalFontUse = "picture" | "file";

const megabyte = 1024 * 1024;

const largestFont = { picture: 20 * megabyte, file: 4 * megabyte };

const largestSourceCache = 48 * megabyte;

const largestStyleCache = 24 * megabyte;

type Source = { readonly bytes: Uint8Array; readonly embedding: FontEmbedding };

/** Keeps the most recent values up to a total size. */
class SizedCache<Value> {
  private readonly entries = new Map<string, { readonly value: Value; readonly size: number }>();
  private readonly limit: number;
  private total = 0;

  constructor(limit: number) {
    this.limit = limit;
  }

  /** Return a value and count it as recently used. */
  get(key: string): Value | undefined {
    const entry = this.entries.get(key);

    if (entry === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);

    return entry.value;
  }

  /** Keep a value, and drop the ones that were not used for longest when there is no room. */
  set(key: string, value: Value, size: number): void {
    this.total += size - (this.entries.get(key)?.size ?? 0);
    this.entries.delete(key);
    this.entries.set(key, { value, size });

    for (const [oldest, entry] of this.entries) {
      if (this.total <= this.limit) return;
      this.entries.delete(oldest);
      this.total -= entry.size;
    }
  }
}

const sources = new SizedCache<Source>(largestSourceCache);

const encodedStyles = new SizedCache<EncodedFont>(largestStyleCache);

type EncodedFont = { readonly css: string; readonly bytes: number };

async function readSource(face: LocalFace): Promise<Source | undefined> {
  const known = sources.get(face.id);

  if (known !== undefined) return known;

  try {
    const bytes = new Uint8Array(await face.read());

    if (bytes.byteLength === 0) return undefined;
    const source = { bytes, embedding: fontEmbedding(bytes, face.postScriptName) };
    sources.set(face.id, source, bytes.byteLength);

    return source;
  } catch {
    return undefined;
  }
}

/** Characters that styles can add to a text: other letter cases, bullets, hyphens and dots. */
const alwaysIncluded =
  String.fromCharCode(...Array.from({ length: 95 }, (_, index) => 32 + index)) +
  "\u00a0\u00ad\u200b\u2010\u2011\u2022\u2026\u25cc";

const characterRange = (first: number, last: number) =>
  String.fromCharCode(...Array.from({ length: last - first + 1 }, (_, index) => first + index));

/** Old Hebrew fonts place their marks through these ready-made letters. */
const hebrewForms = characterRange(0xfb1d, 0xfb4f);

/** Fonts without substitutions for Arabic join its letters through these ready-made forms. */
const arabicForms =
  characterRange(0xfb50, 0xfbff) + characterRange(0xfc5e, 0xfc63) + characterRange(0xfe70, 0xfefc);

/** The first half of the Khmer vowels that are drawn on both sides of a letter. */
const khmerVowelStart = "\u17c1";

/**
 * Characters that text layout can use in place of the written ones. When a font has no glyph for a
 * letter with two accents, for example, a browser tries the letter with one of them.
 */
function layoutCharacters(text: string): string {
  const split = text.normalize("NFD");
  const parts = [split, text.normalize("NFC"), text.normalize("NFKD")];

  for (const [letter] of split.matchAll(/\P{M}\p{M}+/gu)) {
    const [base = "", ...marks] = letter;

    for (const [index, mark] of marks.entries()) {
      parts.push((base + mark).normalize("NFC"));
      parts.push((base + marks.slice(0, index + 1).join("")).normalize("NFC"));
    }
  }

  if (/\p{Script=Hebrew}/u.test(text)) parts.push(hebrewForms);

  if (/\p{Script=Arabic}/u.test(text)) parts.push(arabicForms);

  if (/\p{Script=Khmer}/u.test(text)) parts.push(khmerVowelStart);

  return parts.join("");
}

/** Every character whose glyph a browser can need to draw a text in any letter case. */
export function neededCharacters(text: string): string {
  const cases = [text, text.toUpperCase(), text.toLowerCase()];
  const all = [alwaysIncluded, ...cases, ...cases.map(layoutCharacters)].join("");

  return [...new Set(all)].toSorted().join("");
}

function fontFaceRule(face: LocalFace, bytes: Uint8Array): string {
  const { mime, format } = detectFontFormat(bytes);

  return [
    "@font-face {",
    '  font-family: "' + face.family.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '";',
    "  font-style: " + (face.italic ? "italic" : "normal") + ";",
    "  font-weight: " + String(face.weight) + ";",
    '  src: url("data:' + mime + ";base64," + bytesToBase64(bytes) + '") format("' + format + '");',
    "}",
  ].join("\n");
}

function formatSize(bytes: number): string {
  return bytes >= megabyte
    ? (bytes / megabyte).toFixed(1) + " MB"
    : String(Math.max(1, Math.round(bytes / 1024))) + " KB";
}

type EmbedOutcome =
  | { readonly ok: true; readonly font: EncodedFont; readonly whole: boolean }
  | { readonly ok: false; readonly reason: string };

async function embedFace(face: LocalFace, text: string, use: LocalFontUse): Promise<EmbedOutcome> {
  const characters = neededCharacters(text);
  const subsetKey = face.id + "|" + characters;
  const drawn = use === "picture" ? encodedStyles.get(subsetKey) : undefined;

  if (drawn !== undefined) return { ok: true, font: drawn, whole: false };
  const source = await readSource(face);

  if (source === undefined) return { ok: false, reason: "could not be read" };

  if (use === "file" && source.embedding === "forbidden")
    return { ok: false, reason: "its license does not allow embedding" };

  const subset =
    use === "file" && source.embedding === "whole-only"
      ? undefined
      : subsetFont(source.bytes, characters, face.postScriptName);

  const bytes = subset ?? source.bytes;

  if (isFontCollection(bytes))
    return { ok: false, reason: "this font collection cannot be included" };

  if (bytes.byteLength > largestFont[use])
    return { ok: false, reason: formatSize(bytes.byteLength) + " is too large to include" };

  const key = subset === undefined ? face.id : subsetKey;
  let font = encodedStyles.get(key);

  if (font === undefined) {
    font = { css: fontFaceRule(face, bytes), bytes: bytes.byteLength };
    encodedStyles.set(key, font, font.css.length);
  }

  return { ok: true, font, whole: subset === undefined };
}

/** The face a browser takes for a style and weight, by the rules of CSS font matching. */
function matchFace(use: LocalFaceUse): LocalFace | undefined {
  const family = currentFaces.filter((face) => face.family === use.family);
  const styled = family.filter((face) => face.italic === use.italic);
  const candidates = styled.length > 0 ? styled : family;
  const [first, ...rest] = candidates;

  if (first === undefined) return undefined;
  const weight = matchFontWeight(use.weight, [first.weight, ...rest.map((face) => face.weight)]);

  return candidates.find((face) => face.weight === weight);
}

/** Installed fonts to put into a rendered tree. */
export type EmbeddedLocalFonts = {
  readonly fonts: readonly { readonly css: string; readonly license: string }[];
  /** Families that are not inside, with the reason when it is not simply that they are gone. */
  readonly missing: readonly string[];
  /** Name and size of each font inside, for the message after an export. */
  readonly embedded: readonly string[];
};

function faceLabel(face: LocalFace): string {
  return (
    face.family.replace(/^local:/, "") +
    (face.weight === 400 ? "" : " " + String(face.weight)) +
    (face.italic ? " italic" : "")
  );
}

/** Embed only the installed faces that a tree uses, cut down to its characters where possible. */
export const embedLocalFaces = Effect.fn("fonts.embedLocalFaces")(function* (
  uses: ReadonlyMap<string, LocalFaceUse>,
  destination: LocalFontUse,
): Effect.fn.Return<EmbeddedLocalFonts> {
  const missing = new Set<string>();
  const chosen = new Map<LocalFace, string>();

  for (const use of uses.values()) {
    const face = matchFace(use);

    if (face === undefined) missing.add(use.family.replace(/^local:/, ""));
    else chosen.set(face, (chosen.get(face) ?? "") + use.text);
  }

  const outcomes = yield* Effect.forEach(
    chosen,
    ([face, text]) =>
      Effect.promise(() => embedFace(face, text, destination)).pipe(
        Effect.map((outcome) => ({ face, outcome })),
      ),
    { concurrency: 2 },
  );

  const fonts: { readonly css: string; readonly license: string }[] = [];
  const embedded: string[] = [];

  for (const { face, outcome } of outcomes) {
    if (!outcome.ok) {
      missing.add(faceLabel(face) + " (" + outcome.reason + ")");
      continue;
    }

    fonts.push({ css: outcome.font.css, license: "" });
    embedded.push(
      faceLabel(face) +
        " (" +
        formatSize(outcome.font.bytes) +
        (outcome.whole ? "" : ", only the characters used") +
        ")",
    );
  }

  return { fonts, missing: [...missing], embedded };
});
