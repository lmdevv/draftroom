import { Predicate } from "effect";
import type { Expression, ObjectExpression, PropertyKey } from "oxc-parser";
import { cssDeclaration } from "@draftroom/core";

const camelCase = /^(?:[a-z]|(?:Webkit|Moz|Ms|O)[A-Z])[a-zA-Z]*$/;

const kebabCase = /^(?:-(?:webkit|moz|ms|o)-)?[a-z]+(?:-[a-z]+)*$/;

export function propertyName(key: PropertyKey) {
  if (key.type === "Identifier") return key.name;

  if (key.type === "Literal" && Predicate.isString(key.value)) return key.value;

  return undefined;
}

export function staticValue(node: Expression): string | number | undefined {
  if (node.type === "Literal") {
    if (Predicate.isString(node.value)) return node.value;

    if (Predicate.isNumber(node.value) && Number.isFinite(node.value)) return node.value;
  }

  if (
    node.type === "UnaryExpression" &&
    node.operator === "-" &&
    node.argument.type === "Literal" &&
    Predicate.isNumber(node.argument.value) &&
    Number.isFinite(node.argument.value)
  )
    return -node.argument.value;

  if (node.type === "TemplateLiteral" && node.expressions.length === 0)
    return node.quasis[0]?.value.cooked ?? undefined;

  return undefined;
}

/** Reject the entire style if a property needs evaluation or overlaps an earlier CSS name. */
export function inlineStyle(node: ObjectExpression): string | undefined {
  const css = new Map<string, string>();

  for (const prop of node.properties) {
    if (
      prop.type !== "Property" ||
      prop.kind !== "init" ||
      prop.shorthand ||
      prop.method ||
      prop.computed
    )
      return undefined;

    const name = propertyName(prop.key);

    if (
      name === undefined ||
      name === "prototype" ||
      Object.hasOwn(Object.prototype, name) ||
      (!camelCase.test(name) && !kebabCase.test(name))
    )
      return undefined;
    const raw = staticValue(prop.value);

    if (raw === undefined) return undefined;
    const [property, value] = cssDeclaration(name, raw);

    // An embedded bitmap can contain a MIME parameter, but never a second declaration.
    if (
      css.has(property) ||
      value.replace(/data:image\/(?:png|jpeg|webp);base64,/g, "").includes(";")
    )
      return undefined;

    css.set(property, property + ":" + value);
  }

  return [...css.values()].join(";");
}
