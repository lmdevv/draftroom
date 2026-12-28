import { Predicate, Struct } from "effect";
import { usePen } from "./pen.tsx";
import { isSvgContainer } from "./pen-motion.ts";
import {
  onlyPath,
  outsideDrawing,
  staysInDrawing,
  tidyDrawings,
  visibleContainerAt,
} from "./drawings.ts";
import { stageBackgroundStyle } from "./page-fill-controls.tsx";
import { InlineText, type OpenTextState } from "./rich-text.tsx";
import { createPortal } from "react-dom";
import { usePreviewedLayer, usePreviewedPageFill } from "./color-preview.ts";
import { paintColor } from "./paint-css.ts";
import { layerCss } from "./layer-css.ts";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  apply,
  LayerId,
  editableRoots,
  freezeFill,
  previewSheet,
  toWorld,
  zoomAt,
  type Camera,
  type Command,
  type DesignFile,
  type Layer,
  type PageFill,
  type Patch,
  type Point,
  type Sheet,
  type Shown,
  nameFromText,
} from "@draftroom/core";
import { ArtboardTitle, isVisibleArtboard } from "./artboard-title.tsx";
import { BreakpointPreviewStrip } from "./breakpoint-controls.tsx";
import { CanvasPlaceholders } from "./image-placeholders.tsx";
import type { CanvasPlaceholder } from "./image-placeholders.ts";
import {
  ancestry,
  canvasLayer,
  flowAxis,
  indexScene,
  insideParent,
  type Scene,
} from "./geometry.ts";
import { drawnBefore, flowInsertion, stackDropBefore } from "./flow-insertion.ts";
import { transformSelection, type TransformHandle } from "./handle-motion.ts";
import { TransformHandles, handleAt } from "./transform-handles.tsx";
import { nextZoom, selectionBounds, visibleRootIds, visibleWorldBounds } from "./viewport.ts";
import { drawnLayer } from "./drawn-layer.ts";
import { textDefaults } from "./text-defaults.ts";
import { isMac } from "./editor-menus.tsx";
import { gradientDrag } from "./gradient-handles.tsx";
import { flexLayoutOf, type SpacingHandleKind } from "./spacing-handles.ts";
import { spacingDrag } from "./spacing-handles.tsx";
import { SelectionSize } from "./selection-size.tsx";
import { SelectionProjection } from "./selection-projection.tsx";
import { selectionChrome, useSelectionChromeHidden } from "./selection-chrome.ts";
import { visibleGuide } from "./layout-guides.ts";
import { guideSession, type GuideFrame } from "./smart-guides.ts";
import { HoverFeedback, SnapFeedback } from "./measurements.tsx";
import { pixelSnapping } from "./pixel-snapping.ts";
import { adoptEnclosed, relativePose, relocate } from "./hierarchy.ts";
import type { Tool } from "./panels.tsx";
import { doubleClickTarget, isArtboardBody, marqueeSelection, pointerTarget } from "./selection.ts";
import type { Side } from "./fit-frame.ts";
import type { ResizeAction } from "./resize-selection.ts";
import { keepEmptiedStacks } from "./stack-size.ts";
import { LayerPicker, layerAt, layersAt, menuSelection, type Picker } from "./layer-picker.tsx";
import { renderTree, type InlineTextEditor } from "./render-tree.tsx";
import type { TemporaryNavigationMode } from "./temporary-navigation.ts";
import { wheelCamera, type WheelInput, type WheelOptions } from "./wheel.ts";
import { prepareCopies, type CopyDrop } from "./drag-copy.ts";
import { stackDropLine, type ComponentDropTarget } from "./component-drop.ts";
import { session } from "./session.ts";

function isStackFrame(layer: Layer | undefined): boolean {
  return layer?.layout !== undefined && layer.layout.direction !== "free";
}

const doubleClickMs = 500;

const doubleClickDistance = 6;

function selectionSignature(ids: ReadonlySet<LayerId>): string {
  return Array.from(ids).toSorted().join("\0");
}

const previewPins = { horizontal: "start", vertical: "start" } as const;

/** Lift layers out of the flow of their stack, at the size on screen that the stack gives them. */
function floatPreviewLayers(
  layers: readonly Layer[],
  pinned: (layer: Layer) => boolean,
  measured: (layer: Layer) => Layer | undefined,
): readonly Layer[] {
  const result: Layer[] = [];

  for (const layer of layers) {
    result.push(
      pinned(layer)
        ? { ...layer, ...freezeFill(layer, measured(layer)), pins: previewPins }
        : layer,
    );
  }

  return result;
}

/**
 * Keep layers dragged over a stack floating under the pointer while previewing so existing stack
 * siblings do not jump around before release.
 */
function pendingSheet(doc: Sheet, pending: Command | CopyDrop, shown?: Shown): Sheet {
  if (pending.kind === "reparent" && pending.before !== undefined) {
    const next = apply(
      doc,
      { kind: "reparent", parent: pending.parent, placements: pending.placements },
      shown,
    );

    return {
      ...next,
      layers: floatPreviewLayers(
        next.layers,
        (layer) =>
          pending.placements.has(layer.id) && layer.parent === pending.parent && layer.pins == null,
        (layer) => shown?.().get(layer.id),
      ),
    };
  }

  if (
    pending.kind === "copy" &&
    pending.marker.kind === "reparent" &&
    pending.marker.before !== undefined
  ) {
    const originals = new Map(pending.roots.map((id, index) => [id, pending.sources[index]?.id]));

    return apply(
      doc,
      {
        kind: "add",
        layers: floatPreviewLayers(
          pending.command.layers,
          (layer) => originals.has(layer.id) && layer.pins == null,
          (layer) => {
            const original = originals.get(layer.id);

            return original === undefined ? undefined : shown?.().get(original);
          },
        ),
      },
      shown,
    );
  }

  return apply(doc, pending.kind === "copy" ? pending.command : pending, shown);
}

/** A text layer that is open for typing. */
type OpenText = {
  readonly kind: "text";
  readonly id: LayerId;
  readonly sessionKey: string;
  /** How the layer was before the typing. New text has no such state. */
  readonly opened?: Pick<Layer, "text" | "name">;
  readonly open: OpenTextState;
};

/** Text that is typed back to what it was also takes back the name that it had. */
function withOldName(layer: Layer, patch: Patch, { opened }: OpenText): Patch {
  return opened?.name === "Text" &&
    patch.text === opened.text &&
    layer.name === nameFromText(layer.text)
    ? { ...patch, name: opened.name }
    : patch;
}

export function fresh() {
  return LayerId.make(crypto.randomUUID());
}

const zoomDirections = { "zoom-in": "in", "zoom-out": "out", pan: null } as const;

type Gesture =
  | { kind: "gradient"; drag: NonNullable<ReturnType<typeof gradientDrag>> }
  | { kind: "spacing"; drag: NonNullable<ReturnType<typeof spacingDrag>> }
  | {
      kind: "pan";
      start: Point;
      camera: Camera;
      click?: { readonly id: LayerId | undefined; readonly additive: boolean };
      /** A right-button pan opens the menu when the pointer never moved. */
      menu?: true;
    }
  | {
      kind: "marquee";
      start: Point;
      end: Point;
      /** Select the layers themselves, not the frames around them. */
      deep: boolean;
      additive: boolean;
      scene: Scene;
      click: LayerId | undefined;
    }
  | ({ scene: Scene; pixels: ReturnType<typeof pixelSnapping> } & (
      | {
          kind: "reorder";
          click: ReadonlySet<LayerId> | undefined;
          start: Point;
          id: LayerId;
          moving: ReadonlyMap<LayerId, Layer>;
          parent: LayerId;
          insert: ReturnType<typeof flowInsertion>;
        }
      | {
          kind: "draw";
          start: Point;
          draft: Layer;
          zoom: number;
          /** The sibling a new stack child goes before. */
          before: LayerId | null;
        }
      | {
          kind: "move" | "title";
          click: ReadonlySet<LayerId> | undefined;
          snap: ReturnType<typeof guideSession>;
          start: Point;
          id: LayerId;
          moving: ReadonlyMap<LayerId, Layer>;
          anchor: Point;
          parent: LayerId | null;
        }
      | {
          kind: "transform";
          /** The rotation ring lies outside the layer, so a click there selects what is under it. */
          click: ReadonlySet<LayerId> | undefined;
          snap: ReturnType<typeof guideSession>;
          start: Point;
          handle: TransformHandle;
          ids: ReadonlySet<LayerId>;
        }
    ));

/** An edit in the panel that the canvas shows before it is saved. */
export type PanelPreview = {
  readonly command: Command;
  /** The canvas at the start of the drag. */
  readonly scene: Scene;
};

type View = {
  readOnly?: boolean;
  /** The text layer that was selected last. New text copies its style. */
  lastText: RefObject<Layer | null>;
  /** Shows what a marquee would select while it is dragged. */
  previewSelection: (ids: ReadonlySet<LayerId> | null) => void;
  /** A size that is being dragged in the inspector. */
  panelPreview: PanelPreview | null;
  pageFill: PageFill | undefined;
  working: ReadonlySet<LayerId> | undefined;
  placeholders?: readonly CanvasPlaceholder[];
  dropImages: (files: readonly File[], point: Point) => Promise<void>;
  cssHost: HTMLDivElement | null;
  fillIndex: number;
  gradientEditing: boolean;
  design: DesignFile;
  doc: Sheet;
  tool: Tool;
  camera: Camera;
  temporaryNavigation: TemporaryNavigationMode;
  measuring: boolean;
  deepSelection: boolean;
  wheelOptions: WheelOptions;
  snapPixels: boolean;
  showGuides: boolean;
  breakpointPreview: ReadonlySet<LayerId>;
  selection: ReadonlySet<LayerId>;
  choose: (tool: Tool) => void;
  setCamera: Dispatch<SetStateAction<Camera>>;
  setSelection: (selection: Set<LayerId>) => void;
  resizeSelection: (action: ResizeAction, side?: Side) => void;
  rightClickPan: boolean;
  openMenu: (kind: "layers" | "canvas", at: Point, under: readonly Layer[]) => void;
  commitCopies: (copy: CopyDrop, scene: Scene | undefined) => void;
  componentDrop?: ComponentDropTarget | null;
  onCommentClick?: (input: {
    readonly world: Point;
    readonly screen: Point;
    readonly layerId: LayerId | null;
    readonly scene: Scene;
  }) => void;
};

function movement(
  gesture: Exclude<Gesture, { kind: "pan" | "marquee" | "gradient" | "spacing" }>,
  end: Point,
  shift: boolean,
  alt: boolean,
  crop = false,
  fillIndex = 0,
): Command | null {
  const { scene, pixels } = gesture;

  if (gesture.kind === "reorder") {
    return gesture.insert(insideParent(scene, gesture.parent, end), alt);
  }

  if (gesture.kind === "draw") {
    const { draft, start, before } = gesture;
    const at = insideParent(scene, draft.parent, end);
    // Keep the click tolerance in screen pixels so small shapes can be drawn at high zoom.
    const travel = Math.max(Math.abs(at.x - start.x), Math.abs(at.y - start.y)) * gesture.zoom;

    if (travel < 3) return { kind: "add", layers: [draft], before };

    const drawn = { ...draft, ...pixels.draw(start, at, shift, alt) };

    return {
      kind: "add",
      before,
      // Dragging sets the text box. A click lets it grow with the words.
      layers: [draft.kind === "Text" ? Struct.omit(drawn, ["widthSizing", "heightSizing"]) : drawn],
    };
  }

  if (gesture.kind === "transform") {
    const changes = transformSelection(scene, gesture.ids, gesture.handle, gesture.start, end, {
      pixels,
      shift,
      centered: alt,
      crop,
      keepChildren: crop,
      fillIndex,
    });

    return changes.size === 0 ? null : { kind: "change", edits: changes };
  }

  const edits = new Map<LayerId, Patch>();
  const { parent, anchor } = gesture;
  const from = insideParent(scene, parent, gesture.start);
  const to = insideParent(scene, parent, end);
  const snapped = pixels.move(anchor, { x: to.x - from.x, y: to.y - from.y }, shift);
  const delta = { x: snapped.x - anchor.x, y: snapped.y - anchor.y };

  if (delta.x === 0 && delta.y === 0) return null;

  // A shared displacement preserves the offsets within a multi-selection.
  for (const item of gesture.moving.values()) {
    const { x, y } =
      item.parent === parent
        ? { x: item.x + delta.x, y: item.y + delta.y }
        : relativePose(scene, item, item.parent, delta);

    edits.set(item.id, { x, y });
  }

  return edits.size === 0 ? null : { kind: "change", edits };
}

type DragPointer = Pick<
  PointerEvent<HTMLDivElement>,
  "currentTarget" | "clientX" | "clientY" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey"
>;

function location(e: DragPointer) {
  const rect = e.currentTarget.getBoundingClientRect();

  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function destination(
  e: DragPointer,
  scene: Scene,
  moving: ReadonlyMap<LayerId, Layer>,
  copies: ReadonlySet<LayerId> | undefined,
) {
  for (const element of document.elementsFromPoint(e.clientX, e.clientY)) {
    if (element === e.currentTarget) return null;

    if (!e.currentTarget.contains(element)) continue;
    let frame = element.closest<HTMLElement>(".frame");

    if (frame === null) continue;
    let ancestor = element.closest<HTMLElement>("[data-id]");

    while (ancestor !== null) {
      const id = ancestor.dataset.id === undefined ? undefined : LayerId.make(ancestor.dataset.id);

      if (id !== undefined && (moving.has(id) || copies?.has(id) === true)) {
        frame = null;
        break;
      }

      ancestor = ancestor.parentElement;
    }

    if (frame?.dataset.id !== undefined) {
      const id = outsideDrawing(scene, LayerId.make(frame.dataset.id));

      if (id === null) return null;
      const layer = scene.byId.get(id);

      // If dropping over an inherited default frame inside an untouched content slot, target the slot itself.
      if (layer?.sourceNodeId !== undefined && layer.contentSlot === undefined) {
        let cursor = layer.parent;

        while (cursor !== null) {
          const parent = scene.byId.get(cursor);

          if (parent === undefined || parent.sourceNodeId === undefined) break;

          if (parent.contentSlot !== undefined) return parent.id;
          cursor = parent.parent;
        }
      }

      return id;
    }
  }

  return undefined;
}

/** Read the browser units before the deltas. One line defaults to an em for normal line height. */
const onMac = /mac/i.test(navigator.platform);

function wheelInput(event: WheelEvent, stage: HTMLElement, box: DOMRect): WheelInput {
  let unitX = 1;
  let unitY = 1;

  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    const style = getComputedStyle(stage);

    const line = Number.parseFloat(
      style.lineHeight === "normal" ? style.fontSize : style.lineHeight,
    );

    unitX = line;
    unitY = line;
  } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    unitX = box.width;
    unitY = event.shiftKey && !event.metaKey && !event.ctrlKey ? box.width : box.height;
  }

  return {
    at: { x: event.clientX - box.left, y: event.clientY - box.top },
    deltaX: event.deltaX * unitX,
    deltaY: event.deltaY * unitY,
    // Chrome reports a pinch as Ctrl and wheel. Only on a Mac is that never a real wheel.
    zoom: event.metaKey ? "wheel" : event.ctrlKey ? (onMac ? "pinch" : "wheel") : null,
    horizontal: event.shiftKey,
  };
}

function readSafariGesture(
  event: Event,
  box: DOMRect,
): { readonly at: Point; readonly scale: number } | undefined {
  if (!("scale" in event) || !Predicate.isNumber(event.scale)) return undefined;

  if (!Number.isFinite(event.scale) || event.scale <= 0) return undefined;

  const clientX =
    "clientX" in event && Predicate.isNumber(event.clientX)
      ? event.clientX
      : box.left + box.width / 2;

  const clientY =
    "clientY" in event && Predicate.isNumber(event.clientY)
      ? event.clientY
      : box.top + box.height / 2;

  return {
    at: { x: clientX - box.left, y: clientY - box.top },
    scale: event.scale,
  };
}

function marqueeResult(
  current: Extract<Gesture, { kind: "marquee" }>,
  end: Point,
  selection: ReadonlySet<LayerId>,
  camera: Camera,
) {
  const base = new Set(current.additive ? selection : []);

  if (Math.hypot(end.x - current.start.x, end.y - current.start.y) < 3) {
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

const emptyPlaceholders: readonly CanvasPlaceholder[] = [];

export function Canvas({
  readOnly = false,
  lastText,
  previewSelection,
  panelPreview,
  pageFill,
  working,
  placeholders = emptyPlaceholders,
  dropImages,
  cssHost,
  fillIndex,
  gradientEditing,
  design,
  doc,
  tool,
  camera,
  temporaryNavigation,
  measuring,
  deepSelection,
  wheelOptions,
  snapPixels,
  showGuides,
  breakpointPreview,
  selection,
  setSelection,
  setCamera,
  choose,
  rightClickPan,
  openMenu,
  commitCopies,
  componentDrop = null,
  resizeSelection,
  onCommentClick,
}: View) {
  const stage = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [gesture, start] = useState<Gesture | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);

  const [drop, preview] = useState<{
    motion: Command | CopyDrop;
    guides: GuideFrame | null;
    gradient?: { snapped: boolean; value: string | undefined };
    spacing?: { readonly kind: SpacingHandleKind; readonly value: string };
  } | null>(null);

  useLayoutEffect(() => {
    const element = stage.current;

    if (element === null) return undefined;

    const sync = (width: number, height: number) =>
      setStageSize((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );

    sync(element.clientWidth, element.clientHeight);

    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      sync(entry.contentRect.width, entry.contentRect.height);
    });

    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  const pen = usePen({
    doc,
    pageFill,
    stage,
    tool,
    zoom: camera.zoom,
    snap: snapPixels,
    selection,
    select: setSelection,
    choose,
    fresh,
  });

  const [editing, setEditing] = useState<
    | { kind: "title"; id: LayerId }
    | OpenText
    // New text stays out of the document and its history until it has content.
    | (OpenText & {
        draft: Layer;
        before: LayerId | null;
        previous: ReadonlySet<LayerId>;
      })
    | null
  >(null);

  const typing = useMemo(
    () =>
      editing !== null && "draft" in editing
        ? ({ kind: "add", layers: [editing.draft], before: editing.before } as const)
        : null,
    [editing],
  );

  const pending = drop?.motion ?? pen.preview ?? typing ?? panelPreview?.command ?? null;

  const editor: InlineTextEditor | null = useMemo(
    () =>
      editing?.kind !== "text"
        ? null
        : {
            id: editing.id,
            render: (layer) => {
              const merge = { key: editing.sessionKey, session: true as const };
              const stored = () => session.get().sheet.layers.find(({ id }) => id === editing.id);

              const store = (patch: Patch) => {
                const current = stored();

                if ("draft" in editing && current === undefined) {
                  const text = patch.text ?? "";

                  if (text === "") return;
                  session.select(editing.previous);
                  session.dispatch(
                    {
                      kind: "add",
                      layers: [{ ...editing.draft, ...patch, name: nameFromText(text) }],
                      before: editing.before,
                    },
                    { merge },
                  );
                  setSelection(new Set([editing.id]));

                  return;
                }

                const typed = current === undefined ? patch : withOldName(current, patch, editing);
                session.dispatch(
                  { kind: "change", edits: new Map([[editing.id, typed]]) },
                  { merge },
                );
              };

              return (
                <InlineText
                  design={design}
                  layer={layer}
                  open={editing.open}
                  checkpoint={(patch) => {
                    store(patch);

                    if ("draft" in editing && stored() !== undefined)
                      setEditing({
                        kind: "text",
                        id: editing.id,
                        sessionKey: editing.sessionKey,
                        open: editing.open,
                      });
                  }}
                  finish={(patch) => {
                    // An empty text would stay behind as an invisible layer.
                    if (patch?.text === "" && layer.sourceNodeId === undefined) {
                      if (stored() !== undefined)
                        session.dispatch({ kind: "remove", ids: new Set([layer.id]) }, { merge });
                    } else if (patch !== undefined) store(patch);

                    setEditing(null);
                  }}
                  interrupted={(text, patch) => {
                    const scene = indexScene(session.get().sheet);
                    const parent = "draft" in editing ? editing.draft.parent : null;

                    const place =
                      scene.byId.get(editing.id) ??
                      (parent === null ? undefined : scene.byId.get(parent));

                    if (place !== undefined) {
                      // Another field goes on with the text, unless nobody can see it.
                      if (![place, ...ancestry(scene, place.parent)].some((item) => item.hidden))
                        return;

                      if (patch !== undefined && patch.text !== "") store(patch);
                    } else if (parent !== null || !("draft" in editing)) {
                      const typed = text !== "" && text !== editing.opened?.text;

                      if (typed || !("draft" in editing))
                        session.reportNotice(
                          "“" +
                            (layer.name === "" ? "Text" : layer.name) +
                            "” was deleted while you were typing." +
                            (typed ? " Your text: “" + text + "”" : ""),
                        );
                    }

                    setEditing(null);
                  }}
                />
              );
            },
          },
    [design, editing, setSelection],
  );

  const held = gesture !== null && "scene" in gesture ? gesture.scene : panelPreview?.scene;

  const previewDoc = useMemo(() => {
    if (pending === null) return doc;

    if (held === undefined)
      return previewSheet(design, tidyDrawings(doc, pendingSheet(doc, pending)));
    const shown = () => held.byId;
    const tidy = tidyDrawings(doc, pendingSheet(doc, pending, shown));

    return previewSheet(design, keepEmptiedStacks(doc, tidy, shown), shown);
  }, [design, doc, held, pending]);

  const active = useMemo(() => indexScene(previewDoc), [previewDoc]);

  const gestureName =
    gesture?.kind ?? (pen.dragging ? "pen" : panelPreview === null ? undefined : "size");

  const zoomDirection = temporaryNavigation === null ? null : zoomDirections[temporaryNavigation];

  const panning =
    temporaryNavigation === "pan" || (temporaryNavigation === null && tool === "Hand");

  const marqueeGesture = gesture?.kind === "marquee" ? gesture : null;

  const marked = useMemo(
    () =>
      marqueeGesture === null
        ? selection
        : marqueeResult(marqueeGesture, marqueeGesture.end, selection, camera),
    [marqueeGesture, camera, selection],
  );

  const marking = marqueeGesture !== null;
  useEffect(() => previewSelection(marking ? marked : null), [marked, marking, previewSelection]);

  const outlines = useMemo(() => {
    if (pen.active) return new Set<LayerId>();

    return pending?.kind === "copy"
      ? new Set(pending.roots)
      : new Set(editableRoots(doc.layers, marked).map((layer) => layer.id));
  }, [doc.layers, marked, pen.active, pending]);

  const chromeHidden = useSelectionChromeHidden();

  useEffect(() => {
    function reveal(event: globalThis.PointerEvent) {
      // A drag in the color picker changes a color, and the outlines would cover it.
      if (event.buttons === 0) selectionChrome.revealOnPointerMove(event.clientX, event.clientY);
    }

    window.addEventListener("pointermove", reveal, { passive: true });

    return () => window.removeEventListener("pointermove", reveal);
  }, []);

  const visibleOutlines = chromeHidden ? none : outlines;

  const guided = useMemo(() => {
    const result = new Set<LayerId>();

    if (showGuides) {
      for (const layer of previewDoc.layers) {
        if (layer.layoutGuides?.some(visibleGuide) === true) result.add(layer.id);
      }
    }

    return result;
  }, [previewDoc.layers, showGuides]);

  const editingPaint =
    gradientEditing &&
    editing === null &&
    outlines.size === 1 &&
    (gesture === null || gesture.kind === "gradient");

  const [singleOutlineId] = outlines;

  const spacingTarget =
    !readOnly &&
    !editingPaint &&
    !pen.active &&
    editing === null &&
    tool === "Select" &&
    outlines.size === 1 &&
    singleOutlineId !== undefined &&
    (gesture === null || gesture.kind === "spacing") &&
    flexLayoutOf(active.byId.get(singleOutlineId)) !== undefined
      ? singleOutlineId
      : undefined;

  function clickThrough(element: HTMLElement, scene: Scene, point: Point) {
    const layer = layerAt(element, scene, point, selection, deepSelection ? "deep" : "shallow");

    return new Set(layer === undefined || isArtboardBody(scene, layer, none) ? [] : [layer.id]);
  }

  function edit(id?: LayerId) {
    if (
      readOnly ||
      (id === undefined && selection.size !== 1) ||
      tool !== "Select" ||
      temporaryNavigation !== null ||
      gesture !== null
    )
      return false;
    const targetId = id ?? selection.values().next().value;

    if (targetId === undefined) return false;
    const layer = active.byId.get(targetId);

    if (layer === undefined) return false;
    const chain = [layer, ...ancestry(active, layer.parent)];

    if (chain.some((item) => item.locked)) return false;

    const path = layer.path ? layer : onlyPath(active, layer);

    if (path !== undefined && !path.locked && !chain.some((item) => item.hidden)) {
      if (path !== layer) setSelection(new Set([path.id]));
      pen.edit(indexScene(doc, stage.current ?? undefined), path.id);

      return true;
    }

    if (layer.kind !== "Text") return false;
    const sessionKey = "inline-text:" + crypto.randomUUID();
    const hiddenChain = chain.filter((item) => item.hidden);

    if (hiddenChain.length > 0) {
      const edits = new Map<LayerId, Patch>(
        hiddenChain.map((item) => [item.id, { hidden: false }]),
      );

      session.dispatch({ kind: "change", edits }, { merge: { key: sessionKey, session: true } });
    }

    setEditing({
      kind: "text",
      id: layer.id,
      sessionKey,
      open: { current: null },
      opened: { text: layer.text, name: layer.name },
    });

    return true;
  }

  const activate = useEffectEvent((event: KeyboardEvent) => {
    if (
      readOnly ||
      picker !== null ||
      event.defaultPrevented ||
      event.key !== "Enter" ||
      (event.target instanceof Element &&
        event.target.closest(
          ".pages-section, .layers-bar, .range-toolbar, .left-tabs, .component-library, .fill-rows, .border-side-rows, .formatting-panel, .shortcut-panel, .ct-control, .ct-popover, dialog, [role=menu], [role=separator], hr[tabindex], [aria-haspopup], [aria-expanded]",
        ) !== null) ||
      document.querySelector(".color-popover, .formatting-panel, .theme-popover, .shader-menu") !==
        null ||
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

  const lastDrag = useRef<DragPointer | null>(null);

  const lastPress = useRef<{
    readonly at: number;
    readonly x: number;
    readonly y: number;
    readonly signature: string;
  } | null>(null);

  const openedOnPress = useRef<{
    readonly id: LayerId;
    readonly edit: boolean;
    readonly shift: boolean;
  } | null>(null);

  const keepParent = useRef(false);
  const copies = useRef<ReturnType<typeof prepareCopies> | null>(null);
  const dragMoved = useRef(false);
  const moveFrame = useRef<number | null>(null);

  const pendingMove = useRef<{
    readonly gesture: Gesture;
    readonly point: Point;
    readonly pointer: DragPointer;
  } | null>(null);

  function cancelPendingMove() {
    if (moveFrame.current !== null) {
      cancelAnimationFrame(moveFrame.current);
      moveFrame.current = null;
    }

    pendingMove.current = null;
  }

  function cancel() {
    cancelPendingMove();
    pen.cancel();
    lastDrag.current = null;
    copies.current = null;
    keepParent.current = false;
    dragMoved.current = false;
    start(null);
    preview(null);
  }

  useEffect(() => cancelPendingMove, []);

  const cancelOnBlur = useEffectEvent(cancel);

  const gestureKey = useEffectEvent((e: KeyboardEvent) => {
    const pressed = e.type === "keydown";

    const space = e.key === " " || e.code === "Space";

    if (
      (space || e.key === "Alt" || e.key === "Shift" || e.key === "Control" || e.key === "Meta") &&
      gesture !== null &&
      gesture.kind !== "pan" &&
      gesture.kind !== "marquee" &&
      gesture.kind !== "draw"
    ) {
      e.preventDefault();

      if (e.repeat) return;

      if (space) keepParent.current = pressed;

      // A modifier can change the drop even with a stationary pointer.
      if (lastDrag.current !== null) {
        cancelPendingMove();
        preview(
          drag(gesture, {
            ...lastDrag.current,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
          }),
        );
      }

      return;
    }

    if (!pressed) return;

    if (!readOnly && gesture === null && pen.key(e)) {
      e.preventDefault();

      return;
    }

    if (e.key === "Escape" && gesture !== null) {
      e.preventDefault();
      cancel();
    } else activate(e);
  });

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      gestureKey(e);
    }

    function handleOutsidePress(e: globalThis.PointerEvent) {
      if (!(e.target instanceof Node) || stage.current?.contains(e.target) !== true) {
        lastPress.current = null;
      }
    }

    function handleBlur() {
      lastPress.current = null;
      cancelOnBlur();
    }

    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("keyup", handleKey, true);
    window.addEventListener("pointerdown", handleOutsidePress, true);
    window.addEventListener("blur", handleBlur);

    return () => {
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("keyup", handleKey, true);
      window.removeEventListener("pointerdown", handleOutsidePress, true);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);
  useEffect(() => {
    const element = stage.current;

    if (element === null) return undefined;

    const queue: WheelInput[] = [];
    let frame: number | null = null;
    let cachedBox: DOMRect | null = null;
    let pinchScale: number | null = null;

    const flush = () => {
      frame = null;
      cachedBox = null;

      if (queue.length === 0) return;
      const batch = queue.splice(0);

      setCamera((current) => {
        let next = current;

        for (const item of batch) next = wheelCamera(next, item, wheelOptions);

        return next;
      });
    };

    const wheel = (event: WheelEvent) => {
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        event.target instanceof Element &&
        event.target.closest("[data-overflow=scroll]") !== null
      )
        return;
      event.preventDefault();

      if (gesture !== null || (pinchScale !== null && (event.ctrlKey || event.metaKey))) return;
      cachedBox ??= element.getBoundingClientRect();
      queue.push(wheelInput(event, element, cachedBox));
      frame ??= requestAnimationFrame(flush);
    };

    const gestureStart = (event: Event) => {
      event.preventDefault();

      if (gesture !== null) return;
      const parsed = readSafariGesture(event, element.getBoundingClientRect());
      pinchScale = parsed?.scale ?? 1;
    };

    const gestureChange = (event: Event) => {
      event.preventDefault();

      if (gesture !== null) return;
      const parsed = readSafariGesture(event, element.getBoundingClientRect());

      if (parsed === undefined) return;
      const previous = pinchScale ?? 1;
      pinchScale = parsed.scale;
      const factor = parsed.scale / previous;

      if (factor !== 1) setCamera((current) => zoomAt(current, parsed.at, factor));
    };

    const gestureEnd = (event: Event) => {
      event.preventDefault();
      pinchScale = null;
    };

    element.addEventListener("wheel", wheel, { passive: false });
    element.addEventListener("gesturestart", gestureStart, { passive: false });
    element.addEventListener("gesturechange", gestureChange, { passive: false });
    element.addEventListener("gestureend", gestureEnd, { passive: false });

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      queue.length = 0;
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("gesturestart", gestureStart);
      element.removeEventListener("gesturechange", gestureChange);
      element.removeEventListener("gestureend", gestureEnd);
    };
  }, [wheelOptions, setCamera, gesture]);

  function openMenuAt(element: HTMLElement, at: Point) {
    // The bounds around several layers belong to the selection, including the gaps between them.
    const group = element.querySelector(".group-bounds")?.getBoundingClientRect();

    const inside =
      group !== undefined &&
      at.x >= group.left &&
      at.x <= group.right &&
      at.y >= group.top &&
      at.y <= group.bottom;

    const next = inside
      ? selection
      : menuSelection(element, active, at, selection, deepSelection ? "deep" : "shallow");

    if (next !== selection) setSelection(new Set(next));
    openMenu(next.size === 0 ? "canvas" : "layers", at, layersAt(element, active, at).layers);
  }

  function begin(e: PointerEvent<HTMLDivElement>) {
    if (
      !e.isPrimary ||
      (e.button === 2 && (!rightClickPan || e.ctrlKey || e.metaKey || editing !== null)) ||
      gesture !== null ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return;
    const point = location(e);

    if (e.button === 2) {
      e.currentTarget.setPointerCapture(e.pointerId);
      start({ kind: "pan", camera, start: point, menu: true });

      return;
    }

    if (zoomDirection !== null && e.button !== 1) {
      if (e.button === 0) {
        e.preventDefault();
        setCamera(zoomAt(camera, point, nextZoom(camera.zoom, zoomDirection) / camera.zoom));
      }

      return;
    }

    if (tool === "Comment" && temporaryNavigation === null && e.button === 0) {
      if (onCommentClick !== undefined) {
        const scene = indexScene(doc, e.currentTarget);
        const direct = e.target instanceof Element ? canvasLayer(e.target) : null;
        const hitId = direct?.dataset.id;

        onCommentClick({
          world: toWorld(camera, point),
          screen: point,
          layerId: hitId === undefined ? null : LayerId.make(hitId),
          scene,
        });
      }

      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (readOnly) {
      if (temporaryNavigation === "pan" || tool === "Hand" || e.button === 1) {
        start({ kind: "pan", camera, start: point });

        return;
      }

      const scene = indexScene(doc, e.currentTarget);
      const direct = e.target instanceof Element ? canvasLayer(e.target) : null;
      const id = direct?.dataset.id;
      const deep = e.ctrlKey || e.metaKey;

      const hit =
        id === undefined
          ? undefined
          : pointerTarget(
              scene,
              LayerId.make(id),
              selection,
              deep || deepSelection ? "deep" : "shallow",
            );

      start({
        kind: "pan",
        camera,
        start: point,
        click: { id: hit?.id, additive: e.shiftKey },
      });

      return;
    }

    if (temporaryNavigation === "pan" || tool === "Hand" || e.button === 1) {
      start({ kind: "pan", camera, start: point });

      return;
    }

    const scene = indexScene(doc, e.currentTarget);
    const at = toWorld(camera, point);
    const pixels = pixelSnapping(snapPixels);
    const target = e.target;
    const title = target instanceof Element && target.closest("[data-artboard]") !== null;
    const direct = target instanceof Element ? canvasLayer(target) : null;
    const handle = handleAt(target);

    if (editingPaint) {
      const id = outlines.values().next().value;
      const layer = id === undefined ? undefined : scene.byId.get(id);

      const dragPaint =
        layer === undefined
          ? undefined
          : gradientDrag(scene, layer, camera.zoom, target, at, fillIndex);

      if (dragPaint) {
        e.preventDefault();
        start({ kind: "gradient", drag: dragPaint });

        return;
      }
    }

    if (spacingTarget !== undefined) {
      const layer = scene.byId.get(spacingTarget);
      const dragSpacing = layer === undefined ? undefined : spacingDrag(scene, layer, target, at);

      if (dragSpacing !== undefined) {
        e.preventDefault();
        start({ kind: "spacing", drag: dragSpacing });

        return;
      }
    }

    if (handle !== undefined && tool === "Select" && outlines.size > 0) {
      start({
        kind: "transform",
        click:
          handle === "rotate" && !e.shiftKey
            ? clickThrough(e.currentTarget, scene, { x: e.clientX, y: e.clientY })
            : undefined,
        handle,
        ids: outlines,
        start: at,
        scene,
        pixels,
        snap: guideSession(scene, outlines, camera.zoom, showGuides, handle),
      });

      return;
    }

    const id = direct?.dataset.id;
    const deep = e.ctrlKey || e.metaKey;
    openedOnPress.current = null;

    let hit =
      id === undefined
        ? undefined
        : pointerTarget(
            scene,
            LayerId.make(id),
            selection,
            deep || deepSelection || tool !== "Select" ? "deep" : "shallow",
          );

    const hitParent = hit?.kind === "Frame" ? hit.id : (hit?.parent ?? null);

    const penParent =
      tool === "Path" && !isSvgContainer(scene, hitParent)
        ? (visibleContainerAt(scene, at, hit?.id) ?? hitParent)
        : hitParent;

    if (pen.begin(scene, penParent, at, target)) {
      lastPress.current = null;
      e.preventDefault();

      return;
    }

    if (tool === "Comment") {
      lastPress.current = null;

      return;
    }

    if (title && tool !== "Select") choose("Select");

    if (!title && tool !== "Select") {
      lastPress.current = null;
      const parent = outsideDrawing(scene, hitParent);
      const origin = insideParent(scene, parent, at);
      const drawn = drawnLayer(fresh(), tool, origin, parent, pixels.point);

      const draft =
        tool === "Text" ? textDefaults(drawn, lastText.current, scene, pageFill) : drawn;

      const direction = parent === null ? undefined : flowAxis(scene.byId.get(parent), draft);

      const before =
        direction === undefined
          ? null
          : drawnBefore(
              (scene.children.get(parent) ?? []).map((item) => scene.byId.get(item.id) ?? item),
              direction,
              origin,
              parent === null ? undefined : scene.byId.get(parent),
            );

      start({ kind: "draw", draft, start: origin, scene, pixels, zoom: camera.zoom, before });

      return;
    }

    // A finger may rest on a layer to open its menu, so only a finished double tap goes inside.
    const drills = !title && !deep && e.button === 0 && e.pointerType !== "touch";

    if (id !== undefined && drills) {
      const prev = lastPress.current;

      const repeatPress =
        prev !== null &&
        prev.signature === selectionSignature(selection) &&
        e.timeStamp - prev.at <= doubleClickMs &&
        Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= doubleClickDistance;

      if (repeatPress) {
        const opened = doubleClickTarget(scene, LayerId.make(id), selection);

        if (
          opened !== undefined &&
          !isArtboardBody(scene, opened.layer, selection) &&
          (!e.shiftKey ||
            pointerTarget(scene, opened.layer.id, selection, "shallow") !== opened.layer)
        ) {
          hit = opened.layer;
          openedOnPress.current = { id: opened.layer.id, edit: opened.edit, shift: e.shiftKey };
        }
      }
    } else lastPress.current = null;

    const body = hit !== undefined && !title && isArtboardBody(scene, hit, selection);

    // Command, or Ctrl outside a Mac, selects through frames. A drag with it is always a marquee.
    if (hit === undefined || body || (!title && (e.metaKey || (e.ctrlKey && !isMac)))) {
      lastPress.current = null;
      start({
        kind: "marquee",
        start: point,
        end: point,
        scene,
        deep,
        additive: e.shiftKey,
        click: body ? undefined : hit?.id,
      });

      return;
    }

    const drilled = openedOnPress.current !== null && !openedOnPress.current.edit;
    const chosen = !drilled && selection.has(hit.id);
    const next = new Set(chosen || e.shiftKey ? selection : []);

    if (drilled) {
      for (const parent of ancestry(scene, hit.parent)) next.delete(parent.id);
    }

    next.add(hit.id);

    if (!chosen) setSelection(next);
    // Pressing a selected layer may start a drag of them all. A plain click keeps only that layer,
    // and a Shift click removes it.
    let click: ReadonlySet<LayerId> | undefined;

    if (chosen && e.shiftKey) click = new Set([...selection].filter((item) => item !== hit.id));
    else if (chosen && selection.size > 1) click = new Set([hit.id]);

    // The press that opened a frame ends the double-click, so a third fast click goes no deeper.
    if (openedOnPress.current !== null) lastPress.current = null;
    else if (id !== undefined && drills) {
      lastPress.current = {
        at: e.timeStamp,
        x: e.clientX,
        y: e.clientY,
        signature: selectionSignature(click ?? next),
      };
    }

    if (hit.parent !== null) {
      const direction = flowAxis(scene.byId.get(hit.parent), hit);

      if (direction !== undefined) {
        const layers = editableRoots(doc.layers, next);
        const moving = new Map(layers.map((item) => [item.id, item]));
        start({
          kind: "reorder",
          click,
          start: at,
          scene,
          pixels,
          id: hit.id,
          moving: moving.has(hit.id) ? moving : new Map([[hit.id, hit]]),
          parent: hit.parent,
          insert: flowInsertion(
            (scene.children.get(hit.parent) ?? []).map((item) => scene.byId.get(item.id) ?? item),
            direction,
            hit.id,
            scene.byId.get(hit.parent),
          ),
        });

        return;
      }
    }

    const layers = editableRoots(doc.layers, next).filter(
      (item) => item.parent === null || flowAxis(scene.byId.get(item.parent), item) === undefined,
    );

    const grabbed = layers.find((item) => item.id === hit.id) ?? layers[0];

    if (grabbed === undefined) return;

    // Selections crossing different coordinate systems share the canvas axes.
    const parent = layers.every((item) => item.parent === grabbed.parent) ? grabbed.parent : null;

    const anchor =
      parent === grabbed.parent
        ? { x: grabbed.x, y: grabbed.y }
        : relativePose(scene, grabbed, null, { x: 0, y: 0 });

    const moving = new Map(layers.map((item) => [item.id, item]));
    start({
      kind: title ? "title" : "move",
      click,
      id: grabbed.id,
      moving,
      snap: guideSession(scene, new Set(moving.keys()), camera.zoom, showGuides),
      start: at,
      scene,
      pixels,
      parent,
      anchor,
    });
  }

  function drag(current: Exclude<Gesture, { kind: "pan" | "marquee" }>, e: DragPointer) {
    const end = toWorld(camera, location(e));

    if (current.kind === "gradient") return current.drag(end, e.shiftKey, e.ctrlKey || e.metaKey);

    if (current.kind === "spacing") return current.drag(end, e.altKey, e.shiftKey);
    const raw = planMotion(current, e, end);

    if (raw === null) return null;

    const aligned =
      raw.kind === "change" && "snap" in current && !e.ctrlKey && !e.metaKey
        ? current.snap?.(raw, current.kind !== "transform" && e.altKey, (delta) =>
            movement(current, { x: end.x + delta.x, y: end.y + delta.y }, e.shiftKey, e.altKey),
          )
        : undefined;

    const motion = aligned?.motion ?? raw;
    const guides = aligned?.guides ?? null;

    if (!e.altKey || current.kind === "draw" || current.kind === "transform")
      return { motion, guides };

    copies.current ??= prepareCopies(doc, current.moving, fresh, () => current.scene.byId);
    const copy = copies.current.place(motion);

    return copy === null ? null : { motion: copy, guides };
  }

  function planMotion(
    current: Exclude<Gesture, { kind: "pan" | "marquee" | "gradient" | "spacing" }>,
    e: DragPointer,
    end: Point,
  ) {
    if (
      (current.kind === "move" || current.kind === "reorder") &&
      !e.shiftKey &&
      !keepParent.current &&
      !staysInDrawing(current.scene, current.id, end, camera.zoom)
    ) {
      const over = destination(e, current.scene, current.moving, copies.current?.rootIds);
      const keepAbsolute = e.ctrlKey || e.metaKey;

      const inOwnStack =
        current.kind === "reorder" &&
        over !== undefined &&
        ancestry(current.scene, over).some((frame) => frame.id === current.parent);

      const parent = inOwnStack ? current.parent : over;

      if (parent !== undefined && (!inOwnStack || keepAbsolute)) {
        const delta = { x: end.x - current.start.x, y: end.y - current.start.y };
        const target = parent === null ? undefined : current.scene.byId.get(parent);

        // A grabbed layer that stays in its stack moves by itself, and so do the others.
        const joinsFlow =
          !keepAbsolute &&
          current.moving.get(current.id)?.parent !== parent &&
          isStackFrame(target) &&
          [...current.moving.values()].some((item) => {
            const oldParent =
              item.parent === null ? undefined : current.scene.byId.get(item.parent);

            return !isStackFrame(oldParent) || item.pins == null;
          });

        const before =
          joinsFlow && target !== undefined && parent !== null
            ? stackDropBefore(
                target,
                (current.scene.children.get(parent) ?? []).map(
                  (item) => current.scene.byId.get(item.id) ?? item,
                ),
                insideParent(current.scene, parent, end),
                new Set(current.moving.keys()),
              )
            : undefined;

        const command = relocate(current.scene, current.id, parent, delta, {
          // Layers from elsewhere stay out of a stack that the grabbed layer was already in.
          moving: [...current.moving.values()].flatMap((item) =>
            !inOwnStack || item.parent === parent ? [item.id] : [],
          ),
          snap: current.pixels.point,
          ...(before !== undefined && { before }),
          ...(keepAbsolute && isStackFrame(target) && { absolute: true }),
        });

        if (command !== null) return command;
      }
    }

    return movement(current, end, e.shiftKey, e.altKey, e.ctrlKey || e.metaKey, fillIndex);
  }

  function flushMove() {
    moveFrame.current = null;
    const queued = pendingMove.current;
    pendingMove.current = null;

    if (queued === null) return;
    const { gesture: activeGesture, point, pointer } = queued;

    if (activeGesture.kind === "pan") {
      setCamera({
        ...activeGesture.camera,
        x: activeGesture.camera.x + point.x - activeGesture.start.x,
        y: activeGesture.camera.y + point.y - activeGesture.start.y,
      });
    } else if (activeGesture.kind === "marquee") start({ ...activeGesture, end: point });
    else preview(drag(activeGesture, pointer));
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    if (e.isPrimary && gesture === null && pen.active) {
      pen.move(toWorld(camera, location(e)), e.altKey, false);

      return;
    }

    if (!e.isPrimary || gesture === null) return;
    const point = location(e);

    if (
      gesture.kind === "pan" &&
      (gesture.click !== undefined || gesture.menu === true) &&
      !dragMoved.current &&
      Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) < 3
    )
      return;

    const { currentTarget, clientX, clientY, shiftKey, altKey, ctrlKey, metaKey } = e;

    const pointer: DragPointer = {
      currentTarget,
      clientX,
      clientY,
      shiftKey,
      altKey,
      ctrlKey,
      metaKey,
    };

    dragMoved.current = true;

    if (gesture.kind !== "pan" && gesture.kind !== "marquee" && gesture.kind !== "draw")
      lastDrag.current = pointer;

    pendingMove.current = { gesture, point, pointer };
    moveFrame.current ??= requestAnimationFrame(flushMove);
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    if (e.isPrimary && gesture === null && pen.dragging) {
      pen.move(toWorld(camera, location(e)), e.altKey, true);

      return;
    }

    if (!e.isPrimary || gesture === null) return;
    const hadMotion = dragMoved.current;

    if (hadMotion) {
      lastPress.current = null;
      openedOnPress.current = null;
    }

    cancelPendingMove();

    if (gesture.kind === "pan") {
      if (hadMotion) {
        const point = location(e);
        setCamera({
          ...gesture.camera,
          x: gesture.camera.x + point.x - gesture.start.x,
          y: gesture.camera.y + point.y - gesture.start.y,
        });
      } else if (gesture.menu === true) openMenuAt(e.currentTarget, { x: e.clientX, y: e.clientY });
      else if (gesture.click !== undefined) {
        const { id, additive } = gesture.click;

        if (id === undefined) {
          if (!additive) setSelection(new Set());
        } else {
          const next = new Set(additive ? selection : []);

          if (additive && next.has(id)) next.delete(id);
          else next.add(id);

          setSelection(next);
        }
      }
    } else if (gesture.kind === "marquee")
      setSelection(marqueeResult(gesture, location(e), selection, camera));
    else if (gesture.kind === "draw" || pending !== null || hadMotion) {
      const command = drag(gesture, e)?.motion ?? null;

      if (gesture.kind === "draw" && gesture.draft.kind === "Text") {
        const [draft] = command?.kind === "add" ? command.layers : [];

        if (draft !== undefined) {
          setSelection(new Set());
          setEditing({
            kind: "text",
            id: draft.id,
            sessionKey: "inline-text:" + crypto.randomUUID(),
            open: { current: null },
            draft,
            before: gesture.before,
            previous: selection,
          });
          choose("Select");
        }

        cancel();

        return;
      }

      if (command?.kind === "copy") commitCopies(command, held);
      else if (command !== null)
        session.dispatch(
          gesture.kind === "draw" && command.kind === "add"
            ? adoptEnclosed(gesture.scene, session.get().sheet, command)
            : command,
          { scene: held },
        );

      if (gesture.kind === "draw") {
        setSelection(new Set([gesture.draft.id]));
        choose("Select");
      }
    } else if ("click" in gesture && gesture.click !== undefined)
      setSelection(new Set(gesture.click));

    cancel();
  }

  const rootLayerList = active.children.get(null);

  const visibleRoots = useMemo(() => {
    if (
      pen.active ||
      gesture?.kind === "marquee" ||
      gesture?.kind === "draw" ||
      rootLayerList === undefined ||
      rootLayerList.length <= 1 ||
      active.byId.size < 80
    )
      return undefined;

    const viewport = visibleWorldBounds(camera, stageSize.width, stageSize.height);

    if (viewport === undefined) return undefined;

    const pinned = new Set<LayerId>();

    const pinBranch = (id: LayerId | null | undefined) => {
      if (id === null || id === undefined) return;
      const chain = ancestry(active, id);
      const top = chain.at(-1);

      if (top !== undefined) pinned.add(top.id);
    };

    for (const id of outlines) pinBranch(id);

    for (const id of selection) pinBranch(id);
    pinBranch(editing?.id);

    if (pending !== null) {
      if (pending.kind === "copy") {
        for (const id of pending.roots) pinBranch(id);
      } else if (pending.kind === "reparent") {
        pinBranch(pending.parent);

        for (const id of pending.placements.keys()) pinBranch(id);
      } else if (pending.kind === "insert") {
        pinBranch(pending.id);
      } else if (pending.kind === "change") {
        for (const id of pending.edits.keys()) pinBranch(id);
      }
    }

    for (const root of rootLayerList) {
      if (
        root.hidden ||
        root.widthSizing !== undefined ||
        root.heightSizing !== undefined ||
        root.overflow === "scroll"
      )
        pinned.add(root.id);
    }

    return visibleRootIds(active, viewport, pinned);
  }, [
    active,
    camera,
    editing,
    gesture?.kind,
    outlines,
    pen.active,
    pending,
    rootLayerList,
    selection,
    stageSize,
  ]);

  let culledCount = 0;

  if (visibleRoots !== undefined && rootLayerList !== undefined) {
    for (const root of rootLayerList) {
      if (!root.hidden && !visibleRoots.has(root.id)) culledCount += 1;
    }
  }

  const cameraStyle = {
    "--canvas-pixel": String(1 / camera.zoom) + "px",
    transform:
      "translate(" +
      String(camera.x) +
      "px," +
      String(camera.y) +
      "px) scale(" +
      String(camera.zoom) +
      ")",
  } satisfies CSSProperties & { readonly "--canvas-pixel": string };

  const cursor =
    pending?.kind === "copy"
      ? "copy"
      : gesture?.kind === "pan"
        ? "grabbing"
        : panning
          ? "grab"
          : (temporaryNavigation ?? (readOnly || tool === "Select" ? "default" : "crosshair"));

  // Skip dots at small scales, where they would otherwise merge into a grey fill.
  const grid = 24 * camera.zoom * 2 ** Math.max(0, Math.ceil(-1 - Math.log2(camera.zoom)));

  const componentDropMarker: Command | null =
    pending === null && componentDrop?.parent !== undefined && componentDrop.parent !== null
      ? { kind: "reparent", parent: componentDrop.parent, placements: new Map() }
      : null;

  const componentDropLine =
    componentDrop?.insertion !== undefined
      ? stackDropLine(
          indexScene(previewDoc, stage.current ?? undefined),
          componentDrop.insertion,
          camera.zoom,
        )
      : undefined;

  return (
    <>
      <div
        onContextMenu={(event) => {
          // Panning with the right button opens the menu itself, once the button is up.
          const pans = rightClickPan && event.button === 2 && !event.ctrlKey && !event.metaKey;

          if (editing !== null) return;

          if (gesture !== null || pans) {
            event.preventDefault();

            return;
          }

          const point = { x: event.clientX, y: event.clientY };
          event.preventDefault();

          if (event.ctrlKey || event.metaKey) {
            const menu = layersAt(event.currentTarget, active, point);
            setPicker(menu.layers.length > 0 ? menu : null);
          } else openMenuAt(event.currentTarget, point);
        }}
        onDragOver={(event) => {
          if (readOnly) return;

          if (event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(event) => {
          if (readOnly || !event.dataTransfer.files.length) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          void dropImages(Array.from(event.dataTransfer.files), {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
        }}
        ref={stage}
        className="stage"
        data-readonly={readOnly ? "true" : undefined}
        data-gesture={gestureName}
        data-gradient-snap={drop?.gradient?.snapped === true ? true : undefined}
        data-navigation={temporaryNavigation ?? undefined}
        data-testid="canvas"
        style={{
          cursor,
          backgroundSize: String(grid) + "px " + String(grid) + "px",
          backgroundPosition: String(camera.x) + "px " + String(camera.y) + "px",
          ...stageBackgroundStyle(pageFill),
        }}
        onDoubleClick={(e) => {
          if (
            readOnly ||
            e.target instanceof HTMLInputElement ||
            e.target instanceof HTMLTextAreaElement ||
            temporaryNavigation !== null ||
            tool !== "Select"
          )
            return;

          // Pointer capture can retarget the click to the stage, including projected grips.
          const target = document.elementFromPoint(e.clientX, e.clientY);

          if (target === null || !e.currentTarget.contains(target)) return;

          if (
            pen.doubleClick(target) ||
            target.closest(".gradient-handles") ||
            target.closest(".spacing-handles")
          )
            return;
          const handle = handleAt(target);

          if (handle !== undefined) {
            if (handle === "rotate") return;
            e.preventDefault();
            const [selected] = selection;

            if (selection.size === 1 && selected && active.byId.get(selected)?.path && !e.altKey)
              edit(selected);
            else
              resizeSelection(
                e.altKey ? "fill" : "fit",
                handle === "e" || handle === "w"
                  ? "width"
                  : handle === "n" || handle === "s"
                    ? "height"
                    : undefined,
              );

            return;
          }

          const element = canvasLayer(target);

          if (element?.dataset.id === undefined) return;
          const title = target.closest("[data-artboard]") !== null;

          if (!title && openedOnPress.current !== null) {
            const pressed = openedOnPress.current;
            openedOnPress.current = null;

            if (pressed.edit && !pressed.shift) {
              const targetLayer = active.byId.get(pressed.id);

              if (targetLayer && (targetLayer.kind === "Text" || targetLayer.path))
                edit(pressed.id);
            }

            return;
          }

          const opened = doubleClickTarget(active, LayerId.make(element.dataset.id), selection);

          if (opened === undefined) return;
          const hit = opened.layer;

          if (!title && isArtboardBody(active, hit, selection)) return;

          if (isVisibleArtboard(hit) && title) {
            e.preventDefault();
            setSelection(new Set([hit.id]));
            setEditing({ kind: "title", id: hit.id });

            return;
          }

          // Both clicks have already added and removed a layer that a single click can reach.
          if (e.shiftKey && pointerTarget(active, hit.id, selection, "shallow") === hit) return;
          const next = new Set(e.shiftKey ? selection : []);

          for (const parent of ancestry(active, hit.parent)) next.delete(parent.id);
          next.add(hit.id);
          setSelection(next);

          if ((hit.kind === "Text" || hit.path) && opened.edit && !e.shiftKey) edit(hit.id);
        }}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={cancel}
      >
        <div
          className="camera"
          data-culled={culledCount > 0 ? culledCount : undefined}
          style={cameraStyle}
        >
          {renderTree(
            active,
            null,
            editor,
            pending?.kind === "copy" ? pending.marker : (pending ?? componentDropMarker),
            visibleRoots,
          )}
          <CanvasPlaceholders placeholders={placeholders} />
          {componentDropLine === undefined ? null : (
            <span
              className="component-drop-indicator"
              data-testid="component-drop-indicator"
              style={{
                left: componentDropLine.x,
                top: componentDropLine.y,
                width: componentDropLine.width,
                height: componentDropLine.height,
                transformOrigin: "0 0",
                transform:
                  componentDropLine.rotation === 0
                    ? undefined
                    : "rotate(" + String(componentDropLine.rotation) + "deg)",
              }}
            />
          )}
          {pen.overlay}
          {active.children
            .get(null)
            ?.filter(
              (layer) =>
                isVisibleArtboard(layer) &&
                (visibleRoots === undefined || visibleRoots.has(layer.id)),
            )
            .map((layer) => (
              <ArtboardTitle
                working={working?.has(layer.id) === true}
                key={layer.id}
                layer={layer}
                zoom={camera.zoom}
                selected={visibleOutlines.has(layer.id)}
                editing={editing?.kind === "title" && editing.id === layer.id}
                finish={() => setEditing(null)}
              />
            ))}
          {breakpointPreview.size > 0
            ? (active.children.get(null) ?? []).flatMap((layer) =>
                isVisibleArtboard(layer) &&
                breakpointPreview.has(layer.id) &&
                (layer.breakpoints?.length ?? 0) > 0
                  ? [
                      <BreakpointPreviewStrip
                        key={"bp-preview-" + layer.id}
                        doc={previewDoc}
                        artboard={layer}
                        zoom={camera.zoom}
                        onSelectBreakpoint={(breakpointId) => {
                          session.breakpoint({
                            kind: "select",
                            artboardId: layer.id,
                            id: breakpointId,
                          });
                        }}
                      />,
                    ]
                  : [],
              )
            : null}
          {guided.size > 0 ||
          visibleOutlines.size > 0 ||
          (!chromeHidden && spacingTarget !== undefined) ? (
            <SelectionOverlay
              showSize={editing === null && !chromeHidden}
              transforms={
                !readOnly && tool === "Select" && editing === null && !pen.active && !chromeHidden
              }
              gradientIndex={editingPaint && !chromeHidden ? fillIndex : undefined}
              spacingTarget={chromeHidden ? undefined : spacingTarget}
              spacingActive={drop?.spacing?.kind}
              doc={previewDoc}
              guided={guided}
              outlines={visibleOutlines}
              zoom={camera.zoom}
            />
          ) : null}
        </div>
        {pen.hint !== null ? <div className="pen-hint">{pen.hint}</div> : null}
        {drop?.gradient?.value !== undefined ? (
          <output className="gradient-reading">{drop.gradient.value}</output>
        ) : null}
        {drop?.spacing?.value !== undefined ? (
          <output className="spacing-reading" data-testid="spacing-reading">
            {drop.spacing.value}
          </output>
        ) : null}
        {drop?.guides ? <SnapFeedback guides={drop.guides} camera={camera} /> : null}
        {gesture === null &&
        !pen.active &&
        tool === "Select" &&
        temporaryNavigation === null &&
        editing === null &&
        picker === null ? (
          <HoverFeedback
            camera={camera}
            doc={doc}
            scene={active}
            selection={selection}
            measuring={measuring && visibleOutlines.size > 0}
            outlines={visibleOutlines}
            deep={deepSelection}
          />
        ) : null}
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
      <PagePreview stage={stage} />
      {cssHost !== null && selection.size === 1 ? (
        <LiveCss scene={active} host={cssHost} selection={selection} />
      ) : null}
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

/** Project the same transient scene as the artwork without putting drag previews into history. */
function LiveCss({
  scene,
  host,
  selection,
}: {
  scene: Scene;
  host: HTMLDivElement;
  selection: ReadonlySet<LayerId>;
}) {
  const [id] = selection;
  const node = id === undefined ? undefined : scene.byId.get(id);

  return node === undefined ? null : createPortal(<CssText scene={scene} layer={node} />, host);
}

function CssText({ scene, layer }: { scene: Scene; layer: Layer }) {
  const css = layerCss(scene, usePreviewedLayer(layer));

  return <textarea readOnly spellCheck={false} aria-label="Layer CSS" value={css} />;
}

/** Paint a dragged page color without drawing the canvas and its layers again. */
function PagePreview({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const fill = usePreviewedPageFill();

  useLayoutEffect(() => {
    const element = stage.current;

    if (fill === undefined || element === null) return undefined;
    element.style.setProperty("--page-preview", paintColor(fill));
    element.dataset["pagePreview"] = "true";

    return () => {
      element.style.removeProperty("--page-preview");
      delete element.dataset["pagePreview"];
    };
  }, [fill, stage]);

  return null;
}

const none: ReadonlySet<LayerId> = new Set();

/** Keep selection controls outside the layers while tracking layout and scrolling. */
function SelectionOverlay({
  showSize,
  transforms,
  gradientIndex,
  spacingTarget,
  spacingActive,
  guided,
  doc,
  outlines,
  zoom,
}: {
  showSize: boolean;
  /** Whether the pointer can resize and rotate, which only the Select tool does. */
  transforms: boolean;
  doc: Sheet;
  gradientIndex: number | undefined;
  spacingTarget: LayerId | undefined;
  spacingActive: SpacingHandleKind | undefined;
  guided: ReadonlySet<LayerId>;
  outlines: ReadonlySet<LayerId>;
  zoom: number;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Scene>();
  useLayoutEffect(() => {
    const stage = overlay.current?.closest<HTMLElement>(".stage");

    if (!stage) return undefined;
    const refresh = () => setScene(indexScene(doc, stage));
    refresh();
    const observer = new ResizeObserver(refresh);

    for (const element of stage.querySelectorAll("[data-responsive]")) observer.observe(element);
    stage.addEventListener("scroll", refresh, true);
    document.fonts.addEventListener("loadingdone", refresh);

    return () => {
      observer.disconnect();
      stage.removeEventListener("scroll", refresh, true);
      document.fonts.removeEventListener("loadingdone", refresh);
    };
  }, [doc]);

  const group =
    scene !== undefined && outlines.size > 1 ? selectionBounds(scene, outlines) : undefined;

  const pixels = { "--canvas-pixel": String(1 / zoom) + "px" };

  return (
    <div ref={overlay} className="selection-overlay" style={{ ...pixels, pointerEvents: "none" }}>
      {scene === undefined ? null : (
        <>
          <SelectionProjection
            scene={scene}
            selected={outlines}
            guided={none}
            zoom={zoom}
            handles={
              gradientIndex !== undefined
                ? { gradientIndex }
                : transforms && outlines.size === 1
                  ? "transform"
                  : "none"
            }
            clipped={false}
          />
          <SelectionProjection
            scene={scene}
            selected={none}
            guided={guided}
            spacingTarget={spacingTarget}
            spacingActive={spacingActive}
            zoom={zoom}
            handles="none"
            clipped
          />
        </>
      )}
      {showSize && scene !== undefined ? (
        <SelectionSize scene={scene} outlines={outlines} group={group} zoom={zoom} />
      ) : null}
      {group === undefined || scene === undefined ? null : (
        <div
          className="group-bounds"
          data-instance={
            [...outlines].every((selectedId) => {
              const node = scene.byId.get(selectedId);

              return (
                node !== undefined &&
                (node.instanceOf !== undefined || node.sourceNodeId !== undefined)
              );
            })
              ? "true"
              : undefined
          }
          style={{ left: group.x, top: group.y, width: group.width, height: group.height }}
        >
          {transforms ? <TransformHandles scene={scene} size={group} zoom={zoom} /> : null}
        </div>
      )}
    </div>
  );
}
