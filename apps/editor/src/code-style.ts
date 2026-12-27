import { Predicate } from "effect";
import {
  automaticLineHeight,
  axis,
  borderInsets,
  expandedCorners,
  flowAxis,
  formatFilterCss,
  formatPercent,
  formatSignedPercent,
  hasStack,
  imageStyle,
  isGradient,
  isHollow,
  isShaderFill,
  orderedFills,
  otherStyleReactKey,
  parentContentBox,
  primaryIndex,
  radiusStyle,
  stretchShares,
  textWrapCss,
  typographyOf,
  underlineCss,
  verticalAlignCss,
  visibleStroke,
  type Border,
  type BorderEdge,
  type FillPaint,
  type Layer,
  type ShaderSurface,
  type TextRun,
  type Typography,
} from "@draftroom/core";
import { borderOverlay, innerMinHeight } from "./borders.ts";
import {
  exportGradientCss,
  exportLayerFilterCss,
  exportOutlineCss,
  exportShadowCss,
  exportTokenColor,
  formatExportColor,
} from "./code-color.ts";
import {
  encodeArbitrary,
  formatPxNumber,
  twArbitrary,
  twBorderWidth,
  twColor,
  twFontFamily,
  twFontSizeAndLineHeight,
  twFontWeight,
  twLength,
  twOpacity,
  twPadding,
  twRadius,
  twSize,
} from "./code-tailwind.ts";
import {
  clipsBaseline,
  fillMinimum,
  needsFittedWidth,
  needsStacking,
  showsClampedLines,
} from "./code-fit.ts";
import { paddingBox, type Scene } from "./geometry.ts";
import { cssFontFamily } from "./typography.ts";

/** One key/value entry in a React inline `style` object. */
export type StyleEntry = readonly [string, string | number];

/** Serialized element presentation in either React CSS or Tailwind v4 mode. */
export type ElementPresentation = {
  readonly className?: string;
  readonly style?: readonly StyleEntry[];
};

/** Complete presentation for a layer and any internal content, text, or border overlay elements. */
export type LayerPresentation = {
  readonly outer: ElementPresentation;
  readonly content?: ElementPresentation;
  readonly innerText?: ElementPresentation;
  readonly overlay?: ElementPresentation;
};

const gridFlowClasses: ReadonlyMap<string, string> = new Map([
  ["column", "grid-flow-col"],
  ["row dense", "grid-flow-dense"],
  ["column dense", "grid-flow-col-dense"],
]);

const autoColsClasses: ReadonlyMap<string, string> = new Map([
  ["min-content", "auto-cols-min"],
  ["max-content", "auto-cols-max"],
  ["minmax(0, 1fr)", "auto-cols-fr"],
]);

const autoRowsClasses: ReadonlyMap<string, string> = new Map([
  ["min-content", "auto-rows-min"],
  ["max-content", "auto-rows-max"],
  ["minmax(0, 1fr)", "auto-rows-fr"],
]);

const alignItemsClasses: ReadonlyMap<string, string> = new Map([
  ["start", "items-start"],
  ["center", "items-center"],
  ["end", "items-end"],
  ["baseline", "items-baseline"],
  ["first baseline", "items-baseline"],
  ["last baseline", "items-baseline-last"],
]);

const justifyContentClasses: ReadonlyMap<string, string> = new Map([
  ["start", "justify-start"],
  ["center", "justify-center"],
  ["end", "justify-end"],
  ["space-between", "justify-between"],
  ["space-around", "justify-around"],
  ["space-evenly", "justify-evenly"],
  ["stretch", "justify-stretch"],
]);

const alignContentClasses: ReadonlyMap<string, string> = new Map([
  ["start", "content-start"],
  ["center", "content-center"],
  ["end", "content-end"],
  ["space-between", "content-between"],
  ["space-around", "content-around"],
  ["space-evenly", "content-evenly"],
  ["stretch", "content-stretch"],
]);

/** Context computed for one layer inside a serialized export subtree. */
export type LayerStyleContext = {
  readonly scene: Scene;
  readonly parent: Layer | undefined;
  readonly isRoot: boolean;
  readonly subtreeHasText: boolean;
  readonly hasPositionedChild: boolean;
  readonly liveShader: boolean;
  readonly shader: ShaderSurface;
};

const EPSILON = 1e-6;

function pxString(value: number): string {
  return formatPxNumber(value) + "px";
}

function cleanNumber(value: number): number {
  const rounded = Number(value.toFixed(4));

  return Object.is(rounded, -0) ? 0 : rounded;
}

function exportFontStack(family: Typography["family"]): string {
  if (family === "Inter Variable") return '"Inter Variable", system-ui';

  return cssFontFamily(family);
}

/** True when text content needs `white-space: pre-wrap` to keep line breaks or spaces intact. */
function textNeedsPreWrap(text: string): boolean {
  return /\n|\t|^ | $| {2}/.test(text);
}

/**
 * Chrome looks for the previous letter outside a positioned element, so its first word would stay
 * lowercase after another label. A block inside the element ends that search.
 */
function startsMidWord(text: string, { transform }: Typography): boolean {
  return transform === "capitalize" && /^\s*\p{Ll}/u.test(text);
}

function resolveLineHeight(type: Typography, fontSize: number): string {
  if (type.lineHeight === "auto") return pxString(automaticLineHeight(fontSize));

  return type.lineHeight;
}

function resolveLetterSpacing(raw: string): string | undefined {
  const amount = Number.parseFloat(raw);

  if (!Number.isFinite(amount) || Math.abs(amount) < EPSILON) return undefined;

  if (raw.endsWith("%")) return String(cleanNumber(amount / 100)) + "em";

  return pxString(amount);
}

function formatVariationSettings(style: Typography): string | undefined {
  if (style.axes === undefined) return undefined;

  const entries = Object.entries(style.axes)
    .filter(([tag]) => tag !== "wght" && !(tag === "opsz" && style.opticalSizing !== "none"))
    .toSorted(([a], [b]) => a.localeCompare(b));

  if (entries.length === 0) return undefined;

  return entries.map(([tag, value]) => '"' + tag + '" ' + String(cleanNumber(value))).join(", ");
}

function formatFeatureSettings(style: Typography): string | undefined {
  if (style.features === undefined) return undefined;
  const entries = Object.entries(style.features).toSorted(([a], [b]) => a.localeCompare(b));

  if (entries.length === 0) return undefined;

  return entries.map(([tag, value]) => '"' + tag + '" ' + String(value)).join(", ");
}

function isSameEdge(a: BorderEdge, b: BorderEdge): boolean {
  return (
    a.width === b.width &&
    (a.style ?? "solid") === (b.style ?? "solid") &&
    a.color === b.color &&
    (a.opacity ?? 1) === (b.opacity ?? 1)
  );
}

function formatBorderEdge(edge: BorderEdge): string {
  return (
    formatPxNumber(edge.width) +
    "px " +
    (edge.style ?? "solid") +
    " " +
    formatExportColor(edge.color, edge.opacity ?? 1)
  );
}

function exportPaintSurface(
  row: FillPaint,
  shader: ShaderSurface,
  size: { readonly width: number; readonly height: number },
  tokenCss?: string,
) {
  if (Predicate.isString(row.fill)) {
    const ink = tokenCss ?? formatExportColor(row.fill, row.fillOpacity);

    return {
      backgroundImage: "linear-gradient(" + ink + ", " + ink + ")",
      backgroundSize: "auto",
      backgroundOrigin: "border-box",
    };
  }

  if (isGradient(row.fill)) {
    return {
      backgroundImage: exportGradientCss(row.fill, row.fillOpacity),
      backgroundSize: "auto",
      backgroundOrigin: "padding-box",
    };
  }

  if (isShaderFill(row.fill)) return shader(row.fill, size, row.fillOpacity);

  return imageStyle(row.fill, row.fillOpacity);
}

function exportStackSurface(node: Layer, shader: ShaderSurface) {
  const rows = orderedFills(node);
  const primary = primaryIndex(node);

  const tokenCss =
    node.fillToken !== undefined && Predicate.isString(node.fill)
      ? exportTokenColor(node.fill, node.fillToken, node.fillOpacity ?? 1)
      : undefined;

  const surfaces = rows.flatMap((row, index) =>
    row.fillEnabled
      ? [
          exportPaintSurface(
            row,
            shader,
            { width: node.width, height: node.height },
            index === primary ? tokenCss : undefined,
          ),
        ]
      : [],
  );

  if (surfaces.length === 0) return undefined;

  return {
    backgroundImage: surfaces.map((item) => item.backgroundImage).join(", "),
    backgroundSize: surfaces.map((item) => item.backgroundSize).join(", "),
    backgroundOrigin: surfaces.map((item) => item.backgroundOrigin).join(", "),
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
  };
}

/** True when omitting `align-items: start` could cause a flow child to stretch differently. */
function needsExplicitAlignStart(scene: Scene, node: Layer): boolean {
  const direction = axis(node);

  if (direction === undefined) return false;

  const children = (scene.children.get(node.id) ?? []).filter(
    (child) => !child.hidden && child.pins == null,
  );

  if (children.length === 0) return false;
  const isGrid = node.layout?.direction === "grid";
  const crossSizing = direction === "row" ? "heightSizing" : "widthSizing";

  // If the container itself hugs on the cross axis and has only one child with no min bound,
  // stretching matches the child's intrinsic cross size.
  if (
    !isGrid &&
    children.length === 1 &&
    node[crossSizing]?.mode === "hug" &&
    node[crossSizing].min == null
  )
    return false;

  return children.some((child) => {
    const mode = child[crossSizing]?.mode ?? "fixed";

    return mode === "hug" && (child.kind === "Text" || axis(child) !== undefined);
  });
}

function addPaddingReact(
  map: Map<string, string | number>,
  top: number,
  right: number,
  bottom: number,
  left: number,
) {
  if (top === 0 && right === 0 && bottom === 0 && left === 0) return;

  if (top === right && right === bottom && bottom === left) {
    map.set("padding", pxString(top));

    return;
  }

  if (top === bottom && left === right) {
    if (top === 0) map.set("paddingInline", pxString(left));
    else if (left === 0) map.set("paddingBlock", pxString(top));
    else map.set("padding", pxString(top) + " " + pxString(left));

    return;
  }

  const nonZero = [
    ["paddingTop", top],
    ["paddingRight", right],
    ["paddingBottom", bottom],
    ["paddingLeft", left],
  ].filter((entry): entry is [string, number] => entry[1] !== 0);

  if (nonZero.length === 1 && nonZero[0] !== undefined) {
    map.set(nonZero[0][0], pxString(nonZero[0][1]));

    return;
  }

  if (left === right) {
    map.set("padding", [pxString(top), pxString(right), pxString(bottom)].join(" "));

    return;
  }

  map.set("padding", [pxString(top), pxString(right), pxString(bottom), pxString(left)].join(" "));
}

function addInsideBorderReact(map: Map<string, string | number>, border: Border) {
  if (!border.sides) {
    map.set("border", formatBorderEdge(border));

    return;
  }

  const sides: readonly (readonly [string, BorderEdge])[] = [
    ["Top", border],
    ["Right", border.sides.right],
    ["Bottom", border.sides.bottom],
    ["Left", border.sides.left],
  ];

  const active = sides.filter(([, edge]) => edge.width > 0);

  if (active.length === 0) return;

  if (active.length === 4 && active.every(([, edge]) => isSameEdge(edge, border))) {
    map.set("border", formatBorderEdge(border));

    return;
  }

  for (const [side, edge] of active) {
    map.set("border" + side + "Color", formatExportColor(edge.color, edge.opacity ?? 1));
    map.set("border" + side + "Style", edge.style ?? "solid");
    map.set("border" + side + "Width", pxString(edge.width));
  }
}

function addInsideBorderTailwind(classes: string[], border: Border) {
  const top: BorderEdge = border;
  const right = border.sides?.right ?? border;
  const bottom = border.sides?.bottom ?? border;
  const left = border.sides?.left ?? border;

  const entries: readonly (readonly [string, string, BorderEdge])[] = [
    ["t", "top", top],
    ["r", "right", right],
    ["b", "bottom", bottom],
    ["l", "left", left],
  ];

  const active = entries.filter(([, , edge]) => edge.width > 0);

  if (active.length === 0) return;

  if (active.length === 4 && active.every(([, , edge]) => isSameEdge(edge, top))) {
    classes.push(twBorderWidth("border", top.width));
    const style = top.style ?? "solid";

    if (style !== "solid") classes.push("border-" + style);
    classes.push(twColor("border", formatExportColor(top.color, top.opacity ?? 1), false));

    return;
  }

  const sharedStyle = active.every(
    ([, , edge]) => (edge.style ?? "solid") === (active[0]?.[2].style ?? "solid"),
  )
    ? (active[0]?.[2].style ?? "solid")
    : undefined;

  for (const [short, long, edge] of active) {
    classes.push(twBorderWidth("border-" + short, edge.width));
    const style = edge.style ?? "solid";

    if (style !== "solid" && sharedStyle === undefined) {
      classes.push("[border-" + long + "-style:" + style + "]");
    }

    classes.push(
      twColor("border-" + short, formatExportColor(edge.color, edge.opacity ?? 1), false),
    );
  }

  if (sharedStyle !== undefined && sharedStyle !== "solid") {
    classes.push("border-" + sharedStyle);
  }
}

function addOverflow(
  node: Layer,
  scene: Scene,
  styleMode: "inline" | "tailwind",
  react: Map<string, string | number>,
  classes: string[],
) {
  if (node.overflow === "visible") return;
  const clip = clipsBaseline(scene, node) ? "hidden" : "clip";
  const overflow = node.overflow === "scroll" ? "auto" : clip;

  if (styleMode === "tailwind") classes.push("overflow-" + overflow);
  else react.set("overflow", overflow);
}

function addFrameLayout(
  node: Layer,
  scene: Scene,
  styleMode: "inline" | "tailwind",
  react: Map<string, string | number>,
  classes: string[],
) {
  const direction = axis(node);
  const layout = node.layout;

  if (layout?.direction === "grid") {
    const { grid } = layout;

    if (styleMode === "tailwind") classes.push("grid");
    else react.set("display", "grid");

    addOverflow(node, scene, styleMode, react, classes);

    if (grid.columns !== "none") {
      if (styleMode === "tailwind") {
        const repeat = /^repeat\((\d+),\s*minmax\(0(?:px)?,\s*1fr\)\)$/.exec(grid.columns.trim());
        classes.push(
          repeat?.[1] !== undefined
            ? "grid-cols-" + repeat[1]
            : "grid-cols-[" + encodeArbitrary(grid.columns) + "]",
        );
      } else react.set("gridTemplateColumns", grid.columns);
    }

    if (grid.rows !== "none") {
      if (styleMode === "tailwind") {
        const repeat = /^repeat\((\d+),\s*minmax\(0(?:px)?,\s*1fr\)\)$/.exec(grid.rows.trim());
        classes.push(
          repeat?.[1] !== undefined
            ? "grid-rows-" + repeat[1]
            : "grid-rows-[" + encodeArbitrary(grid.rows) + "]",
        );
      } else react.set("gridTemplateRows", grid.rows);
    }

    if (grid.autoFlow !== "row") {
      if (styleMode === "tailwind") {
        classes.push(
          gridFlowClasses.get(grid.autoFlow) ?? twArbitrary("grid-auto-flow", grid.autoFlow),
        );
      } else react.set("gridAutoFlow", grid.autoFlow);
    }

    if (grid.autoColumns !== undefined && grid.autoColumns !== "auto") {
      if (styleMode === "tailwind") {
        classes.push(
          autoColsClasses.get(grid.autoColumns) ??
            "auto-cols-[" + encodeArbitrary(grid.autoColumns) + "]",
        );
      } else react.set("gridAutoColumns", grid.autoColumns);
    }

    if (grid.autoRows !== undefined && grid.autoRows !== "auto") {
      if (styleMode === "tailwind") {
        classes.push(
          autoRowsClasses.get(grid.autoRows) ??
            "auto-rows-[" + encodeArbitrary(grid.autoRows) + "]",
        );
      } else react.set("gridAutoRows", grid.autoRows);
    }

    addAlignItems(layout.align, scene, node, styleMode, react, classes);

    const packCols = grid.packColumns ?? "stretch";

    if (packCols !== "stretch") addJustifyContent(packCols, styleMode, react, classes);

    const packRows = grid.packRows ?? "stretch";

    if (packRows !== "stretch") addAlignContent(packRows, styleMode, react, classes);

    addGap(grid.rowGap, layout.gap, styleMode, react, classes);
    const sides = layout.paddingSides;
    const top = layout.padding;
    const right = sides?.right ?? top;
    const bottom = sides?.bottom ?? top;
    const left = sides?.left ?? top;

    if (styleMode === "tailwind") classes.push(...twPadding(top, right, bottom, left));
    else addPaddingReact(react, top, right, bottom, left);

    return;
  }

  if (direction !== undefined && layout !== undefined) {
    if (styleMode === "tailwind") {
      classes.push("flex");

      if (direction === "column") classes.push("flex-col");
    } else {
      react.set("display", "flex");

      if (direction === "column") react.set("flexDirection", "column");
    }

    addOverflow(node, scene, styleMode, react, classes);

    const wrap = layout.wrap?.enabled === true ? layout.wrap : undefined;

    if (wrap !== undefined) {
      if (styleMode === "tailwind") classes.push("flex-wrap");
      else react.set("flexWrap", "wrap");

      if (wrap.align !== "stretch") addAlignContent(wrap.align, styleMode, react, classes);
    }

    addAlignItems(layout.align, scene, node, styleMode, react, classes);

    if (layout.justify !== "start") addJustifyContent(layout.justify, styleMode, react, classes);

    if (wrap !== undefined) {
      const rowGap = direction === "row" ? wrap.gap : layout.gap;
      const colGap = direction === "row" ? layout.gap : wrap.gap;
      addGap(rowGap, colGap, styleMode, react, classes);
    } else if (layout.gap !== 0) {
      if (styleMode === "tailwind") classes.push(twLength("gap", layout.gap));
      else react.set("gap", layout.gap);
    }

    const sides = layout.paddingSides;
    const top = layout.padding;
    const right = sides?.right ?? top;
    const bottom = sides?.bottom ?? top;
    const left = sides?.left ?? top;

    if (styleMode === "tailwind") classes.push(...twPadding(top, right, bottom, left));
    else addPaddingReact(react, top, right, bottom, left);

    return;
  }

  // Free frame
  addOverflow(node, scene, styleMode, react, classes);
}

function addAlignItems(
  align: string,
  scene: Scene,
  node: Layer,
  styleMode: "inline" | "tailwind",
  react: Map<string, string | number>,
  classes: string[],
) {
  if (align === "start" && !needsExplicitAlignStart(scene, node)) return;

  if (styleMode === "tailwind") {
    classes.push(alignItemsClasses.get(align) ?? twArbitrary("align-items", align));
  } else {
    react.set("alignItems", align);
  }
}

function addJustifyContent(
  justify: string,
  styleMode: "inline" | "tailwind",
  react: Map<string, string | number>,
  classes: string[],
) {
  if (styleMode === "tailwind") {
    classes.push(justifyContentClasses.get(justify) ?? twArbitrary("justify-content", justify));
  } else {
    react.set("justifyContent", justify);
  }
}

function addAlignContent(
  alignContent: string,
  styleMode: "inline" | "tailwind",
  react: Map<string, string | number>,
  classes: string[],
) {
  if (styleMode === "tailwind") {
    classes.push(
      alignContentClasses.get(alignContent) ?? twArbitrary("align-content", alignContent),
    );
  } else {
    react.set("alignContent", alignContent);
  }
}

function addGap(
  rowGap: number,
  colGap: number,
  styleMode: "inline" | "tailwind",
  react: Map<string, string | number>,
  classes: string[],
) {
  if (rowGap === 0 && colGap === 0) return;

  if (rowGap === colGap) {
    if (styleMode === "tailwind") classes.push(twLength("gap", rowGap));
    else react.set("gap", rowGap);

    return;
  }

  if (styleMode === "tailwind") {
    if (rowGap !== 0) classes.push(twLength("gap-y", rowGap));

    if (colGap !== 0) classes.push(twLength("gap-x", colGap));
  } else {
    if (rowGap !== 0) react.set("rowGap", rowGap);

    if (colGap !== 0) react.set("columnGap", colGap);
  }
}

function addOtherStyles(
  node: Layer,
  styleMode: "inline" | "tailwind",
  react: Map<string, string | number>,
  classes: string[],
) {
  if (node.otherStyles === undefined) return;

  for (const [property, value] of Object.entries(node.otherStyles)) {
    // The canvas wraps text by its own field, which wins over this one.
    if (property === "text-wrap" && value === "nowrap") continue;

    if (styleMode === "tailwind") {
      classes.push(twArbitrary(property, value));
    } else {
      react.set(otherStyleReactKey(property), value);
    }
  }
}

function sortEntries(map: Map<string, string | number>): readonly StyleEntry[] | undefined {
  if (map.size === 0) return undefined;

  return Array.from(map.entries()).toSorted(
    ([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b),
  );
}

/** Build the complete outer, optional inner content, optional inner text, and optional border overlay styles for a layer. */
export function buildLayerPresentation(
  node: Layer,
  context: LayerStyleContext,
  styleMode: "inline" | "tailwind",
): LayerPresentation {
  const { scene, parent, isRoot, subtreeHasText, hasPositionedChild, liveShader, shader } = context;
  const react = new Map<string, string | number>();
  const twStyle = new Map<string, string | number>();
  const classes: string[] = [];

  const isPath = node.path !== undefined;
  const isText = node.kind === "Text";
  const isFrame = node.kind === "Frame";
  const hollow = isHollow(node, scene.children.get(node.id));
  const edge = borderOverlay(node);

  // Root text-rendering hints when text exists inside a non-text root container.
  // Omit `font-synthesis: none` so fallback glyphs without native italic/bold match the canvas.
  if (isRoot && !isText && !isPath && subtreeHasText) {
    if (styleMode === "tailwind") {
      classes.push("wrap-anywhere", "antialiased");
    } else {
      react.set("MozOsxFontSmoothing", "grayscale");
      react.set("overflowWrap", "anywhere");
      react.set("WebkitFontSmoothing", "antialiased");
    }
  }

  // `boxSizing: 'border-box'` on React divs (Tailwind relies on Preflight; `<svg>` omits it).
  if (styleMode === "inline" && !isPath) {
    react.set("boxSizing", "border-box");
  }

  // Placement & sizing
  const flow = isRoot ? undefined : flowAxis(parent, node);
  const isFreeChild = !isRoot && flow === undefined;
  const isGridChild = flow !== undefined && parent?.layout?.direction === "grid";
  const isStackChild = flow !== undefined && !isGridChild;
  const placed = isRoot || parent === undefined ? undefined : { scene, parent, node };

  const needsRelative =
    !isFreeChild &&
    (hasPositionedChild ||
      edge !== undefined ||
      liveShader ||
      (placed !== undefined && needsStacking(placed)));

  const inner = isFreeChild && parent !== undefined ? parentContentBox(parent, false) : undefined;

  const sharesX =
    inner !== undefined && node.pins?.horizontal === "scale"
      ? stretchShares(node, "horizontal", inner.width)
      : undefined;

  const sharesY =
    inner !== undefined && node.pins?.vertical === "scale"
      ? stretchShares(node, "vertical", inner.height)
      : undefined;

  if (isFreeChild) {
    const insets = [
      ...(sharesX === undefined
        ? [["left", node.x] as const]
        : [
            ["left", formatSignedPercent(sharesX.start)] as const,
            ["right", formatSignedPercent(sharesX.end)] as const,
          ]),
      ...(sharesY === undefined
        ? [["top", node.y] as const]
        : [
            ["top", formatSignedPercent(sharesY.start)] as const,
            ["bottom", formatSignedPercent(sharesY.end)] as const,
          ]),
    ];

    if (styleMode === "tailwind") {
      classes.push("absolute", ...insets.map(([side, inset]) => twLength(side, inset)));

      if (node.pins != null && axis(parent) !== undefined) classes.push("z-1");
    } else {
      react.set("position", "absolute");

      for (const [side, inset] of insets) react.set(side, inset);

      if (node.pins != null && axis(parent) !== undefined) react.set("zIndex", 1);
    }
  } else if (needsRelative) {
    if (styleMode === "tailwind") classes.push("relative");
    else react.set("position", "relative");
  }

  const intrinsic = isText || (axis(node) !== undefined && !hollow);
  const fitted = intrinsic && node.widthSizing?.mode === "hug";

  const fittedWidth =
    isText || (fitted && placed !== undefined && needsFittedWidth(placed))
      ? "max-content"
      : undefined;

  const fillX = !isRoot && node.widthSizing?.mode === "fill";
  const fillY = !isRoot && node.heightSizing?.mode === "fill";
  const grow = isStackChild && (flow === "row" ? fillX : fillY);
  const stretch = isStackChild && (flow === "row" ? fillY : fillX);

  let widthVal: number | string | undefined;
  let heightVal: number | string | undefined;

  if (isStackChild) {
    if (grow) {
      if (styleMode === "tailwind") classes.push("flex-1");
      else react.set("flex", 1);
    } else {
      if (styleMode === "tailwind") classes.push("shrink-0");
      else react.set("flexShrink", 0);
    }

    if (stretch) {
      if (styleMode === "tailwind") classes.push("self-stretch");
      else react.set("alignSelf", "stretch");
    }

    if (!fillX) {
      widthVal = fitted ? fittedWidth : node.width;
    }

    if (!fillY) {
      if (intrinsic && node.heightSizing?.mode === "hug") heightVal = undefined;
      else heightVal = node.height;
    }
  } else if (isGridChild) {
    if (node.gridCell?.column !== undefined && node.gridCell.column !== "auto") {
      if (styleMode === "tailwind")
        classes.push("col-[" + encodeArbitrary(node.gridCell.column) + "]");
      else react.set("gridColumn", node.gridCell.column);
    }

    if (node.gridCell?.row !== undefined && node.gridCell.row !== "auto") {
      if (styleMode === "tailwind")
        classes.push("row-[" + encodeArbitrary(node.gridCell.row) + "]");
      else react.set("gridRow", node.gridCell.row);
    }

    if (fillX) {
      if (styleMode === "tailwind") classes.push("justify-self-stretch");
      else react.set("justifySelf", "stretch");
    } else widthVal = fitted ? fittedWidth : node.width;

    if (fillY) {
      if (styleMode === "tailwind") classes.push("self-stretch");
      else react.set("alignSelf", "stretch");
    } else if (!(intrinsic && node.heightSizing?.mode === "hug")) {
      heightVal = node.height;
    }
  } else {
    // Root or free child
    if (fillX) widthVal = "100%";
    else widthVal = fitted ? fittedWidth : node.width;

    if (fillY) heightVal = "100%";
    else if (intrinsic && node.heightSizing?.mode === "hug") heightVal = undefined;
    else heightVal = node.height;
  }

  if (!isRoot && node.widthSizing?.mode === "relative")
    widthVal = formatPercent(node.widthSizing.percent);

  if (!isRoot && node.heightSizing?.mode === "relative")
    heightVal = formatPercent(node.heightSizing.percent);

  // Two insets size a box, but a browser gives a drawing between them its own size.
  if (sharesX !== undefined)
    widthVal = isPath ? formatPercent(100 - sharesX.start - sharesX.end) : undefined;

  if (sharesY !== undefined)
    heightVal = isPath ? formatPercent(100 - sharesY.start - sharesY.end) : undefined;

  if (styleMode === "tailwind") {
    classes.push(...twSize(widthVal, heightVal));
  } else {
    if (widthVal !== undefined)
      react.set("width", Predicate.isNumber(widthVal) ? pxString(widthVal) : widthVal);

    if (heightVal !== undefined)
      react.set("height", Predicate.isNumber(heightVal) ? pxString(heightVal) : heightVal);
  }

  // A browser keeps flex and grid items at least as large as their content. The canvas does not.
  for (const side of ["width", "height"] as const) {
    const least = placed === undefined ? undefined : fillMinimum(placed, side);

    if (least === undefined) continue;

    if (styleMode === "tailwind")
      classes.push(twLength(side === "width" ? "min-w" : "min-h", least));
    else react.set(side === "width" ? "minWidth" : "minHeight", least);
  }

  // Explicit min/max constraints only (omit synthetic 1px defaults)
  if (node.widthSizing?.min != null) {
    if (styleMode === "tailwind") classes.push(twLength("min-w", node.widthSizing.min));
    else react.set("minWidth", pxString(node.widthSizing.min));
  }

  if (node.widthSizing?.max != null) {
    if (styleMode === "tailwind") classes.push(twLength("max-w", node.widthSizing.max));
    else react.set("maxWidth", pxString(node.widthSizing.max));
  }

  if (node.heightSizing?.min != null) {
    if (styleMode === "tailwind") classes.push(twLength("min-h", node.heightSizing.min));
    else react.set("minHeight", pxString(node.heightSizing.min));
  }

  if (node.heightSizing?.max != null) {
    if (styleMode === "tailwind") classes.push(twLength("max-h", node.heightSizing.max));
    else react.set("maxHeight", pxString(node.heightSizing.max));
  }

  // Frame layout (directly on outer unless centered/outside border overlay wraps contents)
  let contentPresentation: ElementPresentation | undefined;

  if (isFrame && !isPath) {
    if (edge === undefined) {
      addFrameLayout(node, scene, styleMode, react, classes);
    } else {
      const contentReact = new Map<string, string | number>();
      const contentClasses: string[] = [];

      if (styleMode === "inline") contentReact.set("boxSizing", "border-box");

      if (styleMode === "tailwind") {
        contentClasses.push("relative", "[border-radius:inherit]");

        if (node.heightSizing?.mode !== "hug") contentClasses.push("h-full");
      } else {
        contentReact.set("position", "relative");
        contentReact.set("borderRadius", "inherit");

        if (node.heightSizing?.mode !== "hug") contentReact.set("height", "100%");
      }

      const innerMin = innerMinHeight(node);

      if (innerMin !== undefined) {
        if (styleMode === "tailwind") contentClasses.push(twLength("min-h", innerMin));
        else contentReact.set("minHeight", pxString(innerMin));
      }

      addFrameLayout(node, scene, styleMode, contentReact, contentClasses);
      const sortedContent = sortEntries(contentReact);
      contentPresentation = {
        ...(contentClasses.length > 0 && { className: contentClasses.join(" ") }),
        ...(sortedContent !== undefined && { style: sortedContent }),
      };
    }
  }

  // Transform: omit rotate 0 & unflipped; rotation alone uses `rotate`, flips use `transform`.
  const flipX = node.flipX === true;
  const flipY = node.flipY === true;
  const rotated = Math.abs(node.rotation) >= EPSILON;

  if (flipX || flipY) {
    const scale = "scale(" + (flipX ? "-1" : "1") + ", " + (flipY ? "-1" : "1") + ")";
    const value = rotated ? "rotate(" + formatPxNumber(node.rotation) + "deg) " + scale : scale;

    if (styleMode === "tailwind") twStyle.set("transform", value);
    else react.set("transform", value);
  } else if (rotated) {
    const deg = formatPxNumber(node.rotation) + "deg";

    if (styleMode === "tailwind") twStyle.set("rotate", deg);
    else react.set("rotate", deg);
  }

  // Opacity (omit 1)
  if (Math.abs(node.opacity - 1) >= EPSILON) {
    if (styleMode === "tailwind") {
      const op = twOpacity(node.opacity);

      if (op !== undefined) classes.push(op);
    } else {
      react.set("opacity", cleanNumber(node.opacity));
    }
  }

  // Filters & backdrop filters
  const filterCss = exportLayerFilterCss(node);

  if (filterCss !== undefined) {
    if (styleMode === "tailwind") classes.push("filter-[" + encodeArbitrary(filterCss) + "]");
    else react.set("filter", filterCss);
  }

  const backdrop = formatFilterCss(node.filters, "backdrop");

  if (backdrop !== undefined) {
    if (styleMode === "tailwind")
      classes.push("backdrop-filter-[" + encodeArbitrary(backdrop) + "]");
    else {
      react.set("backdropFilter", backdrop);
      react.set("WebkitBackdropFilter", backdrop);
    }
  }

  // Blend mode (omit normal)
  if (node.blendMode !== undefined && node.blendMode !== "normal") {
    if (styleMode === "tailwind") classes.push("mix-blend-" + node.blendMode);
    else react.set("mixBlendMode", node.blendMode);
  }

  // Outline
  const outline = exportOutlineCss(node.outline);

  if (outline.outline !== undefined) {
    if (styleMode === "tailwind") classes.push(twArbitrary("outline", outline.outline));
    else react.set("outline", outline.outline);
  }

  if (outline.outlineOffset !== undefined) {
    if (styleMode === "tailwind") {
      const px = Number.parseFloat(outline.outlineOffset);
      classes.push(
        Number.isInteger(px) && px >= 0
          ? "outline-offset-" + String(px)
          : "outline-offset-[" + outline.outlineOffset + "]",
      );
    } else react.set("outlineOffset", outline.outlineOffset);
  }

  // Other styles (user-authored extra CSS properties)
  addOtherStyles(node, styleMode, react, classes);

  // Path stops here (no box fills, borders, shadows, radius, or text styles)
  if (isPath) {
    if (styleMode === "inline" && !isFreeChild) react.set("display", "block");
    const finalStyle = sortEntries(styleMode === "tailwind" ? twStyle : react);

    return {
      outer: {
        ...(classes.length > 0 && { className: classes.join(" ") }),
        ...(finalStyle !== undefined && { style: finalStyle }),
      },
    };
  }

  // Box shadow
  const boxShadow = exportShadowCss(node.shadows, node.shadowType);

  if (boxShadow !== undefined) {
    if (styleMode === "tailwind") classes.push(twArbitrary("box-shadow", boxShadow));
    else react.set("boxShadow", boxShadow);
  }

  // Border radius (omit 0)
  const isEllipse = node.kind === "Ellipse";

  if (styleMode === "tailwind") {
    classes.push(...twRadius(node.radius, isEllipse));
  } else if (isEllipse) {
    react.set("borderRadius", "50%");
  } else {
    const corners = expandedCorners(node.radius);

    if (
      corners.topLeft !== 0 ||
      corners.topRight !== 0 ||
      corners.bottomRight !== 0 ||
      corners.bottomLeft !== 0
    ) {
      const formatted = radiusStyle(node.radius);
      react.set("borderRadius", Predicate.isNumber(formatted) ? pxString(formatted) : formatted);
    }
  }

  // Borders
  const visibleBorder = visibleStroke(node.border);

  if (visibleBorder !== undefined) {
    if (visibleBorder.placement === "center") {
      const inside = borderInsets(visibleBorder);

      const widths = [inside.top, inside.right, inside.bottom, inside.left]
        .map((value) => pxString(value))
        .join(" ");

      if (styleMode === "tailwind") {
        classes.push("border-solid", "border-transparent", twArbitrary("border-width", widths));
      } else {
        react.set("borderColor", "transparent");
        react.set("borderStyle", "solid");
        react.set("borderWidth", widths);
      }
    } else if (visibleBorder.placement !== "outside") {
      if (styleMode === "tailwind") addInsideBorderTailwind(classes, visibleBorder);
      else addInsideBorderReact(react, visibleBorder);
    }
  }

  // Fills
  const stacked = hasStack(node);
  const fill = stacked || node.fillEnabled === false || node.group === true ? undefined : node.fill;

  if (stacked) {
    const surface = exportStackSurface(node, shader);

    if (surface !== undefined) {
      if (styleMode === "tailwind") {
        twStyle.set("backgroundImage", surface.backgroundImage);

        if (surface.backgroundSize !== "auto")
          twStyle.set("backgroundSize", surface.backgroundSize);

        if (surface.backgroundOrigin !== "padding-box")
          twStyle.set("backgroundOrigin", surface.backgroundOrigin);
        classes.push("bg-center", "bg-no-repeat");

        if (isText) classes.push("bg-clip-text", "text-transparent");
      } else {
        react.set("backgroundImage", surface.backgroundImage);

        if (surface.backgroundSize !== "auto") react.set("backgroundSize", surface.backgroundSize);

        if (surface.backgroundOrigin !== "padding-box")
          react.set("backgroundOrigin", surface.backgroundOrigin);
        react.set("backgroundPosition", surface.backgroundPosition);
        react.set("backgroundRepeat", surface.backgroundRepeat);

        if (isText) {
          react.set("backgroundClip", "text");
          react.set("color", "transparent");
        }
      }
    }
  } else if (fill !== undefined) {
    if (Predicate.isString(fill)) {
      const ink =
        node.fillToken !== undefined
          ? exportTokenColor(fill, node.fillToken, node.fillOpacity ?? 1)
          : formatExportColor(fill, node.fillOpacity ?? 1);

      if (isText) {
        if (styleMode === "tailwind") classes.push(twColor("text", ink));
        else react.set("color", ink);
      } else {
        if (styleMode === "tailwind") classes.push(twColor("bg", ink));
        else react.set("backgroundColor", ink);
      }
    } else if (isGradient(fill)) {
      const gradient = exportGradientCss(fill, node.fillOpacity ?? 1);

      if (styleMode === "tailwind") {
        twStyle.set("backgroundImage", gradient);

        if (isText) classes.push("bg-clip-text", "text-transparent");
      } else {
        react.set("backgroundImage", gradient);

        if (isText) {
          react.set("backgroundClip", "text");
          react.set("color", "transparent");
        }
      }
    } else if (isShaderFill(fill)) {
      if (isText || !liveShader) {
        const raster = shader(
          fill,
          isText ? { width: node.width, height: node.height } : paddingBox(node),
          node.fillOpacity ?? 1,
        );

        // Without this, its corners would show through a rounded translucent border.
        const roundsShader =
          !isText && visibleBorder !== undefined && (isEllipse || node.radius !== 0);

        if (styleMode === "tailwind") {
          twStyle.set("backgroundImage", raster.backgroundImage);

          if (raster.backgroundSize === "cover") classes.push("bg-cover");
          else if (raster.backgroundSize === "contain") classes.push("bg-contain");
          else if (raster.backgroundSize === "100% 100%") classes.push("bg-size-[100%_100%]");
          else if (raster.backgroundSize !== "auto")
            twStyle.set("backgroundSize", raster.backgroundSize);

          if (raster.backgroundPosition === "center") classes.push("bg-center");

          if (raster.backgroundRepeat === "no-repeat") classes.push("bg-no-repeat");

          // The canvas mounts a shader inside the border. Only text paints it as a background.
          if (isText && visibleBorder !== undefined) classes.push("bg-origin-border");
          else if (roundsShader) classes.push("bg-clip-padding");

          if (isText) classes.push("bg-clip-text", "text-transparent");
        } else {
          react.set("backgroundImage", raster.backgroundImage);
          react.set("backgroundSize", raster.backgroundSize);

          if (raster.backgroundPosition !== undefined)
            react.set("backgroundPosition", raster.backgroundPosition);

          if (raster.backgroundRepeat !== undefined)
            react.set("backgroundRepeat", raster.backgroundRepeat);

          if (isText && visibleBorder !== undefined)
            react.set("backgroundOrigin", raster.backgroundOrigin);
          else if (roundsShader) react.set("backgroundClip", "padding-box");

          if (isText) {
            react.set("backgroundClip", "text");
            react.set("color", "transparent");
          }
        }
      }
    } else {
      // ImageFill
      const img = imageStyle(fill, node.fillOpacity ?? 1);

      if (styleMode === "tailwind") {
        twStyle.set("backgroundImage", img.backgroundImage);

        if (img.backgroundSize === "cover") classes.push("bg-cover");
        else if (img.backgroundSize === "contain") classes.push("bg-contain");
        else if (img.backgroundSize === "100% 100%") classes.push("bg-size-[100%_100%]");
        classes.push("bg-center", "bg-no-repeat");

        if (visibleBorder !== undefined) classes.push("bg-origin-border");

        if (isText) classes.push("bg-clip-text", "text-transparent");
      } else {
        react.set("backgroundImage", img.backgroundImage);
        react.set("backgroundSize", img.backgroundSize);
        react.set("backgroundPosition", img.backgroundPosition);
        react.set("backgroundRepeat", img.backgroundRepeat);

        if (visibleBorder !== undefined) react.set("backgroundOrigin", img.backgroundOrigin);

        if (isText) {
          react.set("backgroundClip", "text");
          react.set("color", "transparent");
        }
      }
    }
  } else if (isText) {
    // Text with fill disabled renders transparent text (e.g. outlined glyphs only)
    if (styleMode === "tailwind") classes.push("text-transparent");
    else react.set("color", "transparent");
  }

  // Text stroke
  const glyphs = visibleStroke(node.textStroke);

  if (glyphs !== undefined) {
    const strokeColor = formatExportColor(glyphs.color, glyphs.opacity ?? 1);
    const strokeWidth = pxString(glyphs.width);

    if (styleMode === "tailwind") {
      classes.push(
        "[paint-order:stroke]",
        twArbitrary("-webkit-text-stroke-width", strokeWidth),
        twArbitrary("-webkit-text-stroke-color", strokeColor),
      );
    } else {
      react.set("paintOrder", "stroke");
      react.set("WebkitTextStrokeColor", strokeColor);
      react.set("WebkitTextStrokeWidth", strokeWidth);
    }
  }

  // Typography
  let innerTextPresentation: ElementPresentation | undefined;

  if (isText) {
    const type = typographyOf(node);
    const hasRuns = (node.runs?.length ?? 0) > 0;
    const fontStack = exportFontStack(type.family);
    const lineHeight = resolveLineHeight(type, node.fontSize);
    const letterSpacing = resolveLetterSpacing(type.letterSpacing);
    const variation = formatVariationSettings(type);
    const features = formatFeatureSettings(type);
    const vAlign = verticalAlignCss(node);
    const hugsHeight = node.heightSizing?.mode === "hug" && node.heightSizing.min == null;

    // Clamped lines hide only in a box of their own height, and a border around text must not clip.
    const needsInnerSpan =
      (type.overflow === "clamp" &&
        !hugsHeight &&
        (vAlign !== undefined || showsClampedLines(scene, node))) ||
      (isFreeChild && startsMidWord(node.text, type)) ||
      (type.overflow !== "visible" && edge !== undefined);

    // Collapsed spaces would move the ellipsis of clamped text and the end of a decoration.
    const keepsSpaces =
      textNeedsPreWrap(node.text) ||
      ((type.decoration !== "none" || type.overflow === "clamp") &&
        node.widthSizing?.mode !== "hug");

    const inheritsBreaks = !isRoot && node.keepWords === true;

    if (vAlign !== undefined) {
      if (styleMode === "tailwind") classes.push(twArbitrary("align-content", vAlign));
      else react.set("alignContent", vAlign);
    }

    if (styleMode === "tailwind") {
      classes.push(twFontFamily(fontStack));
      const weight = twFontWeight(type.weight);

      if (weight !== undefined) classes.push(weight);

      if (type.italic === true) classes.push("italic");

      if (type.align !== "left") classes.push("text-" + type.align);

      if (type.transform !== "none") classes.push(type.transform);

      if (letterSpacing !== undefined) classes.push("tracking-[" + letterSpacing + "]");

      if (!hasRuns && type.decoration !== "none") {
        classes.push(type.decoration);

        if (type.decoration === "underline") {
          const ul = underlineCss(type, true);

          if (ul.textDecorationColor !== undefined) {
            classes.push(
              twColor("decoration", formatExportColor(ul.textDecorationColor, 1), false),
            );
          }

          if (ul.textDecorationThickness !== undefined) {
            const px = Number.parseFloat(ul.textDecorationThickness);
            classes.push(
              Number.isInteger(px)
                ? "decoration-" + String(px)
                : "decoration-[" + ul.textDecorationThickness + "]",
            );
          }

          if (ul.textUnderlineOffset !== undefined) {
            const px = Number.parseFloat(ul.textUnderlineOffset);
            classes.push(
              Number.isInteger(px) && px >= 0
                ? "underline-offset-" + String(px)
                : "underline-offset-[" + ul.textUnderlineOffset + "]",
            );
          }

          if (ul.textDecorationStyle !== undefined) {
            classes.push("decoration-" + ul.textDecorationStyle);
          }
        }
      }

      if (type.opticalSizing !== undefined)
        classes.push(twArbitrary("font-optical-sizing", type.opticalSizing));

      if (variation !== undefined) classes.push(twArbitrary("font-variation-settings", variation));

      if (features !== undefined) classes.push(twArbitrary("font-feature-settings", features));

      // Wrapping & whitespace
      const wrapCss = textWrapCss(node, type);

      if (wrapCss.whiteSpace === "pre") classes.push("whitespace-pre");
      else if (type.overflow === "ellipsis") classes.push("whitespace-nowrap");
      else if (keepsSpaces) classes.push("whitespace-pre-wrap");

      if (wrapCss.textWrap === "pretty") classes.push("text-pretty");
      else if (wrapCss.textWrap === "balance") classes.push("text-balance");

      if (wrapCss.wordBreak === "keep-all") classes.push("break-keep");

      if (inheritsBreaks) classes.push("wrap-normal");

      if (isRoot && node.widthSizing?.mode !== "hug" && wrapCss.overflowWrap !== "normal") {
        classes.push("wrap-break-word");
      }

      classes.push(twFontSizeAndLineHeight(node.fontSize, lineHeight));
    } else {
      react.set("fontFamily", fontStack);
      react.set("fontSize", pxString(node.fontSize));

      if (type.weight !== 400) react.set("fontWeight", type.weight);

      if (type.italic === true) react.set("fontStyle", "italic");

      if (letterSpacing !== undefined) react.set("letterSpacing", letterSpacing);

      const unitless = /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(lineHeight);
      react.set("lineHeight", unitless ? Number(lineHeight) : lineHeight);

      if (type.align !== "left") react.set("textAlign", type.align);

      if (type.transform !== "none") react.set("textTransform", type.transform);

      if (!hasRuns && type.decoration !== "none") {
        react.set("textDecoration", type.decoration);

        if (type.decoration === "underline") {
          const ul = underlineCss(type, true);

          if (ul.textDecorationColor !== undefined)
            react.set("textDecorationColor", formatExportColor(ul.textDecorationColor, 1));

          if (ul.textDecorationThickness !== undefined)
            react.set("textDecorationThickness", ul.textDecorationThickness);

          if (ul.textUnderlineOffset !== undefined)
            react.set("textUnderlineOffset", ul.textUnderlineOffset);

          if (ul.textDecorationStyle !== undefined)
            react.set("textDecorationStyle", ul.textDecorationStyle);
        }
      }

      if (type.opticalSizing !== undefined) react.set("fontOpticalSizing", type.opticalSizing);

      if (variation !== undefined) react.set("fontVariationSettings", variation);

      if (features !== undefined) react.set("fontFeatureSettings", features);

      const wrapCss = textWrapCss(node, type);

      if (wrapCss.whiteSpace === "pre") react.set("whiteSpace", "pre");
      else if (type.overflow === "ellipsis") react.set("whiteSpace", "nowrap");
      else if (keepsSpaces) react.set("whiteSpace", "pre-wrap");

      if (wrapCss.textWrap === "pretty" || wrapCss.textWrap === "balance")
        react.set("textWrap", wrapCss.textWrap);

      if (wrapCss.wordBreak === "keep-all") react.set("wordBreak", "keep-all");

      if (inheritsBreaks) react.set("overflowWrap", "normal");

      if (isRoot && node.widthSizing?.mode !== "hug" && wrapCss.overflowWrap !== "normal") {
        react.set("overflowWrap", "break-word");
      }
    }

    // Text overflow / clamp
    const targetReact = needsInnerSpan ? new Map<string, string | number>() : react;
    const targetClasses = needsInnerSpan ? [] : classes;

    if (needsInnerSpan && type.overflow !== "clamp") {
      if (styleMode === "tailwind") targetClasses.push("block");
      else targetReact.set("display", "block");
    }

    // A border around the text keeps the outer element open, so the inner one stops at its box.
    if (needsInnerSpan && edge !== undefined && !hugsHeight) {
      if (styleMode === "tailwind") targetClasses.push("max-h-full");
      else targetReact.set("maxHeight", "100%");
    }

    if (type.overflow === "clip" || type.overflow === "ellipsis") {
      if (styleMode === "tailwind") targetClasses.push("overflow-hidden");
      else targetReact.set("overflow", "hidden");
    }

    if (type.overflow === "ellipsis") {
      if (styleMode === "tailwind") targetClasses.push("text-ellipsis");
      else targetReact.set("textOverflow", "ellipsis");
    } else if (type.overflow === "clamp") {
      if (styleMode === "tailwind") {
        targetClasses.push("line-clamp-" + String(type.lines));
      } else {
        targetReact.set("display", "-webkit-box");
        targetReact.set("overflow", "hidden");
        targetReact.set("WebkitBoxOrient", "vertical");
        targetReact.set("WebkitLineClamp", type.lines);
      }
    }

    if (needsInnerSpan) {
      const sortedInner = sortEntries(targetReact);
      innerTextPresentation = {
        ...(targetClasses.length > 0 && { className: targetClasses.join(" ") }),
        ...(sortedInner !== undefined && { style: sortedInner }),
      };
    }
  }

  // Border overlay (center / outside border placement)
  let overlayPresentation: ElementPresentation | undefined;

  if (edge !== undefined && visibleBorder !== undefined) {
    const ovReact = new Map<string, string | number>();
    const ovClasses: string[] = [];

    if (styleMode === "tailwind") {
      ovClasses.push("absolute", "pointer-events-none");

      if (Predicate.isNumber(edge.top)) ovClasses.push(twLength("top", edge.top));

      if (Predicate.isNumber(edge.right)) ovClasses.push(twLength("right", edge.right));

      if (Predicate.isNumber(edge.bottom)) ovClasses.push(twLength("bottom", edge.bottom));

      if (Predicate.isNumber(edge.left)) ovClasses.push(twLength("left", edge.left));

      if (Predicate.isString(edge.borderRadius)) {
        if (edge.borderRadius === "50%") ovClasses.push("rounded-[50%]");
        else if (edge.borderRadius !== "0px 0px 0px 0px / 0px 0px 0px 0px") {
          ovClasses.push(twArbitrary("border-radius", edge.borderRadius));
        }
      }

      addInsideBorderTailwind(ovClasses, visibleBorder);
    } else {
      ovReact.set("boxSizing", "border-box");
      ovReact.set("pointerEvents", "none");
      ovReact.set("position", "absolute");

      if (Predicate.isNumber(edge.top)) ovReact.set("top", edge.top);

      if (Predicate.isNumber(edge.right)) ovReact.set("right", edge.right);

      if (Predicate.isNumber(edge.bottom)) ovReact.set("bottom", edge.bottom);

      if (Predicate.isNumber(edge.left)) ovReact.set("left", edge.left);

      if (
        Predicate.isString(edge.borderRadius) &&
        edge.borderRadius !== "0px 0px 0px 0px / 0px 0px 0px 0px"
      ) {
        ovReact.set("borderRadius", edge.borderRadius);
      }

      addInsideBorderReact(ovReact, visibleBorder);
    }

    const sortedOv = sortEntries(ovReact);
    overlayPresentation = {
      ...(ovClasses.length > 0 && { className: ovClasses.join(" ") }),
      ...(sortedOv !== undefined && { style: sortedOv }),
    };
  }

  const finalStyle = sortEntries(styleMode === "tailwind" ? twStyle : react);

  return {
    outer: {
      ...(classes.length > 0 && { className: classes.join(" ") }),
      ...(finalStyle !== undefined && { style: finalStyle }),
    },
    ...(contentPresentation !== undefined && { content: contentPresentation }),
    ...(innerTextPresentation !== undefined && { innerText: innerTextPresentation }),
    ...(overlayPresentation !== undefined && { overlay: overlayPresentation }),
  };
}

/** Build minimal differential styles for a rich-text run relative to its parent typography. */
export function buildRunPresentation(
  run: TextRun,
  parentType: Typography,
  styleMode: "inline" | "tailwind",
): ElementPresentation {
  const react = new Map<string, string | number>();
  const classes: string[] = [];

  const weight = run.weight ?? (run.bold === undefined ? undefined : run.bold ? 800 : 400);

  if (weight !== undefined && weight !== parentType.weight) {
    if (styleMode === "tailwind") {
      const cls = twFontWeight(weight, true);

      if (cls !== undefined) classes.push(cls);
    } else {
      react.set("fontWeight", weight);
    }
  }

  if (run.italic !== undefined && run.italic !== (parentType.italic === true)) {
    if (styleMode === "tailwind") classes.push(run.italic ? "italic" : "not-italic");
    else react.set("fontStyle", run.italic ? "italic" : "normal");
  }

  if (run.color !== undefined) {
    const color = formatExportColor(run.color, 1);

    if (styleMode === "tailwind") classes.push(twColor("text", color));
    else react.set("color", color);
  } else if (run.href !== undefined) {
    if (styleMode === "tailwind") classes.push("text-inherit");
    else react.set("color", "inherit");
  }

  const decoration =
    run.decoration ??
    (run.href !== undefined && parentType.decoration === "none"
      ? "underline"
      : parentType.decoration);

  if (decoration !== "none") {
    if (styleMode === "tailwind") {
      classes.push(decoration);

      if (decoration === "underline") {
        const ul = underlineCss(parentType, true);

        if (ul.textDecorationColor !== undefined)
          classes.push(twColor("decoration", formatExportColor(ul.textDecorationColor, 1), false));

        if (ul.textDecorationThickness !== undefined) {
          const px = Number.parseFloat(ul.textDecorationThickness);
          classes.push(
            Number.isInteger(px)
              ? "decoration-" + String(px)
              : "decoration-[" + ul.textDecorationThickness + "]",
          );
        }

        if (ul.textUnderlineOffset !== undefined) {
          const px = Number.parseFloat(ul.textUnderlineOffset);
          classes.push(
            Number.isInteger(px) && px >= 0
              ? "underline-offset-" + String(px)
              : "underline-offset-[" + ul.textUnderlineOffset + "]",
          );
        }

        if (ul.textDecorationStyle !== undefined)
          classes.push("decoration-" + ul.textDecorationStyle);
      }
    } else {
      react.set("textDecoration", decoration);

      if (decoration === "underline") {
        const ul = underlineCss(parentType, true);

        if (ul.textDecorationColor !== undefined)
          react.set("textDecorationColor", formatExportColor(ul.textDecorationColor, 1));

        if (ul.textDecorationThickness !== undefined)
          react.set("textDecorationThickness", ul.textDecorationThickness);

        if (ul.textUnderlineOffset !== undefined)
          react.set("textUnderlineOffset", ul.textUnderlineOffset);

        if (ul.textDecorationStyle !== undefined)
          react.set("textDecorationStyle", ul.textDecorationStyle);
      }
    }
  } else if (run.href !== undefined) {
    // Explicit no-underline on an anchor overrides browser default link underline
    if (styleMode === "tailwind") classes.push("no-underline");
    else react.set("textDecoration", "none");
  }

  const sorted = sortEntries(react);

  return {
    ...(classes.length > 0 && { className: classes.join(" ") }),
    ...(sorted !== undefined && { style: sorted }),
  };
}
