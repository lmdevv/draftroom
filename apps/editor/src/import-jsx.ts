import { Predicate } from "effect";
import { cssDeclaration, gapAttribute } from "@draftroom/core";
import { readTailwindClasses } from "./code-tailwind.ts";
import {
  codeMarker,
  ignoredAttribute,
  markReset,
  omittedTag,
  reactAttributes,
  tableAttributes,
} from "./html-tags.ts";
import { decodeJsxEntities, jsxText } from "./jsx-text.ts";

const voidHtmlTags = new Set(["br", "col", "hr", "img", "input"]);

const attrAliases: ReadonlyMap<string, string> = new Map([
  ["fillRule", "fill-rule"],
  ["fillOpacity", "fill-opacity"],
  ["strokeWidth", "stroke-width"],
  ["strokeOpacity", "stroke-opacity"],
  ["strokeLinecap", "stroke-linecap"],
  ["strokeLinejoin", "stroke-linejoin"],
  ["vectorEffect", "vector-effect"],
  ...reactAttributes,
]);

/** The negative gap of `-space-x-2`, which CSS cannot hold: along a line, then between lines. */
function classGap(styles: ReadonlyMap<string, string>): string | undefined {
  const rows = styles.get("row-gap") ?? "";
  const columns = styles.get("column-gap") ?? "";

  if (!rows.startsWith("-") && !columns.startsWith("-")) return undefined;
  const row = styles.get("display") === "flex" && styles.get("flex-direction") !== "column";

  return row ? columns + ";" + rows : rows + ";" + columns;
}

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
  "data-draftroom-shader",
  "data-draftroom-gap",
  "data-final-line",
  "dir",
  "href",
  "rel",
  "src",
  "alt",
  "type",
  "autocomplete",
  "name",
  "value",
  "placeholder",
  "checked",
  "selected",
  "disabled",
  "multiple",
  "open",
  "rows",
  "cols",
  "min",
  "max",
  "low",
  "high",
  "optimum",
  "step",
  "size",
  "for",
  "start",
  "colspan",
  "rowspan",
  ...tableAttributes,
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
  "overflow",
  "preserveAspectRatio",
]);

/** Deepest nesting of elements and parentheses. MCP refuses JSX past the same depth. */
const maxDepth = 128;

const identifier = /[A-Za-z_$][\w$]*/y;

const attributeName = /[A-Za-z_$][\w$:-]*/y;

const tagName = /[A-Za-z][\w$.-]*/y;

const numeral = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;

const componentTag = /^[A-Z][\w$]*$/;

const omitted = "<" + omittedTag + "></" + omittedTag + ">";

const ownHeader = /^ \* from (?:Draftroom|Paper)$/m;

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
}

function escapeText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\u200b", "&#8203;");
}

type PropValue = string | number | boolean;

/** A child expression: markup, or the switch in front of an optional layer. */
type Expression = { readonly html: string } | { readonly shown: boolean };

type Name = { readonly tag: string; readonly depth: number };

/** Reads static JSX without running it. Every method returns undefined where the syntax ends. */
class JsxReader {
  /** The source used Tailwind classes, so its page has the styles that Tailwind resets. */
  classes = false;

  /** The source used `className` or a style object, so it cannot be plain HTML. */
  jsxOnly = false;
  /** Some expression needs a running program, so the markup is incomplete. */
  dynamic = false;
  /** The component has a name. */
  named = false;
  private pos = 0;
  private readonly input: string;
  /** Exported name of each imported component, by the name this file gives it. */
  private readonly imports = new Map<string, string>();

  constructor(input: string) {
    this.input = input;
  }

  private done(): boolean {
    return this.pos >= this.input.length;
  }

  private at(text: string): boolean {
    return this.input.startsWith(text, this.pos);
  }

  private eat(text: string): boolean {
    if (!this.at(text)) return false;
    this.pos += text.length;

    return true;
  }

  private take(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.pos;
    const text = pattern.exec(this.input)?.[0];

    if (text !== undefined) this.pos += text.length;

    return text;
  }

  /** Eat a word that is not the start of a longer name. */
  private keyword(word: string): boolean {
    const start = this.pos;

    if (this.take(identifier) === word) return true;
    this.pos = start;

    return false;
  }

  /** Skip whitespace and comments, then eat the text. */
  private next(text: string): boolean {
    this.skipTrivia();

    return this.eat(text);
  }

  private skipTrivia(): void {
    while (!this.done()) {
      const char = this.input[this.pos];

      if (char === " " || char === "\t" || char === "\n" || char === "\r") this.pos += 1;
      else if (this.at("/*")) this.skipPast("*/", 2);
      else if (this.at("//")) this.skipPast("\n", 2);
      else return;
    }
  }

  private skipPast(text: string, offset: number): void {
    const end = this.input.indexOf(text, this.pos + offset);
    this.pos = end < 0 ? this.input.length : end + text.length;
  }

  private readString(): string | undefined {
    const quote = ["'", '"', "`"].find((mark) => this.eat(mark));

    if (quote === undefined) return undefined;
    let out = "";

    while (!this.done()) {
      const char = this.input[this.pos] ?? "";

      if (quote === "`" ? this.at("${") : char === "\n" || char === "\r") return undefined;
      this.pos += 1;

      if (char === quote) return out;

      if (char !== "\\") {
        out += char;
        continue;
      }

      const escaped = this.readEscape();

      if (escaped === undefined) return undefined;
      out += escaped;
    }

    return undefined;
  }

  private readEscape(): string | undefined {
    const char = this.input[this.pos];
    this.pos += 1;

    switch (char) {
      case undefined:
        return undefined;
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "\n":
        return "";
      case "u": {
        const hex = this.input.slice(this.pos, this.pos + 4);

        if (!/^[\da-f]{4}$/i.test(hex)) return undefined;
        this.pos += 4;

        return String.fromCharCode(Number.parseInt(hex, 16));
      }

      default:
        return char;
    }
  }

  /** Quoted JSX attributes hold entities and have no backslash escapes. */
  private readAttributeText(): string | undefined {
    const quote = this.eat('"') ? '"' : this.eat("'") ? "'" : undefined;

    if (quote === undefined) return undefined;
    const end = this.input.indexOf(quote, this.pos);

    if (end < 0) return undefined;
    const raw = this.input.slice(this.pos, end);
    this.pos = end + 1;

    return decodeJsxEntities(raw);
  }

  private readNumber(): number | undefined {
    const text = this.take(numeral);
    const value = Number(text);

    return text === undefined || !Number.isFinite(value) ? undefined : value;
  }

  private readLiteral(): PropValue | undefined {
    if (this.keyword("true")) return true;

    if (this.keyword("false")) return false;

    return this.readString() ?? this.readNumber();
  }

  /** Read `key: value` pairs up to the closing brace. */
  private readObject(): Map<string, PropValue> | undefined {
    if (!this.next("{")) return undefined;
    const entries = new Map<string, PropValue>();

    while (!this.next("}")) {
      const key = this.readString() ?? this.take(identifier);

      if (key === undefined || !this.next(":")) return undefined;
      this.skipTrivia();
      const value = this.readLiteral();

      if (value === undefined) return undefined;
      entries.set(key, value);

      if (!this.next(",") && !this.at("}")) return undefined;
    }

    return entries;
  }

  /** Move past a bracketed group, starting at its opening bracket. */
  private skipGroup(open: string, close: string): boolean {
    if (!this.next(open)) return false;
    let depth = 1;

    while (!this.done()) {
      const char = this.input[this.pos];

      if (char === "'" || char === '"' || char === "`") {
        if (this.readString() === undefined) return false;
        continue;
      }

      if (this.at("/*") || this.at("//")) {
        this.skipTrivia();
        continue;
      }

      this.pos += 1;

      if (char === open) depth += 1;
      else if (char === close) depth -= 1;

      if (depth === 0) return true;
    }

    return false;
  }

  /** Move past a brace that opens an expression this reader cannot evaluate. */
  private skipDynamic(start: number): boolean {
    this.dynamic = true;
    this.pos = start;

    return this.skipGroup("{", "}");
  }

  /** Read the name after `props`. */
  private readPropName(): string | undefined {
    if (!this.next("[")) return this.next(".") ? this.take(identifier) : undefined;
    this.skipTrivia();
    const name = this.readString();

    return this.next("]") ? name : undefined;
  }

  /**
   * Read `props["Name"] ?? fallback`, which copied components write for each property, or
   * `props.name === undefined ? (fallback) : (props.name)`, which they write for each slot.
   */
  private readProp(depth: number): Expression | undefined {
    const name = this.readPropName();

    if (name === undefined) return undefined;

    if (this.next("??")) return this.readExpression(depth);

    if (!this.next("===")) return undefined;
    this.skipTrivia();

    if (!this.keyword("undefined") || !this.next("?")) return undefined;
    const fallback = this.readExpression(depth);

    if (!this.next(":")) return undefined;
    const wrapped = this.next("(");
    this.skipTrivia();

    if (!this.keyword("props") || this.readPropName() !== name) return undefined;

    return !wrapped || this.next(")") ? fallback : undefined;
  }

  private readOperand(depth: number): Expression | undefined {
    this.skipTrivia();

    if (this.at("<")) {
      const html = this.readNode(depth);

      return html === undefined ? undefined : { html };
    }

    if (this.eat("(")) {
      const inner = this.readExpression(depth + 1);

      return this.next(")") ? inner : undefined;
    }

    if (this.keyword("props")) return this.readProp(depth);
    const literal = this.readLiteral();

    if (literal === undefined) return undefined;

    return Predicate.isBoolean(literal)
      ? { shown: literal }
      : { html: escapeText(String(literal)) };
  }

  private readExpression(depth: number): Expression | undefined {
    if (depth > maxDepth) return undefined;
    const value = this.readOperand(depth);

    if (value === undefined || !this.next("&&")) return value;
    const layer = this.readOperand(depth);

    if (!("shown" in value) || layer === undefined || !("html" in layer)) return undefined;

    return value.shown ? layer : { html: layer.html.replace(/^<[\w-]+/, '$& hidden=""') };
  }

  /** Read the braces between two tags. */
  private readChildExpression(depth: number): string | undefined {
    const start = this.pos;
    this.pos += 1;

    if (this.next("}")) return "";
    const value = this.readExpression(depth);

    if (value !== undefined && this.next("}")) return "html" in value ? value.html : "";

    return this.skipDynamic(start) ? omitted : undefined;
  }

  /** Read the value of an attribute. An empty result means that it needs a running program. */
  private readAttributeValue(): { readonly value?: PropValue } | undefined {
    this.skipTrivia();

    if (!this.at("{")) {
      const value = this.readAttributeText();

      return value === undefined ? undefined : { value };
    }

    const start = this.pos;
    this.pos += 1;
    this.skipTrivia();
    const value = this.readLiteral();

    if (value !== undefined && this.next("}")) return { value };

    return this.skipDynamic(start) ? {} : undefined;
  }

  private readStyle(target: Map<string, string>): boolean {
    if (!this.next("{")) return false;
    const entries = this.readObject();

    if (entries === undefined || !this.next("}")) return false;

    for (const [key, value] of entries) {
      if (Predicate.isBoolean(value)) return false;
      const [property, css] = cssDeclaration(key, value);
      target.set(property, css);
    }

    return true;
  }

  /** Read `<Badge label="New" />` as a request for an instance of that component. */
  private readInstance({ tag, depth }: Name): string | undefined {
    const props = new Map<string, PropValue>();

    while (!this.next("/>")) {
      if (this.eat(">")) {
        const children = this.readChildren(tag, depth + 1);

        if (children === undefined) return undefined;

        if (children !== "") this.dynamic = true;
        break;
      }

      if (this.at("{")) {
        const start = this.pos;
        this.pos += 1;
        const spread = this.next("...") ? this.readObject() : undefined;

        if (spread === undefined || !this.next("}")) {
          if (!this.skipDynamic(start)) return undefined;
          continue;
        }

        for (const [key, value] of spread) props.set(key, value);
        continue;
      }

      const name = this.take(attributeName);

      if (name === undefined) return undefined;

      if (!this.next("=")) {
        props.set(name, true);
        continue;
      }

      const read = this.readAttributeValue();

      if (read === undefined) return undefined;

      if (read.value !== undefined) props.set(name, read.value);
    }

    const data = props.size === 0 ? "" : JSON.stringify(Object.fromEntries(props));

    return (
      '<x-draftroom-instance component-name="' +
      escapeAttr(this.imports.get(tag) ?? tag) +
      (data === "" ? '"' : '" data-props="' + escapeAttr(data) + '"') +
      "></x-draftroom-instance>"
    );
  }

  private readElement({ tag, depth }: Name): string | undefined {
    const styles = new Map<string, string>();
    const inlineStyles = new Map<string, string>();
    const attrs = new Map<string, string>();
    const ignored: string[] = [];
    let closed = false;

    for (;;) {
      this.skipTrivia();

      if (this.eat("/>")) {
        closed = true;
        break;
      }

      if (this.eat(">")) break;

      if (this.at("{")) {
        if (!this.skipDynamic(this.pos)) return undefined;
        ignored.push("{...}");
        continue;
      }

      const name = this.take(attributeName);

      if (name === undefined) return undefined;
      const mapped = attrAliases.get(name) ?? name;

      // HTML has other names for these, and a browser would not read them.
      if (reactAttributes.has(name)) this.jsxOnly = true;

      if (!this.next("=")) {
        if (passthroughAttrs.has(mapped)) attrs.set(mapped, "");
        continue;
      }

      this.skipTrivia();

      if (name === "style" && this.at("{")) {
        this.jsxOnly = true;

        if (!this.readStyle(inlineStyles)) return undefined;
        continue;
      }

      const from = this.pos;
      const read = this.readAttributeValue();

      if (read === undefined) return undefined;

      if (read.value === undefined) {
        // A button that shows the password chooses between two types. The field keeps its secret.
        if (name === "type" && /(["'`])password\1/.test(this.input.slice(from, this.pos)))
          attrs.set(name, "password");
        else ignored.push(name);
        continue;
      }

      if (read.value === false) continue;

      if (name === "className") {
        this.jsxOnly = true;
        const classes = readTailwindClasses(String(read.value));
        this.classes = true;

        for (const [property, value] of classes.css) styles.set(property, value);
        ignored.push(...classes.ignored);
      } else if (passthroughAttrs.has(mapped)) attrs.set(mapped, String(read.value));
    }

    // A downloaded component embeds its fonts as `<style>{styles}</style>`.
    if (tag === "style") {
      if (!closed) this.skipPast("</style>", 0);

      return "";
    }

    for (const [property, value] of inlineStyles) styles.set(property, value);

    const overlap = classGap(styles);

    if (overlap !== undefined) attrs.set(gapAttribute, overlap);

    if (styles.size > 0)
      attrs.set("style", Array.from(styles, ([name, value]) => name + ":" + value).join(";"));

    if (ignored.length > 0) attrs.set(ignoredAttribute, ignored.join(" "));

    const open =
      "<" +
      tag +
      Array.from(attrs, ([name, value]) => " " + name + '="' + escapeAttr(value) + '"').join("") +
      ">";

    const body = closed ? "" : this.readChildren(tag, depth + 1);

    if (body === undefined) return undefined;

    return voidHtmlTags.has(tag) ? open : open + body + "</" + tag + ">";
  }

  private readNode(depth: number): string | undefined {
    if (depth >= maxDepth || !this.next("<")) return undefined;

    if (this.eat(">")) return this.readChildren("", depth + 1);
    const tag = this.take(tagName);

    if (tag === undefined) return undefined;
    const name = { tag, depth };

    return componentTag.test(tag) ? this.readInstance(name) : this.readElement(name);
  }

  private readChildren(closingTag: string, depth: number): string | undefined {
    const out: string[] = [];

    while (!this.done()) {
      if (this.eat("</")) return this.eat(closingTag) && this.next(">") ? out.join("") : undefined;
      let child: string | undefined;

      if (this.at("<")) child = this.readNode(depth);
      else if (this.at("{")) child = this.readChildExpression(depth);
      else child = escapeText(jsxText(this.take(/[^<{]+/y) ?? ""));

      if (child === undefined) return undefined;
      out.push(child);
    }

    return undefined;
  }

  /** Read `import Name, { Other as Alias } from "path";`. */
  private readImport(): boolean {
    this.skipTrivia();

    if (this.keyword("type")) this.skipTrivia();
    const name = this.take(identifier);

    if (name !== undefined) {
      this.imports.set(name, name);

      if (this.next(",")) this.skipTrivia();
    }

    if (this.eat("*")) {
      this.skipTrivia();

      if (!this.keyword("as")) return false;
      this.skipTrivia();

      if (this.take(identifier) === undefined) return false;
    } else if (this.eat("{")) {
      while (!this.next("}")) {
        const exported = this.take(identifier);

        if (exported === undefined) return false;
        this.skipTrivia();
        let local: string | undefined = exported;

        if (this.keyword("as")) {
          this.skipTrivia();
          local = this.take(identifier);
        }

        if (local === undefined) return false;
        this.imports.set(local, exported);

        if (!this.next(",") && !this.at("}")) return false;
      }
    } else if (name === undefined) return false;

    this.skipTrivia();

    if (!this.keyword("from")) return false;
    this.skipTrivia();

    if (this.readString() === undefined) return false;
    this.next(";");

    return true;
  }

  /** Read a component whose body only returns markup. A guarded return belongs to a variant. */
  private readFunction(): string | undefined {
    this.skipTrivia();
    this.named = this.take(identifier) !== undefined;

    if (!this.skipGroup("(", ")") || !this.next("{")) return undefined;
    let html: string | undefined;

    while (!this.next("}")) {
      const guarded = this.keyword("if");

      if (guarded && !this.skipGroup("(", ")")) return undefined;
      this.skipTrivia();

      if (!this.keyword("return")) return undefined;
      const value = this.readExpression(0);

      if (value === undefined || !("html" in value)) return undefined;
      this.next(";");

      if (!guarded) html = value.html;
    }

    return html;
  }

  /** Read a complete file. Anything besides imports, prop types and one component is refused. */
  readModule(): string | undefined {
    let html: string | undefined;
    this.skipTrivia();

    while (!this.done()) {
      if (this.keyword("import")) {
        if (!this.readImport()) return undefined;
      } else if (this.keyword("export")) {
        this.skipTrivia();

        if (this.keyword("type")) {
          this.skipTrivia();

          if (this.take(identifier) === undefined || !this.next("=") || !this.skipGroup("{", "}"))
            return undefined;
        } else {
          if (html !== undefined || !this.keyword("default")) return undefined;
          this.skipTrivia();

          if (!this.keyword("function")) return undefined;
          html = this.readFunction();

          if (html === undefined) return undefined;
        }
      } else if (html !== undefined && this.keyword("const")) {
        this.skipTrivia();

        if (!this.keyword("styles") || !this.next("=")) return undefined;
        this.skipTrivia();

        if (this.readString() === undefined) return undefined;
      } else return undefined;

      this.next(";");
      this.skipTrivia();
    }

    return html;
  }

  /** Read one element or fragment and nothing after it. */
  readRoot(): string | undefined {
    const html = this.readNode(0);
    this.next(";");
    this.skipTrivia();

    return this.done() ? html : undefined;
  }
}

/**
 * Convert static JSX, or the component that a design tool copies, into HTML for the importer.
 * The code never runs.
 *
 * @returns Undefined for plain HTML, prose and any other source, including a component that
 * computes something.
 */
export function jsxToHtml(source: string): string | undefined {
  const trimmed = source.trim();
  const reader = new JsxReader(trimmed);
  let html: string | undefined;

  if (trimmed.startsWith("<")) {
    html = reader.readRoot();

    if (!reader.jsxOnly) return undefined;
  } else {
    html = reader.readModule();

    // Design tools copy an anonymous component. A name alone belongs to somebody's project.
    if (!ownHeader.test(source) && (reader.dynamic || reader.named)) return undefined;
  }

  if (html === undefined || html.trim() === "") return undefined;

  return codeMarker + (reader.classes ? markReset(html) : html);
}

/** True when clipboard text is JSX that {@link jsxToHtml} can turn into layers. */
export function isJsxComponentSource(source: string): boolean {
  return jsxToHtml(source) !== undefined;
}
