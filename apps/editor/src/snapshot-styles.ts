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
};

function measureTree(page: Document): PageSize {
  const counts = new Map<string, number>();
  const depths = new Map<Element, number>();
  let elements = 0;
  let pairs = 0;
  let nested = 0;

  const add = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);

  for (const element of page.querySelectorAll("*")) {
    const parent = element.parentElement;
    const depth = parent === null ? 0 : (depths.get(parent) ?? 0) + 1;
    depths.set(element, depth);
    elements += 1;
    nested += depth;
    pairs += element.childElementCount ** 2 / 2;
    add(element.localName);

    if (element.id !== "") add("#" + element.id);

    for (const name of element.classList) add("." + name);
  }

  return { elements, counts, pairs, nested };
}

const brackets = /[()[\]]/;

/** Split a selector at the commas outside its brackets. */
function splitSelectors(selector: string): readonly string[] {
  if (!brackets.test(selector)) return selector.split(",");
  const parts: string[] = [];
  let depth = 0;
  let from = 0;

  for (const { 0: character, index } of selector.matchAll(/[()[\],]/g)) {
    if (character === "(" || character === "[") depth += 1;
    else if (character !== ",") depth -= 1;
    else if (depth === 0) {
      parts.push(selector.slice(from, index));
      from = index + 1;
    }
  }

  return [...parts, selector.slice(from)];
}

/** The last simple selectors, outside any brackets. They decide which elements are looked at. */
function lastCompound(selector: string): string {
  let plain = selector;

  // The innermost brackets go first. A selector that nests deeper than this counts as any element.
  for (let level = 0; level < 8 && brackets.test(plain); level += 1)
    plain = plain.replace(/\([^()]*\)|\[[^[\]]*\]/g, "");

  return brackets.test(plain)
    ? "*"
    : (plain
        .trim()
        .split(/[\s>+~]+/)
        .at(-1) ?? "*");
}

/** Elements that a browser compares with a selector. */
function candidates(selector: string, page: PageSize, around: number): number {
  const compound = lastCompound(selector);

  if (compound.includes("&")) return around;
  const names = compound.replace(/::?[\w-]+/g, "").match(/[.#]?(?:\\.|[^\s.#:*|\\])+/g) ?? [];

  return names.reduce((least, name) => {
    // A letter that is written as a number could be any.
    if (/\\[\da-f]/i.test(name)) return least;
    const plain = name.replace(/\\(.)/g, "$1");

    return Math.min(least, page.counts.get(plain) ?? page.counts.get(plain.toLowerCase()) ?? 0);
  }, page.elements);
}

/** Time for one selector, fitted to measurements of Chromium. */
function selectorWork(selector: string, page: PageSize, around: number): number {
  const matched = candidates(selector, page, around);
  const besides = selector.replaceAll("~=", "");
  const siblings = Math.min(page.pairs, matched * page.elements);

  if (/:has\(/i.test(selector))
    return matched * 11 + (page.nested + (/[~+]/.test(besides) ? page.pairs : 0)) / 5;

  return (
    matched * (selector.includes(":nth-") ? 2 : 1) + (besides.includes("~") ? siblings / 6 : 0)
  );
}

type Realm = Window & typeof globalThis;

type Limited = {
  /** Some rule had to go. */
  readonly removed: boolean;
  /** Some rule writes text that only the shown page knows. */
  readonly generates: boolean;
};

/** Take out the rules that would take a browser too long together. The first ones may stay. */
function limitRules(sheets: readonly CSSStyleSheet[], page: PageSize, view: Realm): Limited {
  let work = mostStyleWork;
  let letters = mostGeneratedLetters;
  let removed = false;
  let generates = false;

  const visit = (list: CSSStyleSheet | CSSGroupingRule | CSSStyleRule, around: number): void => {
    let index = 0;

    while (index < list.cssRules.length) {
      const rule = list.cssRules[index];

      if (rule instanceof view.CSSStyleRule) {
        const parts = splitSelectors(rule.selectorText);
        const matched = parts.reduce((sum, part) => sum + candidates(part, page, around), 0);
        const cost = parts.reduce((sum, part) => sum + selectorWork(part, page, around), 0);
        const { content } = rule.style;
        const written = content.length * matched;

        if (cost > work || written > letters) {
          list.deleteRule(index);
          removed = true;
          continue;
        }

        generates ||= content.includes("var(");
        work -= cost;
        letters -= written;
        visit(rule, matched);
      } else if (rule instanceof view.CSSGroupingRule) visit(rule, around);

      index += 1;
    }
  };

  for (const sheet of sheets) visit(sheet, page.elements);

  return { removed, generates };
}

/** Whether variables make the text before and after elements too long. */
function writesTooMuch(page: Document, view: Realm): boolean {
  let letters = mostGeneratedLetters;

  for (const element of page.querySelectorAll("*"))
    for (const place of ["::before", "::after"]) {
      letters -= view.getComputedStyle(element, place).content.length;

      if (letters < 0) return true;
    }

  return false;
}

/** Lay every element with columns out without them, until their sizes are known. */
function flattenColumns(page: Document, view: Realm): readonly Element[] {
  const columns = Array.from(page.querySelectorAll("*")).filter((element) => {
    const { columnCount, columnWidth } = view.getComputedStyle(element);

    return columnCount !== "auto" || columnWidth !== "auto";
  });

  for (const element of columns) element.setAttribute(flatAttribute, "");

  return columns;
}

/** Give the columns back, but not in other columns and not where they would be thousands. */
function restoreColumns(columns: readonly Element[]): boolean {
  const levels = new Map<Element, number>();

  const fitting = columns.filter((element) => {
    const outer = element.parentElement?.closest("[" + flatAttribute + "]");
    const level = outer == null ? 1 : (levels.get(outer) ?? 0) + 1;
    levels.set(element, level);

    return (
      level <= deepestColumns &&
      element.scrollHeight <= Math.max(1, element.clientHeight) * mostColumnParts
    );
  });

  for (const element of fitting) element.removeAttribute(flatAttribute);

  return fitting.length < columns.length;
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
  const { removed, generates } = limitRules(sheets, measureTree(page), view);

  for (const sheet of sheets) sheet.media.mediaText = "all";

  // Styles can be read while the page is hidden, and nothing is laid out for them.
  const columns = flattenColumns(page, view);
  const long = generates && writesTooMuch(page, view);

  if (long)
    own.insertRule("*::before, *::after { content: none !important; }", own.cssRules.length);
  curtain.disabled = true;
  const flat = restoreColumns(columns);

  return removed || long || flat;
}
