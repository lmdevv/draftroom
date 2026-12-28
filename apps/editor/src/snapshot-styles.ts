/**
 * Work of a browser for the styles of one page, in units of about a tenth of a microsecond. Pages
 * from anywhere hold rules that visit every pair of elements, and no browser can be interrupted.
 */
const mostStyleWork = 10_000_000;

/** Letters that a browser may write before and after elements. */
const mostGeneratedLetters = 1_000_000;

/** Columns that hold more lines than this many screens of themselves stay a single one. */
const mostColumnParts = 200;

const deepestColumns = 2;

/** Marks what is laid out without columns. */
const flatAttribute = "data-draftroom-flat";

/** Numbers of a page that decide how long a selector takes. */
type PageSize = {
  readonly elements: number;
  /** Elements for every class, ID and tag, named as in a selector. */
  readonly counts: ReadonlyMap<string, number>;
  /** Pairs of elements with the same parent. */
  readonly pairs: number;
  /** Pairs of an element with another one around it. */
  readonly nested: number;
  /** Pairs of an element with one that stands before it, or before anything around it. */
  readonly earlier: number;
  /** Most elements with the same parent. */
  readonly longest: number;
};

function measureTree(page: Document): PageSize {
  const counts = new Map<string, number>();
  const depths = new Map<Element, number>();
  const places = new Map<Element, number>();
  const last = new Map<Element | null, number>();
  let elements = 0;
  let pairs = 0;
  let nested = 0;
  let earlier = 0;
  let longest = 0;

  const add = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);

  for (const element of page.querySelectorAll("*")) {
    const parent = element.parentElement;
    const depth = parent === null ? 0 : (depths.get(parent) ?? 0) + 1;
    depths.set(element, depth);
    const place = last.get(parent) ?? 0;
    const before = place + (parent === null ? 0 : (places.get(parent) ?? 0));
    last.set(parent, place + 1);
    places.set(element, before);
    elements += 1;
    nested += depth;
    earlier += before;
    longest = Math.max(longest, element.childElementCount);
    pairs += element.childElementCount ** 2 / 2;
    add(element.localName);

    if (element.id !== "") add("#" + element.id);

    for (const name of element.classList) add("." + name);
  }

  return { elements, counts, pairs, nested, earlier, longest };
}

const mark = /\\.|[()[\],>+~\s]/gs;

/** One part of a selector without spaces, and what connects it to the part in front of it. */
type Step = { readonly compound: string; readonly combinator: string };

/** Split a selector at the commas outside its brackets, and every part into its steps. */
function readSelectors(selector: string): readonly (readonly Step[])[] {
  const selectors: Step[][] = [];
  let steps: Step[] = [];
  let combinator = "";
  let depth = 0;
  let from = 0;

  const endStep = (to: number) => {
    const compound = selector.slice(from, to).trim();

    if (compound !== "") {
      steps.push({ compound, combinator });
      combinator = "";
    }
  };

  for (const { 0: sign, index } of selector.matchAll(mark)) {
    if (sign === "(" || sign === "[") depth += 1;
    else if (sign === ")" || sign === "]") depth -= 1;
    else if (depth === 0 && !sign.startsWith("\\")) {
      endStep(index);
      from = index + 1;

      if (sign === ",") {
        selectors.push(steps);
        steps = [];
        combinator = "";
      } else if (combinator === "" || /\S/.test(sign)) combinator = /\S/.test(sign) ? sign : " ";
    }
  }

  endStep(selector.length);

  return [...selectors, steps];
}

/** Elements that the names in a part without spaces leave over. */
function candidates(compound: string, page: PageSize, around: number): number {
  let plain = compound;

  // The innermost brackets go first. A selector that nests deeper than this counts as any element.
  for (let level = 0; level < 8 && /[()[\]]/.test(plain); level += 1)
    plain = plain.replace(/\([^()]*\)|\[[^[\]]*\]/g, "");

  if (/[()[\]]/.test(plain)) return page.elements;

  if (plain.includes("&")) return around;
  const names = plain.replace(/::?[\w-]+/g, "").match(/[.#]?(?:\\.|[^\s.#:*|\\])+/g) ?? [];

  return names.reduce((least, name) => {
    // A letter that is written as a number could be any.
    if (/\\[\da-f]/i.test(name)) return least;
    const written = name.replace(/\\(.)/g, "$1");

    return Math.min(least, page.counts.get(written) ?? page.counts.get(written.toLowerCase()) ?? 0);
  }, page.elements);
}

type Call = { readonly name: string; readonly argument: string };

/** Pseudo-classes with brackets in one part of a selector, such as `:not(…)`. */
function readCalls(compound: string): readonly Call[] {
  const calls: Call[] = [];
  let depth = 0;
  let from = 0;

  for (const { 0: sign, index } of compound.matchAll(/\\.|[()]/gs)) {
    if (sign === "(") {
      if (depth === 0) from = index + 1;
      depth += 1;
    } else if (sign === ")") {
      depth -= 1;

      if (depth === 0) {
        const name = /:([\w-]+)$/.exec(compound.slice(0, from - 1))?.[1]?.toLowerCase();

        if (name !== undefined) calls.push({ name, argument: compound.slice(from, index) });
      }
    }
  }

  return calls;
}

/** A browser remembers what it found inside an element only for names. */
const isRemembered = (argument: string) => !/[(:]/.test(argument);

const deepestCall = 6;

type Check = {
  /** Time to compare the selector with one element, on average. */
  readonly each: number;
  /** Time that is only spent once for every element of the page. */
  readonly once: number;
};

/**
 * Time to compare a selector with an element, as far as it can get. The numbers come from
 * measurements of Chromium with a few thousand selectors.
 */
function checkWork(steps: readonly Step[], page: PageSize, around: number, level = 0): Check {
  if (level > deepestCall) return { each: Infinity, once: 0 };
  const { elements, pairs, nested, earlier, longest } = page;
  const inside = nested / elements;
  // Inside of another selector the long lists count, because most of the comparisons are there.
  const before = level === 0 ? pairs / elements : longest;
  const beforeAll = level === 0 ? earlier / elements : longest + earlier / elements;
  let descends = false;
  let follows = false;
  let each = 0;
  let once = 0;

  for (const [index, { compound, combinator }] of steps.toReversed().entries()) {
    // The parts further left are compared with everything around or before the element.
    const places = 1 + (follows ? (descends ? beforeAll : before) : 0) + (descends ? inside : 0);
    const found = candidates(compound, page, around);
    let calls = 0;

    for (const { name, argument } of readCalls(compound)) {
      const counted = name.startsWith("nth-");
      const list = counted ? /\sof\s(.*)/is.exec(argument)?.[1] : argument;

      if (counted) calls += 5;

      if (list === undefined || !(counted || ["is", "where", "not", "has"].includes(name)))
        continue;

      const inner = readSelectors(list)
        .map((part) => checkWork(part, page, around, level + 1))
        .reduce((sum, part) => ({ each: sum.each + part.each, once: sum.once + part.once }));

      once += inner.once;

      if (name !== "has") {
        calls += inner.each * (counted ? before : 1);
        continue;
      }

      const beside = /^\s*~/.test(list) ? beforeAll : 0;

      if (isRemembered(list)) {
        once += found * (20 + (inside + beside) / 5);
        calls += 3;
      } else {
        once += found * 150;
        // Without its memory a browser looks through a large element for each one inside it.
        calls += 3 + ((index === 0 ? inside : elements) + beside) * inner.each;
      }
    }

    each += places * (0.17 + (found / elements) * calls);
    descends ||= combinator === " ";
    follows ||= combinator === "~";
  }

  return { each, once };
}

/** Time for the selectors of a rule, together with finding the elements that they could mean. */
function selectorWork(selector: string, page: PageSize, around: number): number {
  return readSelectors(selector).reduce((sum, steps) => {
    const { each, once } = checkWork(steps, page, around);

    return sum + candidates(steps.at(-1)?.compound ?? "*", page, around) * (1 + each) + once;
  }, 0);
}

type Realm = Window & typeof globalThis;

type Limited = {
  /** Some rule had to go. */
  readonly removed: boolean;
  /** Elements with rules that write a text which only their styles know. */
  readonly writers: ReadonlySet<Element>;
  /** Elements that could have columns. */
  readonly columns: ReadonlySet<Element>;
};

const namesColumns = /(?<![\w-])(?:-webkit-)?column(?:s|-count|-width)\s*:/i;

/** A selector for the elements themselves instead of what is written before and after them. */
const withoutPseudo = (selector: string) =>
  readSelectors(selector)
    .map((steps) =>
      steps
        .map(({ compound, combinator }) => {
          const plain = compound.replace(/::?(?:before|after)\b.*$/is, "");

          return combinator + (plain === "" ? "*" : plain);
        })
        .join(""),
    )
    .join(",");

/** Take out the rules that would take a browser too long together. The first ones may stay. */
function limitRules(sheets: readonly CSSStyleSheet[], page: Document, view: Realm): Limited {
  const size = measureTree(page);
  let work = mostStyleWork;
  let letters = mostGeneratedLetters;
  let removed = false;
  const writers = new Set<Element>();

  const columns = new Set<Element>(
    Array.from(page.querySelectorAll("[style*=column i]")).filter((element) =>
      namesColumns.test(element.getAttribute("style") ?? ""),
    ),
  );

  const visit = (
    list: CSSStyleSheet | CSSGroupingRule | CSSStyleRule,
    around: number,
    parent = "",
  ): void => {
    let index = 0;

    while (index < list.cssRules.length) {
      const rule = list.cssRules[index];

      if (rule instanceof view.CSSStyleRule) {
        const { selectorText } = rule;

        const matched = readSelectors(selectorText).reduce(
          (sum, steps) => sum + candidates(steps.at(-1)?.compound ?? "*", size, around),
          0,
        );

        const cost = selectorWork(selectorText, size, around);
        const { content } = rule.style;
        const written = content.length * matched;

        if (cost > work || written > letters) {
          list.deleteRule(index);
          removed = true;
          continue;
        }

        const plain = selectorText.includes("&")
          ? selectorText.replaceAll("&", ":is(" + parent + ")")
          : parent === ""
            ? selectorText
            : ":is(" + parent + ") :is(" + selectorText + ")";

        const add = (found: Set<Element>, selector: string) => {
          for (const element of page.querySelectorAll(selector)) found.add(element);
        };

        if (content.includes("var(")) add(writers, withoutPseudo(plain));

        if (namesColumns.test(rule.style.cssText)) add(columns, plain);
        work -= cost;
        letters -= written;
        visit(rule, matched, plain);
      } else if (rule instanceof view.CSSGroupingRule) visit(rule, around, parent);

      index += 1;
    }
  };

  for (const sheet of sheets) visit(sheet, size.elements);

  return { removed, writers, columns };
}

/** Whether variables make the text before and after elements too long. */
function writesTooMuch(writers: ReadonlySet<Element>, view: Realm): boolean {
  let letters = mostGeneratedLetters;

  for (const element of writers)
    for (const place of ["::before", "::after"]) {
      letters -= view.getComputedStyle(element, place).content.length;

      if (letters < 0) return true;
    }

  return false;
}

/** Give the columns back, but not in other columns and not where they would be thousands. */
function restoreColumns(columns: ReadonlySet<Element>): boolean {
  const levels = new Map<Element, number>();

  const fitting = Array.from(columns).filter((element) => {
    const outer = element.parentElement?.closest("[" + flatAttribute + "]");
    const level = outer == null ? 1 : (levels.get(outer) ?? 0) + 1;
    levels.set(element, level);

    return (
      level <= deepestColumns &&
      element.scrollHeight <= Math.max(1, element.clientHeight) * mostColumnParts
    );
  });

  for (const element of fitting) element.removeAttribute(flatAttribute);

  return fitting.length < columns.size;
}

/** Sheets that come before those of the page. The first one hides it until its rules are known. */
export const ownSheets: readonly string[] = [
  "html { display: none !important; }",
  "html, body { margin: 0; padding: 0; } [" + flatAttribute + "] { columns: auto !important; }",
];

/** Media of a sheet that waits to be looked at. */
export const waitingMedia = "not all";

/**
 * Show a page whose style sheets wait, without the rules that would freeze a browser.
 *
 * @returns Whether something had to go.
 */
export function showPage(page: Document): boolean {
  const view = page.defaultView;
  const [curtain, own, ...sheets] = page.styleSheets;

  if (view === null || curtain === undefined || own === undefined) return false;
  const { removed, writers, columns } = limitRules(sheets, page, view);

  for (const sheet of sheets) sheet.media.mediaText = "all";

  // Columns stay away until the sizes without them are known.
  for (const element of columns) element.setAttribute(flatAttribute, "");
  // Styles can be read while the page is hidden, and nothing is laid out for them.
  const long = writesTooMuch(writers, view);

  if (long)
    own.insertRule("*::before, *::after { content: none !important; }", own.cssRules.length);
  curtain.disabled = true;
  const flat = restoreColumns(columns);

  return removed || long || flat;
}
