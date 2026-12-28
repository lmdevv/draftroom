import { Effect, Predicate, Schema } from "effect";
import {
  parseSync,
  type Expression,
  type Function as OxcFunction,
  type JSXAttribute,
  type JSXChild,
  type Statement,
} from "oxc-parser";
import { SafeUrl } from "@draftroom/core";
import { readTailwindClasses } from "../src/code-tailwind.ts";
import {
  codeMarker,
  ignoredAttribute,
  isImportTag,
  markReset,
  reactAttributes,
  tableAttributes,
} from "../src/html-tags.ts";
import { decodeJsxEntities, jsxText } from "../src/jsx-text.ts";
import { jsxNestingProblem } from "./jsx-nesting.ts";
import { inlineStyle, propertyName, staticValue } from "./jsx-style.ts";

type StaticJsxOptions = {
  /** Allow PascalCase component instance tags (used by `write_jsx`). */
  readonly allowComponents?: boolean;
  /** Allow component module syntax and slot expressions (`{props.children}`, `{props.header ?? ...}`). */
  readonly allowComponentSlots?: boolean;
};

type RenderOptions = StaticJsxOptions & {
  /** Exported name of each imported component, by the name the source gives it. */
  readonly imported: ReadonlyMap<string, string>;
  /** Prop parameter name in a component wrapper (e.g. `props`), when present. */
  readonly propsParam?: string | undefined;
  /** Destructured prop identifiers in a component wrapper (e.g. `{ children, header }`). */
  readonly destructuredProps?: ReadonlyMap<string, string> | undefined;
  /** Constant style identifier to skip `<style>{styles}</style>` in component modules. */
  readonly styleConst?: string | undefined;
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
  "name",
  "cleared",
  "data-content-slot",
  "data-content-slot-cleared",
  "data-paper-locked",
  "data-draftroom-locked",
  "data-final-line",
  "data-draftroom-shader",
  "type",
  "value",
  "defaultValue",
  "placeholder",
  "checked",
  "defaultChecked",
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
  "htmlFor",
  "start",
  "colSpan",
  "rowSpan",
  "colspan",
  "rowspan",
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

const tableNames: ReadonlyMap<string, string> = new Map([
  ...tableAttributes.map((name) => [name, name] as const),
  ...Array.from(reactAttributes).filter(([, name]) =>
    tableAttributes.some((known) => known === name),
  ),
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
  ...["table", "tr", "td", "th"].map((tag) => [tag, tableNames] as const),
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

const voidTags = new Set(["img", "input", "br", "hr", "col"]);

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

type SpreadEntry =
  | { readonly kind: "literal"; readonly name: string; readonly value: ComponentPropValue }
  | { readonly kind: "slot"; readonly name: string; readonly expr: Expression };

/** Read `{...{"Show dot": true}}` or `{...{"Top bar": <div />}}` on a component instance. */
function spreadProps(node: Expression): readonly SpreadEntry[] | undefined {
  if (node.type !== "ObjectExpression") return undefined;
  const entries: SpreadEntry[] = [];

  for (const prop of node.properties) {
    if (prop.type !== "Property" || prop.kind !== "init" || prop.computed || prop.method)
      return undefined;
    const name = propertyName(prop.key);

    if (name === undefined) return undefined;

    if (
      prop.value.type === "JSXElement" ||
      prop.value.type === "JSXFragment" ||
      (prop.value.type === "Literal" && prop.value.value === null)
    ) {
      entries.push({ kind: "slot", name, expr: prop.value });
      continue;
    }

    const value = componentValue(prop.value);

    if (value === undefined) return undefined;
    entries.push({ kind: "literal", name, value });
  }

  return entries;
}

/** Read the prop name referenced by `props.foo`, `props["foo"]`, or a destructured prop identifier. */
function propRefName(expr: Expression, options: RenderOptions): string | undefined {
  if (expr.type === "Identifier") {
    if (expr.name === "children") return "children";

    return options.destructuredProps?.get(expr.name);
  }

  if (
    expr.type === "MemberExpression" &&
    expr.object.type === "Identifier" &&
    expr.object.name === (options.propsParam ?? "props")
  ) {
    if (!expr.computed && expr.property.type === "Identifier") return expr.property.name;

    if (
      expr.computed &&
      expr.property.type === "Literal" &&
      Predicate.isString(expr.property.value)
    )
      return expr.property.value;
  }

  return undefined;
}

/**
 * Recognize slot expressions inside a component frame: `{props.children}`,
 * `{props.header === undefined ? (<div />) : props.header}` and `{props.header ?? (<div />)}`.
 */
type SlotExpression =
  | { readonly kind: "slot"; readonly name: string; readonly fallback?: JSXChild }
  | { readonly kind: "textFallback"; readonly value: string | number }
  | { readonly kind: "booleanFallback"; readonly child: JSXChild };

function matchComponentExpression(
  expr: Expression,
  options: RenderOptions,
): SlotExpression | undefined {
  if (options.allowComponentSlots !== true) return undefined;

  // `{props.children}` or `{props.header}` or `{children}` or `{header}`
  const direct = propRefName(expr, options);

  if (direct !== undefined) return { kind: "slot", name: direct };

  // `{props.header === undefined ? <Default /> : props.header}`
  if (
    expr.type === "ConditionalExpression" &&
    expr.test.type === "BinaryExpression" &&
    expr.test.operator === "===" &&
    expr.test.right.type === "Identifier" &&
    expr.test.right.name === "undefined" &&
    (expr.consequent.type === "JSXElement" || expr.consequent.type === "JSXFragment")
  ) {
    const name = propRefName(expr.test.left, options);

    if (name !== undefined && name === propRefName(expr.alternate, options))
      return { kind: "slot", name, fallback: expr.consequent };
  }

  // `{props.header ?? <Default />}` or `{props["Title"] ?? "Hello"}`
  if (expr.type === "LogicalExpression" && expr.operator === "??") {
    const leftName = propRefName(expr.left, options);

    if (leftName !== undefined) {
      if (expr.right.type === "JSXElement" || expr.right.type === "JSXFragment") {
        return { kind: "slot", name: leftName, fallback: expr.right };
      }

      const literal = staticValue(expr.right);

      if (literal !== undefined) return { kind: "textFallback", value: literal };
    }
  }

  // `{(props["Show"] ?? true) && (<div ... />)}`
  if (
    expr.type === "LogicalExpression" &&
    expr.operator === "&&" &&
    (expr.right.type === "JSXElement" || expr.right.type === "JSXFragment") &&
    expr.left.type === "LogicalExpression" &&
    expr.left.operator === "??" &&
    propRefName(expr.left.left, options) !== undefined &&
    expr.left.right.type === "Literal" &&
    Predicate.isBoolean(expr.left.right.value)
  ) {
    return { kind: "booleanFallback", child: expr.right };
  }

  return undefined;
}

function isStyleMarkerElement(child: JSXChild, styleConst: string | undefined): boolean {
  if (
    styleConst === undefined ||
    child.type !== "JSXElement" ||
    child.openingElement.name.type !== "JSXIdentifier" ||
    child.openingElement.name.name !== "style"
  )
    return false;

  const significant = child.children.filter(
    (item) => !(item.type === "JSXText" && jsxText(item.value) === ""),
  );

  return (
    significant.length === 1 &&
    significant[0]?.type === "JSXExpressionContainer" &&
    significant[0].expression.type === "Identifier" &&
    significant[0].expression.name === styleConst
  );
}

const booleanAttributes = new Set([
  "hidden",
  "data-paper-locked",
  "data-draftroom-locked",
  "checked",
  "defaultChecked",
  "selected",
  "disabled",
  "multiple",
  "open",
]);

function attribute(name: string, value: JSXAttribute["value"]): string | null | undefined {
  if (name === "style") {
    if (value?.type !== "JSXExpressionContainer" || value.expression.type !== "ObjectExpression")
      return undefined;
    const css = inlineStyle(value.expression);

    return css === undefined ? undefined : escape(css);
  }

  if (!attributes.has(name)) return undefined;

  if (value === null) return booleanAttributes.has(name) ? "" : undefined;

  if (value.type === "Literal") return escape(decodeJsxEntities(value.value));

  if (value.type !== "JSXExpressionContainer" || value.expression.type === "JSXEmptyExpression")
    return undefined;

  if (
    booleanAttributes.has(name) &&
    value.expression.type === "Literal" &&
    Predicate.isBoolean(value.expression.value)
  )
    return value.expression.value ? "" : null;

  const literal = staticValue(value.expression);

  return literal === undefined ? undefined : escape(String(literal));
}

function render(node: JSXChild, options: RenderOptions): Effect.Effect<string, InvalidJSX> {
  return Effect.gen(function* () {
    if (node.type === "JSXText") return escape(jsxText(node.value));

    if (node.type === "JSXExpressionContainer") {
      if (node.expression.type === "JSXEmptyExpression") return "";

      const matched = matchComponentExpression(node.expression, options);

      if (matched?.kind === "textFallback") return escape(String(matched.value));

      if (matched?.kind === "booleanFallback") return yield* render(matched.child, options);

      if (matched?.kind === "slot")
        return yield* invalid(
          "Give the slot {props." +
            matched.name +
            "} an element of its own, such as <div>{props." +
            matched.name +
            "}</div>",
        );

      const value = staticValue(node.expression);

      if (value === undefined) return yield* invalid("Use literal text and numbers for children");

      return escape(String(value));
    }

    if (node.type === "JSXSpreadChild") return yield* invalid("Spread children are unsupported");

    const children = () =>
      Effect.forEach(
        node.children.filter((child) => !isStyleMarkerElement(child, options.styleConst)),
        (child) => render(child, options),
      );

    if (node.type === "JSXFragment") return (yield* children()).join("");

    const { name, attributes: props } = node.openingElement;

    if (
      options.allowComponents === true &&
      name.type === "JSXIdentifier" &&
      componentTagPattern.test(name.name)
    ) {
      const seen = new Set<string>();
      const component = options.imported.get(name.name) ?? name.name;
      const parts = ["<x-draftroom-instance", ' component-name="', escape(component), '"'];
      const componentProps = new Map<string, ComponentPropValue>();

      const slotEntries: {
        readonly name: string;
        readonly html: string;
        readonly cleared?: true;
      }[] = [];

      const seenSlotNames = new Set<string>();

      const addSlotProp = (slotName: string, expr: Expression) =>
        Effect.gen(function* () {
          const lower = slotName.toLowerCase();

          if (seenSlotNames.has(lower))
            return yield* invalid("Duplicate slot on component instance: " + slotName);
          seenSlotNames.add(lower);

          if (expr.type === "Literal" && expr.value === null) {
            slotEntries.push({ name: slotName, html: "", cleared: true });

            return undefined;
          }

          if (expr.type === "JSXElement" || expr.type === "JSXFragment") {
            const rendered = yield* render(expr, options);
            slotEntries.push({ name: slotName, html: rendered });

            return undefined;
          }

          return yield* invalid("Use JSX markup or null for component slot props");
        });

      for (const prop of props) {
        if (prop.type === "JSXSpreadAttribute") {
          const entries = spreadProps(prop.argument);

          if (entries === undefined)
            return yield* invalid("Spread only an object of literal or JSX component props");

          for (const entry of entries) {
            if (componentProps.has(entry.name) || seenSlotNames.has(entry.name.toLowerCase()))
              return yield* invalid("Duplicate attribute on component instance");

            if (entry.kind === "slot") {
              yield* addSlotProp(entry.name, entry.expr);
            } else {
              componentProps.set(entry.name, entry.value);
            }
          }

          continue;
        }

        if (prop.name.type !== "JSXIdentifier") return yield* invalid("Use explicit attributes");
        const key = prop.name.name;

        if (seen.has(key) || componentProps.has(key) || seenSlotNames.has(key.toLowerCase()))
          return yield* invalid("Duplicate attribute on component instance");
        seen.add(key);

        if (key === "dangerouslySetInnerHTML" || eventHandlerPattern.test(key))
          return yield* invalid("Unsupported attribute on component instance");

        if (instanceLayerAttributes.has(key)) {
          const text = attribute(key, prop.value);

          if (text === undefined)
            return yield* invalid("Use supported attributes and literal inline styles");

          if (text !== null) parts.push(" ", key, '="', text, '"');
          continue;
        }

        if (
          prop.value?.type === "JSXExpressionContainer" &&
          prop.value.expression.type !== "JSXEmptyExpression" &&
          (prop.value.expression.type === "JSXElement" ||
            prop.value.expression.type === "JSXFragment" ||
            (prop.value.expression.type === "Literal" && prop.value.expression.value === null))
        ) {
          yield* addSlotProp(key, prop.value.expression);
          continue;
        }

        const propVal = componentPropValue(prop.value);

        if (propVal === undefined)
          return yield* invalid(
            "Use literal string, number, boolean, or JSX values for component props",
          );
        componentProps.set(key, propVal);
      }

      const significantChildren = node.children.filter(
        (child) => !(child.type === "JSXText" && jsxText(child.value) === ""),
      );

      if (significantChildren.length > 0) {
        if (seenSlotNames.has("children"))
          return yield* invalid("Duplicate children slot on component instance");
        seenSlotNames.add("children");

        if (
          significantChildren.length === 1 &&
          significantChildren[0]?.type === "JSXExpressionContainer" &&
          significantChildren[0].expression.type === "Literal" &&
          significantChildren[0].expression.value === null
        ) {
          slotEntries.push({ name: "children", html: "", cleared: true });
        } else {
          const renderedChildren = (yield* Effect.forEach(significantChildren, (child) =>
            render(child, options),
          )).join("");

          slotEntries.push({ name: "children", html: renderedChildren });
        }
      }

      if (componentProps.size > 0) {
        const json = JSON.stringify(Object.fromEntries(componentProps));
        parts.push(' data-props="', escape(json), '"');
      }

      parts.push(">");

      for (const entry of slotEntries) {
        parts.push(
          '<x-draftroom-slot name="',
          escape(entry.name),
          '"',
          entry.cleared === true ? ' cleared="true"' : "",
          ">",
          entry.html,
          "</x-draftroom-slot>",
        );
      }

      parts.push("</x-draftroom-instance>");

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

        if (text === undefined || text === null)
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

      if (text === null) continue;
      const htmlKey = reactAttributes.get(key) ?? key;
      parts.push(" ", htmlKey, '="', text, '"');
    }

    if (classCss !== undefined || inlineCss !== undefined) {
      const mergedParts: string[] = [];

      if (classCss !== undefined) {
        for (const [prop, val] of classCss) mergedParts.push(escape(prop + ":" + val));
      }

      if (inlineCss !== undefined && inlineCss !== "") mergedParts.push(inlineCss);

      if (mergedParts.length > 0) parts.push(' style="', mergedParts.join(";"), '"');
    }

    if (voidTags.has(tag)) {
      if (node.children.length > 0) return yield* invalid("Void elements cannot have children");

      return parts.join("") + ">";
    }

    // Detect component content slot expression inside this element (`{props.children}`, `{props.header ?? <Default />}`).
    const significantElementChildren = node.children.filter(
      (child) =>
        !(child.type === "JSXText" && jsxText(child.value) === "") &&
        !isStyleMarkerElement(child, options.styleConst),
    );

    if (
      options.allowComponentSlots === true &&
      significantElementChildren.length === 1 &&
      significantElementChildren[0]?.type === "JSXExpressionContainer" &&
      significantElementChildren[0].expression.type !== "JSXEmptyExpression"
    ) {
      const slotExpr = matchComponentExpression(significantElementChildren[0].expression, options);

      if (slotExpr?.kind === "slot") {
        if (!seen.has("data-content-slot"))
          parts.push(' data-content-slot="', escape(slotExpr.name), '"');
        parts.push(">");

        const fallbackHtml =
          slotExpr.fallback === undefined ? "" : yield* render(slotExpr.fallback, options);

        return parts.join("") + fallbackHtml + "</" + tag + ">";
      }
    }

    parts.push(">");

    return parts.join("") + (yield* children()).join("") + "</" + tag + ">";
  });
}

type ExtractedRoot = {
  readonly expression: Expression;
  readonly isComponentModule: boolean;
  readonly propsParam?: string | undefined;
  readonly destructuredProps?: ReadonlyMap<string, string> | undefined;
  readonly styleConst?: string | undefined;
};

type ComponentParamInfo = {
  readonly propsParam?: string;
  readonly destructuredProps?: ReadonlyMap<string, string>;
};

function readComponentParams(params: OxcFunction["params"]): ComponentParamInfo {
  const first = params[0];

  if (first === undefined) return {};
  const target = first.type === "AssignmentPattern" ? first.left : first;

  if (target.type === "Identifier") {
    return { propsParam: target.name };
  }

  if (target.type === "ObjectPattern") {
    const map = new Map<string, string>();

    for (const prop of target.properties) {
      if (prop.type !== "Property") continue;

      const keyName =
        prop.key.type === "Identifier"
          ? prop.key.name
          : prop.key.type === "Literal" && Predicate.isString(prop.key.value)
            ? prop.key.value
            : undefined;

      const localName =
        prop.value.type === "Identifier"
          ? prop.value.name
          : prop.value.type === "AssignmentPattern" && prop.value.left.type === "Identifier"
            ? prop.value.left.name
            : undefined;

      if (keyName !== undefined && localName !== undefined) map.set(localName, keyName);
    }

    return { destructuredProps: map };
  }

  return {};
}

function extractRootExpression(
  body: readonly Statement[],
  allowComponentSlots: boolean,
): ExtractedRoot | undefined {
  const [first] = body;

  if (body.length === 1 && first?.type === "ExpressionStatement") {
    return { expression: first.expression, isComponentModule: false };
  }

  // Accept Draftroom's copied component wrapper (`export default function () { return ...; }`)
  // and full component modules (`export type ...; export default function Name(props) { ... } const styles = ...;`).
  const defaultExport = body.find((stmt) => stmt.type === "ExportDefaultDeclaration");

  if (defaultExport?.type !== "ExportDefaultDeclaration") return undefined;

  let styleConst: string | undefined;

  for (const stmt of body) {
    if (stmt === defaultExport || stmt.type === "ImportDeclaration") continue;

    if (!allowComponentSlots) return undefined;

    if (
      stmt.type === "TSTypeAliasDeclaration" ||
      stmt.type === "TSInterfaceDeclaration" ||
      (stmt.type === "ExportNamedDeclaration" &&
        (stmt.declaration?.type === "TSTypeAliasDeclaration" ||
          stmt.declaration?.type === "TSInterfaceDeclaration"))
    )
      continue;

    if (
      stmt.type === "VariableDeclaration" &&
      stmt.declarations.length === 1 &&
      stmt.declarations[0]?.id.type === "Identifier" &&
      stmt.declarations[0].init?.type === "Literal" &&
      Predicate.isString(stmt.declarations[0].init.value)
    ) {
      styleConst = stmt.declarations[0].id.name;
      continue;
    }

    return undefined;
  }

  const decl = defaultExport.declaration;

  if (decl.type !== "FunctionDeclaration" || decl.body === null) return undefined;

  if (!allowComponentSlots && decl.body.body.length !== 1) return undefined;

  // Component modules may contain `if (...) return (...);` variant guards before the final default return.
  const finalStmt = decl.body.body.at(-1);

  if (finalStmt?.type !== "ReturnStatement" || finalStmt.argument === null) return undefined;

  if (
    !decl.body.body
      .slice(0, -1)
      .every((stmt) => stmt.type === "IfStatement" && stmt.consequent.type === "ReturnStatement")
  )
    return undefined;

  const params = readComponentParams(decl.params);

  return {
    expression: finalStmt.argument,
    isComponentModule: true,
    ...params,
    styleConst,
  };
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
  const unsafe = jsxNestingProblem(source, options);

  if (unsafe !== undefined) return yield* invalid(unsafe);

  const body = yield* Effect.try({
    try: () => {
      const filename = options.allowComponentSlots === true ? "branch.tsx" : "branch.jsx";
      const parsed = parseSync(filename, source, { preserveParens: false });

      return parsed.errors.length === 0 ? parsed.program.body : [];
    },
    catch: () => invalid("Could not parse JSX"),
  });

  const extracted = extractRootExpression(body, options.allowComponentSlots === true);

  if (
    extracted === undefined ||
    (extracted.expression.type !== "JSXElement" && extracted.expression.type !== "JSXFragment")
  )
    return yield* invalid("Expected one JSX element or fragment");

  const html = yield* render(extracted.expression, {
    ...options,
    imported: importedNames(body),
    propsParam: extracted.propsParam,
    destructuredProps: extracted.destructuredProps,
    styleConst: extracted.styleConst,
  });

  if (html.trim() === "") return yield* invalid("Expected non-empty JSX");

  // Only copied code wraps its markup in a component.
  const marked = extracted.isComponentModule ? codeMarker + html : html;

  return /\bclassName\s*=/.test(source) ? markReset(marked) : marked;
});
