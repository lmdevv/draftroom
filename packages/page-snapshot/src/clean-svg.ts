import { isRasterDataUrl, maxWebSnapshotSvgChars, type WebSnapshotOmission } from "@draftroom/core";
import { cleanCss, isScriptUrl, nestsColorMixes } from "./clean-css.ts";
import { isLightDrawing } from "./drawing-work.ts";
import { alphaOf, faintest } from "./visibility-values.ts";

/** Namespace of SVG elements. */
export const svgNamespace = "http://www.w3.org/2000/svg";

/** SVG elements that only draw. Everything else, whatever its prefix, is dropped. */
const drawingElements = new Set([
  "svg",
  "g",
  "defs",
  "symbol",
  "use",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "image",
  "text",
  "tspan",
  "textPath",
  "linearGradient",
  "radialGradient",
  "stop",
  "pattern",
  "clipPath",
  "mask",
  "marker",
  "style",
  "filter",
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feDistantLight",
  "feDropShadow",
  "feFlood",
  "feFuncA",
  "feFuncB",
  "feFuncG",
  "feFuncR",
  "feGaussianBlur",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
  "feTurbulence",
]);

/** Parts without any effect on the picture. They go without a word. */
const silentElements = new Set(["title", "desc", "metadata", "switch", "view"]);

const textElements = new Set(["text", "tspan", "textPath", "style"]);

const attributes = new Set(
  (
    "xmlns id class style href version viewBox preserveAspectRatio width height x y x1 y1 x2 y2 cx cy " +
    "r rx ry fx fy fr d points transform offset pathLength dx dy rotate textLength lengthAdjust " +
    "startOffset method spacing side gradientUnits gradientTransform spreadMethod patternUnits " +
    "patternContentUnits patternTransform clipPathUnits maskUnits maskContentUnits markerUnits " +
    "markerWidth markerHeight refX refY orient filterUnits primitiveUnits in in2 result mode operator " +
    "k1 k2 k3 k4 stdDeviation type values tableValues slope intercept amplitude exponent scale " +
    "xChannelSelector yChannelSelector baseFrequency numOctaves seed stitchTiles radius edgeMode " +
    "kernelMatrix order divisor bias targetX targetY preserveAlpha surfaceScale diffuseConstant " +
    "specularConstant specularExponent azimuth elevation pointsAtX pointsAtY pointsAtZ z " +
    "limitingConeAngle fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap " +
    "stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity color display " +
    "visibility overflow clip-path clip-rule mask filter flood-color flood-opacity lighting-color " +
    "stop-color stop-opacity marker marker-start marker-mid marker-end paint-order vector-effect " +
    "shape-rendering mix-blend-mode isolation font-family font-size font-style font-weight " +
    "font-variant letter-spacing word-spacing text-anchor text-decoration dominant-baseline " +
    "alignment-baseline baseline-shift writing-mode"
  ).split(" "),
);

const elementNode = 1;

const textNode = 3;

function isElement(node: Node): node is Element {
  return node.nodeType === elementNode;
}

/** Value that an element sets itself, in an attribute or in its own style. */
function ownValue(element: Element, name: string): string {
  const style = element.getAttribute("style") ?? "";
  const written = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;!]+)`, "i").exec(style)?.[1];

  return (written ?? element.getAttribute(name) ?? "").trim();
}

/** Whether an element hides a text by itself. Rules of a style sheet are not looked at. */
function hidesText(element: Element): boolean {
  const isFaint = (name: string) => {
    const value = Number.parseFloat(ownValue(element, name));

    return Number.isFinite(value) && value < faintest;
  };

  const isEmpty = (name: string) =>
    ownValue(element, name) === "none" || alphaOf(ownValue(element, name) || "black") < faintest;

  return (
    isFaint("opacity") ||
    ownValue(element, "display") === "none" ||
    ownValue(element, "visibility") === "hidden" ||
    (textElements.has(element.localName) &&
      (isFaint("fill-opacity") || isEmpty("fill")) &&
      (ownValue(element, "stroke") === "" || isEmpty("stroke")))
  );
}

/** A drawing inside the style of a drawing would have to be cleaned again and again. */
const withoutDrawing = () => undefined;

/** What a copy of a page adds to the cleaning. */
export type PageDrawing = {
  /** Replaces what a person typed. */
  readonly hide: (text: string) => string;
};

/**
 * Rebuild a drawing from the elements and attributes that only draw. The result is a new document,
 * so nothing unknown can slip through, and it loads and runs nothing.
 *
 * @param page - Given for a page of a visitor. Text that nobody sees is left out then.
 * @returns Nothing when the markup is not a drawing, is too long or would take too long to draw.
 */
export function cleanSvg(
  markup: string,
  omissions: Set<WebSnapshotOmission>,
  page?: PageDrawing,
): string | undefined {
  // Entities could multiply the markup or hide what it holds.
  if (
    markup.length > maxWebSnapshotSvgChars ||
    /<!ENTITY/i.test(markup) ||
    nestsColorMixes(markup)
  ) {
    omissions.add("oversized SVG elements");

    return undefined;
  }

  const parsed = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;

  if (parsed.namespaceURI !== svgNamespace || parsed.localName !== "svg") return undefined;
  const output = document.implementation.createDocument(svgNamespace, "svg", null);
  const waiting: [Element, Element][] = [[parsed, output.documentElement]];

  for (let entry = waiting.pop(); entry !== undefined; entry = waiting.pop()) {
    const [from, to] = entry;

    for (const attribute of Array.from(from.attributes)) {
      const name = attribute.localName;
      const value = attribute.value.trim();

      if (/^on/i.test(name)) omissions.add("scripts");

      if (!attributes.has(name) || name === "xmlns") continue;

      if (name === "href") {
        if (value.startsWith("#") || isRasterDataUrl(value)) to.setAttribute("href", value);
        else if (value !== "") omissions.add(isScriptUrl(value) ? "scripts" : "external assets");
        continue;
      }

      if (!value.includes("(") && !value.includes("\\") && name !== "style") {
        to.setAttribute(name, value);
        continue;
      }

      const cleaned = cleanCss(value, withoutDrawing);

      for (const label of cleaned.omissions) omissions.add(label);
      to.setAttribute(name, cleaned.css.trim());
    }

    for (const child of Array.from(from.childNodes)) {
      if (child.nodeType === textNode && textElements.has(from.localName)) {
        const text = child.nodeValue ?? "";

        if (from.localName !== "style") {
          to.append(output.createTextNode(page === undefined ? text : page.hide(text)));
          continue;
        }

        const cleaned = cleanCss(text, withoutDrawing);

        for (const label of cleaned.omissions) omissions.add(label);
        to.append(output.createTextNode(cleaned.css));
      }

      if (!isElement(child)) continue;

      if (child.namespaceURI !== svgNamespace || !drawingElements.has(child.localName)) {
        if (child.localName.toLowerCase() === "script") omissions.add("scripts");
        else if (child.namespaceURI !== svgNamespace || !silentElements.has(child.localName))
          omissions.add("unsupported SVG elements");
        continue;
      }

      if (page !== undefined && hidesText(child)) continue;
      const copy = output.createElementNS(svgNamespace, child.localName);
      to.append(copy);
      waiting.push([child, copy]);
    }
  }

  if (!isLightDrawing(output)) {
    omissions.add("oversized SVG elements");

    return undefined;
  }

  return new XMLSerializer().serializeToString(output.documentElement);
}
