/** Neutral letters in place of a text. Its spaces and lines stay. */
export function standInFor(text: string): string {
  const letters = "sampletext";
  let position = 0;

  return text.replace(/\S/g, () => {
    const letter = letters[position % letters.length] ?? "x";
    position += 1;

    return letter;
  });
}

/** Texts that a person typed into the fields and editors of a page. */
export type TypedTexts = {
  readonly texts: readonly string[];
  /** There was more than these texts, so nothing on the page is known to be safe. */
  readonly more: boolean;
};

/** Finds the texts of fields wherever a page repeats them. */
export type RepeatedText = {
  /** Whether a text holds any part of a typed text, such as one of its words. */
  readonly isIn: (text: string) => boolean;
  /** Whether a text holds a typed text itself or a long part of it. Single words do not count. */
  readonly isWholeIn: (text: string) => boolean;
  /** Put neutral letters in the place of every repeated text. The length stays the same. */
  readonly hide: (text: string) => string;
  /** The same for texts that follow each other, because a typed text can run through several. */
  readonly hideTogether: (texts: readonly string[]) => readonly string[];
};

/** Letters and digits of a text in one way of writing, with the place of each in the text. */
type Folded = {
  readonly letters: string;
  readonly starts: readonly number[];
  /** The end of a letter with the accents behind it. */
  readonly ends: readonly number[];
  /** Where a word can start in `letters`, and the end of the last one. */
  readonly edges: readonly number[];
  /** What stands in front of each edge. */
  readonly gaps: readonly Gap[];
};

/**
 * Nothing between two parts of a word, such as `VISA6135` or words in elements that touch each
 * other. Other signs or spaces end a word, and a line also ends a number.
 */
const gap = { none: 0, sign: 1, line: 2 } as const;

type Gap = (typeof gap)[keyof typeof gap];

/** Signs for vowels are as much of a word as letters. Hebrew and Arabic can leave them out. */
const written =
  /^(?:[\p{L}\p{N}]|(?=\p{Alphabetic})(?![\u0345\p{Script_Extensions=Hebrew}\p{Script_Extensions=Arabic}])\p{M})$/u;

/** Marks and invisible characters stand inside a word without ending it. */
const insideWord = /^[\p{M}\p{Cf}\u02B9-\u02BC\u0640]$/u;

/** Letters by their class, but only signs such as the Hawaiian okina or a stretched Arabic line. */
const silent = /^[\u02B9-\u02BC\u0640]$/;

/** Writing that puts no spaces between words, or says a name in two letters. */
const dense = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

const korean = /^[\uAC00-\uD7A3]+$/;

/** Parts of a Korean letter, which is one syllable. */
const koreanParts = /[\u1100-\u1112][\u1161-\u1175][\u11A8-\u11C2]?|[^]/gu;

/** Letters with a stroke or of two letters, which Unicode does not split. People write them plain. */
const plainLetters = new Map(
  Object.entries({
    ł: "l",
    ø: "o",
    đ: "d",
    ð: "d",
    þ: "th",
    æ: "ae",
    œ: "oe",
    ı: "i",
    ħ: "h",
    ŧ: "t",
    ŋ: "n",
    ƀ: "b",
    ɓ: "b",
    ɖ: "d",
    ɗ: "d",
    ɨ: "i",
    ƙ: "k",
    ɲ: "n",
    ʉ: "u",
    ƶ: "z",
    ƴ: "y",
  }),
);

const knownLetters = new Map<string, string>();

/** One way to write a letter: without its case, its accents and its width. */
function foldLetter(letter: string): string {
  const known = knownLetters.get(letter);

  if (known !== undefined) return known;
  const whole = letter.normalize("NFC");

  // Only capitals show that `ß` and `ss` or both forms of the Greek `σ` are the same.
  const folded = korean.test(whole)
    ? whole
    : Array.from(letter.normalize("NFKD").toUpperCase().toLowerCase())
        .filter((part) => written.test(part) && !silent.test(part))
        .map((part) => plainLetters.get(part) ?? part)
        .join("");

  if (knownLetters.size < 20_000) knownLetters.set(letter, folded);

  return folded;
}

const isDigit = (letter: string) => /^\p{N}/u.test(letter);

const isCapital = (letter: string) => letter !== letter.toLowerCase();

/** @param parts - Places where another element starts. A word can start there without a space. */
function fold(text: string, parts: ReadonlySet<number> = new Set()): Folded {
  const letters: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const edges: number[] = [];
  const gaps: Gap[] = [];
  let at = 0;
  let between: Gap = gap.line;
  let digit = false;
  let capital = false;

  for (const letter of /[\u1161-\u1175]/.test(text) ? (text.match(koreanParts) ?? []) : text) {
    const end = at + letter.length;
    const folded = foldLetter(letter);

    if (folded !== "") {
      const isNumber = isDigit(folded);
      const isLarge = !isNumber && isCapital(letter);

      if (between !== gap.none || parts.has(at) || digit !== isNumber || (isLarge && !capital)) {
        edges.push(starts.length);
        gaps.push(between);
      }

      between = gap.none;
      digit = isNumber;
      capital = isLarge;

      for (const part of folded.split("")) {
        letters.push(part);
        starts.push(at);
        ends.push(end);
      }
    } else if (insideWord.test(letter)) {
      if (ends.length > 0 && between === gap.none) ends[ends.length - 1] = end;
    } else if (letter === "\n") between = gap.line;
    else between = between === gap.line ? between : gap.sign;
    at = end;
  }

  edges.push(starts.length);
  gaps.push(gap.line);

  return { letters: letters.join(""), starts, ends, edges, gaps };
}

/** Words between spaces or signs. */
function wordsOf({ letters, edges, gaps }: Folded): readonly string[] {
  const starts = edges.filter((_, index) => gaps[index] !== gap.none || index === 0);

  return starts.slice(0, -1).map((from, index) => letters.slice(from, starts[index + 1]));
}

/** So many letters in the same order are no accident, wherever they stand. */
const longRun = 8;

/** Writing without spaces says as much in half the letters. */
const denseRun = 4;

const digitRun = 5;

/** Shorter words are in every page by chance. */
const shortestWord = 4;

/** A shorter text only counts where it is a word of its own. */
const shortestAnywhere = 5;

const shortestText = 3;

/** A Korean word gets its ending without a space. This many letters count in front of one too. */
const koreanName = 3;

const shortestDense = 2;

type Needles = {
  /** Letters that are found inside of words too, by their number. */
  readonly runs: ReadonlyMap<number, ReadonlySet<string>>;
  /** Words that are found as a whole. The runs find longer ones. */
  readonly words: ReadonlySet<string>;
  /** Short texts with a space between their words. */
  readonly short: ReadonlySet<string>;
  /** First letters of words, which a page can show before an ellipsis. */
  readonly beginnings: ReadonlySet<string>;
};

/** Do something with every part that has this number of letters. */
function eachPart(letters: string, length: number, use: (part: string) => void): void {
  for (let from = 0; from + length <= letters.length; from += 1)
    use(letters.slice(from, from + length));
}

/** Everything of the typed texts that a page can show on its own. */
function readNeedles(texts: readonly string[]): Needles {
  const runs = new Map<number, Set<string>>();
  const words = new Set<string>();
  const short = new Set<string>();
  const beginnings = new Set<string>();

  const addRun = (run: string) => {
    const known = runs.get(run.length) ?? new Set();
    known.add(run);
    runs.set(run.length, known);
  };

  for (const text of texts) {
    const folded = fold(text);
    const { letters } = folded;
    const found = wordsOf(folded);
    const isDense = dense.test(letters);

    if (letters.length >= longRun) eachPart(letters, longRun, addRun);
    else if (letters.length >= (isDense ? shortestDense : shortestAnywhere)) addRun(letters);
    else if (letters.length >= shortestText) short.add(letters).add(found.join(" "));

    if (isDense)
      eachPart(letters, denseRun, (part) => {
        if (dense.test(part)) addRun(part);
      });

    for (const number of letters.match(/\d{4,}/g) ?? []) {
      eachPart(number, digitRun, addRun);
      eachPart(number, shortestWord, (part) => words.add(part));
    }

    for (const word of found) {
      const isShort = dense.test(word);

      if (word.length === koreanName && korean.test(word)) addRun(word);

      // A name with a year behind it, such as `anna1985`, is a word without the year too.
      for (const part of [word, ...(word.match(/\p{N}+|\P{N}+/gu) ?? [])])
        if (part.length < longRun && part.length >= (isShort ? shortestDense : shortestWord))
          words.add(part);

      for (
        let length = isShort ? shortestDense : shortestText;
        length < Math.min(word.length, longRun);
        length += 1
      )
        beginnings.add(word.slice(0, length));
    }
  }

  return { runs, words, short, beginnings };
}

/** How a letter is covered. A joined one hides what stands between it and the next letter too. */
const covered = 1;

const joined = 2;

function findRepeated(text: string, folded: Folded, needles: Needles, whole: boolean): Uint8Array {
  const { letters, ends, edges, gaps } = folded;
  const { runs, words, short, beginnings } = needles;
  const marks = new Uint8Array(letters.length);

  const mark = (from: number, to: number) => {
    marks.fill(joined, from, to - 1);
    marks[to - 1] = Math.max(marks[to - 1] ?? 0, covered);
  };

  for (const [length, known] of runs)
    for (let from = 0; from + length <= letters.length; from += 1)
      if (known.has(letters.slice(from, from + length))) mark(from, from + length);

  if (words.size === 0 && short.size === 0 && beginnings.size === 0) return marks;

  const isCut = (to: number) => {
    const end = ends[to - 1] ?? 0;

    return /^\s?(?:…|\.{3})/.test(text.slice(end, end + 4));
  };

  for (const [index, from] of edges.slice(0, -1).entries()) {
    let spaced = "";
    /** Nothing stands between the parts. */
    let isWord = true;
    /** Every letter stands alone, such as in boxes of their own. */
    let isSpelled = true;
    /** Only signs stand between the digits, such as in an amount or a time. */
    let isNumber = true;

    for (let next = index; next < edges.length - 1; next += 1) {
      const start = edges[next] ?? 0;
      const to = edges[next + 1] ?? 0;

      if (to - from >= longRun) break;
      const part = letters.slice(start, to);

      if (next > index && gaps[next] !== gap.none) {
        isWord = false;
        spaced += " ";
      }

      if (next > index && gaps[next] === gap.line) isNumber = false;
      isSpelled &&= to - start === 1;
      isNumber &&= isDigit(part);
      spaced += part;
      const parts = letters.slice(from, to);

      if (
        short.has(spaced) ||
        (isSpelled && short.has(parts)) ||
        (!whole &&
          (((isWord || isSpelled || (isNumber && parts.length === shortestWord)) &&
            words.has(parts)) ||
            (isWord && beginnings.has(parts) && isCut(to))))
      )
        mark(from, to);

      if (!isWord && !isSpelled && parts.length >= shortestWord) break;
    }
  }

  return marks;
}

/**
 * Look for typed texts by their letters and digits alone, whatever case, accents, spaces and signs
 * a page writes them with. A page can also show a part, so words, numbers and long runs count.
 */
export function repeatedText({ texts, more }: TypedTexts): RepeatedText {
  const needles = readNeedles(texts);

  const isEmpty =
    !more && needles.runs.size === 0 && needles.words.size === 0 && needles.short.size === 0;

  const search = (whole: boolean) => (text: string) => {
    if (isEmpty || text === "") return false;
    const folded = fold(text);

    return more
      ? folded.letters !== ""
      : findRepeated(text, folded, needles, whole).some((mark) => mark !== 0);
  };

  const hideParts = (text: string, starts?: ReadonlySet<number>) => {
    if (isEmpty || text === "") return text;

    if (more) return standInFor(text);
    const folded = fold(text, starts);
    const marks = findRepeated(text, folded, needles, false);
    const parts: string[] = [];
    let done = 0;

    for (let index = 0; index < marks.length; index += 1) {
      if (marks[index] === 0) continue;
      const from = Math.max(done, folded.starts[index] ?? 0);

      while (marks[index] === joined) index += 1;
      const to = folded.ends[index] ?? text.length;
      parts.push(text.slice(done, from), standInFor(text.slice(from, to)));
      done = to;
    }

    return parts.join("") + text.slice(done);
  };

  return {
    isIn: search(false),
    isWholeIn: search(true),
    hide: (text) => hideParts(text),
    hideTogether: (parts) => {
      const starts: number[] = [];
      let at = 0;

      for (const part of parts) {
        starts.push(at);
        at += part.length;
      }

      const hidden = hideParts(parts.join(""), new Set(starts));

      return parts.map((part, index) => {
        const from = starts[index] ?? 0;

        return hidden.slice(from, from + part.length);
      });
    },
  };
}
