import "./formatting-panel.css";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import {
  Minus,
  SlidersVertical,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  X,
} from "lucide-react";
import {
  keepsWords,
  lineBreakPatch,
  lineHeightFactor,
  textWrapOf,
  typographyOf,
  verticalAlignCss,
  type Layer,
} from "@draftroom/core";
import { openingKeys } from "./choice-menu.tsx";
import { needsEnterKey, useFloatingWindow } from "./floating-window.ts";
import { SelectField } from "./inspector-fields.tsx";
import { editLayers, editTypography, shared } from "./inspector-selection.ts";
import { Segments } from "./segments.tsx";
import { OverflowFields } from "./text-overflow-fields.tsx";
import { copyStyle } from "./typography.ts";

const alignments = [
  { value: "left", label: "Left", icon: <TextAlignStart /> },
  { value: "center", label: "Center", icon: <TextAlignCenter /> },
  { value: "right", label: "Right", icon: <TextAlignEnd /> },
  { value: "justify", label: "Justify", icon: <TextAlignJustify /> },
] as const;

const cases = [
  { value: "none", label: "As typed", icon: <Minus /> },
  { value: "uppercase", label: "Uppercase", icon: "AA" },
  { value: "lowercase", label: "Lowercase", icon: "aa" },
  { value: "capitalize", label: "Title case", icon: "Aa" },
] as const;

const wraps = [
  { value: "none", label: "None: no wrapping" },
  { value: "normal", label: "Normal: default wrapping" },
  { value: "pretty", label: "Pretty: avoids orphans" },
  { value: "balance", label: "Balance: spreads text evenly" },
] as const;

const switches = [
  { value: "off", label: "Off" },
  { value: "on", label: "On" },
] as const;

const previewSize = 15;

const previewText = "Slow ferries carry morning letters between two quiet harbours";

/** Show the layer's settings at a readable size, with its spacing in proportion. */
function previewLayer(layer: Layer): Layer {
  const type = typographyOf(layer);
  const { lineHeight, letterSpacing } = type;
  const tracking = Number.parseFloat(letterSpacing);

  return {
    ...layer,
    runs: [],
    fontSize: previewSize,
    typography: {
      ...type,
      lineHeight: String(lineHeightFactor(lineHeight, layer.fontSize)),
      letterSpacing: letterSpacing.endsWith("%")
        ? letterSpacing
        : String(Number(((tracking * 100) / layer.fontSize).toFixed(4))) + "%",
    },
  };
}

/** Where an arrow key, Home or End moves the focus in a row of buttons. */
function nextButton(key: string, buttons: readonly HTMLElement[], from: HTMLElement) {
  const index = buttons.indexOf(from);

  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return buttons[(index + 1) % buttons.length];
    case "ArrowLeft":
    case "ArrowUp":
      return buttons.at(index - 1);
    case "Home":
      return buttons[0];
    case "End":
      return buttons.at(-1);
    default:
      return undefined;
  }
}

function Panel({
  id,
  layer,
  layers,
  trigger,
  takeFocus,
  onClose,
}: {
  readonly id: string;
  /** Layer shown in the preview. */
  readonly layer: Layer;
  readonly layers: readonly Layer[];
  readonly trigger: React.RefObject<HTMLButtonElement | null>;
  /** Start at the first setting, for someone who opened the panel from the keyboard. */
  readonly takeFocus: boolean;
  readonly onClose: () => void;
}): ReactElement {
  const panel = useRef<HTMLElement>(null);
  const [basePos, setBasePos] = useState({ left: 8, top: 8 });
  const floating = useFloatingWindow({ panelRef: panel });
  const types = layers.map(typographyOf);
  const preview = previewLayer(layer);

  useLayoutEffect(() => {
    function place() {
      const element = panel.current;
      const button = trigger.current;

      if (element === null || button === null) return;
      const inspector = button.closest("aside") ?? button;
      const left = Math.max(8, inspector.getBoundingClientRect().left - element.offsetWidth - 8);

      const top = Math.max(
        8,
        Math.min(button.getBoundingClientRect().top, innerHeight - element.offsetHeight - 8),
      );

      setBasePos((current) =>
        current.left === left && current.top === top ? current : { left, top },
      );
    }

    place();
    window.addEventListener("resize", place);

    return () => window.removeEventListener("resize", place);
  }, [trigger]);

  // Lists and number fields need these keys themselves, so they move between buttons only.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();

      return;
    }

    if (event.key === "Enter" && !event.repeat && !needsEnterKey(event.target)) {
      event.preventDefault();
      event.stopPropagation();
      onClose();

      return;
    }

    if (!(event.target instanceof HTMLButtonElement)) return;

    // The canvas uses Enter and Space too, and the browser presses the button with them.
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
    const buttons = [...(panel.current?.querySelectorAll("button") ?? [])];
    const next = nextButton(event.key, buttons, event.target);

    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
  });

  const onWindowKey = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== "Enter" ||
      event.repeat ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing
    )
      return;

    if (event.target instanceof Node && panel.current?.contains(event.target) === true) return;

    if (
      needsEnterKey(event.target) ||
      document.querySelector("dialog[open], :popover-open") !== null
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  });

  useEffect(() => {
    const element = panel.current;
    const listen = (event: KeyboardEvent) => onKey(event);
    const listenWindow = (event: KeyboardEvent) => onWindowKey(event);
    element?.addEventListener("keydown", listen);
    window.addEventListener("keydown", listenWindow, true);

    return () => {
      element?.removeEventListener("keydown", listen);
      window.removeEventListener("keydown", listenWindow, true);
    };
  }, []);

  useEffect(() => {
    if (takeFocus) panel.current?.querySelector<HTMLElement>(".segments button")?.focus();
  }, [takeFocus]);

  return (
    <section
      ref={panel}
      id={id}
      tabIndex={-1}
      className="formatting-panel"
      aria-label="Formatting"
      style={{ left: basePos.left, top: basePos.top, ...floating.style }}
    >
      <div
        className="formatting-head"
        data-dragging={floating.dragging || undefined}
        {...floating.handleProps}
      >
        <h2>Formatting</h2>
        <button type="button" aria-label="Close formatting" title="Close" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>
      <div
        className="formatting-preview"
        aria-hidden="true"
        style={{ fontSize: previewSize, alignContent: verticalAlignCss(layer) }}
      >
        <span className="copy" style={copyStyle(preview)}>
          {previewText}
        </span>
      </div>
      <div className="formatting-row">
        <span>Alignment</span>
        <Segments
          label="Alignment"
          value={shared(types, (type) => type.align)}
          options={alignments}
          onChange={(align) => editTypography(layers, (type) => ({ ...type, align }))}
        />
      </div>
      <div className="formatting-row">
        <span>Case</span>
        <Segments
          label="Case"
          value={shared(types, (type) => type.transform)}
          options={cases}
          onChange={(transform) => editTypography(layers, (type) => ({ ...type, transform }))}
        />
      </div>
      <SelectField
        label="Wrap"
        value={shared(layers, textWrapOf)}
        options={wraps}
        onChange={(textWrap) => editLayers(layers, (item) => lineBreakPatch(item, { textWrap }))}
      />
      <div className="formatting-row" title="Keep long words whole instead of breaking inside them">
        <span>Keep words</span>
        <Segments
          label="Keep words"
          value={shared(layers, (item) => (keepsWords(item) ? "on" : "off"))}
          options={switches}
          onChange={(next) =>
            editLayers(layers, (item) => lineBreakPatch(item, { keepWords: next === "on" }))
          }
        />
      </div>
      <OverflowFields
        label="Truncation"
        types={types}
        change={(edit) => editTypography(layers, edit)}
      />
    </section>
  );
}

/** Button in the text header that opens the floating Formatting panel beside the inspector. */
export function FormattingButton({
  layer,
  layers,
}: {
  /** Layer shown in the preview. */
  readonly layer: Layer;
  readonly layers: readonly Layer[];
}): ReactElement {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (open && event.key === "Escape") close();
    else if (openingKeys.has(event.key)) {
      setByKeyboard(true);
      setOpen(!open);
    } else return;

    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="fill-toggle"
        aria-label="Text settings"
        title="Text settings"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-pressed={open}
        onKeyDown={onKeyDown}
        onClick={() => {
          setByKeyboard(false);
          setOpen(!open);
        }}
      >
        <SlidersVertical />
      </button>
      {open
        ? createPortal(
            <Panel
              id={id}
              layer={layer}
              layers={layers}
              trigger={trigger}
              takeFocus={byKeyboard}
              onClose={close}
            />,
            document.body,
          )
        : null}
    </>
  );
}
