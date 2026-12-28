/**
 * Unicode's mirrored signs as pairs of code points that follow each other, from BidiMirroring.txt
 * 17.0.0. "f3a+2" stands for f3a with f3b, and f3c with f3d.
 */
const mirroredNeighbors =
  "28 f3a+2 169b 2039 2045 207d 208d 223c 2252+2 2264+4 226e+15 228f+2 22a2 22b0+4 22c9+2 22d0 " +
  "22d6+12 22f0 2308+2 2329 2768+7 27c3+2 27c8 27d5 27dd 27e2+7 2983+5 298e 2991+4 29a4 29a8+4 " +
  "29c0 29c4 29cf+2 29d4 29d8+2 29e8 29f8 29fc 2a2b+2 2a34 2a3c 2a64 2a79+21 2aa6+4 2aaf+20 2aec " +
  "2af7+2 2e02+2 2e09 2e0c 2e1c 2e20+5 2e55+4 3008+5 3014+4 fe59+3 fe64 ff08 ff5f ff62";

/** The mirrored signs whose partner is somewhere else, from the same file. */
const mirroredPairs = "<>[]{}«»∈∋∉∌∊∍∕⧵∟⯾∠⦣∡⦛∢⦠∤⫮≃⋍≅≌⊘⦸⊦⫞⊨⫤⊩⫣⊫⫥⊸⟜⋲⋺⋳⋻⋴⋼⋶⋽⋷⋾⟋⟍⦍⦐＜＞［］｛｝";

function mirrorTable(): ReadonlyMap<string, string> {
  const partners = new Map<string, string>();

  const pair = (left: string, right: string) => {
    partners.set(left, right);
    partners.set(right, left);
  };

  for (const run of mirroredNeighbors.split(" ")) {
    const [start = "", length = "1"] = run.split("+");
    const first = Number.parseInt(start, 16);

    for (let index = 0; index < Number(length); index += 1)
      pair(String.fromCodePoint(first + index * 2), String.fromCodePoint(first + index * 2 + 1));
  }

  const signs = Array.from(mirroredPairs);

  for (const [index, left] of signs.entries()) {
    const right = signs[index + 1];

    if (index % 2 === 0 && right !== undefined) pair(left, right);
  }

  return partners;
}

/** What right-to-left text shows in place of a sign, such as `‹` for `›`. */
export const mirrorPartners = mirrorTable();

const characterRange = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => String.fromCodePoint(first + index));

/**
 * Characters that styles add to any text: hyphens at a line end, dots where text is cut off, the
 * marks of `text-emphasis`, list numbers, and spaces of other widths, which become plain ones. The
 * others stand for a mark without a letter, for damaged text and for an empty last line.
 */
const alwaysIncluded =
  characterRange(0x20, 0x7e).join("") +
  "\u00a0\u00ad\u200b\u2010\u2011\u2026\ufe19\u25cc\ufffd" +
  "\u2022\u25e6\u25cf\u25cb\u25ce\u25c9\u25b2\u25b3\ufe45\ufe46";

/** The capitals of `capitalize` that differ from those of `uppercase`, such as `ǅ`. */
const titleCaseLetters = characterRange(0x01c4, 0x1fff).filter((letter) => /\p{Lt}/u.test(letter));

/** Letters that Unicode always writes as two characters, but that a shaper joins again. */
const alwaysSplit = characterRange(0x0900, 0x0fff)
  .filter((letter) => letter.normalize("NFC") !== letter)
  .map((letter) => ({ letter, parts: Array.from(letter.normalize("NFD")) }));

/** The first signs of the nine Indic blocks of 128 characters that share one layout. */
const indicBlocks = new Set(Array.from({ length: 9 }, (_, index) => 0x0900 + index * 0x80));

const viramaPlace = 0x4d;

/** Signs that vertical text, or the trimming of space around punctuation, looks at together. */
const eastAsianPunctuation =
  /[\u2013\u2014\u2018\u2019\u201c\u201d\u2025\u3000-\u303f\ufe4f\uff01-\uff65]/;

/** Extra characters for scripts that some shapers draw through characters nobody writes. */
const scriptCharacters: readonly {
  readonly script: RegExp;
  readonly characters: readonly string[];
}[] = [
  // Old Hebrew fonts place their marks through ready-made letters.
  { script: /\p{Script=Hebrew}/u, characters: characterRange(0xfb1d, 0xfb4f) },
  // Fonts without substitutions for Arabic join its letters through ready-made forms.
  {
    script: /\p{Script=Arabic}/u,
    characters: [
      ...characterRange(0xfb50, 0xfbff),
      ...characterRange(0xfc5e, 0xfc63),
      ...characterRange(0xfe70, 0xfefc),
    ],
  },
  // Old Thai fonts for Windows and the Mac keep raised and shifted marks in private characters.
  {
    script: /\p{Script=Thai}/u,
    characters: [...characterRange(0xf700, 0xf71a), ...characterRange(0xf880, 0xf89e)],
  },
  // The first half of the vowels on both sides of a letter, and the sign that joins letters.
  { script: /\p{Script=Khmer}/u, characters: ["\u17c1", "\u17d2"] },
  // Vertical forms, and the signs whose shapes decide how much space punctuation gives away.
  {
    script: eastAsianPunctuation,
    characters: [
      ...characterRange(0xfe10, 0xfe19),
      ...characterRange(0xfe30, 0xfe4f),
      ...Array.from("\u2018\u2019\u201c\u201d\u3001\u3002\uff0c\uff0e\uff1a\uff1b"),
    ],
  },
];

/** A letter with its marks, or any other single character. */
const pieces = /\P{M}?\p{M}+|[^]/gu;

/** Marks on one letter that are tried in every combination. Shapers sort no more than these. */
const longestCluster = 33;

/** Each different letter of the text once, so that a long text takes no longer than a short one. */
function distinctPieces(text: string): string {
  const joined = text.normalize("NFC");

  return [...new Set([...(text.match(pieces) ?? []), ...(joined.match(pieces) ?? [])])].join("\n");
}

/** The text as every value of `text-transform` and the small capitals of a browser show it. */
function letterCases(text: string): string {
  const upper = text.toUpperCase();
  const lower = text.toLowerCase();
  const cases = [text, upper, lower, upper.toLowerCase(), lower.toUpperCase()].join("\n");

  return (
    cases +
    // Which sigma ends a word depends on what follows, and the browser may cut texts elsewhere.
    (/[σς]/.test(cases) ? "σς" : "") +
    titleCaseLetters.filter((letter) => cases.includes(letter.toLowerCase())).join("")
  );
}

/**
 * Letters and marks in every combination that a shaper can join. When a font has no glyph for a
 * letter with two accents, for example, it tries the letter with either one.
 */
function addJoinedMarks(split: string, needed: Set<string>) {
  const seen = new Set<string>();

  for (const [cluster] of split.matchAll(/\P{M}?\p{M}+/gu)) {
    if (seen.has(cluster)) continue;
    seen.add(cluster);
    const parts = [...new Set(cluster)].slice(0, longestCluster);

    for (const [index, start] of parts.entries()) {
      // A set visits what is added to it while it is read, so third and fourth marks count too.
      const reached = new Set([start]);

      for (const letter of reached) {
        for (const mark of parts.slice(index + 1)) {
          const joined = (letter + mark).normalize("NFC");

          if (Array.from(joined).length === 1) reached.add(joined);
        }
      }

      for (const letter of reached) needed.add(letter);
    }
  }
}

/**
 * Every character whose glyph a browser can need to draw a text with any style.
 *
 * The rule: a font is asked for more than the written characters. Before a glyph is drawn, a style
 * can change the letter case or add signs, and the shaper can take a letter apart, join it with its
 * marks, mirror it, turn it for vertical text, or look at a neighbor's shape to place it. At each
 * step it asks the font whether it has the other character and draws differently when it does. So
 * all of those belong in a subset, whether or not the text or its style needs them today. What a
 * font replaces by its own rules is found in the font instead, by `subsetFont`.
 */
export function neededCharacters(text: string): string {
  const cases = letterCases(distinctPieces(text));
  const split = cases.normalize("NFD");

  // The last form splits the Thai and Lao vowel am, which has no canonical parts.
  const forms = [alwaysIncluded, cases, split, cases.normalize("NFC"), cases.normalize("NFKD")];
  const needed = new Set(forms.join(""));

  addJoinedMarks(split, needed);

  for (const { letter, parts } of alwaysSplit)
    if (parts.every((part) => needed.has(part))) needed.add(letter);

  for (const { script, characters } of scriptCharacters)
    if (script.test(cases)) for (const character of characters) needed.add(character);

  for (const letter of Array.from(needed)) {
    const partner = mirrorPartners.get(letter);

    if (partner !== undefined) needed.add(partner);
    const block = (letter.codePointAt(0) ?? 0) & ~0x7f;

    // The virama tells the shaper which letters have a joined form, even where none is written.
    if (indicBlocks.has(block)) needed.add(String.fromCodePoint(block + viramaPlace));
  }

  return [...needed].toSorted().join("");
}
