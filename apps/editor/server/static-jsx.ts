import { Effect, Predicate, Schema } from "effect";
import {
  parseSync,
  type Expression,
  type JSXAttribute,
  type JSXChild,
  type Statement,
} from "oxc-parser";
import { SafeUrl } from "@draftroom/core";
import { readTailwindClasses } from "../src/code-tailwind.ts";
import { codeMarker, ignoredAttribute, isImportTag } from "../src/html-tags.ts";
import { decodeJsxEntities, jsxText } from "../src/jsx-text.ts";
import { jsxNestingProblem } from "./jsx-nesting.ts";
import { inlineStyle, propertyName, staticValue } from "./jsx-style.ts";

type StaticJsxOptions = {
  /** Allow PascalCase component instance tags (used by `write_jsx`). */
  readonly allowComponents?: boolean;
};

type RenderOptions = StaticJsxOptions & {
  /** Exported name of each imported component, by the name the source gives it. */
  readonly imported: ReadonlyMap<string, string>;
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
  "data-draftroom-shader",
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

const drawingAttributes: ReadonlyMap<string, string> = new Map([
  ["viewBox", "viewBox"],
  ["xmlns", "xmlns"],
  ["overflow", "overflow"],
  ["width", "width"],
  ["height", "height"],
  ["d", "d"],
  ["fill", "fill"],
  ["fillRule", "fill-rule"],
  ["fillOpacity", "fill-opacity"],
  ["stroke", "stroke"],
  ["strokeWidth", "stroke-width"],
  ["strokeOpacity", "stroke-opacity"],
  ["strokeLinecap", "stroke-linecap"],
  ["strokeLinejoin", "stroke-linejoin"],
  ["vectorEffect", "vector-effect"],
]);

/** Attributes that copied code writes on one element only. */
const elementAttributes: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map([
  ["svg", drawingAttributes],
  ["path", drawingAttributes],
  ["foreignObject", drawingAttributes],
  [
    "a",
    new Map([
      ["href", "href"],
      ["rel", "rel"],
    ]),
  ],
  ["span", new Map([["aria-hidden", "aria-hidden"]])],
]);

const isSafeUrl = Schema.is(SafeUrl);

/** Drawings hold plain values. A `url()` would load a file or point at another element. */
function elementAttribute(tag: string, name: string, value: JSXAttribute["value"]) {
  const spelled = elementAttributes.get(tag)?.get(name);
  const literal = value === null ? undefined : componentPropValue(value);

  if (spelled === undefined || literal === undefined || Predicate.isBoolean(literal))
    return undefined;
  const text = String(literal);

  if (name === "href" ? !isSafeUrl(text) : /url\s*\(/i.test(text)) return undefined;

  return " " + spelled + '="' + escape(text) + '"';
}

const isTag = (name: string) =>
  name === "svg" ||
  name === "path" ||
  name === "foreignObject" ||
  (name === name.toLowerCase() && isImportTag(name.toUpperCase()));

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

function render(node: JSXChild, options: RenderOptions): Effect.Effect<string, InvalidJSX> {
  return Effect.gen(function* () {
    if (node.type === "JSXText") return escape(jsxText(node.value));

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
      const component = options.imported.get(name.name) ?? name.name;
      const parts = ["<x-draftroom-instance", ' component-name="', escape(component), '"'];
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

    if (name.type !== "JSXIdentifier" || !isTag(name.name))
      return yield* invalid("Use supported HTML elements");
    const tag = name.name;
    const seen = new Set<string>();
    const parts = ["<", tag];
    let classCss: ReadonlyMap<string, string> | undefined;
    let inlineCss: string | undefined;

    for (const prop of props) {
      if (prop.type !== "JSXAttribute" || prop.name.type !== "JSXIdentifier")
        return yield* invalid("Use explicit attributes");
      const key = prop.name.name;

      if (seen.has(key))
        return yield* invalid("Use supported, unique attributes and literal inline styles");
      seen.add(key);

      if (key === "className") {
        const raw =
          prop.value?.type === "Literal"
            ? decodeJsxEntities(prop.value.value)
            : prop.value?.type === "JSXExpressionContainer" &&
                prop.value.expression.type !== "JSXEmptyExpression"
              ? staticValue(prop.value.expression)
              : undefined;

        if (!Predicate.isString(raw))
          return yield* invalid("Use supported, unique attributes and literal inline styles");
        const classes = readTailwindClasses(raw);
        classCss = classes.css;

        if (classes.ignored.length > 0)
          parts.push(" ", ignoredAttribute, '="', escape(classes.ignored.join(" ")), '"');
        continue;
      }

      if (key === "style") {
        const text = attribute(key, prop.value);

        if (text === undefined)
          return yield* invalid("Use supported, unique attributes and literal inline styles");
        inlineCss = text;
        continue;
      }

      const own = elementAttribute(tag, key, prop.value);

      if (own !== undefined) {
        parts.push(own);
        continue;
      }

      const text = attribute(key, prop.value);

      if (text === undefined)
        return yield* invalid("Use supported, unique attributes and literal inline styles");
      parts.push(" ", key, '="', text, '"');
    }

    if (classCss !== undefined || inlineCss !== undefined) {
      const mergedParts: string[] = [];

      if (classCss !== undefined) {
        for (const [prop, val] of classCss) mergedParts.push(escape(prop + ":" + val));
      }

      if (inlineCss !== undefined && inlineCss !== "") mergedParts.push(inlineCss);

      if (mergedParts.length > 0) parts.push(' style="', mergedParts.join(";"), '"');
    }

    parts.push(">");

    if (voidTags.has(tag)) {
      if (node.children.length > 0) return yield* invalid("Void elements cannot have children");

      return parts.join("");
    }

    return parts.join("") + (yield* children()).join("") + "</" + tag + ">";
  });
}

function extractRootExpression(body: readonly Statement[]): Expression | undefined {
  const [first] = body;

  if (body.length === 1 && first?.type === "ExpressionStatement") return first.expression;

  // Accept Draftroom's copied component wrapper (`export default function () { return ...; }`).
  const defaultExport = body.find((stmt) => stmt.type === "ExportDefaultDeclaration");

  if (defaultExport?.type !== "ExportDefaultDeclaration") return undefined;

  if (!body.every((stmt) => stmt === defaultExport || stmt.type === "ImportDeclaration"))
    return undefined;
  const decl = defaultExport.declaration;

  if (decl.type !== "FunctionDeclaration" || decl.body === null) return undefined;

  if (decl.body.body.length !== 1) return undefined;
  const [only] = decl.body.body;

  if (only?.type !== "ReturnStatement" || only.argument === null) return undefined;

  return only.argument;
}

function importedNames(body: readonly Statement[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>();

  for (const statement of body) {
    if (statement.type !== "ImportDeclaration") continue;

    for (const item of statement.specifiers) {
      if (item.type === "ImportSpecifier" && item.imported.type === "Identifier")
        names.set(item.local.name, item.imported.name);
    }
  }

  return names;
}

/** Accept one JSX expression or a copied Draftroom component wrapper. Never execute supplied code. */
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

  const root = extractRootExpression(body);

  if (root === undefined || (root.type !== "JSXElement" && root.type !== "JSXFragment"))
    return yield* invalid("Expected one JSX element or fragment");

  const html = yield* render(root, { ...options, imported: importedNames(body) });

  if (html.trim() === "") return yield* invalid("Expected non-empty JSX");

  // Only copied code wraps its markup in a component.
  return body[0]?.type === "ExpressionStatement" ? html : codeMarker + html;
});
