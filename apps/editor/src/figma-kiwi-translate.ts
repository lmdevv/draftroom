import { Effect } from "effect";
import type { LayerId } from "@draftroom/core";
import {
  defaultFigmaClipboardLimits,
  type FigmaClipboardArchive,
  type FigmaClipboardLimits,
  type FigmaKiwiBlob,
  type FigmaKiwiEffect,
  type FigmaKiwiGuid,
  type FigmaKiwiMatrix,
  type FigmaKiwiNodeChange,
  type FigmaKiwiOverride,
  type FigmaKiwiPaint,
  type FigmaKiwiStyleOverride,
} from "./figma-clipboard-schema.ts";
import { arcOutline, arrowhead, polygonOutline } from "./figma-outlines.ts";
import {
  FigmaImportError,
  importFigmaRoots,
  type FigmaImportResult,
  type FigmaSceneNode,
} from "./import-figma.ts";

function guidKey(guid: FigmaKiwiGuid): string {
  return String(guid.sessionID) + ":" + String(guid.localID);
}

function compareFractional(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function formatNum(value: number): string {
  const clean = Math.abs(value) < 1e-6 ? 0 : Math.round(value * 10_000) / 10_000;

  return String(clean);
}

/** Decode a Figma binary `commandsBlob` into an SVG path string. */
function decodeCommandsBlob(bytes: Uint8Array): string | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: string[] = [];
  let offset = 0;

  while (offset < bytes.byteLength) {
    const op = view.getUint8(offset);
    offset += 1;

    if (op === 0) {
      parts.push("Z");
    } else if (op === 1 || op === 2) {
      if (offset + 8 > bytes.byteLength) return undefined;
      const x = view.getFloat32(offset, true);
      const y = view.getFloat32(offset + 4, true);
      offset += 8;

      if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
      parts.push((op === 1 ? "M" : "L") + formatNum(x) + " " + formatNum(y));
    } else if (op === 3) {
      if (offset + 16 > bytes.byteLength) return undefined;
      const x1 = view.getFloat32(offset, true);
      const y1 = view.getFloat32(offset + 4, true);
      const x = view.getFloat32(offset + 8, true);
      const y = view.getFloat32(offset + 12, true);
      offset += 16;

      if (![x1, y1, x, y].every(Number.isFinite)) return undefined;
      parts.push(
        "Q" + formatNum(x1) + " " + formatNum(y1) + " " + formatNum(x) + " " + formatNum(y),
      );
    } else if (op === 4) {
      if (offset + 24 > bytes.byteLength) return undefined;
      const x1 = view.getFloat32(offset, true);
      const y1 = view.getFloat32(offset + 4, true);
      const x2 = view.getFloat32(offset + 8, true);
      const y2 = view.getFloat32(offset + 12, true);
      const x = view.getFloat32(offset + 16, true);
      const y = view.getFloat32(offset + 20, true);
      offset += 24;

      if (![x1, y1, x2, y2, x, y].every(Number.isFinite)) return undefined;
      parts.push(
        "C" +
          formatNum(x1) +
          " " +
          formatNum(y1) +
          " " +
          formatNum(x2) +
          " " +
          formatNum(y2) +
          " " +
          formatNum(x) +
          " " +
          formatNum(y),
      );
    } else {
      return undefined;
    }
  }

  return parts.length > 0 ? parts.join(" ") : undefined;
}

type NetVertex = { readonly x: number; readonly y: number; readonly styleID: number };

type NetSegment = {
  readonly start: number;
  readonly startTx: number;
  readonly startTy: number;
  readonly end: number;
  readonly endTx: number;
  readonly endTy: number;
};

/** How open line ends are drawn. `capOf` reads the style of a single point. */
type LineEnds = {
  readonly strokeWeight: number;
  readonly capOf: (styleID: number) => string | undefined;
};

/** Arrowheads for points that end exactly one segment. */
function arrowheads(
  vertices: readonly NetVertex[],
  segments: readonly NetSegment[],
  { strokeWeight, capOf }: LineEnds,
): string[] {
  const uses = new Map<number, number>();

  for (const { start, end } of segments) {
    uses.set(start, (uses.get(start) ?? 0) + 1);
    uses.set(end, (uses.get(end) ?? 0) + 1);
  }

  return segments.flatMap((segment) => {
    const tips = [
      { tip: segment.start, other: segment.end, x: segment.startTx, y: segment.startTy },
      { tip: segment.end, other: segment.start, x: segment.endTx, y: segment.endTy },
    ];

    return tips.flatMap(({ tip, other, x, y }) => {
      const at = vertices[tip];
      const from = vertices[other];

      if (at === undefined || from === undefined || uses.get(tip) !== 1) return [];

      if (capOf(at.styleID) !== "ARROW_LINES") return [];
      const direction = x === 0 && y === 0 ? { x: from.x - at.x, y: from.y - at.y } : { x, y };
      const head = arrowhead(at, direction, strokeWeight);

      return head === undefined ? [] : [head];
    });
  });
}

type DecodedPathEntry = { readonly path: string; readonly windingRule?: string };

function segmentCommand(
  vertices: readonly NetVertex[],
  segment: NetSegment,
  reversed: boolean,
): string | undefined {
  const from = vertices[reversed ? segment.end : segment.start];
  const to = vertices[reversed ? segment.start : segment.end];

  if (from === undefined || to === undefined) return undefined;
  const outX = reversed ? segment.endTx : segment.startTx;
  const outY = reversed ? segment.endTy : segment.startTy;
  const inX = reversed ? segment.startTx : segment.endTx;
  const inY = reversed ? segment.startTy : segment.endTy;

  if (outX === 0 && outY === 0 && inX === 0 && inY === 0) {
    return "L" + formatNum(to.x) + " " + formatNum(to.y);
  }

  return (
    "C" +
    formatNum(from.x + outX) +
    " " +
    formatNum(from.y + outY) +
    " " +
    formatNum(to.x + inX) +
    " " +
    formatNum(to.y + inY) +
    " " +
    formatNum(to.x) +
    " " +
    formatNum(to.y)
  );
}

function decodeVectorNetworkBlob(
  bytes: Uint8Array,
  scaleX: number,
  scaleY: number,
  ends?: LineEnds,
): readonly DecodedPathEntry[] | undefined {
  if (bytes.byteLength < 12) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vertexCount = view.getUint32(0, true);
  const segmentCount = view.getUint32(4, true);
  const regionCount = view.getUint32(8, true);

  if (
    vertexCount > 100_000 ||
    segmentCount > 100_000 ||
    regionCount > 10_000 ||
    12 + vertexCount * 12 + segmentCount * 28 > bytes.byteLength
  ) {
    return undefined;
  }

  let offset = 12;
  const vertices: NetVertex[] = [];

  for (let i = 0; i < vertexCount; i += 1) {
    const styleID = view.getUint32(offset, true);
    const x = view.getFloat32(offset + 4, true) * scaleX;
    const y = view.getFloat32(offset + 8, true) * scaleY;
    offset += 12;

    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    vertices.push({ x, y, styleID });
  }

  const segments: NetSegment[] = [];

  for (let i = 0; i < segmentCount; i += 1) {
    const start = view.getUint32(offset + 4, true);
    const startTx = view.getFloat32(offset + 8, true) * scaleX;
    const startTy = view.getFloat32(offset + 12, true) * scaleY;
    const end = view.getUint32(offset + 16, true);
    const endTx = view.getFloat32(offset + 20, true) * scaleX;
    const endTy = view.getFloat32(offset + 24, true) * scaleY;
    offset += 28;

    if (
      start >= vertexCount ||
      end >= vertexCount ||
      ![startTx, startTy, endTx, endTy].every(Number.isFinite)
    ) {
      return undefined;
    }

    segments.push({ start, startTx, startTy, end, endTx, endTy });
  }

  const results: DecodedPathEntry[] = [];

  for (let r = 0; r < regionCount; r += 1) {
    if (offset + 8 > bytes.byteLength) return undefined;
    const styleWord = view.getUint32(offset, true);
    const loopCount = view.getUint32(offset + 4, true);
    offset += 8;
    const windingRule = (styleWord & 1) === 1 ? "EVENODD" : "NONZERO";
    const subpaths: string[] = [];

    for (let l = 0; l < loopCount; l += 1) {
      if (offset + 4 > bytes.byteLength) return undefined;
      const loopLen = view.getUint32(offset, true);
      offset += 4;

      if (loopLen === 0 || offset + loopLen * 4 > bytes.byteLength) return undefined;
      const indices: number[] = [];

      for (let k = 0; k < loopLen; k += 1) {
        const segIdx = view.getUint32(offset, true);
        offset += 4;

        if (segIdx >= segmentCount) return undefined;
        indices.push(segIdx);
      }

      const firstSeg = segments[indices[0] ?? -1];

      if (firstSeg === undefined) return undefined;
      const secondSeg = indices.length > 1 ? segments[indices[1] ?? -1] : undefined;

      // Orient the first segment so its end connects to the second segment.
      let startVertex = firstSeg.start;

      if (
        secondSeg !== undefined &&
        firstSeg.end !== secondSeg.start &&
        firstSeg.end !== secondSeg.end
      ) {
        startVertex = firstSeg.end;
      }

      const initial = vertices[startVertex];

      if (initial === undefined) return undefined;
      const cmds = ["M" + formatNum(initial.x) + " " + formatNum(initial.y)];
      let currentVertex = startVertex;

      for (const segIdx of indices) {
        const seg = segments[segIdx];

        if (seg === undefined) return undefined;
        const reversed = seg.end === currentVertex && seg.start !== currentVertex;
        const cmd = segmentCommand(vertices, seg, reversed);

        if (cmd === undefined) return undefined;
        cmds.push(cmd);
        currentVertex = reversed ? seg.start : seg.end;
      }

      cmds.push("Z");
      subpaths.push(cmds.join(" "));
    }

    if (subpaths.length > 0) {
      results.push({ path: subpaths.join(" "), windingRule });
    }
  }

  if (results.length > 0) return results;

  // No regions: trace open or closed polylines/curves from raw segments.
  const visited = new Uint8Array(segments.length);
  const openPaths: string[] = [];
  const touching = new Map<number, number[]>();

  // Later segments go in first, so the earliest one is taken first.
  for (const [index, segment] of [...segments.entries()].toReversed()) {
    for (const vertex of new Set([segment.start, segment.end])) {
      const entry = touching.get(vertex);

      if (entry === undefined) touching.set(vertex, [index]);
      else entry.push(index);
    }
  }

  // Each vertex entry is taken once, so tracing stays linear in the number of segments.
  function takeSegmentAt(vertex: number): NetSegment | undefined {
    const entry = touching.get(vertex);

    if (entry === undefined) return undefined;

    for (let index = entry.pop(); index !== undefined; index = entry.pop()) {
      if (visited[index] === 1) continue;
      visited[index] = 1;

      return segments[index];
    }

    return undefined;
  }

  for (let i = 0; i < segments.length; i += 1) {
    if (visited[i] === 1) continue;
    const first = segments[i];

    if (first === undefined) continue;
    visited[i] = 1;
    const startPt = vertices[first.start];

    if (startPt === undefined) continue;
    const cmds = ["M" + formatNum(startPt.x) + " " + formatNum(startPt.y)];
    const firstCmd = segmentCommand(vertices, first, false);

    if (firstCmd === undefined) continue;
    cmds.push(firstCmd);
    let current = first.end;

    for (
      let segment = takeSegmentAt(current);
      segment !== undefined;
      segment = takeSegmentAt(current)
    ) {
      const reversed = segment.start !== current;
      const cmd = segmentCommand(vertices, segment, reversed);

      if (cmd === undefined) break;
      cmds.push(cmd);
      current = reversed ? segment.start : segment.end;
    }

    openPaths.push(cmds.join(" "));
  }

  if (openPaths.length === 0) return undefined;

  if (ends !== undefined) openPaths.push(...arrowheads(vertices, segments, ends));

  return [{ path: openPaths.join(" "), windingRule: "NONZERO" }];
}

/** Invert a Figma 2x3 gradient transform matrix to recover normalized gradient handle positions. */
function gradientHandlesFromMatrix(type: string, matrix: FigmaKiwiMatrix | undefined) {
  if (matrix === undefined) return undefined;
  const det = matrix.m00 * matrix.m11 - matrix.m01 * matrix.m10;

  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return undefined;

  const inv = (gx: number, gy: number) => {
    const tx = gx - matrix.m02;
    const ty = gy - matrix.m12;

    return {
      x: (matrix.m11 * tx - matrix.m01 * ty) / det,
      y: (-matrix.m10 * tx + matrix.m00 * ty) / det,
    };
  };

  if (type === "GRADIENT_LINEAR") {
    return [inv(0, 0.5), inv(1, 0.5), inv(0, 1)];
  }

  return [inv(0.5, 0.5), inv(1, 0.5), inv(0.5, 1)];
}

function translatePaint(paint: FigmaKiwiPaint) {
  const type = paint.type;

  if (type === undefined || type === "") return undefined;

  const gradientHandlePositions = type.startsWith("GRADIENT_")
    ? gradientHandlesFromMatrix(type, paint.transform)
    : undefined;

  return {
    type,
    ...(paint.visible !== undefined && { visible: paint.visible }),
    ...(paint.opacity !== undefined && { opacity: paint.opacity }),
    ...(paint.color !== undefined && { color: paint.color }),
    ...(paint.stops !== undefined && { gradientStops: paint.stops }),
    ...(gradientHandlePositions !== undefined && { gradientHandlePositions }),
    ...(paint.image?.hash !== undefined && { imageRef: paint.image.hash }),
    ...(paint.imageScaleMode !== undefined && { scaleMode: paint.imageScaleMode }),
    ...(paint.blendMode !== undefined && { blendMode: paint.blendMode }),
  };
}

function translatePaints(paints: readonly FigmaKiwiPaint[] | undefined) {
  if (paints === undefined) return undefined;
  const result = [];

  for (const item of paints) {
    const translated = translatePaint(item);

    if (translated !== undefined) result.push(translated);
  }

  return result;
}

function translateEffects(effects: readonly FigmaKiwiEffect[] | undefined) {
  if (effects === undefined || effects.length === 0) return undefined;

  return effects.map((item) => ({
    ...(item.type !== undefined && { type: item.type }),
    ...(item.visible !== undefined && { visible: item.visible }),
    ...(item.color !== undefined && { color: item.color }),
    ...(item.offset !== undefined && { offset: item.offset }),
    ...(item.radius !== undefined && { radius: item.radius }),
    ...(item.spread !== undefined && { spread: item.spread }),
  }));
}

function parseFontStyle(style: string | undefined) {
  const lower = (style ?? "").toLowerCase();
  const italic = lower.includes("italic") || lower.includes("oblique");

  if (lower.includes("thin") || lower.includes("hairline")) return { weight: 100, italic };

  if (lower.includes("extralight") || lower.includes("extra light") || lower.includes("ultralight"))
    return { weight: 200, italic };

  if (lower.includes("light")) return { weight: 300, italic };

  if (lower.includes("medium")) return { weight: 500, italic };

  if (lower.includes("semibold") || lower.includes("semi bold") || lower.includes("demibold"))
    return { weight: 600, italic };

  if (lower.includes("extrabold") || lower.includes("extra bold") || lower.includes("ultrabold"))
    return { weight: 800, italic };

  if (lower.includes("black") || lower.includes("heavy")) return { weight: 900, italic };

  if (lower.includes("bold")) return { weight: 700, italic };

  return { weight: 400, italic };
}

// Inter's own line height, used when the copy has no measured lines.
const naturalLineHeight = 1.21;

/** Line height as a percentage of the font size. */
function relativeLineHeight(
  lineHeight: NonNullable<FigmaKiwiNodeChange["lineHeight"]>,
  { fontSize, derivedTextData }: MeasuredText,
) {
  if (lineHeight.value <= 0) return undefined;

  if (lineHeight.units === "RAW") return lineHeight.value * 100;

  // PERCENT is relative to the font's natural line height, so 100 means automatic.
  if (lineHeight.units !== "PERCENT") return undefined;

  const measured = (derivedTextData?.baselines ?? []).flatMap((line) =>
    line.lineHeight !== undefined && line.lineHeight > 0 ? [line.lineHeight] : [],
  );

  return measured.length > 0 && fontSize !== undefined && fontSize > 0
    ? Math.round((Math.min(...measured) / fontSize) * 1_000_000) / 10_000
    : Math.round(lineHeight.value * naturalLineHeight * 10_000) / 10_000;
}

type MeasuredText = {
  readonly fontSize?: number;
  readonly derivedTextData?: FigmaKiwiNodeChange["derivedTextData"];
};

function translateTextStyle(source: {
  readonly fontName?: FigmaKiwiStyleOverride["fontName"];
  readonly fontSize?: number;
  readonly lineHeight?: FigmaKiwiStyleOverride["lineHeight"];
  readonly derivedTextData?: FigmaKiwiNodeChange["derivedTextData"];
  readonly letterSpacing?: FigmaKiwiStyleOverride["letterSpacing"];
  readonly textAlignHorizontal?: string;
  readonly textAlignVertical?: string;
  readonly textCase?: string;
  readonly textDecoration?: string;
  readonly hyperlink?: FigmaKiwiStyleOverride["hyperlink"];
  readonly fillPaints?: readonly FigmaKiwiPaint[];
}) {
  const parsed = source.fontName ? parseFontStyle(source.fontName.style) : undefined;

  const lineHeightPx =
    source.lineHeight !== undefined &&
    source.lineHeight.units === "PIXELS" &&
    source.lineHeight.value > 0
      ? source.lineHeight.value
      : undefined;

  const lineHeightPercentFontSize =
    source.lineHeight === undefined ? undefined : relativeLineHeight(source.lineHeight, source);

  const fills = translatePaints(source.fillPaints);

  return {
    ...(source.fontName !== undefined && { fontFamily: source.fontName.family }),
    ...(source.fontSize !== undefined && source.fontSize > 0 && { fontSize: source.fontSize }),
    ...(parsed !== undefined && { fontWeight: parsed.weight, italic: parsed.italic }),
    ...(lineHeightPx !== undefined && { lineHeightPx }),
    ...(lineHeightPercentFontSize !== undefined && { lineHeightPercentFontSize }),
    ...(source.letterSpacing !== undefined && {
      letterSpacing: source.letterSpacing.value,
      ...(source.letterSpacing.units !== undefined && {
        letterSpacingUnit: source.letterSpacing.units,
      }),
    }),
    ...(source.textAlignHorizontal !== undefined && {
      textAlignHorizontal: source.textAlignHorizontal,
    }),
    ...(source.textAlignVertical !== undefined && {
      textAlignVertical: source.textAlignVertical,
    }),
    ...(source.textCase !== undefined && { textCase: source.textCase }),
    ...(source.textDecoration !== undefined && { textDecoration: source.textDecoration }),
    ...(source.hyperlink?.url !== undefined && { hyperlink: { url: source.hyperlink.url } }),
    ...(fills !== undefined && { fills }),
  };
}

function normalizeWinding(rule: string | undefined): string | undefined {
  if (rule === "ODD" || rule === "EVENODD") return "EVENODD";

  if (rule === "NONZERO") return "NONZERO";

  return undefined;
}

function parametricOutline(node: FigmaKiwiNodeChange, width: number, height: number) {
  if (node.type === "STAR")
    return polygonOutline(width, height, node.count, node.starInnerScale ?? 0.382);

  if (node.type === "REGULAR_POLYGON") return polygonOutline(width, height, node.count);

  return node.type === "ELLIPSE" ? arcOutline(width, height, node.arcData) : undefined;
}

/** One name for the layer's line ends. A point's own arrow style wins, so it can be reported. */
function lineEnd(node: FigmaKiwiNodeChange): string {
  const own = node.vectorData?.styleOverrideTable?.find(
    ({ strokeCap }) => strokeCap !== undefined && strokeCap !== "NONE",
  );

  return own?.strokeCap ?? node.strokeCap ?? "NONE";
}

function lineOutline(node: FigmaKiwiNodeChange, width: number): DecodedPathEntry {
  const line = "M0 0 L" + formatNum(width) + " 0";

  if (node.strokeCap !== "ARROW_LINES") return { path: line, windingRule: "NONZERO" };
  const weight = node.strokeWeight ?? 1;

  const heads = [
    arrowhead({ x: 0, y: 0 }, { x: 1, y: 0 }, weight),
    arrowhead({ x: width, y: 0 }, { x: -1, y: 0 }, weight),
  ];

  return { path: [line, ...heads].join(" "), windingRule: "NONZERO" };
}

function translateGeometry(
  node: FigmaKiwiNodeChange,
  blobs: readonly FigmaKiwiBlob[],
  width: number,
  height: number,
) {
  const decodeEntries = (entries: FigmaKiwiNodeChange["fillGeometry"]) => {
    if (entries === undefined || entries.length === 0) return undefined;
    const out: { readonly path: string; readonly windingRule?: string }[] = [];

    for (const entry of entries) {
      const blob = entry.commandsBlob !== undefined ? blobs[entry.commandsBlob] : undefined;

      if (blob === undefined) continue;
      const path = decodeCommandsBlob(blob.bytes);

      if (path === undefined) continue;
      const windingRule = normalizeWinding(entry.windingRule);
      out.push(windingRule !== undefined ? { path, windingRule } : { path });
    }

    return out.length > 0 ? out : undefined;
  };

  let fillGeometry: readonly DecodedPathEntry[] | undefined = decodeEntries(node.fillGeometry);
  let strokeGeometry: readonly DecodedPathEntry[] | undefined = decodeEntries(node.strokeGeometry);

  if (fillGeometry === undefined && strokeGeometry === undefined && node.vectorData !== undefined) {
    const blobIndex = node.vectorData.vectorNetworkBlob;
    const blob = blobIndex !== undefined ? blobs[blobIndex] : undefined;

    if (blob !== undefined) {
      const norm = node.vectorData.normalizedSize;
      const scaleX = norm !== undefined && norm.x > 0 ? width / norm.x : 1;
      const scaleY = norm !== undefined && norm.y > 0 ? height / norm.y : 1;

      const caps = new Map(
        node.vectorData.styleOverrideTable?.map(({ styleID, strokeCap }) => [styleID, strokeCap]),
      );

      const decoded = decodeVectorNetworkBlob(blob.bytes, scaleX, scaleY, {
        strokeWeight: node.strokeWeight ?? 1,
        capOf: (styleID) => caps.get(styleID) ?? node.strokeCap,
      });

      if (decoded !== undefined) fillGeometry = decoded;
    }
  }

  if (fillGeometry === undefined && strokeGeometry === undefined) {
    const outline = parametricOutline(node, width, height);

    if (outline !== undefined) fillGeometry = [outline];
    else if (node.type === "LINE") strokeGeometry = [lineOutline(node, width)];
  }

  return { fillGeometry, strokeGeometry };
}

function resolveAxisSizing(node: FigmaKiwiNodeChange, parentStackMode: string | undefined) {
  const isRow = node.stackMode === "HORIZONTAL";
  const isCol = node.stackMode === "VERTICAL";

  const selfHorizontal =
    node.stackHorizontalSizing ??
    (isRow
      ? node.stackPrimarySizing?.startsWith("RESIZE_TO_FIT") === true
        ? "HUG"
        : undefined
      : isCol
        ? node.stackCounterSizing?.startsWith("RESIZE_TO_FIT") === true
          ? "HUG"
          : undefined
        : undefined);

  const selfVertical =
    node.stackVerticalSizing ??
    (isCol
      ? node.stackPrimarySizing?.startsWith("RESIZE_TO_FIT") === true
        ? "HUG"
        : undefined
      : isRow
        ? node.stackCounterSizing?.startsWith("RESIZE_TO_FIT") === true
          ? "HUG"
          : undefined
        : undefined);

  let horizontal = selfHorizontal;
  let vertical = selfVertical;

  if (node.type === "TEXT") {
    if (node.textAutoResize === "WIDTH_AND_HEIGHT") {
      horizontal ??= "HUG";
      vertical ??= "HUG";
    } else if (node.textAutoResize === "HEIGHT") {
      vertical ??= "HUG";
    }
  }

  if (node.stackPositioning !== "ABSOLUTE") {
    if (parentStackMode === "HORIZONTAL") {
      if ((node.stackChildPrimaryGrow ?? 0) > 0) horizontal = "FILL";

      if (node.stackChildAlignSelf === "STRETCH") vertical = "FILL";
    } else if (parentStackMode === "VERTICAL") {
      if ((node.stackChildPrimaryGrow ?? 0) > 0) vertical = "FILL";

      if (node.stackChildAlignSelf === "STRETCH") horizontal = "FILL";
    }
  }

  return {
    ...(horizontal !== undefined && { horizontal }),
    ...(vertical !== undefined && { vertical }),
  };
}

function mergeOverride(
  base: FigmaKiwiNodeChange,
  override: FigmaKiwiOverride | undefined,
): FigmaKiwiNodeChange {
  if (override === undefined) return base;

  return {
    ...base,
    ...override,
    guid: base.guid,
    ...(base.parentIndex !== undefined && { parentIndex: base.parentIndex }),
    ...(base.symbolData !== undefined && { symbolData: base.symbolData }),
    ...(base.derivedSymbolData !== undefined && { derivedSymbolData: base.derivedSymbolData }),
  };
}

function mergeInstanceRoot(
  symbol: FigmaKiwiNodeChange,
  instance: FigmaKiwiNodeChange,
): FigmaKiwiNodeChange {
  const name = instance.name ?? symbol.name;
  const size = instance.size ?? symbol.size;
  const transform = instance.transform ?? symbol.transform;

  return {
    ...symbol,
    ...instance,
    type: "INSTANCE",
    guid: instance.guid,
    ...(instance.parentIndex !== undefined && { parentIndex: instance.parentIndex }),
    ...(name !== undefined && { name }),
    ...(size !== undefined && { size }),
    ...(transform !== undefined && { transform }),
  };
}

type OverrideEntry = {
  readonly path: readonly string[];
  readonly data: FigmaKiwiOverride;
};

function collectOverrides(list: readonly FigmaKiwiOverride[] | undefined): OverrideEntry[] {
  if (list === undefined || list.length === 0) return [];
  const entries: OverrideEntry[] = [];

  for (const item of list) {
    const guids = item.guidPath?.guids;

    if (guids !== undefined && guids.length > 0) {
      entries.push({ path: guids.map(guidKey), data: item });
    } else if (item.guid !== undefined) {
      entries.push({ path: [guidKey(item.guid)], data: item });
    }
  }

  return entries;
}

function matchingOverrides(
  entries: readonly OverrideEntry[],
  childKey: string,
  overrideKey: string | undefined,
) {
  const direct: FigmaKiwiOverride[] = [];
  const nested: OverrideEntry[] = [];

  for (const entry of entries) {
    const head = entry.path[0];

    if (head !== childKey && (overrideKey === undefined || head !== overrideKey)) continue;

    if (entry.path.length === 1) direct.push(entry.data);
    else nested.push({ path: entry.path.slice(1), data: entry.data });
  }

  return { direct, nested };
}

function translateNodeType(node: FigmaKiwiNodeChange): string {
  if (node.isSlot === true) return "SLOT";

  return node.type ?? "FRAME";
}

const translateFigmaArchive = Effect.fn("figma.translateArchive")(function* (
  archive: FigmaClipboardArchive,
  limits: FigmaClipboardLimits = defaultFigmaClipboardLimits,
) {
  const nodes = archive.message.nodeChanges;
  const blobs = archive.message.blobs ?? [];
  const byGuid = new Map<string, FigmaKiwiNodeChange>();
  const childrenByParent = new Map<string, FigmaKiwiNodeChange[]>();

  for (const item of nodes) {
    if (item.phase === "REMOVED") continue;
    const key = guidKey(item.guid);
    byGuid.set(key, item);
  }

  for (const item of byGuid.values()) {
    const parent = item.parentIndex?.guid;

    if (parent === undefined) continue;
    const pKey = guidKey(parent);
    const list = childrenByParent.get(pKey);

    if (list === undefined) childrenByParent.set(pKey, [item]);
    else list.push(item);
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) =>
      compareFractional(a.parentIndex?.position ?? "", b.parentIndex?.position ?? ""),
    );
  }

  let emittedNodes = 0;

  function checkBudget(depth: number): Effect.Effect<void, FigmaImportError> {
    if (depth > limits.maxDepth) {
      return Effect.fail(
        new FigmaImportError({ reason: "Figma clipboard nesting exceeds maximum depth." }),
      );
    }

    emittedNodes += 1;

    if (emittedNodes > limits.maxNodes) {
      return Effect.fail(
        new FigmaImportError({
          reason: "Figma clipboard expands to too many layers. Copy fewer instances.",
        }),
      );
    }

    return Effect.void;
  }

  function buildSceneNode(
    rawNode: FigmaKiwiNodeChange,
    parentStackMode: string | undefined,
    inheritedOverrides: readonly OverrideEntry[],
    visitedSymbols: ReadonlySet<string>,
    depth: number,
  ): Effect.Effect<FigmaSceneNode, FigmaImportError> {
    return Effect.gen(function* () {
      yield* checkBudget(depth);
      let effective = rawNode;
      const ownKey = guidKey(rawNode.guid);
      const directChildren = childrenByParent.get(ownKey) ?? [];
      let childNodes: readonly FigmaSceneNode[] = [];

      const activeOverrides = [
        ...collectOverrides(rawNode.derivedSymbolData),
        ...collectOverrides(rawNode.symbolData?.symbolOverrides),
        ...inheritedOverrides,
      ];

      if (rawNode.type === "INSTANCE") {
        const targetSymbolGuid = rawNode.overriddenSymbolID ?? rawNode.symbolData?.symbolID;
        const symbolKey = targetSymbolGuid ? guidKey(targetSymbolGuid) : undefined;

        const symbol =
          symbolKey !== undefined && !visitedSymbols.has(symbolKey)
            ? byGuid.get(symbolKey)
            : undefined;

        if (symbol !== undefined && symbolKey !== undefined) {
          effective = mergeInstanceRoot(symbol, rawNode);
          const nextVisited = new Set(visitedSymbols);
          nextVisited.add(symbolKey);
          const symbolChildren = childrenByParent.get(symbolKey) ?? [];
          const built: FigmaSceneNode[] = [];

          for (const symChild of symbolChildren) {
            const symChildKey = guidKey(symChild.guid);
            const overrideKeyStr = symChild.overrideKey ? guidKey(symChild.overrideKey) : undefined;
            const matched = matchingOverrides(activeOverrides, symChildKey, overrideKeyStr);
            let mergedChild = symChild;

            for (const entry of matched.direct) {
              mergedChild = mergeOverride(mergedChild, entry);
            }

            built.push(
              yield* buildSceneNode(
                mergedChild,
                effective.stackMode,
                matched.nested,
                nextVisited,
                depth + 1,
              ),
            );
          }

          // Preserve direct slot or extra children attached directly to the instance.
          for (const extra of directChildren) {
            built.push(
              yield* buildSceneNode(extra, effective.stackMode, [], nextVisited, depth + 1),
            );
          }

          childNodes = built;
        } else {
          const built: FigmaSceneNode[] = [];

          for (const child of directChildren) {
            built.push(
              yield* buildSceneNode(child, effective.stackMode, [], visitedSymbols, depth + 1),
            );
          }

          childNodes = built;
        }
      } else {
        const built: FigmaSceneNode[] = [];

        for (const child of directChildren) {
          built.push(
            yield* buildSceneNode(child, effective.stackMode, [], visitedSymbols, depth + 1),
          );
        }

        childNodes = built;
      }

      const nodeType = translateNodeType(effective);
      const rawWidth = effective.size?.x;
      const rawHeight = effective.size?.y;

      const minDim = Math.max(effective.strokeWeight ?? 1, 1);

      const width =
        rawWidth !== undefined && rawWidth > 0
          ? rawWidth
          : nodeType === "LINE" || nodeType === "VECTOR"
            ? minDim
            : rawWidth;

      const height =
        rawHeight !== undefined && rawHeight > 0
          ? rawHeight
          : nodeType === "LINE" || nodeType === "VECTOR"
            ? minDim
            : rawHeight;

      const geometry =
        width !== undefined && height !== undefined
          ? translateGeometry(effective, blobs, width, height)
          : { fillGeometry: undefined, strokeGeometry: undefined };

      // A pie or ring needs its own outline. A plain ellipse stays an ellipse.
      const isArc =
        nodeType === "ELLIPSE" &&
        width !== undefined &&
        height !== undefined &&
        arcOutline(width, height, effective.arcData) !== undefined;

      const type = isArc ? "VECTOR" : nodeType;

      const matrix = effective.transform;

      const relativeTransform:
        | readonly [readonly [number, number, number], readonly [number, number, number]]
        | undefined =
        matrix !== undefined
          ? [
              [matrix.m00, matrix.m01, matrix.m02],
              [matrix.m10, matrix.m11, matrix.m12],
            ]
          : undefined;

      const clipsContent =
        effective.clipsContent ??
        (effective.frameMaskDisabled !== undefined ? !effective.frameMaskDisabled : undefined);

      const cornerRadii: readonly [number, number, number, number] | undefined =
        effective.rectangleCornerRadiiIndependent === true ||
        effective.rectangleTopLeftCornerRadius !== undefined ||
        effective.rectangleTopRightCornerRadius !== undefined ||
        effective.rectangleBottomRightCornerRadius !== undefined ||
        effective.rectangleBottomLeftCornerRadius !== undefined
          ? [
              effective.rectangleTopLeftCornerRadius ?? effective.cornerRadius ?? 0,
              effective.rectangleTopRightCornerRadius ?? effective.cornerRadius ?? 0,
              effective.rectangleBottomRightCornerRadius ?? effective.cornerRadius ?? 0,
              effective.rectangleBottomLeftCornerRadius ?? effective.cornerRadius ?? 0,
            ]
          : undefined;

      const fills = translatePaints(effective.fillPaints);
      const strokes = translatePaints(effective.strokePaints);
      const effects = translateEffects(effective.effects);

      const individualStrokeWeights =
        effective.borderStrokeWeightsIndependent === true ||
        effective.borderTopWeight !== undefined ||
        effective.borderRightWeight !== undefined ||
        effective.borderBottomWeight !== undefined ||
        effective.borderLeftWeight !== undefined
          ? {
              top: effective.borderTopWeight ?? effective.strokeWeight ?? 0,
              right: effective.borderRightWeight ?? effective.strokeWeight ?? 0,
              bottom: effective.borderBottomWeight ?? effective.strokeWeight ?? 0,
              left: effective.borderLeftWeight ?? effective.strokeWeight ?? 0,
            }
          : undefined;

      const paddingTop = effective.stackVerticalPadding;
      const paddingLeft = effective.stackHorizontalPadding;
      const paddingRight = effective.stackPaddingRight ?? effective.stackHorizontalPadding;
      const paddingBottom = effective.stackPaddingBottom ?? effective.stackVerticalPadding;
      const axisSizing = resolveAxisSizing(effective, parentStackMode);

      const constraints =
        effective.horizontalConstraint !== undefined || effective.verticalConstraint !== undefined
          ? {
              ...(effective.horizontalConstraint !== undefined && {
                horizontal: effective.horizontalConstraint,
              }),
              ...(effective.verticalConstraint !== undefined && {
                vertical: effective.verticalConstraint,
              }),
            }
          : undefined;

      const textStyle = translateTextStyle(effective);

      const styleOverrideTableEntries: [string, ReturnType<typeof translateTextStyle>][] = [];

      for (const override of effective.textData?.styleOverrideTable ?? []) {
        if (override.styleID !== undefined) {
          styleOverrideTableEntries.push([String(override.styleID), translateTextStyle(override)]);
        }
      }

      const styleOverrideTable =
        styleOverrideTableEntries.length > 0
          ? Object.fromEntries(styleOverrideTableEntries)
          : undefined;

      const strokesIncluded = effective.strokesIncludedInLayout ?? effective.bordersTakeSpace;

      const sceneNode: FigmaSceneNode = {
        type,
        ...(effective.name !== undefined && { name: effective.name }),
        ...(childNodes.length > 0 && { children: childNodes }),
        ...(width !== undefined && width > 0 && { width }),
        ...(height !== undefined && height > 0 && { height }),
        ...(width !== undefined &&
          width > 0 &&
          height !== undefined &&
          height > 0 && { size: { x: width, y: height } }),
        ...(relativeTransform !== undefined && { relativeTransform }),
        ...(effective.visible !== undefined && { visible: effective.visible }),
        ...(effective.locked !== undefined && { locked: effective.locked }),
        ...(effective.opacity !== undefined && { opacity: effective.opacity }),
        ...(clipsContent !== undefined && { clipsContent }),
        ...(effective.stackMode !== undefined && { layoutMode: effective.stackMode }),
        ...(effective.stackPositioning !== undefined && {
          layoutPositioning: effective.stackPositioning,
        }),
        ...(axisSizing.horizontal !== undefined && {
          layoutSizingHorizontal: axisSizing.horizontal,
        }),
        ...(axisSizing.vertical !== undefined && { layoutSizingVertical: axisSizing.vertical }),
        ...(effective.minWidth !== undefined && { minWidth: effective.minWidth }),
        ...(effective.maxWidth !== undefined && { maxWidth: effective.maxWidth }),
        ...(effective.minHeight !== undefined && { minHeight: effective.minHeight }),
        ...(effective.maxHeight !== undefined && { maxHeight: effective.maxHeight }),
        ...(effective.stackPrimaryAlignItems !== undefined && {
          primaryAxisAlignItems: effective.stackPrimaryAlignItems,
        }),
        ...(effective.stackCounterAlignItems !== undefined && {
          counterAxisAlignItems: effective.stackCounterAlignItems,
        }),
        ...(effective.stackCounterAlignContent !== undefined && {
          counterAxisAlignContent: effective.stackCounterAlignContent,
        }),
        ...(effective.stackSpacing !== undefined && { itemSpacing: effective.stackSpacing }),
        ...(effective.stackWrap !== undefined && { layoutWrap: effective.stackWrap }),
        ...(effective.stackCounterSpacing !== undefined && {
          counterAxisSpacing: effective.stackCounterSpacing,
        }),
        ...(paddingTop !== undefined && { paddingTop }),
        ...(paddingRight !== undefined && { paddingRight }),
        ...(paddingBottom !== undefined && { paddingBottom }),
        ...(paddingLeft !== undefined && { paddingLeft }),
        ...(constraints !== undefined && { constraints }),
        ...(effective.cornerRadius !== undefined && { cornerRadius: effective.cornerRadius }),
        ...(cornerRadii !== undefined && { rectangleCornerRadii: cornerRadii }),
        ...(fills !== undefined && { fills }),
        ...(strokes !== undefined && { strokes }),
        ...(effective.strokeWeight !== undefined && { strokeWeight: effective.strokeWeight }),
        ...(effective.strokeAlign !== undefined && { strokeAlign: effective.strokeAlign }),
        strokeCap: lineEnd(effective),
        strokeJoin: effective.strokeJoin ?? "MITER",
        ...(effective.booleanOperation !== undefined && {
          booleanOperation: effective.booleanOperation,
        }),
        ...(individualStrokeWeights !== undefined && { individualStrokeWeights }),
        ...(effective.dashPattern !== undefined && { strokeDashes: effective.dashPattern }),
        ...(strokesIncluded !== undefined && { strokesIncludedInLayout: strokesIncluded }),
        ...(effective.textData !== undefined && { characters: effective.textData.characters }),
        ...(effective.textAutoResize !== undefined && {
          textAutoResize: effective.textAutoResize,
        }),
        ...(effective.textTruncation !== undefined && {
          textTruncation: effective.textTruncation,
        }),
        ...(effective.maxLines !== undefined && { maxLines: effective.maxLines }),
        ...(Object.keys(textStyle).length > 0 && { style: textStyle }),
        ...(effective.textData?.characterStyleIDs !== undefined && {
          characterStyleOverrides: effective.textData.characterStyleIDs,
        }),
        ...(styleOverrideTable !== undefined && { styleOverrideTable }),
        ...(geometry.fillGeometry !== undefined && { fillGeometry: geometry.fillGeometry }),
        ...(geometry.strokeGeometry !== undefined && { strokeGeometry: geometry.strokeGeometry }),
        ...(effects !== undefined && { effects }),
        ...(effective.mask === true && { isMask: true }),
        ...(effective.blendMode !== undefined && { blendMode: effective.blendMode }),
      };

      return sceneNode;
    });
  }

  // Locate top-level roots, skipping INTERNAL_ONLY_CANVAS used only for component symbol definitions.
  const documentNode = [...byGuid.values()].find((item) => item.type === "DOCUMENT");
  const topNodes: FigmaKiwiNodeChange[] = [];

  if (documentNode !== undefined) {
    const canvases = childrenByParent.get(guidKey(documentNode.guid)) ?? [];

    for (const canvas of canvases) {
      if (canvas.internalOnly === true || canvas.name === "Internal Only Canvas") continue;

      if (canvas.type === "CANVAS") {
        for (const child of childrenByParent.get(guidKey(canvas.guid)) ?? []) {
          topNodes.push(child);
        }
      } else {
        topNodes.push(canvas);
      }
    }
  } else {
    for (const item of byGuid.values()) {
      const parentGuid = item.parentIndex?.guid;

      if (parentGuid === undefined || !byGuid.has(guidKey(parentGuid))) {
        if (item.internalOnly !== true) topNodes.push(item);
      }
    }

    topNodes.sort((a, b) =>
      compareFractional(a.parentIndex?.position ?? "", b.parentIndex?.position ?? ""),
    );
  }

  if (topNodes.length === 0) {
    return yield* new FigmaImportError({ reason: "Invalid Figma data. No layers changed." });
  }

  const roots: FigmaSceneNode[] = [];

  for (const top of topNodes) {
    roots.push(yield* buildSceneNode(top, undefined, [], new Set(), 0));
  }

  return roots;
});

/** Convert a decoded Figma Kiwi clipboard archive into Draftroom layers via the shared converter. */
export const importFigmaArchive = Effect.fn("figma.importArchive")(function* (
  archive: FigmaClipboardArchive,
  fresh: () => LayerId,
  limits: FigmaClipboardLimits = defaultFigmaClipboardLimits,
): Effect.fn.Return<FigmaImportResult, FigmaImportError> {
  const roots = yield* translateFigmaArchive(archive, limits);

  return yield* importFigmaRoots(roots, fresh, { name: roots[0]?.name ?? "Figma paste" });
});
