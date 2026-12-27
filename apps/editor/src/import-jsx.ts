import { cssDeclaration } from "@draftroom/core";
import { tailwindClassesToCss } from "./code-tailwind.ts";

const voidHtmlTags = new Set(["br", "hr", "img", "input"]);

const svgAttrToKebab: ReadonlyMap<string, string> = new Map([
  ["fillRule", "fill-rule"],
  ["fillOpacity", "fill-opacity"],
  ["strokeWidth", "stroke-width"],
  ["strokeOpacity", "stroke-opacity"],
  ["strokeLinecap", "stroke-linecap"],
  ["strokeLinejoin", "stroke-linejoin"],
  ["vectorEffect", "vector-effect"],
  ["preserveAspectRatio", "preserveAspectRatio"],
  ["viewBox", "viewBox"],
]);

const passthroughAttrs = new Set([
  "id",
  "aria-label",
  "aria-hidden",
  "layer-name",
  "node-id",
  "component-id",
  "component-name",
  "data-props",
  "data-paper-locked",
  "data-draftroom-locked",
  "data-draftroom-kind",
  "data-draftroom-border",
  "data-draftroom-contents",
  "data-final-line",
  "href",
  "rel",
  "type",
  "value",
  "placeholder",
  "hidden",
  "xmlns",
  "viewBox",
  "d",
  "fill",
  "fill-rule",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "vector-effect",
  "width",
  "height",
  "overflow",
  "preserveAspectRatio",
]);

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
}

function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function normalizeJsxText(value: string): string {
  const lines = value.replaceAll("\t", " ").split(/\r\n?|\n/);

  return lines
    .map((line, index) => {
      const start = index === 0 ? line : line.trimStart();

      return index === lines.length - 1 ? start : start.trimEnd();
    })
    .filter(Boolean)
    .join(" ");
}

/** True when clipboard text looks like copied Draftroom React/Tailwind JSX rather than raw HTML. */
export function isJsxComponentSource(source: string): boolean {
  const trimmed = source.trim();

  if (trimmed === "") return false;

  if (
    /^(?:\/\*[\s\S]*?\*\/\s*)*(?:import\s|export\s+type\s|export\s+default\s+function\b)/.test(
      trimmed,
    )
  )
    return true;

  if (/^<[a-z][\w-]*(?:\s[^>]*)?(?:\bstyle\s*=\s*\{\{|\bclassName\s*=)/i.test(trimmed)) return true;

  return false;
}

class JsxReader {
  pos = 0;
  private readonly input: string;

  constructor(input: string) {
    this.input = input;
  }

  eof(): boolean {
    return this.pos >= this.input.length;
  }

  peek(offset = 0): string {
    return this.input[this.pos + offset] ?? "";
  }

  startsWith(prefix: string): boolean {
    return this.input.startsWith(prefix, this.pos);
  }

  skipWsAndComments(): void {
    while (!this.eof()) {
      const ch = this.peek();

      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        this.pos += 1;
      } else if (this.startsWith("/*")) {
        const end = this.input.indexOf("*/", this.pos + 2);

        if (end < 0) {
          this.pos = this.input.length;

          return;
        }

        this.pos = end + 2;
      } else if (this.startsWith("//")) {
        const end = this.input.indexOf("\n", this.pos + 2);
        this.pos = end < 0 ? this.input.length : end + 1;
      } else {
        break;
      }
    }
  }

  readIdentifier(): string | undefined {
    const start = this.pos;

    while (!this.eof() && /[A-Za-z0-9_$-]/.test(this.peek())) this.pos += 1;

    return this.pos > start ? this.input.slice(start, this.pos) : undefined;
  }

  readString(): string | undefined {
    const quote = this.peek();

    if (quote !== "'" && quote !== '"' && quote !== "`") return undefined;
    this.pos += 1;
    let out = "";

    while (!this.eof()) {
      const ch = this.peek();
      this.pos += 1;

      if (ch === quote) return out;

      if (ch === "\\") {
        if (this.eof()) return undefined;
        const esc = this.peek();
        this.pos += 1;

        if (esc === "n") out += "\n";
        else if (esc === "r") out += "\r";
        else if (esc === "t") out += "\t";
        else if (esc === "u") {
          const hex = this.input.slice(this.pos, this.pos + 4);

          if (!/^[0-9a-fA-F]{4}$/.test(hex)) return undefined;
          this.pos += 4;
          out += String.fromCharCode(Number.parseInt(hex, 16));
        } else {
          out += esc;
        }
      } else {
        out += ch;
      }
    }

    return undefined;
  }

  readNumber(): number | undefined {
    const match = /^-?(?:\d+\.?\d*|\.\d+)/.exec(this.input.slice(this.pos));

    if (match?.[0] === undefined) return undefined;
    const value = Number(match[0]);

    if (!Number.isFinite(value)) return undefined;
    this.pos += match[0].length;

    return value;
  }

  readStyleObject(): Map<string, string> | undefined {
    this.skipWsAndComments();

    if (this.peek() !== "{") return undefined;
    this.pos += 1;
    const declarations = new Map<string, string>();

    while (!this.eof()) {
      this.skipWsAndComments();

      if (this.peek() === "}") {
        this.pos += 1;

        return declarations;
      }

      const key =
        this.peek() === "'" || this.peek() === '"' ? this.readString() : this.readIdentifier();

      if (key === undefined) return undefined;
      this.skipWsAndComments();

      if (this.peek() !== ":") return undefined;
      this.pos += 1;
      this.skipWsAndComments();

      let raw: string | number | undefined;

      if (this.peek() === "'" || this.peek() === '"' || this.peek() === "`") {
        raw = this.readString();
      } else {
        raw = this.readNumber();
      }

      if (raw === undefined) return undefined;
      const [prop, val] = cssDeclaration(key, raw);
      declarations.set(prop, val);
      this.skipWsAndComments();

      if (this.peek() === ",") this.pos += 1;
      else if (this.peek() !== "}") return undefined;
    }

    return undefined;
  }

  readBalancedBraces(): string | undefined {
    if (this.peek() !== "{") return undefined;
    const start = this.pos;
    let depth = 0;

    while (!this.eof()) {
      const ch = this.peek();

      if (ch === "'" || ch === '"' || ch === "`") {
        if (this.readString() === undefined) return undefined;
        continue;
      }

      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        this.pos += 1;

        if (depth === 0) return this.input.slice(start + 1, this.pos - 1);
        continue;
      }

      this.pos += 1;
    }

    return undefined;
  }

  readJsxNode(depth: number): string | undefined {
    if (depth > 128) return undefined;
    this.skipWsAndComments();

    if (!this.startsWith("<")) return undefined;

    // Fragment <>...</>
    if (this.startsWith("<>")) {
      this.pos += 2;

      return this.readChildren("", depth + 1);
    }

    this.pos += 1;
    const tag = this.readIdentifier();

    if (tag === undefined) return undefined;

    const styles = new Map<string, string>();
    let inlineStyleMap: Map<string, string> | undefined;
    const attrs: [string, string][] = [];

    while (!this.eof()) {
      this.skipWsAndComments();

      if (this.startsWith("/>") || this.peek() === ">") break;

      const rawName = this.readIdentifier();

      if (rawName === undefined) return undefined;
      this.skipWsAndComments();

      if (this.peek() !== "=") {
        if (passthroughAttrs.has(rawName)) attrs.push([rawName, ""]);
        continue;
      }

      this.pos += 1;
      this.skipWsAndComments();

      if (rawName === "style") {
        if (!this.startsWith("{")) return undefined;
        this.pos += 1;
        inlineStyleMap = this.readStyleObject();

        if (inlineStyleMap === undefined) return undefined;
        this.skipWsAndComments();

        if (this.peek() !== "}") return undefined;
        this.pos += 1;
        continue;
      }

      let value: string | undefined;

      if (this.peek() === '"' || this.peek() === "'") {
        value = this.readString();
      } else if (this.peek() === "{") {
        this.pos += 1;
        this.skipWsAndComments();

        if (this.peek() === "'" || this.peek() === '"' || this.peek() === "`") {
          value = this.readString();
        } else {
          const num = this.readNumber();

          if (num !== undefined) value = String(num);
        }

        this.skipWsAndComments();

        if (this.peek() !== "}") return undefined;
        this.pos += 1;
      }

      if (value === undefined) return undefined;

      if (rawName === "className") {
        for (const [prop, val] of tailwindClassesToCss(value)) styles.set(prop, val);
        continue;
      }

      const mapped = svgAttrToKebab.get(rawName) ?? rawName;

      if (passthroughAttrs.has(mapped)) attrs.push([mapped, value]);
    }

    if (inlineStyleMap !== undefined) {
      for (const [prop, val] of inlineStyleMap) styles.set(prop, val);
    }

    const selfClosing = this.startsWith("/>");

    if (selfClosing) this.pos += 2;
    else if (this.peek() === ">") this.pos += 1;
    else return undefined;

    // Skip embedded `<style>{styles}</style>` blocks from downloaded TSX files
    if (tag === "style") {
      if (!selfClosing) {
        const close = this.input.indexOf("</style>", this.pos);

        if (close < 0) return undefined;
        this.pos = close + "</style>".length;
      }

      return "";
    }

    const parts = ["<", tag];

    for (const [k, v] of attrs) parts.push(" ", k, '="', escapeAttr(v), '"');

    if (styles.size > 0) {
      const css = Array.from(styles, ([p, v]) => p + ":" + v).join(";");
      parts.push(' style="', escapeAttr(css), '"');
    }

    if (voidHtmlTags.has(tag)) {
      parts.push(">");

      if (!selfClosing) {
        const children = this.readChildren(tag, depth + 1);

        if (children === undefined) return undefined;
      }

      return parts.join("");
    }

    if (selfClosing) {
      parts.push("></", tag, ">");

      return parts.join("");
    }

    parts.push(">");
    const body = this.readChildren(tag, depth + 1);

    if (body === undefined) return undefined;
    parts.push(body, "</", tag, ">");

    return parts.join("");
  }

  readChildren(closingTag: string, depth: number): string | undefined {
    const out: string[] = [];

    while (!this.eof()) {
      if (closingTag === "" && this.startsWith("</>")) {
        this.pos += 3;

        return out.join("");
      }

      if (closingTag !== "" && this.startsWith("</")) {
        this.pos += 2;
        const found = this.readIdentifier();
        this.skipWsAndComments();

        if (found !== closingTag || this.peek() !== ">") return undefined;
        this.pos += 1;

        return out.join("");
      }

      if (this.peek() === "<") {
        const child = this.readJsxNode(depth);

        if (child === undefined) return undefined;
        out.push(child);
        continue;
      }

      if (this.peek() === "{") {
        const expr = this.readBalancedBraces();

        if (expr === undefined) return undefined;
        const inner = new JsxReader(expr.trim());

        if (inner.peek() === "'" || inner.peek() === '"' || inner.peek() === "`") {
          const str = inner.readString();

          if (str !== undefined) out.push(escapeText(str));
        } else {
          const num = inner.readNumber();

          if (num !== undefined) out.push(String(num));
        }

        continue;
      }

      const start = this.pos;

      while (!this.eof() && this.peek() !== "<" && this.peek() !== "{") this.pos += 1;
      const chunk = normalizeJsxText(this.input.slice(start, this.pos));

      if (chunk !== "") out.push(chunk);
    }

    return undefined;
  }

  skipPreamble(): boolean {
    while (!this.eof()) {
      this.skipWsAndComments();

      if (this.startsWith("import ")) {
        const semi = this.input.indexOf(";", this.pos);

        if (semi < 0) return false;
        this.pos = semi + 1;
        continue;
      }

      if (this.startsWith("export type ")) {
        const brace = this.input.indexOf("{", this.pos);

        if (brace < 0) return false;
        this.pos = brace;

        if (this.readBalancedBraces() === undefined) return false;
        this.skipWsAndComments();

        if (this.peek() === ";") this.pos += 1;
        continue;
      }

      if (this.startsWith("export default function")) {
        this.pos += "export default function".length;
        const openBrace = this.input.indexOf("{", this.pos);

        if (openBrace < 0) return false;
        this.pos = openBrace + 1;
        this.skipWsAndComments();

        if (!this.startsWith("return")) return false;
        this.pos += "return".length;
        this.skipWsAndComments();

        if (this.peek() === "(") this.pos += 1;
        this.skipWsAndComments();

        return true;
      }

      return this.peek() === "<";
    }

    return false;
  }
}

/**
 * Convert a copied Draftroom React CSS or Tailwind component (or static JSX element) into
 * standard HTML/SVG markup for Draftroom's importer without executing any code.
 */
export function jsxToHtml(source: string): string | undefined {
  const reader = new JsxReader(source);

  if (!reader.skipPreamble()) return undefined;
  const html = reader.readJsxNode(0);

  if (html === undefined || html.trim() === "") return undefined;

  return html;
}
