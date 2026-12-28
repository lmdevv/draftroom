import { isRasterDataUrl } from "@draftroom/core";

/** CSS that loads nothing, and the kinds of content that were taken out. */
export type CleanCss = { readonly css: string; readonly omissions: readonly string[] };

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

/** Position after a quoted string that starts at `from`. */
function stringEnd(css: string, from: number): number {
  const quote = css[from];
  let at = from + 1;

  while (at < css.length && css[at] !== quote) at += css[at] === "\\" ? 2 : 1;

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

/**
 * Remove `@import`, comments and every address that would load something. Reads the text once from
 * start to end, so long or hostile input takes time in proportion to its length.
 */
export function cleanCss(css: string): CleanCss {
  const omissions = new Set<string>();
  const parts: string[] = [];
  let kept = 0;
  let at = 0;
  let depth = 0;
  let imageDepth: number | undefined;

  const replace = (from: number, to: number, value: string) => {
    parts.push(css.slice(kept, from), value);
    kept = to;
    at = to;
  };

  const allowed = (address: string) => {
    if (address.trim() === "" || isInlineUrl(address)) return true;
    omissions.add(isScriptUrl(address) ? "scripts" : "external assets");

    return false;
  };

  while (at < css.length) {
    const character = css[at] ?? "";

    if (character === "/" && css[at + 1] === "*") {
      const end = css.indexOf("*/", at + 2);
      replace(at, end === -1 ? css.length : end + 2, " ");
    } else if (character === '"' || character === "'") {
      const end = stringEnd(css, at);

      if (imageDepth !== undefined && !allowed(unescapeCss(css.slice(at + 1, end - 1))))
        replace(at, end, '""');
      else at = end;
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
    } else if (identifierStart.test(character)) {
      const end = nameEnd(css, at);

      if (css[end] !== "(") {
        at = end;
        continue;
      }

      const name = unescapeCss(css.slice(at, end)).toLowerCase();

      if (name !== "url") {
        if (imageFunctions.has(name)) imageDepth ??= depth;
        at = end;
        continue;
      }

      const start = skipSpace(css, end + 1);
      const quoted = css[start] === '"' || css[start] === "'";
      const close = css.indexOf(")", quoted ? stringEnd(css, start) : start);
      const stop = close === -1 ? css.length : close;
      const raw = css.slice(start, stop).trim();
      const address = quoted ? raw.slice(1, -1) : raw;

      if (close !== -1 && allowed(unescapeCss(address))) at = stop + 1;
      else {
        if (close === -1) omissions.add("external assets");
        replace(at, Math.min(css.length, stop + 1), "none");
      }
    } else {
      if (character === "(") depth += 1;
      else if (character === ")") {
        depth = Math.max(0, depth - 1);

        if (imageDepth !== undefined && depth <= imageDepth) imageDepth = undefined;
      }

      at += character === "\\" ? 2 : 1;
    }
  }

  parts.push(css.slice(kept));

  return { css: parts.join(""), omissions: Array.from(omissions) };
}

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
