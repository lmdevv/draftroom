import { Option, Schema } from "effect";
import {
  splitTopLevel,
  assignNumber,
  assignTokenValues,
  numberProperties,
  themeTokenCssPrefix,
  tokenBindingKind,
  tokenBindingProperties,
  type DesignFile,
  type Layer,
  type NumberProperty,
  type TokenBindingProperty,
} from "@draftroom/core";
import { layerVariable } from "./code-variables.ts";
import { variablesAttribute } from "./html-tags.ts";

type Declared = ReadonlyMap<string, string>;

const declarations = Schema.fromJsonString(
  Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
);

const undeclared: Declared = new Map();

/** Declarations that still name their variables, as the import saved them on an element. */
export function declaredVariables(element: Element): Declared {
  const text = element.getAttribute(variablesAttribute);

  if (text === null) return undeclared;
  const saved = Schema.decodeOption(declarations)(text);

  return new Map(Option.getOrElse(saved, () => []));
}

const cornerOrder = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;

type Corner = (typeof cornerOrder)[number];

const cornerCss = {
  topLeft: "border-top-left-radius",
  topRight: "border-top-right-radius",
  bottomRight: "border-bottom-right-radius",
  bottomLeft: "border-bottom-left-radius",
} as const satisfies Record<Corner, string>;

function cornerOf(css: Declared, corner: Corner): string | undefined {
  const all = splitTopLevel(css.get("border-radius") ?? "", " ");

  return css.get(cornerCss[corner]) ?? all?.[cornerOrder.indexOf(corner)];
}

function gapOf(css: Declared, direction: "row" | "column"): string | undefined {
  return css.get(direction + "-gap") ?? css.get("gap");
}

const simpleCss = {
  opacity: "opacity",
  radius: "border-radius",
  width: "width",
  height: "height",
  minWidth: "min-width",
  maxWidth: "max-width",
  fontFamily: "font-family",
  fontWeight: "font-weight",
  fontSize: "font-size",
  lineHeight: "line-height",
  letterSpacing: "letter-spacing",
} as const;

/** The variable that pasted code names for one property of a layer. */
function declaredValue(
  css: Declared,
  layer: Layer,
  property: TokenBindingProperty | NumberProperty,
): string | undefined {
  // The gap between lines runs across the direction of the layout.
  const down = layer.layout?.direction === "column";

  switch (property) {
    case "fillOpacity":
      return [
        css.get(layer.kind === "Text" ? "color" : "background-color"),
        css.get("background-image"),
        css.get("background"),
      ]
        .map((value) => /var\(--opacity-[\w-]+,\s*[\d.]+%\)/.exec(value ?? "")?.[0])
        .find((value) => value !== undefined);
    case "topLeft":
    case "topRight":
    case "bottomRight":
    case "bottomLeft":
      return cornerOf(css, property);
    case "padding":
      return css.get("padding") ?? css.get("padding-top");
    case "gap":
      return gapOf(css, down ? "row" : "column");
    case "lineGap":
      return gapOf(css, down ? "column" : "row");
    case "opacity":
    case "radius":
    case "width":
    case "height":
    case "minWidth":
    case "maxWidth":
    case "fontFamily":
    case "fontWeight":
    case "fontSize":
    case "lineHeight":
    case "letterSpacing":
      return css.get(simpleCss[property]);
  }

  return property satisfies never;
}

/** Tailwind classes hold no spaces after commas and only single quotes. */
const plain = (css: string) => css.replaceAll(/\s*,\s*/g, ",").replaceAll("'", '"');

/**
 * Link a pasted layer to the tokens that its code names, when the file has them. A token links only
 * if it stands for the pasted value in one of the themes, so pasting never changes how code looks.
 */
export function linkVariables(layer: Layer, css: Declared, file: DesignFile): Layer {
  if (css.size === 0) return layer;
  let linked = layer;

  for (const property of tokenBindingProperties) {
    const declared = declaredValue(css, linked, property);

    if (declared === undefined) continue;
    const prefix = "var(--" + themeTokenCssPrefix[tokenBindingKind[property]] + "-";

    const token = file.themeTokens?.find(
      ({ id, kind }) =>
        kind === tokenBindingKind[property] && declared.startsWith(prefix + id + ","),
    );

    if (token === undefined) continue;

    for (const value of [token.value, ...(token.overrides ?? []).map((entry) => entry.value)]) {
      const valued = assignTokenValues(linked, new Map([[property, value]]));

      if (valued === undefined) continue;

      const next = { ...valued, tokenBindings: { ...valued.tokenBindings, [property]: token.id } };

      if (plain(layerVariable(next, property) ?? "") !== plain(declared)) continue;
      linked = next;
      break;
    }
  }

  for (const property of numberProperties) {
    const declared = declaredValue(css, linked, property);

    const variable = file.numberVariables?.find(
      ({ id }) => declared?.startsWith("var(--number-" + id + ",") === true,
    );

    if (declared === undefined || variable === undefined) continue;

    const values = [variable.value, ...(variable.overrides ?? []).map((entry) => entry.value)];

    for (const value of values) {
      const valued = assignNumber(linked, property, value);

      const next = {
        ...valued,
        numberBindings: { ...valued.numberBindings, [property]: variable.id },
      };

      if (plain(layerVariable(next, property) ?? "") !== plain(declared)) continue;
      linked = next;
      break;
    }
  }

  return linked;
}
