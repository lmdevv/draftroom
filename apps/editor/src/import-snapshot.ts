import { Array as Arr, Effect, Equal, Match, Option, Predicate, Schema, Struct } from "effect";
import {
  FontAxes,
  FontFeatures,
  GridDefinition,
  GridPlacement,
  ImageFill,
  SafeUrl,
  TextUnderline,
  blendModes,
  borderInsets,
  borderStyles,
  colorSpaceOf,
  decodeWebSnapshot,
  fontFamilyFor,
  forbiddenWebSnapshotTags,
  isTypeMetric,
  newLayer,
  outlineStyles,
  parseFilterCss,
  fixedSizing,
  parentContentBox,
  relativeSizing,
  sharedPins,
  sliceTextRuns,
  underlineBounds,
  underlineStyles,
  validTextRuns,
  type BasicAlign,
  type Border,
  type BorderEdge,
  type StretchShares,
  type Fill,
  type FillPaint,
  type GradientBox,
  type Layer,
  type LayerId,
  type Outline,
  type Point,
  type RowAlign,
  type TextLayout,
  type TextRun,
  type Typography,
  type WebSnapshotDocument,
  type WebSnapshotExternalImage,
  type WebSnapshotImage,
  type WebSnapshotMode,
  type WebSnapshotRect,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { parseRadius } from "./corners.ts";
import { inline } from "./html-tags.ts";
import { importBackgrounds } from "./import-backgrounds.ts";
import { importGradient } from "./import-gradient.ts";
import { importColor, importShadows, importStroke } from "./import-paint.ts";
import { importSvg } from "./import-svg.ts";
import { webFontFor } from "./web-fonts.ts";

/** Failure returned when a web snapshot cannot be parsed, measured, or converted into layers. */
class SnapshotImportError extends Schema.TaggedError<
  SnapshotImportError,
  { readonly brand: unique symbol }
>()("SnapshotImportError", { reason: Schema.String }) {}

/** Minimum supported capture viewport width in CSS pixels. */
export const minSnapshotViewportWidth = 240;

/** Maximum supported capture viewport width in CSS pixels. */
export const maxSnapshotViewportWidth = 4096;

/** Default desktop capture viewport width in CSS pixels. */
export const defaultSnapshotViewportWidth = 1440;

/** Validated viewport width used to size the offscreen snapshot capture sandbox. */
export const SnapshotViewportWidth = Schema.Int.check(
  Schema.isBetween({ minimum: minSnapshotViewportWidth, maximum: maxSnapshotViewportWidth }),
);

/** Named viewport preset shown in the web snapshot import dialog. */
export type SnapshotViewportPreset = {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
};

/** Standard desktop, laptop, tablet, and mobile capture widths. */
export const snapshotViewportPresets: readonly SnapshotViewportPreset[] = [
  { id: "desktop", label: "Desktop", width: 1440, height: 900 },
  { id: "laptop", label: "Laptop", width: 1280, height: 800 },
  { id: "tablet", label: "Tablet", width: 768, height: 1024 },
  { id: "mobile", label: "Mobile", width: 390, height: 844 },
];

/** Options controlling where and at what viewport width a web snapshot is captured. */
export type SnapshotCaptureOptions = {
  readonly viewportWidth?: number;
  readonly origin: Point;
  readonly name?: string;
};

/** Measured viewport-space bounding box of a DOM node inside the sandboxed iframe. */
type SnapshotRect = WebSnapshotRect;

/** Subset of computed CSS properties extracted from `getComputedStyle()` for layer conversion. */
export type SnapshotStyle = WebSnapshotStyle;

/** Decoded inline raster data URI and its intrinsic pixel dimensions. */
type SnapshotImageAsset = WebSnapshotImage;

/** Measured node captured from a live page or the sandboxed document tree. */
export type SnapshotNode =
  | {
      readonly kind: "element";
      readonly tagName: string;
      readonly name?: string | undefined;
      readonly rect: SnapshotRect;
      readonly unrotatedSize?: { readonly width: number; readonly height: number };
      readonly style: SnapshotStyle;
      readonly children: readonly SnapshotNode[];
      readonly image?: SnapshotImageAsset;
      readonly externalImage?: WebSnapshotExternalImage;
      readonly backgroundAsset?: SnapshotImageAsset;
      readonly inputText?: string;
      readonly inputType?: string;
      readonly checked?: boolean;
      readonly href?: SafeUrl;
      readonly pseudo?: "before" | "after";
    }
  | {
      readonly kind: "text";
      readonly text: string;
      readonly rect: SnapshotRect;
      readonly style: SnapshotStyle;
    }
  | {
      readonly kind: "svg";
      readonly name?: string | undefined;
      readonly markup: string;
      readonly rect: SnapshotRect;
      readonly style: SnapshotStyle;
    };

/** Complete measured web snapshot ready for pure conversion into native Draftroom layers. */
export type SnapshotDocument = {
  readonly mode?: WebSnapshotMode;
  readonly title?: string | undefined;
  readonly sourceUrl?: SafeUrl;
  readonly viewportWidth: number;
  readonly contentHeight: number;
  readonly htmlBackgroundColor: string;
  readonly htmlBackgroundImage: string;
  readonly body: Extract<SnapshotNode, { readonly kind: "element" }>;
  readonly omissions: readonly string[];
};

/** Sanitized CSS output together with any blocked external resource categories. */
export type SanitizedStylesheet = {
  readonly css: string;
  readonly omissions: readonly string[];
};

/** CSP-hardened `srcdoc` document prepared for offline iframe measurement. */
export type PreparedSnapshotDocument = {
  readonly srcdoc: string;
  readonly title: string | undefined;
  readonly omissions: readonly string[];
};

type RotationExtraction = {
  readonly angle: number;
  readonly unsupported: boolean;
};

type SnapshotBorderResult = {
  readonly border: Border | undefined;
  readonly skipped: boolean;
};

type SnapshotRadiusResult = {
  readonly radius: Layer["radius"];
  readonly supported: boolean;
};

type SnapshotLayoutResult = {
  readonly layout: NonNullable<Layer["layout"]>;
  readonly autoLayout: boolean;
};

type ElementNodeExtras = {
  unrotatedSize?: { readonly width: number; readonly height: number };
  image?: SnapshotImageAsset;
  externalImage?: WebSnapshotExternalImage;
  backgroundAsset?: SnapshotImageAsset;
  inputText?: string;
  inputType?: string;
  checked?: boolean;
  href?: SafeUrl;
  pseudo?: "before" | "after";
};

/** Result of importing a web snapshot into validated native Draftroom layers. */
type SnapshotImportResult = {
  readonly layers: readonly [Layer, ...Layer[]];
  readonly root: LayerId;
  readonly omissions: readonly string[];
};

const snapshotCsp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;";

const draftroomMarkers =
  /data-draftroom-|layer-name\s*=|data-final-line|x-paper-clone|x-draftroom-clone/i;

const forbiddenFrameTags = new Set([
  "IFRAME",
  "FRAME",
  "FRAMESET",
  "OBJECT",
  "EMBED",
  "APPLET",
  "PORTAL",
]);

const forbiddenMediaTags = new Set(["VIDEO", "AUDIO", "CANVAS"]);

const fontFamilies: ReadonlyMap<string, Typography["family"]> = new Map([
  ["inter var", "Inter Variable"],
  ["inter", "Inter Variable"],
  ["source serif 4", "Source Serif 4 Variable"],
  ["jetbrains mono", "JetBrains Mono Variable"],
  ["paper mono", "Paper Mono"],
  ["system-ui", "system-ui"],
  ["-apple-system", "system-ui"],
  ["blinkmacsystemfont", "system-ui"],
  ["sans-serif", "sans-serif"],
  ["arial", "sans-serif"],
  ["helvetica", "sans-serif"],
  ["serif", "serif"],
  ["times new roman", "serif"],
  ["georgia", "serif"],
  ["monospace", "monospace"],
  ["courier new", "monospace"],
  ["menlo", "monospace"],
]);

const textAlignments: ReadonlyMap<string, Typography["align"]> = new Map([
  ["left", "left"],
  ["start", "left"],
  ["center", "center"],
  ["right", "right"],
  ["end", "right"],
  ["justify", "justify"],
  ["justify-all", "justify"],
]);

const textTransforms: ReadonlyMap<string, Typography["transform"]> = new Map([
  ["none", "none"],
  ["uppercase", "uppercase"],
  ["lowercase", "lowercase"],
  ["capitalize", "capitalize"],
]);

const isValidRasterDataUri = Schema.is(ImageFill.fields.src);

function addOmission(omissions: Set<string>, label: string) {
  omissions.add(label);
}

function isAllowedDataUrl(raw: string): boolean {
  const value = raw.trim();

  return (
    value.startsWith("#") ||
    isValidRasterDataUri(value) ||
    /^data:image\/svg\+xml(?:\s*;|,)/i.test(value) ||
    /^data:(?:font\/|application\/(?:font-|x-font-|vnd\.ms-fontobject))/i.test(value)
  );
}

function isDangerousUri(raw: string): boolean {
  let normalized = "";

  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);

    if (code > 32) normalized += raw.charAt(i).toLowerCase();
  }

  return (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html")
  );
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();

  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Detect whether pasted or opened HTML is a stylesheet-backed web snapshot rather than a
 * Draftroom round-trip export or plain inline-styled snippet.
 */
export function isWebSnapshotMarkup(source: string): boolean {
  if (draftroomMarkers.test(source)) return false;

  const styles = source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi);

  for (const match of styles) {
    const raw = match[1] ?? "";
    const withoutComments = raw.replace(/\/\*[\s\S]*?\*\//g, "");
    const withoutFontFace = withoutComments.replace(/@font-face\s*\{[^}]*\}/gi, "");

    if (/[^{}\s][^{]*\{[^}]+\}/.test(withoutFontFace)) return true;
  }

  return false;
}

/**
 * Strip `@import` directives and external `url(...)` references from CSS while keeping safe
 * inline data URIs and gradients intact.
 */
export function sanitizeSnapshotStylesheet(css: string): SanitizedStylesheet {
  const omissions = new Set<string>();

  const withoutImports = css.replace(
    /@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')[^;\n]*;?/gi,
    () => {
      addOmission(omissions, "external stylesheets");

      return "";
    },
  );

  const sanitized = withoutImports.replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi,
    (
      full,
      doubleQuoted: string | undefined,
      singleQuoted: string | undefined,
      bare: string | undefined,
    ) => {
      const target = (doubleQuoted ?? singleQuoted ?? bare ?? "").trim();

      if (target === "" || isAllowedDataUrl(target)) return full;

      if (isDangerousUri(target)) addOmission(omissions, "scripts");
      else addOmission(omissions, "external assets");

      return "none";
    },
  );

  return { css: sanitized, omissions: Array.from(omissions) };
}

function serializeSanitizedAttrs(element: Element): string {
  let result = "";

  for (const attr of element.attributes) {
    result += " " + attr.name + '="' + escapeHtmlAttr(attr.value) + '"';
  }

  return result;
}

function sanitizeInertDom(source: string): PreparedSnapshotDocument {
  const omissions = new Set<string>();
  const parser = new DOMParser();
  const parsed = parser.parseFromString(source, "text/html");
  const titleText = parsed.title.trim();
  const title = titleText === "" ? undefined : titleText;
  const styleBlocks: string[] = [];

  for (const node of Array.from(parsed.querySelectorAll("script"))) {
    addOmission(omissions, "scripts");
    node.remove();
  }

  for (const node of Array.from(parsed.querySelectorAll("noscript, base, meta"))) {
    node.remove();
  }

  for (const node of Array.from(parsed.querySelectorAll("link"))) {
    const rel = (node.getAttribute("rel") ?? "").toLowerCase();
    const href = (node.getAttribute("href") ?? "").trim();

    if (rel.includes("stylesheet") || href !== "") addOmission(omissions, "external stylesheets");
    node.remove();
  }

  for (const style of Array.from(parsed.querySelectorAll("style"))) {
    const cleaned = sanitizeSnapshotStylesheet(style.textContent);

    for (const item of cleaned.omissions) addOmission(omissions, item);

    if (cleaned.css.trim() !== "") styleBlocks.push(cleaned.css);
    style.remove();
  }

  const allElements = Array.from(parsed.querySelectorAll("*"));

  for (const element of allElements) {
    const upper = element.tagName.toUpperCase();

    if (forbiddenFrameTags.has(upper)) {
      addOmission(omissions, "embedded frames");
      element.remove();
      continue;
    }

    if (forbiddenMediaTags.has(upper)) {
      addOmission(omissions, "unsupported media");
      element.remove();
      continue;
    }

    for (const attr of Array.from(element.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();

      if (name.startsWith("on")) {
        addOmission(omissions, "scripts");
        element.removeAttribute(attr.name);
        continue;
      }

      if (name === "style") {
        const cleaned = sanitizeSnapshotStylesheet(value);

        for (const item of cleaned.omissions) addOmission(omissions, item);
        element.setAttribute("style", cleaned.css);
        continue;
      }

      if (name === "srcset") {
        if (value !== "") addOmission(omissions, "external images");
        element.removeAttribute(attr.name);
        continue;
      }

      if (name === "src" && upper === "IMG") {
        if (value === "") {
          element.removeAttribute(attr.name);
          continue;
        }

        if (isDangerousUri(value)) {
          addOmission(omissions, "scripts");
          element.removeAttribute(attr.name);
          element.setAttribute("data-draftroom-omitted", "external-image");
          continue;
        }

        if (!isValidRasterDataUri(value) && !/^data:image\/svg\+xml(?:\s*;|,)/i.test(value)) {
          addOmission(omissions, "external images");
          element.removeAttribute(attr.name);
          element.setAttribute("data-draftroom-omitted", "external-image");
        }

        continue;
      }

      if (name === "href" || name === "xlink:href" || name === "action" || name === "formaction") {
        if (isDangerousUri(value)) {
          addOmission(omissions, "scripts");
          element.removeAttribute(attr.name);
        }

        continue;
      }

      if (name === "src" || name === "poster" || name === "data" || name === "background") {
        if (value !== "" && !isAllowedDataUrl(value)) {
          if (isDangerousUri(value)) addOmission(omissions, "scripts");
          else addOmission(omissions, "external assets");
          element.removeAttribute(attr.name);
        }
      }
    }
  }

  const htmlAttrs = serializeSanitizedAttrs(parsed.documentElement);
  const bodyAttrs = serializeSanitizedAttrs(parsed.body);
  const stylesMarkup = styleBlocks.map((block) => "<style>" + block + "</style>").join("\n");

  const srcdoc =
    "<!doctype html>\n<html" +
    htmlAttrs +
    '>\n<head>\n<meta charset="utf-8" />\n<meta http-equiv="Content-Security-Policy" content="' +
    snapshotCsp +
    '" />\n<style>html, body { margin: 0; padding: 0; }</style>\n' +
    stylesMarkup +
    "\n</head>\n<body" +
    bodyAttrs +
    ">" +
    parsed.body.innerHTML +
    "</body>\n</html>";

  return { srcdoc, title, omissions: Array.from(omissions) };
}

function sanitizeHtmlString(source: string): PreparedSnapshotDocument {
  const omissions = new Set<string>();
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  const rawTitle = titleMatch?.[1]?.trim();
  const title = rawTitle !== undefined && rawTitle !== "" ? rawTitle : undefined;
  const styleBlocks: string[] = [];

  let cleaned = source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, () => {
    addOmission(omissions, "scripts");

    return "";
  });

  cleaned = cleaned.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "");
  cleaned = cleaned.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, "");

  cleaned = cleaned.replace(
    /<(iframe|frame|frameset|object|embed|applet|portal)\b[^>]*>(?:[\s\S]*?<\/\1>)?/gi,
    () => {
      addOmission(omissions, "embedded frames");

      return "";
    },
  );

  cleaned = cleaned.replace(/<(video|audio|canvas)\b[^>]*>(?:[\s\S]*?<\/\1>)?/gi, () => {
    addOmission(omissions, "unsupported media");

    return "";
  });

  cleaned = cleaned.replace(/<link\b[^>]*>/gi, (tag) => {
    if (/stylesheet|href\s*=/i.test(tag)) addOmission(omissions, "external stylesheets");

    return "";
  });

  cleaned = cleaned.replace(/<(?:base|meta)\b[^>]*>/gi, "");

  cleaned = cleaned.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_full, css: string) => {
    const result = sanitizeSnapshotStylesheet(css);

    for (const item of result.omissions) addOmission(omissions, item);

    if (result.css.trim() !== "") styleBlocks.push(result.css);

    return "";
  });

  cleaned = cleaned.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => {
    addOmission(omissions, "scripts");

    return "";
  });

  cleaned = cleaned.replace(
    /\s+(href|xlink:href|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (
      full,
      _name: string,
      dq: string | undefined,
      sq: string | undefined,
      bare: string | undefined,
    ) => {
      const value = (dq ?? sq ?? bare ?? "").trim();

      if (isDangerousUri(value)) {
        addOmission(omissions, "scripts");

        return "";
      }

      return full;
    },
  );

  cleaned = cleaned.replace(/<img\b([^>]*)>/gi, (_full, attrs: string) => {
    let next = attrs.replace(/\s+srcset\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => {
      addOmission(omissions, "external images");

      return "";
    });

    next = next.replace(
      /\s+src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
      (match, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
        const value = (dq ?? sq ?? bare ?? "").trim();

        if (value === "") return "";

        if (isDangerousUri(value)) {
          addOmission(omissions, "scripts");

          return ' data-draftroom-omitted="external-image"';
        }

        if (isValidRasterDataUri(value) || /^data:image\/svg\+xml(?:\s*;|,)/i.test(value))
          return match;
        addOmission(omissions, "external images");

        return ' data-draftroom-omitted="external-image"';
      },
    );

    return "<img" + next + ">";
  });

  cleaned = cleaned.replace(
    /\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_full, dq: string | undefined, sq: string | undefined) => {
      const raw = dq ?? sq ?? "";
      const result = sanitizeSnapshotStylesheet(raw);

      for (const item of result.omissions) addOmission(omissions, item);

      return ' style="' + escapeHtmlAttr(result.css) + '"';
    },
  );

  const bodyMatch = /<body\b([^>]*)>([\s\S]*?)<\/body>/i.exec(cleaned);
  const bodyAttrs = bodyMatch?.[1] ?? "";

  const bodyHtml =
    bodyMatch?.[2] ??
    cleaned
      .replace(/<!doctype[^>]*>/gi, "")
      .replace(/<\/?(?:html|head|body)\b[^>]*>/gi, "")
      .trim();

  const stylesMarkup = styleBlocks.map((block) => "<style>" + block + "</style>").join("\n");

  const srcdoc =
    '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8" />\n<meta http-equiv="Content-Security-Policy" content="' +
    snapshotCsp +
    '" />\n<style>html, body { margin: 0; padding: 0; }</style>\n' +
    stylesMarkup +
    "\n</head>\n<body" +
    bodyAttrs +
    ">" +
    bodyHtml +
    "</body>\n</html>";

  return { srcdoc, title, omissions: Array.from(omissions) };
}

/**
 * Sanitize an untrusted HTML + CSS snapshot into a CSP-locked, script-free `srcdoc` document
 * suitable for offline rendering in a sandboxed iframe.
 */
export function prepareSnapshotDocument(source: string): PreparedSnapshotDocument {
  return "DOMParser" in globalThis ? sanitizeInertDom(source) : sanitizeHtmlString(source);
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

function sanitizeSvgString(markup: string, omissions: Set<string>): string {
  let cleaned = markup.replace(
    /<(script|foreignObject|iframe|frame|frameset|object|embed|applet|portal|audio|video)\b[^>]*>(?:[\s\S]*?<\/\1>)?/gi,
    (_full, tag: string) => {
      addOmission(
        omissions,
        tag.toLowerCase() === "script" ? "scripts" : "unsupported SVG elements",
      );

      return "";
    },
  );

  cleaned = cleaned.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_full, css: string) => {
    const result = sanitizeSnapshotStylesheet(css);

    for (const item of result.omissions) addOmission(omissions, item);

    return result.css.trim() === "" ? "" : "<style>" + result.css + "</style>";
  });

  cleaned = cleaned.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => {
    addOmission(omissions, "scripts");

    return "";
  });

  cleaned = cleaned.replace(
    /\s+(href|xlink:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (
      full,
      _name: string,
      dq: string | undefined,
      sq: string | undefined,
      bare: string | undefined,
    ) => {
      const value = (dq ?? sq ?? bare ?? "").trim();

      if (value === "" || value.startsWith("#") || isAllowedDataUrl(value)) return full;

      if (isDangerousUri(value)) addOmission(omissions, "scripts");
      else addOmission(omissions, "external assets");

      return "";
    },
  );

  cleaned = cleaned.replace(
    /\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_full, dq: string | undefined, sq: string | undefined) => {
      const result = sanitizeSnapshotStylesheet(dq ?? sq ?? "");

      for (const item of result.omissions) addOmission(omissions, item);

      return ' style="' + escapeHtmlAttr(result.css) + '"';
    },
  );

  return cleaned;
}

/**
 * Strip scripts, event handlers, foreign objects, and external subresources from inline SVG
 * markup before handing it to the SVG importer.
 */
export function sanitizeSnapshotSvg(markup: string, omissions: Set<string>): string {
  if (!("DOMParser" in globalThis)) return sanitizeSvgString(markup, omissions);
  const parser = new DOMParser();
  const parsed = parser.parseFromString(markup, "image/svg+xml");

  if (parsed.querySelector("parsererror") !== null) return sanitizeSvgString(markup, omissions);
  const root = parsed.documentElement;

  if (root.localName.toLowerCase() !== "svg") return "";

  for (const element of Array.from(root.querySelectorAll("*"))) {
    const upper = element.tagName.toUpperCase();

    if (forbiddenSvgTags.has(upper)) {
      addOmission(omissions, upper === "SCRIPT" ? "scripts" : "unsupported SVG elements");
      element.remove();
      continue;
    }

    if (upper === "STYLE") {
      const cleaned = sanitizeSnapshotStylesheet(element.textContent);

      for (const item of cleaned.omissions) addOmission(omissions, item);
      element.textContent = cleaned.css;
      continue;
    }

    for (const attr of Array.from(element.attributes)) {
      const lower = attr.name.toLowerCase();
      const value = attr.value.trim();

      if (lower.startsWith("on")) {
        addOmission(omissions, "scripts");
        element.removeAttribute(attr.name);
        continue;
      }

      if (lower === "style") {
        const cleaned = sanitizeSnapshotStylesheet(value);

        for (const item of cleaned.omissions) addOmission(omissions, item);
        element.setAttribute("style", cleaned.css);
        continue;
      }

      if (lower === "href" || lower === "xlink:href" || lower === "src") {
        if (value !== "" && !value.startsWith("#") && !isAllowedDataUrl(value)) {
          if (isDangerousUri(value)) addOmission(omissions, "scripts");
          else addOmission(omissions, "external assets");
          element.removeAttribute(attr.name);
        }
      }
    }
  }

  for (const attr of Array.from(root.attributes)) {
    const lower = attr.name.toLowerCase();

    if (lower.startsWith("on")) {
      addOmission(omissions, "scripts");
      root.removeAttribute(attr.name);
    } else if (lower === "style") {
      const cleaned = sanitizeSnapshotStylesheet(attr.value);

      for (const item of cleaned.omissions) addOmission(omissions, item);
      root.setAttribute("style", cleaned.css);
    }
  }

  return new XMLSerializer().serializeToString(root);
}

function sanitizeSnapshotStyle(style: SnapshotStyle, omissions: Set<string>): SnapshotStyle {
  if (style.backgroundImage === "" || style.backgroundImage === "none") return style;
  const cleaned = sanitizeSnapshotStylesheet(style.backgroundImage);

  for (const item of cleaned.omissions) addOmission(omissions, item);

  return cleaned.css === style.backgroundImage ? style : { ...style, backgroundImage: cleaned.css };
}

function sanitizeSnapshotNode(
  node: SnapshotNode,
  omissions: Set<string>,
): SnapshotNode | undefined {
  if (node.kind === "text") return node;

  if (node.kind === "svg") {
    const markup = sanitizeSnapshotSvg(node.markup, omissions);

    if (markup.trim() === "") return undefined;

    return {
      ...node,
      markup,
      style: sanitizeSnapshotStyle(node.style, omissions),
    };
  }

  if (forbiddenWebSnapshotTags.has(node.tagName)) {
    addOmission(omissions, node.tagName === "SCRIPT" ? "scripts" : "embedded frames");

    return undefined;
  }

  if (forbiddenMediaTags.has(node.tagName)) {
    addOmission(omissions, "unsupported media");

    return undefined;
  }

  const style = sanitizeSnapshotStyle(node.style, omissions);
  const children: SnapshotNode[] = [];

  for (const child of node.children) {
    const cleaned = sanitizeSnapshotNode(child, omissions);

    if (cleaned !== undefined) children.push(cleaned);
  }

  const image =
    node.image !== undefined && isValidRasterDataUri(node.image.src) ? node.image : undefined;

  if (node.image !== undefined && image === undefined) addOmission(omissions, "external images");

  const backgroundAsset =
    node.backgroundAsset !== undefined && isValidRasterDataUri(node.backgroundAsset.src)
      ? node.backgroundAsset
      : undefined;

  if (node.backgroundAsset !== undefined && backgroundAsset === undefined)
    addOmission(omissions, "external assets");

  if (node.externalImage !== undefined) {
    const label = Match.value(node.externalImage.reason).pipe(
      Match.when("cross-origin", () => "cross-origin images"),
      Match.when("too-large", () => "oversized images"),
      Match.when("not-loaded", () => "unloaded images"),
      Match.exhaustive,
    );

    addOmission(omissions, label);
  }

  const href = node.href !== undefined && Schema.is(SafeUrl)(node.href) ? node.href : undefined;

  return {
    kind: "element",
    tagName: node.tagName,
    ...(node.name !== undefined && { name: node.name }),
    rect: node.rect,
    ...(node.unrotatedSize !== undefined && { unrotatedSize: node.unrotatedSize }),
    style,
    children,
    ...(image !== undefined && { image }),
    ...(node.externalImage !== undefined && { externalImage: node.externalImage }),
    ...(backgroundAsset !== undefined && { backgroundAsset }),
    ...(node.inputText !== undefined && { inputText: node.inputText }),
    ...(node.inputType !== undefined && { inputType: node.inputType }),
    ...(node.checked !== undefined && { checked: node.checked }),
    ...(href !== undefined && { href }),
    ...(node.pseudo !== undefined && { pseudo: node.pseudo }),
  };
}

/**
 * Sanitize an untrusted decoded {@link WebSnapshotDocument} with the same rules applied to
 * pasted HTML: strip scripts, event handlers, dangerous URIs, external CSS assets, and
 * unsafe SVG content while preserving valid captured geometry and styles.
 */
function sanitizeWebSnapshotDocument(doc: WebSnapshotDocument): SnapshotDocument {
  const omissions = new Set<string>(doc.omissions);
  const cleanedHtmlBg = sanitizeSnapshotStylesheet(doc.htmlBackgroundImage);

  for (const item of cleanedHtmlBg.omissions) addOmission(omissions, item);

  const sanitizedBody = sanitizeSnapshotNode(doc.body, omissions);

  const body: Extract<SnapshotNode, { readonly kind: "element" }> =
    sanitizedBody !== undefined && sanitizedBody.kind === "element"
      ? sanitizedBody
      : {
          kind: "element",
          tagName: "DIV",
          rect: doc.body.rect,
          style: sanitizeSnapshotStyle(doc.body.style, omissions),
          children: [],
        };

  return {
    mode: doc.mode,
    title: doc.title,
    ...(doc.sourceUrl !== undefined && { sourceUrl: doc.sourceUrl }),
    viewportWidth: doc.viewportWidth,
    contentHeight: doc.contentHeight,
    htmlBackgroundColor: doc.htmlBackgroundColor,
    htmlBackgroundImage: cleanedHtmlBg.css,
    body,
    omissions: Array.from(omissions),
  };
}

function cleanNumber(value: number) {
  const rounded = Number(value.toFixed(2));

  return Object.is(rounded, -0) ? 0 : rounded;
}

function pixels(value: string): number | undefined {
  const trimmed = value.trim();

  if (trimmed === "0") return 0;

  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(trimmed)) return undefined;
  const n = Number.parseFloat(trimmed);

  return Number.isFinite(n) ? n : undefined;
}

function nonNegativePixels(value: string): number {
  const n = pixels(value);

  return n !== undefined && n > 0 ? cleanNumber(n) : 0;
}

function extractRotation(transform: string): RotationExtraction {
  const trimmed = transform.trim();

  if (trimmed === "" || trimmed === "none") return { angle: 0, unsupported: false };
  const rotate = /^rotate\((-?[\d.]+)deg\)$/.exec(trimmed)?.[1];

  if (rotate !== undefined) {
    const angle = Number(rotate);

    return Number.isFinite(angle)
      ? { angle: cleanNumber(angle), unsupported: false }
      : { angle: 0, unsupported: true };
  }

  const matrix =
    /^matrix\(\s*(-?[\d.e+-]+)\s*,\s*(-?[\d.e+-]+)\s*,\s*(-?[\d.e+-]+)\s*,\s*(-?[\d.e+-]+)\s*,\s*(-?[\d.e+-]+)\s*,\s*(-?[\d.e+-]+)\s*\)$/.exec(
      trimmed,
    );

  if (!matrix) return { angle: 0, unsupported: true };
  const a = Number(matrix[1]);
  const b = Number(matrix[2]);
  const c = Number(matrix[3]);
  const d = Number(matrix[4]);
  const tx = Number(matrix[5]);
  const ty = Number(matrix[6]);

  if (![a, b, c, d, tx, ty].every(Number.isFinite)) return { angle: 0, unsupported: true };

  // Identity or pure translation already reflects in getBoundingClientRect().
  if (Math.abs(a - 1) < 1e-3 && Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3 && Math.abs(d - 1) < 1e-3)
    return { angle: 0, unsupported: false };

  const rigid =
    Math.abs(a - d) < 1e-3 && Math.abs(b + c) < 1e-3 && Math.abs(Math.hypot(a, b) - 1) < 1e-3;

  if (!rigid) return { angle: 0, unsupported: true };

  return { angle: cleanNumber((Math.atan2(b, a) * 180) / Math.PI), unsupported: false };
}

function basicAlignment(value: string): BasicAlign {
  if (value === "center") return "center";

  return value === "end" || value === "flex-end" ? "end" : "start";
}

function rowAlignment(value: string): RowAlign {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");

  if (normalized === "baseline" || normalized === "first baseline") return "baseline";

  if (normalized === "last baseline") return "last baseline";

  return basicAlignment(normalized);
}

function lineAlignment(value: string): NonNullable<NonNullable<Layer["layout"]>["wrap"]>["align"] {
  switch (value) {
    case "space-around":
    case "space-between":
    case "space-evenly":
      return value;
    case "normal":
    case "stretch":
    case "":
      return "stretch";
    default:
      return basicAlignment(value);
  }
}

function isFlexDisplay(display: string) {
  return display === "flex" || display === "inline-flex";
}

function isGridDisplay(display: string) {
  return display === "grid" || display === "inline-grid";
}

function stripTrackLineNames(tracks: string): string {
  return tracks
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function gridPlacement(start: string, end: string) {
  const from = start.trim() || "auto";
  const to = end.trim();

  return to === "" || to === "auto" ? from : from + " / " + to;
}

function paddingFields(style: SnapshotStyle) {
  const top = nonNegativePixels(style.paddingTop);
  const right = nonNegativePixels(style.paddingRight);
  const bottom = nonNegativePixels(style.paddingBottom);
  const left = nonNegativePixels(style.paddingLeft);

  if (top === right && top === bottom && top === left) return { padding: top };

  return { padding: top, paddingSides: { right, bottom, left } };
}

function snapshotBorder(
  style: SnapshotStyle,
  current: { readonly color: string; readonly opacity: number },
): SnapshotBorderResult {
  let skipped = false;

  function readEdge(widthRaw: string, styleRaw: string, colorRaw: string): BorderEdge {
    const kind = styleRaw.trim().toLowerCase();
    const color = importColor(colorRaw);
    const paint = color ?? current;

    if (kind === "" || kind === "none" || kind === "hidden" || kind === "initial")
      return importStroke(0, paint);
    const pattern = borderStyles.find((value) => value === kind);
    const size = pixels(widthRaw);

    if (!pattern || size === undefined || size < 0) {
      skipped = true;

      return importStroke(0, paint);
    }

    if (size === 0) return importStroke(0, paint);
    const stroke = importStroke(cleanNumber(size), paint);

    return pattern === "solid" ? stroke : { ...stroke, style: pattern };
  }

  const top = readEdge(style.borderTopWidth, style.borderTopStyle, style.borderTopColor);
  const right = readEdge(style.borderRightWidth, style.borderRightStyle, style.borderRightColor);

  const bottom = readEdge(
    style.borderBottomWidth,
    style.borderBottomStyle,
    style.borderBottomColor,
  );

  const left = readEdge(style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor);
  const sides = [right, bottom, left];

  if (top.width === 0 && sides.every((edge) => edge.width === 0))
    return { border: undefined, skipped };

  const border: Border = sides.every((edge) => Equal.equals(edge, top))
    ? top
    : { ...top, sides: { right, bottom, left } };

  return { border, skipped };
}

function borderInsetsOf(border: Border | undefined) {
  return borderInsets(border);
}

/** The capture holds one embedded picture per element. */
function snapshotBackgrounds(
  style: SnapshotStyle,
  asset: SnapshotImageAsset | undefined,
  overColor: boolean,
  box: GradientBox,
) {
  return importBackgrounds(
    {
      image: style.backgroundImage,
      blendMode: style.backgroundBlendMode ?? "",
      size: style.backgroundSize,
      position: style.backgroundPosition,
      repeat: style.backgroundRepeat,
      clip: style.backgroundClip,
    },
    {
      overColor,
      box,
      padded: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].some(
        (side) => Number.parseFloat(side) > 0,
      ),
      loadImage: (url) =>
        asset !== undefined && asset.src === url ? decodeImageFill(asset, "cover") : undefined,
    },
  );
}

function resolveCornerRadius(raw: string, reference: number): number | undefined {
  const first = raw.trim().split(/\s+/)[0] ?? "0px";

  if (first === "" || first === "0") return 0;

  if (first.endsWith("%")) {
    const pct = Number.parseFloat(first);

    return Number.isFinite(pct) && pct >= 0 ? cleanNumber((reference * pct) / 100) : undefined;
  }

  const px = pixels(first);

  return px !== undefined && px >= 0 ? cleanNumber(px) : undefined;
}

function isCircularCorners(style: SnapshotStyle, width: number, height: number): boolean {
  const corners = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ];

  const minSide = Math.min(width, height);

  if (minSide <= 0) return false;

  return corners.every((raw) => {
    const first = raw.trim().split(/\s+/)[0] ?? "";

    if (first === "50%") return true;
    const px = pixels(first);

    return px !== undefined && px >= minSide / 2 - 0.5 && Math.abs(width - height) <= 1;
  });
}

function snapshotRadius(
  style: SnapshotStyle,
  width: number,
  height: number,
  kind: Layer["kind"],
): SnapshotRadiusResult {
  if (kind === "Ellipse") return { radius: 0, supported: true };
  const ref = Math.min(width, height);

  const values = [
    resolveCornerRadius(style.borderTopLeftRadius, ref),
    resolveCornerRadius(style.borderTopRightRadius, ref),
    resolveCornerRadius(style.borderBottomRightRadius, ref),
    resolveCornerRadius(style.borderBottomLeftRadius, ref),
  ];

  if (values.some((value) => value === undefined)) return { radius: 0, supported: false };

  const parsed = parseRadius(values.filter(Predicate.isNumber));

  if (parsed === undefined) return { radius: 0, supported: false };

  if (!Predicate.isNumber(parsed) && kind !== "Frame" && kind !== "Rectangle")
    return { radius: 0, supported: false };

  return { radius: parsed, supported: true };
}

function parseFontFamily(raw: string): Typography["family"] {
  for (const part of raw.split(",")) {
    const trimmed = part.trim().replace(/^["']|["']$/g, "");

    if (trimmed === "") continue;
    const normalized = trimmed.toLowerCase();

    const matched =
      webFontFor(normalized) ?? fontFamilies.get(normalized) ?? fontFamilyFor(trimmed);

    if (matched !== undefined) return matched;
  }

  return "Inter Variable";
}

const decodeAxes = Schema.decodeUnknownOption(FontAxes);

const decodeFeatures = Schema.decodeUnknownOption(FontFeatures);

const decodeUnderline = Schema.decodeUnknownOption(TextUnderline);

const underlineStyleSet = new Set<string>(underlineStyles);

function parseSnapshotOpticalSizing(raw: string | undefined): Typography["opticalSizing"] {
  const value = raw?.trim().toLowerCase();

  return value === "auto" || value === "none" ? value : undefined;
}

function parseSnapshotAxes(raw: string | undefined): Typography["axes"] {
  const value = raw?.trim() ?? "";

  if (value === "" || value.toLowerCase() === "normal") return undefined;
  const entries: Record<string, number> = {};

  for (const part of value.split(",")) {
    const match = /^\s*["']([^"']{4})["']\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/.exec(part);

    if (match?.[1] === undefined || match[2] === undefined) return undefined;
    const num = Number.parseFloat(match[2]);

    if (!Number.isFinite(num)) return undefined;
    entries[match[1]] = num;
  }

  if (Object.keys(entries).length === 0) return undefined;

  return Option.getOrUndefined(decodeAxes(entries));
}

function parseSnapshotFeatures(style: SnapshotStyle): Typography["features"] {
  const entries: Record<string, number> = {};

  const ligatures = (style.fontVariantLigatures ?? "").trim().toLowerCase().split(/\s+/);

  for (const token of ligatures) {
    if (token === "no-common-ligatures") entries["liga"] = 0;
    else if (token === "discretionary-ligatures") entries["dlig"] = 1;
    else if (token === "no-discretionary-ligatures") entries["dlig"] = 0;
    else if (token === "historical-ligatures") entries["hlig"] = 1;
    else if (token === "no-contextual") entries["calt"] = 0;
  }

  const numeric = (style.fontVariantNumeric ?? "").trim().toLowerCase().split(/\s+/);

  for (const token of numeric) {
    if (token === "lining-nums") entries["lnum"] = 1;
    else if (token === "oldstyle-nums") entries["onum"] = 1;
    else if (token === "proportional-nums") entries["pnum"] = 1;
    else if (token === "tabular-nums") entries["tnum"] = 1;
    else if (token === "diagonal-fractions") entries["frac"] = 1;
    else if (token === "stacked-fractions") entries["afrc"] = 1;
    else if (token === "ordinal") entries["ordn"] = 1;
    else if (token === "slashed-zero") entries["zero"] = 1;
  }

  const caps = (style.fontVariantCaps ?? "").trim().toLowerCase();

  if (caps === "small-caps") entries["smcp"] = 1;
  else if (caps === "all-small-caps") {
    entries["smcp"] = 1;
    entries["c2sc"] = 1;
  } else if (caps === "petite-caps") entries["pcap"] = 1;
  else if (caps === "titling-caps") entries["titl"] = 1;

  const raw = (style.fontFeatureSettings ?? "").trim();

  if (raw !== "" && raw.toLowerCase() !== "normal") {
    for (const part of raw.split(",")) {
      const match = /^\s*["']([^"']{4})["'](?:\s+(on|off|\d+))?\s*$/i.exec(part);

      if (match?.[1] === undefined) continue;
      const rawVal = match[2]?.toLowerCase();

      const num =
        rawVal === undefined || rawVal === "on"
          ? 1
          : rawVal === "off"
            ? 0
            : Number.parseInt(rawVal, 10);

      if (Number.isInteger(num)) entries[match[1]] = num;
    }
  }

  if (Object.keys(entries).length === 0) return undefined;

  return Option.getOrUndefined(decodeFeatures(entries));
}

function parseSnapshotUnderline(
  style: SnapshotStyle,
  textColor: { readonly color: string; readonly opacity: number },
): Typography["underline"] {
  const rawColor = (style.textDecorationColor ?? "").trim();
  const rawStyle = (style.textDecorationStyle ?? "").trim().toLowerCase();
  const rawThickness = (style.textDecorationThickness ?? "").trim().toLowerCase();
  const rawOffset = (style.textUnderlineOffset ?? "").trim().toLowerCase();

  let color: string | undefined;
  let opacity: number | undefined;
  let thickness: number | undefined;
  let offset: number | undefined;
  let lineStyle: NonNullable<Typography["underline"]>["style"];

  if (rawColor !== "") {
    const paint = importColor(rawColor);

    if (
      paint !== undefined &&
      (paint.color !== textColor.color || Math.abs(paint.opacity - textColor.opacity) > 1e-3)
    ) {
      color = paint.color;
      opacity = paint.opacity < 1 ? paint.opacity : undefined;
    }
  }

  if (rawStyle !== "" && rawStyle !== "solid" && underlineStyleSet.has(rawStyle)) {
    const matched = underlineStyles.find((item) => item === rawStyle);

    if (matched !== undefined) lineStyle = matched;
  }

  const thicknessPx = pixels(rawThickness);

  if (
    thicknessPx !== undefined &&
    thicknessPx >= underlineBounds.thicknessMin &&
    thicknessPx <= underlineBounds.thicknessMax
  ) {
    thickness = cleanNumber(thicknessPx);
  }

  const offsetPx = pixels(rawOffset);

  if (
    offsetPx !== undefined &&
    offsetPx >= underlineBounds.offsetMin &&
    offsetPx <= underlineBounds.offsetMax
  ) {
    offset = cleanNumber(offsetPx);
  }

  const next = {
    ...(color !== undefined && { color }),
    ...(color !== undefined && opacity !== undefined && { opacity }),
    ...(thickness !== undefined && { thickness }),
    ...(offset !== undefined && { offset }),
    ...(lineStyle !== undefined && { style: lineStyle }),
  };

  if (Object.keys(next).length === 0) return undefined;

  return Option.getOrUndefined(decodeUnderline(next));
}

function snapshotTextLayout(style: SnapshotStyle, tagName?: string): TextLayout {
  let layout: TextLayout = {};
  const ws = style.whiteSpace.trim().toLowerCase();
  const wrap = (style.textWrap ?? "").trim().toLowerCase();
  const wordBreak = (style.wordBreak ?? "").trim().toLowerCase();

  if (ws === "nowrap" || ws === "pre") layout = { textWrap: "none" };
  else if (wrap === "pretty" || wrap === "balance") layout = { textWrap: wrap };

  if (wordBreak === "keep-all") layout = { ...layout, keepWords: true };

  if (tagName === "TD" || tagName === "TH") {
    const vAlign = (style.verticalAlign ?? "").trim().toLowerCase();

    if (vAlign === "middle") layout = { ...layout, verticalAlign: "middle" };
    else if (vAlign === "bottom") layout = { ...layout, verticalAlign: "bottom" };
  }

  return layout;
}

function snapshotOutline(
  style: SnapshotStyle,
  current: { readonly color: string; readonly opacity: number },
): Outline | undefined {
  const kind = (style.outlineStyle ?? "").trim().toLowerCase();

  if (kind === "" || kind === "none" || kind === "auto") return undefined;
  const matched = outlineStyles.find((value) => value === kind);
  const width = pixels(style.outlineWidth ?? "");

  if (matched === undefined || width === undefined || width <= 0) return undefined;
  const paint = importColor(style.outlineColor ?? "") ?? current;
  const offset = pixels(style.outlineOffset ?? "");

  return {
    width: cleanNumber(width),
    color: paint.color,
    enabled: true,
    ...(matched !== "solid" && { style: matched }),
    ...(paint.opacity < 1 && { opacity: paint.opacity }),
    ...(offset !== undefined && offset !== 0 && { offset: cleanNumber(offset) }),
  };
}

function parseWeight(raw: string): number {
  const value = raw.trim().toLowerCase();

  if (value === "bold") return 700;

  if (value === "normal" || value === "") return 400;
  const n = Number.parseFloat(value);

  if (!Number.isFinite(n) || n < 1 || n > 1000) return 400;

  return Math.min(1000, Math.max(1, Math.round(n)));
}

function snapshotType(style: SnapshotStyle) {
  const colorPaint = importColor(style.color) ?? { color: "#22222a", opacity: 1 };
  const rawFill = importColor(style.webkitTextFillColor);

  const textFill =
    rawFill !== undefined &&
    (rawFill.color !== colorPaint.color || rawFill.opacity !== colorPaint.opacity)
      ? rawFill
      : colorPaint;

  const fontSizeRaw = pixels(style.fontSize);
  const fontSize = fontSizeRaw !== undefined && fontSizeRaw > 0 ? cleanNumber(fontSizeRaw) : 16;
  const weight = parseWeight(style.fontWeight);
  const italic = style.fontStyle === "italic" || style.fontStyle.startsWith("oblique");
  const family = parseFontFamily(style.fontFamily);

  const lineHeightRaw = style.lineHeight.trim();
  const lineHeightPx = pixels(lineHeightRaw);

  const lineHeightCandidate =
    lineHeightRaw === "" || lineHeightRaw === "normal"
      ? "1.2"
      : lineHeightPx !== undefined && lineHeightPx > 0
        ? String(cleanNumber(lineHeightPx)) + "px"
        : lineHeightRaw;

  const lineHeight = isTypeMetric("lineHeight", lineHeightCandidate) ? lineHeightCandidate : "1.2";

  const letterSpacingRaw = style.letterSpacing.trim();
  const letterSpacingPx = pixels(letterSpacingRaw);

  const letterSpacingCandidate =
    letterSpacingRaw === "" || letterSpacingRaw === "normal"
      ? "0px"
      : letterSpacingPx !== undefined
        ? String(cleanNumber(letterSpacingPx)) + "px"
        : letterSpacingRaw;

  const letterSpacing = isTypeMetric("letterSpacing", letterSpacingCandidate)
    ? letterSpacingCandidate
    : "0px";

  const align = textAlignments.get(style.textAlign.trim().toLowerCase()) ?? "left";
  const transform = textTransforms.get(style.textTransform.trim().toLowerCase()) ?? "none";

  const decorationTokens = style.textDecorationLine.trim().toLowerCase().split(/\s+/);

  const decoration: Typography["decoration"] = decorationTokens.includes("underline")
    ? "underline"
    : decorationTokens.includes("line-through")
      ? "line-through"
      : "none";

  const clampLines = Number(style.lineClamp);
  const isClamped = Number.isInteger(clampLines) && clampLines > 0;

  const hiddenOverflow =
    style.overflow === "hidden" ||
    style.overflow === "clip" ||
    style.overflowX === "hidden" ||
    style.overflowX === "clip" ||
    style.overflowY === "hidden" ||
    style.overflowY === "clip";

  const overflow: Typography["overflow"] = isClamped
    ? "clamp"
    : hiddenOverflow && style.textOverflow === "ellipsis"
      ? "ellipsis"
      : hiddenOverflow
        ? "clip"
        : "visible";

  const lines = isClamped ? Math.min(1000, clampLines) : 2;
  const strokeWidth = nonNegativePixels(style.webkitTextStrokeWidth);
  const strokeColor = importColor(style.webkitTextStrokeColor) ?? colorPaint;

  const opticalSizing = parseSnapshotOpticalSizing(style.fontOpticalSizing);
  const axes = parseSnapshotAxes(style.fontVariationSettings);
  const features = parseSnapshotFeatures(style);

  const underline =
    decoration === "underline" ? parseSnapshotUnderline(style, textFill) : undefined;

  const typography: Typography = {
    family,
    weight,
    italic,
    lineHeight,
    letterSpacing,
    align,
    transform,
    decoration,
    overflow,
    lines,
    ...(opticalSizing !== undefined && { opticalSizing }),
    ...(axes !== undefined && { axes }),
    ...(features !== undefined && { features }),
    ...(underline !== undefined && { underline }),
  };

  let fields: Pick<
    Layer,
    "fill" | "fillOpacity" | "fillEnabled" | "textStroke" | "fontSize" | "bold" | "typography"
  > = {
    fill: textFill.color,
    fontSize,
    bold: weight >= 700,
    typography,
  };

  if (textFill.opacity === 0 && colorSpaceOf(textFill.color) === "srgb")
    fields = { ...fields, fillEnabled: false };
  else if (textFill.opacity < 1) fields = { ...fields, fillOpacity: textFill.opacity };

  if (strokeWidth > 0) {
    const paintOrderTokens = (style.paintOrder ?? "").trim().toLowerCase().split(/\s+/);
    const strokeIdx = paintOrderTokens.indexOf("stroke");
    const fillIdx = paintOrderTokens.indexOf("fill");
    const below = strokeIdx !== -1 && (fillIdx === -1 || strokeIdx < fillIdx);
    const baseStroke = importStroke(strokeWidth, strokeColor);

    fields = {
      ...fields,
      textStroke: below ? baseStroke : { ...baseStroke, order: "above" },
    };
  }

  return { current: colorPaint, fontSize, fields };
}

function imageFitFromObjectFit(value: string): ImageFill["fit"] {
  if (value === "contain") return "contain";

  if (value === "fill") return "fill";

  return "cover";
}

function imageFitFromBackgroundSize(value: string): ImageFill["fit"] {
  const lower = value.trim().toLowerCase();

  if (lower === "contain") return "contain";

  if (lower === "100% 100%") return "fill";

  return "cover";
}

function decodeImageFill(asset: SnapshotImageAsset, fit: ImageFill["fit"]): ImageFill | undefined {
  const decoded = Schema.decodeOption(ImageFill)({
    kind: "image",
    src: asset.src,
    width: asset.width,
    height: asset.height,
    fit,
  });

  return Option.isSome(decoded) ? decoded.value : undefined;
}

function isOpaqueOrVisibleSolid(
  paint: { readonly color: string; readonly opacity: number } | undefined,
): paint is { readonly color: string; readonly opacity: number } {
  return paint !== undefined && !(paint.opacity === 0 && colorSpaceOf(paint.color) === "srgb");
}

function snapshotLayout(style: SnapshotStyle, omissions: Set<string>): SnapshotLayoutResult {
  const flex = isFlexDisplay(style.display);
  const grid = isGridDisplay(style.display);
  const rowGap = nonNegativePixels(style.rowGap);
  const columnGap = nonNegativePixels(style.columnGap);

  if (grid) {
    const columns = stripTrackLineNames(style.gridTemplateColumns) || "none";
    const rows = stripTrackLineNames(style.gridTemplateRows) || "none";
    const autoColumns = stripTrackLineNames(style.gridAutoColumns) || "auto";
    const autoRows = stripTrackLineNames(style.gridAutoRows) || "auto";

    const parsedGrid = Schema.decodeUnknownOption(GridDefinition)({
      columns,
      rows,
      rowGap,
      autoFlow: style.gridAutoFlow || "row",
      autoColumns,
      autoRows,
      packColumns: lineAlignment(style.justifyContent),
      packRows: lineAlignment(style.alignContent),
    });

    if (Option.isSome(parsedGrid)) {
      return {
        autoLayout: true,
        layout: {
          direction: "grid",
          align: rowAlignment(style.alignItems),
          justify:
            style.justifyContent === "space-between"
              ? "space-between"
              : basicAlignment(style.justifyContent),
          gap: columnGap,
          ...paddingFields(style),
          grid: parsedGrid.value,
        },
      };
    }

    addOmission(omissions, "complex grid tracks");
  }

  if (flex) {
    if (style.flexDirection === "row-reverse" || style.flexDirection === "column-reverse") {
      addOmission(omissions, "reversed flex layout");

      return {
        autoLayout: false,
        layout: { direction: "free", align: "start", justify: "start", gap: 0, padding: 0 },
      };
    }

    const column = style.flexDirection === "column";

    const justify =
      style.justifyContent === "space-between"
        ? "space-between"
        : basicAlignment(style.justifyContent);

    if (style.justifyContent === "space-around" || style.justifyContent === "space-evenly")
      addOmission(omissions, "flex spacing distribution");

    if (style.flexWrap === "wrap-reverse") addOmission(omissions, "reverse flex wrapping");

    const wrap =
      style.flexWrap === "wrap"
        ? {
            enabled: true,
            gap: column ? columnGap : rowGap,
            align: lineAlignment(style.alignContent),
          }
        : undefined;

    if (column) {
      return {
        autoLayout: true,
        layout: {
          direction: "column",
          align: basicAlignment(style.alignItems),
          justify,
          gap: rowGap,
          ...paddingFields(style),
          ...(wrap !== undefined && { wrap }),
        },
      };
    }

    return {
      autoLayout: true,
      layout: {
        direction: "row",
        align: rowAlignment(style.alignItems),
        justify,
        gap: columnGap,
        ...paddingFields(style),
        ...(wrap !== undefined && { wrap }),
      },
    };
  }

  return {
    autoLayout: false,
    layout: { direction: "free", align: "start", justify: "start", gap: 0, padding: 0 },
  };
}

function sizeConstraints(style: SnapshotStyle, axis: "width" | "height") {
  const minPx = pixels(axis === "width" ? style.minWidth : style.minHeight);
  const maxPx = pixels(axis === "width" ? style.maxWidth : style.maxHeight);
  const min = minPx !== undefined && minPx > 0 ? cleanNumber(minPx) : null;
  const maxRaw = maxPx !== undefined && maxPx > 0 ? cleanNumber(maxPx) : null;
  const max = maxRaw !== null && (min === null || maxRaw >= min) ? maxRaw : null;

  return { min, max };
}

const authoredPercentPattern =
  /^(?:(\d+(?:\.\d+)?|\.\d+)%|round\(\s*(?:nearest\s*,\s*)?(\d+(?:\.\d+)?|\.\d+)%\s*,\s*1px\s*\))$/i;

const authoredSignedPercentPattern =
  /^(?:([+-]?(?:\d+(?:\.\d+)?|\.\d+))%|round\(\s*(?:nearest\s*,\s*)?([+-]?(?:\d+(?:\.\d+)?|\.\d+))%\s*,\s*(?:0\.5|1)px\s*\))$/i;

function parseAuthoredPercent(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = authoredPercentPattern.exec(value.trim());
  const raw = match?.[1] ?? match?.[2];

  if (raw === undefined) return undefined;
  const parsed = Number.parseFloat(raw);

  return Number.isFinite(parsed) && parsed >= 0 ? parsed + 0 : undefined;
}

function parseSignedAuthoredPercent(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = authoredSignedPercentPattern.exec(value.trim());
  const raw = match?.[1] ?? match?.[2];

  if (raw === undefined) return undefined;
  const parsed = Number.parseFloat(raw);

  return Number.isFinite(parsed) ? parsed + 0 : undefined;
}

/** The canvas rounds sizes to a pixel and insets to half of one. */
function near(drawn: number, measured: number) {
  return Math.abs(drawn - measured) <= 1;
}

/**
 * The authored percentage, if it draws the size that the browser measured. Siblings, padding and a
 * parent without a size of its own can all give the element another one.
 *
 * @param basis - Size of the box that a percentage resolves against on the canvas, or undefined for
 *   a grid cell, which the browser and the canvas lay out alike.
 */
function drawnPercent(
  authored: string | undefined,
  size: number,
  basis: number | undefined,
): number | undefined {
  const percent = parseAuthoredPercent(authored);

  if (percent === undefined || basis === undefined) return percent;

  return near((percent / 100) * basis, size) ? percent : undefined;
}

/** Authored percentage insets, if they draw the box that the browser measured. */
function drawnShares(
  start: string | undefined,
  end: string | undefined,
  { origin, length }: { readonly origin: number; readonly length: number },
  inner: number,
): StretchShares | undefined {
  const shares = { start: parseSignedAuthoredPercent(start), end: parseSignedAuthoredPercent(end) };

  if (shares.start === undefined || shares.end === undefined || inner <= 0) return undefined;
  const from = (shares.start / 100) * inner;
  const to = ((100 - shares.end) / 100) * inner;

  return near(from, origin) && near(to, origin + length)
    ? { start: shares.start, end: shares.end }
    : undefined;
}

function childSizing(
  style: SnapshotStyle,
  rect: SnapshotRect,
  kind: Layer["kind"],
  childAutoLayout: boolean,
  parentLayout: NonNullable<Layer["layout"]> | undefined,
  parentStyle: SnapshotStyle | undefined,
  parentInnerSize: { readonly width: number; readonly height: number } | undefined,
  pinned: boolean,
  axis: "width" | "height",
  percent?: number,
): NonNullable<Layer["widthSizing"]> {
  const { min, max } = sizeConstraints(style, axis);
  const horizontal = axis === "width";
  const inFlow = parentLayout !== undefined && parentLayout.direction !== "free" && !pinned;
  const along = inFlow && parentLayout.direction === (horizontal ? "row" : "column");

  if (along && Number(style.flexGrow) > 0) return { mode: "fill", min, max };

  if (percent !== undefined) return relativeSizing(percent, { mode: "fixed", min, max });

  if (!inFlow) return { mode: "fixed", min, max };

  if (parentLayout.direction === "grid") return { mode: horizontal ? "fill" : "fixed", min, max };

  if (along) {
    if (kind === "Text") {
      if (!horizontal) return { mode: "hug", min, max };
      const fontSize = pixels(style.fontSize) ?? 16;

      if (rect.height <= fontSize * 1.85) return { mode: "hug", min, max };
    }

    if (horizontal && childAutoLayout) return { mode: "hug", min, max };

    return { mode: "fixed", min, max };
  }

  const parentAlign = parentStyle?.alignItems ?? "";

  const stretches =
    style.alignSelf === "stretch" ||
    ((style.alignSelf === "" || style.alignSelf === "auto") &&
      (parentAlign === "" || parentAlign === "normal" || parentAlign === "stretch"));

  const span = horizontal ? rect.width : rect.height;
  const available = horizontal ? parentInnerSize?.width : parentInnerSize?.height;

  if (stretches && available !== undefined && available > 0 && Math.abs(span - available) <= 1.5)
    return { mode: "fill", min, max };

  if (kind === "Text" && !horizontal) return { mode: "hug", min, max };

  return { mode: "fixed", min, max };
}

function isPlainInlineElement(node: SnapshotNode): boolean {
  if (node.kind === "text") return true;

  if (node.kind !== "element") return false;

  if (!inline.has(node.tagName) || node.image !== undefined || node.backgroundAsset !== undefined)
    return false;

  const { style } = node;

  if (isFlexDisplay(style.display) || isGridDisplay(style.display)) return false;

  if (isOpaqueOrVisibleSolid(importColor(style.backgroundColor))) return false;

  if (style.backgroundImage !== "" && style.backgroundImage !== "none") return false;

  if (style.boxShadow !== "" && style.boxShadow !== "none") return false;

  const border = snapshotBorder(style, { color: "#000000", opacity: 1 }).border;

  if (border !== undefined) return false;

  if (
    nonNegativePixels(style.paddingTop) > 0 ||
    nonNegativePixels(style.paddingRight) > 0 ||
    nonNegativePixels(style.paddingBottom) > 0 ||
    nonNegativePixels(style.paddingLeft) > 0
  )
    return false;

  return node.children.every(isPlainInlineElement);
}

type InlineRunStyle = Omit<TextRun, "start" | "end">;

function inlineRunOverride(
  nodeStyle: SnapshotStyle,
  tagName: string,
  href: SafeUrl | undefined,
  base: {
    readonly weight: number;
    readonly italic: boolean;
    readonly color: string;
    readonly opacity: number;
    readonly decoration: Typography["decoration"];
  },
): InlineRunStyle {
  let override: InlineRunStyle = {};
  const weight = parseWeight(nodeStyle.fontWeight);
  const italic = nodeStyle.fontStyle === "italic" || nodeStyle.fontStyle.startsWith("oblique");

  if (weight !== base.weight) {
    if (weight === 700 && base.weight === 400) override = { ...override, bold: true };
    else if (weight === 400 && base.weight >= 700) override = { ...override, bold: false };
    else override = { ...override, weight };
  }

  if (italic !== base.italic) override = { ...override, italic };

  const colorPaint = importColor(nodeStyle.color);
  const rawFill = importColor(nodeStyle.webkitTextFillColor);

  const effective =
    rawFill !== undefined &&
    colorPaint !== undefined &&
    (rawFill.color !== colorPaint.color || rawFill.opacity !== colorPaint.opacity)
      ? rawFill
      : colorPaint;

  if (
    effective !== undefined &&
    (effective.color !== base.color || Math.abs(effective.opacity - base.opacity) > 1e-3)
  ) {
    override = {
      ...override,
      color: effective.color,
      ...(effective.opacity < 1 && { colorOpacity: effective.opacity }),
    };
  }

  const decTokens = nodeStyle.textDecorationLine.trim().toLowerCase().split(/\s+/);

  const decoration: Typography["decoration"] = decTokens.includes("underline")
    ? "underline"
    : decTokens.includes("line-through")
      ? "line-through"
      : tagName === "U"
        ? "underline"
        : tagName === "S"
          ? "line-through"
          : "none";

  if (decoration !== base.decoration) override = { ...override, decoration };

  if (href !== undefined && Schema.is(SafeUrl)(href)) override = { ...override, href };

  return override;
}

function collectInlineTextWithRuns(
  root: Extract<SnapshotNode, { readonly kind: "element" }>,
  preserve: boolean,
  base: {
    readonly weight: number;
    readonly italic: boolean;
    readonly color: string;
    readonly opacity: number;
    readonly decoration: Typography["decoration"];
  },
) {
  let raw = "";
  const runs: TextRun[] = [];

  function append(value: string, style: InlineRunStyle) {
    const start = raw.length;
    raw += value;

    if (raw.length > start && Object.keys(style).length > 0)
      runs.push({ ...style, start, end: raw.length });
  }

  function walk(node: SnapshotNode, inherited: InlineRunStyle) {
    if (node.kind === "text") {
      append(preserve ? node.text : node.text.replace(/[ \r\t\n]+/g, " "), inherited);

      return;
    }

    if (node.kind !== "element") return;

    if (node.tagName === "BR") {
      append("\n", inherited);

      return;
    }

    const nextStyle =
      node === root
        ? inherited
        : { ...inherited, ...inlineRunOverride(node.style, node.tagName, node.href, base) };

    for (const child of node.children) walk(child, nextStyle);
  }

  walk(root, {});
  const text = preserve ? raw : raw.trim();
  const offset = preserve ? 0 : raw.length - raw.trimStart().length;
  const sliced = sliceTextRuns(runs, offset, offset + text.length);

  return { text, textRuns: validTextRuns(text, sliced) ? sliced : [] };
}

function paintOrderTier(node: SnapshotNode) {
  if (node.kind === "text") return { tier: 1, z: 0 };
  const pos = node.style.position.trim().toLowerCase();
  const positioned = pos !== "" && pos !== "static";
  const rawZ = (node.style.zIndex ?? "").trim().toLowerCase();
  const parsedZ = rawZ === "" || rawZ === "auto" ? undefined : Number.parseInt(rawZ, 10);
  const z = parsedZ !== undefined && Number.isFinite(parsedZ) ? parsedZ : undefined;

  if (z !== undefined && z < 0) return { tier: 0, z };

  if (z !== undefined && z > 0) return { tier: 3, z };

  if (positioned || z === 0) return { tier: 2, z: 0 };

  return { tier: 1, z: 0 };
}

function orderChildrenByPaintOrder(children: readonly SnapshotNode[]): readonly SnapshotNode[] {
  if (children.length < 2) return children;
  const indexed = children.map((node, index) => ({ node, index, ...paintOrderTier(node) }));

  if (indexed.every((entry) => entry.tier === 1)) return children;

  return indexed
    .toSorted((a, b) => a.tier - b.tier || a.z - b.z || a.index - b.index)
    .map((entry) => entry.node);
}

const tableTags = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "CAPTION"]);

function defaultElementName(tagName: string, kind: Layer["kind"]): string {
  const friendly: ReadonlyMap<string, string> = new Map([
    ["HEADER", "Header"],
    ["NAV", "Navigation"],
    ["MAIN", "Main"],
    ["SECTION", "Section"],
    ["ARTICLE", "Article"],
    ["ASIDE", "Aside"],
    ["FOOTER", "Footer"],
    ["BUTTON", "Button"],
    ["A", "Link"],
    ["IMG", "Image"],
    ["H1", "Heading 1"],
    ["H2", "Heading 2"],
    ["H3", "Heading 3"],
    ["H4", "Heading 4"],
    ["H5", "Heading 5"],
    ["H6", "Heading 6"],
    ["P", "Paragraph"],
    ["UL", "List"],
    ["OL", "List"],
    ["LI", "List item"],
    ["FORM", "Form"],
    ["LABEL", "Label"],
    ["INPUT", "Input"],
    ["TEXTAREA", "Text area"],
    ["SELECT", "Select"],
    ["TABLE", "Table"],
    ["THEAD", "Table head"],
    ["TBODY", "Table body"],
    ["TFOOT", "Table footer"],
    ["TR", "Table row"],
    ["TH", "Header cell"],
    ["TD", "Table cell"],
    ["CAPTION", "Caption"],
  ]);

  return friendly.get(tagName) ?? kind;
}

type ParentContext = {
  readonly layer: Layer;
  readonly rect: SnapshotRect;
  readonly borderInsets: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
  readonly innerSize: { readonly width: number; readonly height: number };
  readonly style: SnapshotStyle;
  readonly autoLayout: boolean;
};

/**
 * Convert a measured {@link SnapshotDocument} into validated native Draftroom layers.
 * Pure with respect to DOM measurement so layout, typography, paint, and omission logic
 * can be verified deterministically in unit tests.
 */
export const convertSnapshotDocument = Effect.fn("snapshot.convert")(function* (
  doc: SnapshotDocument,
  options: SnapshotCaptureOptions,
  fresh: () => LayerId,
) {
  const omissions = new Set<string>(doc.omissions);
  const layers: Layer[] = [];
  const rootWidth = Math.max(1, cleanNumber(doc.viewportWidth));
  const rootHeight = Math.max(1, cleanNumber(doc.contentHeight));
  const rootTitle = nonEmpty(options.name) ?? nonEmpty(doc.title) ?? "Web snapshot";
  const body = doc.body;
  const elementRootMode = doc.mode === "element";

  let rootContext: ParentContext | null = null;

  if (!elementRootMode) {
    const bodyLayoutResult = snapshotLayout(body.style, omissions);
    const bodyBgColor = importColor(body.style.backgroundColor);
    const htmlBgColor = importColor(doc.htmlBackgroundColor);

    const pageSolid = isOpaqueOrVisibleSolid(bodyBgColor)
      ? bodyBgColor
      : isOpaqueOrVisibleSolid(htmlBgColor)
        ? htmlBgColor
        : { color: "#ffffff", opacity: 1 };

    const rootBox = { width: rootWidth, height: rootHeight };
    const bodyColor = isOpaqueOrVisibleSolid(bodyBgColor) ? bodyBgColor : undefined;

    const bodyBackgrounds = snapshotBackgrounds(
      body.style,
      body.backgroundAsset,
      bodyColor !== undefined,
      rootBox,
    );

    const bodyPaint = bodyBackgrounds.paints?.[0];
    const bodyGradient = importGradient(body.style.backgroundImage, rootBox);
    const htmlGradient = importGradient(doc.htmlBackgroundImage, rootBox);

    const bodyBgImage =
      body.backgroundAsset !== undefined && bodyBackgrounds.paints === undefined
        ? decodeImageFill(
            body.backgroundAsset,
            imageFitFromBackgroundSize(body.style.backgroundSize),
          )
        : undefined;

    const bodyFill =
      bodyBackgrounds.paints === undefined ? (bodyBgImage ?? bodyGradient) : bodyPaint?.fill;

    if (
      bodyBackgrounds.skipped ||
      (bodyFill === undefined && !["", "none"].includes(body.style.backgroundImage))
    )
      addOmission(omissions, "unsupported backgrounds");

    if (bodyBackgrounds.invalidBlend) addOmission(omissions, "unsupported blend modes");

    const rootPrimaryPaint: Fill = bodyFill ?? htmlGradient ?? pageSolid.color;
    const rootType = snapshotType(body.style);
    const rootBorder = snapshotBorder(body.style, rootType.current);

    if (rootBorder.skipped) addOmission(omissions, "unsupported borders");
    const rootInsets = borderInsetsOf(rootBorder.border);
    const rootId = fresh();

    let rootLayer: Layer = {
      ...newLayer(
        rootId,
        "Frame",
        {
          x: cleanNumber(options.origin.x),
          y: cleanNumber(options.origin.y),
          width: rootWidth,
          height: rootHeight,
        },
        null,
      ),
      name: rootTitle,
      fill: rootPrimaryPaint,
      fillEnabled: true,
      layout: bodyLayoutResult.layout,
      overflow:
        body.style.overflow === "scroll" || body.style.overflow === "auto" ? "scroll" : "hidden",
    };

    if (bodyPaint !== undefined) rootLayer = { ...rootLayer, ...bodyPaint };
    else if (Predicate.isString(rootPrimaryPaint) && pageSolid.opacity < 1)
      rootLayer = { ...rootLayer, fillOpacity: pageSolid.opacity };

    const rootBelow: FillPaint[] = bodyBackgrounds.paints?.slice(1) ?? [];

    if (bodyColor !== undefined && (bodyFill !== undefined || htmlGradient !== undefined))
      rootBelow.push({ fill: bodyColor.color, fillEnabled: true, fillOpacity: bodyColor.opacity });

    if (rootBelow.length > 0)
      rootLayer = { ...rootLayer, fillStack: { above: [], below: rootBelow } };

    if (rootBorder.border !== undefined) rootLayer = { ...rootLayer, border: rootBorder.border };

    layers.push(rootLayer);

    const rootPadding = bodyLayoutResult.autoLayout
      ? {
          top: nonNegativePixels(body.style.paddingTop),
          right: nonNegativePixels(body.style.paddingRight),
          bottom: nonNegativePixels(body.style.paddingBottom),
          left: nonNegativePixels(body.style.paddingLeft),
        }
      : { top: 0, right: 0, bottom: 0, left: 0 };

    const rootOriginRect: SnapshotRect = bodyLayoutResult.autoLayout
      ? body.rect
      : { x: 0, y: 0, width: rootWidth, height: rootHeight };

    rootContext = {
      layer: rootLayer,
      rect: rootOriginRect,
      borderInsets: rootInsets,
      innerSize: {
        width: Math.max(
          0,
          rootWidth - rootInsets.left - rootInsets.right - rootPadding.left - rootPadding.right,
        ),
        height: Math.max(
          0,
          rootHeight - rootInsets.top - rootInsets.bottom - rootPadding.top - rootPadding.bottom,
        ),
      },
      style: body.style,
      autoLayout: bodyLayoutResult.autoLayout,
    };
  }

  const visit = (node: SnapshotNode, parent: ParentContext | null): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (node.kind === "svg") {
        if (node.rect.width <= 0 || node.rect.height <= 0) return;

        const imported = yield* importSvg(
          node.markup,
          { x: node.rect.width / 2, y: node.rect.height / 2 },
          fresh,
          node.name ?? "Vector",
        ).pipe(Effect.option);

        if (Option.isNone(imported)) {
          addOmission(omissions, "unsupported SVG elements");

          return;
        }

        const [svgRoot, ...svgChildren] = imported.value.layers;

        const pinned =
          parent !== null &&
          parent.autoLayout &&
          (node.style.position === "absolute" || node.style.position === "fixed");

        const localX =
          parent === null
            ? cleanNumber(options.origin.x)
            : cleanNumber(node.rect.x - parent.rect.x - parent.borderInsets.left);

        const localY =
          parent === null
            ? cleanNumber(options.origin.y)
            : cleanNumber(node.rect.y - parent.rect.y - parent.borderInsets.top);

        let placedRoot: Layer = {
          ...svgRoot,
          parent: parent === null ? null : parent.layer.id,
          x: parent !== null && parent.autoLayout && !pinned ? 0 : localX,
          y: parent !== null && parent.autoLayout && !pinned ? 0 : localY,
          name: node.name ?? svgRoot.name,
        };

        if (pinned)
          placedRoot = { ...placedRoot, pins: { horizontal: "start", vertical: "start" } };
        layers.push(placedRoot, ...svgChildren);

        return;
      }

      if (node.kind === "text") {
        const preserve = node.style.whiteSpace.startsWith("pre");
        const content = preserve ? node.text : node.text.replace(/[ \r\t\n]+/g, " ").trim();

        if (content === "" || node.rect.width <= 0 || node.rect.height <= 0) return;
        const type = snapshotType(node.style);
        const textLayout = snapshotTextLayout(node.style);

        const localX =
          parent === null
            ? cleanNumber(options.origin.x)
            : cleanNumber(node.rect.x - parent.rect.x - parent.borderInsets.left);

        const localY =
          parent === null
            ? cleanNumber(options.origin.y)
            : cleanNumber(node.rect.y - parent.rect.y - parent.borderInsets.top);

        const width = Math.max(1, Math.ceil(node.rect.width));
        const height = Math.max(1, Math.ceil(node.rect.height));

        const layer: Layer = {
          ...newLayer(
            fresh(),
            "Text",
            {
              x: parent !== null && parent.autoLayout ? 0 : localX,
              y: parent !== null && parent.autoLayout ? 0 : localY,
              width,
              height,
            },
            parent === null ? null : parent.layer.id,
          ),
          ...type.fields,
          ...textLayout,
          name: content.slice(0, 32),
          text: content,
          widthSizing: childSizing(
            node.style,
            node.rect,
            "Text",
            false,
            parent?.layer.layout,
            parent?.style,
            parent?.innerSize,
            false,
            "width",
          ),
          heightSizing: { mode: "hug", min: null, max: null },
        };

        layers.push(layer);

        return;
      }

      const { style, rect, tagName } = node;

      if (style.display === "none") return;

      const rawWidth = node.unrotatedSize?.width ?? rect.width;
      const rawHeight = node.unrotatedSize?.height ?? rect.height;

      if (rawWidth <= 0 || rawHeight <= 0) return;

      const hidden = style.visibility === "hidden" || style.visibility === "collapse";
      const opacityRaw = Number.parseFloat(style.opacity);
      const opacity = Number.isFinite(opacityRaw) ? Math.min(1, Math.max(0, opacityRaw)) : 1;

      const { angle: rotation, unsupported: unsupportedTransform } = extractRotation(
        style.transform,
      );

      if (unsupportedTransform) addOmission(omissions, "complex transforms");

      const type = snapshotType(style);
      const bgColor = importColor(style.backgroundColor);
      const solid = isOpaqueOrVisibleSolid(bgColor) ? bgColor : undefined;

      const borderResult = snapshotBorder(style, type.current);
      const outline = snapshotOutline(style, type.current);
      const insets = borderInsetsOf(borderResult.border);

      const bgBox = {
        width: rawWidth - insets.left - insets.right,
        height: rawHeight - insets.top - insets.bottom,
      };

      const multiBg = snapshotBackgrounds(
        style,
        node.backgroundAsset,
        solid !== undefined && style.backgroundClip !== "text",
        bgBox,
      );

      if (multiBg.invalidBlend) addOmission(omissions, "unsupported blend modes");

      if (multiBg.skipped || multiBg.failedImage !== undefined)
        addOmission(omissions, "unsupported backgrounds");

      // CSS paints a gradient inside the border, so its pixel sizes count from there.
      const gradient =
        multiBg.paints !== undefined ? undefined : importGradient(style.backgroundImage, bgBox);

      const rasterFill =
        node.image !== undefined
          ? decodeImageFill(node.image, imageFitFromObjectFit(style.objectFit))
          : node.backgroundAsset !== undefined && multiBg.paints === undefined
            ? decodeImageFill(
                node.backgroundAsset,
                imageFitFromBackgroundSize(style.backgroundSize),
              )
            : undefined;

      const backgroundPaint: Fill | undefined = rasterFill ?? multiBg.paints?.[0]?.fill ?? gradient;
      const clippedText = backgroundPaint !== undefined && style.backgroundClip === "text";

      if (
        backgroundPaint === undefined &&
        style.backgroundImage !== "" &&
        style.backgroundImage !== "none"
      )
        addOmission(omissions, "unsupported backgrounds");

      const shadows = importShadows(style, type.current);

      if (shadows.skipped) addOmission(omissions, "unsupported shadows");

      if (borderResult.skipped) addOmission(omissions, "unsupported borders");

      const layerFilters = parseFilterCss(shadows.filter, "layer", { clamp: true });
      const backdropFilters = parseFilterCss(style.backdropFilter, "backdrop", { clamp: true });

      if (
        layerFilters === undefined ||
        layerFilters.unsupported ||
        backdropFilters === undefined ||
        backdropFilters.unsupported
      )
        addOmission(omissions, "unsupported filters");

      const filters = [...(layerFilters?.filters ?? []), ...(backdropFilters?.filters ?? [])];

      const blendMode = blendModes.find((mode) => mode === style.mixBlendMode);

      if (blendMode === undefined && style.mixBlendMode !== "" && style.mixBlendMode !== "normal")
        addOmission(omissions, "unsupported blend modes");

      const layoutResult = snapshotLayout(style, omissions);

      const hasBoxPadding =
        nonNegativePixels(style.paddingTop) > 0 ||
        nonNegativePixels(style.paddingRight) > 0 ||
        nonNegativePixels(style.paddingBottom) > 0 ||
        nonNegativePixels(style.paddingLeft) > 0;

      const isExternalImagePlaceholder =
        tagName === "IMG" && rasterFill === undefined && node.externalImage !== undefined;

      const hasBoxDecoration =
        solid !== undefined ||
        (backgroundPaint !== undefined && !clippedText) ||
        borderResult.border !== undefined ||
        outline !== undefined ||
        shadows.shadows !== undefined ||
        filters.length > 0 ||
        isExternalImagePlaceholder;

      const isImageElement =
        tagName === "IMG" && (rasterFill !== undefined || isExternalImagePlaceholder);

      const isToggleControl =
        tagName === "INPUT" && (node.inputType === "checkbox" || node.inputType === "radio");

      const isFormControl = tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";

      const isInputElement = isFormControl && !isToggleControl;
      const isTablePart = tableTags.has(tagName);

      const canFlattenText =
        !isImageElement &&
        !isFormControl &&
        !layoutResult.autoLayout &&
        node.children.length > 0 &&
        node.children.every(isPlainInlineElement);

      const plainText = canFlattenText && !hasBoxDecoration && !hasBoxPadding && !isTablePart;
      const empty = !isImageElement && !isFormControl && node.children.length === 0;

      // Skip invisible, empty structural divs when outside auto-layout.
      if (
        empty &&
        !hasBoxDecoration &&
        !layoutResult.autoLayout &&
        !isTablePart &&
        (parent === null || !parent.autoLayout)
      )
        return;

      const width = Math.max(1, plainText ? Math.ceil(rawWidth) : cleanNumber(rawWidth));
      const height = Math.max(1, plainText ? Math.ceil(rawHeight) : cleanNumber(rawHeight));

      const kind: Layer["kind"] = plainText
        ? "Text"
        : isImageElement
          ? "Rectangle"
          : isFormControl
            ? "Frame"
            : empty && !layoutResult.autoLayout && !isTablePart
              ? hasBoxDecoration && isCircularCorners(style, width, height)
                ? "Ellipse"
                : "Rectangle"
              : "Frame";

      const pinned =
        parent !== null &&
        parent.autoLayout &&
        (style.position === "absolute" || style.position === "fixed");

      // Center-preserve local coordinates when rotated because rect is the axis-aligned bounds.
      const boxCenterX = rect.x + rect.width / 2;
      const boxCenterY = rect.y + rect.height / 2;

      const localX =
        parent === null
          ? cleanNumber(options.origin.x)
          : cleanNumber(
              (rotation === 0 ? rect.x : boxCenterX - width / 2) -
                parent.rect.x -
                parent.borderInsets.left,
            );

      const localY =
        parent === null
          ? cleanNumber(options.origin.y)
          : cleanNumber(
              (rotation === 0 ? rect.y : boxCenterY - height / 2) -
                parent.rect.y -
                parent.borderInsets.top,
            );

      const { radius, supported: supportedRadius } = snapshotRadius(style, width, height, kind);

      if (!supportedRadius) addOmission(omissions, "unsupported corner radii");

      const id = fresh();

      const base = newLayer(
        id,
        kind,
        {
          x: parent !== null && parent.autoLayout && !pinned ? 0 : localX,
          y: parent !== null && parent.autoLayout && !pinned ? 0 : localY,
          width,
          height,
        },
        parent === null ? null : parent.layer.id,
      );

      const singleInlineButton = !layoutResult.autoLayout && (canFlattenText || isInputElement);

      const effectiveAutoLayout = layoutResult.autoLayout || singleInlineButton;
      const freeChild = parent === null || pinned || !parent.autoLayout;

      const paddingBox = parent === null ? undefined : parentContentBox(parent.layer, false);

      const horizontalShares =
        freeChild && paddingBox !== undefined
          ? drawnShares(
              style.authoredLeft,
              style.authoredRight,
              { origin: localX, length: width },
              paddingBox.width,
            )
          : undefined;

      const verticalShares =
        freeChild && paddingBox !== undefined
          ? drawnShares(
              style.authoredTop,
              style.authoredBottom,
              { origin: localY, length: height },
              paddingBox.height,
            )
          : undefined;

      const inCell = parent !== null && parent.layer.layout?.direction === "grid" && !pinned;

      const percentBox = parent === null ? undefined : parentContentBox(parent.layer, !freeChild);

      const sizingOf = (axis: "width" | "height", stretches: boolean) => {
        if (parent === null) {
          const { min, max } = sizeConstraints(style, axis);

          return { mode: "fixed" as const, min, max };
        }

        const across = axis === "width";
        const outer = across ? parent.layer.widthSizing : parent.layer.heightSizing;

        const percent =
          outer?.mode === "hug"
            ? undefined
            : drawnPercent(
                across ? style.authoredWidth : style.authoredHeight,
                across ? rawWidth : rawHeight,
                inCell ? undefined : percentBox?.[axis],
              );

        const sizing = childSizing(
          style,
          rect,
          kind,
          kind === "Frame" && effectiveAutoLayout,
          parent.layer.layout,
          parent.style,
          parent.innerSize,
          pinned,
          axis,
          percent,
        );

        return stretches ? fixedSizing(sizing) : sizing;
      };

      const resolvedName =
        node.name ??
        (parent === null && nonEmpty(options.name) !== undefined
          ? nonEmpty(options.name)
          : undefined) ??
        (isExternalImagePlaceholder
          ? (nonEmpty(node.externalImage.alt) ?? "Image (external)")
          : defaultElementName(tagName, kind));

      let layer: Layer = {
        ...base,
        name: resolvedName,
        hidden,
        opacity,
        radius,
        rotation,
        widthSizing: sizingOf("width", horizontalShares !== undefined),
        heightSizing: sizingOf("height", verticalShares !== undefined),
      };

      if (
        parent !== null &&
        (pinned || horizontalShares !== undefined || verticalShares !== undefined)
      )
        layer = { ...layer, pins: sharedPins(horizontalShares, verticalShares) };

      if (parent !== null && parent.layer.layout?.direction === "grid" && !pinned) {
        const column = gridPlacement(style.gridColumnStart, style.gridColumnEnd);
        const row = gridPlacement(style.gridRowStart, style.gridRowEnd);

        if (Schema.is(GridPlacement)(column) && Schema.is(GridPlacement)(row)) {
          if (column !== "auto" || row !== "auto") layer = { ...layer, gridCell: { column, row } };
        } else addOmission(omissions, "unsupported grid placement");
      }

      if (filters.length > 0) layer = { ...layer, filters };

      if (blendMode !== undefined && blendMode !== "normal") layer = { ...layer, blendMode };

      layer = { ...layer, ...Struct.pick(shadows, ["shadows", "shadowType"]) };

      if (borderResult.border !== undefined) layer = { ...layer, border: borderResult.border };

      if (outline !== undefined) layer = { ...layer, outline };

      if (kind === "Text") {
        const preserve = style.whiteSpace.startsWith("pre") || tagName === "PRE";

        const baseTypography = type.fields.typography;

        const { text, textRuns } = collectInlineTextWithRuns(node, preserve, {
          weight: baseTypography?.weight ?? 400,
          italic: baseTypography?.italic === true,
          color: Predicate.isString(type.fields.fill) ? type.fields.fill : type.current.color,
          opacity: type.fields.fillOpacity ?? 1,
          decoration: baseTypography?.decoration ?? "none",
        });

        if (text === "") return;
        const textLayout = snapshotTextLayout(style, tagName);

        let textLayer: Layer = {
          ...layer,
          ...type.fields,
          ...textLayout,
          text,
          ...(textRuns.length > 0 && { runs: textRuns }),
        };

        if (clippedText) {
          const firstMulti = rasterFill === undefined ? multiBg.paints?.[0] : undefined;
          const restMulti = rasterFill === undefined ? (multiBg.paints?.slice(1) ?? []) : [];

          textLayer = {
            ...textLayer,
            fill: backgroundPaint,
            fillEnabled: true,
            fillOpacity: firstMulti?.fillOpacity ?? 1,
            ...(firstMulti?.fillBlendMode !== undefined && {
              fillBlendMode: firstMulti.fillBlendMode,
            }),
            ...(restMulti.length > 0 && { fillStack: { above: [], below: restMulti } }),
          };
        }

        layers.push(textLayer);

        return;
      }

      const fallbackPlaceholderPaint: Fill | undefined = isExternalImagePlaceholder
        ? "#e2e8f0"
        : undefined;

      const paint: Fill | undefined = clippedText
        ? solid?.color
        : (backgroundPaint ?? solid?.color ?? fallbackPlaceholderPaint);

      const firstMulti = rasterFill === undefined ? multiBg.paints?.[0] : undefined;
      const restMulti = rasterFill === undefined ? (multiBg.paints?.slice(1) ?? []) : [];

      const belowMulti: FillPaint[] = [
        ...restMulti,
        ...(backgroundPaint !== undefined && solid !== undefined
          ? [{ fill: solid.color, fillEnabled: true, fillOpacity: solid.opacity }]
          : []),
      ];

      if (kind !== "Frame") {
        let surfaceLayer: Layer = {
          ...layer,
          fill: paint ?? base.fill,
          fillEnabled: paint !== undefined,
        };

        if (firstMulti !== undefined) {
          if (firstMulti.fillOpacity < 1)
            surfaceLayer = { ...surfaceLayer, fillOpacity: firstMulti.fillOpacity };

          if (firstMulti.fillBlendMode !== undefined)
            surfaceLayer = { ...surfaceLayer, fillBlendMode: firstMulti.fillBlendMode };
        } else if (backgroundPaint === undefined && solid !== undefined && solid.opacity < 1)
          surfaceLayer = { ...surfaceLayer, fillOpacity: solid.opacity };

        if (belowMulti.length > 0) {
          surfaceLayer = {
            ...surfaceLayer,
            fillStack: { above: [], below: belowMulti },
          };
        }

        layers.push(surfaceLayer);

        return;
      }

      const inlineJustify = Match.value(type.fields.typography?.align).pipe(
        Match.when("center", () => "center" as const),
        Match.when("right", () => "end" as const),
        Match.orElse(() => "start" as const),
      );

      const tableCellAlign: BasicAlign =
        isTablePart && (style.verticalAlign ?? "").trim().toLowerCase() === "top"
          ? "start"
          : isTablePart && (style.verticalAlign ?? "").trim().toLowerCase() === "bottom"
            ? "end"
            : tagName === "TEXTAREA"
              ? "start"
              : "center";

      const frameLayout: NonNullable<Layer["layout"]> = singleInlineButton
        ? {
            direction: "row",
            align: tableCellAlign,
            justify: inlineJustify,
            gap: 0,
            ...paddingFields(style),
          }
        : layoutResult.layout;

      let frameLayer: Layer = {
        ...layer,
        layout: frameLayout,
        fill: paint ?? base.fill,
        fillEnabled: paint !== undefined,
        overflow:
          style.overflow === "hidden" || style.overflow === "clip"
            ? "hidden"
            : style.overflow === "scroll" || style.overflow === "auto"
              ? "scroll"
              : "visible",
      };

      if (isToggleControl && frameLayer.border === undefined && frameLayer.fillEnabled !== true) {
        frameLayer = {
          ...frameLayer,
          fill: "#ffffff",
          fillEnabled: true,
          border: { width: 1.5, color: "#94a3b8" },
          radius: node.inputType === "radio" ? Math.round(Math.min(width, height) / 2) : 4,
        };
      }

      if (firstMulti !== undefined) {
        if (firstMulti.fillOpacity < 1)
          frameLayer = { ...frameLayer, fillOpacity: firstMulti.fillOpacity };

        if (firstMulti.fillBlendMode !== undefined)
          frameLayer = { ...frameLayer, fillBlendMode: firstMulti.fillBlendMode };
      } else if (backgroundPaint === undefined && solid !== undefined && solid.opacity < 1)
        frameLayer = { ...frameLayer, fillOpacity: solid.opacity };

      if (belowMulti.length > 0) {
        frameLayer = {
          ...frameLayer,
          fillStack: { above: [], below: belowMulti },
        };
      }

      layers.push(frameLayer);

      if (isToggleControl) {
        if (node.checked === true) {
          const inset = Math.max(2, Math.round(Math.min(width, height) * 0.25));
          const markSize = Math.max(4, Math.round(Math.min(width, height) - inset * 2));

          layers.push({
            ...newLayer(
              fresh(),
              node.inputType === "radio" ? "Ellipse" : "Rectangle",
              {
                x: Math.round((width - markSize) / 2),
                y: Math.round((height - markSize) / 2),
                width: markSize,
                height: markSize,
              },
              frameLayer.id,
            ),
            name: "Checked mark",
            fill: "#4f46e5",
            fillEnabled: true,
            radius: node.inputType === "radio" ? 0 : 2,
          });
        }

        return;
      }

      const padLeft = effectiveAutoLayout ? nonNegativePixels(style.paddingLeft) : 0;
      const padRight = effectiveAutoLayout ? nonNegativePixels(style.paddingRight) : 0;
      const padTop = effectiveAutoLayout ? nonNegativePixels(style.paddingTop) : 0;
      const padBottom = effectiveAutoLayout ? nonNegativePixels(style.paddingBottom) : 0;

      const context: ParentContext = {
        layer: frameLayer,
        rect,
        borderInsets: insets,
        innerSize: {
          width: Math.max(0, width - insets.left - insets.right - padLeft - padRight),
          height: Math.max(0, height - insets.top - insets.bottom - padTop - padBottom),
        },
        style,
        autoLayout: effectiveAutoLayout,
      };

      if (singleInlineButton) {
        const baseTypography = type.fields.typography;

        const emptyRuns: readonly TextRun[] = [];

        const inlineContent = isInputElement
          ? { text: (node.inputText ?? "").trim(), textRuns: emptyRuns }
          : collectInlineTextWithRuns(node, style.whiteSpace.startsWith("pre"), {
              weight: baseTypography?.weight ?? 400,
              italic: baseTypography?.italic === true,
              color: Predicate.isString(type.fields.fill) ? type.fields.fill : type.current.color,
              opacity: type.fields.fillOpacity ?? 1,
              decoration: baseTypography?.decoration ?? "none",
            });

        if (inlineContent.text !== "") {
          const textWidth = Math.max(
            1,
            Math.ceil(context.innerSize.width > 0 ? context.innerSize.width : width),
          );

          const textHeight = Math.max(1, Math.ceil(type.fontSize * 1.2));
          const textLayout = snapshotTextLayout(style, tagName);

          layers.push({
            ...newLayer(
              fresh(),
              "Text",
              { x: 0, y: 0, width: textWidth, height: textHeight },
              frameLayer.id,
            ),
            ...type.fields,
            ...textLayout,
            name: inlineContent.text.slice(0, 32),
            text: inlineContent.text,
            ...(inlineContent.textRuns.length > 0 && { runs: inlineContent.textRuns }),
            widthSizing:
              tagName === "TEXTAREA"
                ? { mode: "fill", min: null, max: null }
                : { mode: "hug", min: null, max: null },
            heightSizing: { mode: "hug", min: null, max: null },
          });
        }

        return;
      }

      const orderedChildren = effectiveAutoLayout
        ? node.children
        : orderChildrenByPaintOrder(node.children);

      for (const child of orderedChildren) yield* visit(child, context);
    });

  if (elementRootMode) {
    yield* visit(body, null);
  } else if (rootContext !== null) {
    const orderedRootChildren = rootContext.autoLayout
      ? body.children
      : orderChildrenByPaintOrder(body.children);

    for (const child of orderedRootChildren) yield* visit(child, rootContext);
  }

  if (!Arr.isArrayNonEmpty(layers))
    return yield* new SnapshotImportError({ reason: "No supported web snapshot layers found." });

  return {
    layers,
    root: layers[0].id,
    omissions: Array.from(omissions),
  } satisfies SnapshotImportResult;
});

function readComputedStyle(style: CSSStyleDeclaration): SnapshotStyle {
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
    backgroundImage: style.backgroundImage,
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

function elementName(element: Element): string | undefined {
  for (const attr of ["layer-name", "aria-label", "id"]) {
    const value = element.getAttribute(attr)?.trim();

    if (value !== undefined && value !== "") return value;
  }

  const classAttr = element.getAttribute("class")?.trim();

  if (classAttr !== undefined && classAttr !== "") {
    const first = classAttr.split(/\s+/).find((token) => token !== "");

    if (first !== undefined) return first;
  }

  return undefined;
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

function decodeRasterDimensions(src: string): Promise<SnapshotImageAsset | undefined> {
  if (!isValidRasterDataUri(src)) return Promise.resolve(undefined);

  return new Promise((resolve) => {
    const img = new Image();

    img.addEventListener(
      "load",
      () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0)
          resolve({ src, width: img.naturalWidth, height: img.naturalHeight });
        else resolve(undefined);
      },
      { once: true },
    );

    img.addEventListener("error", () => resolve(undefined), { once: true });
    img.src = src;
  });
}

function backgroundDataUri(backgroundImage: string): string | undefined {
  return /data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*/.exec(backgroundImage)?.[0];
}

function isTextNode(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE;
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

function isSvgElementNode(node: Element): node is SVGElement {
  return node.namespaceURI === "http://www.w3.org/2000/svg";
}

function isHtmlElementNode(node: Element): node is HTMLElement {
  return node.namespaceURI === "http://www.w3.org/1999/xhtml";
}

function isHtmlImageElement(node: HTMLElement): node is HTMLImageElement {
  return node.tagName.toUpperCase() === "IMG";
}

function isHtmlInputElement(node: HTMLElement): node is HTMLInputElement {
  return node.tagName.toUpperCase() === "INPUT";
}

function isHtmlTextAreaElement(node: HTMLElement): node is HTMLTextAreaElement {
  return node.tagName.toUpperCase() === "TEXTAREA";
}

function isHtmlSelectElement(node: HTMLElement): node is HTMLSelectElement {
  return node.tagName.toUpperCase() === "SELECT";
}

function serializeSvgElement(svg: SVGElement, rect: SnapshotRect): string {
  const clone = svg.cloneNode(true);

  if (isElementNode(clone)) {
    if (!clone.hasAttribute("width") && rect.width > 0)
      clone.setAttribute("width", String(cleanNumber(rect.width)));

    if (!clone.hasAttribute("height") && rect.height > 0)
      clone.setAttribute("height", String(cleanNumber(rect.height)));

    if (!clone.hasAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");

    return new XMLSerializer().serializeToString(clone);
  }

  return "";
}

function rectOf(box: DOMRect): SnapshotRect {
  return { x: box.x, y: box.y, width: box.width, height: box.height };
}

type IndexedStyleRule = {
  readonly selectorText: string;
  readonly style: CSSStyleDeclaration;
  readonly order: number;
};

function isCssStyleRule(rule: CSSRule): rule is CSSStyleRule {
  return "selectorText" in rule && "style" in rule;
}

function isCssMediaRule(rule: CSSRule): rule is CSSMediaRule {
  return "conditionText" in rule && "cssRules" in rule;
}

function collectStyleRules(rules: CSSRuleList, win: Window, target: IndexedStyleRule[]): void {
  for (const rule of Array.from(rules)) {
    if (isCssStyleRule(rule)) {
      target.push({ selectorText: rule.selectorText, style: rule.style, order: target.length });
    } else if (isCssMediaRule(rule) && win.matchMedia(rule.conditionText).matches) {
      collectStyleRules(rule.cssRules, win, target);
    }
  }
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
  for (let i = 0; i < 5; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);

    if (diff !== 0) return diff;
  }

  return 0;
}

function authoredCssProperty(
  element: HTMLElement,
  rules: readonly IndexedStyleRule[],
  property: "width" | "height" | "left" | "right" | "top" | "bottom",
): string | undefined {
  let winner: string | undefined;
  let best: readonly [number, number, number, number, number] = [-1, -1, -1, -1, -1];

  const inlineVal = element.style.getPropertyValue(property).trim();

  if (inlineVal !== "") {
    const important = element.style.getPropertyPriority(property) === "important" ? 1 : 0;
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

function presetHeightFor(viewportWidth: number): number {
  const preset = snapshotViewportPresets.find((item) => item.width === viewportWidth);

  return preset?.height ?? 900;
}

function makeElementNode(
  tagName: string,
  name: string | undefined,
  rect: SnapshotRect,
  style: SnapshotStyle,
  children: readonly SnapshotNode[],
  extras: ElementNodeExtras,
): Extract<SnapshotNode, { readonly kind: "element" }> {
  let node: Extract<SnapshotNode, { readonly kind: "element" }> = {
    kind: "element",
    tagName,
    name,
    rect,
    style,
    children,
  };

  if (extras.unrotatedSize !== undefined) node = { ...node, unrotatedSize: extras.unrotatedSize };

  if (extras.image !== undefined) node = { ...node, image: extras.image };

  if (extras.externalImage !== undefined) node = { ...node, externalImage: extras.externalImage };

  if (extras.backgroundAsset !== undefined)
    node = { ...node, backgroundAsset: extras.backgroundAsset };

  if (extras.inputText !== undefined) node = { ...node, inputText: extras.inputText };

  if (extras.inputType !== undefined) node = { ...node, inputType: extras.inputType };

  if (extras.checked !== undefined) node = { ...node, checked: extras.checked };

  if (extras.href !== undefined) node = { ...node, href: extras.href };

  if (extras.pseudo !== undefined) node = { ...node, pseudo: extras.pseudo };

  return node;
}

const measureSandbox = Effect.fn("snapshot.measure")(function* (
  prepared: PreparedSnapshotDocument,
  viewportWidth: number,
) {
  if (!("document" in globalThis))
    return yield* new SnapshotImportError({
      reason: "Web snapshot capture requires a browser environment.",
    });

  const viewportHeight = presetHeightFor(viewportWidth);

  return yield* Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () =>
        new Promise<HTMLIFrameElement>((resolve, reject) => {
          const iframe = document.createElement("iframe");
          // Strictly forbid scripts, forms, popups, and top navigation.
          iframe.setAttribute("sandbox", "allow-same-origin");
          iframe.setAttribute("aria-hidden", "true");
          iframe.setAttribute("tabindex", "-1");
          iframe.style.position = "fixed";
          iframe.style.left = "-20000px";
          iframe.style.top = "0";
          iframe.style.width = String(viewportWidth) + "px";
          iframe.style.height = String(viewportHeight) + "px";
          iframe.style.border = "0";
          iframe.style.visibility = "hidden";
          iframe.style.pointerEvents = "none";
          iframe.srcdoc = prepared.srcdoc;
          iframe.addEventListener("load", () => resolve(iframe), { once: true });
          iframe.addEventListener("error", () => reject(new Error("Sandbox load failed")), {
            once: true,
          });
          document.body.append(iframe);
        }),
      catch: () =>
        new SnapshotImportError({ reason: "Could not initialize sandbox for snapshot." }),
    }),
    (iframe) =>
      Effect.tryPromise({
        try: async (): Promise<SnapshotDocument> => {
          const rawDoc = iframe.contentDocument;
          const rawWin = iframe.contentWindow;

          if (rawDoc === null || rawWin === null) throw new Error("Sandbox document unavailable");
          const sandboxDoc: Document = rawDoc;
          const sandboxWin: Window = rawWin;

          // Wait for inline data-URI images inside the sandbox to decode before measuring.
          const imgElements = Array.from(sandboxDoc.querySelectorAll("img"));

          await Promise.all(
            imgElements.map(async (img) => {
              if (!img.complete) {
                await new Promise<void>((done) => {
                  img.addEventListener("load", () => done(), { once: true });
                  img.addEventListener("error", () => done(), { once: true });
                });
              }

              await img.decode().catch(() => undefined);
            }),
          );

          const bgAssets = new Map<string, SnapshotImageAsset>();
          const bgUris = new Set<string>();

          for (const el of Array.from(sandboxDoc.querySelectorAll("*"))) {
            const uri = backgroundDataUri(sandboxWin.getComputedStyle(el).backgroundImage);

            if (uri !== undefined) bgUris.add(uri);
          }

          const decodedBackgrounds = await Promise.all(
            Array.from(bgUris, async (uri) => [uri, await decodeRasterDimensions(uri)] as const),
          );

          for (const [uri, decoded] of decodedBackgrounds) {
            if (decoded !== undefined) bgAssets.set(uri, decoded);
          }

          const indexedRules: IndexedStyleRule[] = [];

          for (const sheet of Array.from(sandboxDoc.styleSheets)) {
            try {
              collectStyleRules(sheet.cssRules, sandboxWin, indexedRules);
            } catch {
              // Ignore inaccessible stylesheets.
            }
          }

          let maxBottom = 0;

          function collectChildren(container: Node, parentStyle: SnapshotStyle): SnapshotNode[] {
            const result: SnapshotNode[] = [];

            for (const child of container.childNodes) {
              for (const captured of captureNode(child, parentStyle)) result.push(captured);
            }

            return result;
          }

          function captureNode(
            node: ChildNode,
            parentStyle: SnapshotStyle,
          ): readonly SnapshotNode[] {
            if (isTextNode(node)) {
              if (node.data.trim() === "") return [];
              const range = sandboxDoc.createRange();
              range.selectNodeContents(node);
              const box = range.getBoundingClientRect();

              if (box.width <= 0 || box.height <= 0) return [];
              maxBottom = Math.max(maxBottom, box.bottom);

              return [{ kind: "text", text: node.data, rect: rectOf(box), style: parentStyle }];
            }

            if (!isElementNode(node)) return [];

            if (node.getAttribute("data-draftroom-omitted") === "external-image") return [];

            if (isSvgElementNode(node) && node.localName === "svg") {
              const box = node.getBoundingClientRect();

              if (box.width <= 0 || box.height <= 0) return [];
              maxBottom = Math.max(maxBottom, box.bottom);
              const style = readComputedStyle(sandboxWin.getComputedStyle(node));

              return [
                {
                  kind: "svg",
                  name: elementName(node),
                  markup: serializeSvgElement(node, rectOf(box)),
                  rect: rectOf(box),
                  style,
                },
              ];
            }

            if (!isHtmlElementNode(node)) return [];
            const computed = sandboxWin.getComputedStyle(node);

            if (computed.display === "none") return [];
            const authoredWidth = authoredCssProperty(node, indexedRules, "width");
            const authoredHeight = authoredCssProperty(node, indexedRules, "height");
            const authoredLeft = authoredCssProperty(node, indexedRules, "left");
            const authoredRight = authoredCssProperty(node, indexedRules, "right");
            const authoredTop = authoredCssProperty(node, indexedRules, "top");
            const authoredBottom = authoredCssProperty(node, indexedRules, "bottom");

            const style: SnapshotStyle = {
              ...readComputedStyle(computed),
              ...(authoredWidth !== undefined && { authoredWidth }),
              ...(authoredHeight !== undefined && { authoredHeight }),
              ...(authoredLeft !== undefined && { authoredLeft }),
              ...(authoredRight !== undefined && { authoredRight }),
              ...(authoredTop !== undefined && { authoredTop }),
              ...(authoredBottom !== undefined && { authoredBottom }),
            };

            if (computed.display === "contents") return collectChildren(node, style);

            const box = node.getBoundingClientRect();

            if (box.width <= 0 || box.height <= 0) return [];
            maxBottom = Math.max(maxBottom, box.bottom);

            if (isHtmlImageElement(node)) {
              const src = node.getAttribute("src") ?? "";

              if (/^data:image\/svg\+xml\b/i.test(src)) {
                const svgMarkupText = decodeDataSvg(src);

                if (svgMarkupText !== undefined) {
                  return [
                    {
                      kind: "svg",
                      name: elementName(node) ?? nonEmpty(node.alt) ?? "Image",
                      markup: svgMarkupText,
                      rect: rectOf(box),
                      style,
                    },
                  ];
                }
              }

              const image =
                isValidRasterDataUri(src) && node.naturalWidth > 0 && node.naturalHeight > 0
                  ? { src, width: node.naturalWidth, height: node.naturalHeight }
                  : undefined;

              return [
                makeElementNode(
                  "IMG",
                  elementName(node) ?? nonEmpty(node.alt) ?? "Image",
                  rectOf(box),
                  style,
                  [],
                  image !== undefined ? { image } : {},
                ),
              ];
            }

            const children = collectChildren(node, style);
            const bgUri = backgroundDataUri(style.backgroundImage);
            const backgroundAsset = bgUri === undefined ? undefined : bgAssets.get(bgUri);

            const unrotatedSize =
              style.transform !== "" &&
              style.transform !== "none" &&
              node.offsetWidth > 0 &&
              node.offsetHeight > 0
                ? { width: node.offsetWidth, height: node.offsetHeight }
                : undefined;

            const inputType = isHtmlInputElement(node) ? node.type.toLowerCase() : undefined;

            if (inputType === "hidden") return [];

            const inputText = isHtmlInputElement(node)
              ? inputType === "password"
                ? nonEmpty(node.placeholder)
                : (nonEmpty(node.value) ?? nonEmpty(node.placeholder))
              : isHtmlTextAreaElement(node)
                ? (nonEmpty(node.value) ?? nonEmpty(node.placeholder))
                : isHtmlSelectElement(node)
                  ? nonEmpty(node.selectedOptions[0]?.textContent ?? undefined)
                  : undefined;

            const extras: ElementNodeExtras = {};

            if (unrotatedSize !== undefined) extras.unrotatedSize = unrotatedSize;

            if (backgroundAsset !== undefined) extras.backgroundAsset = backgroundAsset;

            if (inputText !== undefined) extras.inputText = inputText;

            if (inputType !== undefined) extras.inputType = inputType;

            if (isHtmlInputElement(node) && (inputType === "checkbox" || inputType === "radio"))
              extras.checked = node.checked;

            if (node.tagName.toUpperCase() === "A") {
              const rawHref = node.getAttribute("href")?.trim();

              if (rawHref !== undefined && Schema.is(SafeUrl)(rawHref)) extras.href = rawHref;
            }

            return [
              makeElementNode(
                node.tagName.toUpperCase(),
                elementName(node),
                rectOf(box),
                style,
                children,
                extras,
              ),
            ];
          }

          const htmlStyle = sandboxWin.getComputedStyle(sandboxDoc.documentElement);
          const bodyStyle = readComputedStyle(sandboxWin.getComputedStyle(sandboxDoc.body));
          const bodyBox = sandboxDoc.body.getBoundingClientRect();
          const bodyChildren = collectChildren(sandboxDoc.body, bodyStyle);
          const bodyBgUri = backgroundDataUri(bodyStyle.backgroundImage);
          const bodyBgAsset = bodyBgUri === undefined ? undefined : bgAssets.get(bodyBgUri);

          const bodyNode = makeElementNode(
            "BODY",
            elementName(sandboxDoc.body),
            rectOf(bodyBox),
            bodyStyle,
            bodyChildren,
            bodyBgAsset !== undefined ? { backgroundAsset: bodyBgAsset } : {},
          );

          const contentHeight = Math.max(
            1,
            Math.ceil(Math.max(bodyBox.bottom, sandboxDoc.body.scrollHeight, maxBottom)),
          );

          return {
            title: prepared.title,
            viewportWidth,
            contentHeight,
            htmlBackgroundColor: htmlStyle.backgroundColor,
            htmlBackgroundImage: htmlStyle.backgroundImage,
            body: bodyNode,
            omissions: prepared.omissions,
          };
        },
        catch: () => new SnapshotImportError({ reason: "Could not measure web snapshot layout." }),
      }),
    (iframe) => Effect.sync(() => iframe.remove()),
  );
});

/**
 * Render an untrusted HTML + CSS snapshot inside a script-blocked, CSP-hardened offscreen iframe
 * at the requested viewport width, then convert the computed DOM layout and styles into validated
 * native Draftroom layers.
 */
export const importWebSnapshot = Effect.fn("snapshot.import")(function* (
  source: string,
  options: SnapshotCaptureOptions,
  fresh: () => LayerId,
) {
  if (source.trim() === "")
    return yield* new SnapshotImportError({
      reason: "Paste HTML markup or choose an HTML snapshot file.",
    });

  const width = options.viewportWidth ?? defaultSnapshotViewportWidth;

  if (!Schema.is(SnapshotViewportWidth)(width))
    return yield* new SnapshotImportError({
      reason:
        "Viewport width must be a whole number from " +
        String(minSnapshotViewportWidth) +
        " to " +
        String(maxSnapshotViewportWidth) +
        ".",
    });

  const prepared = prepareSnapshotDocument(source);
  const measured = yield* measureSandbox(prepared, width);

  if (measured.body.children.length === 0)
    return yield* new SnapshotImportError({
      reason: "No visible HTML elements found in the snapshot.",
    });

  return yield* convertSnapshotDocument(measured, options, fresh);
});

/**
 * Decode, sanitize, and convert an untrusted clipboard web snapshot produced by the browser
 * extension into validated native Draftroom layers ready for direct placement on the canvas.
 */
export const importClipboardSnapshot = Effect.fn("snapshot.importClipboard")(function* (
  text: string,
  fresh: () => LayerId,
) {
  const decoded = yield* decodeWebSnapshot(text);
  const sanitized = sanitizeWebSnapshotDocument(decoded);

  return yield* convertSnapshotDocument(
    sanitized,
    { origin: { x: 0, y: 0 }, viewportWidth: sanitized.viewportWidth },
    fresh,
  );
});
