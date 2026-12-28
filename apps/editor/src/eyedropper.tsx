import { orderedFills, paintEditsAt, paintLayer, paintRow, primaryIndex } from "./fill-stack.ts";
import "./eyedropper.css";
import { Effect, Fiber, Predicate } from "effect";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pipette } from "lucide-react";
import {
  canStyleLayer,
  isShaderFill,
  paintEdits,
  svgGroupIds,
  withShaderColor,
  type Camera,
  type Color,
  type Layer,
  type LayerId,
  type PaintChannel,
  type Patch,
  type Point,
  type Sheet,
} from "@draftroom/core";
import {
  resolveSampleTargets,
  sampleTargetNotice,
  type SampleTarget,
} from "./eyedropper-targets.ts";
import type { Scene } from "./geometry.ts";
import { appendSampledStop, isGradient } from "./gradients.ts";
import { layersAt } from "./layer-picker.tsx";
import { sampleSurface } from "./raster.ts";
import { session } from "./session.ts";
import {
  frontColorSlot,
  seenShaders,
  takePalette,
  takesPalette,
  type SeenShader,
} from "./shader-palette.ts";
import { shaderDataUrl } from "./shader-render.ts";

export type { SampleTarget };

export interface SampleRequest {
  readonly sheet: Sheet;
  readonly layers: readonly Layer[];
  readonly fillIndex: number;
  readonly target: SampleTarget;
  readonly scene: Scene;
  readonly rect: DOMRect;
  readonly camera: Camera;
  readonly background: string;
  /** Optional custom receiver (used by the floating color picker for any paint slot). */
  readonly onPick?: (color: Color) => void;
  /** The canvas that the colors come from. */
  readonly stage: HTMLElement;
}

function atPixel(image: ImageData, rect: DOMRect, point: Point) {
  const x = Math.floor((point.x * image.width) / rect.width);
  const y = Math.floor((point.y * image.height) / rect.height);

  if (x < 0 || x >= image.width || y < 0 || y >= image.height) return undefined;
  const offset = (y * image.width + x) * 4;

  const hex =
    "#" +
    Array.from(image.data.subarray(offset, offset + 3), (c) => c.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();

  return { x, y, hex };
}

function Loupe({
  image,
  point,
  rect,
  shiftHint,
}: {
  image: ImageData;
  point: Point;
  rect: DOMRect;
  shiftHint?: string | undefined;
}) {
  const preview = useRef<HTMLCanvasElement>(null);
  const pixel = atPixel(image, rect, point);
  const x = pixel?.x;
  const y = pixel?.y;
  useLayoutEffect(() => {
    const context = preview.current?.getContext("2d");

    if (!context || x === undefined || y === undefined) return;
    context.clearRect(0, 0, 9, 9);
    context.putImageData(image, 4 - x, 4 - y, x - 4, y - 4, 9, 9);
  }, [image, x, y]);

  if (pixel === undefined) return null;
  const height = shiftHint === undefined ? 159 : 182;
  const left = point.x + (point.x + 134 > rect.width ? -134 : 18);
  const top = point.y + (point.y + height > rect.height ? -height : 18);

  return (
    <div className="loupe" style={{ left, top }}>
      <div className="sample-detail">
        <canvas aria-hidden="true" ref={preview} width={9} height={9} />
      </div>
      <div className="sample-value">
        <span style={{ background: pixel.hex }} />
        {pixel.hex}
      </div>
      {shiftHint !== undefined ? <div className="sample-shift-hint">{shiftHint}</div> : null}
    </div>
  );
}

const prompts = {
  fill: "Sample fill",
  stroke: "Sample stroke",
  outline: "Sample outline",
  right: "Sample right border",
  bottom: "Sample bottom border",
  left: "Sample left border",
  clipboard: "Copy hex",
};

/** The shaders that a picked fill color would otherwise replace. */
function sampledShaders(
  layers: readonly Layer[],
  index: number | undefined,
  svgGroups: ReadonlySet<LayerId>,
): readonly SeenShader[] {
  return layers
    .filter((layer) => canStyleLayer(layer, svgGroups))
    .flatMap((layer) => seenShaders([layer], index ?? primaryIndex(layer)))
    .filter(({ fill }) => takesPalette(fill.kind));
}

/** The picture of the topmost visible paint at this point, when it is a picture or a shader. */
function paletteSource(stage: HTMLElement, scene: Scene, point: Point): string | undefined {
  for (const layer of layersAt(stage, scene, point).layers) {
    if (!canStyleLayer(layer, scene.svgGroups)) continue;

    const paint = orderedFills(layer).find(
      ({ fill, fillEnabled, fillOpacity }) =>
        fillEnabled && fillOpacity > 0 && fill !== "transparent",
    );

    if (paint === undefined) continue;
    const { fill } = paint;

    if (Predicate.isString(fill) || layer.kind === "Text") return undefined;

    if (fill.kind === "image") return fill.src;

    return isShaderFill(fill) ? shaderDataUrl(fill, layer.width, layer.height) : undefined;
  }

  return undefined;
}

/** A picked color becomes the front color of a shader and replaces any other paint. */
function colorEdits(
  layers: readonly Layer[],
  channel: PaintChannel,
  color: string,
  svgGroups: ReadonlySet<LayerId>,
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map(paintEdits(layers, channel, color, svgGroups));

  if (channel !== "fill") return edits;

  for (const layer of layers) {
    const { id, fill } = layer;

    if (!canStyleLayer(layer, svgGroups) || !isShaderFill(fill)) continue;
    const slot = frontColorSlot(fill);

    if (slot === undefined) edits.delete(id);
    else edits.set(id, { fill: withShaderColor(fill, slot, color), fillEnabled: true });
  }

  return edits;
}

export function Eyedropper({
  request,
  sheet,
  dismiss,
}: {
  request: SampleRequest;
  sheet: Sheet;
  dismiss: () => void;
}) {
  const { rect, scene, camera, background, target } = request;
  const dialog = useRef<HTMLDialogElement>(null);
  const expectedTargets = useRef<readonly Layer[]>(request.layers);
  const closed = useRef(false);
  const mergeKey = useRef("eyedropper:" + crypto.randomUUID());
  const [image, setImage] = useState<ImageData>();

  const [point, setPoint] = useState<Point>({
    x: Math.floor(rect.width / 2),
    y: Math.floor(rect.height / 2),
  });

  const targetIds = useMemo(
    () => new Set(request.layers.map((layer) => layer.id)),
    [request.layers],
  );

  const cancel = useEffectEvent(dismiss);

  function closeWithNotice(message: string) {
    if (closed.current) return;
    closed.current = true;
    dismiss();
    session.reportNotice(message);
  }

  const reportTargetProblem = useEffectEvent((message: string) => closeWithNotice(message));

  useLayoutEffect(() => {
    const element = dialog.current;

    if (element === null) return undefined;
    element.showModal();
    const resize = () => cancel();
    window.addEventListener("resize", resize);

    const fiber = Effect.runFork(
      sampleSurface(scene, {
        camera,
        background,
        width: rect.width,
        height: rect.height,
        ratio: window.devicePixelRatio,
      }).pipe(
        Effect.match({
          onSuccess: setImage,
          onFailure: () => {
            cancel();
            session.sampleFailed();
          },
        }),
      ),
    );

    return () => {
      window.removeEventListener("resize", resize);
      element.close();
      Effect.runFork(Fiber.interrupt(fiber));
    };
  }, [scene, rect, camera, background]);

  useEffect(() => {
    if (closed.current || request.onPick !== undefined || target === "clipboard") return;
    const check = resolveSampleTargets(sheet, expectedTargets.current, target, request.fillIndex);

    if (!check.ok) reportTargetProblem(sampleTargetNotice(check.reason));
  }, [sheet, request.onPick, request.fillIndex, target]);

  function local(event: { clientX: number; clientY: number }) {
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  const liveLayers = useMemo(
    () => sheet.layers.filter((layer) => targetIds.has(layer.id)),
    [sheet.layers, targetIds],
  );

  const liveSvgGroups = useMemo(() => svgGroupIds(sheet.layers), [sheet.layers]);

  const index =
    target === "fill" ? paintRow(liveLayers, request.fillIndex, liveSvgGroups) : undefined;

  // The color picker takes one color, for whatever paint it edits.
  const ownFill = target === "fill" && request.onPick === undefined;
  const shaders = ownFill ? sampledShaders(liveLayers, index, liveSvgGroups) : [];

  const hasGradientTarget =
    ownFill &&
    liveLayers.some(
      (layer) => canStyleLayer(layer, liveSvgGroups) && isGradient(paintLayer(layer, index).fill),
    );

  const hasSolidTarget =
    ownFill &&
    liveLayers.some(
      (layer) =>
        canStyleLayer(layer, liveSvgGroups) && Predicate.isString(paintLayer(layer, index).fill),
    );

  const canAdd = hasGradientTarget || hasSolidTarget;

  const loupeShiftHint = !canAdd
    ? undefined
    : hasGradientTarget
      ? "Shift: add stop"
      : "Shift: gradient";

  function pick(at: Point, shift: boolean) {
    if (closed.current || image === undefined) return;
    const pixel = atPixel(image, rect, at);
    const keepSampling = shift && canAdd;

    if (keepSampling) {
      if (!pixel) {
        closed.current = true;
        dismiss();

        return;
      }

      const beforeSheet = session.get().sheet;

      const check = resolveSampleTargets(
        beforeSheet,
        expectedTargets.current,
        target,
        request.fillIndex,
      );

      if (!check.ok) {
        closeWithNotice(sampleTargetNotice(check.reason));

        return;
      }

      const color = pixel.hex.toLowerCase();
      const beforeSvgGroups = svgGroupIds(beforeSheet.layers);
      const currentIndex = paintRow(check.layers, request.fillIndex, beforeSvgGroups);

      const changes = paintEditsAt(check.layers, currentIndex, (layers) => {
        const edits = new Map<LayerId, Patch>();

        for (const layer of layers) {
          if (!canStyleLayer(layer, beforeSvgGroups)) continue;
          const next = appendSampledStop(layer.fill, color);

          if (next !== undefined) edits.set(layer.id, { fill: next, fillEnabled: true });
        }

        return edits;
      });

      if (changes.size > 0) {
        session.dispatch(
          { kind: "change", edits: changes },
          { merge: { key: mergeKey.current, session: true } },
        );
        const afterSheet = session.get().sheet;

        if (afterSheet !== beforeSheet) {
          expectedTargets.current = afterSheet.layers.filter((layer) => targetIds.has(layer.id));
        }
      }

      return;
    }

    // The dialog covers the layers for hit testing.
    dialog.current?.close();

    const source =
      shaders.length === 0
        ? undefined
        : paletteSource(request.stage, scene, { x: at.x + rect.left, y: at.y + rect.top });

    closed.current = true;
    dismiss();

    if (!pixel) return;

    if (request.onPick !== undefined) {
      if (session.get().sheet !== request.sheet) return;
      request.onPick(pixel.hex.toLowerCase());

      return;
    }

    if (target === "clipboard") {
      void session.copyColor(pixel.hex);

      return;
    }

    const check = resolveSampleTargets(
      session.get().sheet,
      expectedTargets.current,
      target,
      request.fillIndex,
    );

    if (!check.ok) {
      session.reportNotice(sampleTargetNotice(check.reason));

      return;
    }

    const color = pixel.hex.toLowerCase();

    if (source !== undefined) {
      takePalette(shaders, source).catch(() => session.sampleFailed());

      return;
    }

    const currentSvgGroups = svgGroupIds(session.get().sheet.layers);

    const currentIndex =
      target === "fill" ? paintRow(check.layers, request.fillIndex, currentSvgGroups) : undefined;

    const changes = paintEditsAt(check.layers, currentIndex, (layers) =>
      colorEdits(layers, target, color, currentSvgGroups),
    );

    if (changes.size > 0) session.dispatch({ kind: "change", edits: changes });
  }

  function nudge(key: string) {
    const dx = Number(key === "ArrowRight") - Number(key === "ArrowLeft");
    const dy = Number(key === "ArrowDown") - Number(key === "ArrowUp");

    if (dx !== 0 || dy !== 0)
      setPoint((previous) => ({
        x: Math.max(0, Math.min(rect.width - 1, previous.x + dx)),
        y: Math.max(0, Math.min(rect.height - 1, previous.y + dy)),
      }));
  }

  return (
    <dialog
      ref={dialog}
      className="eyedropper"
      aria-label="Eyedropper"
      aria-busy={image === undefined}
      onCancel={dismiss}
    >
      <button
        type="button"
        className="sample-target"
        aria-label={shaders.length > 0 ? "Pick shader colors" : prompts[target]}
        onContextMenu={(e) => {
          e.preventDefault();
          dismiss();
        }}
        onPointerMove={(e) => setPoint(local(e))}
        onClick={(e) => pick(e.detail === 0 ? point : local(e), e.shiftKey)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            pick(point, e.shiftKey);
          } else {
            nudge(e.key);
          }
        }}
      />
      <div
        className="sample-region"
        style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
      >
        {image !== undefined ? (
          <Loupe image={image} rect={rect} point={point} shiftHint={loupeShiftHint} />
        ) : null}
        <div
          className="sample-hint"
          style={point.y > rect.height - 80 ? { top: 20, bottom: "auto" } : undefined}
        >
          <Pipette size={15} aria-hidden="true" />
          {image === undefined
            ? "Preparing colors…"
            : shaders.length > 0
              ? "Click a picture or shader for its colors, or anything else for one color"
              : prompts[target]}
          {canAdd ? (
            <span>
              {hasGradientTarget ? "Shift + click adds stops" : "Shift + click builds a gradient"}
            </span>
          ) : null}
          <kbd>Esc</kbd>
        </div>
      </div>
    </dialog>
  );
}
