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

const typeDeclStart = /(?:export\s+)?(?:type|interface)(?=\s)/y;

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

export type JsxNestingOptions = {
  readonly allowComponents?: boolean | undefined;
  readonly allowComponentSlots?: boolean | undefined;
};

type BraceFrame = {
  readonly kind: "brace";
  readonly open: { readonly close: string; readonly tokens: number }[];
  tokens: number;
  mayOpenObject: boolean;
  mayOpenJsx: boolean;
};

type JsxFrame = {
  readonly kind: "jsx";
  elements: number;
  state: "open-or-close" | "tag" | "text";
};

/**
 * Scan one JSX element or fragment starting right after `<` has been consumed.
 * Iterative (zero recursion) so deeply nested JSX inside slot props is caught safely.
 */
function scanJsxTree(scan: Scanner, options: JsxNestingOptions): string | undefined {
  const allowJsxInBraces = options.allowComponents === true || options.allowComponentSlots === true;
  const allowSlotOps = options.allowComponentSlots === true;
  const stack: (JsxFrame | BraceFrame)[] = [{ kind: "jsx", elements: 0, state: "open-or-close" }];
  let totalElements = 0;

  while (stack.length > 0) {
    const top = stack.at(-1);

    if (top === undefined) break;

    if (top.kind === "jsx") {
      if (top.state === "open-or-close") {
        if (top.elements > 0 && scan.eat("/")) {
          scan.skipTrivia();
          scan.take(attributeName);
          scan.skipTrivia();

          if (!scan.eat(">")) return reasons.tag;
          top.elements -= 1;
          totalElements -= 1;

          if (top.elements === 0) stack.pop();
          else top.state = "text";
          continue;
        }

        if (totalElements >= maxElements) return reasons.depth;
        top.state = "tag";
        continue;
      }

      if (top.state === "tag") {
        for (;;) {
          scan.skipTrivia();

          if (scan.done()) return undefined;

          if (scan.eat(">")) {
            top.elements += 1;
            totalElements += 1;
            top.state = "text";
            break;
          }

          if (scan.eat("/")) {
            scan.skipTrivia();

            if (!scan.eat(">")) return reasons.tag;

            if (top.elements === 0) stack.pop();
            else top.state = "text";
            break;
          }

          if (scan.eat("{")) {
            if (stack.length >= maxTokens) return reasons.depth;

            stack.push({
              kind: "brace",
              open: [{ close: "}", tokens: 0 }],
              tokens: 0,
              mayOpenObject: true,
              mayOpenJsx: allowJsxInBraces,
            });

            break;
          }

          const quote = scan.eat('"') ? '"' : scan.eat("'") ? "'" : undefined;

          // Quoted JSX attributes have no escapes.
          if (quote === undefined ? scan.take(attributeName) === undefined : !scan.skipPast(quote))
            return reasons.tag;
        }

        continue;
      }

      // top.state === "text"
      for (;;) {
        scan.skipText();

        if (scan.eat("<")) {
          scan.skipTrivia();
          top.state = "open-or-close";
          break;
        }

        if (!scan.eat("{")) return undefined;

        if (stack.length >= maxTokens) return reasons.depth;

        stack.push({
          kind: "brace",
          open: [{ close: "}", tokens: 0 }],
          tokens: 0,
          mayOpenObject: true,
          mayOpenJsx: allowJsxInBraces,
        });

        break;
      }

      continue;
    }

    // top.kind === "brace"
    for (;;) {
      scan.skipTrivia();
      const inner = top.open.at(-1);

      if (inner === undefined || scan.done()) return undefined;

      if (scan.eat(inner.close)) {
        top.open.pop();

        if (top.open.length === 0) {
          stack.pop();
          break;
        }

        top.tokens = inner.tokens;
        top.mayOpenObject = false;
        top.mayOpenJsx = false;
        continue;
      }

      if (scan.eat(",")) {
        top.tokens = inner.tokens;
        top.mayOpenObject = false;
        top.mayOpenJsx = false;
        continue;
      }

      top.tokens += 1;

      if (top.tokens > maxTokens) return reasons.depth;

      if (top.mayOpenJsx && scan.eat("<")) {
        scan.skipTrivia();
        top.mayOpenObject = false;
        top.mayOpenJsx = false;

        if (stack.length >= maxTokens) return reasons.depth;
        stack.push({ kind: "jsx", elements: 0, state: "open-or-close" });
        break;
      }

      // A brace anywhere else starts a function, class or statement.
      if (top.mayOpenObject && scan.eat("{")) {
        top.open.push({ close: "}", tokens: top.tokens });
        top.mayOpenJsx = false;
        continue;
      }

      if (
        scan.literal('"') ||
        scan.literal("'") ||
        scan.literal("`") ||
        scan.take(word) !== undefined
      ) {
        top.mayOpenObject = false;
        top.mayOpenJsx = false;
        continue;
      }

      if (allowSlotOps && (scan.eat("??") || scan.eat("&&") || scan.eat("===") || scan.eat("?"))) {
        top.mayOpenObject = true;
        top.mayOpenJsx = true;
        continue;
      }

      const mark = scan.take(punctuation);

      if (mark === undefined) return reasons.value;

      if (mark === "(" || mark === "[")
        top.open.push({ close: mark === "(" ? ")" : "]", tokens: top.tokens });
      top.mayOpenObject = mark === "(" || mark === "..." || mark === ":";
      top.mayOpenJsx = allowJsxInBraces && (mark === "(" || mark === ":");
    }
  }

  return undefined;
}

/** Skip a bounded balanced pair like `(...)` or `{...}` in TypeScript headers/guards. */
function skipBalanced(scan: Scanner, openChar: string, closeChar: string): boolean {
  if (!scan.eat(openChar)) return false;
  const open: string[] = [closeChar];
  let steps = 0;

  while (open.length > 0) {
    scan.skipTrivia();

    if (scan.done()) return false;
    steps += 1;

    if (steps > maxTokens * 8) return false;
    const expected = open.at(-1);

    if (expected !== undefined && scan.eat(expected)) {
      open.pop();
      continue;
    }

    if (scan.literal('"') || scan.literal("'") || scan.literal("`")) continue;

    if (scan.eat("(")) {
      if (open.length >= maxTokens) return false;
      open.push(")");
      continue;
    }

    if (scan.eat("{")) {
      if (open.length >= maxTokens) return false;
      open.push("}");
      continue;
    }

    if (scan.eat("[")) {
      if (open.length >= maxTokens) return false;
      open.push("]");
      continue;
    }

    if (scan.take(word) !== undefined) continue;

    if (scan.take(/===|!==|\?\?|&&|\|\||[?:=,;|.<>+-]/y) !== undefined) continue;

    return false;
  }

  return true;
}

/** Skip a top-level `export type Name = { ... };` or `interface Name { ... }` declaration. */
function skipTypeDeclaration(scan: Scanner): boolean {
  scan.skipTrivia();

  if (scan.take(word) === undefined) return false;
  scan.skipTrivia();
  scan.eat("=");
  scan.skipTrivia();

  if (!skipBalanced(scan, "{", "}")) return false;
  scan.skipTrivia();
  scan.eat(";");

  return true;
}

/** Scan one `return (<JSX>);` statement's returned JSX expression. */
function scanReturnedJsx(scan: Scanner, options: JsxNestingOptions): string | undefined {
  let parentheses = 0;

  scan.skipTrivia();

  while (scan.eat("(")) {
    parentheses += 1;

    if (parentheses > maxTokens) return reasons.depth;
    scan.skipTrivia();
  }

  if (!scan.eat("<")) return reasons.root;
  scan.skipTrivia();

  const problem = scanJsxTree(scan, options);

  if (problem !== undefined) return problem;

  while (parentheses > 0) {
    scan.skipTrivia();

    if (!scan.eat(")")) return reasons.root;
    parentheses -= 1;
  }

  scan.skipTrivia();
  scan.eat(";");

  return undefined;
}

/** Step into the component that copied code or a component TSX module wraps around its JSX. */
function enterComponent(
  scan: Scanner,
  allowComponentSlots: boolean,
): "bare" | "wrapped" | "module" | "other" {
  let prologue = 0;

  for (;;) {
    scan.skipTrivia();

    if (scan.take(importLine) !== undefined) {
      prologue += 1;
      scan.skipTrivia();
      scan.eat(";");
      continue;
    }

    if (allowComponentSlots && scan.take(typeDeclStart) !== undefined) {
      prologue += 1;

      if (!skipTypeDeclaration(scan)) return "other";
      continue;
    }

    break;
  }

  if (scan.take(exportedFunction) === undefined) return prologue === 0 ? "bare" : "other";
  scan.skipTrivia();
  scan.take(word);
  scan.skipTrivia();

  if (!allowComponentSlots) {
    for (const part of ["(", ")", "{", "return"]) {
      scan.skipTrivia();

      if (!scan.eat(part)) return "other";
    }

    scan.skipTrivia();

    return "wrapped";
  }

  if (!skipBalanced(scan, "(", ")")) return "other";
  scan.skipTrivia();

  if (!scan.eat("{")) return "other";
  scan.skipTrivia();

  return "module";
}

/**
 * Find nesting that the native JSX parser cannot survive. It recurses once per level, and running
 * out of stack ends the whole process, which no `catch` can prevent. This scan does not recurse.
 *
 * It only follows the syntax that `staticJsx` accepts: one JSX tree with plain values in braces
 * (plus JSX slot values when components are enabled), alone or returned by a Draftroom component.
 * Other code can nest in ways the scan would miss, so it is refused here and never parsed.
 *
 * @returns Why the source is refused, or undefined when it is safe to parse.
 */
export function jsxNestingProblem(
  source: string,
  options: JsxNestingOptions = {},
): string | undefined {
  const scan = scanner(source);
  const allowComponentSlots = options.allowComponentSlots === true;

  scan.skipTrivia();
  const component = enterComponent(scan, allowComponentSlots);

  if (component === "other") return reasons.root;

  if (component === "module") {
    for (;;) {
      scan.skipTrivia();

      if (scan.eat("if")) {
        scan.skipTrivia();

        if (!skipBalanced(scan, "(", ")")) return reasons.root;
        scan.skipTrivia();

        if (!scan.eat("return")) return reasons.root;
        const problem = scanReturnedJsx(scan, options);

        if (problem !== undefined) return problem;
        continue;
      }

      if (scan.eat("return")) {
        const problem = scanReturnedJsx(scan, options);

        if (problem !== undefined) return problem;
        break;
      }

      return reasons.root;
    }

    scan.skipTrivia();

    if (!scan.eat("}")) return reasons.root;

    for (;;) {
      scan.skipTrivia();

      if (scan.done()) return undefined;

      if (scan.eat("const")) {
        scan.skipTrivia();

        if (scan.take(word) === undefined) return reasons.root;
        scan.skipTrivia();

        if (!scan.eat("=")) return reasons.root;
        scan.skipTrivia();

        if (!scan.literal('"') && !scan.literal("'") && !scan.literal("`")) return reasons.root;
        scan.skipTrivia();
        scan.eat(";");
        continue;
      }

      return reasons.root;
    }
  }

  let parentheses = 0;

  while (scan.eat("(")) {
    parentheses += 1;

    if (parentheses > maxTokens) return reasons.depth;
    scan.skipTrivia();
  }

  if (!scan.eat("<")) return reasons.root;
  scan.skipTrivia();

  const problem = scanJsxTree(scan, options);

  if (problem !== undefined) return problem;

  let mayClose = component === "wrapped";

  for (;;) {
    scan.skipTrivia();

    if (scan.done()) return undefined;

    if (mayClose && scan.eat("}")) mayClose = false;
    else if (!scan.eat(")") && !scan.eat(";")) return reasons.root;
  }
}
