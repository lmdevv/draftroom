/** Deepest JSX nesting the HTML parser keeps. Past it, the browser silently flattens the tree. */
const maxElements = 128;

/**
 * Longest run of tokens that can nest inside one pair of braces. Literal values need only a few,
 * and entries of an object do not add up.
 */
const maxTokens = 128;

const reasons = {
  root: "Expected one JSX element or fragment",
  depth: "JSX exceeds the import nesting limit",
  tag: "Use supported elements with explicit attributes",
  value: "Use literal values inside braces",
};

const trivia = /(?:\s|\/\/[^\n\r\u2028\u2029]*|\/\*[^]*?\*\/)/y;

const attributeName = /[^\s/<>{}()"'`,;.]+/y;

const word = /[\p{ID_Continue}$\\\u200c\u200d]+/uy;

const importLine = /import\s[^;'"]*(?:"[^"\n]*"|'[^'\n]*')/y;

const exportedFunction = /export\s+default\s+function(?=[\s(/])/y;

const punctuation = /\.\.\.|[()[\]:.+-]/y;

type Scanner = {
  /** Consume the pattern here. Returns undefined, without moving, when it does not match. */
  readonly take: (pattern: RegExp) => string | undefined;
  readonly eat: (text: string) => boolean;
  readonly skipTrivia: () => void;
  /** Continue after the next occurrence. False when there is none. */
  readonly skipPast: (text: string) => boolean;
  /** Stop at the next character that opens a tag or braces in JSX text. */
  readonly skipText: () => void;
  /** Read a JavaScript string or template without substitutions. */
  readonly literal: (quote: string) => boolean;
  readonly done: () => boolean;
};

function scanner(source: string): Scanner {
  let at = 0;

  function take(pattern: RegExp) {
    pattern.lastIndex = at;
    const text = pattern.exec(source)?.[0];

    if (text !== undefined) at += text.length;

    return text;
  }

  function eat(text: string) {
    if (!source.startsWith(text, at)) return false;
    at += text.length;

    return true;
  }

  return {
    take,
    eat,
    skipTrivia: () => {
      while (take(trivia) !== undefined);
    },
    skipPast: (text) => {
      const end = source.indexOf(text, at);

      if (end < 0) return false;
      at = end + text.length;

      return true;
    },
    skipText: () => {
      while (at < source.length && source[at] !== "<" && source[at] !== "{") at += 1;
    },
    literal: (quote) => {
      if (!eat(quote)) return false;

      while (at < source.length) {
        const char = source[at];

        if (char === quote) return eat(quote);

        if (quote === "`" ? source.startsWith("${", at) : char === "\n" || char === "\r")
          return false;
        const escaped = source.startsWith("\r\n", at + 1) ? 3 : 2;
        at += char === "\\" ? escaped : 1;
      }

      return false;
    },
    done: () => at >= source.length,
  };
}

/** Read up to the brace that closes a JSX value. Anything but plain values fails. */
function valueProblem(scan: Scanner): string | undefined {
  const open: { readonly close: string; readonly tokens: number }[] = [{ close: "}", tokens: 0 }];
  let tokens = 0;
  let mayOpenObject = true;

  for (;;) {
    scan.skipTrivia();
    const inner = open.at(-1);

    if (inner === undefined || scan.done()) return undefined;

    if (scan.eat(inner.close)) {
      open.pop();

      if (open.length === 0) return undefined;
      tokens = inner.tokens;
      mayOpenObject = false;
      continue;
    }

    if (scan.eat(",")) {
      tokens = inner.tokens;
      mayOpenObject = false;
      continue;
    }

    tokens += 1;

    if (tokens > maxTokens) return reasons.depth;

    // A brace anywhere else starts a function, class or statement.
    if (mayOpenObject && scan.eat("{")) {
      open.push({ close: "}", tokens });
      continue;
    }

    if (
      scan.literal('"') ||
      scan.literal("'") ||
      scan.literal("`") ||
      scan.take(word) !== undefined
    ) {
      mayOpenObject = false;
      continue;
    }

    const mark = scan.take(punctuation);

    if (mark === undefined) return reasons.value;

    if (mark === "(" || mark === "[") open.push({ close: mark === "(" ? ")" : "]", tokens });
    mayOpenObject = mark === "(" || mark === "..." || mark === ":";
  }
}

type Tag = "open" | "closed" | "unfinished";

function readTag(scan: Scanner): Tag | { readonly problem: string } {
  for (;;) {
    scan.skipTrivia();

    if (scan.done()) return "unfinished";

    if (scan.eat(">")) return "open";

    if (scan.eat("/")) {
      scan.skipTrivia();

      return scan.eat(">") ? "closed" : { problem: reasons.tag };
    }

    if (scan.eat("{")) {
      const problem = valueProblem(scan);

      if (problem !== undefined) return { problem };
      continue;
    }

    const quote = scan.eat('"') ? '"' : scan.eat("'") ? "'" : undefined;

    // Quoted JSX attributes have no escapes.
    if (quote === undefined ? scan.take(attributeName) === undefined : !scan.skipPast(quote))
      return { problem: reasons.tag };
  }
}

/** Move past the text and values between two tags. Without a problem, the source just ends. */
function nextTag(scan: Scanner): "tag" | { readonly problem: string | undefined } {
  for (;;) {
    scan.skipText();

    if (scan.eat("<")) {
      scan.skipTrivia();

      return "tag";
    }

    if (!scan.eat("{")) return { problem: undefined };
    const problem = valueProblem(scan);

    if (problem !== undefined) return { problem };
  }
}

/** Step into the component that copied code wraps around its JSX. */
function enterComponent(scan: Scanner): "bare" | "wrapped" | "other" {
  let imports = 0;

  while (scan.take(importLine) !== undefined) {
    imports += 1;
    scan.skipTrivia();
    scan.eat(";");
    scan.skipTrivia();
  }

  if (scan.take(exportedFunction) === undefined) return imports === 0 ? "bare" : "other";
  scan.skipTrivia();
  scan.take(word);

  for (const part of ["(", ")", "{", "return"]) {
    scan.skipTrivia();

    if (!scan.eat(part)) return "other";
  }

  scan.skipTrivia();

  return "wrapped";
}

/**
 * Find nesting that the native JSX parser cannot survive. It recurses once per level, and running
 * out of stack ends the whole process, which no `catch` can prevent. This scan does not recurse.
 *
 * It only follows the syntax that `staticJsx` accepts: one JSX tree with plain values in braces,
 * alone or returned by the component that copied code exports.
 * Other code can nest in ways the scan would miss, so it is refused here and never parsed.
 *
 * @returns Why the source is refused, or undefined when it is safe to parse.
 */
export function jsxNestingProblem(source: string): string | undefined {
  const scan = scanner(source);
  let parentheses = 0;
  let elements = 0;

  scan.skipTrivia();
  const component = enterComponent(scan);

  if (component === "other") return reasons.root;

  while (scan.eat("(")) {
    parentheses += 1;

    if (parentheses > maxTokens) return reasons.depth;
    scan.skipTrivia();
  }

  if (!scan.eat("<")) return reasons.root;

  for (;;) {
    if (elements > 0 && scan.eat("/")) {
      scan.skipTrivia();
      scan.take(attributeName);
      scan.skipTrivia();

      if (!scan.eat(">")) return reasons.tag;
      elements -= 1;
    } else {
      if (elements >= maxElements) return reasons.depth;
      const tag = readTag(scan);

      if (tag === "unfinished") return undefined;

      if (tag === "open") elements += 1;
      else if (tag !== "closed") return tag.problem;
    }

    if (elements === 0) break;
    const next = nextTag(scan);

    if (next !== "tag") return next.problem;
  }

  let mayClose = component === "wrapped";

  for (;;) {
    scan.skipTrivia();

    if (scan.done()) return undefined;

    if (mayClose && scan.eat("}")) mayClose = false;
    else if (!scan.eat(")") && !scan.eat(";")) return reasons.root;
  }
}
