import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  apply,
  constrained,
  LayerId,
  typographyOf,
  newLayer,
  toWorld,
  zoomAt,
  type Camera,
  type Command,
  type Layer,
  type Patch,
  type Point,
  type Sheet,
} from "@draftroom/core";
import { ancestry, axis, flowAxis, indexScene, insideParent, type Scene } from "./geometry.ts";
import { sizeStyle, fixedDimensions } from "./sizing.ts";
import { relocate } from "./hierarchy.ts";
import type { Tool } from "./panels.tsx";
import { editable, pointerTarget, marqueeSelection } from "./selection.ts";
import { typeStyle, textBox } from "./typography.ts";
import { LayerPicker, layersAt, type Picker } from "./layer-picker.tsx";
import { session } from "./session.ts";

export function fresh() {
  return LayerId.make(crypto.randomUUID());
}

type Gesture =
  | { kind: "pan"; start: Point; camera: Camera }
  | {
      kind: "marquee";
      start: Point;
      end: Point;
      deep: boolean;
      additive: boolean;
      scene: Scene;
      click: LayerId | undefined;
    }
  | ({ scene: Scene } & (
      | { kind: "reorder"; start: Point; id: LayerId; parent: LayerId; direction: "row" | "column" }
      | { kind: "draw"; start: Point; draft: Layer }
      | { kind: "move"; start: Point; layers: readonly Layer[] }
      | { kind: "resize"; start: Point; layer: Layer }
    ));

type View = {
  doc: Sheet;
  tool: Tool;
  camera: Camera;
  space: boolean;
  selection: ReadonlySet<LayerId>;
  choose: (tool: Tool) => void;
  setCamera: (camera: Camera) => void;
  setSelection: (selection: Set<LayerId>) => void;
};

type TextEditor = { id: LayerId; finish: () => void };

function InlineText({ layer, finish }: { layer: Layer; finish: () => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(layer.text);
  const style = typeStyle(typographyOf(layer));
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  return (
    <>
      <span className="copy" aria-hidden="true" style={{ ...style, visibility: "hidden" }}>
        {draft + "\u200b"}
      </span>
      <textarea
        ref={input}
        aria-label="Edit on canvas"
        className="copy inline"
        style={style}
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;

          if (
            event.key === "Escape" ||
            (event.key === "Enter" && (event.ctrlKey || event.metaKey))
          ) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          const text = event.currentTarget.value;

          if (text !== layer.text)
            session.dispatch({ kind: "change", edits: new Map([[layer.id, { text }]]) });
          finish();
        }}
      />
    </>
  );
}

function renderTree(
  scene: Scene,
  parent: LayerId | null,
  selection: ReadonlySet<LayerId>,
  zoom: number,
  editor: TextEditor | null,
  pending: Command | null,
) {
  const container = parent === null ? undefined : scene.byId.get(parent);

  return scene.children.get(parent)?.map((node) => {
    if (node.hidden) return null;
    const flow = flowAxis(container, node);
    const text = node.kind === "Text";
    const type = text ? typographyOf(node) : undefined;
    const selected = selection.has(node.id);
    const frame = node.kind === "Frame";
    const direction = axis(node);

    return (
      <div
        key={node.id}
        className={"object" + (frame ? " frame" : "")}
        data-responsive={
          node.widthSizing !== undefined || node.heightSizing !== undefined ? true : undefined
        }
        data-transparent={node.fillEnabled === false ? true : undefined}
        data-group={node.group}
        data-drop-target={
          pending?.kind === "reparent" && pending.parent === node.id ? true : undefined
        }
        data-insertion={pending?.kind === "insert" && pending.id === node.id ? flow : undefined}
        data-id={node.id}
        data-kind={node.kind}
        data-name={node.name}
        style={{
          position: flow === undefined ? "absolute" : "relative",
          ...sizeStyle(node, container),
          zIndex: node.pins != null && axis(container) !== undefined ? 1 : undefined,
          left: flow === undefined ? node.x : undefined,
          top: flow === undefined ? node.y : undefined,
          transform: "rotate(" + String(node.rotation) + "deg)",
          opacity: node.opacity,
          pointerEvents: node.locked ? "none" : undefined,
          borderRadius: node.kind === "Ellipse" ? "50%" : node.radius,
          background:
            text || node.group === true || node.fillEnabled === false ? undefined : node.fill,
          color: node.fill,
          fontSize: node.fontSize,
          fontWeight: node.bold ? 800 : 400,
        }}
      >
        {frame && parent === null && node.group !== true ? (
          <span
            className="caption"
            style={{ fontSize: 11 / zoom, bottom: "calc(100% + " + String(7 / zoom) + "px)" }}
          >
            {node.name}
          </span>
        ) : null}
        {editor?.id === node.id ? (
          <InlineText layer={node} finish={editor.finish} />
        ) : type !== undefined ? (
          <span
            className="copy"
            data-final-line={node.text === "" || node.text.endsWith("\n") ? true : undefined}
            style={{ ...typeStyle(type), ...textBox(type) }}
          >
            {node.text}
          </span>
        ) : null}
        {frame ? (
          <div
            className="contents"
            data-layout={direction}
            data-overflow={node.overflow}
            style={{
              position: direction === undefined ? "absolute" : "relative",
              height:
                direction === undefined || node.heightSizing?.mode === "hug" ? undefined : "100%",
              overflow: node.overflow === "scroll" ? "auto" : node.overflow,
              display: direction === undefined ? undefined : "flex",
              flexDirection: direction,
              padding: direction === undefined ? undefined : node.layout?.padding,
              gap: node.layout?.gap,
              alignItems: node.layout?.align,
              justifyContent: node.layout?.justify,
            }}
          >
            {renderTree(scene, node.id, selection, zoom, editor, pending)}
          </div>
        ) : null}
        {selected ? (
          <span className="bounds" style={{ outlineWidth: 1.6 / zoom }}>
            {node.locked ? null : (
              <span
                className="grip"
                data-resize=""
                style={{ transform: "translate(50%,50%) scale(" + String(1 / zoom) + ")" }}
              />
            )}
          </span>
        ) : null}
      </div>
    );
  });
}

function movement(
  gesture: Exclude<Gesture, { kind: "pan" | "marquee" }>,
  end: Point,
  square: boolean,
): Command | null {
  const { scene } = gesture;

  if (gesture.kind === "reorder") {
    const { parent, id, direction } = gesture;
    const pointer = insideParent(scene, parent, end);
    const items = scene.children.get(parent) ?? [];
    let before: LayerId | null = null;
    let original: LayerId | null = null;
    let passed = false;

    for (const sibling of items) {
      if (sibling.hidden || sibling.pins != null) continue;

      if (sibling.id === id) {
        passed = true;
        continue;
      }

      if (passed && original === null) original = sibling.id;
      const item = scene.byId.get(sibling.id);

      if (item === undefined || before !== null) continue;

      const precedes =
        direction === "row"
          ? pointer.x < item.x + item.width / 2
          : pointer.y < item.y + item.height / 2;

      if (precedes) before = item.id;
    }

    return before === original ? null : { kind: "insert", id, before };
  }

  const edits = new Map<LayerId, Patch>();

  if (gesture.kind === "draw") {
    const { draft, start } = gesture;
    const at = insideParent(scene, draft.parent, end);
    const dx = at.x - start.x;
    const dy = at.y - start.y;
    const clicked = Math.abs(dx) < 3 && Math.abs(dy) < 3;

    if (clicked) return { kind: "add", layers: [draft] };
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    const width = Math.max(1, Math.round(square ? size : Math.abs(dx)));
    const height = Math.max(1, Math.round(square ? size : Math.abs(dy)));

    return {
      kind: "add",
      layers: [
        {
          ...draft,
          width,
          height,
          x: Math.round(start.x - (dx < 0 ? width : 0)),
          y: Math.round(start.y - (dy < 0 ? height : 0)),
        },
      ],
    };
  }

  if (gesture.kind === "resize") {
    const { layer } = gesture;
    const from = insideParent(scene, layer.id, gesture.start);
    const to = insideParent(scene, layer.id, end);
    const width = constrained(Math.round(layer.width + to.x - from.x), layer.widthSizing);

    const height = constrained(
      Math.round(square ? (width * layer.height) / layer.width : layer.height + to.y - from.y),
      layer.heightSizing,
    );

    const dimensions = fixedDimensions(
      layer,
      width === Math.round(layer.width) ? undefined : width,
      height === Math.round(layer.height) ? undefined : height,
    );

    const angle = (layer.rotation * Math.PI) / 180;
    const dw = (width - layer.width) / 2;
    const dh = (height - layer.height) / 2;

    if (layer.parent !== null && flowAxis(scene.byId.get(layer.parent), layer) !== undefined)
      edits.set(layer.id, dimensions);
    else
      edits.set(layer.id, {
        ...dimensions,
        x: layer.x + dw * (Math.cos(angle) - 1) - dh * Math.sin(angle),
        y: layer.y + dh * (Math.cos(angle) - 1) + dw * Math.sin(angle),
      });
  } else {
    for (const item of gesture.layers) {
      const from = insideParent(scene, item.parent, gesture.start);
      const to = insideParent(scene, item.parent, end);

      const dx = to.x - from.x,
        dy = to.y - from.y;

      edits.set(item.id, {
        x: item.x + (square && Math.abs(dy) > Math.abs(dx) ? 0 : Math.round(dx)),
        y: item.y + (square && Math.abs(dx) >= Math.abs(dy) ? 0 : Math.round(dy)),
      });
    }
  }

  return { kind: "change", edits };
}

function location(e: PointerEvent<HTMLDivElement>) {
  const rect = e.currentTarget.getBoundingClientRect();

  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function destination(e: PointerEvent<HTMLDivElement>, moving: LayerId) {
  for (const element of document.elementsFromPoint(e.clientX, e.clientY)) {
    if (element === e.currentTarget) return null;

    if (!e.currentTarget.contains(element)) continue;
    let frame = element.closest<HTMLElement>(".frame");

    if (frame === null) continue;
    let ancestor = element.closest<HTMLElement>("[data-id]");

    while (ancestor !== null) {
      if (ancestor.dataset.id === moving) {
        frame = null;
        break;
      }

      ancestor = ancestor.parentElement;
    }

    if (frame?.dataset.id !== undefined) return LayerId.make(frame.dataset.id);
  }

  return undefined;
}

export function Canvas({
  doc,
  tool,
  camera,
  space,
  selection,
  setSelection,
  setCamera,
  choose,
}: View) {
  const stage = useRef<HTMLDivElement>(null);
  const [gesture, start] = useState<Gesture | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [pending, preview] = useState<Command | null>(null);
  const [editing, setEditing] = useState<LayerId | null>(null);
  const editor = editing === null ? null : { id: editing, finish: () => setEditing(null) };
  const active = indexScene(pending === null ? doc : apply(doc, pending));
  const panning = space || tool === "Hand";

  function marqueeResult(current: Extract<Gesture, { kind: "marquee" }>, end: Point) {
    const base = new Set(current.additive ? selection : []);

    if (current.start.x === end.x && current.start.y === end.y) {
      if (current.click !== undefined) {
        if (base.has(current.click)) base.delete(current.click);
        else base.add(current.click);
      }

      return base;
    }

    return marqueeSelection(
      current.scene,
      toWorld(camera, current.start),
      toWorld(camera, end),
      current.deep,
      base,
    );
  }

  const marked = gesture?.kind === "marquee" ? marqueeResult(gesture, gesture.end) : selection;
  const outlines = new Set(editable(doc.layers, marked).map((layer) => layer.id));

  function edit(id?: LayerId) {
    if (
      (id === undefined && selection.size !== 1) ||
      tool !== "Select" ||
      panning ||
      gesture !== null
    )
      return false;
    const layer = editable(doc.layers, id === undefined ? selection : new Set([id]))[0];

    if (layer === undefined || layer.kind !== "Text" || layer.hidden) return false;
    setEditing(layer.id);

    return true;
  }

  const activate = useEffectEvent((event: KeyboardEvent) => {
    if (
      picker !== null ||
      event.key !== "Enter" ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing ||
      event.target instanceof HTMLSelectElement ||
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    )
      return;

    if (edit()) event.preventDefault();
  });

  function cancel() {
    start(null);
    preview(null);
  }

  const escape = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape" && gesture !== null) {
      e.preventDefault();
      cancel();
    } else activate(e);
  });

  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      escape(e);
    }

    window.addEventListener("keydown", keydown, true);
    window.addEventListener("blur", cancel);

    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("blur", cancel);
    };
  }, []);
  useEffect(() => {
    const element = stage.current;

    if (element === null) return undefined;

    function wheel(e: WheelEvent) {
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        e.target instanceof Element &&
        e.target.closest("[data-overflow=scroll]") !== null
      )
        return;
      e.preventDefault();

      if (gesture !== null) return;
      const box = stage.current?.getBoundingClientRect();

      if (box === undefined) return;

      if (e.ctrlKey || e.metaKey)
        setCamera(
          zoomAt(
            camera,
            { x: e.clientX - box.left, y: e.clientY - box.top },
            Math.exp(-e.deltaY / 250),
          ),
        );
      else setCamera({ ...camera, x: camera.x - e.deltaX, y: camera.y - e.deltaY });
    }

    element.addEventListener("wheel", wheel, { passive: false });

    return () => element.removeEventListener("wheel", wheel);
  }, [camera, setCamera, gesture]);

  function begin(e: PointerEvent<HTMLDivElement>) {
    if (
      !e.isPrimary ||
      e.button === 2 ||
      gesture !== null ||
      e.target instanceof HTMLTextAreaElement
    )
      return;
    const point = location(e);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (panning || e.button === 1) {
      start({ kind: "pan", camera, start: point });

      return;
    }

    const scene = indexScene(doc, e.currentTarget);
    const at = toWorld(camera, point);
    const target = e.target;
    const direct = target instanceof Element ? target.closest<HTMLElement>("[data-id]") : null;
    const id = direct?.dataset.id;
    const deep = e.ctrlKey || e.metaKey;

    const hit =
      id === undefined
        ? undefined
        : pointerTarget(scene, LayerId.make(id), selection, deep || tool !== "Select");

    if (tool !== "Select") {
      const parent = hit?.kind === "Frame" ? hit.id : (hit?.parent ?? null);
      const origin = insideParent(scene, parent, at);
      const width = tool === "Text" ? 180 : 100;
      const height = tool === "Text" ? 40 : 100;

      const draft = newLayer(
        fresh(),
        tool,
        {
          x: Math.round(origin.x - width / 2),
          y: Math.round(origin.y - height / 2),
          width,
          height,
        },
        parent,
      );

      start({ kind: "draw", draft, start: origin, scene });

      return;
    }

    if (
      hit === undefined ||
      (deep &&
        hit.kind === "Frame" &&
        target instanceof Element &&
        target.classList.contains("contents"))
    ) {
      start({
        kind: "marquee",
        start: point,
        end: point,
        scene,
        deep,
        additive: e.shiftKey,
        click: hit?.id,
      });

      return;
    }

    if (target instanceof Element && target.hasAttribute("data-resize")) {
      start({ kind: "resize", layer: hit, start: at, scene });

      return;
    }

    const next = new Set(selection);

    if (e.shiftKey && next.has(hit.id)) next.delete(hit.id);
    else {
      if (!e.shiftKey && !next.has(hit.id)) next.clear();
      next.add(hit.id);
    }

    setSelection(next);

    if (!next.has(hit.id)) return;

    if (hit.parent !== null) {
      const direction = flowAxis(scene.byId.get(hit.parent), hit);

      if (direction !== undefined) {
        start({ kind: "reorder", start: at, scene, id: hit.id, parent: hit.parent, direction });

        return;
      }
    }

    const layers = editable(doc.layers, next).filter(
      (item) => item.parent === null || flowAxis(scene.byId.get(item.parent), item) === undefined,
    );

    start({ kind: "move", layers, start: at, scene });
  }

  function drag(
    current: Exclude<Gesture, { kind: "pan" | "marquee" }>,
    e: PointerEvent<HTMLDivElement>,
  ) {
    const end = toWorld(camera, location(e));

    if ((current.kind === "move" || current.kind === "reorder") && !e.shiftKey) {
      const id =
        current.kind === "reorder"
          ? current.id
          : current.layers.length === 1
            ? current.layers[0]?.id
            : undefined;

      if (id !== undefined) {
        const parent = destination(e, id);

        if (
          parent !== undefined &&
          (current.kind !== "reorder" ||
            !ancestry(current.scene, parent).some((frame) => frame.id === current.parent))
        ) {
          const delta = { x: end.x - current.start.x, y: end.y - current.start.y };
          const command = relocate(current.scene, id, parent, delta);

          if (command !== null) return command;
        }
      }
    }

    return movement(current, end, e.shiftKey);
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || gesture === null) return;
    const point = location(e);

    if (gesture.kind === "pan") {
      setCamera({
        ...gesture.camera,
        x: gesture.camera.x + point.x - gesture.start.x,
        y: gesture.camera.y + point.y - gesture.start.y,
      });
    } else if (gesture.kind === "marquee") start({ ...gesture, end: point });
    else preview(drag(gesture, e));
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || gesture === null) return;

    if (gesture.kind === "marquee") setSelection(marqueeResult(gesture, location(e)));
    else if (gesture.kind !== "pan" && (gesture.kind === "draw" || pending !== null)) {
      const command = drag(gesture, e);

      if (command !== null) session.dispatch(command);

      if (gesture.kind === "draw") {
        setSelection(new Set([gesture.draft.id]));
        choose("Select");
      }
    }

    cancel();
  }

  const cursor = panning ? "grab" : tool === "Select" ? "default" : "crosshair";
  const grid = 24 * camera.zoom;

  return (
    <>
      <div
        onContextMenu={(event) => {
          if ((!event.ctrlKey && !event.metaKey) || editing !== null) return;
          event.preventDefault();

          const menu = layersAt(event.currentTarget, active, {
            x: event.clientX,
            y: event.clientY,
          });

          setPicker(menu.layers.length > 0 ? menu : null);
        }}
        ref={stage}
        className="stage"
        data-testid="canvas"
        style={{
          cursor,
          backgroundSize: String(grid) + "px " + String(grid) + "px",
          backgroundPosition: String(camera.x) + "px " + String(camera.y) + "px",
        }}
        onDoubleClick={(e) => {
          if (e.target instanceof HTMLTextAreaElement || panning || tool !== "Select") return;

          const element = document
            .elementFromPoint(e.clientX, e.clientY)
            ?.closest<HTMLElement>("[data-id]");

          if (element?.dataset.id === undefined || !e.currentTarget.contains(element)) return;
          const hit = pointerTarget(active, LayerId.make(element.dataset.id), selection, true);

          if (hit === undefined) return;
          setSelection(new Set([hit.id]));

          if (hit.kind === "Text") edit(hit.id);
        }}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={cancel}
      >
        <div
          className="camera"
          style={{
            transform:
              "translate(" +
              String(camera.x) +
              "px," +
              String(camera.y) +
              "px) scale(" +
              String(camera.zoom) +
              ")",
          }}
        >
          {renderTree(active, null, outlines, camera.zoom, editor, pending)}
        </div>
        {gesture?.kind === "marquee" &&
        (gesture.start.x !== gesture.end.x || gesture.start.y !== gesture.end.y) ? (
          <div
            className="marquee"
            data-testid="marquee"
            style={{
              left: Math.min(gesture.start.x, gesture.end.x),
              top: Math.min(gesture.start.y, gesture.end.y),
              width: Math.abs(gesture.end.x - gesture.start.x),
              height: Math.abs(gesture.end.y - gesture.start.y),
            }}
          />
        ) : null}
      </div>
      {picker === null ? null : (
        <LayerPicker
          picker={picker}
          selection={selection}
          dismiss={() => setPicker(null)}
          choose={(id) => {
            setPicker(null);
            setSelection(new Set([id]));
            choose("Select");
          }}
        />
      )}
    </>
  );
}
