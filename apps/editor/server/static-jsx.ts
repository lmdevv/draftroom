import { Effect, Predicate, Schema } from "effect";
import { parseSync, type JSXAttribute, type JSXChild } from "oxc-parser";
import { isImportTag } from "../src/html-tags.ts";
import { staticValue, inlineStyle } from "./jsx-style.ts";

type StaticJsxOptions = {
  /** Allow PascalCase component instance tags (used by `write_jsx`). */
  readonly allowComponents?: boolean;
};

class InvalidJSX extends Schema.TaggedError<InvalidJSX, { readonly brand: unique symbol }>()(
  "InvalidJSX",
  { reason: Schema.String },
) {}

const invalid = (reason: string) => new InvalidJSX({ reason });

const attributes = new Set([
  "id",
  "aria-label",
  "layer-name",
  "node-id",
  "component-id",
  "data-paper-locked",
  "data-draftroom-locked",
  "data-final-line",
  "type",
  "value",
  "placeholder",
  "hidden",
]);

const instanceLayerAttributes = new Set([
  "id",
  "aria-label",
  "layer-name",
  "component-id",
  "data-paper-locked",
  "data-draftroom-locked",
  "hidden",
  "style",
]);

const componentTagPattern = /^[A-Z][A-Za-z0-9_$]*$/;

const eventHandlerPattern = /^on[A-Z]/;

const voidTags = new Set(["img", "input", "br", "hr"]);

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
}

function decodeJsxStringEntities(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function componentPropValue(value: JSXAttribute["value"]): string | number | boolean | undefined {
  if (value === null) return true;

  if (value.type === "Literal") return decodeJsxStringEntities(value.value);

  if (value.type !== "JSXExpressionContainer" || value.expression.type === "JSXEmptyExpression")
    return undefined;

  if (value.expression.type === "Literal" && Predicate.isBoolean(value.expression.value))
    return value.expression.value;

  return staticValue(value.expression);
}

function attribute(name: string, value: JSXAttribute["value"]) {
  if (name === "style") {
    if (value?.type !== "JSXExpressionContainer" || value.expression.type !== "ObjectExpression")
      return undefined;
    const css = inlineStyle(value.expression);

    return css === undefined ? undefined : escape(css);
  }

  if (!attributes.has(name)) return undefined;

  if (value === null)
    return name === "hidden" || name === "data-paper-locked" || name === "data-draftroom-locked"
      ? ""
      : undefined;

  // JSX text and quoted attribute tokens still contain their HTML entities in Oxc.
  if (value.type === "Literal") return value.value.replaceAll('"', "&quot;");

  if (value.type !== "JSXExpressionContainer" || value.expression.type === "JSXEmptyExpression")
    return undefined;
  const literal = staticValue(value.expression);

  return literal === undefined ? undefined : escape(String(literal));
}

function jsxText(value: string) {
  const lines = value.replaceAll("\t", " ").split(/\r\n?|\n/);

  return lines
    .map((line, index) => {
      const start = index === 0 ? line : line.trimStart();

      return index === lines.length - 1 ? start : start.trimEnd();
    })
    .filter(Boolean)
    .join(" ");
}

function render(
  node: JSXChild,
  depth: number,
  options: StaticJsxOptions,
): Effect.Effect<string, InvalidJSX> {
  return Effect.gen(function* () {
    if (node.type === "JSXText") return jsxText(node.value);

    if (node.type === "JSXExpressionContainer") {
      if (node.expression.type === "JSXEmptyExpression") return "";
      const value = staticValue(node.expression);

      if (value === undefined) return yield* invalid("Use literal text and numbers for children");

      return escape(String(value));
    }

    if (node.type === "JSXSpreadChild") return yield* invalid("Spread children are unsupported");

    // Keep JSX nesting below the HTML parser's limit so it cannot silently flatten the tree.
    if (depth >= 128) return yield* invalid("JSX exceeds the import nesting limit");

    const children = () =>
      Effect.forEach(node.children, (child) => render(child, depth + 1, options));

    if (node.type === "JSXFragment") return (yield* children()).join("");

    const { name, attributes: props } = node.openingElement;

    if (
      options.allowComponents === true &&
      name.type === "JSXIdentifier" &&
      componentTagPattern.test(name.name)
    ) {
      const hasChildren = node.children.some(
        (child) => !(child.type === "JSXText" && jsxText(child.value) === ""),
      );

      if (hasChildren) return yield* invalid("Component instances cannot have children");

      const seen = new Set<string>();
      const parts = ["<x-draftroom-instance", ' component-name="', escape(name.name), '"'];
      const componentProps: Record<string, string | number | boolean> = {};
      let propCount = 0;

      for (const prop of props) {
        if (prop.type !== "JSXAttribute" || prop.name.type !== "JSXIdentifier")
          return yield* invalid("Use explicit attributes");
        const key = prop.name.name;

        if (seen.has(key)) return yield* invalid("Duplicate attribute on component instance");
        seen.add(key);

        if (key === "dangerouslySetInnerHTML" || eventHandlerPattern.test(key))
          return yield* invalid("Unsupported attribute on component instance");

        if (instanceLayerAttributes.has(key)) {
          const text = attribute(key, prop.value);

          if (text === undefined)
            return yield* invalid("Use supported attributes and literal inline styles");
          parts.push(" ", key, '="', text, '"');
          continue;
        }

        const propVal = componentPropValue(prop.value);

        if (propVal === undefined)
          return yield* invalid(
            "Use literal string, number, or boolean values for component props",
          );
        componentProps[key] = propVal;
        propCount += 1;
      }

      if (propCount > 0) {
        parts.push(' data-props="', escape(JSON.stringify(componentProps)), '"');
      }

      parts.push("></x-draftroom-instance>");

      return parts.join("");
    }

    if (
      name.type !== "JSXIdentifier" ||
      name.name !== name.name.toLowerCase() ||
      !isImportTag(name.name.toUpperCase())
    )
      return yield* invalid("Use supported HTML elements");
    const tag = name.name;
    const seen = new Set<string>();
    const parts = ["<", tag];

    for (const prop of props) {
      if (prop.type !== "JSXAttribute" || prop.name.type !== "JSXIdentifier")
        return yield* invalid("Use explicit attributes");
      const key = prop.name.name;
      const text = attribute(key, prop.value);

      if (text === undefined || seen.has(key))
        return yield* invalid("Use supported, unique attributes and literal inline styles");
      seen.add(key);
      parts.push(" ", key, '="', text, '"');
    }

    parts.push(">");

    if (voidTags.has(tag)) {
      if (node.children.length > 0) return yield* invalid("Void elements cannot have children");

      return parts.join("");
    }

    return parts.join("") + (yield* children()).join("") + "</" + tag + ">";
  });
}

/** Accept exactly one JSX expression. Never transform, load or execute the supplied code. */
export const staticJsx = Effect.fn("mcp.staticJsx")(function* (
  source: string,
  options: StaticJsxOptions = {},
) {
  const body = yield* Effect.try({
    try: () => {
      const parsed = parseSync("branch.jsx", source, { preserveParens: false });

      return parsed.errors.length === 0 ? parsed.program.body : [];
    },
    catch: () => invalid("Could not parse JSX"),
  });

  const [statement] = body;

  if (body.length !== 1 || statement?.type !== "ExpressionStatement")
    return yield* invalid("Expected one JSX element or fragment");
  const root = statement.expression;

  if (root.type !== "JSXElement" && root.type !== "JSXFragment")
    return yield* invalid("Expected one JSX element or fragment");

  const html = yield* render(root, 0, options);

  if (html.trim() === "") return yield* invalid("Expected non-empty JSX");

  return html;
});
