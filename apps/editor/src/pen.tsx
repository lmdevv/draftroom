import { useLayoutEffect, useState, type RefObject } from "react";
import {
  editableRoots,
  type Anchor,
  type Command,
  type Layer,
  type LayerId,
  type Point,
  type PageFill,
  type Sheet,
} from "@draftroom/core";
import { indexScene, insideParent, localPoint, type Scene } from "./geometry.ts";
import { relativePose, worldPose } from "./hierarchy.ts";
import { pixelSnapping } from "./pixel-snapping.ts";
import { penPath, refitPath, toggleCurve, penDrag, type Contour } from "./pen-motion.ts";
import { pathData, sizedContours } from "./path-geometry.ts";
import type { Tool } from "./panels.tsx";
import { session } from "./session.ts";
import { readableColor } from "./text-defaults.ts";
import "./pen.css";

type Mode =
  | {
      kind: "draw";
      scene: Scene;
      parent: LayerId | null;
      nodes: readonly Anchor[];
      source: Sheet["layers"];
      previous: ReadonlySet<LayerId>;
    }
  | {
      kind: "edit";
      source: Sheet["layers"];
      scene: Scene;
      id: LayerId;
      selected: number;
      contour: number;
    };

type Drag = {
  source: readonly Anchor[];
  motion: ReturnType<typeof penDrag>;
  result: ReturnType<ReturnType<typeof penDrag>>;
};

type Pose = Point & { rotation: number };

type Frame = { pose: Pose; toLocal: (point: Point) => Point };

function drawing(scene: Scene, parent: LayerId | null): Frame {
  return {
    pose: worldPose(scene, parent, { x: 0, y: 0 }),
    toLocal: (point) => insideParent(scene, parent, point),
  };
}

function editing(scene: Scene, layer: Layer): Frame {
  const world = { ...layer, ...relativePose(scene, layer, null, { x: 0, y: 0 }) };
  const radians = (world.rotation * Math.PI) / 180;

  const x =
    world.x + (world.width * (1 - Math.cos(radians)) + world.height * Math.sin(radians)) / 2;

  const y =
    world.y + (world.height * (1 - Math.cos(radians)) - world.width * Math.sin(radians)) / 2;

  return { pose: { x, y, rotation: world.rotation }, toLocal: localPoint(world) };
}

function editCommand(layer: Layer, contour: Contour, index: number): Command {
  return { kind: "change", edits: new Map([[layer.id, refitPath(layer, contour, index)]]) };
}

function targetOf(target: EventTarget | null) {
  if (!(target instanceof Element)) return undefined;
  const part = target.getAttribute("data-pen");
  const index = Number(target.getAttribute("data-index"));

  if (!Number.isInteger(index) || index < 0) return undefined;

  if (part === "node" || part === "incoming" || part === "outgoing" || part === "segment")
    return {
      index,
      part,
      contour: Number(target.closest("[data-contour]")?.getAttribute("data-contour") ?? 0),
    } as const;

  return undefined;
}

type Options = {
  doc: Sheet;
  pageFill: PageFill | undefined;
  stage: RefObject<HTMLElement | null>;
  tool: Tool;
  zoom: number;
  snap: boolean;
  selection: ReadonlySet<LayerId>;
  select: (selection: Set<LayerId>) => void;
  choose: (tool: Tool) => void;
  fresh: () => LayerId;
};

/** Drawing stays local until completion. Editing previews one change against the pressed path. */
export function usePen({
  doc,
  pageFill,
  stage,
  tool,
  zoom,
  snap,
  selection,
  select,
  choose,
  fresh,
}: Options) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);

  // Flex and grid paths retain free-position coordinates in the file. Re-measure after
  // a committed edit reflows the frame, keeping the pressed scene stable during a drag.
  useLayoutEffect(() => {
    if (mode?.kind !== "edit" || mode.source === doc.layers) return;
    setMode({ ...mode, source: doc.layers, scene: indexScene(doc, stage.current ?? undefined) });
  }, [mode, doc, stage]);

  const saved =
    mode?.kind === "edit" && selection.size === 1 && selection.has(mode.id)
      ? editableRoots(doc.layers, selection)[0]
      : undefined;

  const layer = saved && mode ? mode.scene.byId.get(saved.id) : undefined;

  const frame =
    mode?.kind === "draw"
      ? drawing(mode.scene, mode.parent)
      : mode && layer
        ? editing(mode.scene, layer)
        : undefined;

  const contours =
    mode?.kind === "draw"
      ? [{ nodes: mode.nodes, closed: false }]
      : layer?.path
        ? sizedContours(layer.path, layer)
        : [];

  const current = mode?.kind === "edit" ? mode.contour : 0;
  const contour = contours[current];

  const nodes = drag?.result.nodes ?? contour?.nodes ?? [];

  const selected =
    drag?.result.selected ?? (mode?.kind === "edit" ? mode.selected : nodes.length - 1);

  const pixels = pixelSnapping(snap);

  function reset() {
    setMode(null);
    setDrag(null);
    setCursor(null);
  }

  if (
    mode &&
    (mode.kind === "draw"
      ? tool !== "Path" || mode.source !== doc.layers
      : tool !== "Select" || !layer?.path)
  )
    reset();

  function finishDrawing(closed: boolean) {
    if (mode?.kind !== "draw" || nodes.length < (closed ? 3 : 2)) return;
    const id = fresh();
    // Drawing cleared the selection, but undo should bring back what was selected before.
    session.select(mode.previous);
    const color = readableColor(mode.scene, mode.parent, pageFill);
    session.dispatch({
      kind: "add",
      layers: [penPath(id, mode.parent, { nodes, closed }, color)],
    });
    reset();
    select(new Set([id]));
    choose("Select");
  }

  function commit(next: readonly Anchor[], index: number) {
    if (mode?.kind !== "edit" || !layer || !contour) return;

    if (next !== contour.nodes)
      session.dispatch(
        editCommand(layer, { closed: contour.closed && next.length > 2, nodes: next }, current),
      );
    setMode({ ...mode, selected: index });
  }

  function begin(scene: Scene, parent: LayerId | null, world: Point, target: EventTarget) {
    const hit = targetOf(target);

    if (mode?.kind === "edit" && (!hit || !frame || !contour)) {
      reset();

      return false;
    }

    if (tool !== "Path" && mode?.kind !== "edit") return false;

    if (mode?.kind === "draw" && hit?.part === "node") {
      if (hit.index === 0 && nodes.length >= 3) {
        finishDrawing(true);

        return true;
      }

      if (hit.index === nodes.length - 1 && nodes.length >= 2) {
        finishDrawing(false);

        return true;
      }
    }

    if (!mode) {
      select(new Set());
      setMode({ kind: "draw", scene, parent, nodes: [], source: doc.layers, previous: selection });
    }

    const point = (frame ?? drawing(scene, parent)).toLocal(world);
    const part = mode?.kind === "edit" && hit ? hit.part : "add";
    const index = part === "add" ? nodes.length : (hit?.index ?? 0);
    const origin = pixels.point(point);
    const at = hit?.contour ?? current;
    const source = contours[at]?.nodes ?? [];

    if (mode?.kind === "edit" && at !== current) setMode({ ...mode, contour: at, selected: index });
    const motion = penDrag(source, index, part, origin, zoom);
    setDrag({ source, motion, result: motion(origin, false) });
    setCursor(null);

    return true;
  }

  function move(world: Point, alt: boolean, finish: boolean) {
    if (!frame || !mode) return;
    const point = pixels.point(frame.toLocal(world));

    if (!drag) {
      if (mode.kind === "draw") setCursor(point);

      return;
    }

    const result = drag.motion(point, alt);

    if (!finish) {
      setDrag({ ...drag, result });

      return;
    }

    setDrag(null);

    if (mode.kind === "draw") setMode({ ...mode, nodes: result.nodes });
    else if (result.nodes === drag.source) setMode({ ...mode, selected: result.selected });
    else commit(result.nodes, result.selected);
  }

  function key(e: KeyboardEvent) {
    if (
      !mode ||
      e.isComposing ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    )
      return false;

    if (e.key === "Escape" || e.key === "Enter") {
      if (mode.kind === "draw" && nodes.length >= 2) finishDrawing(false);
      else if (drag && mode.kind === "edit") setDrag(null);
      else {
        reset();
        choose("Select");
      }

      return true;
    }

    if (
      e.key === "Delete" ||
      e.key === "Backspace" ||
      (mode.kind === "draw" && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z")
    ) {
      if (drag) return true;

      if (mode.kind === "draw") {
        if (nodes.length <= 1) reset();
        else setMode({ ...mode, nodes: nodes.slice(0, -1) });
      } else if (nodes.length > 2 && selected >= 0 && selected < nodes.length)
        commit(nodes.toSpliced(selected, 1), Math.max(0, selected - 1));

      return true;
    }

    // Leaving the page would drop the unfinished path without an undo step.
    return mode.kind === "draw" && nodes.length > 0 && (e.key === "PageDown" || e.key === "PageUp");
  }

  function doubleClick(target: Element) {
    const hit = targetOf(target);

    if (!hit || mode?.kind !== "edit" || !contour) return false;

    if (hit.part === "node") commit(toggleCurve(contour, hit.index), hit.index);

    return true;
  }

  const preview =
    layer && drag && drag.source !== drag.result.nodes && contour
      ? editCommand(layer, { ...contour, nodes }, current)
      : null;

  return {
    begin,
    move,
    key,
    doubleClick,
    preview,
    active: mode !== null,
    dragging: drag !== null,
    cancel: () => setDrag(null),
    edit: (scene: Scene, id: LayerId) => {
      setMode({ kind: "edit", source: doc.layers, id, scene, selected: 0, contour: 0 });
      setDrag(null);
    },
    overlay: frame
      ? contours.map((part, index) => (
          <PenOverlay
            key={index}
            contourIndex={index}
            nodes={index === current ? nodes : part.nodes}
            closed={part.closed}
            zoom={zoom}
            pose={frame.pose}
            selected={current === index ? selected : -1}
            draft={mode?.kind === "draw"}
            cursor={cursor}
          />
        ))
      : null,
    hint:
      tool === "Path"
        ? nodes.length === 0
          ? "Click to add points · Drag for curves"
          : "Enter or Esc to finish · Click the first point to close"
        : mode?.kind === "edit"
          ? "Click a segment to add a point · Drag to bend · Esc to finish"
          : null,
  };
}

function PenOverlay({
  contourIndex,
  nodes,
  closed,
  zoom,
  pose,
  selected,
  draft,
  cursor,
}: Contour & {
  contourIndex: number;
  zoom: number;
  pose: Pose;
  selected: number;
  draft: boolean;
  cursor: Point | null;
}) {
  const unit = 1 / zoom;
  const last = nodes.at(-1);

  return (
    <svg
      className="pen-overlay"
      data-contour={contourIndex}
      width="1"
      height="1"
      style={{ left: pose.x, top: pose.y, transform: "rotate(" + String(pose.rotation) + "deg)" }}
    >
      {draft && last && cursor ? (
        <path d={pathData([last, cursor], false)} strokeDasharray={4 * unit} strokeWidth={unit} />
      ) : null}
      <path d={pathData(nodes, closed)} strokeWidth={(draft ? 2 : 1) * unit} />
      {!draft
        ? nodes.map((node, index) => {
            const next = nodes[index + 1] ?? (closed ? nodes[0] : undefined);

            return next ? (
              <path
                key={index}
                data-pen="segment"
                data-index={index}
                d={pathData([node, next], false)}
                stroke="transparent"
                strokeWidth={12 * unit}
              />
            ) : null;
          })
        : null}
      {nodes.map((node, index) => (
        <g key={index}>
          {index === selected
            ? (["incoming", "outgoing"] as const).map((side) => {
                const handle = node[side];

                if (!handle) return null;

                const x = node.x + handle.x,
                  y = node.y + handle.y;

                return (
                  <g key={side}>
                    <line x1={node.x} y1={node.y} x2={x} y2={y} strokeWidth={unit} />
                    <circle
                      data-pen={side}
                      data-index={index}
                      cx={x}
                      cy={y}
                      r={4 * unit}
                      strokeWidth={1.5 * unit}
                    />
                  </g>
                );
              })
            : null}
          <rect
            data-pen="node"
            data-index={index}
            data-active={index === selected}
            x={node.x - 4 * unit}
            y={node.y - 4 * unit}
            width={8 * unit}
            height={8 * unit}
            rx={(index === 0 && draft ? 4 : 1.5) * unit}
            strokeWidth={1.5 * unit}
          />
        </g>
      ))}
    </svg>
  );
}
