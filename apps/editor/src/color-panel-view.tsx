import { Effect } from "effect";
import { Check, ChevronDown, Copy, Ellipsis, Pipette, X } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
} from "react";
import {
  colorToOklchChannels,
  displayP3,
  fillOkhsvImageData,
  formatColorNotation,
  formatCssColor,
  formatRowCssCopy,
  hslToSrgbChannels,
  hueFromSliderFraction,
  isOutOfDisplayP3Gamut,
  isOutOfSrgbGamut,
  mapOklchToGamut,
  oklabToDisplayP3Channels,
  oklabToOklch,
  oklabToSrgbChannels,
  oklch,
  oklchChannelsToOklab,
  oklchToDisplayP3Color,
  oklchToSrgbHex,
  okhsvToOklch,
  readColorEdit,
  srgbChannelsToHsl,
  srgbHexFromChannels,
  type Channels,
  type Color,
  type ColorNotation,
  type Gamut,
  type HueChangeRule,
} from "@draftroom/core";
import { placePanel, type Box } from "./color-panel-place.ts";
import {
  areaPoint,
  gamutFor,
  hueAt,
  hueHeight,
  withAreaPoint,
  withHue,
  withLch,
  workingColor,
  workingFor,
  writeExact,
  type ColorOutput,
  type WorkingColor,
} from "./color-panel-state.ts";
import {
  cancelPreview,
  type ColorPanelChange,
  type ColorPanelTarget,
  type SavedPaints,
} from "./color-panel-target.ts";
import { ColorTokenMenu } from "./color-token-menu.tsx";
import { writeClipboardText } from "./copy-layer.ts";
import { needsEnterKey, useFloatingWindow } from "./floating-window.ts";
import { historyStep } from "./history-keys.ts";
import { session as editorSession } from "./session.ts";

/** What the paint looked like when the picker opened. */
export type InitialPaint = {
  readonly color: Color;
  readonly mixed: boolean;
  readonly opacity: number | undefined;
};

type Choice<Id extends string> = { readonly id: Id; readonly label: string };

const hueRuleChoices: readonly Choice<HueChangeRule>[] = [
  { id: "closest", label: "Find closest color" },
  { id: "chroma", label: "Maintain chroma" },
  { id: "lightness", label: "Maintain lightness" },
];

const srgbNotationChoices: readonly Choice<ColorNotation>[] = [
  { id: "oklch", label: "OKLCH" },
  { id: "hsl", label: "HSL" },
  { id: "rgb", label: "RGB" },
  { id: "hex", label: "Hex" },
];

const p3NotationChoices: readonly Choice<"p3" | "oklch">[] = [
  { id: "p3", label: "Display P3" },
  { id: "oklch", label: "OKLCH" },
];

const gamutTabs: readonly Choice<Gamut>[] = [
  { id: "srgb", label: "sRGB" },
  { id: "display-p3", label: "Display P3" },
];

const percentScale = { decimals: 1, min: 0, max: 100, step: 1, shiftStep: 10 } as const;

const unitScale = { decimals: 3, min: 0, max: 1, step: 0.001, shiftStep: 0.01 } as const;

const angleScale = { decimals: 1, min: 0, max: 360, step: 1, shiftStep: 10, wrap: true } as const;

const hslChannels = [
  { caption: "H", label: "HSL hue", index: 0, scale: angleScale },
  { caption: "S", label: "HSL saturation", index: 1, scale: percentScale },
  { caption: "L", label: "HSL lightness", index: 2, scale: percentScale },
] as const;

const srgbChannels = [
  { caption: "R", label: "sRGB red", index: 0 },
  { caption: "G", label: "sRGB green", index: 1 },
  { caption: "B", label: "sRGB blue", index: 2 },
] as const;

const labChannels = [
  { caption: "L", label: "OKLab lightness", index: 0 },
  { caption: "A", label: "OKLab a", index: 1 },
  { caption: "B", label: "OKLab b", index: 2 },
] as const;

const p3Channels = [
  { caption: "R", label: "Display P3 red", index: 0 },
  { caption: "G", label: "Display P3 green", index: 1 },
  { caption: "B", label: "Display P3 blue", index: 2 },
] as const;

function replace([a, b, c]: Channels, index: 0 | 1 | 2, value: number): Channels {
  return [index === 0 ? value : a, index === 1 ? value : b, index === 2 ? value : c];
}

function hueStopGradient(gamut: Gamut): string {
  const stops: string[] = [];
  const count = 24;

  for (let i = 0; i <= count; i++) {
    const fraction = i / count;
    const hue = hueFromSliderFraction(fraction);
    const lch = okhsvToOklch(hue, 1, 1, gamut);
    const css = gamut === "display-p3" ? oklchToDisplayP3Color(lch) : oklchToSrgbHex(lch);
    stops.push(css + " " + String(Math.round(fraction * 1000) / 10) + "%");
  }

  return "linear-gradient(to bottom, " + stops.join(", ") + ")";
}

const srgbHueGradient = hueStopGradient("srgb");

const p3HueGradient = hueStopGradient("display-p3");

function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  event.stopPropagation();

  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
  );

  if (items.length === 0) return;
  const focused = document.activeElement;
  const index = focused instanceof HTMLButtonElement ? items.indexOf(focused) : -1;
  const delta = event.key === "ArrowDown" ? 1 : -1;
  const next = (index + delta + items.length) % items.length;
  items[next]?.focus();
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function percent(value: number): string {
  return String(Math.round(value * 100)) + "%";
}

function ChoiceMenu<Id extends string>({
  label,
  className,
  heading = false,
  choices,
  value,
  onChoose,
}: {
  readonly label: string;
  readonly className: string;
  readonly heading?: boolean;
  readonly choices: readonly Choice<Id>[];
  readonly value: Id;
  readonly onChoose: (id: Id) => void;
}): ReactElement {
  return (
    <div
      role="menu"
      tabIndex={-1}
      aria-label={label}
      className={"cp-menu " + className}
      onKeyDown={handleMenuKeyDown}
    >
      {heading ? <div className="cp-menu-title">{label}</div> : null}
      {choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          role="menuitemradio"
          aria-checked={value === choice.id}
          onClick={() => onChoose(choice.id)}
        >
          <span className="cp-menu-check" aria-hidden="true">
            {value === choice.id ? <Check /> : null}
          </span>
          <span>{choice.label}</span>
        </button>
      ))}
    </div>
  );
}

type RowNotation = "oklch" | "hsl" | "rgb" | "oklab" | "p3";

type ChannelFieldProps = {
  readonly caption: string;
  readonly ariaLabel: string;
  readonly value: number;
  /** Shows a dash for layers with unlike colors. */
  readonly mixed: boolean;
  readonly decimals: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly shiftStep: number;
  readonly wrap?: boolean;
  /** Arrow keys give a name, so that quick steps become one undo step. */
  readonly onCommit: (next: number, field?: string) => void;
};

function readNumber(text: string): number {
  const cleaned = text.trim().replace(/[%°]$/, "");

  return cleaned === "" ? Number.NaN : Number(cleaned);
}

function ChannelField({
  caption,
  ariaLabel,
  value,
  mixed,
  decimals,
  min,
  max,
  step,
  shiftStep,
  wrap = false,
  onCommit,
}: ChannelFieldProps): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const formatted = decimals === 0 ? String(Math.round(value)) : value.toFixed(decimals);
  const shown = mixed ? "–" : formatted;

  const normalize = (raw: number) => (wrap ? ((raw % 360) + 360) % 360 : clamp(raw, min, max));

  function finish() {
    setDraft(null);

    // The shown number is rounded, so typing the same one again changes nothing.
    if (draft === null || draft.trim() === shown) return;
    const typed = readNumber(draft);

    if (Number.isFinite(typed)) onCommit(normalize(typed));
  }

  function stepBy(direction: number, shift: boolean) {
    const typed = draft === null ? value : readNumber(draft);
    const start = Number.isFinite(typed) ? typed : value;
    const delta = (shift ? shiftStep : step) * direction;
    const next = normalize(Number((start + delta).toFixed(Math.max(decimals + 2, 4))));
    setDraft(null);

    if (next !== value) onCommit(next, ariaLabel);
  }

  return (
    <label className="cp-channel">
      <span>{caption}</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        role="spinbutton"
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={mixed ? undefined : Number(formatted)}
        aria-valuetext={mixed ? "Mixed" : undefined}
        data-typing={draft !== null}
        value={draft ?? shown}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            stepBy(event.key === "ArrowUp" ? 1 : -1, event.shiftKey);
          } else if (event.key === "Enter") {
            event.preventDefault();
            finish();
          } else if (event.key === "Escape" && draft !== null) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
          }
        }}
        onBlur={finish}
      />
    </label>
  );
}

type SliderKind = "area" | "opacity" | "hue";

type Draft = { readonly working?: WorkingColor; readonly opacity?: number };

type Drag = {
  readonly kind: SliderKind;
  readonly pointerId: number;
  readonly base: WorkingColor;
  /** Where the pointer is on the marker, so that the marker does not jump to it. */
  readonly grab: { readonly x: number; readonly y: number };
  readonly start: { readonly x: number; readonly y: number };
  /** A press on the marker changes nothing until the pointer moves. */
  waiting: boolean;
  draft: Draft;
};

/** How far from the middle of its marker a press still holds the marker. */
const markerReach: Readonly<Record<SliderKind, number>> = { area: 9, hue: 6, opacity: 6 };

const canvasResolution = 160;

function boxOf(element: Element): Box {
  return element.getBoundingClientRect();
}

function sidePanel(anchor: HTMLElement | null) {
  const right = anchor?.closest("aside.right");

  if (right != null) return { side: "right", box: boxOf(right) } as const;
  const left = anchor?.closest("aside.left");

  return left == null ? undefined : ({ side: "left", box: boxOf(left) } as const);
}

/**
 * Things that use Escape themselves while the picker is open beside them. The token window closes
 * after its picker.
 */
function usesEscape(target: EventTarget | null): boolean {
  return (
    document.querySelector(
      "dialog[open]:not(.color-popover, .theme-popover, .ct-edit), :popover-open",
    ) !== null ||
    (target instanceof Element &&
      target.closest(".theme-popover") === null &&
      target.closest(
        "input, textarea, select, [contenteditable=true], [role=menu], .ct-popover, dialog",
      ) !== null)
  );
}

function useCopied() {
  const [copied, setCopied] = useState<RowNotation | null>(null);

  function copy(row: RowNotation, text: string) {
    Effect.runFork(
      writeClipboardText(text).pipe(
        Effect.match({
          onSuccess: () => {
            setCopied(row);
            window.setTimeout(() => {
              setCopied((current) => (current === row ? null : current));
            }, 900);
          },
          onFailure: () => {
            editorSession.reportNotice("Clipboard unavailable. Color " + text);
          },
        }),
      ),
    );
  }

  return { copied, copy };
}

function CopyButton({
  name,
  done,
  onClick,
}: {
  readonly name: string;
  readonly done: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="cp-copy-btn"
      aria-label={"Copy " + name}
      title={"Copy " + name}
      onClick={onClick}
    >
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </button>
  );
}

function ColorArea({ hue, gamut }: { readonly hue: number; readonly gamut: Gamut }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const element = canvas.current;

    const context =
      element?.getContext("2d", { colorSpace: gamut }) ?? element?.getContext("2d") ?? null;

    if (context === null) return;
    const image = context.createImageData(canvasResolution, canvasResolution);
    fillOkhsvImageData(hue, gamut, canvasResolution, canvasResolution, image.data);
    context.putImageData(image, 0, 0);
  }, [hue, gamut]);

  return (
    <canvas ref={canvas} width={canvasResolution} height={canvasResolution} aria-hidden="true" />
  );
}

/** Choose the item with the arrow keys, starting at the checked one. */
function useMenu(panel: RefObject<HTMLElement | null>) {
  const [openMenu, setOpenMenu] = useState<"hue" | "notation" | null>(null);

  useEffect(() => {
    if (openMenu === null) return undefined;

    panel.current
      ?.querySelector<HTMLButtonElement>('.cp-menu [role="menuitemradio"][aria-checked="true"]')
      ?.focus();

    const closeOutside = ({ target }: globalThis.PointerEvent) => {
      const inside =
        target instanceof Element &&
        target.closest(".cp-menu, .cp-menu-trigger, .cp-notation-btn") !== null;

      if (!inside) setOpenMenu(null);
    };

    window.addEventListener("pointerdown", closeOutside, true);

    return () => window.removeEventListener("pointerdown", closeOutside, true);
  }, [openMenu, panel]);

  return [openMenu, setOpenMenu] as const;
}

/** The floating picker. It shows the target's present paint and writes only what was edited. */
export function FloatingColorPanel({
  session,
  target,
  latest,
  anchor,
  initial,
  saved,
  notation,
  hueRule,
  onChangeNotation,
  onChangeHueRule,
  onStartSample,
  onStep,
  sampling,
  onClose,
}: {
  readonly session: number;
  readonly target: ColorPanelTarget;
  /** The target as its swatch last drew it, for writing. */
  readonly latest: () => ColorPanelTarget;
  readonly anchor: HTMLElement | null;
  readonly initial: InitialPaint;
  readonly saved: SavedPaints | undefined;
  readonly notation: ColorNotation;
  readonly hueRule: HueChangeRule;
  readonly onChangeNotation: (notation: ColorNotation) => void;
  readonly onChangeHueRule: (rule: HueChangeRule) => void;
  readonly onStartSample: (onPick: (color: Color) => void) => void;
  readonly onStep: (forward: boolean) => void;
  readonly sampling: boolean;
  readonly onClose: (restoreFocus: boolean) => void;
}): ReactElement {
  const hexOnly = target.hexOnly === true;
  const hasOpacity = target.opacity !== undefined;
  const [gamut, setGamut] = useState<Gamut>(() => gamutFor(target.value, !hexOnly));

  const [wideNotation, setWideNotation] = useState<"p3" | "oklch">(() =>
    notation === "oklch" ? "oklch" : "p3",
  );

  const [kept, setKept] = useState(() => workingColor(target.value));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [valueDraft, setValueDraft] = useState<string | null>(null);
  const [position, setPosition] = useState({ left: 8, top: 64 });
  const { copied, copy } = useCopied();
  const panelRef = useRef<HTMLDialogElement>(null);
  const floating = useFloatingWindow({ panelRef, resetKey: session });
  const [openMenu, setOpenMenu] = useMenu(panelRef);
  const areaRef = useRef<HTMLInputElement>(null);
  const hueMenuButtonRef = useRef<HTMLButtonElement>(null);
  const notationButtonRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<Drag | null>(null);

  const output: ColorOutput = { gamut, notation, hexOnly };
  const working = draft?.working ?? workingFor(kept, target.value);
  const paint = draft?.working?.paint ?? target.value;
  const mixed = target.mixed === true && draft?.working === undefined;
  const opacity = draft?.opacity ?? target.opacity ?? 1;
  const opacityMixed = target.opacityMixed === true && draft?.opacity === undefined;
  const shownOpacity = hasOpacity && !opacityMixed ? opacity : undefined;
  const bottomNotation = gamut === "display-p3" ? wideNotation : notation;

  // Every number except the typed L, C and H describes the color that is painted. The sRGB tab
  // shows the closest sRGB color of a wider paint.
  const shown = useMemo<Channels>(() => {
    const lch = colorToOklchChannels(paint);

    return gamut === "srgb" ? mapOklchToGamut(lch, "srgb", "closest") : lch;
  }, [paint, gamut]);

  const shownLab = oklchChannelsToOklab(shown);
  const shownSrgb = oklabToSrgbChannels(shownLab);
  const shownHsl = srgbChannelsToHsl(shownSrgb);
  const shownP3 = oklabToDisplayP3Channels(shownLab);
  const point = areaPoint(working, gamut);

  const shownValue =
    (mixed ? "–" : formatColorNotation(shown, bottomNotation)) +
    (hasOpacity ? " / " + (opacityMixed ? "–" : percent(opacity)) : "");

  const typedColor = oklch(working.lch);

  const gamutWarning = isOutOfDisplayP3Gamut(typedColor)
    ? "Outside Display P3"
    : isOutOfSrgbGamut(typedColor)
      ? "Outside sRGB"
      : null;

  useLayoutEffect(() => {
    function place() {
      const panel = panelRef.current;

      if (panel === null) return;
      const side = sidePanel(anchor);

      const next = placePanel(
        { width: panel.offsetWidth, height: panel.offsetHeight },
        {
          view: { width: window.innerWidth, height: window.innerHeight },
          avoid: (latest().avoid?.() ?? []).map(boxOf),
          ...(anchor !== null && { anchor: boxOf(anchor) }),
          ...(side !== undefined && { panel: side }),
        },
      );

      setPosition((current) =>
        current.left === next.left && current.top === next.top ? current : next,
      );
    }

    place();
    window.addEventListener("resize", place);

    return () => window.removeEventListener("resize", place);
    // The swatch can move when the paint changes, but the picker stays where it is.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [anchor, hasOpacity, gamut]);

  useLayoutEffect(() => {
    areaRef.current?.focus({ preventScroll: true });
  }, []);

  function commit(change: ColorPanelChange, field?: string) {
    latest().onCommit(
      change,
      field === undefined ? undefined : "color:" + String(session) + ":" + field,
    );
  }

  function commitColor(next: WorkingColor, field?: string) {
    setKept(next);

    if (mixed || next.paint.toLowerCase() !== target.value.toLowerCase())
      commit({ color: next.paint }, field);
  }

  function commitLch(lch: Channels, field?: string) {
    commitColor(withLch(working, lch, output), field);
  }

  /** Commit a color that was given as a whole. */
  function commitExact(color: Color, field?: string) {
    commitColor(exactly(color), field);
  }

  function exactly(color: Color): WorkingColor {
    return {
      ...withLch(working, colorToOklchChannels(color), output),
      paint: writeExact(color, output),
    };
  }

  function commitOpacity(next: number, field?: string) {
    if (opacityMixed || next !== target.opacity) commit({ opacity: next }, field);
  }

  function updateDrag(drag: Drag, next: Draft) {
    drag.draft = next;
    setDraft(next);
    latest().onPreview?.(
      next.working === undefined
        ? { opacity: next.opacity ?? opacity }
        : { color: next.working.paint },
    );
  }

  function dragTo(drag: Drag, track: Element, clientX: number, clientY: number) {
    const rect = track.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) return;
    const x = (clientX - drag.grab.x - rect.left) / rect.width;
    const y = (clientY - drag.grab.y - rect.top) / rect.height;

    switch (drag.kind) {
      case "area":
        updateDrag(drag, { working: withAreaPoint(drag.base, { s: x, v: 1 - y }, output) });
        break;
      case "hue":
        updateDrag(drag, { working: withHue(drag.base, hueAt(y), hueRule, output) });
        break;
      case "opacity":
        updateDrag(drag, { opacity: Math.round(clamp(1 - y, 0, 1) * 100) / 100 });
        break;
    }
  }

  function markerPlace(kind: SliderKind) {
    switch (kind) {
      case "area":
        return { x: point.s, y: 1 - point.v };
      case "hue":
        return { x: undefined, y: hueHeight(working.lch[2]) };
      case "opacity":
        return { x: undefined, y: 1 - opacity };
    }

    return kind satisfies never;
  }

  function startDrag(kind: SliderKind, event: PointerEvent<HTMLInputElement>) {
    if (event.button !== 0 || dragRef.current !== null) return;
    event.preventDefault();
    event.stopPropagation();
    const track = event.currentTarget;
    track.focus();
    track.setPointerCapture(event.pointerId);
    setOpenMenu(null);
    const rect = track.getBoundingClientRect();
    const marker = markerPlace(kind);
    const unknown = kind === "opacity" ? opacityMixed : mixed;

    const grab = {
      x: marker.x === undefined ? 0 : event.clientX - rect.left - marker.x * rect.width,
      y: event.clientY - rect.top - marker.y * rect.height,
    };

    const held = !unknown && Math.hypot(grab.x, grab.y) <= markerReach[kind];

    const drag: Drag = {
      kind,
      pointerId: event.pointerId,
      base: working,
      grab: held ? grab : { x: 0, y: 0 },
      start: { x: event.clientX, y: event.clientY },
      waiting: held,
      draft: {},
    };

    dragRef.current = drag;

    if (!held) dragTo(drag, track, event.clientX, event.clientY);
  }

  function moveDrag(event: PointerEvent<HTMLInputElement>) {
    const drag = dragRef.current;

    if (drag === null || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();

    if (drag.waiting && Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) < 2)
      return;

    drag.waiting = false;
    dragTo(drag, event.currentTarget, event.clientX, event.clientY);
  }

  function cancelDrag() {
    if (dragRef.current === null) return;
    dragRef.current = null;
    setDraft(null);
    cancelPreview(latest());
  }

  function finishDrag(event: PointerEvent<HTMLInputElement>) {
    const drag = dragRef.current;

    if (drag === null || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    cancelDrag();

    if (drag.draft.working !== undefined) commitColor(drag.draft.working);

    if (drag.draft.opacity !== undefined) commitOpacity(drag.draft.opacity);
  }

  const dragHandlers = (kind: SliderKind) => ({
    onChange: () => {},
    onPointerDown: (event: PointerEvent<HTMLInputElement>) => startDrag(kind, event),
    onPointerMove: moveDrag,
    onPointerUp: finishDrag,
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
  });

  function handleAreaKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const delta = event.shiftKey ? 0.1 : 0.01;
    let { s, v } = point;

    switch (event.key) {
      case "ArrowLeft":
        s -= delta;
        break;
      case "ArrowRight":
        s += delta;
        break;
      case "ArrowUp":
        v += delta;
        break;
      case "ArrowDown":
        v -= delta;
        break;
      case "Home":
        s = 0;
        break;
      case "End":
        s = 1;
        break;
      case "PageUp":
        v = 1;
        break;
      case "PageDown":
        v = 0;
        break;
      default:
        return;
    }

    event.preventDefault();
    const next = { s: clamp(s, 0, 1), v: clamp(v, 0, 1) };

    if (next.s !== point.s || next.v !== point.v)
      commitColor(withAreaPoint(working, next, output), "area");
  }

  function handleOpacityKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const delta = event.shiftKey ? 0.1 : 0.01;
    let next: number;

    switch (event.key) {
      case "ArrowUp":
      case "ArrowRight":
        next = opacity + delta;
        break;
      case "ArrowDown":
      case "ArrowLeft":
        next = opacity - delta;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    commitOpacity(Math.round(clamp(next, 0, 1) * 100) / 100, "opacity");
  }

  /** The keys follow the slider, whose hues run from the top to the bottom. */
  function handleHueKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const height = hueHeight(working.lch[2]);
    const delta = (event.shiftKey ? 10 : 1) / 360;
    let next: number;

    switch (event.key) {
      case "ArrowUp":
      case "ArrowLeft":
        next = height - delta;
        break;
      case "ArrowDown":
      case "ArrowRight":
        next = height + delta;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const hue = hueAt(next);

    if (Math.abs(hueHeight(hue) - height) > 1e-9)
      commitColor(withHue(working, hue, hueRule, output), "hue");
  }

  function finishValue() {
    setValueDraft(null);

    if (valueDraft === null) return;
    const edit = readColorEdit(valueDraft, shownValue, bottomNotation, { loose: true });

    if (edit === undefined) return;
    const next = edit.color === undefined ? undefined : exactly(edit.color);
    const nextOpacity = hasOpacity ? edit.opacity : undefined;

    if (next === undefined) {
      if (nextOpacity !== undefined) commitOpacity(nextOpacity);
    } else if (nextOpacity === undefined) commitColor(next);
    else {
      setKept(next);
      commit({ color: next.paint, opacity: nextOpacity });
    }
  }

  function restorePrevious() {
    const present = latest();

    if (saved !== undefined && present.onRestore !== undefined) {
      present.onRestore(saved);

      return;
    }

    const change: ColorPanelChange = {
      ...(initial.color.toLowerCase() !== present.value.toLowerCase() && { color: initial.color }),
      ...(initial.opacity !== undefined &&
        initial.opacity !== present.opacity && { opacity: initial.opacity }),
    };

    if (change.color !== undefined || change.opacity !== undefined) commit(change);
  }

  function closeMenu() {
    const button = openMenu === "hue" ? hueMenuButtonRef : notationButtonRef;
    setOpenMenu(null);
    button.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.nativeEvent.isComposing) return;
    const step = historyStep(event);
    const typing = event.target instanceof HTMLElement && event.target.dataset["typing"] === "true";

    if (step !== undefined) {
      event.stopPropagation();

      // While a value is typed, the shortcut undoes the typing.
      if (typing) return;
      event.preventDefault();

      if (dragRef.current === null) (latest().onStep ?? onStep)(step === "redo");
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();

      if (openMenu === null) onClose(true);
      else closeMenu();
    } else if (
      event.key === "Enter" &&
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      openMenu === null &&
      dragRef.current === null &&
      !needsEnterKey(event.target)
    ) {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    }
  }

  const handleWindowKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.isComposing || sampling) return;

    if (event.key === "Escape") {
      if (dragRef.current !== null) {
        event.preventDefault();
        event.stopPropagation();
        cancelDrag();

        return;
      }

      if (event.target instanceof Node && panelRef.current?.contains(event.target) === true) return;

      if (usesEscape(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);

      return;
    }

    if (
      event.key === "Enter" &&
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      openMenu === null &&
      dragRef.current === null
    ) {
      if (event.target instanceof Node && panelRef.current?.contains(event.target) === true) return;

      if (usesEscape(event.target) || needsEnterKey(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    }
  });

  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => handleWindowKey(event);
    window.addEventListener("keydown", listener, true);

    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const copyRow = (row: RowNotation) => copy(row, formatRowCssCopy(shown, row, shownOpacity));

  const shownBytes: Channels = [
    Math.round(shownSrgb[0] * 255),
    Math.round(shownSrgb[1] * 255),
    Math.round(shownSrgb[2] * 255),
  ];

  const newPaint = mixed ? undefined : formatCssColor(paint, shownOpacity ?? 1);

  return (
    <dialog
      open
      ref={panelRef}
      tabIndex={-1}
      aria-label={target.label + " color picker"}
      className={sampling ? "color-popover is-sampling" : "color-popover"}
      data-gamut={gamut}
      style={{ left: position.left, top: position.top, ...floating.style }}
      onKeyDown={handleKeyDown}
    >
      <div
        className="cp-header"
        data-dragging={floating.dragging || undefined}
        {...floating.handleProps}
      >
        <div role="tablist" aria-label="Color picker gamut" className="cp-tabs">
          {gamutTabs.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={gamut === id}
              tabIndex={gamut === id ? 0 : -1}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                setGamut(gamut === "srgb" ? "display-p3" : "srgb");
                event.currentTarget.parentElement
                  ?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="false"]')
                  ?.focus();
              }}
              onClick={() => setGamut(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="cp-header-actions">
          <button
            type="button"
            className="cp-icon-btn"
            aria-label="Sample color"
            title="Sample color from canvas"
            onClick={() => {
              setOpenMenu(null);
              onStartSample((color) => commitExact(color));
            }}
          >
            <Pipette aria-hidden="true" />
          </button>
          <div className="cp-menu-wrap">
            <button
              ref={hueMenuButtonRef}
              type="button"
              className="cp-icon-btn cp-menu-trigger"
              aria-label="When changing hue"
              aria-haspopup="menu"
              aria-expanded={openMenu === "hue"}
              title="When changing hue…"
              onClick={() => setOpenMenu(openMenu === "hue" ? null : "hue")}
            >
              <Ellipsis aria-hidden="true" />
            </button>
            {openMenu === "hue" ? (
              <ChoiceMenu
                label="When changing hue…"
                className="cp-hue-menu"
                heading
                choices={hueRuleChoices}
                value={hueRule}
                onChoose={(rule) => {
                  onChangeHueRule(rule);
                  closeMenu();
                }}
              />
            ) : null}
          </div>
          <button
            type="button"
            className="cp-icon-btn"
            aria-label="Close color picker"
            title="Close (Esc)"
            onClick={() => onClose(true)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="cp-body">
        <div className="cp-area">
          <ColorArea hue={working.lch[2]} gamut={gamut} />
          <input
            ref={areaRef}
            type="range"
            className="cp-range-overlay cp-area-input"
            aria-label="Saturation and brightness"
            aria-roledescription="2D slider"
            min={0}
            max={100}
            value={Math.round(point.s * 100)}
            aria-valuetext={"Saturation " + percent(point.s) + ", brightness " + percent(point.v)}
            onKeyDown={handleAreaKeyDown}
            {...dragHandlers("area")}
          />
          <span
            className="cp-area-thumb"
            aria-hidden="true"
            style={{
              left: String(point.s * 100) + "%",
              top: String((1 - point.v) * 100) + "%",
              backgroundColor: paint,
            }}
          />
        </div>

        {hasOpacity ? (
          <div className="cp-slider cp-opacity-slider">
            <div
              className="cp-opacity-fill"
              style={{
                background:
                  "linear-gradient(to bottom, " +
                  formatCssColor(paint, 1) +
                  " 0%, " +
                  formatCssColor(paint, 0) +
                  " 100%)",
              }}
            />
            <input
              type="range"
              className="cp-range-overlay cp-slider-input"
              aria-label="Opacity"
              aria-orientation="vertical"
              min={0}
              max={100}
              value={Math.round(opacity * 100)}
              aria-valuetext={opacityMixed ? "Mixed" : percent(opacity)}
              onKeyDown={handleOpacityKeyDown}
              {...dragHandlers("opacity")}
            />
            <span
              className="cp-slider-thumb"
              aria-hidden="true"
              style={{ top: String((1 - opacity) * 100) + "%" }}
            />
          </div>
        ) : null}

        <div
          className="cp-slider cp-hue-slider"
          style={{ background: gamut === "display-p3" ? p3HueGradient : srgbHueGradient }}
        >
          <input
            type="range"
            className="cp-range-overlay cp-slider-input"
            aria-label="Hue"
            aria-orientation="vertical"
            min={0}
            max={360}
            step={0.1}
            value={Math.round(working.lch[2] * 10) / 10}
            aria-valuetext={working.lch[2].toFixed(1) + "°"}
            onKeyDown={handleHueKeyDown}
            {...dragHandlers("hue")}
          />
          <span
            className="cp-slider-thumb"
            aria-hidden="true"
            style={{ top: String(hueHeight(working.lch[2]) * 100) + "%" }}
          />
        </div>

        <div className="cp-controls">
          <div className="cp-compare-row">
            <div className="cp-compare">
              <button
                type="button"
                className="cp-compare-half cp-compare-prev"
                aria-label="Previous"
                title="Restore previous color"
                onClick={restorePrevious}
              >
                <span
                  className={initial.mixed ? "cp-compare-paint is-mixed" : "cp-compare-paint"}
                  style={
                    initial.mixed
                      ? undefined
                      : { backgroundColor: formatCssColor(initial.color, initial.opacity ?? 1) }
                  }
                />
                <span className="cp-compare-label">Previous</span>
              </button>
              <div className="cp-compare-half cp-compare-new" aria-label="New">
                <span
                  className={mixed ? "cp-compare-paint is-mixed" : "cp-compare-paint"}
                  style={newPaint === undefined ? undefined : { backgroundColor: newPaint }}
                />
                <span className="cp-compare-label">New</span>
              </div>
            </div>
            {gamutWarning !== null ? (
              <output className="cp-gamut-warning" data-warning="true">
                {gamutWarning}
              </output>
            ) : null}
          </div>

          <div className="cp-rows">
            <div className="cp-row">
              <ChannelField
                {...percentScale}
                caption="L"
                ariaLabel="OKLCH lightness"
                mixed={mixed}
                value={working.lch[0] * 100}
                onCommit={(next, field) =>
                  commitLch([next / 100, working.lch[1], working.lch[2]], field)
                }
              />
              <ChannelField
                {...unitScale}
                max={0.5}
                caption="C"
                ariaLabel="OKLCH chroma"
                mixed={mixed}
                value={working.lch[1]}
                onCommit={(next, field) => commitLch([working.lch[0], next, working.lch[2]], field)}
              />
              <ChannelField
                {...angleScale}
                caption="H"
                ariaLabel="OKLCH hue"
                mixed={mixed}
                value={working.lch[2]}
                onCommit={(next, field) =>
                  commitColor(withHue(working, next, hueRule, output), field)
                }
              />
              <CopyButton name="OKLCH" done={copied === "oklch"} onClick={() => copyRow("oklch")} />
            </div>

            {gamut === "srgb" ? (
              <>
                <div className="cp-row">
                  {hslChannels.map(({ caption, label, index, scale }) => (
                    <ChannelField
                      key={label}
                      {...scale}
                      caption={caption}
                      ariaLabel={label}
                      mixed={mixed}
                      value={shownHsl[index]}
                      onCommit={(next, field) =>
                        commitExact(
                          srgbHexFromChannels(hslToSrgbChannels(replace(shownHsl, index, next))),
                          field,
                        )
                      }
                    />
                  ))}
                  <CopyButton name="HSL" done={copied === "hsl"} onClick={() => copyRow("hsl")} />
                </div>
                <div className="cp-row">
                  {srgbChannels.map(({ caption, label, index }) => (
                    <ChannelField
                      key={label}
                      caption={caption}
                      ariaLabel={label}
                      mixed={mixed}
                      value={shownBytes[index]}
                      decimals={0}
                      min={0}
                      max={255}
                      step={1}
                      shiftStep={10}
                      onCommit={(next, field) => {
                        const [r, g, b] = replace(shownBytes, index, Math.round(next));
                        commitExact(srgbHexFromChannels([r / 255, g / 255, b / 255]), field);
                      }}
                    />
                  ))}
                  <CopyButton name="RGB" done={copied === "rgb"} onClick={() => copyRow("rgb")} />
                </div>
              </>
            ) : (
              <>
                <div className="cp-row">
                  {labChannels.map(({ caption, label, index }) => (
                    <ChannelField
                      key={label}
                      {...(index === 0 ? percentScale : { ...unitScale, min: -0.5, max: 0.5 })}
                      caption={caption}
                      ariaLabel={label}
                      mixed={mixed}
                      value={index === 0 ? shownLab[0] * 100 : shownLab[index]}
                      onCommit={(next, field) =>
                        commitLch(
                          colorToOklchChannels(
                            oklabToOklch(replace(shownLab, index, index === 0 ? next / 100 : next)),
                          ),
                          field,
                        )
                      }
                    />
                  ))}
                  <CopyButton
                    name="OKLab"
                    done={copied === "oklab"}
                    onClick={() => copyRow("oklab")}
                  />
                </div>
                <div className="cp-row">
                  {p3Channels.map(({ caption, label, index }) => (
                    <ChannelField
                      key={label}
                      {...unitScale}
                      caption={caption}
                      ariaLabel={label}
                      mixed={mixed}
                      value={shownP3[index]}
                      onCommit={(next, field) =>
                        commitExact(displayP3(replace(shownP3, index, next)), field)
                      }
                    />
                  ))}
                  <CopyButton
                    name="Display P3"
                    done={copied === "p3"}
                    onClick={() => copyRow("p3")}
                  />
                </div>
              </>
            )}
          </div>

          <div className="cp-bottom-row">
            <input
              type="text"
              className="cp-value-input"
              aria-label="Color value"
              spellCheck={false}
              autoComplete="off"
              data-typing={valueDraft !== null}
              value={valueDraft ?? shownValue}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setValueDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  finishValue();
                } else if (event.key === "Escape" && valueDraft !== null) {
                  event.preventDefault();
                  event.stopPropagation();
                  setValueDraft(null);
                }
              }}
              onBlur={finishValue}
            />
            <div className="cp-menu-wrap">
              <button
                ref={notationButtonRef}
                type="button"
                className="cp-notation-btn"
                aria-label="Color notation"
                aria-haspopup="menu"
                aria-expanded={openMenu === "notation"}
                onClick={() => setOpenMenu(openMenu === "notation" ? null : "notation")}
              >
                <span>{bottomNotation}</span>
                <ChevronDown aria-hidden="true" />
              </button>
              {openMenu !== "notation" ? null : gamut === "srgb" ? (
                <ChoiceMenu
                  label="Color notation"
                  className="cp-notation-menu"
                  choices={srgbNotationChoices}
                  value={notation}
                  onChoose={(choice) => {
                    onChangeNotation(choice);

                    if (choice === "oklch") setWideNotation("oklch");
                    closeMenu();
                  }}
                />
              ) : (
                <ChoiceMenu
                  label="Color notation"
                  className="cp-notation-menu"
                  choices={p3NotationChoices}
                  value={wideNotation}
                  onChoose={(choice) => {
                    setWideNotation(choice);

                    if (choice === "oklch") onChangeNotation("oklch");
                    else if (notation === "oklch") onChangeNotation("hex");
                    closeMenu();
                  }}
                />
              )}
            </div>
          </div>
          {target.token !== undefined ? (
            <div className="cp-token-row">
              <ColorTokenMenu {...target.token} value={paint} compact />
            </div>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
