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
  /** Where words start in `letters`, and the end of the last one. */
  readonly words: readonly number[];
};

const unwritten = /[^\p{L}\p{N}]/gu;

/** Marks and invisible characters stand inside a word without ending it. */
const insideWord = /^[\p{M}\p{Cf}]$/u;

/** Writing that puts no spaces between words, or says a name in two letters. */
const dense = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

const knownLetters = new Map<string, string>();

/** One way to write a letter: without its case, its accents and its width. */
function foldLetter(letter: string): string {
  const known = knownLetters.get(letter);

  if (known !== undefined) return known;

  // Only capitals show that `ß` and `ss` or both forms of the Greek `σ` are the same.
  const folded = letter.normalize("NFKD").toUpperCase().toLowerCase().replace(unwritten, "");

  if (knownLetters.size < 20_000) knownLetters.set(letter, folded);

  return folded;
}

function fold(text: string): Folded {
  const letters: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const words: number[] = [];
  let at = 0;
  let between = true;

  for (const letter of text) {
    const end = at + letter.length;
    const folded = foldLetter(letter);

    if (folded !== "" && !insideWord.test(letter)) {
      if (between) words.push(starts.length);
      between = false;

      for (const part of folded.split("")) {
        letters.push(part);
        starts.push(at);
        ends.push(end);
      }
    } else if (insideWord.test(letter)) {
      if (ends.length > 0 && !between) ends[ends.length - 1] = end;
    } else between = true;
    at = end;
  }

  words.push(starts.length);

  return { letters: letters.join(""), starts, ends, words };
}

const wordsOf = ({ letters, words }: Folded): readonly string[] =>
  words.slice(0, -1).map((from, index) => letters.slice(from, words[index + 1]));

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

const shortestDenseText = 2;

type Needles = {
  /** Letters that are found inside of words too, by their number. */
  readonly runs: ReadonlyMap<number, ReadonlySet<string>>;
  /** Words that are found as a whole. */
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
    else if (letters.length >= shortestAnywhere) addRun(letters);
    else if (isDense && new Set(folded.starts).size >= shortestDenseText) addRun(letters);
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
      if (word.length >= shortestWord) words.add(word);

      for (let length = shortestText; length < Math.min(word.length, longRun); length += 1)
        beginnings.add(word.slice(0, length));
    }
  }

  return { runs, words, short, beginnings };
}

/** How a letter is covered. A joined one hides what stands between it and the next letter too. */
const covered = 1;

const joined = 2;

function findRepeated(text: string, folded: Folded, needles: Needles, whole: boolean): Uint8Array {
  const { letters, ends, words } = folded;
  const marks = new Uint8Array(letters.length);

  const mark = (from: number, to: number) => {
    marks.fill(joined, from, to - 1);
    marks[to - 1] = Math.max(marks[to - 1] ?? 0, covered);
  };

  for (const [length, runs] of needles.runs)
    for (let from = 0; from + length <= letters.length; from += 1)
      if (runs.has(letters.slice(from, from + length))) mark(from, from + length);

  for (const [index, from] of words.slice(0, -1).entries()) {
    const to = words[index + 1] ?? letters.length;
    const word = letters.slice(from, to);
    const isCut = () => /^\s?(?:…|\.{3})/.test(text.slice(ends[to - 1], (ends[to - 1] ?? 0) + 4));

    if (
      needles.short.has(word) ||
      (!whole && (needles.words.has(word) || (needles.beginnings.has(word) && isCut())))
    )
      mark(from, to);

    if (needles.short.size === 0 || to - from >= shortestAnywhere) continue;
    let written = word;
    let spelled = to - from === 1;

    // A short text of several words, or one with every letter in a box of its own.
    for (let next = index + 1; next < words.length - 1; next += 1) {
      const start = words[next] ?? letters.length;
      const end = words[next + 1] ?? letters.length;

      if (end - from >= shortestAnywhere) break;
      written += " " + letters.slice(start, end);
      spelled &&= end - start === 1;

      if (needles.short.has(written) || (spelled && needles.short.has(letters.slice(from, end))))
        mark(from, end);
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

  const hide = (text: string) => {
    if (isEmpty || text === "") return text;

    if (more) return standInFor(text);
    const folded = fold(text);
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
    hide,
    hideTogether: (parts) => {
      const hidden = hide(parts.join(""));
      let at = 0;

      return parts.map((part) => {
        at += part.length;

        return hidden.slice(at - part.length, at);
      });
    },
  };
}
