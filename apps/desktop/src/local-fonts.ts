import { LocalFamily } from "@draftroom/core";
import { type DesktopFont, FontId } from "@draftroom/editor/desktop-protocol";
import { Effect, Option, Schema } from "effect";
import { basename, extname, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { fontFiles } from "./disk.ts";
import { fontconfig } from "./system.ts";

const familyName = Schema.decodeOption(LocalFamily);

const parseId = Schema.decodeOption(FontId);

const roots = [
  "/usr/share/fonts",
  "/usr/local/share/fonts",
  join(homedir(), ".local/share/fonts"),
  join(homedir(), ".fonts"),
  "/Library/Fonts",
  "/System/Library/Fonts",
  join(homedir(), "Library/Fonts"),
  "C:\\Windows\\Fonts",
];

function fallback(root: string) {
  return Effect.tryPromise({
    try: () => fontFiles(root),
    catch: () => "MissingDirectory" as const,
  }).pipe(
    Effect.map((files) =>
      files.map((path) => {
        const [family, style] = basename(path, extname(path)).split("-");

        return [family, style ?? "Regular", path];
      }),
    ),
    Effect.orElseSucceed(() => []),
  );
}

function weightOf(style: string) {
  if (/thin/i.test(style)) return 100;

  if (/extra ?light/i.test(style)) return 200;

  if (/light/i.test(style)) return 300;

  if (/medium/i.test(style)) return 500;

  if (/semi ?bold|demi/i.test(style)) return 600;

  if (/extra ?bold/i.test(style)) return 800;

  if (/bold/i.test(style)) return 700;

  if (/black|heavy/i.test(style)) return 900;

  return 400;
}

/** Only opaque IDs from this startup catalog can resolve to a local font file. */
export const localFonts = Effect.fn("desktop.localFonts")(function* () {
  const records = yield* Effect.tryPromise({
    try: fontconfig,
    catch: () => "MissingFontconfig" as const,
  }).pipe(
    Effect.map((text) => text.split("\n").map((line) => line.split("\t"))),
    Effect.catch(() => Effect.forEach(roots, fallback).pipe(Effect.map((groups) => groups.flat()))),
  );

  const files = new Map<typeof FontId.Type, string>();
  const seen = new Set<string>();
  const fonts: (typeof DesktopFont.Type)[] = [];

  for (const [name, style, path] of records) {
    if (
      name === undefined ||
      path === undefined ||
      !isAbsolute(path) ||
      !/\.(ttf|otf|woff2?)$/i.test(path)
    )
      continue;
    const family = familyName("local:" + name.trim());

    if (Option.isNone(family)) continue;
    const weight = weightOf(style ?? "");
    const italic = /italic|oblique/i.test(style ?? "");
    const key = JSON.stringify([family.value, weight, italic]);

    if (seen.has(key)) continue;
    seen.add(key);
    const id = FontId.make(crypto.randomUUID());
    files.set(id, path);
    fonts.push({ id, family: family.value, weight, italic });
  }

  return {
    fonts: fonts.toSorted((a, b) => a.family.localeCompare(b.family)),
    lookup: (raw: string) =>
      Option.getOrUndefined(
        Option.flatMap(parseId(raw), (id) => Option.fromUndefinedOr(files.get(id))),
      ),
  };
});
