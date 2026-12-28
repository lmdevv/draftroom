/**
 * Work of a browser for the styles of one page, in units of about a tenth of a microsecond. Pages
 * from anywhere hold rules that visit every pair of elements, and no browser can be interrupted.
 */
const mostStyleWork = 25_000_000;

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
  /** What stands in the elements for every class, ID and tag. */
  readonly families: ReadonlyMap<string, Family>;
};

/** What stands in the elements with one name. */
type Family = {
  readonly children: number;
  /** Pairs of children with the same parent. */
  readonly pairs: number;
  /** Children, their children and so on. Elements in each other can count some twice. */
  readonly descendants: number;
};

/**
 * Write the names in a selector without escapes. Signs that mean something in a selector get a
 * place among the private letters, so `.a\\:b` stays one name and is not taken for a pseudo-class.
 */
const plainNames = (selector: string) =>
  selector.replace(
    /\\([\da-f]{1,6})\s?|\\([^])/gi,
    (_, code: string | undefined, sign: string | undefined) =>
      code === undefined ? plainName(sign ?? "") : plainName(readLetter(Number.parseInt(code, 16))),
  );

const readLetter = (code: number) =>
  code === 0 || code > 0x10_ff_ff ? "\uFFFD" : String.fromCodePoint(code);

const plainName = (name: string) =>
  name.replace(/[\0-,./:-@[-^`{-\x7F]/g, (sign) =>
    String.fromCodePoint(0xe000 + (sign.codePointAt(0) ?? 0)),
  );

function measureTree(page: Document): PageSize {
  const counts = new Map<string, number>();
  const depths = new Map<Element, number>();
  const places = new Map<Element, number>();
  const last = new Map<Element | null, number>();
  const families = new Map<string, { children: number; pairs: number; descendants: number }>();
  let elements = 0;
  let pairs = 0;
  let nested = 0;
  let earlier = 0;
  let longest = 0;

  const all = Array.from(page.querySelectorAll("*"));
  const sizes = new Map<Element, number>();

  for (const element of all.toReversed()) {
    const parent = element.parentElement;

    if (parent !== null)
      sizes.set(parent, (sizes.get(parent) ?? 0) + 1 + (sizes.get(element) ?? 0));
  }

  for (const element of all) {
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
    const children = element.childElementCount;
    const compared = children ** 2 / 2;
    pairs += compared;

    for (const name of [
      element.localName,
      ...(element.id === "" ? [] : ["#" + plainName(element.id)]),
      ...Array.from(element.classList, (word) => "." + plainName(word)),
    ]) {
      counts.set(name, (counts.get(name) ?? 0) + 1);

      if (children === 0) continue;
      const family = families.get(name) ?? { children: 0, pairs: 0, descendants: 0 };
      family.children += children;
      family.descendants += sizes.get(element) ?? 0;
      family.pairs += compared;
      families.set(name, family);
    }
  }

  return { elements, counts, pairs, nested, earlier, longest, families };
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

/** Classes, IDs and tags of a part without spaces. Nothing is known when it nests too deeply. */
function namesOf(compound: string): readonly string[] {
  let plain = compound;

  // The innermost brackets go first. A selector that nests deeper than this counts as any element.
  for (let level = 0; level < 8 && /[()[\]]/.test(plain); level += 1)
    plain = plain.replace(/\([^()]*\)|\[[^[\]]*\]/g, "");

  if (/[()[\]]/.test(plain)) return [];

  return plain.replace(/::?[\w-]+/g, "").match(/[.#]?[^\s.#:*|&]+/g) ?? [];
}

/** What a page has for a name. Tags count in capitals too. */
const lookUp = <Value>(known: ReadonlyMap<string, Value>, name: string) =>
  known.get(name) ?? known.get(name.toLowerCase());

/** The rules around a selector that a browser looks at for each element too. */
type Surrounding = {
  /** Elements that `&` stands for. */
  readonly found: number;
  /** Time to compare one element with the rule around, and with the scope. */
  readonly each: number;
};

/** Elements that the names in a part without spaces leave over. */
const candidates = (compound: string, page: PageSize, { found }: Surrounding): number =>
  namesOf(compound).reduce(
    (least, name) => Math.min(least, lookUp(page.counts, name) ?? 0),
    compound.includes("&") ? found : page.elements,
  );

/** A browser knows the names around an element beforehand, but it looks at so many only. */
const mostNamesAround = 4;

type Reach = {
  /** Elements that stand in what a selector names. The browser is done with others at once. */
  readonly elements: number;
  /** Pairs of these elements where one has to be compared with the other before it. */
  readonly pairs: number;
};

/** The elements that need more than a look. In `.list > * ~ *` only the children of a list do. */
function reachOf(steps: readonly Step[], page: PageSize): Reach {
  let elements = page.elements;
  let { pairs } = page;
  let names = 0;
  let isBeside = true;

  for (let index = steps.length - 1; index > 0 && names < mostNamesAround; index -= 1) {
    const combinator = steps[index]?.combinator;

    if (combinator === "~" || combinator === "+") continue;

    for (const name of namesOf(steps[index - 1]?.compound ?? "").slice(
      0,
      mostNamesAround - names,
    )) {
      const family = lookUp(page.families, name);
      elements = Math.min(elements, family?.[combinator === ">" ? "children" : "descendants"] ?? 0);

      if (combinator === ">" && isBeside) pairs = Math.min(pairs, family?.pairs ?? 0);
      names += 1;
    }

    isBeside = false;
  }

  return { elements, pairs };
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
function checkWork(steps: readonly Step[], page: PageSize, around: Surrounding, level = 0): Check {
  if (level > deepestCall) return { each: Infinity, once: 0 };
  const { elements, nested, earlier, longest } = page;
  const reach = reachOf(steps, page);
  const inside = nested / elements;
  // Inside of another selector the long lists count, because most of the comparisons are there.
  const before = level === 0 ? reach.pairs / Math.max(1, reach.elements) : longest;
  const beforeAll = level === 0 ? earlier / elements : longest + earlier / elements;
  let descends = false;
  let follows = false;
  let each = 0;
  let once = 0;

  for (const [index, { compound, combinator }] of steps.toReversed().entries()) {
    // The parts further left are compared with everything around or before the element.
    const places = 1 + (follows ? (descends ? beforeAll : before) : 0) + (descends ? inside : 0);
    const found = candidates(compound, page, around);
    let calls = compound.includes("&") ? around.each : 0;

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
        once += found * (40 + (inside + beside) / 5);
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

/** The parts of the selectors of a rule. Inside of another rule they start with that one. */
const readRule = (selector: string, isNested: boolean) =>
  readSelectors(plainNames(selector)).map((steps) => {
    const [first] = steps;

    if (!isNested || first === undefined || steps.some(({ compound }) => compound.includes("&")))
      return steps;
    const { compound, combinator } = first;

    return steps.toSpliced(
      0,
      1,
      { compound: "&", combinator: "" },
      { compound, combinator: combinator === "" ? " " : combinator },
    );
  });

/** Time to see that the names around an element are not those of a rule. */
const lookWork = 0.1;

/** Time for the selectors of a rule, together with finding the elements that they could mean. */
function ruleWork(selectors: readonly (readonly Step[])[], page: PageSize, around: Surrounding) {
  let work = 0;
  let found = 0;
  let each = 0;
  let once = 0;

  for (const steps of selectors) {
    const check = checkWork(steps, page, around);
    const here = candidates(steps.at(-1)?.compound ?? "*", page, around);
    work += here * lookWork + Math.min(here, reachOf(steps, page).elements) * (1 + check.each);
    found += here;
    each += check.each;
    once += check.once;
  }

  return { work: work + once, found, each, once };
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

/** What a rule stands in. */
type Outside = {
  readonly around: Surrounding;
  /** Selector for the elements of the rule or scope around, or nothing. */
  readonly outer: string;
  /** A rule in a style rule means the elements inside of that one's. */
  readonly isNested: boolean;
};

const isScope = (rule: CSSRule | undefined): rule is CSSScopeRule =>
  rule !== undefined && "start" in rule && "end" in rule;

/** A selector that says by itself which elements it means in a rule or scope. */
function insideOf(selector: string, outer: string, isNested: boolean): string {
  if (outer === "") return selector;
  const around = ":is(" + outer + ")";

  if (/&|:scope\b/i.test(selector)) return selector.replace(/&|:scope\b/gi, () => around);

  return isNested ? around + " :is(" + selector + ")" : selector;
}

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
    { around, outer, isNested }: Outside,
  ): void => {
    let index = 0;

    const remove = () => {
      list.deleteRule(index);
      index -= 1;
      removed = true;
    };

    for (; index < list.cssRules.length; index += 1) {
      const rule = list.cssRules[index];

      if (rule instanceof view.CSSStyleRule) {
        const { selectorText } = rule;
        const cost = ruleWork(readRule(selectorText, isNested), size, around);
        const { content } = rule.style;
        const written = content.length * cost.found;

        if (cost.work > work || written > letters) {
          remove();
          continue;
        }

        const plain = insideOf(selectorText, outer, isNested);

        const add = (found: Set<Element>, selector: string) => {
          for (const element of page.querySelectorAll(selector)) found.add(element);
        };

        if (content.includes("var(")) add(writers, withoutPseudo(plain));

        if (namesColumns.test(rule.style.cssText)) add(columns, plain);
        work -= cost.work;
        letters -= written;
        visit(rule, { around: cost, outer: plain, isNested: true });
      } else if (isScope(rule)) {
        const [start, end] = [rule.start, rule.end].map((selector) =>
          ruleWork(readRule(selector ?? "*", false), size, around),
        );

        // Every element is compared with the start once, and with the end from each start around it.
        const each = (start?.each ?? 0) + (end?.each ?? 0) * (1 + size.nested / size.elements);
        const cost = size.elements * (1 + each) + (start?.once ?? 0) + (end?.once ?? 0);

        if (cost > work) {
          remove();
          continue;
        }

        work -= cost;
        visit(rule, {
          around: { found: start?.found ?? 0, each: start?.each ?? 0 },
          outer: insideOf(rule.start ?? "*", outer, false),
          isNested: false,
        });
      } else if (rule instanceof view.CSSGroupingRule) visit(rule, { around, outer, isNested });
    }
  };

  for (const sheet of sheets)
    visit(sheet, { around: { found: size.elements, each: 0 }, outer: "", isNested: false });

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
