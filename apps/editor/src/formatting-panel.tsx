import "./formatting-panel.css";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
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

function Panel({
  id,
  layer,
  layers,
  trigger,
  onClose,
}: {
  readonly id: string;
  /** Layer shown in the preview. */
  readonly layer: Layer;
  readonly layers: readonly Layer[];
  readonly trigger: React.RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
}): ReactElement {
  const panel = useRef<HTMLElement>(null);
  const types = layers.map(typographyOf);
  const preview = previewLayer(layer);

  useLayoutEffect(() => {
    function place() {
      const element = panel.current;
      const button = trigger.current;

      if (element === null || button === null) return;
      const inspector = button.closest("aside") ?? button;
      const left = inspector.getBoundingClientRect().left - element.offsetWidth - 8;
      const top = button.getBoundingClientRect().top;
      element.style.left = String(Math.max(8, left)) + "px";
      element.style.top =
        String(Math.max(8, Math.min(top, innerHeight - element.offsetHeight - 8))) + "px";
    }

    place();
    window.addEventListener("resize", place);

    return () => window.removeEventListener("resize", place);
  }, [trigger]);

  const dismiss = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  });

  useEffect(() => {
    const element = panel.current;
    element?.addEventListener("keydown", dismiss);

    return () => element?.removeEventListener("keydown", dismiss);
  }, []);

  return (
    <section ref={panel} id={id} className="formatting-panel" aria-label="Formatting">
      <div className="formatting-head">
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
        onClick={() => setOpen(!open)}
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
              onClose={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            />,
            document.body,
          )
        : null}
    </>
  );
}
