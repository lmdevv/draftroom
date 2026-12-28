import {
  blendModes,
  borderInsets,
  fixedSizing,
  newLayer,
  parentContentBox,
  parseFilterCss,
  relativeSizing,
  sharedPins,
  type BasicAlign,
  type FillPaint,
  type Layer,
  type LayerId,
  type Point,
  type StretchShares,
  type TextRun,
  type WebSnapshotDocument,
  type WebSnapshotElementNode,
  type WebSnapshotImage,
  type WebSnapshotNode,
  type WebSnapshotRect,
  type WebSnapshotStyle,
  type Typography,
} from "@draftroom/core";
import { missingPictures, round } from "@draftroom/page-snapshot";
import { Array as Arr, Effect, Option, Schema, Struct } from "effect";
import type { GoogleFontCatalog } from "./google-fonts-catalog.ts";
import { importGradient } from "./import-gradient.ts";
import { importColor, importShadows } from "./import-paint.ts";
import { maxImportedLayers } from "./import-limits.ts";
import { importSvg } from "./import-svg.ts";
import {
  arrange,
  freeLayout,
  isArranged,
  offsetFor,
  paddingFields,
  type Arrangement,
} from "./snapshot-arrange.ts";
import {
  decodeImageFill,
  imageFitFromBackgroundSize,
  imageFitFromObjectFit,
  isCircularCorners,
  isOpaqueOrVisibleSolid,
  snapshotBackgrounds,
  snapshotBorder,
  snapshotOutline,
  snapshotRadius,
} from "./snapshot-paint.ts";
import {
  drawsBox,
  isInline,
  lineHeightOf,
  readParagraph,
  type TextPiece,
} from "./snapshot-text.ts";
import {
  nonNegativePixels,
  pixels,
  snapshotExtraStyles,
  snapshotTextLayout,
  snapshotType,
} from "./snapshot-type.ts";

/** Failure returned when a web snapshot cannot be parsed, measured, or converted into layers. */
export class SnapshotImportError extends Schema.TaggedError<
  SnapshotImportError,
  { readonly brand: unique symbol }
>()("SnapshotImportError", { reason: Schema.String }) {}

/** Result of importing a web snapshot into validated native Draftroom layers. */
export type SnapshotImportResult = {
  readonly layers: readonly [Layer, ...Layer[]];
  readonly root: LayerId;
  readonly omissions: readonly string[];
  /** How much of the page arrived when the capture stopped early. */
  readonly copied?: { readonly elements: number; readonly total: number };
};

export type SnapshotConversion = {
  readonly origin: Point;
  readonly name?: string;
  /** Fonts that Draftroom can load. Without them a page only gets the bundled ones. */
  readonly catalog?: GoogleFontCatalog;
  /** Draw a vector drawing that cannot become layers as a picture. */
  readonly drawSvg?: (
    markup: string,
    size: { readonly width: number; readonly height: number },
  ) => Effect.Effect<WebSnapshotImage | undefined>;
};

type Sizing = NonNullable<Layer["widthSizing"]>;

/** Place of a layer among the children of its parent. */
type Slot = {
  /** The parent arranges this child. */
  readonly flows: boolean;
  readonly grows: boolean;
  readonly cell: Layer["gridCell"];
};

type Parent = {
  readonly layer: Layer;
  readonly rect: WebSnapshotRect;
  readonly insets: ReturnType<typeof borderInsets>;
  readonly style: WebSnapshotStyle;
  /** Room for children in the layout. */
  readonly inner: { readonly width: number; readonly height: number };
};

/** Layers of one drawing on a page. A drawing with more arrives as a picture. */
const mostVectorLayers = 2_000;

const freeSlot: Slot = { flows: false, grows: false, cell: undefined };

const placeholderFill = "#e2e8f0";

type JustifyContent = NonNullable<Layer["layout"]>["justify"];

const justifications: ReadonlyMap<string | undefined, JustifyContent> = new Map([
  ["center", "center"],
  ["right", "end"],
]);

const justifyFor = (align: Typography["align"] | undefined): JustifyContent =>
  justifications.get(align) ?? "start";

const paint = (first: FillPaint, rest: readonly FillPaint[]): Partial<Layer> => ({
  fill: first.fill,
  fillEnabled: true,
  ...(first.fillOpacity < 1 && { fillOpacity: first.fillOpacity }),
  ...(first.fillBlendMode !== undefined && { fillBlendMode: first.fillBlendMode }),
  ...(rest.length > 0 && { fillStack: { above: [], below: rest } }),
});

const contextOf = (
  node: WebSnapshotElementNode,
  layer: Layer,
  insets: Parent["insets"],
): Parent => ({
  layer,
  rect: node.rect,
  insets,
  style: node.style,
  inner: insideBox(node.rect, node.style, insets),
});

const controlColor = "#4f46e5";

const tableTags = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "CAPTION"]);

const rowGroups = new Set(["TABLE", "THEAD", "TBODY", "TFOOT"]);

const elementNames: ReadonlyMap<string, string> = new Map([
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
  ["PROGRESS", "Progress"],
  ["METER", "Meter"],
  ["TABLE", "Table"],
  ["THEAD", "Table head"],
  ["TBODY", "Table body"],
  ["TFOOT", "Table footer"],
  ["TR", "Table row"],
  ["TH", "Header cell"],
  ["TD", "Table cell"],
  ["CAPTION", "Caption"],
]);

const isPositioned = ({ position }: WebSnapshotStyle) =>
  position === "absolute" || position === "fixed";

const isGap = (node: WebSnapshotNode) => node.kind === "text" && node.text.trim() === "";

function sizeLimits(style: WebSnapshotStyle, axis: "width" | "height") {
  const low = pixels(axis === "width" ? style.minWidth : style.minHeight);
  const high = pixels(axis === "width" ? style.maxWidth : style.maxHeight);
  const min = low !== undefined && low > 0 ? round(low) : null;
  const max = high !== undefined && high > 0 ? round(high) : null;

  return { min, max: max !== null && (min === null || max >= min) ? max : null };
}

const authoredPercent =
  /^(?:([+-]?(?:\d+(?:\.\d+)?|\.\d+))%|round\(\s*(?:nearest\s*,\s*)?([+-]?(?:\d+(?:\.\d+)?|\.\d+))%\s*,\s*(?:0\.5|1)px\s*\))$/i;

function readPercent(value: string | undefined): number | undefined {
  const match = value === undefined ? null : authoredPercent.exec(value.trim());
  const percent = Number.parseFloat(match?.[1] ?? match?.[2] ?? "");

  return Number.isFinite(percent) ? percent + 0 : undefined;
}

/** The canvas rounds sizes to a pixel and insets to half of one. */
const near = (drawn: number, measured: number) => Math.abs(drawn - measured) <= 1;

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
  const percent = readPercent(authored);

  if (percent === undefined || percent < 0) return undefined;

  return basis === undefined || near((percent / 100) * basis, size) ? percent : undefined;
}

/** Authored percentage insets, if they draw the box that the browser measured. */
function drawnShares(
  start: string | undefined,
  end: string | undefined,
  { origin, length }: { readonly origin: number; readonly length: number },
  inner: number,
): StretchShares | undefined {
  const from = readPercent(start);
  const to = readPercent(end);

  if (from === undefined || to === undefined || inner <= 0) return undefined;

  return near((from / 100) * inner, origin) && near(((100 - to) / 100) * inner, origin + length)
    ? { start: from, end: to }
    : undefined;
}

type SizeInput = {
  readonly style: WebSnapshotStyle;
  readonly size: { readonly width: number; readonly height: number };
  readonly slot: Slot;
  readonly parent: Parent | undefined;
  /** The layer is as wide as its own content. */
  readonly snug: boolean;
  readonly text: boolean;
};

function childSizing(input: SizeInput, axis: "width" | "height"): Sizing {
  const { style, size, slot, parent, snug, text } = input;
  const horizontal = axis === "width";
  const limits = text ? { min: null, max: null } : sizeLimits(style, axis);
  const layout = parent?.layer.layout;

  if (parent === undefined || layout === undefined || !slot.flows)
    return { mode: "fixed", ...limits };
  const along = layout.direction === (horizontal ? "row" : "column");

  if (along && slot.grows) return { mode: "fill", ...limits };
  const room = parent.inner[axis];

  if (layout.direction === "grid")
    return {
      mode:
        horizontal && (room === 0 || slot.grows) ? "fill" : text && !horizontal ? "hug" : "fixed",
      ...limits,
    };

  if (along) return { mode: (text || horizontal) && snug ? "hug" : "fixed", ...limits };
  const aligned = parent.style.alignItems;

  const stretches =
    style.alignSelf === "stretch" ||
    (style.alignSelf === "auto" && ["normal", "stretch", ""].includes(aligned));

  if (stretches && room > 0 && Math.abs(size[axis] - room) <= 1.5)
    return { mode: "fill", ...limits };

  return { mode: text && (snug || !horizontal) ? "hug" : "fixed", ...limits };
}

function paintOrder(node: WebSnapshotNode) {
  if (node.kind === "text" || node.kind === "break") return { tier: 1, z: 0 };
  const positioned = node.style.position !== "static";
  const z = Number.parseInt(node.style.zIndex ?? "", 10);

  if (Number.isFinite(z) && z < 0) return { tier: 0, z };

  if (Number.isFinite(z) && z > 0) return { tier: 3, z };

  return { tier: positioned || Number.isFinite(z) ? 2 : 1, z: 0 };
}

const spansRows = (node: WebSnapshotNode) =>
  node.kind === "element" &&
  node.children.some((cell) => cell.kind === "element" && (cell.rowSpan ?? 1) > 1);

/** Order in which a page paints the children of an element, from back to front. */
function byPaintOrder(
  parent: WebSnapshotElementNode,
  children: readonly WebSnapshotNode[],
): readonly WebSnapshotNode[] {
  // A cell over several rows would lie behind the next row, so the last row goes to the back.
  const ordered =
    rowGroups.has(parent.tagName) && children.some(spansRows) ? children.toReversed() : children;

  const entries = ordered.map((node, index) => ({ node, index, ...paintOrder(node) }));

  if (entries.every(({ tier }) => tier === 1)) return ordered;

  return entries
    .toSorted((a, b) => a.tier - b.tier || a.z - b.z || a.index - b.index)
    .map(({ node }) => node);
}

function insideBox(rect: WebSnapshotRect, style: WebSnapshotStyle, insets: Parent["insets"]) {
  const left = insets.left + nonNegativePixels(style.paddingLeft);
  const top = insets.top + nonNegativePixels(style.paddingTop);

  return {
    x: rect.x + left,
    y: rect.y + top,
    width: Math.max(0, rect.width - left - insets.right - nonNegativePixels(style.paddingRight)),
    height: Math.max(0, rect.height - top - insets.bottom - nonNegativePixels(style.paddingBottom)),
  };
}

/** Where the lines of a text stand in a taller box. */
function verticalPlace(text: WebSnapshotRect, room: WebSnapshotRect): BasicAlign | undefined {
  const above = text.y - room.y;
  const below = room.y + room.height - text.y - text.height;

  if (Math.abs(above - below) <= 2.5) return "center";

  if (Math.abs(above) <= 1.5) return "start";

  return Math.abs(below) <= 1.5 ? "end" : undefined;
}

type Surface = {
  readonly fields: Partial<Layer>;
  /** Paint that shows through the letters. */
  readonly textPaint: Partial<Layer> | undefined;
  readonly decorated: boolean;
  readonly insets: Parent["insets"];
};

const overflowOf = ({
  overflow,
  overflowX,
  overflowY,
}: WebSnapshotStyle): NonNullable<Layer["overflow"]> => {
  const values = [overflow, overflowX, overflowY];

  if (values.includes("scroll") || values.includes("auto")) return "scroll";

  return values.some((value) => value === "hidden" || value === "clip") ? "hidden" : "visible";
};

/**
 * Convert a measured page into layers. It only reads the snapshot, so layout, type, paint and what
 * is left out can be tested without a browser.
 */
export const convertSnapshotDocument = Effect.fn("snapshot.convert")(function* (
  doc: WebSnapshotDocument,
  options: SnapshotConversion,
  fresh: () => LayerId,
) {
  const { catalog } = options;
  const omissions = new Set<string>(doc.omissions);
  const full = { reached: false };
  const layers: Layer[] = [];

  /**
   * Add layers that belong together, or none of them. Parents come first, so once there is no more
   * room, nothing can lose its parent.
   */
  const add = (...items: readonly Layer[]): void => {
    if (full.reached || layers.length + items.length > maxImportedLayers) {
      full.reached = true;
      omissions.add("the part beyond the size limit");
    } else layers.push(...items);
  };

  const placeIn = (rect: WebSnapshotRect, parent: Parent | undefined): Point =>
    parent === undefined
      ? { x: round(options.origin.x), y: round(options.origin.y) }
      : {
          x: round(rect.x - parent.rect.x - parent.insets.left),
          y: round(rect.y - parent.rect.y - parent.insets.top),
        };

  /** Read everything that an element paints behind its content. */
  const readSurface = (node: WebSnapshotElementNode, kind: Layer["kind"]): Surface => {
    const { style, rect } = node;
    const current = importColor(style.color) ?? { color: "#22222a", opacity: 1 };
    const { border, skipped: badBorder } = snapshotBorder(style, current);
    const insets = borderInsets(border);
    const outline = snapshotOutline(style, current);
    const color = importColor(style.backgroundColor);
    const solid = isOpaqueOrVisibleSolid(color) ? color : undefined;
    const onText = style.backgroundClip === "text";

    const box = {
      width: rect.width - insets.left - insets.right,
      height: rect.height - insets.top - insets.bottom,
    };

    const backgrounds = snapshotBackgrounds(
      style,
      node.backgroundAsset,
      solid !== undefined && !onText,
      box,
    );

    // CSS paints a gradient inside the border, so its pixel sizes count from there.
    const single =
      node.image !== undefined
        ? decodeImageFill(node.image, imageFitFromObjectFit(style.objectFit))
        : backgrounds.paints !== undefined
          ? undefined
          : node.backgroundAsset !== undefined
            ? decodeImageFill(
                node.backgroundAsset,
                imageFitFromBackgroundSize(style.backgroundSize),
              )
            : importGradient(style.backgroundImage, box);

    const front: FillPaint | undefined =
      single === undefined
        ? backgrounds.paints?.[0]
        : { fill: single, fillEnabled: true, fillOpacity: 1 };

    const written = style.backgroundImage !== "" && style.backgroundImage !== "none";

    if (
      backgrounds.skipped ||
      backgrounds.failedImage !== undefined ||
      (front === undefined && written)
    )
      omissions.add("unsupported backgrounds");

    if (backgrounds.invalidBlend) omissions.add("unsupported blend modes");

    if (badBorder) omissions.add("unsupported borders");
    const shadows = importShadows(style, current);

    if (shadows.skipped) omissions.add("unsupported shadows");
    const own = parseFilterCss(shadows.filter, "layer", { clamp: true });
    const behind = parseFilterCss(style.backdropFilter, "backdrop", { clamp: true });

    if (own === undefined || own.unsupported || behind === undefined || behind.unsupported)
      omissions.add("unsupported filters");
    const filters = [...(own?.filters ?? []), ...(behind?.filters ?? [])];
    const blendMode = blendModes.find((mode) => mode === style.mixBlendMode);

    if (blendMode === undefined && !["", "normal"].includes(style.mixBlendMode))
      omissions.add("unsupported blend modes");
    const { radius, supported } = snapshotRadius(style, rect.width, rect.height, kind);

    if (!supported) omissions.add("unsupported corner radii");
    const missing = node.externalImage !== undefined && front === undefined;

    const below: FillPaint[] = [
      ...(single === undefined ? (backgrounds.paints?.slice(1) ?? []) : []),
      ...(front !== undefined && solid !== undefined && !onText
        ? [{ fill: solid.color, fillEnabled: true, fillOpacity: solid.opacity }]
        : []),
    ];

    // A gradient that no layer can hold leaves its first color, so a text on it stays readable.
    const first =
      front === undefined && written && !onText
        ? importColor(
            /\b(?:rgba?|color|oklch|oklab|lch|lab)\([^)]*\)/.exec(style.backgroundImage)?.[0] ?? "",
          )
        : undefined;

    const plain = solid ?? (isOpaqueOrVisibleSolid(first) ? first : undefined);

    const flat: FillPaint | undefined =
      plain === undefined
        ? missing
          ? { fill: placeholderFill, fillEnabled: true, fillOpacity: 1 }
          : undefined
        : { fill: plain.color, fillEnabled: true, fillOpacity: plain.opacity };

    const shown = onText ? flat : (front ?? flat);

    return {
      fields: {
        radius,
        ...(shown === undefined ? { fillEnabled: false } : paint(shown, onText ? [] : below)),
        ...(filters.length > 0 && { filters }),
        ...(blendMode !== undefined && blendMode !== "normal" && { blendMode }),
        ...Struct.pick(shadows, ["shadows", "shadowType"]),
        ...(border !== undefined && { border }),
        ...(outline !== undefined && { outline }),
        ...snapshotExtraStyles(style, "box", omissions),
      },
      textPaint: onText && front !== undefined ? paint(front, below) : undefined,
      decorated:
        shown !== undefined ||
        border !== undefined ||
        outline !== undefined ||
        shadows.shadows !== undefined ||
        filters.length > 0,
      insets,
    };
  };

  /** Fields that every element hands to its layer, whatever the layer is. */
  const readFrame = (
    node: WebSnapshotElementNode,
    parent: Parent | undefined,
    slot: Slot,
    kind: Layer["kind"],
    snug: boolean,
  ): Layer => {
    const { style, rect } = node;
    const at = placeIn(rect, parent);
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const opacity = Number.parseFloat(style.opacity);
    const box = parent === undefined ? undefined : parentContentBox(parent.layer, false);

    const pinned =
      parent?.layer.layout !== undefined && parent.layer.layout.direction !== "free" && !slot.flows;

    const horizontal =
      box === undefined || slot.flows
        ? undefined
        : drawnShares(
            style.authoredLeft,
            style.authoredRight,
            { origin: at.x, length: width },
            box.width,
          );

    const vertical =
      box === undefined || slot.flows
        ? undefined
        : drawnShares(
            style.authoredTop,
            style.authoredBottom,
            { origin: at.y, length: height },
            box.height,
          );

    const inCell = slot.flows && parent?.layer.layout?.direction === "grid";
    const basis = parent === undefined ? undefined : parentContentBox(parent.layer, slot.flows);

    const sizingOf = (axis: "width" | "height", stretched: boolean): Sizing => {
      const input = { style, size: { width, height }, slot, parent, snug, text: kind === "Text" };
      const sizing = childSizing(input, axis);

      if (stretched) return fixedSizing(sizing);
      const wide = axis === "width";
      const outer = wide ? parent?.layer.widthSizing : parent?.layer.heightSizing;

      if (parent === undefined || (sizing.mode === "fill" && slot.grows) || outer?.mode === "hug")
        return sizing;

      const percent = drawnPercent(
        wide ? style.authoredWidth : style.authoredHeight,
        wide ? width : height,
        inCell ? undefined : basis?.[axis],
      );

      const { min, max } = sizeLimits(style, axis);

      return percent === undefined ? sizing : relativeSizing(percent, { mode: "fixed", min, max });
    };

    const label =
      node.externalImage?.url !== undefined
        ? (node.name ?? "Image") + " (" + node.externalImage.url + ")"
        : (node.name ??
          (parent === undefined ? options.name : undefined) ??
          elementNames.get(node.tagName) ??
          kind);

    return {
      ...newLayer(
        fresh(),
        kind,
        { x: slot.flows ? 0 : at.x, y: slot.flows ? 0 : at.y, width, height },
        parent === undefined ? null : parent.layer.id,
      ),
      name: label.slice(0, 256),
      hidden: style.visibility === "hidden" || style.visibility === "collapse",
      opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1,
      rotation: node.rotation ?? 0,
      ...(node.flipX === true && { flipX: true }),
      widthSizing: sizingOf("width", horizontal !== undefined),
      heightSizing: sizingOf("height", vertical !== undefined),
      ...(parent !== undefined &&
        (pinned || horizontal !== undefined || vertical !== undefined) && {
          pins: sharedPins(horizontal, vertical),
        }),
      ...(slot.cell !== undefined && { gridCell: slot.cell }),
    };
  };

  /** Type, runs and wrapping of a text layer. */
  const textFields = (piece: TextPiece, room: number): Partial<Layer> => {
    const { style, text, runs } = piece;
    const type = snapshotType(style, catalog, piece.letters);
    const wrapping = snapshotTextLayout(style);

    // Another font may be wider, and a line that was one line on the page stays one.
    const tight = piece.cut || (piece.lines === 1 && piece.rect.width > room * 0.75);

    const linked: readonly TextRun[] = runs.length > 0 ? runs : [];

    return {
      ...type.fields,
      ...wrapping,
      ...(tight && { textWrap: "none" }),
      text,
      ...(linked.length > 0 && { runs: linked }),
      ...snapshotExtraStyles(style, "text", omissions),
    };
  };

  const addText = (
    piece: TextPiece,
    parent: Parent,
    slot: Slot,
    fields: Partial<Layer> = {},
  ): void => {
    if (piece.text === "" || full.reached) return;
    const at = placeIn(piece.rect, parent);
    const width = Math.max(1, Math.ceil(piece.rect.width));
    const height = Math.max(1, round(piece.rect.height));

    add({
      ...newLayer(
        fresh(),
        "Text",
        { x: slot.flows ? 0 : at.x, y: slot.flows ? 0 : at.y, width, height },
        parent.layer.id,
      ),
      name: piece.text.replace(/\s+/g, " ").slice(0, 32),
      // The layer is as wide as its line, so another font would break the line at once.
      ...textFields(piece, piece.lines === 1 ? 0 : parent.inner.width),
      widthSizing: slot.flows
        ? childSizing(
            {
              style: { ...piece.style, alignSelf: "auto" },
              size: { width: piece.rect.width, height },
              slot,
              parent,
              snug: piece.lines === 1,
              text: true,
            },
            "width",
          )
        : { mode: "fixed", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      ...(slot.cell !== undefined && { gridCell: slot.cell }),
      ...fields,
    });
  };

  const addSvg = Effect.fnUntraced(function* (
    node: Extract<WebSnapshotNode, { readonly kind: "svg" }>,
    parent: Parent,
    slot: Slot,
  ) {
    const { rect, markup, style } = node;

    if (rect.width <= 0 || rect.height <= 0) return;
    const at = placeIn(rect, parent);

    const place = {
      parent: parent.layer.id,
      x: slot.flows ? 0 : at.x,
      y: slot.flows ? 0 : at.y,
      rotation: node.rotation ?? 0,
      opacity: Math.min(1, Math.max(0, Number(style.opacity) || 0)),
      ...(node.flipX === true && { flipX: true }),
      ...(!slot.flows &&
        parent.layer.layout?.direction !== "free" && {
          pins: { horizontal: "start", vertical: "start" } as const,
        }),
      ...(slot.cell !== undefined && { gridCell: slot.cell }),
    };

    const imported = yield* importSvg(
      markup,
      { x: rect.width / 2, y: rect.height / 2 },
      fresh,
      node.name ?? "Vector",
      Math.min(mostVectorLayers, maxImportedLayers - layers.length),
    ).pipe(Effect.option);

    if (Option.isSome(imported)) {
      const [root, ...rest] = imported.value.layers;
      const scale = root.width > 0 ? rect.width / root.width : 1;

      // Shapes keep their own coordinates, so a drawing of another size stays a picture.
      if (Math.abs(root.width - rect.width) <= 1.5 && Math.abs(root.height - rect.height) <= 1.5) {
        add({ ...root, ...place, name: node.name ?? root.name }, ...rest);

        return;
      }

      if (scale <= 0) return;
    }

    const image = yield* options.drawSvg?.(markup, rect) ?? Effect.undefined;
    const fill = image === undefined ? undefined : decodeImageFill(image, "fill");

    if (fill === undefined) {
      omissions.add("unsupported SVG elements");

      return;
    }

    add({
      ...newLayer(fresh(), "Rectangle", { x: 0, y: 0, width: rect.width, height: rect.height }),
      ...place,
      name: node.name ?? "Vector",
      fill,
    });
  });

  /** Lines, boxes and pictures of a paragraph at the places where the page showed them. */
  const addPieces = Effect.fnUntraced(function* (
    paragraph: ReturnType<typeof readParagraph>,
    parent: Parent,
  ) {
    for (const box of paragraph.boxes) {
      const { fields } = readSurface(box, "Rectangle");

      for (const rect of box.lines ?? [box.rect]) {
        const at = placeIn(rect, parent);

        add({
          ...newLayer(
            fresh(),
            "Rectangle",
            { ...at, width: Math.max(1, rect.width), height: Math.max(1, rect.height) },
            parent.layer.id,
          ),
          ...fields,
          name: box.name ?? "Highlight",
        });
      }
    }

    for (const piece of paragraph.text) addText(piece, parent, freeSlot);

    for (const atom of paragraph.atoms) yield* visit(atom, parent, freeSlot);
  });

  /** Shapes that a browser draws for a control, in the colors of Draftroom. */
  const addControl = (node: WebSnapshotElementNode, frame: Layer, content: WebSnapshotRect) => {
    const { width, height } = frame;
    const { inputType = "", level = 0 } = node;

    const addPart = (
      kind: "Rectangle" | "Ellipse",
      name: string,
      box: { x: number; y: number; width: number; height: number },
      fill: string,
      radius: number,
    ) => {
      add({
        ...newLayer(
          fresh(),
          kind,
          { ...box, width: Math.max(1, box.width), height: Math.max(1, box.height) },
          frame.id,
        ),
        name,
        fill,
        radius,
      });
    };

    if (inputType === "checkbox" || inputType === "radio") {
      if (node.checked !== true) return;
      const inset = Math.max(2, Math.round(Math.min(width, height) * 0.25));
      const size = Math.max(4, Math.round(Math.min(width, height) - inset * 2));
      const edge = borderInsets(frame.border);

      addPart(
        inputType === "radio" ? "Ellipse" : "Rectangle",
        "Checked mark",
        {
          x: (width - size) / 2 - edge.left,
          y: (height - size) / 2 - edge.top,
          width: size,
          height: size,
        },
        controlColor,
        inputType === "radio" ? 0 : 2,
      );

      return;
    }

    if (inputType === "color") {
      addPart(
        "Rectangle",
        "Color",
        { x: 4, y: 4, width: width - 8, height: height - 8 },
        importColor(node.inputColor ?? "")?.color ?? "#94a3b8",
        2,
      );

      return;
    }

    const slider = inputType === "range";
    // Browsers draw a bar in half of the height that they reserve for it.
    const thick = slider ? 6 : Math.max(4, Math.min(content.height, height) / 2);
    const thumb = 16;
    const y = (height - thick) / 2;
    const reach = slider ? thumb / 2 + (width - thumb) * level : width * level;
    addPart("Rectangle", "Track", { x: 0, y, width, height: thick }, "#e2e8f0", thick / 2);

    if (reach > 0)
      addPart(
        "Rectangle",
        "Level",
        { x: 0, y, width: reach, height: thick },
        controlColor,
        thick / 2,
      );

    if (slider)
      addPart(
        "Ellipse",
        "Handle",
        { x: reach - thumb / 2, y: (height - thumb) / 2, width: thumb, height: thumb },
        controlColor,
        0,
      );
  };

  const addField = (
    node: WebSnapshotElementNode,
    parent: Parent | undefined,
    slot: Slot,
  ): Layer => {
    const { style, tagName, inputType = "" } = node;
    const surface = readSurface(node, "Frame");
    const toggle = inputType === "checkbox" || inputType === "radio";
    const drawn = toggle || ["range", "progress", "meter", "color"].includes(inputType);
    const text = (node.inputText ?? "").trim();
    const align = snapshotType(style, catalog).fields.typography?.align;

    const base: Layer = {
      ...readFrame(node, parent, slot, "Frame", false),
      ...surface.fields,
      overflow: drawn ? "visible" : "hidden",
      layout: drawn
        ? freeLayout
        : {
            direction: "row",
            align: tagName === "TEXTAREA" ? "start" : "center",
            justify: justifyFor(align),
            gap: 0,
            ...paddingFields(style),
          },
    };

    const frame: Layer =
      toggle && base.border === undefined && base.fillEnabled !== true
        ? {
            ...base,
            fill: "#ffffff",
            fillEnabled: true,
            border: { width: 1.5, color: "#94a3b8" },
            radius: inputType === "radio" ? Math.round(Math.min(base.width, base.height) / 2) : 4,
          }
        : base;

    add(frame);
    const content = insideBox(node.rect, style, surface.insets);

    if (drawn) {
      addControl(node, frame, content);

      return frame;
    }

    const own = { ...style, whiteSpace: tagName === "TEXTAREA" ? "pre-wrap" : "nowrap" };

    const shown =
      node.inputColor === undefined
        ? own
        : { ...own, color: node.inputColor, webkitTextFillColor: node.inputColor };

    if (text !== "") {
      const letters = (pixels(style.fontSize) ?? 16) * 1.17;
      const context = contextOf(node, frame, surface.insets);

      addText(
        {
          text,
          runs: [],
          style: shown,
          // A list keeps some room of its own beside the padding.
          rect: { ...content, height: lineHeightOf(style, letters) },
          letters,
          lines: tagName === "TEXTAREA" ? 2 : 1,
          cut: false,
        },
        context,
        { ...freeSlot, flows: true },
        {
          widthSizing: {
            mode: tagName === "TEXTAREA" ? "fill" : "hug",
            min: null,
            max: null,
          },
        },
      );
    }

    // The arrow of a list belongs to the browser, unless the page draws its own.
    if (tagName === "SELECT" && node.backgroundAsset === undefined && content.width > 24) {
      const size = 8;

      add({
        ...newLayer(
          fresh(),
          "Path",
          {
            x: frame.width - surface.insets.left - surface.insets.right - size - 6,
            y: (frame.height - surface.insets.top - surface.insets.bottom - size / 2) / 2,
            width: size,
            height: size / 2,
          },
          frame.id,
        ),
        name: "Arrow",
        path: {
          width: size,
          height: size / 2,
          closed: false,
          nodes: [
            { x: 0, y: 0 },
            { x: size / 2, y: size / 2 },
            { x: size, y: 0 },
          ],
        },
        fillEnabled: false,
        border: { width: 1.5, color: importColor(style.color)?.color ?? "#334155" },
        pins: { horizontal: "end", vertical: "center" },
      });
    }

    return frame;
  };

  /** Children of an element that arranges them itself. */
  const addArranged = Effect.fnUntraced(function* (
    node: WebSnapshotElementNode,
    context: Parent,
    flowing: readonly WebSnapshotNode[],
    positioned: readonly WebSnapshotNode[],
    arrangement: Arrangement,
  ) {
    for (const index of arrangement.order) {
      const child = flowing[index];

      if (child === undefined) continue;

      const slot: Slot = {
        flows: arrangement.layout !== undefined,
        grows: arrangement.growing.has(index),
        cell: arrangement.cells.get(index),
      };

      if (child.kind === "text") {
        const [piece] = readParagraph(
          [child],
          child.style,
          context.inner.width > 0 ? insideBox(node.rect, node.style, context.insets) : node.rect,
        ).text;

        if (piece !== undefined) addText(piece, context, slot);
      } else yield* visit(child, context, slot);
    }

    for (const child of byPaintOrder(node, positioned)) yield* visit(child, context, freeSlot);
  });

  /** Children of an element whose text runs in lines and whose blocks follow each other. */
  const addFlowing = Effect.fnUntraced(function* (node: WebSnapshotElementNode, context: Parent) {
    const room = insideBox(node.rect, node.style, context.insets);
    let lines: WebSnapshotNode[] = [];

    const finish = Effect.fnUntraced(function* () {
      const nodes = lines;
      lines = [];

      if (nodes.every(isGap)) return;
      const paragraph = readParagraph(nodes, node.style, room);
      const [text] = paragraph.text;

      if (!paragraph.whole || text === undefined) {
        yield* addPieces(paragraph, context);

        return;
      }

      const wide = text.lines > 1 || text.style.textAlign !== "start";

      addText(
        wide ? { ...text, rect: { ...text.rect, x: room.x, width: room.width } } : text,
        context,
        freeSlot,
      );
    });

    for (const child of byPaintOrder(node, node.children)) {
      if (isInline(child)) {
        lines.push(child);
        continue;
      }

      yield* finish();
      yield* visit(child, context, freeSlot);
    }

    yield* finish();
  });

  const visit: (
    node: WebSnapshotNode,
    parent: Parent | undefined,
    slot: Slot,
  ) => Effect.Effect<void> = Effect.fnUntraced(function* (node, parent, slot) {
    if (full.reached || node.kind === "break" || node.style.display === "none") return;

    if (node.kind === "svg") {
      if (parent !== undefined) yield* addSvg(node, parent, slot);

      return;
    }

    if (node.kind === "text") {
      const [piece] = readParagraph([node], node.style, node.rect).text;

      if (piece !== undefined && parent !== undefined) addText(piece, parent, slot);

      return;
    }

    const { style, rect, tagName, children } = node;

    if (rect.width <= 0 || rect.height <= 0) return;

    if (node.externalImage !== undefined) omissions.add(missingPictures[node.externalImage.reason]);

    if (tagName === "IMG") {
      const surface = readSurface(node, "Rectangle");

      if (!surface.decorated) return;
      const frame = readFrame(node, parent, slot, "Rectangle", false);
      const inner = insideBox(rect, style, surface.insets);
      const padded = inner.width < rect.width - 0.5 && node.image !== undefined;

      if (!padded) {
        add({ ...frame, ...surface.fields });

        return;
      }

      // A picture stays inside the padding, and its background does not.
      const { image: _image, ...around } = node;
      const { image } = node;

      const box: Layer = {
        ...frame,
        ...readSurface(around, "Frame").fields,
        kind: "Frame",
        layout: freeLayout,
        overflow: "hidden",
      };

      const fill =
        image === undefined
          ? undefined
          : decodeImageFill(image, imageFitFromObjectFit(style.objectFit));

      add(box);

      if (fill !== undefined)
        add({
          ...newLayer(
            fresh(),
            "Rectangle",
            {
              ...placeIn(inner, contextOf(node, box, surface.insets)),
              width: inner.width,
              height: inner.height,
            },
            box.id,
          ),
          name: "Picture",
          fill,
        });

      return;
    }

    if (node.inputType !== undefined || ["INPUT", "TEXTAREA", "SELECT"].includes(tagName)) {
      addField(node, parent, slot);

      return;
    }

    const flowing = children.filter(
      (child) =>
        !isGap(child) &&
        child.kind !== "break" &&
        !(child.kind !== "text" && isPositioned(child.style)),
    );

    const positioned = children.filter(
      (child) => child.kind !== "text" && child.kind !== "break" && isPositioned(child.style),
    );

    const arranged = isArranged(style);
    const table = tableTags.has(tagName);

    if (children.every((child) => isGap(child) || child.kind === "break") && !arranged && !table) {
      const circular = isCircularCorners(style, rect.width, rect.height);
      const kind = circular && drawsBox(node) ? "Ellipse" : "Rectangle";
      const surface = readSurface(node, kind);

      if (surface.decorated || slot.flows)
        add({ ...readFrame(node, parent, slot, kind, false), ...surface.fields });

      return;
    }

    const surface = readSurface(node, "Frame");
    const content = insideBox(rect, style, surface.insets);
    const lines = !arranged && children.every(isInline);
    const paragraph = lines ? readParagraph(children, style, content) : undefined;
    const text = paragraph?.whole === true ? paragraph.text[0] : undefined;

    const vertical = !["horizontal-tb", undefined].includes(style.writingMode);

    const padded =
      surface.insets.left + surface.insets.top + surface.insets.right + surface.insets.bottom > 0 ||
      content.width < rect.width - 0.5 ||
      content.height < rect.height - 0.5;

    // Plain text needs no frame around it.
    if (
      text !== undefined &&
      !surface.decorated &&
      !padded &&
      !table &&
      style.clipPath === undefined &&
      style.maskImage === undefined
    ) {
      const layer = readFrame(node, parent, slot, "Text", text.lines === 1);
      const place = verticalPlace(text.rect, rect);
      const slack = rect.height - text.rect.height;

      // The lines reach out of an inline element, and its box only holds the letters.
      const shifted =
        !slot.flows && !vertical && (slack < -1 || (slack > 2.5 && place === undefined));

      add({
        ...layer,
        ...(node.rotation === undefined && !vertical && { width: Math.ceil(layer.width) }),
        ...(shifted && {
          y: round(layer.y + text.rect.y - rect.y),
          height: Math.max(1, text.rect.height),
        }),
        ...textFields(text, rect.width),
        ...surface.textPaint,
        ...(slack > 2.5 && !vertical && place === "center" && { verticalAlign: "middle" as const }),
        ...(slack > 2.5 && !vertical && place === "end" && { verticalAlign: "bottom" as const }),
        ...Struct.pick(surface.fields, ["filters", "blendMode"]),
      });

      return;
    }

    if (text !== undefined && !vertical) {
      const place = verticalPlace(text.rect, content);
      const align = snapshotType(text.style, catalog).fields.typography?.align;

      const justify = justifyFor(align);

      const free = content.width - text.rect.width;

      const expected = content.x + offsetFor(justify, free);

      const straight = text.lines > 1 || Math.abs(text.rect.x - expected) <= 2;

      if (place !== undefined && straight) {
        const frame: Layer = {
          ...readFrame(node, parent, slot, "Frame", Math.abs(free) <= 2),
          ...surface.fields,
          layout: { direction: "row", align: place, justify, gap: 0, ...paddingFields(style) },
          overflow: overflowOf(style),
        };

        add(frame);

        addText(
          text,
          contextOf(node, frame, surface.insets),
          { ...freeSlot, flows: true },
          {
            widthSizing: { mode: text.lines > 1 ? "fill" : "hug", min: null, max: null },
            ...(text.lines > 1 && { width: Math.max(1, content.width) }),
            ...surface.textPaint,
          },
        );

        return;
      }
    }

    const arrangement = arranged
      ? arrange(
          style,
          flowing.map((child) => ({
            rect:
              child.kind === "text"
                ? (readParagraph([child], child.style, content).text[0]?.rect ?? child.rect)
                : child.rect,
            style: child.kind === "text" ? undefined : child.style,
          })),
          content,
        )
      : undefined;

    if (arranged && arrangement?.layout === undefined && flowing.length > 0)
      omissions.add("some automatic layouts");

    const frame: Layer = {
      ...readFrame(node, parent, slot, "Frame", arrangement?.snug === true),
      ...surface.fields,
      layout: arrangement?.layout ?? freeLayout,
      overflow: overflowOf(style),
    };

    add(frame);
    const context = contextOf(node, frame, surface.insets);

    if (arrangement !== undefined)
      yield* addArranged(node, context, flowing, positioned, arrangement);
    else if (paragraph !== undefined && text === undefined) yield* addPieces(paragraph, context);
    else yield* addFlowing(node, context);
  });

  /** Color behind everything that a page or a picked element leaves transparent. */
  const withBackdrop = (root: Layer): Layer => {
    const backdrop = importColor(
      (doc.mode === "element" ? doc.backdropColor : doc.htmlBackgroundColor) ?? "",
    );

    if (root.fillEnabled === true || !isOpaqueOrVisibleSolid(backdrop)) return root;

    if (doc.mode === "element" && backdrop.color === "#ffffff") return root;

    return {
      ...root,
      fill: backdrop.color,
      fillEnabled: true,
      ...(backdrop.opacity < 1 && { fillOpacity: backdrop.opacity }),
    };
  };

  const { body } = doc;
  const width = Math.max(1, round(doc.viewportWidth));
  const height = Math.max(1, round(doc.contentHeight));

  if (doc.mode === "element") {
    yield* visit(body, undefined, freeSlot);
    const [root] = layers;

    if (root !== undefined) {
      const filled = withBackdrop({
        ...root,
        fillEnabled: root.kind === "Frame" && root.fillEnabled === true,
      });

      if (root.kind === "Frame") layers[0] = filled;
      else if (
        filled.fillEnabled === true &&
        (root.kind === "Text" || root.fillEnabled === false)
      ) {
        const frame: Layer = {
          ...newLayer(fresh(), "Frame", Struct.pick(root, ["x", "y", "width", "height"])),
          name: root.name,
          fill: filled.fill,
          overflow: "visible",
          layout: freeLayout,
        };

        layers[0] = { ...root, parent: frame.id, x: 0, y: 0 };
        layers.unshift(frame);
      }
    }
  } else {
    const whole = { x: 0, y: 0, width, height };
    const surface = readSurface({ ...body, rect: whole }, "Frame");
    const page = importGradient(doc.htmlBackgroundImage, whole);

    const flowing = body.children.filter(
      (child) =>
        !isGap(child) &&
        child.kind !== "break" &&
        !(child.kind !== "text" && isPositioned(child.style)),
    );

    const positioned = body.children.filter(
      (child) => child.kind !== "text" && child.kind !== "break" && isPositioned(child.style),
    );

    const arrangement = isArranged(body.style)
      ? arrange(
          body.style,
          flowing.map((child) => ({
            rect: child.rect,
            style: child.kind === "text" ? undefined : child.style,
          })),
          insideBox(body.rect, body.style, surface.insets),
        )
      : undefined;

    const layout =
      Math.abs(body.rect.x) <= 0.5 &&
      Math.abs(body.rect.y) <= 0.5 &&
      Math.abs(body.rect.width - width) <= 0.5
        ? arrangement?.layout
        : undefined;

    const root = withBackdrop({
      ...newLayer(fresh(), "Frame", {
        x: round(options.origin.x),
        y: round(options.origin.y),
        width,
        height,
      }),
      ...surface.fields,
      name:
        [options.name, doc.title].find((name = "") => name.trim() !== "")?.trim() ?? "Web snapshot",
      layout: layout ?? freeLayout,
      overflow: overflowOf(body.style) === "scroll" ? "scroll" : "hidden",
      ...(surface.fields.fillEnabled === false &&
        page !== undefined && { fill: page, fillEnabled: true }),
    });

    const painted: Layer =
      root.fillEnabled === true ? root : { ...root, fill: "#ffffff", fillEnabled: true };

    add(painted);

    const context: Parent = {
      layer: painted,
      rect: whole,
      insets: surface.insets,
      style: body.style,
      inner: insideBox(whole, body.style, surface.insets),
    };

    const node = { ...body, rect: whole };

    if (arrangement !== undefined)
      yield* addArranged(
        node,
        context,
        flowing,
        positioned,
        layout === undefined ? { ...arrangement, layout: undefined } : arrangement,
      );
    else
      yield* addFlowing(
        { ...node, rect: { ...body.rect, height: Math.max(body.rect.height, 1) } },
        context,
      );
  }

  if (!Arr.isArrayNonEmpty(layers))
    return yield* new SnapshotImportError({ reason: "No supported web snapshot layers found." });

  return {
    layers,
    root: layers[0].id,
    omissions: Array.from(omissions),
    ...(doc.copied !== undefined && { copied: doc.copied }),
  } satisfies SnapshotImportResult;
});
