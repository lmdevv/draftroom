import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { LayerId, type Box, type Camera, type Sheet } from "@draftroom/core";
import type { GuideFrame } from "./smart-guides.ts";
import { distances, type Distances, type Measurement } from "./distances.ts";
import { canvasLayer, indexScene, type Scene } from "./geometry.ts";
import { isArtboardBody, pointerTarget } from "./selection.ts";
import { selectionBounds } from "./viewport.ts";

function distanceLabel({ start, end, axis }: Measurement) {
  const value = Math.abs(end[axis] - start[axis]);

  return value < 0.01 ? "<0.01" : String(Number(value.toFixed(2)));
}

function Guide({
  measure,
  camera,
  label: side,
}: {
  measure: Measurement;
  camera: Camera;
  /** Where the number of a horizontal line goes. */
  label: "above" | "below";
}) {
  const { start, end, axis } = measure;
  const x1 = camera.x + start.x * camera.zoom;
  const x2 = camera.x + end.x * camera.zoom;
  const y1 = camera.y + start.y * camera.zoom;
  const y2 = camera.y + end.y * camera.zoom;
  const label = distanceLabel(measure);
  const width = label.length * 7 + 10;
  const x = (x1 + x2) / 2 + (axis === "y" ? width / 2 + 6 : 0);
  const y = (y1 + y2) / 2 + (axis === "x" ? (side === "above" ? -15 : 16) : 0);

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

type Comparison = { readonly boxes: readonly [Box, Box]; readonly guides: Distances };

function Extension({ line: { axis, start, end }, camera }: { line: Measurement; camera: Camera }) {
  const x = camera.x + start.x * camera.zoom;
  const y = camera.y + start.y * camera.zoom;

  return (
    <path
      d={
        "M" +
        String(x) +
        " " +
        String(y) +
        (axis === "x" ? "H" : "V") +
        String(camera[axis] + end[axis] * camera.zoom)
      }
      stroke="currentColor"
      strokeDasharray="4 4"
    />
  );
}

function compare(
  doc: Sheet,
  stage: HTMLElement,
  outlines: ReadonlySet<LayerId>,
  id: LayerId,
): Comparison | null {
  const measured = indexScene(doc, stage);
  const target = selectionBounds(measured, new Set([id]));
  const source = selectionBounds(measured, outlines);

  if (source === undefined || target === undefined) return null;
  const guides = distances(source, target);

  return guides.measures.length === 0 ? null : { boxes: [source, target], guides };
}

/** Resolve hover once for both the outline and Alt measurements, including stationary key changes. */
export function HoverFeedback({
  camera,
  doc,
  scene,
  selection,
  outlines,
  deep,
  measuring,
}: {
  camera: Camera;
  doc: Sheet;
  scene: Scene;
  selection: ReadonlySet<LayerId>;
  outlines: ReadonlySet<LayerId>;
  deep: boolean;
  measuring: boolean;
}) {
  const description = useId();
  const svg = useRef<SVGSVGElement>(null);
  const highlighted = useRef<HTMLElement | undefined>(undefined);
  const [comparison, show] = useState<Comparison | null>(null);

  const clear = useEffectEvent(() => {
    highlighted.current?.removeAttribute("data-hovered");
    highlighted.current = undefined;
    show(null);
  });

  const highlight = useEffectEvent((stage: HTMLElement, element: Element | undefined) => {
    const hovered = element === undefined ? null : canvasLayer(element);
    const id = hovered?.dataset.id;

    const layer =
      id === undefined
        ? undefined
        : pointerTarget(scene, LayerId.make(id), selection, deep ? "deep" : "shallow");

    const body =
      layer !== undefined &&
      !measuring &&
      element?.closest("[data-artboard]") === null &&
      isArtboardBody(scene, layer, selection);

    if (layer === undefined || body || outlines.has(layer.id)) {
      clear();

      return;
    }

    const target =
      hovered?.closest<HTMLElement>('[data-id="' + CSS.escape(layer.id) + '"]') ?? undefined;

    if (target !== highlighted.current) {
      highlighted.current?.removeAttribute("data-hovered");
      target?.setAttribute("data-hovered", "");
      highlighted.current = target;
    }

    show(measuring ? compare(doc, stage, outlines, layer.id) : null);
  });

  const refresh = useEffectEvent((stage: HTMLElement) => {
    const hovered = stage.querySelectorAll("[data-id]:hover, [data-artboard]:hover");
    highlight(stage, hovered[hovered.length - 1]);
  });

  useLayoutEffect(() => {
    const stage = svg.current?.parentElement;

    if (!stage) return undefined;

    const enter = (event: PointerEvent) =>
      highlight(stage, event.target instanceof Element ? event.target : undefined);

    const onScroll = () => refresh(stage);

    stage.addEventListener("pointerover", enter);
    stage.addEventListener("pointerleave", clear);
    stage.addEventListener("scroll", onScroll, true);

    return () => {
      highlighted.current?.removeAttribute("data-hovered");
      highlighted.current = undefined;
      stage.removeEventListener("pointerover", enter);
      stage.removeEventListener("pointerleave", clear);
      stage.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  useLayoutEffect(() => {
    const stage = svg.current?.parentElement;

    if (!stage) return;
    refresh(stage);
  }, [doc, scene, selection, outlines, deep, measuring]);

  useLayoutEffect(() => {
    if (!measuring) return;
    const stage = svg.current?.parentElement;

    if (!stage) return;
    refresh(stage);
  }, [camera, measuring]);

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
            {comparison.guides.measures
              .map(
                (guide) =>
                  (guide.axis === "x" ? "Horizontal " : "Vertical ") + distanceLabel(guide) + " px",
              )
              .join(", ")}
          </desc>
          {comparison.boxes.map((box, index) => (
            <rect
              key={index === 0 ? "selection" : "target"}
              x={camera.x + box.x * camera.zoom}
              y={camera.y + box.y * camera.zoom}
              width={box.width * camera.zoom}
              height={box.height * camera.zoom}
              stroke="currentColor"
              fill="none"
            />
          ))}
          {comparison.guides.extensions.map((line) => (
            <Extension
              key={line.axis + String(line.start.x) + "," + String(line.start.y)}
              line={line}
              camera={camera}
            />
          ))}
          {comparison.guides.measures.map((measure) => (
            <Guide
              key={measure.axis + String(measure.start[measure.axis])}
              measure={measure}
              camera={camera}
              label="below"
            />
          ))}
        </>
      ) : null}
    </svg>
  );
}

/** Alignment lives above the canvas, outside the document and export tree. */
export function SnapFeedback({ guides, camera }: { guides: GuideFrame; camera: Camera }) {
  const { origin, lines, gaps } = guides;
  const x = camera.x + origin.x * camera.zoom;
  const y = camera.y + origin.y * camera.zoom;
  const local = { x: 0, y: 0, zoom: camera.zoom };

  return (
    <svg className="measurements" role="img" aria-label="Smart guides" width="100%" height="100%">
      <g
        transform={
          "matrix(" +
          [origin.matrix.a, origin.matrix.b, origin.matrix.c, origin.matrix.d, x, y].join(" ") +
          ")"
        }
      >
        {lines.map(({ axis, start, end }) => {
          const x1 = start.x * camera.zoom,
            y1 = start.y * camera.zoom,
            x2 = end.x * camera.zoom,
            y2 = end.y * camera.zoom;

          return (
            <g
              key={axis + String(start.x) + "," + String(start.y)}
              stroke="currentColor"
              fill="none"
            >
              <line x1={x1} y1={y1} x2={x2} y2={y2} />
              <path
                transform={"translate(" + String(x1) + " " + String(y1) + ")"}
                d="M-3 -3L3 3M-3 3L3 -3"
              />
              <path
                transform={"translate(" + String(x2) + " " + String(y2) + ")"}
                d="M-3 -3L3 3M-3 3L3 -3"
              />
            </g>
          );
        })}
        {gaps.map((measure) => (
          <Guide
            key={measure.axis + String(measure.start[measure.axis])}
            measure={measure}
            camera={local}
            label="above"
          />
        ))}
      </g>
    </svg>
  );
}
