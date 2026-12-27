import { Effect } from "effect";
import { Check, ChevronDown, Copy, Ellipsis, Pipette, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  colorSpaceOf,
  colorToOklchChannels,
  displayP3,
  fillOkhsvImageData,
  formatColorNotation,
  formatCssColor,
  formatRowCssCopy,
  hslToSrgbChannels,
  HUE_SLIDER_ORIGIN,
  hueFromSliderFraction,
  isOklchInGamut,
  isOutOfDisplayP3Gamut,
  isOutOfSrgbGamut,
  mapOklchToGamut,
  okhsvToOklch,
  oklabToDisplayP3Channels,
  oklabToOklch,
  oklabToSrgbChannels,
  oklch,
  oklchChannelsToOklab,
  oklchToDisplayP3Color,
  oklchToOkhsv,
  oklchToSrgbHex,
  parseColorNotation,
  sliderFractionFromHue,
  srgbChannelsToHsl,
  srgbHexFromChannels,
  type Channels,
  type Color,
  type ColorNotation,
  type Gamut,
  type HueChangeRule,
} from "@draftroom/core";
import { colorPreview } from "./color-preview.ts";
import { writeClipboardText } from "./copy-layer.ts";
import { useColorPickerPreferences } from "./preferences.ts";
import { session } from "./session.ts";
import "./color-panel.css";

/** Committed or previewed paint update from the floating color picker. */
export type ColorPanelChange = {
  readonly color: Color;
  readonly opacity?: number;
};

/** Descriptor registered by each color swatch so the single floating panel edits the live slot. */
export type ColorPanelTarget = {
  /** Stable slot identifier within the current selection (e.g. "fill", "border", "stop-1"). */
  readonly id: string;
  readonly label: string;
  readonly value: Color;
  readonly mixed?: boolean;
  /** Defined only for fields that own an opacity value in [0, 1]. */
  readonly opacity?: number;
  /** False for hex-only fields such as shader colors. Defaults to true. */
  readonly supportsWideGamut?: boolean;
  /** False for fields that cannot persist `oklch(...)` strings. Defaults to true. */
  readonly supportsOklch?: boolean;
  readonly onPreview?: (next: ColorPanelChange) => void;
  readonly onCancelPreview?: () => void;
  readonly onCommit: (next: ColorPanelChange, mergeKey?: string) => void;
};

type OpenPanel = {
  readonly id: string;
  readonly selectionKey: string;
  readonly anchor: HTMLElement | null;
  readonly initialColor: Color;
  readonly initialOpacity: number | undefined;
};

type RegisteredTarget = {
  readonly target: ColorPanelTarget;
  readonly anchor: HTMLElement | null;
  readonly token: symbol;
};

type ColorPanelContextValue = {
  readonly openId: string | null;
  readonly register: (target: ColorPanelTarget, anchor: HTMLElement | null, token: symbol) => void;
  readonly unregister: (id: string, token: symbol) => void;
  readonly toggle: (target: ColorPanelTarget, anchor: HTMLElement, token: symbol) => void;
  readonly close: (restoreFocus: boolean) => void;
};

const ColorPanelContext = createContext<ColorPanelContextValue | null>(null);

const hueRuleChoices: readonly { readonly id: HueChangeRule; readonly label: string }[] = [
  { id: "closest", label: "Find closest color" },
  { id: "chroma", label: "Maintain chroma" },
  { id: "lightness", label: "Maintain lightness" },
];

const srgbNotationChoices: readonly {
  readonly id: ColorNotation;
  readonly label: string;
  readonly short: string;
}[] = [
  { id: "oklch", label: "OKLCH", short: "oklch" },
  { id: "hsl", label: "HSL", short: "hsl" },
  { id: "rgb", label: "RGB", short: "rgb" },
  { id: "hex", label: "Hex", short: "hex" },
];

const p3NotationChoices: readonly {
  readonly id: "p3" | "oklch";
  readonly label: string;
  readonly short: string;
}[] = [
  { id: "p3", label: "Display P3", short: "p3" },
  { id: "oklch", label: "OKLCH", short: "oklch" },
];

function initialTabFor(value: Color, supportsWideGamut: boolean): Gamut {
  if (!supportsWideGamut) return "srgb";
  const space = colorSpaceOf(value);

  if (space === "display-p3") return "display-p3";

  if (space === "oklch" && isOutOfSrgbGamut(value)) return "display-p3";

  return "srgb";
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function wrapHue(hue: number): number {
  const wrapped = ((hue % 360) + 360) % 360;

  return wrapped >= 360 ? 0 : wrapped;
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

function serializeColor(
  lch: Channels,
  tab: Gamut,
  notation: ColorNotation,
  supportsWideGamut: boolean,
  supportsOklch: boolean,
): Color {
  if (!supportsWideGamut) {
    const fitted = isOklchInGamut(lch, "srgb") ? lch : mapOklchToGamut(lch, "srgb", "closest");

    return oklchToSrgbHex(fitted);
  }

  if (notation === "oklch" && supportsOklch) return oklch(lch);

  if (tab === "display-p3") {
    const fitted = isOklchInGamut(lch, "display-p3")
      ? lch
      : mapOklchToGamut(lch, "display-p3", "closest");

    return oklchToDisplayP3Color(fitted);
  }

  const fitted = isOklchInGamut(lch, "srgb") ? lch : mapOklchToGamut(lch, "srgb", "closest");

  return oklchToSrgbHex(fitted);
}

/** Provider that coordinates the single floating color picker panel across the whole editor. */
export function ColorPanelProvider({
  selectionKey,
  onStartSample,
  sampling,
  readOnly,
  children,
}: {
  readonly selectionKey: string;
  readonly onStartSample: (onPick: (color: Color) => void) => void;
  readonly sampling: boolean;
  readonly readOnly: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const targetsRef = useRef<Map<string, RegisteredTarget>>(new Map());
  const [open, setOpen] = useState<OpenPanel | null>(null);
  const [, bump] = useReducer((count: number) => count + 1, 0);
  const preferences = useColorPickerPreferences();

  const close = useCallback((restoreFocus: boolean) => {
    setOpen((current) => {
      if (current === null) return null;
      colorPreview.clear();
      const entry = targetsRef.current.get(current.id);
      entry?.target.onCancelPreview?.();
      const focusTarget = entry?.anchor ?? current.anchor;

      if (restoreFocus && focusTarget !== null && focusTarget.isConnected) {
        queueMicrotask(() => {
          if (focusTarget.isConnected) focusTarget.focus();
        });
      }

      return null;
    });
  }, []);

  // Selection or page changes always cancel transient previews and close the panel so an old
  // color can never be written onto a newly selected layer.
  useEffect(() => {
    setOpen((current) => {
      if (current === null || current.selectionKey === selectionKey) return current;
      colorPreview.clear();
      targetsRef.current.get(current.id)?.target.onCancelPreview?.();

      return null;
    });
  }, [selectionKey]);

  useEffect(() => {
    if (readOnly) close(false);
  }, [readOnly, close]);

  const register = useCallback(
    (target: ColorPanelTarget, anchor: HTMLElement | null, token: symbol) => {
      const previous = targetsRef.current.get(target.id);
      targetsRef.current.set(target.id, { target, anchor, token });

      if (
        previous !== undefined &&
        (previous.target.value !== target.value ||
          previous.target.opacity !== target.opacity ||
          previous.target.label !== target.label ||
          previous.target.mixed !== target.mixed ||
          previous.anchor !== anchor)
      )
        bump();
    },
    [],
  );

  const unregister = useCallback((id: string, token: symbol) => {
    // Defer removal to a microtask so switching inline sub-views (e.g. Hex -> P3Channels)
    // in the same commit transfers ownership cleanly without closing the open panel.
    queueMicrotask(() => {
      const currentEntry = targetsRef.current.get(id);

      if (currentEntry?.token !== token) return;
      targetsRef.current.delete(id);
      setOpen((current) => {
        if (current === null || current.id !== id) return current;
        colorPreview.clear();

        return null;
      });
    });
  }, []);

  const toggle = useCallback(
    (target: ColorPanelTarget, anchor: HTMLElement, token: symbol) => {
      if (readOnly) return;
      targetsRef.current.set(target.id, { target, anchor, token });
      setOpen((current) => {
        if (current !== null && current.id === target.id) {
          colorPreview.clear();
          target.onCancelPreview?.();

          return null;
        }

        if (current !== null) {
          colorPreview.clear();
          targetsRef.current.get(current.id)?.target.onCancelPreview?.();
        }

        return {
          id: target.id,
          selectionKey,
          anchor,
          initialColor: target.value,
          initialOpacity: target.opacity,
        };
      });
    },
    [readOnly, selectionKey],
  );

  const contextValue = useMemo<ColorPanelContextValue>(
    () => ({
      openId: open?.id ?? null,
      register,
      unregister,
      toggle,
      close,
    }),
    [open?.id, register, unregister, toggle, close],
  );

  const activeEntry = open === null ? undefined : targetsRef.current.get(open.id);
  const activeTarget = activeEntry?.target;

  const activeOpen =
    open === null
      ? null
      : activeEntry?.anchor !== undefined && activeEntry.anchor !== null
        ? { ...open, anchor: activeEntry.anchor }
        : open;

  return (
    <ColorPanelContext.Provider value={contextValue}>
      {children}
      {activeOpen !== null && activeTarget !== undefined
        ? createPortal(
            <FloatingColorPanel
              key={activeOpen.id + "::" + activeOpen.selectionKey}
              open={activeOpen}
              target={activeTarget}
              notation={preferences.value.notation}
              hueRule={preferences.value.hueRule}
              onChangeNotation={(notation) =>
                preferences.update({ ...preferences.value, notation })
              }
              onChangeHueRule={(hueRule) => preferences.update({ ...preferences.value, hueRule })}
              onStartSample={onStartSample}
              sampling={sampling}
              onClose={close}
            />,
            document.body,
          )
        : null}
    </ColorPanelContext.Provider>
  );
}

/** Swatch button that opens the shared floating color picker panel for any paint control. */
export function ColorSwatchButton({
  target,
  ariaLabel,
  title,
  className = "color-swatch-btn",
  disabled = false,
}: {
  readonly target: ColorPanelTarget;
  readonly ariaLabel: string;
  readonly title?: string;
  readonly className?: string;
  readonly disabled?: boolean;
}): ReactElement {
  const host = useContext(ColorPanelContext);
  const unregister = host?.unregister;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tokenRef = useRef<symbol>(Symbol());

  useEffect(() => {
    host?.register(target, buttonRef.current, tokenRef.current);
  });

  useEffect(() => {
    if (unregister === undefined) return undefined;
    const id = target.id;
    const token = tokenRef.current;

    return () => unregister(id, token);
  }, [unregister, target.id]);

  const isOpen = host?.openId === target.id;
  const isMixed = target.mixed === true;
  const fillCss = isMixed ? undefined : formatCssColor(target.value, target.opacity ?? 1);

  return (
    <button
      ref={buttonRef}
      type="button"
      className={isMixed ? className + " is-mixed" : className}
      aria-label={ariaLabel}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      data-color={isMixed ? "mixed" : target.value.toLowerCase()}
      title={title ?? (isMixed ? "Mixed" : target.value)}
      disabled={disabled}
      onClick={(event) => {
        if (host !== null) host.toggle(target, event.currentTarget, tokenRef.current);
      }}
    >
      <span
        className="color-swatch-fill"
        style={fillCss === undefined ? undefined : { backgroundColor: fillCss }}
      />
    </button>
  );
}

type ChannelFieldProps = {
  readonly caption: string;
  readonly ariaLabel: string;
  readonly value: number;
  readonly decimals: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly shiftStep: number;
  readonly wrap?: boolean;
  readonly onCommit: (next: number, mergeKey?: string) => void;
};

function ChannelField({
  caption,
  ariaLabel,
  value,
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

  function normalize(raw: number): number {
    if (wrap) return wrapHue(raw);

    return clamp(raw, min, max);
  }

  function commitText(text: string) {
    const cleaned = text.trim().replace(/[%°]$/, "");
    const parsed = Number(cleaned);

    if (cleaned === "" || !Number.isFinite(parsed)) return;
    const next = normalize(parsed);

    if (Math.abs(next - value) > 1e-7) onCommit(next);
  }

  function stepBy(direction: number, shift: boolean) {
    const base = draft === null ? value : Number(draft.trim().replace(/[%°]$/, ""));
    const start = Number.isFinite(base) ? base : value;
    const delta = (shift ? shiftStep : step) * direction;
    const next = normalize(Number((start + delta).toFixed(Math.max(decimals + 2, 4))));
    setDraft(null);
    onCommit(next, "field:" + ariaLabel);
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
        aria-valuenow={Number(formatted)}
        value={draft ?? formatted}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            event.stopPropagation();
            stepBy(1, event.shiftKey);

            return;
          }

          if (event.key === "ArrowDown") {
            event.preventDefault();
            event.stopPropagation();
            stepBy(-1, event.shiftKey);

            return;
          }

          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            const currentDraft = draft;
            setDraft(null);

            if (currentDraft !== null) commitText(currentDraft);

            return;
          }

          if (event.key === "Escape") {
            if (draft !== null) {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
            }
          }
        }}
        onBlur={() => {
          if (draft === null) return;
          const currentDraft = draft;
          setDraft(null);
          commitText(currentDraft);
        }}
      />
    </label>
  );
}

type DragSession = {
  readonly kind: "area" | "opacity" | "hue";
  readonly pointerId: number;
  readonly startLch: Channels;
  readonly startAnchor: { readonly l: number; readonly c: number };
  readonly startHue: number;
  readonly startOpacity: number | undefined;
  readonly startColor: Color;
  currentLch: Channels;
  currentAnchor: { readonly l: number; readonly c: number };
  currentHue: number;
  currentOpacity: number | undefined;
  currentColor: Color;
};

const panelWidthPx = 530;

const panelMarginPx = 8;

const canvasResolution = 160;

function FloatingColorPanel({
  open,
  target,
  notation,
  hueRule,
  onChangeNotation,
  onChangeHueRule,
  onStartSample,
  sampling,
  onClose,
}: {
  readonly open: OpenPanel;
  readonly target: ColorPanelTarget;
  readonly notation: ColorNotation;
  readonly hueRule: HueChangeRule;
  readonly onChangeNotation: (notation: ColorNotation) => void;
  readonly onChangeHueRule: (rule: HueChangeRule) => void;
  readonly onStartSample: (onPick: (color: Color) => void) => void;
  readonly sampling: boolean;
  readonly onClose: (restoreFocus: boolean) => void;
}): ReactElement {
  const supportsWideGamut = target.supportsWideGamut !== false;
  const supportsOklch = target.supportsOklch !== false;
  const hasOpacity = target.opacity !== undefined;

  const [tab, setTab] = useState<Gamut>(() => initialTabFor(target.value, supportsWideGamut));

  const [p3BottomNotation, setP3BottomNotation] = useState<"p3" | "oklch">(() =>
    notation === "oklch" ? "oklch" : "p3",
  );

  const initialLch = useMemo(() => colorToOklchChannels(target.value), [target.value]);
  const [workingLch, setWorkingLch] = useState<Channels>(initialLch);

  const [workingHue, setWorkingHue] = useState<number>(() =>
    initialLch[1] <= 1e-6 ? HUE_SLIDER_ORIGIN : initialLch[2],
  );

  const [hueAnchor, setHueAnchor] = useState<{ readonly l: number; readonly c: number }>({
    l: initialLch[0],
    c: initialLch[1],
  });

  const [workingOpacity, setWorkingOpacity] = useState<number | undefined>(target.opacity);
  const [copiedRow, setCopiedRow] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<"hue" | "notation" | null>(null);
  const [bottomDraft, setBottomDraft] = useState<string | null>(null);

  const [position, setPosition] = useState<{ readonly left: number; readonly top: number }>({
    left: panelMarginPx,
    top: 64,
  });

  const panelRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const opacitySliderRef = useRef<HTMLDivElement>(null);
  const hueSliderRef = useRef<HTMLDivElement>(null);
  const hueMenuButtonRef = useRef<HTMLButtonElement>(null);
  const notationButtonRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<DragSession | null>(null);
  const lastCommittedColorRef = useRef<string | null>(null);
  const lastExternalColorRef = useRef<string>(target.value.toLowerCase());
  const lastExternalOpacityRef = useRef<number | undefined>(target.opacity);

  // Sync external color/opacity changes (undo, redo, inspector hex input, eyedropper) without
  // clobbering an out-of-gamut typed L/C pair that we ourselves just committed.
  useEffect(() => {
    if (dragRef.current !== null) return;
    const normalized = target.value.toLowerCase();

    if (normalized !== lastExternalColorRef.current) {
      lastExternalColorRef.current = normalized;

      if (normalized === lastCommittedColorRef.current) {
        lastCommittedColorRef.current = null;
      } else {
        lastCommittedColorRef.current = null;
        const nextLch = colorToOklchChannels(target.value);
        setWorkingLch(nextLch);

        if (nextLch[1] > 1e-6) setWorkingHue(nextLch[2]);
        setHueAnchor({ l: nextLch[0], c: nextLch[1] });
      }
    }

    if (target.opacity !== lastExternalOpacityRef.current) {
      lastExternalOpacityRef.current = target.opacity;
      setWorkingOpacity(target.opacity);
    }
  }, [target.value, target.opacity]);

  // Compute and clamp floating panel position beside the inspector (or near the anchor).
  useLayoutEffect(() => {
    function place() {
      const panel = panelRef.current;

      if (panel === null) return;

      const width =
        panel.offsetWidth > 0 ? panel.offsetWidth : Math.min(panelWidthPx, window.innerWidth - 16);

      const height = panel.offsetHeight > 0 ? panel.offsetHeight : 292;
      const anchorRect = open.anchor?.getBoundingClientRect();
      const inspector = open.anchor?.closest("aside.right")?.getBoundingClientRect();

      let left: number;
      let top: number;

      if (inspector !== undefined) {
        left = inspector.left - width - 10;
        top = (anchorRect?.top ?? inspector.top + 48) - 12;
      } else if (anchorRect !== undefined) {
        left = anchorRect.left - width / 2 + anchorRect.width / 2;
        top =
          anchorRect.bottom + 10 + height <= window.innerHeight - panelMarginPx
            ? anchorRect.bottom + 10
            : anchorRect.top - height - 10;
      } else {
        left = window.innerWidth - width - 260;
        top = 72;
      }

      const clampedLeft = Math.round(
        clamp(
          left,
          panelMarginPx,
          Math.max(panelMarginPx, window.innerWidth - width - panelMarginPx),
        ),
      );

      const clampedTop = Math.round(
        clamp(
          top,
          panelMarginPx,
          Math.max(panelMarginPx, window.innerHeight - height - panelMarginPx),
        ),
      );

      setPosition((prev) =>
        prev.left === clampedLeft && prev.top === clampedTop
          ? prev
          : { left: clampedLeft, top: clampedTop },
      );
    }

    place();
    window.addEventListener("resize", place);

    return () => window.removeEventListener("resize", place);
  }, [open.anchor, hasOpacity, tab]);

  // Render the 2D OKHSV canvas whenever hue or tab gamut changes.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;

    if (canvas === null) return;
    const colorSpace = tab === "display-p3" ? "display-p3" : "srgb";

    const ctx = canvas.getContext("2d", { colorSpace }) ?? canvas.getContext("2d");

    if (ctx === null) return;
    const imageData = ctx.createImageData(canvasResolution, canvasResolution);
    fillOkhsvImageData(workingHue, tab, canvasResolution, canvasResolution, imageData.data);
    ctx.putImageData(imageData, 0, 0);
  }, [workingHue, tab]);

  // Close open dropdown menu when clicking anywhere outside it inside the panel.
  useEffect(() => {
    if (openMenu === null) return undefined;

    const checked = panelRef.current?.querySelector<HTMLButtonElement>(
      '.cp-menu [role="menuitemradio"][aria-checked="true"]',
    );

    checked?.focus();

    const handlePointerDown = (event: globalThis.PointerEvent) => {
      const node = event.target;

      if (
        node instanceof Element &&
        node.closest(".cp-menu, .cp-menu-trigger, .cp-notation-btn") !== null
      )
        return;

      setOpenMenu(null);
    };

    window.addEventListener("pointerdown", handlePointerDown, true);

    return () => window.removeEventListener("pointerdown", handlePointerDown, true);
  }, [openMenu]);

  // Global Escape handling: capture cancels an active drag; bubble closes an open menu first,
  // then closes the panel and returns focus (respecting input draft cancellation via defaultPrevented).
  const handleBubbleEscape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || dragRef.current !== null) return;
    event.preventDefault();
    event.stopPropagation();

    if (openMenu !== null) {
      const closing = openMenu;
      setOpenMenu(null);

      if (closing === "hue") hueMenuButtonRef.current?.focus();
      else notationButtonRef.current?.focus();

      return;
    }

    onClose(true);
  });

  useEffect(() => {
    const handleCaptureKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const drag = dragRef.current;

      if (drag !== null) {
        event.preventDefault();
        event.stopPropagation();
        dragRef.current = null;
        colorPreview.clear();
        target.onCancelPreview?.();
        setWorkingLch(drag.startLch);
        setHueAnchor(drag.startAnchor);
        setWorkingHue(drag.startHue);
        setWorkingOpacity(drag.startOpacity);
      }
    };

    window.addEventListener("keydown", handleCaptureKeyDown, true);
    window.addEventListener("keydown", handleBubbleEscape);

    return () => {
      window.removeEventListener("keydown", handleCaptureKeyDown, true);
      window.removeEventListener("keydown", handleBubbleEscape);
    };
  }, [target]);

  const effectiveOpacity = hasOpacity ? (workingOpacity ?? 1) : undefined;

  const activeBottomNotation: ColorNotation | "p3" =
    tab === "display-p3" ? (p3BottomNotation === "oklch" ? "oklch" : "p3") : notation;

  // Derived color values for display in the current tab.
  const displayLch = useMemo<Channels>(
    () => [workingLch[0], workingLch[1], workingHue],
    [workingLch, workingHue],
  );

  const srgbDisplayedLch: Channels =
    tab === "srgb" && !isOklchInGamut(displayLch, "srgb")
      ? colorToOklchChannels(oklchToSrgbHex(displayLch))
      : displayLch;

  const currentCssColor: Color = useMemo(() => {
    if (tab === "display-p3") return oklchToDisplayP3Color(displayLch);

    return oklchToSrgbHex(displayLch);
  }, [displayLch, tab]);

  const currentOklab = oklchChannelsToOklab(displayLch);
  const currentSrgb = oklabToSrgbChannels(oklchChannelsToOklab(srgbDisplayedLch));
  const currentHsl = srgbChannelsToHsl(currentSrgb);
  const currentP3 = oklabToDisplayP3Channels(currentOklab);

  const sv = useMemo(() => {
    const mapped = isOklchInGamut(displayLch, tab)
      ? displayLch
      : mapOklchToGamut(displayLch, tab, "closest");

    return oklchToOkhsv(mapped, tab);
  }, [displayLch, tab]);

  const hueFraction = sliderFractionFromHue(workingHue);

  // Gamut status for the current working color (matching today's gamut badges).
  const gamutWarning = useMemo(() => {
    const checkColor = oklch(displayLch);

    if (isOutOfDisplayP3Gamut(checkColor)) return "Outside Display P3";

    if (isOutOfSrgbGamut(checkColor)) return "Outside sRGB";

    return null;
  }, [displayLch]);

  function commitDirect(
    nextLch: Channels,
    nextOpacity: number | undefined,
    options?: {
      readonly updateAnchor?: boolean;
      readonly mergeKey?: string | undefined;
      readonly explicitColor?: Color;
    },
  ) {
    const color =
      options?.explicitColor ??
      serializeColor(nextLch, tab, notation, supportsWideGamut, supportsOklch);

    setWorkingLch(nextLch);

    if (nextLch[1] > 1e-6) setWorkingHue(nextLch[2]);

    if (options?.updateAnchor !== false) setHueAnchor({ l: nextLch[0], c: nextLch[1] });

    if (hasOpacity && nextOpacity !== undefined) setWorkingOpacity(nextOpacity);

    lastCommittedColorRef.current = color.toLowerCase();
    target.onCommit(
      hasOpacity ? { color, opacity: nextOpacity ?? workingOpacity ?? 1 } : { color },
      options?.mergeKey,
    );
  }

  function applyAreaPoint(clientX: number, clientY: number) {
    const rect = areaRef.current?.getBoundingClientRect();

    if (rect === undefined || rect.width <= 0 || rect.height <= 0)
      return { lch: displayLch, color: target.value };

    const s = clamp((clientX - rect.left) / rect.width, 0, 1);
    const v = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    const nextLch = okhsvToOklch(workingHue, s, v, tab);
    const nextColor = serializeColor(nextLch, tab, notation, supportsWideGamut, supportsOklch);

    return { lch: nextLch, color: nextColor };
  }

  function applyOpacityPoint(clientY: number): number {
    const rect = opacitySliderRef.current?.getBoundingClientRect();

    if (rect === undefined || rect.height <= 0) return workingOpacity ?? 1;

    return Math.round(clamp(1 - (clientY - rect.top) / rect.height, 0, 1) * 100) / 100;
  }

  function applyHuePoint(clientY: number) {
    const rect = hueSliderRef.current?.getBoundingClientRect();

    if (rect === undefined || rect.height <= 0)
      return { hue: workingHue, lch: displayLch, color: target.value };

    const fraction = clamp((clientY - rect.top) / rect.height, 0, 1);
    const hue = hueFromSliderFraction(fraction);
    const nextLch = mapOklchToGamut([hueAnchor.l, hueAnchor.c, hue], tab, hueRule);
    const nextColor = serializeColor(nextLch, tab, notation, supportsWideGamut, supportsOklch);

    return { hue, lch: nextLch, color: nextColor };
  }

  function startDrag(kind: DragSession["kind"], event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    setOpenMenu(null);

    const sessionState: DragSession = {
      kind,
      pointerId: event.pointerId,
      startLch: displayLch,
      startAnchor: hueAnchor,
      startHue: workingHue,
      startOpacity: workingOpacity,
      startColor: target.value,
      currentLch: displayLch,
      currentAnchor: hueAnchor,
      currentHue: workingHue,
      currentOpacity: workingOpacity,
      currentColor: target.value,
    };

    dragRef.current = sessionState;
    updateDrag(sessionState, event.clientX, event.clientY);
  }

  function updateDrag(drag: DragSession, clientX: number, clientY: number) {
    if (drag.kind === "area") {
      const { lch, color } = applyAreaPoint(clientX, clientY);
      drag.currentLch = lch;
      drag.currentAnchor = { l: lch[0], c: lch[1] };
      drag.currentColor = color;
      setWorkingLch(lch);
      setHueAnchor(drag.currentAnchor);
      target.onPreview?.(hasOpacity ? { color, opacity: drag.currentOpacity ?? 1 } : { color });

      return;
    }

    if (drag.kind === "opacity") {
      const opacity = applyOpacityPoint(clientY);
      drag.currentOpacity = opacity;
      setWorkingOpacity(opacity);
      target.onPreview?.({ color: drag.currentColor, opacity });

      return;
    }

    const { hue, lch, color } = applyHuePoint(clientY);
    drag.currentHue = hue;
    drag.currentLch = lch;
    drag.currentColor = color;
    setWorkingHue(hue);
    setWorkingLch(lch);
    target.onPreview?.(hasOpacity ? { color, opacity: drag.currentOpacity ?? 1 } : { color });
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current;

    if (drag === null || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    updateDrag(drag, event.clientX, event.clientY);
  }

  function finishDrag(event: PointerEvent<HTMLElement>, commit: boolean) {
    const drag = dragRef.current;

    if (drag === null || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = null;

    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);

    colorPreview.clear();
    target.onCancelPreview?.();

    if (!commit) {
      setWorkingLch(drag.startLch);
      setHueAnchor(drag.startAnchor);
      setWorkingHue(drag.startHue);
      setWorkingOpacity(drag.startOpacity);

      return;
    }

    const colorChanged = drag.currentColor.toLowerCase() !== drag.startColor.toLowerCase();
    const opacityChanged = hasOpacity && drag.currentOpacity !== drag.startOpacity;

    if (colorChanged || opacityChanged) {
      lastCommittedColorRef.current = drag.currentColor.toLowerCase();
      target.onCommit(
        hasOpacity
          ? { color: drag.currentColor, opacity: drag.currentOpacity ?? 1 }
          : { color: drag.currentColor },
      );
    }
  }

  function handleAreaKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const delta = event.shiftKey ? 0.1 : 0.01;
    let nextS = sv.s;
    let nextV = sv.v;

    switch (event.key) {
      case "ArrowLeft":
        nextS = clamp(sv.s - delta, 0, 1);
        break;
      case "ArrowRight":
        nextS = clamp(sv.s + delta, 0, 1);
        break;
      case "ArrowUp":
        nextV = clamp(sv.v + delta, 0, 1);
        break;
      case "ArrowDown":
        nextV = clamp(sv.v - delta, 0, 1);
        break;
      case "Home":
        nextS = 0;
        break;
      case "End":
        nextS = 1;
        break;
      case "PageUp":
        nextV = 1;
        break;
      case "PageDown":
        nextV = 0;
        break;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    const nextLch = okhsvToOklch(workingHue, nextS, nextV, tab);
    commitDirect(nextLch, workingOpacity, {
      mergeKey: "color:" + target.id + ":area",
    });
  }

  function handleOpacityKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!hasOpacity) return;
    const current = workingOpacity ?? 1;
    const delta = event.shiftKey ? 0.1 : 0.01;
    let next: number;

    switch (event.key) {
      case "ArrowUp":
      case "ArrowRight":
        next = clamp(Math.round((current + delta) * 100) / 100, 0, 1);
        break;
      case "ArrowDown":
      case "ArrowLeft":
        next = clamp(Math.round((current - delta) * 100) / 100, 0, 1);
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
    event.stopPropagation();

    if (next !== current) {
      setWorkingOpacity(next);
      target.onCommit({ color: target.value, opacity: next }, "color:" + target.id + ":opacity");
    }
  }

  function handleHueKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const delta = event.shiftKey ? 10 : 1;
    let nextHue: number;

    switch (event.key) {
      case "ArrowUp":
      case "ArrowRight":
        nextHue = wrapHue(workingHue + delta);
        break;
      case "ArrowDown":
      case "ArrowLeft":
        nextHue = wrapHue(workingHue - delta);
        break;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    const nextLch = mapOklchToGamut([hueAnchor.l, hueAnchor.c, nextHue], tab, hueRule);
    setWorkingHue(nextHue);
    commitDirect(nextLch, workingOpacity, {
      updateAnchor: false,
      mergeKey: "color:" + target.id + ":hue",
    });
  }

  function copyRow(row: "oklch" | "hsl" | "rgb" | "oklab" | "p3") {
    const sourceLch = row === "hsl" || row === "rgb" ? srgbDisplayedLch : displayLch;
    const text = formatRowCssCopy(sourceLch, row, effectiveOpacity);

    Effect.runFork(
      writeClipboardText(text).pipe(
        Effect.match({
          onSuccess: () => {
            setCopiedRow(row);
            window.setTimeout(() => {
              setCopiedRow((current) => (current === row ? null : current));
            }, 900);
          },
          onFailure: () => {
            session.reportNotice("Clipboard unavailable. Color " + text);
          },
        }),
      ),
    );
  }

  function commitBottomField(raw: string) {
    const parsed = parseColorNotation(raw, activeBottomNotation, workingOpacity ?? 1);

    if (parsed === undefined) return;
    const nextLch = colorToOklchChannels(parsed.color);

    const serialized = !supportsWideGamut
      ? oklchToSrgbHex(
          isOklchInGamut(nextLch, "srgb") ? nextLch : mapOklchToGamut(nextLch, "srgb", "closest"),
        )
      : notation === "oklch" && supportsOklch
        ? oklch(nextLch)
        : parsed.color;

    commitDirect(nextLch, hasOpacity ? parsed.opacity : undefined, {
      explicitColor: serialized,
    });
  }

  function restorePrevious() {
    const prevLch = colorToOklchChannels(open.initialColor);
    const nextOpacity = hasOpacity ? open.initialOpacity : undefined;
    setWorkingLch(prevLch);
    setHueAnchor({ l: prevLch[0], c: prevLch[1] });

    if (prevLch[1] > 1e-6) setWorkingHue(prevLch[2]);

    if (hasOpacity) setWorkingOpacity(nextOpacity);

    const colorChanged = open.initialColor.toLowerCase() !== target.value.toLowerCase();
    const opacityChanged = hasOpacity && nextOpacity !== target.opacity;

    if (colorChanged || opacityChanged) {
      lastCommittedColorRef.current = null;
      target.onCommit(
        hasOpacity
          ? { color: open.initialColor, opacity: nextOpacity ?? 1 }
          : { color: open.initialColor },
      );
    }
  }

  const bottomFormatted = formatColorNotation(
    tab === "srgb" && activeBottomNotation !== "oklch" ? srgbDisplayedLch : displayLch,
    activeBottomNotation,
    effectiveOpacity,
  );

  const previousCss = formatCssColor(
    open.initialColor,
    hasOpacity ? (open.initialOpacity ?? 1) : 1,
  );

  const newCss = formatCssColor(currentCssColor, hasOpacity ? (workingOpacity ?? 1) : 1);

  return (
    <dialog
      open
      ref={panelRef}
      aria-label={target.label + " color picker"}
      className="color-popover"
      data-gamut={tab}
      style={{
        left: position.left,
        top: position.top,
        visibility: sampling ? "hidden" : undefined,
        pointerEvents: sampling ? "none" : undefined,
      }}
    >
      <div className="cp-header">
        <div role="tablist" aria-label="Color picker gamut" className="cp-tabs">
          {(
            [
              { id: "srgb", label: "sRGB" },
              { id: "display-p3", label: "Display P3" },
            ] as const
          ).map((item) => {
            const selected = tab === item.id;

            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                  event.preventDefault();
                  event.stopPropagation();
                  const nextTab: Gamut = tab === "srgb" ? "display-p3" : "srgb";
                  setTab(nextTab);

                  const sibling =
                    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                      '[role="tab"][aria-selected="false"]',
                    );

                  sibling?.focus();
                }}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <div className="cp-header-actions">
          <button
            type="button"
            className="cp-icon-btn"
            aria-label="Sample color"
            title="Sample color from canvas"
            onClick={() => {
              setOpenMenu(null);
              onStartSample((sampledHex) => {
                const nextLch = colorToOklchChannels(sampledHex);
                commitDirect(nextLch, workingOpacity, {
                  explicitColor:
                    notation === "oklch" && supportsOklch && supportsWideGamut
                      ? oklch(nextLch)
                      : tab === "display-p3" && supportsWideGamut
                        ? oklchToDisplayP3Color(nextLch)
                        : sampledHex,
                });
              });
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
              onClick={() => setOpenMenu((current) => (current === "hue" ? null : "hue"))}
            >
              <Ellipsis aria-hidden="true" />
            </button>
            {openMenu === "hue" ? (
              <div
                role="menu"
                tabIndex={-1}
                aria-label="When changing hue…"
                className="cp-menu cp-hue-menu"
                onKeyDown={handleMenuKeyDown}
              >
                <div className="cp-menu-title">When changing hue…</div>
                {hueRuleChoices.map((choice) => (
                  <button
                    key={choice.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={hueRule === choice.id}
                    onClick={() => {
                      onChangeHueRule(choice.id);
                      setOpenMenu(null);
                      hueMenuButtonRef.current?.focus();
                    }}
                  >
                    <span className="cp-menu-check" aria-hidden="true">
                      {hueRule === choice.id ? <Check /> : null}
                    </span>
                    <span>{choice.label}</span>
                  </button>
                ))}
              </div>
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
        <div ref={areaRef} className="cp-area">
          <canvas
            ref={canvasRef}
            width={canvasResolution}
            height={canvasResolution}
            aria-hidden="true"
          />
          <input
            type="range"
            className="cp-range-overlay cp-area-input"
            aria-label="Saturation and brightness"
            aria-roledescription="2D slider"
            min={0}
            max={100}
            value={Math.round(sv.s * 100)}
            aria-valuetext={
              "Saturation " +
              String(Math.round(sv.s * 100)) +
              "%, brightness " +
              String(Math.round(sv.v * 100)) +
              "%"
            }
            onChange={() => {}}
            onPointerDown={(event) => startDrag("area", event)}
            onPointerMove={moveDrag}
            onPointerUp={(event) => finishDrag(event, true)}
            onPointerCancel={(event) => finishDrag(event, false)}
            onKeyDown={handleAreaKeyDown}
          />
          <span
            className="cp-area-thumb"
            aria-hidden="true"
            style={{
              left: String(sv.s * 100) + "%",
              top: String((1 - sv.v) * 100) + "%",
              backgroundColor: currentCssColor,
            }}
          />
        </div>

        {hasOpacity ? (
          <div ref={opacitySliderRef} className="cp-slider cp-opacity-slider">
            <div
              className="cp-opacity-fill"
              style={{
                background:
                  "linear-gradient(to bottom, " +
                  formatCssColor(currentCssColor, 1) +
                  " 0%, " +
                  formatCssColor(currentCssColor, 0) +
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
              value={Math.round((workingOpacity ?? 1) * 100)}
              aria-valuetext={String(Math.round((workingOpacity ?? 1) * 100)) + "%"}
              onChange={() => {}}
              onPointerDown={(event) => startDrag("opacity", event)}
              onPointerMove={moveDrag}
              onPointerUp={(event) => finishDrag(event, true)}
              onPointerCancel={(event) => finishDrag(event, false)}
              onKeyDown={handleOpacityKeyDown}
            />
            <span
              className="cp-slider-thumb"
              aria-hidden="true"
              style={{ top: String((1 - (workingOpacity ?? 1)) * 100) + "%" }}
            />
          </div>
        ) : null}

        <div
          ref={hueSliderRef}
          className="cp-slider cp-hue-slider"
          style={{ background: tab === "display-p3" ? p3HueGradient : srgbHueGradient }}
        >
          <input
            type="range"
            className="cp-range-overlay cp-slider-input"
            aria-label="Hue"
            aria-orientation="vertical"
            min={0}
            max={360}
            step={0.1}
            value={Math.round(workingHue * 10) / 10}
            aria-valuetext={workingHue.toFixed(1) + "°"}
            onChange={() => {}}
            onPointerDown={(event) => startDrag("hue", event)}
            onPointerMove={moveDrag}
            onPointerUp={(event) => finishDrag(event, true)}
            onPointerCancel={(event) => finishDrag(event, false)}
            onKeyDown={handleHueKeyDown}
          />
          <span
            className="cp-slider-thumb"
            aria-hidden="true"
            style={{ top: String(hueFraction * 100) + "%" }}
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
                <span className="cp-compare-paint" style={{ backgroundColor: previousCss }} />
                <span className="cp-compare-label">Previous</span>
              </button>
              <div className="cp-compare-half cp-compare-new" aria-label="New">
                <span className="cp-compare-paint" style={{ backgroundColor: newCss }} />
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
            {/* Row 1: OKLCH L C H (shared across both tabs) */}
            <div className="cp-row">
              <ChannelField
                caption="L"
                ariaLabel="OKLCH lightness"
                value={displayLch[0] * 100}
                decimals={1}
                min={0}
                max={100}
                step={1}
                shiftStep={10}
                onCommit={(nextLPercent, mergeKey) => {
                  const nextLch: Channels = [nextLPercent / 100, displayLch[1], workingHue];
                  commitDirect(nextLch, workingOpacity, {
                    mergeKey:
                      mergeKey === undefined ? undefined : "color:" + target.id + ":oklch-l",
                  });
                }}
              />
              <ChannelField
                caption="C"
                ariaLabel="OKLCH chroma"
                value={displayLch[1]}
                decimals={3}
                min={0}
                max={0.5}
                step={0.001}
                shiftStep={0.01}
                onCommit={(nextC, mergeKey) => {
                  const nextLch: Channels = [displayLch[0], nextC, workingHue];
                  commitDirect(nextLch, workingOpacity, {
                    mergeKey:
                      mergeKey === undefined ? undefined : "color:" + target.id + ":oklch-c",
                  });
                }}
              />
              <ChannelField
                caption="H"
                ariaLabel="OKLCH hue"
                value={workingHue}
                decimals={1}
                min={0}
                max={360}
                step={1}
                shiftStep={10}
                wrap
                onCommit={(nextH, mergeKey) => {
                  setWorkingHue(nextH);
                  const nextLch = mapOklchToGamut([hueAnchor.l, hueAnchor.c, nextH], tab, hueRule);
                  commitDirect(nextLch, workingOpacity, {
                    updateAnchor: false,
                    mergeKey:
                      mergeKey === undefined ? undefined : "color:" + target.id + ":oklch-h",
                  });
                }}
              />
              <button
                type="button"
                className="cp-copy-btn"
                aria-label="Copy OKLCH"
                title="Copy OKLCH"
                onClick={() => copyRow("oklch")}
              >
                {copiedRow === "oklch" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              </button>
            </div>

            {tab === "srgb" ? (
              <>
                {/* Row 2 (sRGB): H S L */}
                <div className="cp-row">
                  <ChannelField
                    caption="H"
                    ariaLabel="HSL hue"
                    value={currentHsl[0]}
                    decimals={1}
                    min={0}
                    max={360}
                    step={1}
                    shiftStep={10}
                    wrap
                    onCommit={(nextH, mergeKey) => {
                      const hex = srgbHexFromChannels(
                        hslToSrgbChannels([nextH, currentHsl[1], currentHsl[2]]),
                      );

                      commitDirect(colorToOklchChannels(hex), workingOpacity, {
                        mergeKey:
                          mergeKey === undefined ? undefined : "color:" + target.id + ":hsl-h",
                      });
                    }}
                  />
                  <ChannelField
                    caption="S"
                    ariaLabel="HSL saturation"
                    value={currentHsl[1]}
                    decimals={1}
                    min={0}
                    max={100}
                    step={1}
                    shiftStep={10}
                    onCommit={(nextS, mergeKey) => {
                      const hex = srgbHexFromChannels(
                        hslToSrgbChannels([currentHsl[0], nextS, currentHsl[2]]),
                      );

                      commitDirect(colorToOklchChannels(hex), workingOpacity, {
                        mergeKey:
                          mergeKey === undefined ? undefined : "color:" + target.id + ":hsl-s",
                      });
                    }}
                  />
                  <ChannelField
                    caption="L"
                    ariaLabel="HSL lightness"
                    value={currentHsl[2]}
                    decimals={1}
                    min={0}
                    max={100}
                    step={1}
                    shiftStep={10}
                    onCommit={(nextL, mergeKey) => {
                      const hex = srgbHexFromChannels(
                        hslToSrgbChannels([currentHsl[0], currentHsl[1], nextL]),
                      );

                      commitDirect(colorToOklchChannels(hex), workingOpacity, {
                        mergeKey:
                          mergeKey === undefined ? undefined : "color:" + target.id + ":hsl-l",
                      });
                    }}
                  />
                  <button
                    type="button"
                    className="cp-copy-btn"
                    aria-label="Copy HSL"
                    title="Copy HSL"
                    onClick={() => copyRow("hsl")}
                  >
                    {copiedRow === "hsl" ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Copy aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Row 3 (sRGB): R G B (0-255) */}
                <div className="cp-row">
                  {(
                    [
                      { caption: "R", label: "sRGB red", index: 0 },
                      { caption: "G", label: "sRGB green", index: 1 },
                      { caption: "B", label: "sRGB blue", index: 2 },
                    ] as const
                  ).map((ch) => (
                    <ChannelField
                      key={ch.caption}
                      caption={ch.caption}
                      ariaLabel={ch.label}
                      value={Math.round(currentSrgb[ch.index] * 255)}
                      decimals={0}
                      min={0}
                      max={255}
                      step={1}
                      shiftStep={10}
                      onCommit={(nextByte, mergeKey) => {
                        const bytes: [number, number, number] = [
                          Math.round(currentSrgb[0] * 255),
                          Math.round(currentSrgb[1] * 255),
                          Math.round(currentSrgb[2] * 255),
                        ];

                        bytes[ch.index] = Math.round(nextByte);

                        const hex = srgbHexFromChannels([
                          bytes[0] / 255,
                          bytes[1] / 255,
                          bytes[2] / 255,
                        ]);

                        commitDirect(colorToOklchChannels(hex), workingOpacity, {
                          mergeKey:
                            mergeKey === undefined
                              ? undefined
                              : "color:" + target.id + ":rgb-" + ch.caption,
                        });
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    className="cp-copy-btn"
                    aria-label="Copy RGB"
                    title="Copy RGB"
                    onClick={() => copyRow("rgb")}
                  >
                    {copiedRow === "rgb" ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Copy aria-hidden="true" />
                    )}
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* Row 2 (Display P3): OKLab L A B */}
                <div className="cp-row">
                  <ChannelField
                    caption="L"
                    ariaLabel="OKLab lightness"
                    value={currentOklab[0] * 100}
                    decimals={1}
                    min={0}
                    max={100}
                    step={1}
                    shiftStep={10}
                    onCommit={(nextLPercent, mergeKey) => {
                      const nextLch = colorToOklchChannels(
                        oklabToOklch([nextLPercent / 100, currentOklab[1], currentOklab[2]]),
                      );

                      commitDirect(nextLch, workingOpacity, {
                        mergeKey:
                          mergeKey === undefined ? undefined : "color:" + target.id + ":lab-l",
                      });
                    }}
                  />
                  <ChannelField
                    caption="A"
                    ariaLabel="OKLab a"
                    value={currentOklab[1]}
                    decimals={3}
                    min={-0.5}
                    max={0.5}
                    step={0.001}
                    shiftStep={0.01}
                    onCommit={(nextA, mergeKey) => {
                      const nextLch = colorToOklchChannels(
                        oklabToOklch([currentOklab[0], nextA, currentOklab[2]]),
                      );

                      commitDirect(nextLch, workingOpacity, {
                        mergeKey:
                          mergeKey === undefined ? undefined : "color:" + target.id + ":lab-a",
                      });
                    }}
                  />
                  <ChannelField
                    caption="B"
                    ariaLabel="OKLab b"
                    value={currentOklab[2]}
                    decimals={3}
                    min={-0.5}
                    max={0.5}
                    step={0.001}
                    shiftStep={0.01}
                    onCommit={(nextB, mergeKey) => {
                      const nextLch = colorToOklchChannels(
                        oklabToOklch([currentOklab[0], currentOklab[1], nextB]),
                      );

                      commitDirect(nextLch, workingOpacity, {
                        mergeKey:
                          mergeKey === undefined ? undefined : "color:" + target.id + ":lab-b",
                      });
                    }}
                  />
                  <button
                    type="button"
                    className="cp-copy-btn"
                    aria-label="Copy OKLab"
                    title="Copy OKLab"
                    onClick={() => copyRow("oklab")}
                  >
                    {copiedRow === "oklab" ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Copy aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Row 3 (Display P3): R G B (0-1) */}
                <div className="cp-row">
                  {(
                    [
                      { caption: "R", label: "Display P3 red", index: 0 },
                      { caption: "G", label: "Display P3 green", index: 1 },
                      { caption: "B", label: "Display P3 blue", index: 2 },
                    ] as const
                  ).map((ch) => (
                    <ChannelField
                      key={ch.caption}
                      caption={ch.caption}
                      ariaLabel={ch.label}
                      value={currentP3[ch.index]}
                      decimals={3}
                      min={0}
                      max={1}
                      step={0.001}
                      shiftStep={0.01}
                      onCommit={(nextUnit, mergeKey) => {
                        const channels: [number, number, number] = [
                          currentP3[0],
                          currentP3[1],
                          currentP3[2],
                        ];

                        channels[ch.index] = nextUnit;
                        const p3Color = displayP3(channels);
                        const nextLch = colorToOklchChannels(p3Color);
                        commitDirect(nextLch, workingOpacity, {
                          explicitColor: !supportsWideGamut
                            ? oklchToSrgbHex(mapOklchToGamut(nextLch, "srgb", "closest"))
                            : notation === "oklch" && supportsOklch
                              ? oklch(nextLch)
                              : p3Color,
                          mergeKey:
                            mergeKey === undefined
                              ? undefined
                              : "color:" + target.id + ":p3-" + ch.caption,
                        });
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    className="cp-copy-btn"
                    aria-label="Copy Display P3"
                    title="Copy Display P3"
                    onClick={() => copyRow("p3")}
                  >
                    {copiedRow === "p3" ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Copy aria-hidden="true" />
                    )}
                  </button>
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
              value={bottomDraft ?? bottomFormatted}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setBottomDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  const currentDraft = bottomDraft;
                  setBottomDraft(null);

                  if (currentDraft !== null) commitBottomField(currentDraft);
                } else if (event.key === "Escape" && bottomDraft !== null) {
                  event.preventDefault();
                  event.stopPropagation();
                  setBottomDraft(null);
                }
              }}
              onBlur={() => {
                if (bottomDraft === null) return;
                const currentDraft = bottomDraft;
                setBottomDraft(null);
                commitBottomField(currentDraft);
              }}
            />
            <div className="cp-menu-wrap">
              <button
                ref={notationButtonRef}
                type="button"
                className="cp-notation-btn"
                aria-label="Color notation"
                aria-haspopup="menu"
                aria-expanded={openMenu === "notation"}
                onClick={() =>
                  setOpenMenu((current) => (current === "notation" ? null : "notation"))
                }
              >
                <span>{activeBottomNotation}</span>
                <ChevronDown aria-hidden="true" />
              </button>
              {openMenu === "notation" ? (
                <div
                  role="menu"
                  tabIndex={-1}
                  aria-label="Color notation"
                  className="cp-menu cp-notation-menu"
                  onKeyDown={handleMenuKeyDown}
                >
                  {tab === "srgb"
                    ? srgbNotationChoices.map((choice) => (
                        <button
                          key={choice.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={notation === choice.id}
                          onClick={() => {
                            onChangeNotation(choice.id);

                            if (choice.id === "oklch") setP3BottomNotation("oklch");
                            setOpenMenu(null);
                            notationButtonRef.current?.focus();
                          }}
                        >
                          <span className="cp-menu-check" aria-hidden="true">
                            {notation === choice.id ? <Check /> : null}
                          </span>
                          <span>{choice.label}</span>
                        </button>
                      ))
                    : p3NotationChoices.map((choice) => (
                        <button
                          key={choice.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={activeBottomNotation === choice.id}
                          onClick={() => {
                            setP3BottomNotation(choice.id);

                            if (choice.id === "oklch") onChangeNotation("oklch");
                            else if (notation === "oklch") onChangeNotation("hex");
                            setOpenMenu(null);
                            notationButtonRef.current?.focus();
                          }}
                        >
                          <span className="cp-menu-check" aria-hidden="true">
                            {activeBottomNotation === choice.id ? <Check /> : null}
                          </span>
                          <span>{choice.label}</span>
                        </button>
                      ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
