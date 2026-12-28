import {
  initialWebSnapshotStyle,
  type WebSnapshotOmission,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { cleanCss } from "./clean-css.ts";
import { round } from "./geometry.ts";

/** A page reads the same few styles again and again, so equal ones share an object. */
export type StyleCache = Map<string, WebSnapshotStyle>;

type StyleName = keyof WebSnapshotStyle;

const always = [
  "display",
  "position",
  "opacity",
  "alignSelf",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "backgroundColor",
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomRightRadius",
  "borderBottomLeftRadius",
  "boxShadow",
  "filter",
  "backdropFilter",
  "mixBlendMode",
  "overflow",
  "overflowX",
  "overflowY",
  "color",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "textAlign",
  "textTransform",
  "textDecorationLine",
  "textOverflow",
  "whiteSpace",
  "webkitTextFillColor",
  "minWidth",
  "maxWidth",
  "minHeight",
  "maxHeight",
] as const;

const flexItem = ["flexGrow"] as const;

const stack = [
  "alignItems",
  "justifyContent",
  "alignContent",
  "rowGap",
  "columnGap",
  "flexDirection",
  "flexWrap",
] as const;

const gridBox = [
  "gridTemplateColumns",
  "gridTemplateRows",
  "gridAutoFlow",
  "gridAutoColumns",
  "gridAutoRows",
] as const;

const gridItem = ["gridColumnStart", "gridColumnEnd", "gridRowStart", "gridRowEnd"] as const;

const picture = [
  "backgroundImage",
  "backgroundSize",
  "backgroundPosition",
  "backgroundRepeat",
  "backgroundClip",
] as const;

const edges = [
  ["borderTopWidth", "borderTopStyle", "borderTopColor"],
  ["borderRightWidth", "borderRightStyle", "borderRightColor"],
  ["borderBottomWidth", "borderBottomStyle", "borderBottomColor"],
  ["borderLeftWidth", "borderLeftStyle", "borderLeftColor"],
] as const;

/** Names and initial values of the styles that a layer shows only when they were changed. */
const optional: readonly (readonly [StyleName, string, readonly string[]])[] = [
  ["textWrap", "text-wrap", ["wrap"]],
  ["wordBreak", "word-break", ["normal"]],
  ["overflowWrap", "overflow-wrap", ["normal"]],
  ["verticalAlign", "vertical-align", ["baseline"]],
  ["fontOpticalSizing", "font-optical-sizing", ["auto"]],
  ["fontVariationSettings", "font-variation-settings", ["normal"]],
  ["fontFeatureSettings", "font-feature-settings", ["normal"]],
  ["fontVariantLigatures", "font-variant-ligatures", ["normal"]],
  ["fontVariantNumeric", "font-variant-numeric", ["normal"]],
  ["fontVariantCaps", "font-variant-caps", ["normal"]],
  ["paintOrder", "paint-order", ["normal"]],
  ["zIndex", "z-index", ["auto"]],
  ["float", "float", ["none"]],
  ["direction", "direction", ["ltr"]],
  ["writingMode", "writing-mode", ["horizontal-tb"]],
  ["textOrientation", "text-orientation", ["mixed"]],
  ["textIndent", "text-indent", ["0px"]],
  ["textShadow", "text-shadow", ["none"]],
  ["wordSpacing", "word-spacing", ["0px"]],
  ["clipPath", "clip-path", ["none"]],
  ["maskImage", "mask-image", ["none"]],
  ["lineClamp", "-webkit-line-clamp", ["none"]],
  ["objectFit", "object-fit", ["fill"]],
  ["accentColor", "accent-color", ["auto"]],
  ["appearance", "appearance", ["none"]],
  ["borderCollapse", "border-collapse", ["separate"]],
  ["backgroundBlendMode", "background-blend-mode", ["normal"]],
];

const outline = [
  ["outlineWidth", "outline-width"],
  ["outlineColor", "outline-color"],
  ["outlineOffset", "outline-offset"],
] as const;

const decoration = [
  ["textDecorationColor", "text-decoration-color"],
  ["textDecorationStyle", "text-decoration-style"],
  ["textDecorationThickness", "text-decoration-thickness"],
  ["textUnderlineOffset", "text-underline-offset"],
] as const;

const pixels = /(-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)px/g;

/** Values the schema refuses are longer than any style that a layer can show. */
const longestValue = 4_096;

export type StyleInput = {
  readonly style: CSSStyleDeclaration;
  /** Style of the parent, which decides whether the values for flex and grid items count. */
  readonly parentDisplay: string;
  readonly scale: number;
  /** Background list after its pictures were replaced. */
  readonly backgroundImage: string;
  /** Values that the computed style does not tell. */
  readonly extra?: Partial<WebSnapshotStyle> | undefined;
  /** Kinds of content that were taken out. */
  readonly omissions: Set<WebSnapshotOmission>;
};

/** A name of a grid line or area can be any word of the page. */
const withoutLineNames = (value: string) => value.replace(/\[[^\]]*\]\s?/g, "").trim() || "none";

const gridLine = /^(?:auto|-?\d+|span \d+)$/;

/** Take addresses and names out of a value. This is the only way for a style into the copy. */
function cleanValue(name: StyleName, raw: string, omissions: Set<WebSnapshotOmission>): string {
  if (name.startsWith("gridTemplate")) return withoutLineNames(raw);

  if (/^grid(?:Column|Row)(?:Start|End)$/.test(name)) return gridLine.test(raw) ? raw : "auto";

  // Most values are colors, and reading them all again takes as long as the rest of a copy.
  if (name === "backgroundImage" || !/url\(|image|src\(|\\/i.test(raw)) return raw;
  const { css, omissions: found } = cleanCss(raw);

  for (const label of found) omissions.add(label);

  return css;
}

/** Read the styles that can matter for this element. Every read costs time on a large page. */
export function readStyle(
  { style, parentDisplay, scale, backgroundImage, extra, omissions }: StyleInput,
  cache: StyleCache,
): WebSnapshotStyle {
  const values: { -readonly [Name in StyleName]?: string } = {};
  let key = "";

  const put = (name: StyleName, written: string) => {
    if (written.length > longestValue) return;
    const raw = cleanValue(name, written, omissions);

    const value =
      scale === 1 || name === "fontFamily" || !raw.includes("px")
        ? raw
        : raw.replace(pixels, (_full, size: string) => String(round(Number(size) * scale)) + "px");

    if (value === initialWebSnapshotStyle[name]) return;
    values[name] = value;
    key += name + ":" + value + ";";
  };

  for (const name of always) put(name, style[name]);
  const { display } = style;

  if (parentDisplay.includes("flex")) for (const name of flexItem) put(name, style[name]);

  if (parentDisplay.includes("grid")) for (const name of gridItem) put(name, style[name]);

  if (display.includes("flex") || display.includes("grid")) {
    for (const name of stack) put(name, style[name]);

    if (display.includes("grid")) for (const name of gridBox) put(name, style[name]);
  }

  if (backgroundImage !== "none" && backgroundImage !== "")
    for (const name of picture)
      put(name, name === "backgroundImage" ? backgroundImage : style[name]);

  for (const [width, kind, color] of edges) {
    if (style[width] === "0px") continue;
    put(width, style[width]);
    put(kind, style[kind]);
    put(color, style[color]);
  }

  if (style.webkitTextStrokeWidth !== "0px") {
    put("webkitTextStrokeWidth", style.webkitTextStrokeWidth);
    put("webkitTextStrokeColor", style.webkitTextStrokeColor);
  }

  for (const [name, property, initial] of optional) {
    const value = style.getPropertyValue(property);

    if (value !== "" && !initial.includes(value)) put(name, value);
  }

  if (style.outlineStyle !== "none") {
    put("outlineStyle", style.outlineStyle);

    for (const [name, property] of outline) put(name, style.getPropertyValue(property));
  }

  if (style.textDecorationLine !== "none")
    for (const [name, property] of decoration) put(name, style.getPropertyValue(property));

  if (extra !== undefined)
    for (const [name, value] of Object.entries(extra)) {
      if (value.length > longestValue) continue;
      Object.assign(values, { [name]: value });
      key += name + ":" + value + ";";
    }

  const known = cache.get(key);

  if (known !== undefined) return known;
  const read = { ...initialWebSnapshotStyle, ...values };
  cache.set(key, read);

  return read;
}

const sides = ["Top", "Right", "Bottom", "Left"] as const;

/**
 * All that a copy says about the look of a place for typing or choosing. Any other property is left
 * out.
 */
const typedNames: readonly StyleName[] = [
  "display",
  "position",
  "alignSelf",
  "backgroundColor",
  ...sides.flatMap(
    (side) =>
      [`padding${side}`, `border${side}Width`, `border${side}Style`, `border${side}Color`] as const,
  ),
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomRightRadius",
  "borderBottomLeftRadius",
  "overflow",
  "overflowX",
  "overflowY",
  "color",
  "webkitTextFillColor",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "textAlign",
  "whiteSpace",
  "minWidth",
  "maxWidth",
  "minHeight",
  "maxHeight",
  "float",
  "direction",
  ...flexItem,
  ...stack,
  ...gridBox,
  ...gridItem,
];

/** Numbers, colors and words of CSS. A string or an address needs other characters. */
const plainValue = /^[\w\s.,%#()/+-]{0,400}$/;

/** Style of an element in which a person types or chooses, without anything but its layout. */
export function typedStyle(style: WebSnapshotStyle, fontFamily: string): WebSnapshotStyle {
  const values = Object.fromEntries(
    typedNames.flatMap((name) => {
      const value = style[name];

      return value !== undefined && plainValue.test(value) ? [[name, value] as const] : [];
    }),
  );

  return { ...initialWebSnapshotStyle, ...values, fontFamily };
}

const authoredNames = [
  ["authoredWidth", "width"],
  ["authoredHeight", "height"],
  ["authoredLeft", "left"],
  ["authoredRight", "right"],
  ["authoredTop", "top"],
  ["authoredBottom", "bottom"],
] as const;

/**
 * Sizes and places that the page gives in percent. The browser resolved the cascade already, so no
 * rule is matched again. Without this API a layer keeps its measured pixels.
 */
export function readAuthored(
  element: Element,
  positioned: boolean,
): Partial<WebSnapshotStyle> | undefined {
  if (!("computedStyleMap" in Element.prototype)) return undefined;
  const map = Element.prototype.computedStyleMap.call(element);

  const found = authoredNames.flatMap(([name, property]) => {
    if (!positioned && property !== "width" && property !== "height") return [];
    const value = map.get(property)?.toString() ?? "";

    return value.includes("%") && value.length < 200 ? [[name, value] as const] : [];
  });

  return found.length === 0 ? undefined : Object.fromEntries(found);
}
