import { visibleStroke, type Layer, type VectorPath } from "@draftroom/core";
import type { CSSProperties } from "react";
import { Predicate } from "effect";
import { pathData, sizedContours } from "./path-geometry.ts";
import { hasStack, stackStyle } from "./stack-style.ts";
import { exportBounds } from "./hierarchy.ts";

function artwork(layer: Layer, path: VectorPath) {
  const line = visibleStroke(layer.border);

  const d = sizedContours(path, layer)
    .map((part) => pathData(part.nodes, part.closed))
    .join(" ");

  const rich = hasStack(layer) || (!Predicate.isString(layer.fill) && layer.fillEnabled !== false);

  const surface = rich
    ? {
        ...stackStyle(layer),
        width: "100%",
        height: "100%",
        clipPath: (path.fillRule === "evenodd" ? 'path(evenodd, "' : 'path("') + d + '")',
      }
    : undefined;

  const ink = {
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
export function PathArt({ layer, path }: { layer: Layer; path: VectorPath }) {
  const { viewport, surface, ink } = artwork(layer, path);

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
}

const namespace = "http://www.w3.org/2000/svg";

/** Build native SVG in the destination document for image, web and vector exports. */
export function pathElement(
  doc: Document,
  layer: Layer,
  path: VectorPath,
  style?: (element: HTMLElement, properties: CSSProperties) => void,
) {
  const { viewport, surface, ink } = artwork(layer, path);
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

/** Include the full rotated stroke while retaining editable path commands. */
export function pathFile(layer: Layer, path: VectorPath) {
  const bounds = exportBounds({ ...layer, x: 0, y: 0 });
  const root = document.createElementNS(namespace, "svg");
  root.setAttribute("width", String(bounds.width));
  root.setAttribute("height", String(bounds.height));
  root.setAttribute("viewBox", [bounds.x, bounds.y, bounds.width, bounds.height].join(" "));
  const group = document.createElementNS(namespace, "g");
  group.setAttribute(
    "transform",
    "rotate(" + [layer.rotation, layer.width / 2, layer.height / 2].join(" ") + ")",
  );
  group.setAttribute("opacity", String(layer.opacity));
  group.append(...Array.from(pathElement(document, layer, path).children));
  root.append(group);

  return new XMLSerializer().serializeToString(root);
}
