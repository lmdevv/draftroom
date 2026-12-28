import { matchFontWeight, type DesignFile } from "@draftroom/core";
import { Effect } from "effect";
import { neededCharacters } from "./font-characters.ts";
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
  /** Where a page on this computer finds the font by itself, as a `src` in CSS. */
  readonly address?: string;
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
  else existing.text += "\n" + use.text;
}

/**
 * Where the fonts end up. A picture only needs them while it is drawn here, and so does a page
 * that is printed, which can also load a font by its address. A file is passed on with them
 * inside, so it follows the license of the font and a smaller limit.
 */
export type LocalFontUse = "picture" | "print" | "file";

const megabyte = 1024 * 1024;

const largestFont = { picture: 20 * megabyte, print: 20 * megabyte, file: 4 * megabyte };

const largestSourceCache = 48 * megabyte;

const largestStyleCache = 24 * megabyte;

type Source = { readonly bytes: Uint8Array<ArrayBuffer>; readonly embedding: FontEmbedding };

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
    const source = { bytes, embedding: await fontEmbedding(bytes, face.postScriptName) };
    sources.set(face.id, source, bytes.byteLength);

    return source;
  } catch {
    return undefined;
  }
}

function inlineSource(bytes: Uint8Array): string {
  const { mime, format } = detectFontFormat(bytes);

  return 'url("data:' + mime + ";base64," + bytesToBase64(bytes) + '") format("' + format + '")';
}

function fontFaceRule(face: LocalFace, source: string): string {
  return [
    "@font-face {",
    '  font-family: "' + face.family.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '";',
    "  font-style: " + (face.italic ? "italic" : "normal") + ";",
    "  font-weight: " + String(face.weight) + ";",
    "  src: " + source + ";",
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

const leftOut = (reason: string): EmbedOutcome => ({ ok: false, reason });

/** Whether the browser accepts a font. A damaged one would be replaced without a word. */
async function browserLoads(source: string | Uint8Array<ArrayBuffer>): Promise<boolean> {
  try {
    await new FontFace("Draftroom font check", source).load();

    return true;
  } catch {
    return false;
  }
}

async function embedFace(face: LocalFace, text: string, use: LocalFontUse): Promise<EmbedOutcome> {
  const characters = neededCharacters(text);
  const subsetKey = face.id + "|" + characters;
  const drawn = use === "file" ? undefined : encodedStyles.get(subsetKey);

  if (drawn !== undefined) return { ok: true, font: drawn, whole: false };
  const source = await readSource(face);

  if (source === undefined) return leftOut("could not be read");
  const { bytes, embedding } = source;

  if (use === "file" && embedding === "forbidden")
    return leftOut("its license does not allow embedding");

  const subset =
    use === "file" && embedding !== "allowed"
      ? undefined
      : subsetFont(bytes, characters, face.postScriptName);

  if (subset !== undefined && subset.byteLength <= largestFont[use]) {
    const known = encodedStyles.get(subsetKey);

    if (known !== undefined) return { ok: true, font: known, whole: false };

    // When the browser does not accept the smaller font, the whole one is still there.
    if (await browserLoads(subset)) {
      const font = {
        css: fontFaceRule(face, inlineSource(subset)),
        bytes: subset.byteLength,
      };

      encodedStyles.set(subsetKey, font, font.css.length);

      return { ok: true, font, whole: false };
    }
  }

  const large = bytes.byteLength > largestFont[use];

  if (use === "print" && face.address !== undefined && (large || isFontCollection(bytes))) {
    if (!(await browserLoads(face.address))) return leftOut("is damaged");
    const css = fontFaceRule(face, face.address);

    return { ok: true, font: { css, bytes: bytes.byteLength }, whole: true };
  }

  if (isFontCollection(bytes)) return leftOut("this font collection cannot be included");

  if (large) return leftOut(formatSize(bytes.byteLength) + " is too large to include");
  let font = encodedStyles.get(face.id);

  if (font === undefined) {
    if (!(await browserLoads(bytes))) return leftOut("is damaged");
    font = { css: fontFaceRule(face, inlineSource(bytes)), bytes: bytes.byteLength };
    encodedStyles.set(face.id, font, font.css.length);
  }

  if (use === "file" && embedding === "unknown") return leftOut("its license could not be read");

  return { ok: true, font, whole: true };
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
    else chosen.set(face, (chosen.get(face) ?? "") + "\n" + use.text);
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
