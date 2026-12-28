import {
  forbiddenWebSnapshotTags,
  initialWebSnapshotStyle,
  maxWebSnapshotDepth,
  maxWebSnapshotHeight,
  maxWebSnapshotLines,
  maxWebSnapshotNodes,
  maxWebSnapshotOmissions,
  maxWebSnapshotTextChars,
  maxWebSnapshotTitleChars,
  maxWebSnapshotWidth,
  SafeUrl,
  webSnapshotBackgroundUrl,
  webSnapshotClipboardVersion,
  type WebSnapshotDocument,
  type WebSnapshotElementNode,
  type WebSnapshotImageOmissionReason,
  type WebSnapshotMode,
  type WebSnapshotNode,
  type WebSnapshotOmission,
  type WebSnapshotRect,
  type WebSnapshotStyle,
  type WebSnapshotTextNode,
} from "@draftroom/core";
import { Schema, Struct } from "effect";
import { choiceSources, neutralStyle, quiet, readChoices, type Choices } from "./choices.ts";
import { splitCssLayers } from "./clean-css.ts";
import { cleanLink, isDrawnFrom, isPrivateName } from "./clean-link.ts";
import type { PageDrawing } from "./clean-svg.ts";
import {
  attribute,
  bodyOf,
  boxOf,
  drawnChildren,
  drawnParent,
  findEverywhere,
  frameAround,
  frameContent,
  isBlank,
  isElement,
  isFrame,
  isHtml,
  isImage,
  isShadowRoot,
  isSvg,
  isText,
  lineBoxesOf,
  localName,
  rootOf,
} from "./dom.ts";
import { drawPageSvg } from "./draw-svg.ts";
import { formChoices, readField, typedText, type PageSource } from "./fields.ts";
import { fontCss, isIconText, readFonts, type Fonts } from "./fonts.ts";
import {
  enter,
  isTurned,
  multiply,
  placeBox,
  readTurn,
  round,
  unturnedSize,
  upright,
  type Space,
} from "./geometry.ts";
import { bulletBox, readMarker, type ListNumbers } from "./markers.ts";
import {
  copyPicture,
  drawBackground,
  drawGlyphs,
  loadBackground,
  readBackground,
  spend,
  svgFromAddress,
  usualDrawingTime,
  type Background,
  type DrawingBudget,
  type PictureBudget,
} from "./pictures.ts";
import { hideRepeated } from "./hide-repeated.ts";
import { repeatedText, standInFor, type RepeatedText } from "./repeated-text.ts";
import { readAuthored, readStyle, typedStyle, type StyleCache } from "./style.ts";
import { leadingSpace, textLines, trailingSpace } from "./text-lines.ts";
import { evenLines, sampleText } from "./typed-lines.ts";
import {
  isFilled,
  isInTypedPlace,
  isTypedPlace,
  isTypedSource,
  placesBeside,
  typedSources,
  typedTexts,
} from "./typed-places.ts";
import { faintest } from "./visibility-values.ts";
import {
  hasInk,
  isCovered,
  isMaskedAway,
  isRendered,
  ownOpacity,
  shownChildren,
} from "./visibility.ts";

type ElementNode = {
  -readonly [Name in keyof WebSnapshotElementNode]: WebSnapshotElementNode[Name];
};

type Clip = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/** What an element hands down to its children. */
type Place = {
  readonly win: Window;
  readonly doc: Document;
  readonly space: Space;
  readonly display: string;
  /** Style of the element around a text. */
  readonly style: WebSnapshotStyle;
  readonly css: CSSStyleDeclaration;
  readonly parent: Element | undefined;
  readonly clip: Clip;
  /** Part that is visible of a box that leaves its parent, as `position: absolute` does. */
  readonly outerClip: Clip;
  /** Area that positioned children count from. */
  readonly container: WebSnapshotRect;
  readonly visible: boolean;
  /** Opacity of this element and everything around it. */
  readonly opacity: number;
  /** The background of an element around the text shows through its letters. */
  readonly painted: boolean;
  /** A person types here, so nothing but layout may leave the page. */
  readonly typed: boolean;
  /** Style around a part of a form whose look tells what was chosen. */
  readonly choice: WebSnapshotStyle | undefined;
  readonly depth: number;
};

type BackgroundJob = {
  readonly node: ElementNode;
  readonly address: string;
  readonly css: CSSStyleDeclaration;
  readonly box: { readonly width: number; readonly height: number };
};

type Capture = {
  readonly source: PageSource;
  readonly page: boolean;
  readonly ignored: Element | undefined;
  readonly omissions: Set<WebSnapshotOmission>;
  readonly styles: StyleCache;
  readonly fonts: Fonts;
  readonly lists: ListNumbers;
  readonly pictures: PictureBudget;
  readonly drawings: DrawingBudget;
  /** Texts of fields, which the page may repeat anywhere. */
  readonly repeated: RepeatedText;
  /** Elements that show the text of a field beside them. */
  readonly beside: ReadonlySet<Element>;
  /** Looks that depend on a choice, for every document and shadow root with a form. */
  readonly choices: Map<Node, Choices> | undefined;
  /** Color of all text of a page that changes its look with a choice. */
  chosenColor: string | undefined;
  readonly backgrounds: BackgroundJob[];
  readonly deadline: number;
  nodes: number;
  /** Elements and texts that were looked at. */
  visited: number;
  lines: number;
  /** Estimated length of the copied text without pictures. */
  chars: number;
  elements: number;
  stopped: boolean;
  bottom: number;
};

export type MeasureOptions = {
  readonly source: PageSource;
  readonly mode: WebSnapshotMode;
  /** Element to copy in the "element" mode. */
  readonly element?: Element;
  /** Interface of the extension on the page. */
  readonly ignored?: Element;
  /** Longest time in milliseconds before the capture keeps what it has. */
  readonly longest?: number;
};

/** What the message says about a picture that stayed on the page. */
export const missingPictures: Readonly<
  Record<WebSnapshotImageOmissionReason, WebSnapshotOmission>
> = {
  "cross-origin": "pictures from other sites",
  "too-large": "large pictures",
  "not-loaded": "pictures that were not loaded",
};

const everything: Clip = {
  left: -Infinity,
  top: -Infinity,
  right: Infinity,
  bottom: Infinity,
};

/** Pictures may take 3 MB of the 5 MB that fit on the clipboard. */
const longestText = 1_900_000;

/** Usual length of a node on the clipboard besides its text. */
const nodeChars = 130;

/** A style of more letters than this fits in no snapshot. */
const longestBackground = 4_096;

const usualTime = 10_000;

/** Longest time in milliseconds to paint the backgrounds of an open page. */
const livePainting = 5_000;

/** The same for a page file, which nobody can stop. */
const filePainting = 1_000;

const placeholder = "rgb(226, 232, 240)";

const skipped = new Set(
  [...forbiddenWebSnapshotTags, "HEAD", "TITLE", "WBR", "PARAM", "SOURCE", "TRACK", "DATALIST"].map(
    (name) => name.toLowerCase(),
  ),
);

// These show something that only a box can stand for.
for (const name of ["iframe", "object", "embed"]) skipped.delete(name);

const media = new Map([
  ["canvas", "Canvas"],
  ["video", "Video"],
  ["audio", "Audio"],
  ["object", "Embedded content"],
  ["embed", "Embedded content"],
]);

const pixelsOf = (value: string): number => {
  const size = Number.parseFloat(value);

  return Number.isFinite(size) ? size : 0;
};

const meets = (box: Clip, clip: Clip) =>
  box.right > clip.left && box.left < clip.right && box.bottom > clip.top && box.top < clip.bottom;

const cut = (box: Clip, clip: Clip): Clip => ({
  left: Math.max(box.left, clip.left),
  top: Math.max(box.top, clip.top),
  right: Math.min(box.right, clip.right),
  bottom: Math.min(box.bottom, clip.bottom),
});

function firstWord(value: string | undefined): string | undefined {
  return value
    ?.split(/\s+/)
    .find((word) => word !== "" && !/^(?:ga|gtm|utm|track|analytics)-/i.test(word));
}

function nameOf(element: Element, source: PageSource): string | undefined {
  const names = source === "file" ? ["layer-name", "aria-label", "id"] : ["aria-label", "id"];

  for (const name of [
    ...names.map((label) => attribute(element, label)),
    firstWord(attribute(element, "class")),
  ])
    if (name !== undefined && (source === "file" || !isPrivateName(name)))
      return name.slice(0, maxWebSnapshotTitleChars);

  return undefined;
}

/** Size of a box before its turn, from its styles. */
function styledSize(css: CSSStyleDeclaration, box: DOMRect, scale: number) {
  const width = Number.parseFloat(css.width);
  const height = Number.parseFloat(css.height);

  if (!Number.isFinite(width) || !Number.isFinite(height))
    return { width: box.width, height: box.height };

  const outer = css.boxSizing === "border-box";

  const across = outer
    ? 0
    : pixelsOf(css.paddingLeft) +
      pixelsOf(css.paddingRight) +
      pixelsOf(css.borderLeftWidth) +
      pixelsOf(css.borderRightWidth);

  const along = outer
    ? 0
    : pixelsOf(css.paddingTop) +
      pixelsOf(css.paddingBottom) +
      pixelsOf(css.borderTopWidth) +
      pixelsOf(css.borderBottomWidth);

  return { width: (width + across) * scale, height: (height + along) * scale };
}

const zoomOf = (element: Element) =>
  "currentCSSZoom" in Element.prototype ? element.currentCSSZoom : 1;

function isTransparent(color: string): boolean {
  return color === "" || color === "transparent" || /[,/]\s*0(?:\.0+)?%?\)$/.test(color);
}

function push(capture: Capture, chars: number, lines = 0): void {
  capture.nodes += 1;
  capture.lines += lines;
  capture.chars += nodeChars + chars + lines * 40;

  // Only what goes to the clipboard has to fit there. A page file is limited by what can be saved.
  if (
    capture.source === "live" &&
    (capture.nodes >= maxWebSnapshotNodes - 8 ||
      capture.lines > maxWebSnapshotLines ||
      capture.chars > longestText)
  )
    capture.stopped = true;
}

/** Count what was looked at. Hidden parts take time too, so they end a copy as well. */
function visit(capture: Capture): void {
  capture.visited += 1;

  if (capture.visited % 64 === 0 && performance.now() > capture.deadline) capture.stopped = true;
}

const pageOf = ({ source, repeated }: Capture): PageDrawing | undefined =>
  source === "live" ? repeated : undefined;

/** Tags that no snapshot may hold become plain boxes. */
function tagOf(name: string, display: string): string {
  const tag = name.toUpperCase();

  if (/^[A-Z][A-Z0-9-]{0,31}$/.test(tag) && !forbiddenWebSnapshotTags.has(tag)) return tag;

  return display.startsWith("inline") ? "SPAN" : "DIV";
}

/** Whether the look of this element tells what was chosen in a form. */
function choicesAt(element: Element, { choices }: Capture): Choices | undefined {
  if (choices === undefined) return undefined;
  const root = Node.prototype.getRootNode.call(element);
  const known = choices.get(root);

  if (known !== undefined) return known;
  const read = readChoices(isShadowRoot(root) ? root : element.ownerDocument);
  choices.set(root, read);

  return read;
}

const plainText = {
  color: initialWebSnapshotStyle.color,
  webkitTextFillColor: initialWebSnapshotStyle.webkitTextFillColor,
};

/** Read a style and count it when it is a new one. */
function styleOf(
  capture: Capture,
  css: CSSStyleDeclaration,
  options: {
    readonly display: string;
    readonly scale: number;
    readonly doc: Document;
    readonly backgroundImage?: string;
    readonly extra?: Partial<WebSnapshotStyle> | undefined;
  },
): WebSnapshotStyle {
  const before = capture.styles.size;

  const fontFamily =
    capture.source === "live" ? capture.fonts.used(css.fontFamily, options.doc) : css.fontFamily;

  const style = readStyle(
    {
      style: css,
      parentDisplay: options.display,
      scale: options.scale,
      backgroundImage: options.backgroundImage ?? "none",
      extra: {
        ...options.extra,
        ...(fontFamily !== css.fontFamily && { fontFamily }),
        ...(css.color === capture.chosenColor && plainText),
      },
      omissions: capture.omissions,
    },
    capture.styles,
  );

  // A new style names about forty values of thirty letters.
  if (capture.styles.size > before) capture.chars += 1_200;

  return style;
}

function boxNode(
  name: string,
  rect: WebSnapshotRect,
  style: Partial<WebSnapshotStyle>,
  children: readonly WebSnapshotNode[] = [],
): WebSnapshotElementNode {
  return {
    kind: "element",
    tagName: "SPAN",
    name,
    rect,
    style: { ...initialWebSnapshotStyle, ...style },
    children,
  };
}

function iconNode(
  capture: Capture,
  text: string,
  rect: WebSnapshotRect,
  css: CSSStyleDeclaration,
  style: WebSnapshotStyle,
  scale: number,
): WebSnapshotElementNode | undefined {
  const { ascent } = capture.fonts.metrics(css);

  const image = drawGlyphs(text, {
    font: fontCss(css),
    color: css.color,
    ascent,
    width: rect.width / scale,
    height: rect.height / scale,
  });

  if (image === undefined || !spend(capture.pictures, image)) return undefined;

  return {
    kind: "element",
    tagName: "IMG",
    name: "Icon",
    rect,
    style: { ...initialWebSnapshotStyle, display: "inline-block", color: style.color },
    children: [],
    image,
  };
}

/** Box around two boxes. */
function joinBoxes(first: DOMRect | undefined, second: DOMRect): DOMRect {
  if (first === undefined) return second;
  const left = Math.min(first.left, second.left);
  const top = Math.min(first.top, second.top);

  return new DOMRect(
    left,
    top,
    Math.max(first.right, second.right) - left,
    Math.max(first.bottom, second.bottom) - top,
  );
}

function captureText(node: Text, place: Place, capture: Capture): readonly WebSnapshotNode[] {
  const live = capture.source === "live";

  if (!place.visible && live) return [];
  const letterSize = pixelsOf(place.css.fontSize) * place.space.scale;

  // Text without color, or smaller than a pixel or two, is only there for machines.
  if (live && ((!place.painted && !hasInk(place.css)) || letterSize < 2)) return [];
  const length = Math.min(node.data.length, maxWebSnapshotTextChars);

  let lines = textLines(node, {
    length,
    turn: place.space.turn,
    most: live ? maxWebSnapshotLines - capture.lines + 1 : maxWebSnapshotLines,
  });

  if (lines.length === 0) return [];
  const clamped = place.css.getPropertyValue("-webkit-line-clamp") !== "none";
  let from = 0;
  let to = length;

  if (live && !clamped) {
    const shown = lines.filter(({ box }) => meets(box, place.clip));
    const first = shown[0];
    const last = shown.at(-1);

    if (first === undefined || last === undefined) return [];
    from = first.start;
    to = lines[lines.indexOf(last) + 1]?.start ?? length;
    lines = shown;
  }

  let text = node.data.slice(from, to);

  if (live && place.parent !== undefined && text.trim() !== "") {
    const box = lines.reduce((whole, line) => joinBoxes(whole, line.box), lines[0]?.box);

    if (
      box !== undefined &&
      isCovered(place.parent, box, { win: place.win, ignored: capture.ignored })
    )
      return [];
  }

  if (place.typed) {
    text = standInFor(text);

    if (text.trim() !== "") capture.omissions.add(typedText);
  }

  const scale = place.space.scale * (place.parent === undefined ? 1 : zoomOf(place.parent));
  const turned = isTurned(place.space.turn);
  const letters = turned ? capture.fonts.metrics(place.css).height * scale : 0;

  const placed = lines.map(({ start, box }) => ({
    start: start - from,
    rect: placeBox(
      box,
      place.space,
      turned ? unturnedSize(box, place.space.turn, letters) : undefined,
    ),
  }));

  const first = placed[0];

  if (first === undefined) return [];

  for (const { box } of lines) capture.bottom = Math.max(capture.bottom, box.bottom);

  if (isIconText(text) && placed.length === 1) {
    const icon = iconNode(capture, text, first.rect, place.css, place.style, scale);

    if (icon !== undefined) {
      push(capture, 0);

      return [icon];
    }
  }

  const vertical = place.css.writingMode !== "horizontal-tb";
  // The spaces beside typed text would tell something about it.
  const flat = turned || vertical || place.typed;
  const lead = flat ? 0 : round(leadingSpace(node, from, to) * place.space.pixel);
  const trail = flat ? 0 : round(trailingSpace(node, from, to) * place.space.pixel);
  const nodes: WebSnapshotTextNode[] = [];

  const add = (part: string, rows: typeof placed, style: WebSnapshotStyle) => {
    const top = rows[0];

    if (top === undefined || part === "") return;
    let left = Infinity;
    let right = -Infinity;

    for (const { rect } of rows) {
      left = Math.min(left, rect.x);
      right = Math.max(right, rect.x + rect.width);
    }

    const last = rows.at(-1) ?? top;
    push(capture, JSON.stringify(part).length, rows.length > 1 ? rows.length : 0);

    nodes.push({
      kind: "text",
      text: part,
      rect: {
        x: left,
        y: top.rect.y,
        width: round(right - left),
        height: round(last.rect.y + last.rect.height - top.rect.y),
      },
      style,
      ...(rows.length > 1 && { lines: rows }),
      ...(lead > 0 && nodes.length === 0 && { lead }),
      ...(trail > 0 && text.endsWith(part) && { trail }),
    });
  };

  // A large first letter is a text of its own, because one text has one size.
  const usual = capture.fonts.metrics(place.css).height * scale;
  const initial = text.search(/\S/) + 1;

  if (
    !turned &&
    !vertical &&
    !place.typed &&
    place.parent !== undefined &&
    first.rect.height > usual * 1.3 &&
    initial > 0
  ) {
    const range = new Range();
    range.setStart(node, from + initial - 1);
    range.setEnd(node, from + initial);
    const css = place.win.getComputedStyle(place.parent, "::first-letter");
    const style = styleOf(capture, css, { display: "", scale, doc: place.doc });
    const rect = placeBox(range.getBoundingClientRect(), place.space);
    add(text.slice(0, initial), [{ start: 0, rect }], { ...style, float: "left" });
    range.setStart(node, from + initial);
    range.setEnd(node, to);
    const rest = placeBox(range.getBoundingClientRect(), place.space);

    const rows = placed
      .filter(({ start }) => start >= initial || start === 0)
      .map(({ start, rect: row }, index) =>
        index === 0 && start < initial
          ? {
              start: 0,
              rect: { x: rest.x, y: rest.y, width: row.width, height: round(usual) },
            }
          : { rect: row, start: start - initial },
      );

    add(text.slice(initial), rows, place.style);

    return nodes;
  }

  add(text, placed, place.style);

  return nodes;
}

/** Box of the first or last line of the content, to put generated content next to it. */
function edgeLine(
  nodes: readonly WebSnapshotNode[],
  side: "first" | "last",
): WebSnapshotRect | undefined {
  for (const node of side === "first" ? nodes : nodes.toReversed()) {
    if (node.kind === "break") continue;

    if (node.kind === "text") {
      const line = side === "first" ? node.lines?.[0] : node.lines?.at(-1);

      return line?.rect ?? node.rect;
    }

    if (node.kind === "element") {
      if (["absolute", "fixed"].includes(node.style.position)) continue;
      const inner = edgeLine(node.children, side);

      if (inner !== undefined && node.style.display === "inline") return inner;
    }

    return node.rect;
  }

  return undefined;
}

/** First line of text anywhere inside, which a list marker stands next to. */
function firstLine(nodes: readonly WebSnapshotNode[]): WebSnapshotTextNode | undefined {
  for (const node of nodes) {
    if (node.kind === "text" && node.text.trim() !== "") return node;

    if (node.kind !== "element" || ["absolute", "fixed"].includes(node.style.position)) continue;
    const inner = firstLine(node.children);

    if (inner !== undefined) return inner;
  }

  return undefined;
}

function captureMarker(
  element: Element,
  css: CSSStyleDeclaration,
  style: WebSnapshotStyle,
  content: WebSnapshotRect,
  children: readonly WebSnapshotNode[],
  scale: number,
  place: Place,
  capture: Capture,
): WebSnapshotElementNode | undefined {
  if (!css.display.includes("list-item")) return undefined;
  const marker = readMarker(element, css, place.parent, capture.lists);

  if (css.listStyleImage !== "none") capture.omissions.add("picture bullets");

  // The page can write any text in front of an item.
  if (marker === undefined || (place.typed && marker.kind === "text")) return undefined;
  const metrics = capture.fonts.metrics(css);
  const text = firstLine(children);
  const line = text?.lines?.[0]?.rect ?? text?.rect;
  const height = metrics.height * scale;

  const lineTop =
    line === undefined
      ? content.y + (Math.max(height, pixelsOf(style.lineHeight)) - height) / 2
      : line.y + (line.height - height) / 2;

  const { color } = place.win.getComputedStyle(element, "::marker");
  const mirrored = css.direction === "rtl";
  const inside = css.listStylePosition === "inside";
  const start = mirrored ? content.x + content.width : content.x;
  push(capture, 60);

  if (marker.kind === "bullet") {
    const { size, top, before } = bulletBox(metrics);
    const side = size * scale;
    const distance = inside ? -scale : before * scale;

    return boxNode(
      "Bullet",
      {
        x: round(mirrored ? start + distance - side : start - distance),
        y: round(lineTop + top * scale),
        width: round(side),
        height: round(side),
      },
      {
        position: "absolute",
        ...(marker.bullet === "circle"
          ? {
              borderTopWidth: "1px",
              borderRightWidth: "1px",
              borderBottomWidth: "1px",
              borderLeftWidth: "1px",
              borderTopStyle: "solid",
              borderRightStyle: "solid",
              borderBottomStyle: "solid",
              borderLeftStyle: "solid",
              borderTopColor: color,
              borderRightColor: color,
              borderBottomColor: color,
              borderLeftColor: color,
            }
          : { backgroundColor: color }),
        ...(marker.bullet !== "square" && {
          borderTopLeftRadius: "50%",
          borderTopRightRadius: "50%",
          borderBottomRightRadius: "50%",
          borderBottomLeftRadius: "50%",
        }),
      },
    );
  }

  const width = capture.fonts.width(marker.text, css) * scale;
  const space = capture.fonts.width(" ", css) * scale;
  const outside = mirrored ? start + space : start - space - width;

  const rect = {
    x: round(inside ? (line === undefined ? start : line.x - space - width) : outside),
    y: round(lineTop),
    width: round(width),
    height: round(height),
  };

  push(capture, 0);

  return boxNode("List number", rect, { position: "absolute" }, [
    {
      kind: "text",
      text: marker.text,
      rect,
      style: {
        ...style,
        color,
        webkitTextFillColor: color,
        textAlign: mirrored ? "left" : "right",
        whiteSpace: "nowrap",
      },
    },
  ]);
}

function generatedText(content: string): string | undefined {
  const parts = Array.from(content.matchAll(/"((?:[^"\\]|\\.)*)"/g), (match) =>
    (match[1] ?? "").replace(/\\(.)/g, "$1"),
  );

  return parts.length === 0 ? undefined : parts.join("");
}

/** The place of generated content is not known to a page, so it follows from its neighbors. */
function capturePseudo(
  element: Element,
  pseudo: "before" | "after",
  host: {
    readonly css: CSSStyleDeclaration;
    readonly content: WebSnapshotRect;
    readonly place: Place;
  },
  children: readonly WebSnapshotNode[],
  capture: Capture,
): WebSnapshotElementNode | undefined {
  const { place, content: area } = host;

  // Generated content often holds the tick or the dot of a control.
  if (place.choice !== undefined) return undefined;
  const css = place.win.getComputedStyle(element, "::" + pseudo);

  if (css.content === "none" || css.content === "normal" || css.display === "none")
    return undefined;

  if (
    capture.source === "live" &&
    (css.visibility !== "visible" || place.opacity * ownOpacity(css) < faintest)
  )
    return undefined;
  const text = generatedText(css.content);

  if (/url\(/i.test(css.content)) capture.omissions.add("pictures in generated content");

  if (text === undefined || capture.stopped) return undefined;
  const own = readTurn(css);
  const scale = place.space.scale * zoomOf(element);
  const inside = scale * own.scale;
  const background = readBackground(css.backgroundImage, capture.omissions);
  const positioned = css.position === "absolute" || css.position === "fixed";

  const style = styleOf(capture, css, {
    display: host.css.display,
    scale: inside,
    doc: place.doc,
    backgroundImage: background.css,
  });

  const metrics = capture.fonts.metrics(css);
  const shown = css.textTransform === "uppercase" ? text.toUpperCase() : text;
  const paddingX = pixelsOf(css.paddingLeft) + pixelsOf(css.borderLeftWidth);
  const paddingY = pixelsOf(css.paddingTop) + pixelsOf(css.borderTopWidth);
  const line = pixelsOf(css.lineHeight) || metrics.height;

  const size =
    css.width === "auto"
      ? {
          width:
            capture.fonts.width(shown, css) +
            paddingX +
            pixelsOf(css.paddingRight) +
            pixelsOf(css.borderRightWidth),
          height:
            metrics.height +
            paddingY +
            pixelsOf(css.paddingBottom) +
            pixelsOf(css.borderBottomWidth),
        }
      : styledSize(css, new DOMRect(), 1);

  const width = size.width * inside;
  const height = size.height * inside;

  if (width <= 0 || height <= 0) return undefined;
  const before = pseudo === "before";
  const mirrored = host.css.direction === "rtl";
  let x: number;
  let y: number;

  if (positioned) {
    const { container } = place;
    x = container.x + (pixelsOf(css.left) + pixelsOf(css.marginLeft)) * scale;
    y = container.y + (pixelsOf(css.top) + pixelsOf(css.marginTop)) * scale;
  } else {
    const neighbor = edgeLine(children, before ? "first" : "last");
    const row = host.css.display.includes("flex") && host.css.flexDirection.startsWith("row");
    const stacked = !row && !css.display.startsWith("inline") && css.float === "none";
    const gap = row ? pixelsOf(host.css.columnGap) * scale : 0;
    const toLeft = before !== mirrored;

    if (stacked) {
      x = area.x + pixelsOf(css.marginLeft) * scale;

      y =
        before || neighbor === undefined
          ? area.y + pixelsOf(css.marginTop) * scale
          : neighbor.y + neighbor.height + pixelsOf(css.marginTop) * scale;
    } else {
      x =
        neighbor === undefined
          ? toLeft
            ? area.x + pixelsOf(css.marginLeft) * scale
            : area.x + area.width - width
          : toLeft
            ? neighbor.x - gap - pixelsOf(css.marginRight) * scale - width
            : neighbor.x + neighbor.width + gap + pixelsOf(css.marginLeft) * scale;

      y = neighbor === undefined ? area.y : neighbor.y + (neighbor.height - height) / 2;
    }
  }

  if (css.transform !== "none") {
    const { e, f } = new DOMMatrix(css.transform);
    x += e * scale;
    y += f * scale;
  }

  const rect = { x: round(x), y: round(y), width: round(width), height: round(height) };
  const nodes: WebSnapshotNode[] = [];
  push(capture, 0);

  if (shown.trim() !== "") {
    const letters = metrics.height * inside;

    const room = {
      x: round(x + paddingX * inside),
      y: round(
        y +
          (css.width === "auto"
            ? paddingY * inside
            : paddingY * inside + ((line - metrics.height) / 2) * inside),
      ),
      width: round(capture.fonts.width(shown, css) * inside),
      height: round(letters),
    };

    const icon = isIconText(text) ? iconNode(capture, text, room, css, style, inside) : undefined;

    nodes.push(icon ?? { kind: "text", text, rect: room, style });
    push(capture, text.length);
  }

  const node: ElementNode = {
    kind: "element",
    tagName: "SPAN",
    name: "::" + pseudo,
    rect,
    style,
    children: nodes,
    pseudo,
    ...(own.rotation !== 0 && { rotation: own.rotation }),
    ...(own.flipX && { flipX: true }),
  };

  if (background.address !== undefined)
    capture.backgrounds.push({
      node,
      address: background.address,
      css,
      box: { width: size.width, height: size.height },
    });

  return node;
}

type Size = { readonly width: number; readonly height: number };

type Shift = { readonly x: number; readonly y: number };

/** How far a header that follows the scrolling stands from its place in the page. */
function scrolledShift(
  element: Element,
  css: CSSStyleDeclaration,
  box: DOMRect,
  place: Place,
  capture: Capture,
): Shift {
  const { win } = place;
  const still = { x: 0, y: 0 };

  if (!capture.page || (win.scrollX === 0 && win.scrollY === 0)) return still;

  if (css.position === "fixed") {
    const root = rootOf(place.doc);
    const whole = root?.scrollHeight ?? win.innerHeight;
    const low = box.top + box.height / 2 > win.innerHeight / 2 && box.height < win.innerHeight / 2;

    return {
      x: -win.scrollX,
      y: low ? whole - win.innerHeight - win.scrollY : -win.scrollY,
    };
  }

  if (css.position !== "sticky" || css.top === "auto") return still;

  if (Math.abs(box.top - pixelsOf(css.top)) > 1) return still;
  const parent = drawnParent(element);

  if (parent === undefined) return still;
  const siblings = drawnChildren(parent).filter(isElement);

  const earlier = siblings.slice(0, siblings.indexOf(element)).findLast((other) => {
    const style = win.getComputedStyle(other);

    return !["absolute", "fixed"].includes(style.position) && style.display !== "none";
  });

  const outer = win.getComputedStyle(parent);

  const natural =
    (earlier === undefined
      ? boxOf(parent).top + pixelsOf(outer.paddingTop) + pixelsOf(outer.borderTopWidth)
      : boxOf(earlier).bottom) + pixelsOf(css.marginTop);

  return { x: 0, y: Math.min(0, natural - box.top) };
}

/** Box around everything inside the border, where backgrounds and positioned children start. */
function insideBorder(rect: WebSnapshotRect, css: CSSStyleDeclaration, scale: number) {
  const left = pixelsOf(css.borderLeftWidth) * scale;
  const top = pixelsOf(css.borderTopWidth) * scale;

  return {
    x: rect.x + left,
    y: rect.y + top,
    width: Math.max(0, rect.width - left - pixelsOf(css.borderRightWidth) * scale),
    height: Math.max(0, rect.height - top - pixelsOf(css.borderBottomWidth) * scale),
  };
}

/** Neighbors share a collapsed border, so half of it lies outside of each cell. */
function sharedBorders(
  rect: WebSnapshotRect,
  css: CSSStyleDeclaration,
  scale: number,
): WebSnapshotRect {
  const left = (pixelsOf(css.borderLeftWidth) * scale) / 2;
  const top = (pixelsOf(css.borderTopWidth) * scale) / 2;

  return {
    x: round(rect.x - left),
    y: round(rect.y - top),
    width: round(rect.width + left + (pixelsOf(css.borderRightWidth) * scale) / 2),
    height: round(rect.height + top + (pixelsOf(css.borderBottomWidth) * scale) / 2),
  };
}

function insidePadding(rect: WebSnapshotRect, css: CSSStyleDeclaration, scale: number) {
  const inner = insideBorder(rect, css, scale);
  const left = pixelsOf(css.paddingLeft) * scale;
  const top = pixelsOf(css.paddingTop) * scale;

  return {
    x: inner.x + left,
    y: inner.y + top,
    width: Math.max(0, inner.width - left - pixelsOf(css.paddingRight) * scale),
    height: Math.max(0, inner.height - top - pixelsOf(css.paddingBottom) * scale),
  };
}

function captureChildren(
  nodes: readonly Node[],
  place: Place,
  capture: Capture,
): WebSnapshotNode[] {
  const found: WebSnapshotNode[] = [];

  for (const node of nodes) {
    visit(capture);

    if (capture.stopped) break;

    if (isText(node)) found.push(...captureText(node, place, capture));
    else if (isElement(node)) found.push(...captureElement(node, place, capture));
  }

  return found;
}

/** Decorations run through the text of inner elements, but not into boxes of their own. */
function decorated(css: CSSStyleDeclaration, place: Place): Partial<WebSnapshotStyle> | undefined {
  const { style } = place;

  if (
    css.textDecorationLine !== "none" ||
    style.textDecorationLine === "none" ||
    css.display.startsWith("inline-") ||
    css.float !== "none" ||
    ["absolute", "fixed"].includes(css.position)
  )
    return undefined;

  const names = [
    "textDecorationLine",
    "textDecorationColor",
    "textDecorationStyle",
    "textDecorationThickness",
    "textUnderlineOffset",
  ] as const;

  return Struct.pick(style, names);
}

const hides = (value: string) => value !== "visible" && value !== "";

/** Elements that are only there for screen readers are cut down to a pixel. */
function isCutAway(css: CSSStyleDeclaration, box: DOMRect): boolean {
  return (
    /^rect\((?:0(?:px)?[, ]*){4}\)$/.test(css.getPropertyValue("clip")) ||
    /^rect\(1px[, ]+1px[, ]+1px[, ]+1px\)$/.test(css.getPropertyValue("clip")) ||
    /^inset\((?:50|100)%\)$/.test(css.clipPath) ||
    (box.width <= 1 && box.height <= 1 && hides(css.overflowX))
  );
}

const isSmall = ({ width, height }: DOMRect, most: number) => width <= most && height <= most;

const isPictureOf = (name: string) => name === "svg" || name === "img";

/** Whether an object fell back to the elements inside it, because its content is missing. */
const showsChildren = (element: Element, name: string) =>
  name === "object" &&
  drawnChildren(element).some((child) => isElement(child) && boxOf(child).height > 0);

/** The viewer for PDF documents is a page with one embedded element. */
const isPdf = (element: Element) =>
  /pdf/i.test(attribute(element, "type") ?? "") ||
  /\.pdf(?:[?#]|$)/i.test(attribute(element, "src") ?? attribute(element, "data") ?? "");

/** The content of an element in which a person types, with the same words in every line. */
function captureTypedLines(
  nodes: readonly Node[],
  inside: Place,
  room: WebSnapshotRect,
  capture: Capture,
): WebSnapshotNode[] {
  const children = captureChildren(nodes, inside, capture);

  // The words of an inline element share their lines with those around it.
  if (inside.css.display === "inline" || isTurned(inside.space.turn)) return children;
  const width = capture.fonts.width(sampleText, inside.css) * inside.space.scale;

  return evenLines(children, room, width);
}

/**
 * An element in which a person types. Only its boxes, its plain styles and neutral letters leave
 * the page. Whatever else an element can hold is unknown here, so it can not slip through.
 */
function captureTyped(
  element: Element,
  box: DOMRect,
  options: {
    readonly place: Place;
    readonly inside: Place;
    readonly rect: WebSnapshotRect;
    readonly seen: boolean;
    /** A picture, a field or a frame, which is only shown as a box. */
    readonly closed: boolean;
  },
  capture: Capture,
): readonly WebSnapshotNode[] {
  const { place, inside, rect, seen, closed } = options;
  const { css, style } = inside;
  const before = capture.nodes;
  const content = insidePadding(rect, css, 1);
  push(capture, 0);

  if (closed) capture.omissions.add(typedText);

  const children = closed
    ? []
    : captureTypedLines(
        shownChildren(element, { css, children: drawnChildren(element) }),
        inside,
        content,
        capture,
      );

  const marker = closed
    ? undefined
    : captureMarker(element, css, style, content, children, 1, inside, capture);

  if (marker !== undefined) children.unshift(marker);

  if (box.width <= 0 || box.height <= 0 || place.depth >= maxWebSnapshotDepth - 4) return children;

  if (!seen && children.length === 0) {
    capture.nodes = before;

    return [];
  }

  const boxes = css.display === "inline" ? lineBoxesOf(element) : [];

  return [
    {
      kind: "element",
      tagName: css.display.startsWith("inline") ? "SPAN" : "DIV",
      ...(!place.typed && { name: "Typed text" }),
      rect,
      style: closed ? { ...style, backgroundColor: placeholder } : style,
      children,
      ...(boxes.length > 1 && {
        lines: boxes.map((line) => placeBox(line, place.space)),
      }),
    },
  ];
}

function captureElement(
  element: Element,
  place: Place,
  capture: Capture,
): readonly WebSnapshotNode[] {
  if (element === capture.ignored) return [];
  const name = localName(element);
  capture.elements += 1;

  if (skipped.has(name)) return [];

  if (place.depth > 900) {
    capture.omissions.add("deeply nested elements");

    return [];
  }

  const { win, doc } = place;
  const live = capture.source === "live";
  const css = win.getComputedStyle(element);
  const { display } = css;

  if (display === "none" || display.startsWith("table-column")) return [];

  if (display !== "contents" && !isRendered(element, live)) return [];
  const opacity = place.opacity * ownOpacity(css);

  if (live && (opacity < faintest || isMaskedAway(css))) return [];
  const html = isHtml(element);
  const drawing = isSvg(element);

  if (!html && !drawing) return [];
  const box = boxOf(element);
  const visible = css.visibility === "visible";
  const own = readTurn(css);
  const typed = place.typed || (live && isTypedPlace(element, capture.beside));
  const choices = typed ? undefined : choicesAt(element, capture);

  const choice = place.choice ?? (choices?.shows(element) === true ? place.style : undefined);

  if (own.unsupported) capture.omissions.add("skewed, stretched or 3D transforms");

  if (name === "br")
    return [{ kind: "break", rect: placeBox(box, place.space), style: place.style }];

  if (choice !== undefined) capture.omissions.add(formChoices);

  // A tick that comes and goes tells as much as its color.
  if (
    choices !== undefined &&
    (choice !== undefined || choices.appears(element)) &&
    isBlank(element) &&
    (choices.appears(element) || (isSmall(box, 32) && isPictureOf(name)))
  )
    return [];
  const positioned = css.position === "absolute" || css.position === "fixed";

  const clip = css.position === "fixed" ? everything : positioned ? place.outerClip : place.clip;

  const outerScale = place.space.scale * zoomOf(element);
  const scale = outerScale * own.scale;

  /** Take what a person typed or chose out of a style. */
  const quietStyle = (style: WebSnapshotStyle, fill = initialWebSnapshotStyle.backgroundColor) =>
    typed
      ? typedStyle(style, place.typed ? place.style.fontFamily : style.fontFamily)
      : choice === undefined
        ? style
        : neutralStyle(style, choice, fill);

  if (display === "contents") {
    const style = styleOf(capture, css, {
      display: place.display,
      scale,
      doc,
      extra: decorated(css, place),
    });

    return captureChildren(
      drawnChildren(element),
      {
        ...place,
        style: quietStyle(style),
        css,
        parent: element,
        typed,
        choice,
        opacity,
        depth: place.depth + 1,
        visible,
      },
      capture,
    );
  }

  if (isCutAway(css, box)) return [];
  const clips = hides(css.overflowX) || hides(css.overflowY);
  const seen = !live || (visible && meets(box, clip));

  if (live && clips && !meets(box, clip) && display !== "inline") return [];
  const field = readField(element, capture.source, win);

  if (field?.values.inputType === "hidden") return [];
  const flat = box.width <= 0 || box.height <= 0;

  if (flat && (drawing || clips || field !== undefined || drawnChildren(element).length === 0))
    return [];
  const shift = scrolledShift(element, css, box, place, capture);

  const space =
    shift.x === 0 && shift.y === 0
      ? place.space
      : { ...place.space, x: place.space.x + shift.x, y: place.space.y + shift.y };

  const straight = !isTurned(space.turn) && !isTurned(own.turn);

  const rect = placeBox(
    box,
    space,
    straight || own.unsupported ? undefined : styledSize(css, box, scale),
  );

  capture.bottom = Math.max(capture.bottom, box.bottom);
  const inline = display === "inline";
  // The class of a control often says what was chosen, such as `checked`.
  const nodeName = choice === undefined ? nameOf(element, capture.source) : undefined;

  const turn = {
    ...(own.rotation !== 0 && { rotation: own.rotation }),
    ...(own.flipX && { flipX: true }),
  };

  const extra = {
    ...readAuthored(element, positioned || css.position === "relative"),
    ...decorated(css, place),
  };

  const background: Background =
    typed || choice !== undefined
      ? { css: "none" }
      : readBackground(css.backgroundImage, capture.omissions);

  // A track or a dot without a word takes one color, whatever was chosen.
  const control = choice !== undefined && isSmall(box, 64) && isBlank(element);

  const style = quietStyle(
    styleOf(capture, css, {
      display: place.display,
      scale,
      doc,
      backgroundImage: background.css,
      extra,
    }),
    control && field === undefined ? quiet : undefined,
  );

  const container = css.position !== "static" || css.transform !== "none";
  const inner = clips && html && name !== "body" ? cut(box, clip) : clip;

  const next: Place = {
    win,
    doc,
    space: enter(space, own, box, rect),
    display,
    style,
    css,
    parent: element,
    clip: inner,
    outerClip: container ? inner : place.outerClip,
    container: container ? insideBorder(rect, css, scale) : place.container,
    visible,
    opacity,
    painted: place.painted || css.backgroundClip.includes("text"),
    typed,
    choice,
    depth: place.depth + 1,
  };

  if (typed)
    return captureTyped(
      element,
      box,
      {
        place,
        inside: next,
        rect,
        seen,
        closed:
          drawing || field !== undefined || media.has(name) || isImage(element) || isFrame(element),
      },
      capture,
    );

  if (drawing) {
    if (!seen || name !== "svg") return [];

    const markup = drawPageSvg(
      element,
      styledSize(css, box, 1),
      win,
      capture.omissions,
      pageOf(capture),
    );

    if (markup === undefined) return [];
    push(capture, JSON.stringify(markup).length);

    return [
      {
        kind: "svg",
        ...(nodeName !== undefined && { name: nodeName }),
        markup,
        rect,
        style,
        ...turn,
      },
    ];
  }

  // Without its content an object shows the elements inside it.
  const kind = showsChildren(element, name) ? undefined : media.get(name);

  if (kind !== undefined) {
    if (!seen) return [];
    capture.omissions.add(isPdf(element) ? "PDF documents" : "videos and canvas drawings");
    push(capture, 0);

    return [
      {
        ...boxNode(nodeName ?? kind, rect, { ...style, backgroundColor: placeholder }),
        tagName: "DIV",
      },
    ];
  }

  if (isImage(element)) {
    if (!seen) return [];

    return captureImage(element, { rect, style, turn, name: nodeName }, capture);
  }

  const base = {
    kind: "element",
    tagName: tagOf(name, display),
    ...(nodeName !== undefined && { name: nodeName }),
    rect,
    ...turn,
  } as const;

  if (isFrame(element)) {
    if (!seen) return [];
    push(capture, 0);

    return [
      captureFrame(
        element,
        { ...base, tagName: "DIV", style },
        { css, scale, place, rect },
        capture,
      ),
    ];
  }

  if (field !== undefined) {
    if (!seen) return [];

    if (field.omission !== undefined) capture.omissions.add(field.omission);
    push(capture, field.values.inputText?.length ?? 0);
    const node: ElementNode = { ...base, style, children: [], ...field.values };
    addBackground(node, background.address, css, rect, scale, capture);

    return [node];
  }

  const content = insidePadding(rect, css, scale);
  const beforeCount = capture.nodes;
  push(capture, 0);

  // The dot inside a switch stands where the choice put it.
  const children = captureChildren(
    control ? [] : shownChildren(element, { css, children: drawnChildren(element) }),
    next,
    capture,
  );

  const host = { css, content, place: next };
  const before = capturePseudo(element, "before", host, children, capture);
  const after = capturePseudo(element, "after", host, children, capture);
  const marker = captureMarker(element, css, style, content, children, scale, place, capture);

  if (before !== undefined) children.unshift(before);

  if (after !== undefined) children.push(after);

  if (marker !== undefined) children.unshift(marker);

  // Deep pages keep their content. Only the wrappers beyond the limit are left out.
  if (flat || place.depth >= maxWebSnapshotDepth - 4) return children;

  if (!seen) {
    if (children.length === 0) {
      capture.nodes = beforeCount;

      return [];
    }

    return [
      {
        ...base,
        style: { ...initialWebSnapshotStyle, overflow: style.overflow, position: style.position },
        children,
      },
    ];
  }

  const boxes = inline ? lineBoxesOf(element) : [];
  const href = name === "a" ? linkOf(element, doc, capture) : undefined;
  const rowSpan = Number(attribute(element, "rowspan") ?? 1);

  const node: ElementNode = {
    ...base,
    ...(["td", "th"].includes(name) &&
      css.borderCollapse === "collapse" && { rect: sharedBorders(rect, css, scale) }),
    style,
    children,
    ...(boxes.length > 1 && { lines: boxes.map((line) => placeBox(line, space)) }),
    ...(href !== undefined && { href }),
    ...(["td", "th"].includes(name) &&
      Number.isInteger(rowSpan) &&
      rowSpan > 1 &&
      rowSpan < 1_000 && { rowSpan }),
  };

  addBackground(node, background.address, css, rect, scale, capture);

  return [node];
}

function linkOf(
  element: Element,
  doc: Document,
  { source, repeated }: Capture,
): SafeUrl | undefined {
  const raw = attribute(element, "href");

  if (source === "live") return cleanLink(raw, doc.baseURI, repeated.isIn);

  return Schema.is(SafeUrl)(raw) ? raw : undefined;
}

function addBackground(
  node: ElementNode,
  address: string | undefined,
  css: CSSStyleDeclaration,
  rect: WebSnapshotRect,
  scale: number,
  capture: Capture,
): void {
  if (address === undefined) return;
  const { width, height } = insideBorder(rect, css, scale);

  capture.backgrounds.push({
    node,
    address,
    css,
    box: { width: width / scale, height: height / scale },
  });
}

function captureImage(
  image: HTMLImageElement,
  {
    rect,
    style,
    turn,
    name,
  }: {
    readonly rect: WebSnapshotRect;
    readonly style: WebSnapshotStyle;
    readonly turn: Pick<WebSnapshotElementNode, "rotation" | "flipX">;
    readonly name: string | undefined;
  },
  capture: Capture,
): readonly WebSnapshotNode[] {
  const alt = attribute(image, "alt")?.slice(0, maxWebSnapshotTitleChars);
  const label = name ?? (alt !== undefined && !isPrivateName(alt) ? alt : "Image");
  const address = image.currentSrc;
  const typed = capture.source === "live" && isDrawnFrom(address, capture.repeated);
  push(capture, 0);

  if (/^data:image\/svg/i.test(address)) {
    const markup = svgFromAddress(address, capture.omissions, pageOf(capture));

    if (markup !== undefined) {
      capture.chars += markup.length;

      return [{ kind: "svg", name: label, markup, rect, style, ...turn }];
    }
  }

  const copied = typed
    ? ({ reason: "not-loaded" } as const)
    : copyPicture(image, rect, capture.pictures);

  const base = {
    kind: "element",
    tagName: "IMG",
    name: label,
    rect,
    style,
    children: [],
    ...turn,
  } as const;

  if ("image" in copied) return [{ ...base, image: copied.image }];

  // A saved page lost the address before it was opened, and the message says so already.
  if (capture.source === "file" && address === "") return [];

  capture.omissions.add(missingPictures[copied.reason]);

  const url = cleanLink(
    address === "" ? attribute(image, "src") : address,
    image.baseURI,
    capture.repeated.isIn,
  );

  return [
    {
      ...base,
      externalImage: {
        reason: copied.reason,
        ...(url !== undefined && { url }),
      },
    },
  ];
}

function captureFrame(
  frame: HTMLIFrameElement,
  base: Omit<WebSnapshotElementNode, "children">,
  outer: {
    readonly css: CSSStyleDeclaration;
    readonly scale: number;
    readonly place: Place;
    readonly rect: WebSnapshotRect;
  },
  capture: Capture,
): WebSnapshotElementNode {
  const content = frameContent(frame);
  const body = content === undefined ? null : bodyOf(content.doc);

  if (content === undefined || body === null) {
    capture.omissions.add("frames from other sites");

    return {
      ...base,
      name: base.name ?? "Embedded frame",
      style: { ...base.style, backgroundColor: placeholder },
      children: [],
    };
  }

  const { doc, win } = content;
  const css = win.getComputedStyle(body);
  const root = rootOf(doc);
  const { space } = outer.place;
  const area = insidePadding(outer.rect, outer.css, outer.scale);

  const visibleArea: Clip = {
    left: 0,
    top: 0,
    right: win.innerWidth,
    bottom: win.innerHeight,
  };

  const typed = capture.source === "live" && isTypedPlace(body, capture.beside);

  const own = styleOf(capture, css, {
    display: "block",
    scale: outer.scale * zoomOf(body),
    doc,
    backgroundImage: "none",
  });

  const style = typed ? typedStyle(own, own.fontFamily) : own;
  const opacity = outer.place.opacity * ownOpacity(css);

  const inside: Place = {
    win,
    doc,
    space: {
      turn: space.turn,
      scale: outer.scale,
      pixel: outer.scale,
      screenX: 0,
      screenY: 0,
      x: area.x,
      y: area.y,
    },
    display: css.display,
    style,
    css,
    parent: body,
    clip: visibleArea,
    outerClip: visibleArea,
    container: area,
    visible: css.visibility === "visible",
    opacity,
    painted: false,
    typed,
    choice: undefined,
    depth: outer.place.depth + 1,
  };

  const nodes = capture.source === "live" && opacity < faintest ? [] : drawnChildren(body);

  const children = typed
    ? captureTypedLines(
        nodes,
        inside,
        insidePadding(placeBox(boxOf(body), inside.space), css, outer.scale),
        capture,
      )
    : captureChildren(nodes, inside, capture);

  const colors = [css, ...(root === null ? [] : [win.getComputedStyle(root)])].map(
    ({ backgroundColor }) => backgroundColor,
  );

  return {
    ...base,
    name: base.name ?? "Embedded frame",
    style: {
      ...base.style,
      overflow: "hidden",
      backgroundColor: colors.find((color) => !isTransparent(color)) ?? base.style.backgroundColor,
    },
    children,
  };
}

/** Pictures behind elements come from the cache, which answers later. */
async function finishBackgrounds(capture: Capture): Promise<void> {
  const boxes = new Map(capture.backgrounds.map(({ address, box }) => [address, box]));

  const pictures = new Map(
    await Promise.all(
      Array.from(
        boxes,
        async ([address, box]) =>
          [
            address,
            isDrawnFrom(address, capture.repeated)
              ? undefined
              : await loadBackground(
                  address,
                  box,
                  capture.omissions,
                  capture.drawings,
                  pageOf(capture),
                ),
          ] as const,
      ),
    ),
  );

  // Elements that look the same share a picture. Painting and packing one takes a moment.
  const painted = new Map<string, ReturnType<typeof pictureOf>>();
  const numbers = new Map(Array.from(boxes.keys(), (address, index) => [address, index]));
  const until = performance.now() + (capture.source === "file" ? filePainting : livePainting);

  for (const { node, address, css, box } of capture.backgrounds) {
    const picture = pictures.get(address);
    const layers = splitCssLayers(node.style.backgroundImage);
    const index = layers.findIndex((layer) => layer.includes(webSnapshotBackgroundUrl));

    const entry = (list: string) => {
      const entries = splitCssLayers(list);

      return entries[index % entries.length] ?? "";
    };

    const change = (list: string, value: string) => {
      const entries = splitCssLayers(list);

      return layers
        .map((_layer, at) => (at === index ? value : (entries[at % entries.length] ?? "")))
        .join(", ");
    };

    const placement = {
      size: entry(css.backgroundSize),
      position: entry(css.backgroundPosition),
      repeat: entry(css.backgroundRepeat),
    };

    const covers =
      placement.size === "100% 100%" ||
      (["cover", "contain"].includes(placement.size) &&
        placement.position === "50% 50%" &&
        (placement.size === "cover" || placement.repeat === "no-repeat"));

    const key = JSON.stringify([numbers.get(address), covers, placement, box.width, box.height]);

    if (!painted.has(key) && performance.now() < until)
      painted.set(
        key,
        picture === undefined
          ? undefined
          : covers
            ? pictureOf(picture, box, capture.pictures.limited)
            : drawBackground(picture, placement, box),
      );
    const image = painted.get(key);

    if (image === undefined || !spend(capture.pictures, image)) {
      capture.omissions.add(
        image === undefined ? "background pictures that were not loaded" : "large pictures",
      );

      node.style = {
        ...node.style,
        backgroundImage: layers.filter((_layer, at) => at !== index).join(", ") || "none",
      };

      continue;
    }

    node.backgroundAsset = image;

    if (!covers)
      node.style = {
        ...node.style,
        backgroundSize: change(node.style.backgroundSize, "100% 100%"),
        backgroundPosition: change(node.style.backgroundPosition, "0% 0%"),
        backgroundRepeat: change(node.style.backgroundRepeat, "no-repeat"),
      };
  }
}

/** Whole picture, for backgrounds that a layer can place itself. */
function pictureOf(
  picture: HTMLImageElement,
  box: { readonly width: number; readonly height: number },
  limited: boolean,
) {
  const copied = copyPicture(
    picture,
    { width: Math.max(box.width, box.height), height: Math.max(box.width, box.height) },
    { limited, chars: 0 },
  );

  return "image" in copied ? copied.image : undefined;
}

/** Color behind a page that sets none. A dark color scheme changes it from white. */
function canvasColor(doc: Document, win: Window): string {
  const root = rootOf(doc);

  if (root === null) return "rgba(0, 0, 0, 0)";
  const meta = doc.querySelector('meta[name="color-scheme" i]');
  const own = win.getComputedStyle(root).colorScheme;

  const scheme =
    own === "normal" || own === "" ? ((meta && attribute(meta, "content")) ?? "") : own;

  const dark =
    scheme.includes("dark") &&
    (!scheme.includes("light") || win.matchMedia("(prefers-color-scheme: dark)").matches);

  return dark ? "rgb(18, 18, 18)" : "rgba(0, 0, 0, 0)";
}

/** Turns and sizes of everything around a picked element. */
function spaceAround(element: Element, win: Window): Space {
  let turn = upright;
  let scale = 1;

  for (let outer = drawnParent(element); outer !== undefined; outer = drawnParent(outer)) {
    const own = readTurn(win.getComputedStyle(outer));
    turn = multiply(own.turn, turn);
    scale *= own.scale;
  }

  return { turn, scale, pixel: 1, screenX: 0, screenY: 0, x: 0, y: 0 };
}

function backdropOf(element: Element, doc: Document, win: Window): string {
  for (let outer = drawnParent(element); outer !== undefined; outer = drawnParent(outer)) {
    const color = win.getComputedStyle(outer).backgroundColor;

    if (!isTransparent(color)) return color;
  }

  return canvasColor(doc, win);
}

/** The outermost element around a target whose look tells a choice, and what stands around that. */
function choiceAround(target: Element, capture: Capture): Element | undefined {
  let found: Element | undefined;

  for (let outer = drawnParent(target); outer !== undefined; outer = drawnParent(outer))
    if (choicesAt(outer, capture)?.shows(outer) === true) found = drawnParent(outer) ?? outer;

  return found;
}

const cutOff = { overflow: "hidden", overflowX: "hidden", overflowY: "hidden" } as const;

/** The size itself when it fits, or the part of it that a snapshot can hold. */
function withinLimits(size: Size, omissions: Set<WebSnapshotOmission>): Size {
  if (size.width <= maxWebSnapshotWidth && size.height <= maxWebSnapshotHeight) return size;
  omissions.add("the part beyond the size limit");

  return {
    width: Math.min(size.width, maxWebSnapshotWidth),
    height: Math.min(size.height, maxWebSnapshotHeight),
  };
}

/**
 * Measure an element, the visible part of a page or a whole page. Everything that leaves the page
 * is cleaned here, and the capture stops early when it gets too large or takes too long.
 */
export async function measurePage(
  doc: Document,
  win: Window,
  options: MeasureOptions,
): Promise<WebSnapshotDocument | undefined> {
  const { source, mode, element, ignored } = options;
  const body = bodyOf(doc);
  const root = rootOf(doc);

  if (body === null || root === null) return undefined;
  const target = mode === "element" ? (element ?? body) : body;
  const live = source === "live";
  const omissions = new Set<WebSnapshotOmission>();
  const sources = live ? findEverywhere(doc, typedSources + ", " + choiceSources) : [];
  const typedInto = sources.filter(isTypedSource);
  const beside = placesBeside(typedInto);
  const search = repeatedText(typedTexts(typedInto));

  // A page can show a typed text in more ways than anyone can find, so the message always says so.
  if (typedInto.some(isFilled)) omissions.add(typedText);

  const noted = (isHidden: boolean) => {
    if (isHidden) omissions.add(typedInto.some(isFilled) ? typedText : formChoices);

    return isHidden;
  };

  /** The label of a chosen option is hidden too, and then the message names it. */
  const repeated: RepeatedText = {
    isIn: (text) => noted(search.isIn(text)),
    isWholeIn: (text) => noted(search.isWholeIn(text)),
    hide: (text) => {
      const hidden = search.hide(text);

      return noted(hidden !== text) ? hidden : text;
    },
    hideTogether: (texts) => {
      const hidden = search.hideTogether(texts);

      return noted(hidden.some((text, index) => text !== texts[index])) ? hidden : texts;
    },
  };

  const capture: Capture = {
    source,
    page: live && mode === "page",
    ignored,
    omissions,
    styles: new Map(),
    fonts: readFonts(),
    lists: new WeakMap(),
    pictures: { limited: live, chars: 0 },
    drawings: { milliseconds: usualDrawingTime },
    repeated,
    beside,
    choices: sources.some((found) => Element.prototype.matches.call(found, choiceSources))
      ? new Map()
      : undefined,
    chosenColor: undefined,
    backgrounds: [],
    deadline: performance.now() + (options.longest ?? usualTime),
    nodes: 0,
    visited: 0,
    lines: 0,
    chars: 0,
    elements: 0,
    stopped: false,
    bottom: 0,
  };

  const rootCss = win.getComputedStyle(root);
  const bodyCss = win.getComputedStyle(body);
  const box = boxOf(target);

  const start =
    mode === "element" ? { x: box.left, y: box.top } : { x: -win.scrollX, y: -win.scrollY };

  // Nobody can scroll to what stands before the start of a page.
  const reachable: Clip = !live
    ? everything
    : mode === "viewport"
      ? { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight }
      : {
          left: rootCss.direction === "rtl" ? -Infinity : -win.scrollX,
          top: -win.scrollY,
          right: start.x + maxWebSnapshotWidth,
          bottom: start.y + maxWebSnapshotHeight,
        };

  const parent = drawnParent(target) ?? frameAround(target);

  const place: Place = {
    win,
    doc,
    space: { turn: upright, scale: 1, pixel: 1, screenX: 0, screenY: 0, x: 0, y: 0 },
    display: "block",
    style: initialWebSnapshotStyle,
    css: bodyCss,
    parent,
    clip: reachable,
    outerClip: reachable,
    container: { x: 0, y: 0, width: 0, height: 0 },
    visible: true,
    opacity: 1,
    painted: false,
    typed: live && parent !== undefined && isInTypedPlace(parent, beside),
    choice: undefined,
    depth: 1,
  };

  const rootChoice = live && choicesAt(root, capture)?.shows(root) === true;
  const bodyChoice = !place.typed && choicesAt(body, capture)?.shows(body) === true;

  if (rootChoice || bodyChoice) {
    omissions.add(formChoices);
    capture.chosenColor = bodyCss.color;
  }

  // The browser shows a PDF in a part of its page that no script can look into.
  if (live && doc.contentType === "application/pdf") omissions.add("PDF documents");
  const title = doc.title.trim().slice(0, maxWebSnapshotTitleChars);
  const pageTitle = title === "" || (live && isPrivateName(title)) ? undefined : title;
  let node: WebSnapshotElementNode;
  let size: Size;
  let name: string | undefined;

  if (mode === "element") {
    const around = spaceAround(target, win);
    const outer = win.getComputedStyle(drawnParent(target) ?? target);
    const css = win.getComputedStyle(target);
    const own = readTurn(css);
    const control = choiceAround(target, capture);
    const styleAround = styleOf(capture, outer, { display: "", scale: around.scale, doc });

    const whole =
      isTurned(around.turn) || isTurned(own.turn)
        ? styledSize(css, box, around.scale * own.scale * zoomOf(target))
        : { width: box.width, height: box.height };

    const all = {
      width: Math.max(1, round(whole.width)),
      height: Math.max(1, round(whole.height)),
    };

    size = live ? withinLimits(all, omissions) : all;

    const space = {
      ...around,
      screenX: box.x + box.width / 2,
      screenY: box.y + box.height / 2,
      x: whole.width / 2,
      y: whole.height / 2,
    };

    const found = captureElement(
      target,
      {
        ...place,
        space,
        display: outer.display,
        style: place.typed ? initialWebSnapshotStyle : styleAround,
        css: outer,
        choice:
          control === undefined
            ? undefined
            : styleOf(capture, win.getComputedStyle(control), { display: "", scale: 1, doc }),
      },
      capture,
    );

    const [first] = found;
    const isTyped = place.typed || (live && isTypedPlace(target, beside));
    name = isTyped ? "Typed text" : (nameOf(target, source) ?? localName(target));

    node =
      found.length === 1 && first?.kind === "element"
        ? size === all
          ? first
          : { ...first, rect: { ...first.rect, ...size }, style: { ...first.style, ...cutOff } }
        : {
            kind: "element",
            tagName: "DIV",
            name,
            rect: { x: 0, y: 0, ...size },
            style:
              size === all ? initialWebSnapshotStyle : { ...initialWebSnapshotStyle, ...cutOff },
            children: found,
          };
  } else {
    const own = readTurn(bodyCss);
    const outer = readTurn(rootCss);

    if (own.unsupported || isTurned(own.turn))
      capture.omissions.add("skewed, stretched or 3D transforms");
    const scale = own.scale * outer.scale * zoomOf(body);
    const typed = place.typed || (live && isTypedPlace(body, beside));
    const showsChoice = !typed && bodyChoice;
    const isBare = typed || showsChoice;
    const bareBox: Background = { css: "none" };

    const background = isBare
      ? bareBox
      : readBackground(bodyCss.backgroundImage, capture.omissions);

    const around = isBare ? bareBox : readBackground(rootCss.backgroundImage, capture.omissions);
    const bare = background.css === "none" && around.address !== undefined;
    const paint = bare ? around : background;

    const measured = styleOf(capture, bodyCss, {
      display: "block",
      scale,
      doc,
      backgroundImage: paint.css,
      extra: readAuthored(body, false),
    });

    const neutral = () =>
      neutralStyle(measured, initialWebSnapshotStyle, initialWebSnapshotStyle.backgroundColor);

    const style = {
      ...(typed ? typedStyle(measured, measured.fontFamily) : showsChoice ? neutral() : measured),
      ...(mode === "viewport" && { display: "block", overflow: "hidden" }),
    };

    const whole = mode === "page" && live;
    const x = whole ? win.scrollX : 0;
    const y = whole ? win.scrollY : 0;

    const rect = {
      x: round(box.x + x),
      y: round(box.y + y),
      width: round(box.width),
      height: round(box.height),
    };

    push(capture, 0);

    const inner: Place = {
      ...place,
      space: { ...place.space, scale: own.scale * outer.scale, x, y },
      display: mode === "viewport" ? "block" : bodyCss.display,
      style,
      css: bodyCss,
      parent: body,
      container: { x: 0, y: 0, width: win.innerWidth, height: win.innerHeight },
      visible: bodyCss.visibility === "visible",
      opacity: ownOpacity(rootCss) * ownOpacity(bodyCss),
      typed,
    };

    const content = insidePadding(rect, bodyCss, scale);

    const children = typed
      ? captureTypedLines(drawnChildren(body), inner, content, capture)
      : captureChildren(drawnChildren(body), inner, capture);

    const host = { css: bodyCss, content, place: inner };
    const before = typed ? undefined : capturePseudo(body, "before", host, children, capture);
    const after = typed ? undefined : capturePseudo(body, "after", host, children, capture);

    if (before !== undefined) children.unshift(before);

    if (after !== undefined) children.push(after);

    const all =
      mode === "viewport"
        ? { width: win.innerWidth, height: win.innerHeight }
        : live
          ? {
              width: Math.max(root.clientWidth, root.scrollWidth),
              height: Math.max(root.clientHeight, root.scrollHeight),
            }
          : {
              width: win.innerWidth,
              height: Math.max(
                1,
                Math.ceil(Math.max(box.bottom, body.scrollHeight, capture.bottom)),
              ),
            };

    size = live ? withinLimits(all, omissions) : all;
    const isCut = size !== all;

    const page: ElementNode = {
      kind: "element",
      tagName: "BODY",
      rect: mode === "viewport" || isCut ? { x: 0, y: 0, ...size } : rect,
      style: isCut ? { ...style, ...cutOff } : style,
      children,
    };

    if (paint.address !== undefined)
      capture.backgrounds.push({
        node: page,
        address: paint.address,
        css: bare ? rootCss : bodyCss,
        box: size,
      });
    node = page;
    name = mode === "viewport" ? (pageTitle ?? "Page") + " (visible)" : (pageTitle ?? undefined);
  }

  await finishBackgrounds(capture);
  const total = Element.prototype.querySelectorAll.call(target, "*").length + 1;
  const rootColor = rootChoice ? "" : rootCss.backgroundColor;
  const rootImage = readBackground(rootChoice ? "none" : rootCss.backgroundImage, new Set());

  const snapshot: WebSnapshotDocument = {
    version: webSnapshotClipboardVersion,
    mode,
    ...(name !== undefined && { title: name.slice(0, maxWebSnapshotTitleChars) }),
    viewportWidth: Math.max(1, size.width),
    contentHeight: Math.max(1, size.height),
    htmlBackgroundColor: isTransparent(rootColor) ? canvasColor(doc, win) : rootColor,
    htmlBackgroundImage:
      rootImage.address === undefined && rootImage.css.length <= longestBackground
        ? rootImage.css
        : "none",
    ...(mode === "element" && {
      backdropColor:
        rootChoice || bodyChoice ? canvasColor(doc, win) : backdropOf(target, doc, win),
    }),
    ...(capture.stopped && {
      copied: { elements: capture.elements, total: Math.max(total, capture.elements) },
    }),
    omissions: [],
    body: node,
  };

  const hidden = live ? hideRepeated(snapshot, repeated) : snapshot;

  return { ...hidden, omissions: Array.from(omissions).slice(0, maxWebSnapshotOmissions) };
}

/** Name of an element for the picker, such as `article.card`. */
export function elementLabel(element: Element): string {
  const tag = localName(element);
  const id = attribute(element, "id");

  if (id !== undefined) return (tag + "#" + id).slice(0, 64);
  const first = firstWord(attribute(element, "class"));

  return first === undefined ? tag : (tag + "." + first).slice(0, 64);
}
