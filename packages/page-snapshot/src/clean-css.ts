import { isRasterDataUrl, type WebSnapshotOmission } from "@draftroom/core";

/** How deep the color mixes of a variable go, and the variables that it reads. */
type Variable = { mixes: number; readonly reads: Set<string> };

/** CSS that loads nothing, and the kinds of content that were taken out. */
export type CleanCss = {
  readonly css: string;
  readonly omissions: readonly WebSnapshotOmission[];
  readonly variables: ReadonlyMap<string, Readonly<Variable>>;
};

/** Functions whose plain strings are addresses. */
const imageFunctions = new Set(["image-set", "-webkit-image-set", "image", "src"]);

const identifierStart = /[a-z_\\-]/i;

const identifierPart = /[\w\\-]/;

const isSpace = (character: string | undefined) =>
  character === " " || character === "\n" || character === "\t" || character === "\r";

/** Whether an address runs code, however it is spaced or capitalized. */
export function isScriptUrl(raw: string): boolean {
  let scheme = "";

  for (const character of raw) {
    if (character <= " ") continue;
    scheme += character.toLowerCase();

    if (scheme.length > 14) break;
  }

  return (
    scheme.startsWith("javascript:") ||
    scheme.startsWith("vbscript:") ||
    scheme.startsWith("data:text/html")
  );
}

/** Whether an address stays inside the document. */
export function isInlineUrl(raw: string): boolean {
  const value = raw.trim();

  return (
    value.startsWith("#") ||
    isRasterDataUrl(value) ||
    /^data:image\/svg\+xml\s{0,8}[;,]/i.test(value) ||
    /^data:(?:font\/|application\/(?:font-|x-font-|vnd\.ms-fontobject))/i.test(value)
  );
}

/**
 * A browser reads a broken `color-mix()` again for every level around it, so thirty of them take
 * minutes. Every other function takes time in proportion to its length.
 */
const deepestMix = 4;

/**
 * `&` stands for all selectors of the rule around it. A browser writes them out, which multiplies
 * them on every level.
 */
const mostNestedSelectors = 20_000;

/** The same for all nested rules of a sheet together. */
const mostSelectors = 400_000;

const closings: ReadonlyMap<string, string> = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]);

/** Position after a quoted string that starts at `from`. A line end closes it as well. */
function stringEnd(css: string, from: number): number {
  const quote = css[from];
  let at = from + 1;

  while (at < css.length && css[at] !== quote) {
    if (css[at] === "\n" || css[at] === "\r" || css[at] === "\f") return at;
    at += css[at] === "\\" ? 2 : 1;
  }

  return Math.min(css.length, at + 1);
}

function skipSpace(css: string, from: number): number {
  let at = from;

  while (isSpace(css[at])) at += 1;

  return at;
}

/** Undo the escapes that would hide a name such as `u\72l`. */
function unescapeCss(raw: string): string {
  if (!raw.includes("\\")) return raw;

  return raw.replace(/\\(?:([0-9a-f]{1,6})[ \t\n\r]?|([^\n]))/gi, (_full, hex, literal: string) => {
    if (hex === undefined) return literal;
    const code = Number.parseInt(String(hex), 16);

    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Read a name with its escapes. An escape may end with one space. */
function nameEnd(css: string, from: number): number {
  let at = from;

  while (at < css.length && identifierPart.test(css[at] ?? "")) {
    if (css[at] !== "\\") {
      at += 1;
      continue;
    }

    const escape = /^\\[0-9a-f]{1,6}[ \t\n\r]?/i.exec(css.slice(at, at + 8));
    at += escape === null ? 2 : escape[0].length;
  }

  return Math.min(css.length, at);
}

/** How often a selector repeats the selectors around it. Rules such as `@media` do not. */
function countSelectors(selector: string): number {
  if (selector.trim().startsWith("@")) return 1;

  return selector
    .split(",")
    .reduce((count, part) => count + Math.max(1, part.split("&").length - 1), 0);
}

/**
 * Remove `@import`, comments and every address that would load something. Reads the text once from
 * start to end, so long or hostile input takes time in proportion to its length.
 *
 * @param cleanDrawing - Gives the address of an embedded drawing without anything harmful, or
 *   nothing to leave it out. Without this function the address stays as it is.
 */
export function cleanCss(
  css: string,
  cleanDrawing?: (address: string) => string | undefined,
): CleanCss {
  const omissions = new Set<WebSnapshotOmission>();
  const parts: string[] = [];
  let kept = 0;
  let at = 0;
  let depth = 0;
  let imageDepth: number | undefined;
  /** The bracket that closes every open one. A browser ignores any other. */
  const open: string[] = [];
  /** How many of the open brackets are not blocks of rules or declarations. */
  let inside = 0;
  /** Number of open brackets around every open `color-mix()`. */
  const mixes: number[] = [];
  /** How many selectors every open block stands for. */
  const blocks: number[] = [];
  let selectors = 0;
  /** Start of the current rule or declaration. */
  let start = 0;
  let fresh = true;
  const variables = new Map<string, Variable>();
  let variable: Variable | undefined;

  const replace = (from: number, to: number, value: string) => {
    parts.push(css.slice(kept, from), value);
    kept = to;
    at = to;
  };

  /** The address that may stay, or nothing. */
  const allowed = (address: string): string | undefined => {
    if (address.trim() !== "" && !isInlineUrl(address)) {
      omissions.add(isScriptUrl(address) ? "scripts" : "external assets");

      return undefined;
    }

    return cleanDrawing !== undefined && /^\s*data:image\/svg/i.test(address)
      ? cleanDrawing(address)
      : address;
  };

  const readBracket = (character: string) => {
    if (character === "{" && inside === 0) {
      const written = css.slice(start, at);
      const count = countSelectors(written) * (blocks.at(-1) ?? 1);

      if (blocks.length > 0) {
        selectors += count;

        // A browser skips a block that it does not know.
        if (count > mostNestedSelectors || selectors > mostSelectors) {
          parts.push(css.slice(kept, start), "@none ");
          kept = at;
        }
      }

      blocks.push(Math.min(count, mostNestedSelectors + 1));
    }

    const closing = closings.get(character);

    if (closing !== undefined) {
      if (closing !== "}" || inside > 0) inside += 1;
      open.push(closing);
    } else if (character === open.at(-1)) {
      open.pop();

      if (inside > 0) inside -= 1;
      else blocks.pop();

      if (open.length <= (mixes.at(-1) ?? -1)) mixes.pop();
    }

    if (inside === 0 && "{};".includes(character)) {
      start = at + 1;
      fresh = true;
      variable = undefined;
    }
  };

  /** Limit the color mixes in one value and count those that variables add. */
  const readFunction = (name: string, from: number, end: number) => {
    if (name === "var" && variable !== undefined) {
      const first = skipSpace(css, end + 1);
      variable.reads.add(unescapeCss(css.slice(first, nameEnd(css, first))));
    }

    if (name !== "color-mix") return;

    // An unknown function ends the reading at once.
    if (mixes.length >= deepestMix) replace(from, end, "none");
    else {
      mixes.push(open.length);
      replace(from, end, name);

      if (variable !== undefined) variable.mixes = Math.max(variable.mixes, mixes.length);
    }
  };

  while (at < css.length) {
    const character = css[at] ?? "";

    if (isSpace(character)) {
      at += 1;
      continue;
    }

    if (character === "/" && css[at + 1] === "*") {
      const end = css.indexOf("*/", at + 2);
      replace(at, end === -1 ? css.length : end + 2, " ");
      continue;
    }

    const leads = fresh;
    fresh = false;

    if (character === '"' || character === "'") {
      const end = stringEnd(css, at);

      const written = unescapeCss(css.slice(at + 1, end - 1));
      const address = imageDepth === undefined ? written : allowed(written);

      if (address === written) at = end;
      else replace(at, end, '"' + (address ?? "") + '"');
    } else if (character === "@" && identifierStart.test(css[at + 1] ?? "")) {
      const end = nameEnd(css, at + 1);

      if (unescapeCss(css.slice(at + 1, end)).toLowerCase() !== "import") {
        at = end;
        continue;
      }

      omissions.add("external stylesheets");
      let close = end;

      while (close < css.length && css[close] !== ";" && css[close] !== "}")
        close = css[close] === '"' || css[close] === "'" ? stringEnd(css, close) : close + 1;
      replace(at, css[close] === ";" ? close + 1 : close, "");
      start = at;
      fresh = true;
    } else if (identifierStart.test(character)) {
      const end = nameEnd(css, at);

      if (css[end] !== "(") {
        const name = css.slice(at, end);

        if (leads && inside === 0 && /^(?:-|\\)/.test(name)) {
          const written = unescapeCss(name);
          variable = variables.get(written) ?? { mixes: 0, reads: new Set() };
          variables.set(written, variable);
        }

        at = end;
        continue;
      }

      const name = unescapeCss(css.slice(at, end)).toLowerCase();

      if (name !== "url") {
        if (imageFunctions.has(name)) imageDepth ??= depth;
        const from = at;
        at = end;
        readFunction(name, from, end);
        continue;
      }

      const first = skipSpace(css, end + 1);
      const quoted = css[first] === '"' || css[first] === "'";
      const close = css.indexOf(")", quoted ? stringEnd(css, first) : first);
      const stop = close === -1 ? css.length : close;
      const raw = css.slice(first, stop).trim();
      const written = unescapeCss(quoted ? raw.slice(1, -1) : raw);
      const address = close === -1 ? undefined : allowed(written);

      if (close === -1) omissions.add("external assets");

      if (address === undefined) replace(at, Math.min(css.length, stop + 1), "none");
      else if (address === written) at = stop + 1;
      else replace(at, stop + 1, 'url("' + address + '")');
    } else {
      if (character === "(") depth += 1;
      else if (character === ")") {
        depth = Math.max(0, depth - 1);

        if (imageDepth !== undefined && depth <= imageDepth) imageDepth = undefined;
      }

      readBracket(character);
      at += character === "\\" ? 2 : 1;
    }
  }

  parts.push(css.slice(kept));

  return { css: parts.join(""), omissions: Array.from(omissions), variables };
}

/** Color mixes that a browser would read inside each other once it has put in every variable. */
const deepestVariableMix = 6;

/**
 * Whether variables build nested color mixes that no single value shows. Two variables that read
 * each other can do that without an end, because every element inside another one adds a level.
 */
export function mixesTooDeep(sheets: readonly CleanCss[]): boolean {
  const all = new Map<string, Variable>();

  for (const { variables } of sheets)
    for (const [name, { mixes, reads }] of variables) {
      const known = all.get(name) ?? { mixes: 0, reads: new Set<string>() };
      known.mixes = Math.max(known.mixes, mixes);

      for (const read of reads) known.reads.add(read);
      all.set(name, known);
    }

  const readers = new Map<string, string[]>();

  for (const [name, { reads }] of all)
    for (const read of reads) {
      const known = readers.get(read);

      if (known === undefined) readers.set(read, [name]);
      else known.push(name);
    }

  const depths = new Map(Array.from(all, ([name, { mixes }]) => [name, mixes]));
  const waiting = Array.from(depths.keys()).filter((name) => (depths.get(name) ?? 0) > 0);

  // A circle of variables makes the depth grow until it is too large.
  for (let name = waiting.pop(); name !== undefined; name = waiting.pop())
    for (const reader of readers.get(name) ?? []) {
      const depth = (all.get(reader)?.mixes ?? 0) + (depths.get(name) ?? 0);

      if (depth > deepestVariableMix) return true;

      if (depth <= (depths.get(reader) ?? 0)) continue;
      depths.set(reader, depth);
      waiting.push(reader);
    }

  return false;
}

/** Deepest color mixes that markup from anywhere may hold before a browser reads it. */
const deepestWrittenMix = 6;

/** Characters that HTML or XML may write by number, and the brackets that HTML also names. */
const entity = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(lpar|rpar|sol|ast|bsol));?/gi;

const namedCharacters: ReadonlyMap<string, string> = new Map([
  ["lpar", "("],
  ["rpar", ")"],
  ["sol", "/"],
  ["ast", "*"],
  ["bsol", "\\"],
]);

/** An escaped bracket is a letter of a name for CSS, so it must not count as a bracket. */
const escapedLetter = (_full: string, hex: string | undefined) => {
  const letter = hex === undefined ? "_" : String.fromCharCode(Number.parseInt(hex, 16));

  return /[a-z-]/i.test(letter) ? letter : "_";
};

function decodeEntity(full: string, decimal?: string, hex?: string, name?: string): string {
  if (name !== undefined) return namedCharacters.get(name.toLowerCase()) ?? full;
  const code = decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number(decimal);

  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
}

/**
 * Whether markup nests `color-mix()` so deep that reading it would take minutes. A browser computes
 * styles while it reads, even in a document that is never shown, so this looks at the text alone. It
 * counts too much rather than too little when the brackets do not match.
 */
export function nestsColorMixes(source: string): boolean {
  const plain = source.includes("&") ? source.replace(entity, decodeEntity) : source;

  const css = plain.includes("\\")
    ? plain.replace(/\\(?:([\da-f]{1,6})[ \t\r\n\f]?|[^\r\n\f])/gi, escapedLetter)
    : plain;

  /** Whether each open bracket belongs to a mix. */
  const open: boolean[] = [];
  let mixes = 0;
  let comment = false;

  for (const [token] of css.matchAll(/\/\*|\*\/|color-mix\(|[()]/gi)) {
    if (token === "/*") comment = mixes > 0;
    else if (token === "*/") comment = false;
    else if (token === ")") {
      if (!comment && open.pop() === true) mixes -= 1;
    } else {
      open.push(token !== "(");

      if (token !== "(") mixes += 1;

      if (mixes > deepestWrittenMix) return true;
    }
  }

  return false;
}

/** Take the color mixes out of cleaned CSS. A browser ignores the declarations that need them. */
export const withoutMixes = (css: string) => css.replaceAll("color-mix(", "none(");

/** Split a list at its commas, but not inside brackets or strings. */
export function splitCssLayers(css: string): readonly string[] {
  const layers: string[] = [];
  let depth = 0;
  let from = 0;
  let at = 0;

  while (at < css.length) {
    const character = css[at];

    if (character === '"' || character === "'") {
      at = stringEnd(css, at);
      continue;
    }

    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
    else if (character === "," && depth === 0) {
      layers.push(css.slice(from, at).trim());
      from = at + 1;
    }

    at += 1;
  }

  layers.push(css.slice(from).trim());

  return layers;
}

/** Whether a style sheet holds a rule besides fonts. */
export function hasStyleRules(css: string): boolean {
  const source = cleanCss(css).css;
  let at = 0;

  while (at < source.length) {
    const open = source.indexOf("{", at);
    const close = open === -1 ? -1 : source.indexOf("}", open);

    if (close === -1) return false;
    const selector = source.slice(at, open).trim();

    if (
      selector !== "" &&
      !selector.toLowerCase().startsWith("@font-face") &&
      source.slice(open + 1, close).trim() !== ""
    )
      return true;
    at = close + 1;
  }

  return false;
}
