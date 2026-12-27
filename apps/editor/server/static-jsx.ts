import { Effect, Predicate, Schema } from "effect";
import { parseSync, type Expression, type JSXAttribute, type JSXChild } from "oxc-parser";
import { isImportTag } from "../src/html-tags.ts";
import { decodeJsxEntities } from "./jsx-entities.ts";
import { jsxNestingProblem } from "./jsx-nesting.ts";
import { inlineStyle, propertyName, staticValue } from "./jsx-style.ts";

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

type ComponentPropValue = string | number | boolean;

function componentValue(node: Expression): ComponentPropValue | undefined {
  if (node.type === "Literal" && Predicate.isBoolean(node.value)) return node.value;

  return staticValue(node);
}

function componentPropValue(value: JSXAttribute["value"]): ComponentPropValue | undefined {
  if (value === null) return true;

  // JSX text and quoted attribute tokens still contain their HTML entities in Oxc.
  if (value.type === "Literal") return decodeJsxEntities(value.value);

  if (value.type !== "JSXExpressionContainer" || value.expression.type === "JSXEmptyExpression")
    return undefined;

  return componentValue(value.expression);
}

/** Read `{...{"Show dot": true}}`, the only way to write a property name that JSX cannot spell. */
function spreadProps(
  node: Expression,
): readonly (readonly [string, ComponentPropValue])[] | undefined {
  if (node.type !== "ObjectExpression") return undefined;
  const entries: (readonly [string, ComponentPropValue])[] = [];

  for (const prop of node.properties) {
    if (prop.type !== "Property" || prop.kind !== "init" || prop.computed || prop.method)
      return undefined;
    const name = propertyName(prop.key);
    const value = componentValue(prop.value);

    if (name === undefined || value === undefined) return undefined;
    entries.push([name, value]);
  }

  return entries;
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

  if (value.type === "Literal") return escape(decodeJsxEntities(value.value));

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

function render(node: JSXChild, options: StaticJsxOptions): Effect.Effect<string, InvalidJSX> {
  return Effect.gen(function* () {
    // Whitespace collapses before entities decode, so an encoded space stays.
    if (node.type === "JSXText") return escape(decodeJsxEntities(jsxText(node.value)));

    if (node.type === "JSXExpressionContainer") {
      if (node.expression.type === "JSXEmptyExpression") return "";
      const value = staticValue(node.expression);

      if (value === undefined) return yield* invalid("Use literal text and numbers for children");

      return escape(String(value));
    }

    if (node.type === "JSXSpreadChild") return yield* invalid("Spread children are unsupported");

    const children = () => Effect.forEach(node.children, (child) => render(child, options));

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
      const componentProps = new Map<string, ComponentPropValue>();

      for (const prop of props) {
        if (prop.type === "JSXSpreadAttribute") {
          const entries = spreadProps(prop.argument);

          if (entries === undefined)
            return yield* invalid("Spread only an object of literal component props");

          for (const [key, value] of entries) {
            if (componentProps.has(key))
              return yield* invalid("Duplicate attribute on component instance");
            componentProps.set(key, value);
          }

          continue;
        }

        if (prop.name.type !== "JSXIdentifier") return yield* invalid("Use explicit attributes");
        const key = prop.name.name;

        if (seen.has(key) || componentProps.has(key))
          return yield* invalid("Duplicate attribute on component instance");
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
        componentProps.set(key, propVal);
      }

      if (componentProps.size > 0) {
        const json = JSON.stringify(Object.fromEntries(componentProps));
        parts.push(' data-props="', escape(json), '"');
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
  const unsafe = jsxNestingProblem(source);

  if (unsafe !== undefined) return yield* invalid(unsafe);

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

  const html = yield* render(root, options);

  if (html.trim() === "") return yield* invalid("Expected non-empty JSX");

  return html;
});
