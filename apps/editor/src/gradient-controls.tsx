import { Equal, Struct } from "effect";
import { useRef, useState } from "react";
import { AlignHorizontalSpaceAround, ArrowLeftRight, Minus, Plus, RotateCcw } from "lucide-react";
import {
  gradientMixOf,
  gradientReach,
  type ColorTokenId,
  type DesignFile,
  type GradientBox,
  type GradientMix,
} from "@draftroom/core";
import type { ColorPanelChange, ColorPanelTokenTarget } from "./color-panel-target.ts";
import { ColorPicker } from "./color-picker.tsx";
import { ColorTokenControl } from "./color-token-control.tsx";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import {
  addStop,
  distributeStops,
  fitStops,
  gradientCss,
  isSizedRadial,
  moveStopPosition,
  omitMix,
  removeStop,
  resolvedRadialRadius,
  reverseStops,
  rotateLinearGradient,
  setStopHint,
  stopSpan,
  type ColorStop,
  type Gradient,
} from "./gradients.ts";
import "./gradient-controls.css";

const contours: readonly Choice<"circle" | "ellipse">[] = [
  { value: "ellipse", label: "Ellipse" },
  { value: "circle", label: "Circle" },
];

type MixChoice = GradientMix | "srgb";

const modernMixOptions: readonly Choice<MixChoice>[] = [
  { value: "oklab", label: "Average color" },
  { value: "oklch", label: "Nearest hue" },
];

const legacyMixOptions: readonly Choice<MixChoice>[] = [
  ...modernMixOptions,
  { value: "srgb", label: "sRGB" },
];

type HintDrag = {
  readonly index: number;
  readonly pointerId: number;
  readonly rect: DOMRect;
  readonly initial: Gradient;
  current: Gradient;
};

const MIDPOINT_SNAP_PX = 2;

/** Commit each stop, midpoint, mixing, or direction change in one history entry. */
export function GradientControls({
  slot,
  design,
  change,
  preview,
  onCreateStopToken,
  gradient,
  size,
}: {
  /** The fill that holds the gradient, for the color picker. */
  slot: { readonly id: string; readonly others: unknown };
  readonly design: DesignFile;
  /** Layers with the same gradient can differ in size, so each one gets its own result. */
  change: (paint: (size: GradientBox) => Gradient, mergeKey?: string) => void;
  preview?: (paint: (size: GradientBox) => Gradient) => void;
  readonly onCreateStopToken: (
    stopIndex: number,
    id: ColorTokenId,
    name: string,
  ) => string | undefined;
  gradient: Gradient;
  size: GradientBox;
}) {
  const apply = (next: Gradient, mergeKey?: string) => change(() => next, mergeKey);
  const rampRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<HintDrag | null>(null);

  const [draft, setDraft] = useState<{
    readonly index: number;
    readonly gradient: Gradient;
  } | null>(null);

  const activeGradient = draft?.gradient ?? gradient;
  const { stops } = activeGradient;

  const setStops = (next: Gradient["stops"], mergeKey?: string) =>
    apply({ ...gradient, stops: next }, mergeKey);

  function edit(
    index: number,
    patch: Partial<Pick<ColorStop, "color" | "colorToken" | "opacity" | "position">>,
    mergeKey?: string,
    detachToken = false,
  ) {
    if (patch.position !== undefined) {
      setStops(moveStopPosition(stops, index, patch.position), mergeKey);

      return;
    }

    setStops(
      stops.map((stop, i) => {
        if (i !== index) return stop;

        const base =
          detachToken || (patch.color !== undefined && patch.colorToken === undefined)
            ? Struct.omit(stop, ["colorToken"])
            : stop;

        return { ...base, ...patch };
      }),
      mergeKey,
    );
  }

  function previewStop(index: number, patch: ColorPanelChange) {
    if (preview === undefined) return;

    const nextStops = stops.map((stop, i) =>
      i === index
        ? { ...(patch.color !== undefined ? Struct.omit(stop, ["colorToken"]) : stop), ...patch }
        : stop,
    );

    preview(() => ({ ...gradient, stops: nextStops }));
  }

  function applyMix(next: MixChoice) {
    if (next === "srgb") {
      if (gradient.mix !== undefined) apply(omitMix(gradient));

      return;
    }

    apply({ ...gradient, mix: next });
  }

  function applyRadius(patch: { readonly x?: number; readonly y?: number }) {
    if (gradient.kind !== "radial") return;

    change((box) => {
      const current = resolvedRadialRadius(gradient, box);

      return {
        kind: "radial",
        x: gradient.x,
        y: gradient.y,
        radius: { x: patch.x ?? current.x, y: patch.y ?? current.y },
        ...(gradient.mix !== undefined && { mix: gradient.mix }),
        stops: gradient.stops,
      };
    });
  }

  function computeHint(drag: HintDrag, clientX: number, free: boolean): number | undefined {
    const left = drag.initial.stops[drag.index];
    const right = drag.initial.stops[drag.index + 1];

    if (left === undefined || right === undefined || drag.rect.width <= 0) return undefined;
    const { start, length } = stopSpan(drag.initial.stops);
    const raw = start + ((clientX - drag.rect.left) / drag.rect.width) * length;
    const clamped = Math.max(left.position, Math.min(right.position, raw));
    const middle = (left.position + right.position) / 2;
    const snapPercent = (MIDPOINT_SNAP_PX / drag.rect.width) * length;

    if (!free && Math.abs(clamped - middle) <= snapPercent) return undefined;

    return Math.round(clamped * 100) / 100;
  }

  function startHintDrag(index: number, event: React.PointerEvent<HTMLInputElement>) {
    if (event.button !== 0) return;
    const rect = rampRef.current?.getBoundingClientRect();

    if (rect === undefined || rect.width <= 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);

    const state: HintDrag = {
      index,
      pointerId: event.pointerId,
      rect,
      initial: gradient,
      current: gradient,
    };

    dragRef.current = state;
    setDraft({ index, gradient });
  }

  function moveHintDrag(event: React.PointerEvent<HTMLInputElement>) {
    const drag = dragRef.current;

    if (drag === null || drag.pointerId !== event.pointerId) return;
    const free = event.ctrlKey || event.metaKey || event.altKey;
    const nextHint = computeHint(drag, event.clientX, free);
    const nextStops = setStopHint(drag.initial.stops, drag.index, nextHint);
    const nextGradient: Gradient = { ...drag.initial, stops: nextStops };
    drag.current = nextGradient;
    setDraft({ index: drag.index, gradient: nextGradient });
  }

  function finishHintDrag(event: React.PointerEvent<HTMLInputElement>, commit: boolean) {
    const drag = dragRef.current;

    if (drag === null || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDraft(null);

    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);

    if (commit && !Equal.equals(drag.current, drag.initial)) apply(drag.current);
  }

  function handleHintKeyDown(index: number, event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && dragRef.current !== null) {
      event.preventDefault();
      dragRef.current = null;
      setDraft(null);

      return;
    }

    const left = stops[index];
    const right = stops[index + 1];

    if (left === undefined || right === undefined) return;
    const current = left.hint ?? (left.position + right.position) / 2;
    const step = event.shiftKey ? 5 : 1;
    let nextHint: number | undefined;
    let handled = true;

    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        nextHint = Math.round(Math.max(left.position, current - step) * 100) / 100;
        break;
      case "ArrowRight":
      case "ArrowUp":
        nextHint = Math.round(Math.min(right.position, current + step) * 100) / 100;
        break;
      case "Home":
        nextHint = left.position;
        break;
      case "End":
        nextHint = right.position;
        break;
      case "Backspace":
      case "Delete":
      case "0":
        nextHint = undefined;
        break;
      default:
        handled = false;
    }

    if (!handled) return;
    event.preventDefault();
    const nextStops = setStopHint(stops, index, nextHint);

    if (!Equal.equals(nextStops, stops)) setStops(nextStops);
  }

  const mix = gradientMixOf(gradient.stops, gradient.mix);
  const span = stopSpan(stops);
  const along = (position: number) => String(((position - span.start) / span.length) * 100) + "%";

  const radialRadius = gradient.kind === "radial" ? resolvedRadialRadius(gradient, size) : null;

  return (
    <div className="gradient-editor fields">
      <SelectField
        label="Mixing"
        value={mix ?? "srgb"}
        options={mix === undefined ? legacyMixOptions : modernMixOptions}
        onChange={applyMix}
      />
      {gradient.kind === "radial" ? (
        isSizedRadial(gradient) ? null : (
          <SelectField
            label="Shape"
            value={gradient.contour}
            options={contours}
            onChange={(contour) => apply({ ...gradient, contour })}
          />
        )
      ) : (
        <NumberField
          label="Gradient angle"
          caption="Angle °"
          min={Number.MIN_SAFE_INTEGER}
          value={gradient.angle}
          onCommit={(angle) => apply({ ...gradient, angle })}
        />
      )}
      {gradient.kind === "radial" && radialRadius !== null ? (
        <div className="fields gradient-center">
          <NumberField
            label="Gradient radius W"
            caption="W %"
            percentage
            value={radialRadius.x}
            onCommit={(x) => applyRadius({ x })}
          />
          <NumberField
            label="Gradient radius H"
            caption="H %"
            percentage
            value={radialRadius.y}
            onCommit={(y) => applyRadius({ y })}
          />
        </div>
      ) : null}
      {gradient.kind === "linear" ? null : (
        <div className="fields gradient-center">
          <NumberField
            label="Gradient center X"
            caption="X %"
            percentage
            value={gradient.x}
            min={-gradientReach}
            max={gradientReach}
            onCommit={(x) => apply({ ...gradient, x })}
          />
          <NumberField
            label="Gradient center Y"
            caption="Y %"
            percentage
            value={gradient.y}
            min={-gradientReach}
            max={gradientReach}
            onCommit={(y) => apply({ ...gradient, y })}
          />
        </div>
      )}
      <div className="fill-head">
        <h3>Stops</h3>
        {gradient.kind === "linear" ? (
          <button
            type="button"
            className="fill-toggle"
            title="Rotate gradient 90°"
            aria-label="Rotate gradient"
            onClick={() => change((box) => rotateLinearGradient(gradient, box))}
          >
            <RotateCcw aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="fill-toggle"
          title="Reverse gradient"
          aria-label="Reverse gradient"
          onClick={() => setStops(reverseStops(stops))}
        >
          <ArrowLeftRight aria-hidden="true" />
        </button>
        <button
          type="button"
          className="fill-toggle"
          title="Distribute colors"
          aria-label="Distribute colors"
          onClick={() => {
            const next = distributeStops(stops);

            if (!Equal.equals(next, stops)) setStops(next);
          }}
        >
          <AlignHorizontalSpaceAround aria-hidden="true" />
        </button>
        <button
          type="button"
          className="fill-toggle"
          title="Add gradient stop"
          aria-label="Add gradient stop"
          onClick={() =>
            setStops(addStop(stops, gradient.mix === undefined ? {} : { mix: gradient.mix }))
          }
        >
          <Plus aria-hidden="true" />
        </button>
      </div>
      <div className="gradient-ramp" ref={rampRef}>
        <div
          className="gradient-ramp-bar"
          style={{
            backgroundImage: gradientCss({
              kind: "linear",
              angle: 90,
              ...(activeGradient.mix !== undefined && { mix: activeGradient.mix }),
              stops: fitStops(stops),
            }),
          }}
        />
        {stops.map((stop, i) => {
          const next = stops[i + 1];

          if (next === undefined || next.position <= stop.position) return null;
          const pos = stop.hint ?? (stop.position + next.position) / 2;
          const rounded = Number(pos.toFixed(2));
          const label = "Midpoint " + String(i + 1);

          return (
            <input
              key={"hint-" + String(i)}
              type="range"
              className="gradient-hint"
              data-gradient-hint={i}
              data-active={draft?.index === i ? "true" : undefined}
              aria-label={label}
              min={stop.position}
              max={next.position}
              step={0.01}
              value={rounded}
              aria-valuetext={String(rounded) + "%"}
              title={label + " · " + String(rounded) + "% (double-click to reset)"}
              style={{ left: along(pos) }}
              onChange={(event) => {
                const value = Number(event.currentTarget.value);

                if (Number.isFinite(value)) setStops(setStopHint(stops, i, value));
              }}
              onPointerDown={(event) => startHintDrag(i, event)}
              onPointerMove={moveHintDrag}
              onPointerUp={(event) => finishHintDrag(event, true)}
              onPointerCancel={(event) => finishHintDrag(event, false)}
              onDoubleClick={() => {
                const nextStops = setStopHint(stops, i, undefined);

                if (!Equal.equals(nextStops, stops)) setStops(nextStops);
              }}
              onKeyDown={(event) => handleHintKeyDown(i, event)}
            />
          );
        })}
        {stops.map((stop, i) => (
          <span key={i} style={{ left: along(stop.position), backgroundColor: stop.color }} />
        ))}
      </div>
      {stops.map((stop, i) => {
        const name = "Stop " + String(i + 1);

        const stopTokenTarget: ColorPanelTokenTarget = {
          label: name + " token",
          binding: stop.colorToken,
          tokens: design.colorTokens ?? [],
          onSelect: (tokenId, resolved) => edit(i, { color: resolved, colorToken: tokenId }),
          onDetach: () => edit(i, {}, undefined, true),
          onCreate: (id, tokenName) => onCreateStopToken(i, id, tokenName),
        };

        return (
          <div className="stop-row" key={i}>
            <div className="color-token-row">
              <ColorPicker
                label={name}
                value={stop.color}
                panel={{
                  id: slot.id + ":stop:" + String(i),
                  opacity: stop.opacity,
                  place: {
                    others: [slot.others, stops.toSpliced(i, 1)],
                    settings: Struct.omit(stop, ["color", "colorToken", "opacity"]),
                  },
                  onPreview: (next) => previewStop(i, next),
                  onCommit: (next, mergeKey) => edit(i, next, mergeKey),
                  token: stopTokenTarget,
                }}
                onCommit={(color) => edit(i, { color })}
              />
              <ColorTokenControl {...stopTokenTarget} value={stop.color} design={design} />
            </div>
            <NumberField
              label={name + " position"}
              caption="%"
              percentage
              value={stop.position}
              min={gradient.kind === "linear" ? -gradientReach : Math.min(0, stop.position)}
              max={gradient.kind === "linear" ? gradientReach : Math.max(100, stop.position)}
              onCommit={(position) => edit(i, { position })}
            />
            <NumberField
              label={name + " opacity"}
              caption="α"
              percentage
              value={stop.opacity * 100}
              max={100}
              onCommit={(opacity) => edit(i, { opacity: opacity / 100 })}
            />
            <button
              type="button"
              className="fill-toggle"
              title="Remove stop"
              aria-label={"Remove gradient stop " + String(i + 1)}
              disabled={stops.length <= 2}
              onClick={() => setStops(removeStop(stops, i))}
            >
              <Minus aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
