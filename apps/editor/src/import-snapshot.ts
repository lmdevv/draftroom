import { Effect, Option, Schema } from "effect";
import {
  GridDefinition,
  GridPlacement,
  ImageFill,
  blendModes,
  type Layer,
  type LayerId,
  type Point,
} from "@draftroom/core";
import { parseRadius } from "./corners.ts";
import { importBorder } from "./import-border.ts";
import { importGradient } from "./import-gradient.ts";
import { importColor, importShadows } from "./import-paint.ts";
import { importSvg } from "./import-svg.ts";
import { importedType, textProperties } from "./import-type.ts";
import {
  snapshotLayers,
  type SnapshotAlignment,
  type SnapshotBox,
  type SnapshotDisplay,
  type SnapshotEdges,
  type SnapshotItem,
  type SnapshotNode,
  type SnapshotPaint,
  type SnapshotText,
} from "./snapshot-layers.ts";
import { webFontFor, webFonts } from "./web-fonts.ts";

type View = Window & typeof globalThis;

type Layout = NonNullable<Layer["layout"]>;

type Packing = NonNullable<Layout["wrap"]>["align"];

/** Common capture widths. Each height sets the initial viewport used by `vh` units. */
export const viewportPresets = [
  { width: 1440, height: 900, label: "Desktop" },
  { width: 1280, height: 800, label: "Laptop" },
  { width: 768, height: 1024, label: "Tablet" },
  { width: 390, height: 844, label: "Phone" },
] as const;

const maxSnapshotLength = 5_000_000;

/** A pasted or uploaded HTML document and the viewport width at which to capture it. */
export const SnapshotRequest = Schema.Struct({
  html: Schema.NonEmptyString.check(Schema.isMaxLength(maxSnapshotLength), Schema.isPattern(/\S/)),
  width: Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 3840 })),
});

export type SnapshotRequest = typeof SnapshotRequest.Type;

class SnapshotImportError extends Schema.TaggedError<
  SnapshotImportError,
  { readonly brand: unique symbol }
>()("SnapshotImportError", { reason: Schema.String }) {}

/** Content that a snapshot import leaves out instead of guessing. */
export type Omission = "script" | "external" | "element" | "style";

const omissionNames = {
  script: ["script", "scripts"],
  external: ["external resource", "external resources"],
  element: ["unsupported element", "unsupported elements"],
  style: ["unsupported style", "unsupported styles"],
} as const satisfies Record<Omission, readonly [string, string]>;

const omissionOrder: readonly Omission[] = ["script", "external", "element", "style"];

/** Describe omitted snapshot content for the status line, or undefined when nothing was left out. */
export function omissionSummary(omitted: ReadonlyMap<Omission, number>) {
  const parts = omissionOrder.flatMap((kind) => {
    const count = omitted.get(kind) ?? 0;

    if (count === 0) return [];
    const [one, many] = omissionNames[kind];

    return [String(count) + " " + (count === 1 ? one : many)];
  });

  return parts.length === 0 ? undefined : "Omitted " + parts.join(", ");
}

// Nothing in the snapshot may reach the network. Inline styles and embedded data stay usable.
const policy = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src 'self' data:",
  "form-action 'none'",
].join("; ");

const blockedElements =
  "script,noscript,iframe,frame,frameset,object,embed,applet,portal,base,link,meta[http-equiv]";

const resourceAttributes = new Set([
  "src",
  "srcset",
  "imagesrcset",
  "poster",
  "background",
  "data",
  "href",
  "xlink:href",
  "action",
  "formaction",
  "ping",
  "manifest",
]);

const remoteUrl = /url\(\s*(["']?)(?!data:|#)[^)"']+\1\s*\)|@import\b/gi;

const renderTimeout = 10_000;

/** Copy the bundled faces, under their saved and picker names, so that text measures the same. */
function bundledFaces() {
  const rules: string[] = [];

  for (const sheet of document.styleSheets) {
    let list: CSSRuleList;

    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }

    for (const rule of list) {
      if (!(rule instanceof CSSFontFaceRule)) continue;

      const family = rule.style
        .getPropertyValue("font-family")
        .replace(/^["']|["']$/g, "")
        .trim();

      const face = webFontFor(family);

      if (face === undefined || face !== family) continue;
      const base = sheet.href ?? document.baseURI;

      const css = rule.cssText.replace(
        /url\((["']?)([^)"']+)\1\)/g,
        (_match, _quote, url: string) => "url(" + JSON.stringify(new URL(url, base).href) + ")",
      );

      rules.push(
        css,
        css.replace(
          /font-family:[^;]+;/,
          "font-family: " + JSON.stringify(webFonts[face].label) + ";",
        ),
      );
    }
  }

  return rules.join("\n");
}

/** Parse inertly, strip active and remote content, and pin a policy before any author markup. */
function sanitize(source: string, omit: (kind: Omission) => void) {
  const parsed = new DOMParser().parseFromString(source, "text/html");

  for (const element of parsed.querySelectorAll(blockedElements)) {
    const tag = element.localName;
    omit(
      tag === "script" ? "script" : ["link", "base", "meta"].includes(tag) ? "external" : "element",
    );
    element.remove();
  }

  for (const element of parsed.querySelectorAll("*")) {
    for (const { name, value } of Array.from(element.attributes)) {
      const key = name.toLowerCase();

      if (key.startsWith("on")) {
        element.removeAttribute(name);
        omit("script");
        continue;
      }

      if (key === "loading") element.setAttribute(name, "eager");

      if (key === "style") {
        for (const _ of value.matchAll(remoteUrl)) omit("external");
      }

      if (!resourceAttributes.has(key)) continue;
      const target = value.trim().toLowerCase();

      if (target.startsWith("#") || (target.startsWith("data:") && key !== "href")) continue;
      // Links stay inert because the renderer has no scripts, popups or navigation.
      const link = element.localName === "a" && key === "href";

      if (link && !target.startsWith("javascript:")) continue;
      element.removeAttribute(name);
      omit(link ? "script" : "external");
    }
  }

  for (const style of parsed.querySelectorAll("style")) {
    for (const _ of style.textContent.matchAll(remoteUrl)) omit("external");
  }

  const meta = parsed.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = policy;
  const faces = parsed.createElement("style");
  faces.textContent = bundledFaces();
  parsed.head.prepend(meta, faces);

  return "<!doctype html>" + parsed.documentElement.outerHTML;
}

/** A hidden, inert frame with scripts disabled. Same-origin access only lets the editor measure it. */
function render(markup: string, width: number, height: number) {
  return Effect.callback<HTMLIFrameElement, SnapshotImportError>((resume) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.title = "Web snapshot renderer";
    frame.tabIndex = -1;
    frame.inert = true;
    frame.dataset.snapshotRenderer = "";

    frame.style.cssText = [
      "position: fixed",
      "top: 0",
      "left: " + String(-width - 100) + "px",
      "width: " + String(width) + "px",
      "height: " + String(height) + "px",
      "border: 0",
      "opacity: 0",
      "pointer-events: none",
    ].join("; ");

    const timer = setTimeout(() => {
      frame.remove();
      resume(
        Effect.fail(new SnapshotImportError({ reason: "The snapshot took too long to render." })),
      );
    }, renderTimeout);

    frame.addEventListener(
      "load",
      () => {
        clearTimeout(timer);
        resume(Effect.succeed(frame));
      },
      { once: true },
    );

    frame.srcdoc = markup;
    document.body.append(frame);

    return Effect.sync(() => {
      clearTimeout(timer);
      frame.remove();
    });
  });
}

function px(value: string) {
  const n = Number.parseFloat(value);

  return Number.isFinite(n) ? n : 0;
}

function gap(value: string) {
  return value === "normal" ? 0 : px(value);
}

function edges(
  style: CSSStyleDeclaration,
  name: "padding" | "margin" | "border",
  suffix: "" | "-width",
): SnapshotEdges {
  const side = (edge: string) => px(style.getPropertyValue(name + "-" + edge + suffix));

  return { top: side("top"), right: side("right"), bottom: side("bottom"), left: side("left") };
}

function measure(rect: DOMRect): SnapshotBox {
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

function alignment(value: string): SnapshotAlignment | undefined {
  switch (value) {
    case "normal":
    case "stretch":
      return "stretch";
    case "start":
    case "flex-start":
    case "self-start":
    case "left":
      return "start";
    case "center":
      return "center";
    case "end":
    case "flex-end":
    case "self-end":
    case "right":
      return "end";
    default:
      return undefined;
  }
}

function justification(value: string): Layout["justify"] | undefined {
  switch (value) {
    case "normal":
    case "start":
    case "flex-start":
    case "left":
      return "start";
    case "center":
      return "center";
    case "end":
    case "flex-end":
    case "right":
      return "end";
    case "space-between":
      return "space-between";
    default:
      return undefined;
  }
}

function packing(value: string): Packing | undefined {
  switch (value) {
    case "space-between":
    case "space-around":
    case "space-evenly":
      return value;
    case "normal":
      return "stretch";
    default:
      return alignment(value);
  }
}

const block: SnapshotDisplay = { kind: "block" };

function displayOf(style: CSSStyleDeclaration): SnapshotDisplay {
  const rowGap = gap(style.rowGap);
  const columnGap = gap(style.columnGap);

  if (style.display === "flex" || style.display === "inline-flex") {
    const direction = style.flexDirection;

    if ((direction !== "row" && direction !== "column") || style.flexWrap === "wrap-reverse")
      return block;
    const wrap = style.flexWrap === "wrap" ? packing(style.alignContent) : undefined;

    if (style.flexWrap === "wrap" && wrap === undefined) return block;

    return {
      kind: "flex",
      direction,
      wrap,
      rowGap,
      columnGap,
      justify: justification(style.justifyContent),
      align: alignment(style.alignItems),
    };
  }

  if (style.display !== "grid" && style.display !== "inline-grid") return block;
  const align = alignment(style.alignItems);
  const packColumns = packing(style.justifyContent);
  const packRows = packing(style.alignContent);

  if (
    align === undefined ||
    packColumns === undefined ||
    packRows === undefined ||
    style.gridTemplateAreas !== "none" ||
    !["normal", "stretch", "start", "legacy"].includes(style.justifyItems)
  )
    return block;

  const grid = Schema.decodeUnknownOption(GridDefinition)({
    columns: style.gridTemplateColumns,
    rows: style.gridTemplateRows,
    rowGap,
    autoFlow: style.gridAutoFlow,
    autoColumns: style.gridAutoColumns,
    autoRows: style.gridAutoRows,
    packColumns,
    packRows,
  });

  return Option.isSome(grid) ? { kind: "grid", grid: grid.value, columnGap, align } : block;
}

function gridLine(start: string, end: string) {
  return end === "auto" ? start : start + " / " + end;
}

const flowless: SnapshotItem = {
  positioned: false,
  margin: { top: 0, right: 0, bottom: 0, left: 0 },
  grow: 0,
  alignSelf: "auto",
  order: 0,
  gridCell: undefined,
};

function itemOf(style: CSSStyleDeclaration): SnapshotItem {
  const column = gridLine(style.gridColumnStart, style.gridColumnEnd);
  const row = gridLine(style.gridRowStart, style.gridRowEnd);

  const cell =
    Schema.is(GridPlacement)(column) &&
    Schema.is(GridPlacement)(row) &&
    (column !== "auto" || row !== "auto")
      ? { column, row }
      : undefined;

  return {
    positioned: style.position === "absolute" || style.position === "fixed",
    margin: edges(style, "margin", ""),
    grow: px(style.flexGrow),
    alignSelf: style.alignSelf === "auto" ? "auto" : (alignment(style.alignSelf) ?? "other"),
    order: px(style.order),
    gridCell: cell,
  };
}

/** Accept rotation about the center. Scale and skew have no native equivalent. */
function rotationOf(transform: string): number | undefined {
  if (transform === "none") return 0;
  const values = /^matrix\(([^)]+)\)$/.exec(transform)?.[1]?.split(",").map(Number);
  const [a, b, c, d] = values ?? [];

  if (a === undefined || b === undefined || c === undefined || d === undefined) return undefined;

  if (Math.abs(Math.hypot(a, b) - 1) > 0.001 || Math.abs(c + b) > 0.001 || Math.abs(d - a) > 0.001)
    return undefined;

  return Math.round(((Math.atan2(b, a) * 180) / Math.PI) * 100) / 100;
}

function filterBlur(value: string) {
  if (value === "none") return 0;
  const radius = /^blur\(([\d.]+)px\)$/.exec(value)?.[1];

  return radius === undefined ? undefined : Number(radius);
}

function corner(value: string, box: SnapshotBox) {
  const first = value.split(" ")[0] ?? "0px";
  const limit = Math.min(box.width, box.height) / 2;

  const size = first.endsWith("%")
    ? (px(first) / 100) * Math.min(box.width, box.height)
    : px(first);

  return Math.min(limit, Math.max(0, size));
}

const corners = [
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
] as const;

function rasterUrl(image: string) {
  return /^url\("(data:image\/(?:png|jpeg|webp);base64,[^"]+)"\)$/.exec(image)?.[1];
}

function overflowOf(style: CSSStyleDeclaration): NonNullable<Layer["overflow"]> {
  const axes = [style.overflowX, style.overflowY];

  if (axes.some((value) => value === "hidden" || value === "clip")) return "hidden";

  return axes.some((value) => value === "auto" || value === "scroll") ? "scroll" : "visible";
}

/** Convert box paint from computed CSS. Raster backgrounds load separately. */
function paintOf(style: CSSStyleDeclaration, box: SnapshotBox, omit: (kind: Omission) => void) {
  const current = importColor(style.color) ?? { color: "#000000", opacity: 1 };
  const background = importColor(style.backgroundColor);
  const solid = background !== undefined && background.opacity > 0 ? background : undefined;
  const image = style.backgroundImage;
  const gradient = image === "none" ? undefined : importGradient(image);
  const raster = rasterUrl(image);

  if (image !== "none" && gradient === undefined && raster === undefined)
    omit(image.includes("url(") ? "external" : "style");
  const border = importBorder(style, current);

  if (border.skipped) omit("style");
  const shadows = importShadows(style.boxShadow, current);

  if (shadows === undefined) omit("style");
  const blur = filterBlur(style.filter);
  const backdropBlur = filterBlur(style.backdropFilter);

  if (blur === undefined || backdropBlur === undefined) omit("style");
  const blendMode = blendModes.find((mode) => mode === style.mixBlendMode);

  if (blendMode === undefined) omit("style");
  const radius = parseRadius(corners.map((key) => corner(style.getPropertyValue(key), box)));
  const fill = gradient ?? solid?.color;

  let paint: SnapshotPaint = {
    fillEnabled: fill !== undefined,
    opacity: Math.min(1, Math.max(0, px(style.opacity))),
    radius: radius ?? 0,
    overflow: overflowOf(style),
  };

  if (fill !== undefined) paint = { ...paint, fill };

  if (gradient === undefined && solid !== undefined && solid.opacity < 1)
    paint = { ...paint, fillOpacity: solid.opacity };

  if (border.border !== undefined) paint = { ...paint, border: border.border };

  if (shadows !== undefined && shadows.length > 0) paint = { ...paint, shadows };

  if (blur !== undefined && blur > 0) paint = { ...paint, blur };

  if (backdropBlur !== undefined && backdropBlur > 0) paint = { ...paint, backdropBlur };

  if (blendMode !== undefined && blendMode !== "normal") paint = { ...paint, blendMode };

  const painted =
    fill !== undefined ||
    raster !== undefined ||
    border.border !== undefined ||
    (shadows !== undefined && shadows.length > 0);

  const ellipse = corners.every((key) => style.getPropertyValue(key) === "50%");

  return { paint, painted, ellipse, raster };
}

/** Inline boxes without their own paint flatten into the text of their block. */
function decorated(style: CSSStyleDeclaration) {
  const background = importColor(style.backgroundColor);

  return (
    (background !== undefined && background.opacity > 0) ||
    style.backgroundImage !== "none" ||
    style.boxShadow !== "none" ||
    ["top", "right", "bottom", "left"].some(
      (side) =>
        px(style.getPropertyValue("border-" + side + "-width")) > 0 ||
        px(style.getPropertyValue("padding-" + side)) > 0,
    )
  );
}

const replaced = new Set(["img", "svg", "video", "audio", "canvas", "input", "textarea", "select"]);

const ignored = new Set([
  "head",
  "style",
  "script",
  "template",
  "title",
  "meta",
  "link",
  "noscript",
]);

const unsupported = new Set([
  "video",
  "audio",
  "canvas",
  "iframe",
  "object",
  "embed",
  "select",
  "math",
  "dialog",
]);

const presentation = [
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stop-color",
  "stop-opacity",
];

function collapse(text: string, preserve: boolean) {
  return preserve ? text : text.replace(/[ \t\n\r\f]+/g, " ");
}

function tidy(text: string, preserve: boolean) {
  if (preserve) return text.replace(/^\n+|\n+$/g, "");

  return text
    .replace(/ *\n */g, "\n")
    .replace(/ {2,}/g, " ")
    .trim();
}

function snippet(text: string) {
  const line = text.replace(/\s+/g, " ").trim();

  return line.length > 40 ? line.slice(0, 39) + "…" : line;
}

function nameOf(element: Element) {
  const label = [element.getAttribute("aria-label"), element.getAttribute("alt")]
    .map((value) => value?.trim() ?? "")
    .find((value) => value !== "");

  if (label !== undefined) return label;

  if (element.id !== "") return element.id;
  const first = element.classList.item(0);

  if (first !== null) return first;
  const tag = element.localName;

  return tag.charAt(0).toUpperCase() + tag.slice(1);
}

function decodeDataUri(src: string) {
  const comma = src.indexOf(",");

  if (comma < 0) return undefined;
  const header = src.slice(0, comma);
  const payload = src.slice(comma + 1);

  try {
    return header.endsWith(";base64") ? atob(payload) : decodeURIComponent(payload);
  } catch {
    return undefined;
  }
}

function backgroundFit(size: string): ImageFill["fit"] | undefined {
  if (size === "cover" || size === "contain") return size;

  return size === "100% 100%" ? "fill" : undefined;
}

function objectFit(fit: string): ImageFill["fit"] {
  if (fit === "cover" || fit === "contain") return fit;

  return fit === "fill" ? "fill" : "contain";
}

const loadRaster = Effect.fn("snapshot.raster")(function* (src: string, fit: ImageFill["fit"]) {
  const image = yield* Effect.tryPromise({
    try: async () => {
      const element = new Image();
      element.src = src;
      await element.decode();

      return element;
    },
    catch: () => new SnapshotImportError({ reason: "Unreadable image" }),
  });

  return Schema.decodeOption(ImageFill)({
    kind: "image",
    src,
    width: image.naturalWidth,
    height: image.naturalHeight,
    fit,
  });
});

function textRun(
  text: string,
  box: SnapshotBox,
  style: CSSStyleDeclaration,
  hug: boolean,
): SnapshotText {
  return {
    kind: "text",
    name: snippet(text),
    text,
    box,
    hug,
    rotation: 0,
    item: flowless,
    type: textProperties(importedType(style)),
  };
}

function singleLine(box: SnapshotBox, style: CSSStyleDeclaration) {
  const line = px(style.lineHeight) || px(style.fontSize) * 1.2;

  return box.height <= line * 1.5;
}

/** Walk the rendered document and record what the browser resolved for each visible box. */
function captureDocument(
  doc: Document,
  view: View,
  viewport: { readonly width: number; readonly height: number },
  fresh: () => LayerId,
  omit: (kind: Omission) => void,
) {
  function glyphs(node: Node) {
    const range = doc.createRange();
    range.selectNodeContents(node);

    return measure(range.getBoundingClientRect());
  }

  function inlineOnly(element: Element): boolean {
    for (const node of element.childNodes) {
      if (!(node instanceof view.Element)) continue;

      if (node.localName === "br") continue;
      const style = view.getComputedStyle(node);

      if (style.display === "none") continue;

      if (
        style.display !== "inline" ||
        replaced.has(node.localName) ||
        decorated(style) ||
        !inlineOnly(node)
      )
        return false;
    }

    return true;
  }

  function textOf(element: Element, preserve: boolean): string {
    let result = "";

    for (const node of element.childNodes) {
      if (node instanceof view.Text) result += collapse(node.data, preserve);
      else if (node instanceof view.Element) {
        if (node.localName === "br") result += "\n";
        else if (view.getComputedStyle(node).display !== "none") result += textOf(node, preserve);
      }
    }

    return result;
  }

  // Leaf boxes keep their layout size and turn about the measured center.
  function turned(element: Element, box: SnapshotBox, rotation: number): SnapshotBox {
    if (rotation === 0 || !(element instanceof view.HTMLElement)) return box;
    const width = element.offsetWidth;
    const height = element.offsetHeight;

    return {
      x: box.x + box.width / 2 - width / 2,
      y: box.y + box.height / 2 - height / 2,
      width,
      height,
    };
  }

  const vector = Effect.fnUntraced(function* (
    source: Element,
    box: SnapshotBox,
    name: string,
    item: SnapshotItem,
    styled: boolean,
  ) {
    const clone = source.cloneNode(true);

    if (!(clone instanceof view.Element) && !(clone instanceof Element)) return undefined;

    if (styled) {
      const originals = [source, ...source.querySelectorAll("*")];
      const copies = [clone, ...clone.querySelectorAll("*")];

      for (const [index, original] of originals.entries()) {
        const copy = copies[index];

        if (copy === undefined) continue;
        const style = view.getComputedStyle(original);

        for (const key of presentation) {
          const value = style.getPropertyValue(key);

          if (value !== "" && !value.startsWith("url(")) copy.setAttribute(key, value);
        }
      }
    }

    clone.setAttribute("width", String(box.width));
    clone.setAttribute("height", String(box.height));
    const markup = new XMLSerializer().serializeToString(clone);

    const imported = yield* importSvg(
      markup,
      { x: box.width / 2, y: box.height / 2 },
      fresh,
      name,
    ).pipe(Effect.option);

    if (Option.isNone(imported)) {
      omit("element");

      return undefined;
    }

    const node: SnapshotNode = {
      kind: "vector",
      name,
      box,
      rotation: 0,
      item,
      layers: imported.value.layers,
    };

    return node;
  });

  const picture = Effect.fnUntraced(function* (
    element: Element,
    style: CSSStyleDeclaration,
    box: SnapshotBox,
    name: string,
    item: SnapshotItem,
    rotation: number,
  ) {
    const src = element.getAttribute("src") ?? "";

    // The sanitizer already counted a removed remote source.
    if (src === "") return undefined;

    if (src.startsWith("data:image/svg+xml")) {
      const markup = decodeDataUri(src);

      const root =
        markup === undefined
          ? null
          : new DOMParser().parseFromString(markup, "image/svg+xml").querySelector("svg");

      if (root === null) {
        omit("element");

        return undefined;
      }

      return yield* vector(root, box, name, item, false);
    }

    const fill =
      element instanceof view.HTMLImageElement
        ? Schema.decodeOption(ImageFill)({
            kind: "image",
            src,
            width: element.naturalWidth,
            height: element.naturalHeight,
            fit: objectFit(style.objectFit),
          })
        : Option.none();

    if (Option.isNone(fill)) {
      omit("element");

      return undefined;
    }

    const node: SnapshotNode = {
      kind: "image",
      name,
      box: turned(element, box, rotation),
      rotation,
      item,
      fill: fill.value,
      paint: paintOf(style, box, omit).paint,
    };

    return node;
  });

  const childrenOf: (element: Element) => Effect.Effect<SnapshotNode[]> = Effect.fnUntraced(
    function* (element: Element) {
      const style = view.getComputedStyle(element);
      const preserve = style.whiteSpace.startsWith("pre") || style.whiteSpace === "break-spaces";
      const result: SnapshotNode[] = [];

      for (const node of element.childNodes) {
        if (node instanceof view.Text) {
          const text = tidy(collapse(node.data, preserve), preserve);

          if (text === "") continue;
          const box = glyphs(node);

          if (box.width > 0 && box.height > 0)
            result.push(textRun(text, box, style, singleLine(box, style)));
        } else if (node instanceof view.Element) {
          if (view.getComputedStyle(node).display === "contents")
            result.push(...(yield* childrenOf(node)));
          else {
            const child = yield* visit(node);

            if (child !== undefined) result.push(child);
          }
        }
      }

      return result;
    },
  );

  const visit: (element: Element) => Effect.Effect<SnapshotNode | undefined> = Effect.fnUntraced(
    function* (element: Element) {
      const tag = element.localName;

      if (ignored.has(tag)) return undefined;
      const style = view.getComputedStyle(element);

      if (style.display === "none" || style.visibility !== "visible") return undefined;

      if (unsupported.has(tag)) {
        omit("element");

        return undefined;
      }

      for (const pseudo of ["::before", "::after"]) {
        const content = view.getComputedStyle(element, pseudo).content;

        if (content !== "none" && content !== "normal") omit("style");
      }

      const box = measure(element.getBoundingClientRect());
      const name = nameOf(element);
      const item = itemOf(style);
      const rotation = rotationOf(style.transform);

      if (rotation === undefined) omit("style");

      if (tag === "svg") return yield* vector(element, box, name, item, true);

      if (tag === "img") return yield* picture(element, style, box, name, item, rotation ?? 0);
      const visual = paintOf(style, box, omit);
      let { paint } = visual;

      if (visual.raster !== undefined) {
        const fit = backgroundFit(style.backgroundSize);

        if (fit === undefined) omit("style");

        const raster = yield* loadRaster(visual.raster, fit ?? "cover").pipe(
          Effect.map(Option.getOrUndefined),
          Effect.orElseSucceed(() => undefined),
        );

        if (raster === undefined) omit("element");
        else paint = { ...paint, fill: raster, fillEnabled: true };
      }

      const border = edges(style, "border", "-width");
      const padding = edges(style, "padding", "");
      const display = displayOf(style);

      const inner: SnapshotBox = {
        x: box.x + border.left + padding.left,
        y: box.y + border.top + padding.top,
        width: box.width - border.left - border.right - padding.left - padding.right,
        height: box.height - border.top - border.bottom - padding.top - padding.bottom,
      };

      const field =
        element instanceof view.HTMLInputElement || element instanceof view.HTMLTextAreaElement
          ? element
          : undefined;

      const preserve = style.whiteSpace.startsWith("pre") || style.whiteSpace === "break-spaces";

      const text =
        field === undefined
          ? inlineOnly(element)
            ? tidy(textOf(element, preserve), preserve)
            : ""
          : field.value || field.placeholder;

      let children: SnapshotNode[] = [];

      if (text !== "") {
        const measured = field === undefined ? glyphs(element) : inner;
        const flow = display.kind !== "block";

        const textStyle =
          field !== undefined && field.value === ""
            ? view.getComputedStyle(element, "::placeholder")
            : style;

        // Flex and grid place anonymous text by its glyphs. Blocks lay out lines in the content box.
        const run = textRun(
          text,
          flow ? measured : inner,
          textStyle,
          flow && singleLine(measured, style),
        );

        if (!visual.painted && rotation === 0) return { ...run, item };
        children = [run];
      } else if (field === undefined) children = yield* childrenOf(element);

      const painted = visual.painted || paint.fill !== undefined;

      if (children.length === 0 && !painted) return undefined;
      const leaf = children.length === 0;
      let turn = rotation ?? 0;

      if (!leaf && turn !== 0) {
        omit("style");
        turn = 0;
      }

      const ellipse = leaf && visual.ellipse;

      const node: SnapshotNode = {
        kind: "element",
        name,
        box: leaf ? turned(element, box, turn) : box,
        rotation: turn,
        item,
        figure: leaf ? (ellipse ? "Ellipse" : "Rectangle") : "Frame",
        paint: ellipse ? { ...paint, radius: 0 } : paint,
        border,
        padding,
        display,
        children,
      };

      return node;
    },
  );

  return Effect.gen(function* () {
    const { body, documentElement: root } = doc;
    const children = yield* childrenOf(body);

    const backdrop = [body, root]
      .map((element) => importColor(view.getComputedStyle(element).backgroundColor))
      .find((paint) => paint !== undefined && paint.opacity > 0);

    const title = doc.title.trim();

    return {
      name: (title === "" ? "Web snapshot" : title) + " · " + String(viewport.width),
      width: viewport.width,
      height: Math.ceil(Math.max(root.scrollHeight, body.scrollHeight, viewport.height)),
      fill: backdrop?.color ?? "#ffffff",
      children,
    };
  });
}

/**
 * Render an HTML snapshot in a sandboxed frame at the requested viewport width and convert the
 * resolved cascade and layout into native layers inside a single artboard placed at `at`.
 *
 * Scripts, event handlers and remote resources never load. The result counts what was omitted.
 */
export const importSnapshot = Effect.fn("snapshot.import")(function* (
  input: typeof SnapshotRequest.Encoded,
  at: Point,
  fresh: () => LayerId,
) {
  const request = yield* Schema.decodeEffect(SnapshotRequest)(input).pipe(
    Effect.mapError(
      () =>
        new SnapshotImportError({
          reason: "Paste an HTML snapshot and choose a width from 320 to 3840 px.",
        }),
    ),
  );

  const omitted = new Map<Omission, number>();
  const omit = (kind: Omission) => omitted.set(kind, (omitted.get(kind) ?? 0) + 1);
  const height = viewportPresets.find((preset) => preset.width === request.width)?.height ?? 900;
  const viewport = { width: request.width, height };

  const markup = yield* Effect.try({
    try: () => sanitize(request.html, omit),
    catch: () => new SnapshotImportError({ reason: "Could not read the HTML snapshot." }),
  });

  const page = yield* Effect.scoped(
    Effect.gen(function* () {
      const frame = yield* Effect.acquireRelease(render(markup, viewport.width, height), (node) =>
        Effect.sync(() => node.remove()),
      );

      const doc = frame.contentDocument;
      const view = doc?.defaultView;

      if (doc === null || view === null || view === undefined)
        return yield* new SnapshotImportError({ reason: "Could not render the snapshot." });

      yield* Effect.tryPromise({
        try: () => doc.fonts.ready,
        catch: () => new SnapshotImportError({ reason: "Fonts unavailable" }),
      }).pipe(Effect.timeoutOption("3 seconds"), Effect.option);

      return yield* captureDocument(doc, view, viewport, fresh, omit);
    }),
  ).pipe(
    Effect.catchDefect(() =>
      Effect.fail(new SnapshotImportError({ reason: "Could not capture the snapshot." })),
    ),
  );

  const { layers, root } = snapshotLayers(page, at, fresh);

  return { layers, root, omitted };
});
