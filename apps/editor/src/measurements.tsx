import { useId, useLayoutEffect, useRef, useState } from "react";
import { LayerId, type Box, type Camera, type Sheet } from "@draftroom/core";
import { distances, type Measurement } from "./distances.ts";
import { indexScene } from "./geometry.ts";
import { pointerTarget } from "./selection.ts";
import { selectionBounds } from "./viewport.ts";

function distanceLabel({ start, end, axis }: Measurement) {
  const value = Math.abs(end[axis] - start[axis]);

  return value < 0.01 ? "<0.01" : String(Number(value.toFixed(2)));
}

function Guide({ measure, camera }: { measure: Measurement; camera: Camera }) {
  const { start, end, axis } = measure;
  const x1 = camera.x + start.x * camera.zoom;
  const x2 = camera.x + end.x * camera.zoom;
  const y1 = camera.y + start.y * camera.zoom;
  const y2 = camera.y + end.y * camera.zoom;
  const label = distanceLabel(measure);
  const width = label.length * 7 + 10;
  const x = (x1 + x2) / 2 + (axis === "y" ? width / 2 + 6 : 0);
  const y = (y1 + y2) / 2 - (axis === "x" ? 15 : 0);

  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" />
      <rect x={x - width / 2} y={y - 9} rx={4} width={width} height={18} fill="currentColor" />
      <text x={x} y={y + 4} fill="white" textAnchor="middle">
        {label}
      </text>
    </g>
  );
}

type Comparison = { readonly target: Box; readonly guides: readonly Measurement[] };

/** While Alt is held, measure the current hover even if the pointer hasn't moved. */
export function Measurements({
  camera,
  doc,
  selection,
}: {
  camera: Camera;
  doc: Sheet;
  selection: ReadonlySet<LayerId>;
}) {
  const description = useId();
  const svg = useRef<SVGSVGElement>(null);
  const [comparison, show] = useState<Comparison | null>(null);

  useLayoutEffect(() => {
    const stage = svg.current?.parentElement;

    if (!stage) return undefined;

    function measure(element: HTMLElement) {
      const hovered = element.querySelectorAll<HTMLElement>("[data-id]:hover");
      const id = hovered[hovered.length - 1]?.dataset.id;

      if (id === undefined) return null;
      const scene = indexScene(doc, element);
      const layer = pointerTarget(scene, LayerId.make(id), selection, false);

      if (layer === undefined || selection.has(layer.id)) return null;
      const target = selectionBounds(scene, new Set([layer.id]));
      const source = selectionBounds(scene, selection);

      if (source === undefined || target === undefined) return null;
      const guides = distances(source, target);

      return guides.length === 0 ? null : { target, guides };
    }

    const refresh = () => show(measure(stage));
    const clear = () => show(null);
    refresh();
    stage.addEventListener("pointerover", refresh);
    stage.addEventListener("pointerleave", clear);
    stage.addEventListener("scroll", refresh, true);

    return () => {
      stage.removeEventListener("pointerover", refresh);
      stage.removeEventListener("pointerleave", clear);
      stage.removeEventListener("scroll", refresh, true);
    };
  }, [camera, doc, selection]);

  return (
    <svg
      className="measurements"
      width="100%"
      height="100%"
      ref={svg}
      role="img"
      aria-label="Layer measurements"
      aria-describedby={comparison === null ? undefined : description}
      aria-hidden={comparison === null}
    >
      {comparison !== null ? (
        <>
          <desc id={description}>
            {comparison.guides
              .map(
                (guide) =>
                  (guide.axis === "x" ? "Horizontal " : "Vertical ") + distanceLabel(guide) + " px",
              )
              .join(", ")}
          </desc>
          <rect
            x={camera.x + comparison.target.x * camera.zoom}
            y={camera.y + comparison.target.y * camera.zoom}
            width={comparison.target.width * camera.zoom}
            height={comparison.target.height * camera.zoom}
            stroke="currentColor"
            fill="none"
          />
          {comparison.guides.map((measure) => (
            <Guide
              key={measure.axis + String(measure.start[measure.axis])}
              measure={measure}
              camera={camera}
            />
          ))}
        </>
      ) : null}
    </svg>
  );
}
