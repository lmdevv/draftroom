import { Effect, Match, Predicate, Schema } from "effect";
import {
  encodeWebSnapshot,
  forbiddenWebSnapshotTags,
  maxWebSnapshotDepth,
  maxWebSnapshotImageChars,
  maxWebSnapshotNodes,
  maxWebSnapshotOmissions,
  maxWebSnapshotSvgChars,
  maxWebSnapshotTextChars,
  maxWebSnapshotTitleChars,
  maxWebSnapshotTotalImageChars,
  SafeUrl,
  stripTrackingParams,
  webSnapshotClipboardVersion,
  type WebSnapshotDocument,
  type WebSnapshotElementNode,
  type WebSnapshotExternalImage,
  type WebSnapshotImage,
  type WebSnapshotMode,
  type WebSnapshotNode,
  type WebSnapshotRect,
  type WebSnapshotStyle,
} from "@draftroom/core";

/** Attribute marking the extension's own Shadow DOM host so capture and hit-testing ignore it. */
export const snapshotUiAttribute = "data-draftroom-snapshot-ui";

/** Minimal bounding rectangle read from `getBoundingClientRect()`. */
export type CaptureDomRect = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
};

/** Minimal CSS declaration surface read from `getComputedStyle()` and inline styles. */
export type CaptureStyleDeclaration = {
  readonly display: string;
  readonly position: string;
  readonly visibility: string;
  readonly opacity: string;
  readonly flexDirection: string;
  readonly flexWrap: string;
  readonly flexGrow: string;
  readonly alignItems: string;
  readonly alignSelf: string;
  readonly alignContent: string;
  readonly justifyContent: string;
  readonly rowGap: string;
  readonly columnGap: string;
  readonly gridTemplateColumns: string;
  readonly gridTemplateRows: string;
  readonly gridAutoFlow: string;
  readonly gridAutoColumns: string;
  readonly gridAutoRows: string;
  readonly gridColumnStart: string;
  readonly gridColumnEnd: string;
  readonly gridRowStart: string;
  readonly gridRowEnd: string;
  readonly paddingTop: string;
  readonly paddingRight: string;
  readonly paddingBottom: string;
  readonly paddingLeft: string;
  readonly minWidth: string;
  readonly maxWidth: string;
  readonly minHeight: string;
  readonly maxHeight: string;
  readonly backgroundColor: string;
  readonly backgroundImage: string;
  readonly backgroundBlendMode: string;
  readonly backgroundSize: string;
  readonly backgroundPosition: string;
  readonly backgroundRepeat: string;
  readonly backgroundClip: string;
  readonly borderTopWidth: string;
  readonly borderTopStyle: string;
  readonly borderTopColor: string;
  readonly borderRightWidth: string;
  readonly borderRightStyle: string;
  readonly borderRightColor: string;
  readonly borderBottomWidth: string;
  readonly borderBottomStyle: string;
  readonly borderBottomColor: string;
  readonly borderLeftWidth: string;
  readonly borderLeftStyle: string;
  readonly borderLeftColor: string;
  readonly borderTopLeftRadius: string;
  readonly borderTopRightRadius: string;
  readonly borderBottomRightRadius: string;
  readonly borderBottomLeftRadius: string;
  readonly outlineWidth: string;
  readonly outlineStyle: string;
  readonly outlineColor: string;
  readonly outlineOffset: string;
  readonly boxShadow: string;
  readonly filter: string;
  readonly backdropFilter: string;
  readonly mixBlendMode: string;
  readonly transform: string;
  readonly overflow: string;
  readonly overflowX: string;
  readonly overflowY: string;
  readonly color: string;
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly fontStyle: string;
  readonly lineHeight: string;
  readonly letterSpacing: string;
  readonly textAlign: string;
  readonly textTransform: string;
  readonly textDecorationLine: string;
  readonly textDecorationColor: string;
  readonly textDecorationStyle: string;
  readonly textDecorationThickness: string;
  readonly textUnderlineOffset: string;
  readonly textOverflow: string;
  readonly whiteSpace: string;
  readonly wordBreak: string;
  readonly overflowWrap: string;
  readonly verticalAlign: string;
  readonly fontVariationSettings: string;
  readonly fontFeatureSettings: string;
  readonly fontVariantLigatures: string;
  readonly fontVariantNumeric: string;
  readonly fontVariantCaps: string;
  readonly webkitTextFillColor: string;
  readonly webkitTextStrokeWidth: string;
  readonly webkitTextStrokeColor: string;
  readonly objectFit: string;
  readonly zIndex: string;
  readonly content: string;
  readonly width: string;
  readonly height: string;
  readonly top: string;
  readonly left: string;
  readonly right: string;
  readonly bottom: string;
  readonly getPropertyValue: (property: string) => string;
  readonly getPropertyPriority: (property: string) => string;
};

/** Minimal DOM text node surface read by the snapshot capture engine. */
export type CaptureDomText = {
  readonly nodeType: number;
  readonly data: string;
};

/** Minimal DOM element surface satisfied structurally by browser `Element` and test fixtures. */
export type CaptureDomElement = {
  readonly nodeType: number;
  readonly namespaceURI: string | null;
  readonly tagName: string;
  readonly localName: string;
  readonly ownerDocument: CaptureDomDocument | null;
  readonly childNodes: ArrayLike<CaptureDomNode>;
  readonly shadowRoot: { readonly childNodes: ArrayLike<CaptureDomNode> } | null;
  readonly getBoundingClientRect: () => CaptureDomRect;
  readonly getAttribute: (name: string) => string | null;
  readonly hasAttribute: (name: string) => boolean;
  readonly matches: (selector: string) => boolean;
  readonly style?: Pick<CaptureStyleDeclaration, "getPropertyValue" | "getPropertyPriority">;
  readonly hidden?: boolean | string;
  readonly offsetWidth?: number;
  readonly offsetHeight?: number;
  readonly type?: string;
  readonly value?: string;
  readonly defaultValue?: string;
  readonly placeholder?: string;
  readonly checked?: boolean;
  readonly defaultChecked?: boolean;
  readonly options?: ArrayLike<{
    readonly textContent: string | null;
    readonly defaultSelected: boolean;
  }>;
  readonly selectedOptions?: ArrayLike<{
    readonly textContent: string | null;
    readonly defaultSelected: boolean;
  }>;
  readonly currentSrc?: string;
  readonly alt?: string;
  readonly width?: number | SVGAnimatedLength;
  readonly height?: number | SVGAnimatedLength;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  readonly complete?: boolean;
  readonly contentDocument?: CaptureDomDocument | null;
  readonly contentWindow?: CaptureDomWindow | null;
  readonly assignedNodes?: (options?: { readonly flatten?: boolean }) => readonly CaptureDomNode[];
  readonly cloneNode?: (deep?: boolean) => Node;
  readonly getRootNode?: () => Node;
};

/** Union of DOM node surfaces walked by the snapshot capture engine. */
export type CaptureDomNode = CaptureDomElement | CaptureDomText | Node;

/** Minimal DOM document surface satisfied structurally by browser `Document` and test fixtures. */
export type CaptureDomDocument = {
  readonly title: string;
  readonly baseURI: string;
  readonly styleSheets: ArrayLike<{ readonly cssRules: CSSRuleList }>;
  readonly documentElement: CaptureDomElement & {
    readonly scrollWidth: number;
    readonly scrollHeight: number;
  };
  readonly body: (CaptureDomElement & { readonly scrollHeight: number }) | null;
  readonly defaultView: CaptureDomWindow | null;
  readonly createRange: () => {
    selectNodeContents(node: CaptureDomNode): void;
    getBoundingClientRect(): CaptureDomRect;
  };
  readonly createElement: (tagName: string) => HTMLElement;
  readonly createElementNS?: (namespace: string | null, qualifiedName: string) => Element;
  readonly getElementById?: (id: string) => Element | null;
};

/** Minimal browser window surface satisfied structurally by `Window` and test fixtures. */
export interface CaptureDomWindow {
  readonly location: { readonly href: string };
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly scrollX: number;
  readonly scrollY: number;
  getComputedStyle(
    element: CaptureDomElement,
    pseudoElement?: string | null,
  ): CaptureStyleDeclaration;
  matchMedia(query: string): { readonly matches: boolean };
}

/** Result of capturing a live DOM element, viewport, or full page. */
export type CaptureResult = {
  readonly document: WebSnapshotDocument;
  readonly encoded: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly omissions: readonly string[];
};

type CaptureBudget = {
  nodeCount: number;
  totalImageChars: number;
  readonly omissions: Set<string>;
};

type IndexedStyleRule = {
  readonly selectorText: string;
  readonly style: CSSStyleDeclaration;
  readonly order: number;
};

type ViewportClip = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

const ELEMENT_NODE = 1;

const TEXT_NODE = 3;

const sensitiveAutocompleteTokens = new Set([
  "current-password",
  "new-password",
  "one-time-code",
  "cc-name",
  "cc-given-name",
  "cc-additional-name",
  "cc-family-name",
  "cc-number",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-csc",
  "cc-type",
]);

const skippedMediaTags = new Set(["VIDEO", "AUDIO", "CANVAS"]);

const skippedElementTags = new Set([...forbiddenWebSnapshotTags, "HEAD", "TITLE"]);

const rasterDataPattern = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function addOmission(budget: CaptureBudget, label: string): void {
  if (budget.omissions.size < maxWebSnapshotOmissions) budget.omissions.add(label);
}

function cleanNumber(value: number): number {
  const rounded = Number(value.toFixed(2));

  return Object.is(rounded, -0) ? 0 : rounded;
}

function nonEmpty(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();

  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

function clampTitle(value: string | null | undefined): string | undefined {
  const trimmed = nonEmpty(value);

  if (trimmed === undefined) return undefined;

  return trimmed.slice(0, maxWebSnapshotTitleChars);
}

function isDangerousUri(raw: string): boolean {
  let normalized = "";

  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);

    if (code > 32) normalized += raw.charAt(i).toLowerCase();
  }

  return (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html")
  );
}

function isTrackingClassName(token: string): boolean {
  const lower = token.toLowerCase();

  return (
    lower.startsWith("ga-") ||
    lower.startsWith("gtm-") ||
    lower.startsWith("utm-") ||
    lower.startsWith("track-") ||
    lower.startsWith("analytics-")
  );
}

/** Concise display label shown in the hover badge and picker toolbar (e.g. `article.card`). */
export function elementLabel(element: Pick<CaptureDomElement, "tagName" | "getAttribute">): string {
  const tag = element.tagName.toLowerCase();
  const id = nonEmpty(element.getAttribute("id"));

  if (id !== undefined) return (tag + "#" + id).slice(0, 64);

  const classAttr = nonEmpty(element.getAttribute("class"));

  if (classAttr !== undefined) {
    const first = classAttr
      .split(/\s+/)
      .find((token) => token !== "" && !isTrackingClassName(token));

    if (first !== undefined) return (tag + "." + first).slice(0, 64);
  }

  return tag;
}

function snapshotElementName(element: CaptureDomElement): string | undefined {
  for (const attr of ["aria-label", "id"]) {
    const value = clampTitle(element.getAttribute(attr));

    if (value !== undefined) return value;
  }

  const classAttr = nonEmpty(element.getAttribute("class"));

  if (classAttr !== undefined) {
    const first = classAttr
      .split(/\s+/)
      .find((token) => token !== "" && !isTrackingClassName(token));

    if (first !== undefined) return clampTitle(first);
  }

  return undefined;
}

function isCssStyleRule(rule: CSSRule): rule is CSSStyleRule {
  return "selectorText" in rule && "style" in rule;
}

function isCssMediaRule(rule: CSSRule): rule is CSSMediaRule {
  return "conditionText" in rule && "cssRules" in rule;
}

function collectStyleRules(
  rules: CSSRuleList,
  win: CaptureDomWindow,
  target: IndexedStyleRule[],
): void {
  for (const rule of Array.from(rules)) {
    if (isCssStyleRule(rule)) {
      target.push({ selectorText: rule.selectorText, style: rule.style, order: target.length });
    } else if (isCssMediaRule(rule)) {
      try {
        if (win.matchMedia(rule.conditionText).matches)
          collectStyleRules(rule.cssRules, win, target);
      } catch {
        // Ignore unsupported media queries.
      }
    }
  }
}

function indexDocumentStyleRules(
  doc: CaptureDomDocument,
  win: CaptureDomWindow,
): readonly IndexedStyleRule[] {
  const rules: IndexedStyleRule[] = [];

  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      collectStyleRules(sheet.cssRules, win, rules);
    } catch {
      // Cross-origin stylesheets are intentionally skipped without network fetches.
    }
  }

  return rules;
}

function selectorSpecificity(selector: string): readonly [number, number, number] {
  const cleaned = selector.replace(/::?[a-z-]+(?:\([^)]*\))?/gi, " ");
  const ids = (cleaned.match(/#[a-zA-Z_-][\w-]*/g) ?? []).length;
  const classes = (cleaned.match(/(?:\.[a-zA-Z_-][\w-]*|\[[^\]]+\])/g) ?? []).length;
  const tags = (cleaned.match(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;

  return [ids, classes, tags];
}

function compareWeight(
  a: readonly [number, number, number, number, number],
  b: readonly [number, number, number, number, number],
): number {
  for (let i = 0; i < 5; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);

    if (diff !== 0) return diff;
  }

  return 0;
}

function authoredCssProperty(
  element: CaptureDomElement,
  rules: readonly IndexedStyleRule[],
  property: "width" | "height" | "left" | "right" | "top" | "bottom",
): string | undefined {
  let winner: string | undefined;
  let best: readonly [number, number, number, number, number] = [-1, -1, -1, -1, -1];

  const inlineVal = element.style?.getPropertyValue(property).trim() ?? "";

  if (inlineVal !== "") {
    const important = element.style?.getPropertyPriority(property) === "important" ? 1 : 0;
    winner = inlineVal;
    best = [important, 1_000_000, 0, 0, Number.MAX_SAFE_INTEGER];
  }

  for (const entry of rules) {
    const value = entry.style.getPropertyValue(property).trim();

    if (value === "") continue;
    const important = entry.style.getPropertyPriority(property) === "important" ? 1 : 0;

    for (const part of entry.selectorText.split(",")) {
      const selector = part.trim();

      if (selector === "") continue;
      let matched = false;

      try {
        matched = element.matches(selector);
      } catch {
        matched = false;
      }

      if (!matched) continue;
      const [ids, classes, tags] = selectorSpecificity(selector);
      const weight = [important, ids, classes, tags, entry.order] as const;

      if (compareWeight(weight, best) >= 0) {
        best = weight;
        winner = value;
      }
    }
  }

  return winner;
}

function sanitizeBackgroundImageCss(raw: string, budget: CaptureBudget): string {
  if (raw === "" || raw === "none") return raw;

  return raw.replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi,
    (
      full,
      doubleQuoted: string | undefined,
      singleQuoted: string | undefined,
      bare: string | undefined,
    ) => {
      const target = (doubleQuoted ?? singleQuoted ?? bare ?? "").trim();

      if (target === "") return full;

      if (isDangerousUri(target)) {
        addOmission(budget, "scripts");

        return "none";
      }

      if (rasterDataPattern.test(target)) {
        if (
          target.length <= maxWebSnapshotImageChars &&
          budget.totalImageChars + target.length <= maxWebSnapshotTotalImageChars
        ) {
          return full;
        }

        addOmission(budget, "oversized images");

        return "none";
      }

      addOmission(budget, "external background images");

      return "none";
    },
  );
}

function readComputedStyle(
  style: CaptureStyleDeclaration,
  budget: CaptureBudget,
): WebSnapshotStyle {
  return {
    display: style.display,
    position: style.position,
    visibility: style.visibility,
    opacity: style.opacity,
    flexDirection: style.flexDirection,
    flexWrap: style.flexWrap,
    flexGrow: style.flexGrow,
    alignItems: style.alignItems,
    alignSelf: style.alignSelf,
    alignContent: style.alignContent,
    justifyContent: style.justifyContent,
    rowGap: style.rowGap,
    columnGap: style.columnGap,
    gridTemplateColumns: style.gridTemplateColumns,
    gridTemplateRows: style.gridTemplateRows,
    gridAutoFlow: style.gridAutoFlow,
    gridAutoColumns: style.gridAutoColumns,
    gridAutoRows: style.gridAutoRows,
    gridColumnStart: style.gridColumnStart,
    gridColumnEnd: style.gridColumnEnd,
    gridRowStart: style.gridRowStart,
    gridRowEnd: style.gridRowEnd,
    paddingTop: style.paddingTop,
    paddingRight: style.paddingRight,
    paddingBottom: style.paddingBottom,
    paddingLeft: style.paddingLeft,
    minWidth: style.minWidth,
    maxWidth: style.maxWidth,
    minHeight: style.minHeight,
    maxHeight: style.maxHeight,
    backgroundColor: style.backgroundColor,
    backgroundImage: sanitizeBackgroundImageCss(style.backgroundImage, budget),
    backgroundBlendMode: style.backgroundBlendMode,
    backgroundSize: style.backgroundSize,
    backgroundPosition: style.backgroundPosition,
    backgroundRepeat: style.backgroundRepeat,
    backgroundClip: style.backgroundClip,
    borderTopWidth: style.borderTopWidth,
    borderTopStyle: style.borderTopStyle,
    borderTopColor: style.borderTopColor,
    borderRightWidth: style.borderRightWidth,
    borderRightStyle: style.borderRightStyle,
    borderRightColor: style.borderRightColor,
    borderBottomWidth: style.borderBottomWidth,
    borderBottomStyle: style.borderBottomStyle,
    borderBottomColor: style.borderBottomColor,
    borderLeftWidth: style.borderLeftWidth,
    borderLeftStyle: style.borderLeftStyle,
    borderLeftColor: style.borderLeftColor,
    borderTopLeftRadius: style.borderTopLeftRadius,
    borderTopRightRadius: style.borderTopRightRadius,
    borderBottomRightRadius: style.borderBottomRightRadius,
    borderBottomLeftRadius: style.borderBottomLeftRadius,
    outlineWidth: style.outlineWidth,
    outlineStyle: style.outlineStyle,
    outlineColor: style.outlineColor,
    outlineOffset: style.outlineOffset,
    boxShadow: style.boxShadow,
    filter: style.filter,
    backdropFilter: style.backdropFilter,
    mixBlendMode: style.mixBlendMode,
    transform: style.transform,
    overflow: style.overflow,
    overflowX: style.overflowX,
    overflowY: style.overflowY,
    color: style.color,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    textAlign: style.textAlign,
    textTransform: style.textTransform,
    textDecorationLine: style.textDecorationLine,
    textDecorationColor: style.textDecorationColor,
    textDecorationStyle: style.textDecorationStyle,
    textDecorationThickness: style.textDecorationThickness,
    textUnderlineOffset: style.textUnderlineOffset,
    textOverflow: style.textOverflow,
    whiteSpace: style.whiteSpace,
    textWrap: style.getPropertyValue("text-wrap"),
    wordBreak: style.wordBreak,
    overflowWrap: style.overflowWrap,
    verticalAlign: style.verticalAlign,
    lineClamp: style.getPropertyValue("-webkit-line-clamp") || style.getPropertyValue("line-clamp"),
    fontOpticalSizing: style.getPropertyValue("font-optical-sizing"),
    fontVariationSettings: style.fontVariationSettings,
    fontFeatureSettings: style.fontFeatureSettings,
    fontVariantLigatures: style.fontVariantLigatures,
    fontVariantNumeric: style.fontVariantNumeric,
    fontVariantCaps: style.fontVariantCaps,
    webkitTextFillColor: style.webkitTextFillColor,
    webkitTextStrokeWidth: style.webkitTextStrokeWidth,
    webkitTextStrokeColor: style.webkitTextStrokeColor,
    paintOrder: style.getPropertyValue("paint-order"),
    objectFit: style.objectFit,
    zIndex: style.zIndex,
  };
}

function isElementNode(node: CaptureDomNode): node is CaptureDomElement {
  return node.nodeType === ELEMENT_NODE && "tagName" in node;
}

function isTextNode(node: CaptureDomNode): node is CaptureDomText {
  return node.nodeType === TEXT_NODE && "data" in node;
}

function isHtmlElement(node: CaptureDomElement): boolean {
  return node.namespaceURI === "http://www.w3.org/1999/xhtml";
}

function isSvgElement(node: CaptureDomElement): boolean {
  return node.namespaceURI === "http://www.w3.org/2000/svg";
}

function rectWithOffset(box: CaptureDomRect, offsetX: number, offsetY: number): WebSnapshotRect {
  return {
    x: cleanNumber(box.left + offsetX),
    y: cleanNumber(box.top + offsetY),
    width: cleanNumber(Math.max(0, box.width)),
    height: cleanNumber(Math.max(0, box.height)),
  };
}

function intersectsViewport(box: CaptureDomRect, clip: ViewportClip | undefined): boolean {
  if (clip === undefined) return true;

  return (
    box.right > clip.left && box.left < clip.right && box.bottom > clip.top && box.top < clip.bottom
  );
}

function sanitizeSafeUrl(raw: string | null | undefined, baseHref: string): SafeUrl | undefined {
  const value = nonEmpty(raw);

  if (value === undefined || isDangerousUri(value)) return undefined;

  if (value.startsWith("#") || value.startsWith("mailto:") || value.startsWith("tel:")) {
    return Schema.is(SafeUrl)(value) ? value : undefined;
  }

  try {
    const resolved = new URL(value, baseHref).toString();
    const cleaned = stripTrackingParams(resolved);

    return Schema.is(SafeUrl)(cleaned) ? cleaned : undefined;
  } catch {
    return undefined;
  }
}

function decodeDataSvg(uri: string): string | undefined {
  const match = /^data:image\/svg\+xml\s*(;[^,]*)?,([\s\S]*)$/i.exec(uri.trim());

  if (!match) return undefined;
  const meta = (match[1] ?? "").toLowerCase();
  const payload = match[2] ?? "";

  try {
    return meta.includes(";base64")
      ? atob(payload.replace(/\s/g, ""))
      : decodeURIComponent(payload);
  } catch {
    return undefined;
  }
}

const forbiddenSvgTags = new Set([
  "SCRIPT",
  "FOREIGNOBJECT",
  "IFRAME",
  "FRAME",
  "FRAMESET",
  "OBJECT",
  "EMBED",
  "APPLET",
  "PORTAL",
  "AUDIO",
  "VIDEO",
]);

function isRealElement(node: Node): node is Element {
  return node.nodeType === ELEMENT_NODE;
}

function inlineReferencedSvgDefs(
  sourceSvg: CaptureDomElement,
  clonedSvg: Element,
  doc: CaptureDomDocument,
): void {
  const uses = Array.from(clonedSvg.querySelectorAll("use"));

  if (uses.length === 0 || doc.createElementNS === undefined) return;
  const needed = new Set<string>();

  for (const use of uses) {
    const ref = (use.getAttribute("href") ?? use.getAttribute("xlink:href") ?? "").trim();

    if (ref.startsWith("#") && ref.length > 1) needed.add(ref.slice(1));
  }

  if (needed.size === 0) return;
  const rootNode = sourceSvg.getRootNode?.();
  const defs = doc.createElementNS("http://www.w3.org/2000/svg", "defs");
  let added = false;

  for (const id of needed) {
    const selector = "#" + ("CSS" in globalThis ? CSS.escape(id) : id);

    if (clonedSvg.querySelector(selector) !== null) continue;

    const target =
      "ShadowRoot" in globalThis && rootNode instanceof ShadowRoot
        ? rootNode.getElementById(id)
        : (doc.getElementById?.(id) ?? null);

    if (target !== null && target.namespaceURI === "http://www.w3.org/2000/svg") {
      defs.append(target.cloneNode(true));
      added = true;
    }
  }

  if (added) clonedSvg.prepend(defs);
}

function serializeCleanSvg(
  svg: CaptureDomElement,
  rect: WebSnapshotRect,
  computedColor: string,
  doc: CaptureDomDocument,
  budget: CaptureBudget,
): string | undefined {
  if (svg.cloneNode === undefined || !("XMLSerializer" in globalThis)) return undefined;
  const clone = svg.cloneNode(true);

  if (!isRealElement(clone)) return undefined;
  inlineReferencedSvgDefs(svg, clone, doc);

  if (!clone.hasAttribute("width") && rect.width > 0)
    clone.setAttribute("width", String(cleanNumber(rect.width)));

  if (!clone.hasAttribute("height") && rect.height > 0)
    clone.setAttribute("height", String(cleanNumber(rect.height)));

  if (!clone.hasAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");

  if (!clone.hasAttribute("color") && computedColor !== "")
    clone.setAttribute("color", computedColor);

  const elements = [clone, ...Array.from(clone.querySelectorAll("*"))];

  for (const el of elements) {
    const upper = el.tagName.toUpperCase();

    if (el !== clone && forbiddenSvgTags.has(upper)) {
      addOmission(budget, upper === "SCRIPT" ? "scripts" : "unsupported SVG elements");
      el.remove();
      continue;
    }

    for (const attr of Array.from(el.attributes)) {
      const lower = attr.name.toLowerCase();
      const value = attr.value.trim();

      if (lower.startsWith("on") || lower.startsWith("data-ga") || lower.startsWith("data-gtm")) {
        if (lower.startsWith("on")) addOmission(budget, "scripts");
        el.removeAttribute(attr.name);
        continue;
      }

      if (lower === "href" || lower === "xlink:href" || lower === "src") {
        if (value !== "" && !value.startsWith("#") && !rasterDataPattern.test(value)) {
          addOmission(budget, isDangerousUri(value) ? "scripts" : "external assets");
          el.removeAttribute(attr.name);
        }
      }
    }
  }

  const serialized = new XMLSerializer().serializeToString(clone);

  if (serialized.length > maxWebSnapshotSvgChars) {
    addOmission(budget, "oversized SVG elements");

    return undefined;
  }

  return serialized;
}

type CapturedImageResult = {
  readonly image?: WebSnapshotImage;
  readonly externalImage?: WebSnapshotExternalImage;
};

function imageSourceOf(img: CaptureDomElement): string {
  const current = img.currentSrc ?? "";

  return (current !== "" ? current : (img.getAttribute("src") ?? "")).trim();
}

function rasterizeImageElement(
  img: CaptureDomElement,
  doc: CaptureDomDocument,
  budget: CaptureBudget,
): CapturedImageResult {
  const rawSrc = imageSourceOf(img);
  const safeExternalUrl = sanitizeSafeUrl(rawSrc, doc.baseURI);
  const alt = clampTitle(img.alt);

  const makeExternal = (reason: WebSnapshotExternalImage["reason"]): CapturedImageResult => {
    const label = Match.value(reason).pipe(
      Match.when("cross-origin", () => "cross-origin images"),
      Match.when("too-large", () => "oversized images"),
      Match.when("not-loaded", () => "unloaded images"),
      Match.exhaustive,
    );

    addOmission(budget, label);

    if (safeExternalUrl === undefined) return {};

    const externalImage: WebSnapshotExternalImage = {
      url: safeExternalUrl,
      ...(alt !== undefined && { alt }),
      reason,
    };

    return { externalImage };
  };

  const naturalWidth = img.naturalWidth ?? 0;
  const naturalHeight = img.naturalHeight ?? 0;

  if (rasterDataPattern.test(rawSrc)) {
    const fallbackW = Predicate.isNumber(img.width) ? img.width : 1;
    const fallbackH = Predicate.isNumber(img.height) ? img.height : 1;
    const width = naturalWidth > 0 ? naturalWidth : Math.max(1, Math.round(fallbackW));
    const height = naturalHeight > 0 ? naturalHeight : Math.max(1, Math.round(fallbackH));

    if (
      rawSrc.length <= maxWebSnapshotImageChars &&
      budget.totalImageChars + rawSrc.length <= maxWebSnapshotTotalImageChars
    ) {
      budget.totalImageChars += rawSrc.length;

      return { image: { src: rawSrc, width, height } };
    }

    return makeExternal("too-large");
  }

  if (img.complete !== true || naturalWidth <= 0 || naturalHeight <= 0) {
    return makeExternal("not-loaded");
  }

  if (!("HTMLImageElement" in globalThis) || !(img instanceof HTMLImageElement)) {
    return makeExternal("cross-origin");
  }

  const maxDim = 1600;
  const scale = Math.min(1, maxDim / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const tryEncode = (targetW: number, targetH: number, mime: "image/png" | "image/jpeg") => {
    const created = doc.createElement("canvas");

    if (!("HTMLCanvasElement" in globalThis) || !(created instanceof HTMLCanvasElement))
      return undefined;
    created.width = targetW;
    created.height = targetH;
    const ctx = created.getContext("2d");

    if (ctx === null) return undefined;
    ctx.drawImage(img, 0, 0, targetW, targetH);

    return mime === "image/jpeg" ? created.toDataURL(mime, 0.85) : created.toDataURL(mime);
  };

  const candidates: readonly (readonly [number, number, "image/png" | "image/jpeg"])[] = [
    [width, height, "image/png"],
    [width, height, "image/jpeg"],
    [Math.max(1, Math.round(width / 2)), Math.max(1, Math.round(height / 2)), "image/jpeg"],
  ];

  for (const [w, h, mime] of candidates) {
    let encoded: string | undefined;

    try {
      encoded = tryEncode(w, h, mime);
    } catch {
      // Tainted canvas (cross-origin image without CORS headers): never make a network fetch.
      return makeExternal("cross-origin");
    }

    if (encoded === undefined || !rasterDataPattern.test(encoded)) continue;

    if (
      encoded.length <= maxWebSnapshotImageChars &&
      budget.totalImageChars + encoded.length <= maxWebSnapshotTotalImageChars
    ) {
      budget.totalImageChars += encoded.length;

      return { image: { src: encoded, width: w, height: h } };
    }
  }

  return makeExternal("too-large");
}

function unquotePseudoContent(raw: string): string | undefined {
  const trimmed = raw.trim();

  if (trimmed === "" || trimmed === "none" || trimmed === "normal") return undefined;

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed
      .slice(1, -1)
      .replaceAll('\\"', '"')
      .replaceAll("\\'", "'")
      .replaceAll("\\n", "\n");
  }

  return undefined;
}

function parsePx(raw: string): number | undefined {
  const trimmed = raw.trim();

  if (trimmed === "0") return 0;

  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(trimmed)) return undefined;
  const n = Number.parseFloat(trimmed);

  return Number.isFinite(n) ? n : undefined;
}

function capturePseudoElement(
  element: CaptureDomElement,
  pseudo: "before" | "after",
  parentRect: WebSnapshotRect,
  win: CaptureDomWindow,
  budget: CaptureBudget,
): WebSnapshotElementNode | undefined {
  if (budget.nodeCount >= maxWebSnapshotNodes - 16) return undefined;
  const computed = win.getComputedStyle(element, "::" + pseudo);

  if (computed.display === "none" || computed.visibility === "hidden") return undefined;
  const text = unquotePseudoContent(computed.content);

  if (text === undefined) return undefined;
  const style = readComputedStyle(computed, budget);
  const w = parsePx(computed.width) ?? 0;
  const h = parsePx(computed.height) ?? 0;
  const fontSize = parsePx(style.fontSize) ?? 16;

  const hasDecoration =
    (style.backgroundColor !== "" &&
      style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
      style.backgroundColor !== "transparent") ||
    (style.backgroundImage !== "" && style.backgroundImage !== "none") ||
    (parsePx(style.borderTopWidth) ?? 0) > 0 ||
    (parsePx(style.borderRightWidth) ?? 0) > 0 ||
    (parsePx(style.borderBottomWidth) ?? 0) > 0 ||
    (parsePx(style.borderLeftWidth) ?? 0) > 0;

  if (text.trim() === "" && !hasDecoration) return undefined;

  const width = cleanNumber(
    w > 0 ? w : text.trim() === "" ? 0 : Math.max(fontSize * 0.6, text.length * fontSize * 0.58),
  );

  const height = cleanNumber(
    h > 0 ? h : text.trim() === "" ? 0 : Math.max(fontSize * 1.2, parsePx(style.lineHeight) ?? 0),
  );

  if (width <= 0 || height <= 0) return undefined;

  const topPx = parsePx(computed.top);
  const leftPx = parsePx(computed.left);
  const rightPx = parsePx(computed.right);
  const bottomPx = parsePx(computed.bottom);

  const positioned = style.position === "absolute" || style.position === "fixed";

  const x = cleanNumber(
    positioned && leftPx !== undefined
      ? parentRect.x + leftPx
      : positioned && rightPx !== undefined
        ? parentRect.x + parentRect.width - width - rightPx
        : parentRect.x,
  );

  const y = cleanNumber(
    positioned && topPx !== undefined
      ? parentRect.y + topPx
      : positioned && bottomPx !== undefined
        ? parentRect.y + parentRect.height - height - bottomPx
        : parentRect.y,
  );

  const rect: WebSnapshotRect = { x, y, width, height };
  budget.nodeCount += 1;

  const children: WebSnapshotNode[] =
    text.trim() !== "" && budget.nodeCount < maxWebSnapshotNodes - 16
      ? [
          {
            kind: "text",
            text: text.slice(0, maxWebSnapshotTextChars),
            rect,
            style,
          },
        ]
      : [];

  if (children.length > 0) budget.nodeCount += 1;

  return {
    kind: "element",
    tagName: "SPAN",
    name: "::" + pseudo,
    rect,
    style,
    children,
    pseudo,
  };
}

function hasSensitiveAutocomplete(element: CaptureDomElement): boolean {
  const attr = (element.getAttribute("autocomplete") ?? "").trim().toLowerCase();

  if (attr === "") return false;

  return attr.split(/\s+/).some((token) => sensitiveAutocompleteTokens.has(token));
}

type FormControlCapture = {
  readonly skip?: true;
  readonly inputText?: string;
  readonly inputType?: string;
  readonly checked?: boolean;
};

function captureFormControlInfo(
  element: CaptureDomElement,
  budget: CaptureBudget,
): FormControlCapture {
  const tag = element.tagName.toUpperCase();

  if (tag === "INPUT") {
    const rawType = element.type ?? element.getAttribute("type") ?? "text";
    const inputType = (rawType === "" ? "text" : rawType).toLowerCase();
    const currentValue = element.value ?? "";
    const defaultValue = element.defaultValue ?? element.getAttribute("value") ?? "";
    const placeholder = clampTitle(element.placeholder ?? element.getAttribute("placeholder"));

    if (inputType === "hidden") return { skip: true };

    if (inputType === "password") {
      if (currentValue !== "") addOmission(budget, "password values");

      return { inputType, ...(placeholder !== undefined && { inputText: placeholder }) };
    }

    if (inputType === "submit" || inputType === "button" || inputType === "reset") {
      const label = clampTitle(currentValue);

      return { inputType, ...(label !== undefined && { inputText: label }) };
    }

    if (inputType === "checkbox" || inputType === "radio") {
      const checked = element.checked === true;
      const defaultChecked = element.defaultChecked === true;

      if (checked !== defaultChecked) addOmission(budget, "typed form values");

      return { inputType, checked: defaultChecked };
    }

    if (hasSensitiveAutocomplete(element)) {
      if (currentValue !== "") addOmission(budget, "sensitive form values");

      return { inputType, ...(placeholder !== undefined && { inputText: placeholder }) };
    }

    if (currentValue !== defaultValue) {
      addOmission(budget, "typed form values");

      return { inputType, ...(placeholder !== undefined && { inputText: placeholder }) };
    }

    const safeText = clampTitle(defaultValue) ?? placeholder;

    return { inputType, ...(safeText !== undefined && { inputText: safeText }) };
  }

  if (tag === "TEXTAREA") {
    const currentValue = element.value ?? "";
    const defaultValue = element.defaultValue ?? "";
    const placeholder = clampTitle(element.placeholder ?? element.getAttribute("placeholder"));

    if (hasSensitiveAutocomplete(element)) {
      if (currentValue !== "") addOmission(budget, "sensitive form values");

      return placeholder !== undefined ? { inputText: placeholder } : {};
    }

    if (currentValue !== defaultValue) {
      addOmission(budget, "typed form values");

      return placeholder !== undefined ? { inputText: placeholder } : {};
    }

    const safeText = clampTitle(defaultValue) ?? placeholder;

    return safeText !== undefined ? { inputText: safeText } : {};
  }

  if (tag === "SELECT") {
    const options = Array.from(element.options ?? []);
    const defaultOpt = options.find((opt) => opt.defaultSelected) ?? options[0];
    const selectedOpt = Array.from(element.selectedOptions ?? [])[0];

    if (selectedOpt !== undefined && defaultOpt !== undefined && selectedOpt !== defaultOpt) {
      addOmission(budget, "typed form values");
    }

    const text = clampTitle(defaultOpt?.textContent);

    return text !== undefined ? { inputText: text } : {};
  }

  return {};
}

function captureDomNode(
  node: CaptureDomNode,
  parentStyle: WebSnapshotStyle,
  doc: CaptureDomDocument,
  win: CaptureDomWindow,
  rules: readonly IndexedStyleRule[],
  offsetX: number,
  offsetY: number,
  clip: ViewportClip | undefined,
  depth: number,
  budget: CaptureBudget,
): readonly WebSnapshotNode[] {
  if (depth >= maxWebSnapshotDepth - 2) {
    addOmission(budget, "deeply nested elements");

    return [];
  }

  if (budget.nodeCount >= maxWebSnapshotNodes - 16) {
    addOmission(budget, "element limit reached");

    return [];
  }

  if (isTextNode(node)) {
    const raw = node.data;

    if (raw.trim() === "") return [];
    const range = doc.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();

    if (box.width <= 0 || box.height <= 0 || !intersectsViewport(box, clip)) return [];
    budget.nodeCount += 1;

    return [
      {
        kind: "text",
        text: raw.slice(0, maxWebSnapshotTextChars),
        rect: rectWithOffset(box, offsetX, offsetY),
        style: parentStyle,
      },
    ];
  }

  if (!isElementNode(node)) return [];

  if (node.hasAttribute(snapshotUiAttribute)) return [];

  const tag = node.tagName.toUpperCase();

  if (tag === "IFRAME" && isHtmlElement(node)) {
    const computed = win.getComputedStyle(node);

    if (computed.display === "none") return [];
    const box = node.getBoundingClientRect();

    if (box.width <= 0 || box.height <= 0 || !intersectsViewport(box, clip)) return [];

    let iframeDoc: CaptureDomDocument | null = null;
    let iframeWin: CaptureDomWindow | null = null;

    try {
      iframeDoc = node.contentDocument ?? null;
      iframeWin = node.contentWindow ?? null;
    } catch {
      iframeDoc = null;
      iframeWin = null;
    }

    if (iframeDoc === null || iframeWin === null || iframeDoc.body === null) {
      addOmission(budget, "cross-origin frames");

      return [];
    }

    const style = readComputedStyle(computed, budget);
    const frameRect = rectWithOffset(box, offsetX, offsetY);
    const borderLeft = parsePx(style.borderLeftWidth) ?? 0;
    const borderTop = parsePx(style.borderTopWidth) ?? 0;
    const padLeft = parsePx(style.paddingLeft) ?? 0;
    const padTop = parsePx(style.paddingTop) ?? 0;
    const innerRules = indexDocumentStyleRules(iframeDoc, iframeWin);
    const innerBodyStyle = readComputedStyle(iframeWin.getComputedStyle(iframeDoc.body), budget);

    const innerOffsetX = frameRect.x + borderLeft + padLeft - iframeWin.scrollX;
    const innerOffsetY = frameRect.y + borderTop + padTop - iframeWin.scrollY;
    const innerChildren: WebSnapshotNode[] = [];

    for (const child of Array.from(iframeDoc.body.childNodes)) {
      for (const captured of captureDomNode(
        child,
        innerBodyStyle,
        iframeDoc,
        iframeWin,
        innerRules,
        innerOffsetX,
        innerOffsetY,
        undefined,
        depth + 1,
        budget,
      )) {
        innerChildren.push(captured);
      }
    }

    budget.nodeCount += 1;

    return [
      {
        kind: "element",
        tagName: "DIV",
        name: snapshotElementName(node) ?? clampTitle(iframeDoc.title) ?? "Embedded frame",
        rect: frameRect,
        style: { ...style, overflow: "hidden", backgroundColor: innerBodyStyle.backgroundColor },
        children: innerChildren,
      },
    ];
  }

  if (skippedElementTags.has(tag)) {
    if (tag === "SCRIPT") addOmission(budget, "scripts");

    return [];
  }

  if (skippedMediaTags.has(tag)) {
    addOmission(budget, "unsupported media");

    return [];
  }

  if (isSvgElement(node) && node.localName.toLowerCase() === "svg") {
    const computed = win.getComputedStyle(node);

    if (computed.display === "none") return [];
    const box = node.getBoundingClientRect();

    if (box.width <= 0 || box.height <= 0 || !intersectsViewport(box, clip)) return [];
    const rect = rectWithOffset(box, offsetX, offsetY);
    const style = readComputedStyle(computed, budget);
    const markup = serializeCleanSvg(node, rect, style.color, doc, budget);

    if (markup === undefined) return [];
    budget.nodeCount += 1;
    const name = snapshotElementName(node);

    return [
      {
        kind: "svg",
        ...(name !== undefined && { name }),
        markup,
        rect,
        style,
      },
    ];
  }

  if (!isHtmlElement(node)) return [];

  if (node.hidden === true) return [];

  const computed = win.getComputedStyle(node);

  if (computed.display === "none") return [];

  const authoredWidth = authoredCssProperty(node, rules, "width");
  const authoredHeight = authoredCssProperty(node, rules, "height");
  const authoredLeft = authoredCssProperty(node, rules, "left");
  const authoredRight = authoredCssProperty(node, rules, "right");
  const authoredTop = authoredCssProperty(node, rules, "top");
  const authoredBottom = authoredCssProperty(node, rules, "bottom");

  const style: WebSnapshotStyle = {
    ...readComputedStyle(computed, budget),
    ...(authoredWidth !== undefined && { authoredWidth }),
    ...(authoredHeight !== undefined && { authoredHeight }),
    ...(authoredLeft !== undefined && { authoredLeft }),
    ...(authoredRight !== undefined && { authoredRight }),
    ...(authoredTop !== undefined && { authoredTop }),
    ...(authoredBottom !== undefined && { authoredBottom }),
  };

  if (tag === "SLOT") {
    const assigned = node.assignedNodes?.({ flatten: true }) ?? [];
    const sourceNodes = assigned.length > 0 ? assigned : Array.from(node.childNodes);
    const flattened: WebSnapshotNode[] = [];

    for (const child of sourceNodes) {
      for (const captured of captureDomNode(
        child,
        style,
        doc,
        win,
        rules,
        offsetX,
        offsetY,
        clip,
        depth,
        budget,
      )) {
        flattened.push(captured);
      }
    }

    return flattened;
  }

  if (computed.display === "contents") {
    const sourceNodes =
      node.shadowRoot !== null
        ? Array.from(node.shadowRoot.childNodes)
        : Array.from(node.childNodes);

    const flattened: WebSnapshotNode[] = [];

    for (const child of sourceNodes) {
      for (const captured of captureDomNode(
        child,
        style,
        doc,
        win,
        rules,
        offsetX,
        offsetY,
        clip,
        depth,
        budget,
      )) {
        flattened.push(captured);
      }
    }

    return flattened;
  }

  const formControl = captureFormControlInfo(node, budget);

  if (formControl.skip === true) return [];

  const box = node.getBoundingClientRect();

  if (box.width <= 0 || box.height <= 0 || !intersectsViewport(box, clip)) return [];

  const rect = rectWithOffset(box, offsetX, offsetY);

  if (tag === "IMG") {
    const rawSrc = imageSourceOf(node);

    if (/^data:image\/svg\+xml\b/i.test(rawSrc)) {
      const svgMarkup = decodeDataSvg(rawSrc);

      if (svgMarkup !== undefined && svgMarkup.length <= maxWebSnapshotSvgChars) {
        budget.nodeCount += 1;
        const name = snapshotElementName(node) ?? clampTitle(node.alt) ?? "Image";

        return [{ kind: "svg", name, markup: svgMarkup, rect, style }];
      }
    }

    const raster = rasterizeImageElement(node, doc, budget);
    budget.nodeCount += 1;
    const name = snapshotElementName(node) ?? clampTitle(node.alt) ?? "Image";

    return [
      {
        kind: "element",
        tagName: "IMG",
        name,
        rect,
        style,
        children: [],
        ...(raster.image !== undefined && { image: raster.image }),
        ...(raster.externalImage !== undefined && { externalImage: raster.externalImage }),
      },
    ];
  }

  budget.nodeCount += 1;
  const children: WebSnapshotNode[] = [];

  const beforePseudo = capturePseudoElement(node, "before", rect, win, budget);

  if (beforePseudo !== undefined) children.push(beforePseudo);

  const isLeafForm = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

  if (!isLeafForm) {
    const childSource =
      node.shadowRoot !== null
        ? Array.from(node.shadowRoot.childNodes)
        : Array.from(node.childNodes);

    for (const child of childSource) {
      for (const captured of captureDomNode(
        child,
        style,
        doc,
        win,
        rules,
        offsetX,
        offsetY,
        clip,
        depth + 1,
        budget,
      )) {
        children.push(captured);
      }
    }
  }

  const afterPseudo = capturePseudoElement(node, "after", rect, win, budget);

  if (afterPseudo !== undefined) children.push(afterPseudo);

  const offsetWidth = node.offsetWidth ?? 0;
  const offsetHeight = node.offsetHeight ?? 0;

  const unrotatedSize =
    style.transform !== "" && style.transform !== "none" && offsetWidth > 0 && offsetHeight > 0
      ? { width: offsetWidth, height: offsetHeight }
      : undefined;

  const href = tag === "A" ? sanitizeSafeUrl(node.getAttribute("href"), doc.baseURI) : undefined;
  const name = snapshotElementName(node);

  return [
    {
      kind: "element",
      tagName: tag,
      ...(name !== undefined && { name }),
      rect,
      ...(unrotatedSize !== undefined && { unrotatedSize }),
      style,
      children,
      ...(formControl.inputText !== undefined && { inputText: formControl.inputText }),
      ...(formControl.inputType !== undefined && { inputType: formControl.inputType }),
      ...(formControl.checked !== undefined && { checked: formControl.checked }),
      ...(href !== undefined && { href }),
    },
  ];
}

function buildCaptureResult(doc: WebSnapshotDocument, label: string): CaptureResult {
  const encoded = Effect.runSync(encodeWebSnapshot(doc));

  return {
    document: doc,
    encoded,
    label,
    width: Math.round(doc.viewportWidth),
    height: Math.round(doc.contentHeight),
    omissions: doc.omissions,
  };
}

function captureRoot(
  mode: WebSnapshotMode,
  target: CaptureDomElement,
  doc: CaptureDomDocument,
  win: CaptureDomWindow,
): CaptureResult {
  const budget: CaptureBudget = {
    nodeCount: 0,
    totalImageChars: 0,
    omissions: new Set<string>(),
  };

  const rules = indexDocumentStyleRules(doc, win);
  const htmlStyle = win.getComputedStyle(doc.documentElement);
  const htmlBackgroundColor = htmlStyle.backgroundColor;
  const htmlBackgroundImage = sanitizeBackgroundImageCss(htmlStyle.backgroundImage, budget);
  const sourceUrl = sanitizeSafeUrl(win.location.href, doc.baseURI);
  const pageTitle = clampTitle(doc.title);

  if (mode === "element") {
    const box = target.getBoundingClientRect();
    const width = Math.max(1, cleanNumber(box.width));
    const height = Math.max(1, cleanNumber(box.height));
    const targetStyle = readComputedStyle(win.getComputedStyle(target), budget);

    const captured = captureDomNode(
      target,
      targetStyle,
      doc,
      win,
      rules,
      -box.left,
      -box.top,
      undefined,
      0,
      budget,
    );

    const first = captured[0];

    const body: WebSnapshotElementNode =
      first !== undefined && first.kind === "element"
        ? first
        : {
            kind: "element",
            tagName: "DIV",
            name: elementLabel(target),
            rect: { x: 0, y: 0, width, height },
            style: targetStyle,
            children: first === undefined ? [] : [first],
          };

    const label = snapshotElementName(target) ?? elementLabel(target);

    const snapshot: WebSnapshotDocument = {
      version: webSnapshotClipboardVersion,
      mode: "element",
      title: clampTitle(label) ?? "Element snapshot",
      ...(sourceUrl !== undefined && { sourceUrl }),
      viewportWidth: width,
      contentHeight: height,
      htmlBackgroundColor,
      htmlBackgroundImage,
      body,
      omissions: Array.from(budget.omissions),
    };

    return buildCaptureResult(snapshot, label);
  }

  const bodyEl = doc.body ?? doc.documentElement;
  const bodyComputed = win.getComputedStyle(bodyEl);
  const bodyStyle = readComputedStyle(bodyComputed, budget);

  if (mode === "viewport") {
    const width = Math.max(1, cleanNumber(win.innerWidth));
    const height = Math.max(1, cleanNumber(win.innerHeight));
    const clip: ViewportClip = { left: 0, top: 0, right: width, bottom: height };
    const children: WebSnapshotNode[] = [];

    for (const child of Array.from(bodyEl.childNodes)) {
      for (const captured of captureDomNode(
        child,
        bodyStyle,
        doc,
        win,
        rules,
        0,
        0,
        clip,
        1,
        budget,
      )) {
        children.push(captured);
      }
    }

    const snapshot: WebSnapshotDocument = {
      version: webSnapshotClipboardVersion,
      mode: "viewport",
      title: clampTitle((pageTitle ?? "Page") + " (visible)") ?? "Visible area",
      ...(sourceUrl !== undefined && { sourceUrl }),
      viewportWidth: width,
      contentHeight: height,
      htmlBackgroundColor,
      htmlBackgroundImage,
      body: {
        kind: "element",
        tagName: "BODY",
        rect: { x: 0, y: 0, width, height },
        style: { ...bodyStyle, display: "block", overflow: "hidden" },
        children,
      },
      omissions: Array.from(budget.omissions),
    };

    return buildCaptureResult(snapshot, "Visible area");
  }

  const width = Math.max(1, cleanNumber(Math.max(win.innerWidth, doc.documentElement.scrollWidth)));

  const height = Math.max(
    1,
    cleanNumber(Math.max(win.innerHeight, doc.documentElement.scrollHeight, bodyEl.scrollHeight)),
  );

  const offsetX = win.scrollX;
  const offsetY = win.scrollY;
  const children: WebSnapshotNode[] = [];

  for (const child of Array.from(bodyEl.childNodes)) {
    for (const captured of captureDomNode(
      child,
      bodyStyle,
      doc,
      win,
      rules,
      offsetX,
      offsetY,
      undefined,
      1,
      budget,
    )) {
      children.push(captured);
    }
  }

  const snapshot: WebSnapshotDocument = {
    version: webSnapshotClipboardVersion,
    mode: "page",
    title: pageTitle ?? "Web page",
    ...(sourceUrl !== undefined && { sourceUrl }),
    viewportWidth: width,
    contentHeight: height,
    htmlBackgroundColor,
    htmlBackgroundImage,
    body: {
      kind: "element",
      tagName: "BODY",
      rect: { x: 0, y: 0, width, height },
      style: bodyStyle,
      children,
    },
    omissions: Array.from(budget.omissions),
  };

  return buildCaptureResult(snapshot, pageTitle ?? "Full page");
}

/** Capture one picked element from the live DOM into a validated clipboard snapshot payload. */
export function captureElement(element: CaptureDomElement): CaptureResult {
  const doc = element.ownerDocument;
  const win = doc?.defaultView ?? null;

  if (doc === null || win === null)
    throw new Error("Snapshot capture requires an active browser window.");

  return captureRoot("element", element, doc, win);
}

/** Capture only the currently visible browser viewport into a validated clipboard snapshot payload. */
export function captureViewport(doc: CaptureDomDocument, win: CaptureDomWindow): CaptureResult {
  return captureRoot("viewport", doc.body ?? doc.documentElement, doc, win);
}

/** Capture the entire scrolled document into a validated clipboard snapshot payload. */
export function captureFullPage(doc: CaptureDomDocument, win: CaptureDomWindow): CaptureResult {
  return captureRoot("page", doc.body ?? doc.documentElement, doc, win);
}
