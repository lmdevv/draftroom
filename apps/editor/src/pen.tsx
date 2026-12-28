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
import {
  ancestry,
  indexScene,
  insideParent,
  isDrawing,
  localPoint,
  type Scene,
} from "./geometry.ts";
import { relativePose, worldPose } from "./hierarchy.ts";
import { pixelSnapping } from "./pixel-snapping.ts";
import {
  isSvgContainer,
  penDrag,
  penPath,
  refitPath,
  svgWrapper,
  toggleCurve,
  type Contour,
} from "./pen-motion.ts";
import { pathData, sizedContours } from "./path-geometry.ts";
import type { Tool } from "./panels.tsx";
import { session } from "./session.ts";
import { readableColor } from "./text-defaults.ts";
import "./pen.css";

type EditTool = "move" | "pen";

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
      tool: EditTool;
      source: Sheet["layers"];
      scene: Scene;
      id: LayerId;
      selected: number;
      contour: number;
      end: "start" | "end";
    };

type Drag = {
  source: readonly Anchor[];
  motion: ReturnType<typeof penDrag>;
  result: ReturnType<ReturnType<typeof penDrag>>;
  removeIndex?: number;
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

/**
 * A drawing moves as one, so it is selected as one. Someone who had opened it, or draws in an
 * imported SVG, goes on with the new path.
 */
function drawnSelection(
  { scene, parent, previous }: Extract<Mode, { kind: "draw" }>,
  [first]: readonly [Layer, ...Layer[]],
): LayerId {
  if (parent === null || first.parent !== parent || !isDrawing(scene.byId.get(parent), scene.byId))
    return first.id;

  const opened = [...previous].some((id) =>
    ancestry(scene, scene.byId.get(id)?.parent ?? null).some((frame) => frame.id === parent),
  );

  return opened ? first.id : parent;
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
    drag?.result.selected ??
    (mode?.kind === "edit"
      ? Math.min(mode.selected, Math.max(0, nodes.length - 1))
      : nodes.length - 1);

  const pixels = pixelSnapping(snap, 0.5);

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

    const layers: readonly [Layer, ...Layer[]] = isSvgContainer(mode.scene, mode.parent)
      ? [penPath(id, mode.parent, { nodes, closed }, color)]
      : svgWrapper(fresh(), id, mode.parent, { nodes, closed }, color);

    session.dispatch({ kind: "add", layers });
    reset();
    select(new Set([drawnSelection(mode, layers)]));
    choose("Select");
  }

  function commit(next: readonly Anchor[], index: number, closedOverride?: boolean) {
    if (mode?.kind !== "edit" || !layer || !contour) return;
    const nextClosed = (closedOverride ?? contour.closed) && next.length > 2;

    if (next !== contour.nodes || nextClosed !== contour.closed)
      session.dispatch(editCommand(layer, { closed: nextClosed, nodes: next }, current));
    setMode({ ...mode, selected: index });
  }

  function begin(scene: Scene, parent: LayerId | null, world: Point, target: EventTarget) {
    const hit = targetOf(target);

    if (mode?.kind === "edit") {
      if (!frame || !contour) {
        reset();

        return false;
      }

      if (!hit) {
        if (mode.tool === "pen" && !contour.closed) {
          const origin = pixels.point(frame.toLocal(world));
          const part = mode.end === "start" ? "prepend" : "add";
          const index = part === "prepend" ? 0 : contour.nodes.length;
          const motion = penDrag(contour.nodes, index, part, origin, zoom);
          setDrag({ source: contour.nodes, motion, result: motion(origin, false) });
          setCursor(null);

          return true;
        }

        reset();

        return false;
      }

      if (mode.tool === "pen") {
        const at = hit.contour;
        const targetContour = contours[at];

        if (targetContour === undefined) return false;
        const source = targetContour.nodes;

        if (hit.part === "node") {
          const oppositeEnd =
            !targetContour.closed &&
            at === current &&
            source.length >= 3 &&
            ((mode.end === "end" && hit.index === 0) ||
              (mode.end === "start" && hit.index === source.length - 1));

          if (oppositeEnd) {
            commit(source, hit.index, true);
            setCursor(null);

            return true;
          }

          const isEndpoint =
            !targetContour.closed && (hit.index === 0 || hit.index === source.length - 1);

          const nextEnd = isEndpoint ? (hit.index === 0 ? "start" : "end") : mode.end;

          if (at !== current || nextEnd !== mode.end)
            setMode({ ...mode, contour: at, selected: hit.index, end: nextEnd });

          const origin = pixels.point(frame.toLocal(world));
          const motion = penDrag(source, hit.index, "curve", origin, zoom);

          const removeIndex =
            !isEndpoint && source.length > (targetContour.closed ? 3 : 2) ? hit.index : undefined;

          setDrag({
            source,
            motion,
            result: motion(origin, false),
            ...(removeIndex !== undefined && { removeIndex }),
          });

          setCursor(null);

          return true;
        }
      }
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
      if (mode.kind === "draw" || (mode.tool === "pen" && contour?.closed === false))
        setCursor(point);

      return;
    }

    const result = drag.motion(point, alt);

    if (!finish) {
      setDrag({ ...drag, result });

      return;
    }

    const removeIndex = drag.removeIndex;
    setDrag(null);

    if (mode.kind === "draw") setMode({ ...mode, nodes: result.nodes });
    else if (result.nodes === drag.source) {
      if (removeIndex !== undefined)
        commit(drag.source.toSpliced(removeIndex, 1), Math.max(0, removeIndex - 1));
      else setMode({ ...mode, selected: result.selected });
    } else commit(result.nodes, result.selected);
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

    if (mode.kind === "edit" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const lower = e.key.toLowerCase();

      if (lower === "p") {
        if (!drag) {
          const end = selected === 0 && contour?.closed === false ? "start" : "end";
          setMode({ ...mode, tool: "pen", end });
        }

        return true;
      }

      if (lower === "m") {
        if (!drag) {
          setMode({ ...mode, tool: "move" });
          setCursor(null);
        }

        return true;
      }
    }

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
      const path = scene.byId.get(id)?.path;

      setMode({
        kind: "edit",
        tool: "move",
        source: doc.layers,
        id,
        scene,
        // Drawing goes on where it stopped, at the last point of an open path.
        selected: path === undefined || path.closed ? 0 : path.nodes.length - 1,
        contour: 0,
        end: "end",
      });
      setDrag(null);
      setCursor(null);
    },
    overlay: frame
      ? contours.map((part, index) => {
          const partNodes = index === current ? nodes : part.nodes;

          const extendFrom =
            index !== current || part.closed
              ? undefined
              : mode?.kind === "draw"
                ? partNodes.at(-1)
                : mode?.kind === "edit" && mode.tool === "pen"
                  ? mode.end === "start"
                    ? partNodes[0]
                    : partNodes.at(-1)
                  : undefined;

          return (
            <PenOverlay
              key={index}
              contourIndex={index}
              nodes={partNodes}
              closed={part.closed}
              zoom={zoom}
              pose={frame.pose}
              selected={current === index ? selected : -1}
              draft={mode?.kind === "draw"}
              editTool={mode?.kind === "edit" ? mode.tool : "draw"}
              extendFrom={extendFrom}
              cursor={index === current ? cursor : null}
            />
          );
        })
      : null,
    hint:
      tool === "Path"
        ? nodes.length === 0
          ? "Click to add points · Drag for curves"
          : "Enter or Esc to finish · Click the first point to close"
        : mode?.kind === "edit"
          ? mode.tool === "pen"
            ? "Pen: click canvas to continue · click a point to remove · drag to curve · M for Move · Esc to finish"
            : "Move: drag points or segments · P for Pen · Esc to finish"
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
  editTool,
  extendFrom,
  cursor,
}: Contour & {
  contourIndex: number;
  zoom: number;
  pose: Pose;
  selected: number;
  draft: boolean;
  editTool: "draw" | EditTool;
  extendFrom: Point | undefined;
  cursor: Point | null;
}) {
  const unit = 1 / zoom;

  return (
    <svg
      className="pen-overlay"
      data-contour={contourIndex}
      data-pen-tool={editTool}
      width="1"
      height="1"
      style={{ left: pose.x, top: pose.y, transform: "rotate(" + String(pose.rotation) + "deg)" }}
    >
      {extendFrom && cursor ? (
        <path
          d={pathData([extendFrom, cursor], false)}
          strokeDasharray={4 * unit}
          strokeWidth={unit}
        />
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
