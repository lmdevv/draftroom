import { Schema } from "effect";

const dimension = Schema.Int.check(Schema.isBetween({ minimum: 16, maximum: 2048 }));

/** Shared limits for the local generator and the file-scoped tool. */
export const artworkFields = {
  prompt: Schema.NonEmptyString.check(Schema.isPattern(/\S/), Schema.isMaxLength(600)),
  format: Schema.Literals(["png", "svg", "gif"]),
  width: dimension,
  height: dimension,
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4294967295 })),
};

/** Bound animation work by total pixels, independent of the frame aspect ratio. */
export const Artwork = Schema.Struct({
  ...artworkFields,
  style: Schema.Literals(["poster", "flat", "ink"]),
  frames: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 48 })),
  delay: Schema.Int.check(
    Schema.isBetween({ minimum: 20, maximum: 2000 }),
    Schema.isMultipleOf(10),
  ),
  motion: Schema.Literals(["auto", "orbit", "ripple", "tide"]),
}).check(
  Schema.makeFilter(
    ({ width, height, frames, format }) =>
      format !== "gif" || width * height * frames <= 16_777_216,
  ),
);

/** Validated pixel dimensions, millisecond frame timing and deterministic art direction. */
export type Artwork = typeof Artwork.Type;

/** Shared initial settings for the panel and MCP. */
export const defaults = {
  width: 512,
  height: 512,
  seed: 1,
  format: "png",
  style: "poster",
  frames: 16,
  delay: 80,
  motion: "auto",
} as const;

type Palette = readonly [string, string, string, string, string, string, string, string];

const sunset: Palette = [
  "#ffcb80",
  "#fa7561",
  "#fff1b8",
  "#ef5448",
  "#ba3759",
  "#74295b",
  "#40234d",
  "#231933",
];

const lagoon: Palette = [
  "#97eadf",
  "#249aa6",
  "#fff2b5",
  "#46cdbe",
  "#2389a2",
  "#22619a",
  "#1d3f72",
  "#112542",
];

const night: Palette = [
  "#302565",
  "#b059ab",
  "#ffe6a6",
  "#f580a7",
  "#8556cd",
  "#543aaa",
  "#312568",
  "#181538",
];

const forest: Palette = [
  "#dbeab7",
  "#99bf75",
  "#fff6c4",
  "#b6ce7b",
  "#6caa70",
  "#3a8564",
  "#245756",
  "#163537",
];

const ink: Palette = [
  "#f6f2e7",
  "#d3cfc3",
  "#fffdf1",
  "#adafa7",
  "#898d89",
  "#666e6c",
  "#3d4646",
  "#141e20",
];

type Direction = {
  readonly words: string;
  readonly colors: Palette;
  readonly random: () => number;
};

/** Hash all words for variation while keeping explicit motif and palette cues stable. */
export function artDirection({ prompt, seed, style }: Artwork): Direction {
  const words = prompt.trim().toLowerCase();
  let state = seed;

  for (const letter of words) state = Math.imul(state ^ letter.charCodeAt(0), 16777619);

  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return state / 4294967296;
  }

  function palette(): Palette {
    if (style === "ink" || /monochrome|black and white|gr[ae]y/.test(words)) return ink;

    if (/sunset|warm|orange|yellow|red|coral|gold|desert/.test(words)) return sunset;

    if (/night|violet|purple|cosmic|pink|neon/.test(words)) return night;

    if (/forest|green|mint|emerald/.test(words)) return forest;

    if (/ocean|sea|cool|blue|teal|aqua/.test(words)) return lagoon;

    return [sunset, lagoon, night, forest][state & 3] ?? sunset;
  }

  return { words, colors: palette(), random };
}
