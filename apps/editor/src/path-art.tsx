import { hasStack, stackStyle, visibleStroke, type Layer, type VectorPath } from "@draftroom/core";
import { memo, useContext, type CSSProperties } from "react";
import { Predicate } from "effect";
import { pathData, sizedContours } from "./path-geometry.ts";
import { shaderSurface } from "./shader-render.ts";
import { StillPixelRatio } from "./still-pictures.ts";

/** Resolved native SVG path geometry, paint attributes, and optional rich-fill clip surface. */
export type PathArtwork = {
  readonly ink: {
    readonly d: string;
    readonly fill: string;
    readonly fillOpacity: number;
    readonly stroke: string;
    readonly strokeWidth: number;
    readonly strokeOpacity: number;
    readonly fillRule: "evenodd" | "nonzero";
    readonly strokeLinecap: "butt" | "round" | "square";
    readonly strokeLinejoin: "round" | "bevel" | "miter";
    readonly vectorEffect?: "non-scaling-stroke";
  };
  readonly surface: CSSProperties | undefined;
  readonly viewport: {
    readonly viewBox: string;
    readonly width: "100%";
    readonly height: "100%";
    readonly preserveAspectRatio: "none";
    readonly overflow: "visible";
  };
};

/**
 * Resolve native vector path coordinates and SVG presentation attributes for a resized layer.
 *
 * Contours project into the layer's exact `width × height` viewBox so non-uniform container
 * resizing scales geometry proportionally while keeping uniform stroke widths undistorted.
 */
export function pathArtwork(
  layer: Layer,
  path: VectorPath,
  pixelRatio = 1,
  time?: number,
): PathArtwork {
  const line = visibleStroke(layer.border);

  const d = sizedContours(path, layer)
    .map((part) => pathData(part.nodes, part.closed))
    .join(" ");

  const rich = hasStack(layer) || (!Predicate.isString(layer.fill) && layer.fillEnabled !== false);

  const surface = rich
    ? {
        ...stackStyle(layer, shaderSurface(pixelRatio, time)),
        width: "100%",
        height: "100%",
        clipPath: (path.fillRule === "evenodd" ? 'path(evenodd, "' : 'path("') + d + '")',
      }
    : undefined;

  const baseInk = {
    d,
    fill: rich
      ? "transparent"
      : Predicate.isString(layer.fill) && layer.fillEnabled !== false
        ? layer.fill
        : "none",
    fillOpacity: layer.fillOpacity ?? 1,
    stroke: line?.color ?? "none",
    strokeWidth: line?.width ?? 0,
    strokeOpacity: line?.opacity ?? 1,
    fillRule: path.fillRule ?? "nonzero",
    strokeLinecap: path.lineCap ?? "round",
    strokeLinejoin: path.lineJoin ?? "round",
  } as const;

  const ink: PathArtwork["ink"] =
    path.vectorEffect === "non-scaling-stroke"
      ? { ...baseInk, vectorEffect: "non-scaling-stroke" }
      : baseInk;

  return {
    ink,
    surface,
    viewport: {
      viewBox: [0, 0, layer.width, layer.height].join(" "),
      width: "100%",
      height: "100%",
      preserveAspectRatio: "none",
      overflow: "visible",
    },
  };
}

/** Shape hit testing follows the painted curve, including open strokes. */
export const PathArt = memo(function PathArt({
  layer,
  path,
}: {
  readonly layer: Layer;
  readonly path: VectorPath;
}) {
  const { viewport, surface, ink } = pathArtwork(layer, path, useContext(StillPixelRatio));

  return (
    <svg {...viewport} style={{ display: "block", pointerEvents: "none" }}>
      {surface ? (
        <foreignObject width={layer.width} height={layer.height}>
          <div style={surface} />
        </foreignObject>
      ) : null}
      <path {...ink} style={{ pointerEvents: layer.locked ? "none" : "visiblePainted" }} />
    </svg>
  );
});

const namespace = "http://www.w3.org/2000/svg";

/** Build native SVG in the destination document for image, web and vector exports. */
export function pathElement(
  doc: Document,
  layer: Layer,
  path: VectorPath,
  style?: (element: HTMLElement, properties: CSSProperties) => void,
  pixelRatio = 1,
  time?: number,
) {
  const { viewport, surface, ink } = pathArtwork(layer, path, pixelRatio, time);
  const svg = doc.createElementNS(namespace, "svg");

  for (const [key, value] of Object.entries(viewport)) svg.setAttribute(key, value);

  if (surface) {
    const panel = doc.createElementNS(namespace, "foreignObject");
    panel.setAttribute("width", String(layer.width));
    panel.setAttribute("height", String(layer.height));
    const div = doc.createElement("div");

    if (style) style(div, surface);
    else Object.assign(div.style, surface);
    panel.append(div);
    svg.append(panel);
  }

  const curve = doc.createElementNS(namespace, "path");

  for (const [key, value] of Object.entries(ink)) {
    curve.setAttribute(
      key.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase()),
      String(value),
    );
  }

  svg.append(curve);

  return svg;
}
