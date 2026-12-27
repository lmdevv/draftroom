import { useId, useState, type ReactElement } from "react";
import {
  colorSpaceOf,
  displayP3,
  isOutOfDisplayP3Gamut,
  isOutOfSrgbGamut,
  oklch,
  parseColor,
  parseOpaqueCssColor,
  toDisplayP3,
  toOklch,
  toSrgbHex,
  type Color,
  type ColorSpace,
} from "@draftroom/core";
import { ColorSwatchButton, type ColorPanelChange, type ColorPanelTarget } from "./color-panel.tsx";
import { colorPreview } from "./color-preview.ts";
import "./color-picker.css";

export type ColorPickerProps = {
  readonly label: string;
  readonly value: Color;
  readonly onCommit: (value: Color) => void;
  readonly enabled?: boolean;
  /** Defined only for fields that own an opacity value in [0, 1]. */
  readonly opacity?: number;
  readonly onPreview?: (next: ColorPanelChange) => void;
  readonly onCommitPaint?: (next: ColorPanelChange, mergeKey?: string) => void;
  readonly slotId?: string;
  readonly supportsWideGamut?: boolean;
  readonly supportsOklch?: boolean;
};

function commitCssText(raw: string, value: Color, onCommit: (value: Color) => void): boolean {
  const parsed = parseOpaqueCssColor(raw, { allowBareHex: true });

  if (parsed === undefined) return false;

  if (parsed.toLowerCase() !== value.toLowerCase()) onCommit(parsed);

  return true;
}

function panelTargetOf(props: ColorPickerProps): ColorPanelTarget {
  return {
    id: props.slotId ?? "color:" + props.label,
    label: props.label,
    value: props.value,
    ...(props.opacity !== undefined && { opacity: props.opacity }),
    ...(props.supportsWideGamut !== undefined && { supportsWideGamut: props.supportsWideGamut }),
    ...(props.supportsOklch !== undefined && { supportsOklch: props.supportsOklch }),
    ...(props.onPreview !== undefined && { onPreview: props.onPreview }),
    onCancelPreview: () => colorPreview.clear(),
    onCommit: (next, mergeKey) => {
      if (props.onCommitPaint !== undefined) props.onCommitPaint(next, mergeKey);
      else props.onCommit(next.color);
    },
  };
}

function swatchLabel(label: string): string {
  return label === "Fill" ? "Color" : label + " color";
}

function Hex(props: ColorPickerProps) {
  const { label, value, onCommit } = props;

  return (
    <div className="field hex-field">
      <ColorSwatchButton target={panelTargetOf(props)} ariaLabel={swatchLabel(label)} />
      <input
        key={value}
        aria-label={label + " hex"}
        defaultValue={value}
        spellCheck={false}
        onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.value = value;

          if (event.key === "Enter" || event.key === "Escape") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          const input = event.currentTarget;

          if (!commitCssText(input.value, value, onCommit)) input.value = value;
        }}
      />
    </div>
  );
}

function CssColorInput({ label, value, onCommit }: ColorPickerProps) {
  return (
    <div className="field css-color-field">
      <input
        key={value}
        aria-label={label + " CSS"}
        defaultValue={value}
        spellCheck={false}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.value = value;
            event.currentTarget.blur();
          }

          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          const input = event.currentTarget;

          if (!commitCssText(input.value, value, onCommit)) input.value = value;
        }}
      />
    </div>
  );
}

const p3Channels = ["R", "G", "B"] as const;

function P3Channels(props: ColorPickerProps) {
  const { label, value, onCommit } = props;
  const initial = parseColor(value).components;
  const original = { R: String(initial[0]), G: String(initial[1]), B: String(initial[2]) };

  const [draftState, setDraftState] = useState<{
    readonly source: Color;
    readonly values: { readonly R: string; readonly G: string; readonly B: string };
  } | null>(null);

  const draft = draftState?.source === value ? draftState.values : original;
  const components = [Number(draft.R), Number(draft.G), Number(draft.B)] as const;
  const valid = components.every((v) => v >= 0 && v <= 1) && !Object.values(draft).includes("");
  const preview = valid ? displayP3(components) : value;
  const outside = isOutOfSrgbGamut(preview);

  return (
    <div className="wide-panel">
      <div
        className="p3-channels"
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return;

          if (valid && components.some((v, i) => v !== initial[i]) && preview !== value) {
            setDraftState(null);
            onCommit(preview);
          } else {
            setDraftState(null);
          }
        }}
      >
        <ColorSwatchButton
          className="color-swatch-btn p3-chip"
          target={{ ...panelTargetOf(props), value: preview }}
          ariaLabel={swatchLabel(label)}
          title={preview}
        />
        {p3Channels.map((channel) => (
          <label key={channel} className="field">
            <span>{channel}</span>
            <input
              type="number"
              min={0}
              max={1}
              step="any"
              aria-label={label + " " + channel}
              value={draft[channel]}
              onChange={(event) =>
                setDraftState({
                  source: value,
                  values: { ...draft, [channel]: event.currentTarget.value },
                })
              }
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setDraftState(null);
                }

                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
            />
          </label>
        ))}
        <output className="gamut-badge" data-warning={!valid || outside}>
          {!valid ? "Use values from 0 to 1" : outside ? "Outside sRGB" : "Within sRGB"}
        </output>
      </div>
      <CssColorInput {...props} />
    </div>
  );
}

const oklchChannelSpecs = [
  { key: "L", min: 0, max: 1 },
  { key: "C", min: 0, max: 1 },
  { key: "H", min: 0, max: 360 },
] as const;

function oklchGamutStatus(color: Color, valid: boolean) {
  if (!valid) return { text: "Use L 0–1, C 0–1, H 0–360", warning: true };

  if (isOutOfDisplayP3Gamut(color)) return { text: "Outside Display P3", warning: true };

  if (isOutOfSrgbGamut(color)) return { text: "Outside sRGB", warning: true };

  return { text: "Within sRGB", warning: false };
}

function OklchChannels(props: ColorPickerProps) {
  const { label, value, onCommit } = props;
  const initial = parseColor(value).components;
  const original = { L: String(initial[0]), C: String(initial[1]), H: String(initial[2]) };

  const [draftState, setDraftState] = useState<{
    readonly source: Color;
    readonly values: { readonly L: string; readonly C: string; readonly H: string };
  } | null>(null);

  const draft = draftState?.source === value ? draftState.values : original;
  const l = Number(draft.L);
  const c = Number(draft.C);
  const h = Number(draft.H);

  const valid =
    !Object.values(draft).includes("") &&
    Number.isFinite(l) &&
    Number.isFinite(c) &&
    Number.isFinite(h) &&
    l >= 0 &&
    l <= 1 &&
    c >= 0 &&
    c <= 1 &&
    h >= 0 &&
    h <= 360;

  const preview = valid ? oklch([l, c, h]) : value;
  const gamut = oklchGamutStatus(preview, valid);

  return (
    <div className="wide-panel">
      <div
        className="p3-channels"
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return;

          const components = [l, c, h] as const;

          if (valid && components.some((v, i) => v !== initial[i]) && preview !== value) {
            setDraftState(null);
            onCommit(preview);
          } else {
            setDraftState(null);
          }
        }}
      >
        <ColorSwatchButton
          className="color-swatch-btn p3-chip"
          target={{ ...panelTargetOf(props), value: preview }}
          ariaLabel={swatchLabel(label)}
          title={preview}
        />
        {oklchChannelSpecs.map((spec) => (
          <label key={spec.key} className="field">
            <span>{spec.key}</span>
            <input
              type="number"
              min={spec.min}
              max={spec.max}
              step="any"
              aria-label={label + " " + spec.key}
              value={draft[spec.key]}
              onChange={(event) =>
                setDraftState({
                  source: value,
                  values: { ...draft, [spec.key]: event.currentTarget.value },
                })
              }
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setDraftState(null);
                }

                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
            />
          </label>
        ))}
        <output className="gamut-badge" data-warning={gamut.warning}>
          {gamut.text}
        </output>
      </div>
      <CssColorInput {...props} />
    </div>
  );
}

const spaces: readonly { readonly id: ColorSpace; readonly label: string }[] = [
  { id: "srgb", label: "sRGB" },
  { id: "display-p3", label: "Display P3" },
  { id: "oklch", label: "OKLCH" },
];

function convertSpace(value: Color, target: ColorSpace): Color {
  if (target === "srgb") return toSrgbHex(value);

  return target === "display-p3" ? toDisplayP3(value) : toOklch(value);
}

function spaceTitle(value: Color, target: ColorSpace, name: string): string {
  if (target === "srgb" && isOutOfSrgbGamut(value))
    return "Convert to sRGB and clip out-of-gamut channels";

  if (target === "display-p3" && isOutOfDisplayP3Gamut(value))
    return "Convert to Display P3 and clip out-of-gamut channels";

  return "Convert to " + name;
}

function renderChannels(space: ColorSpace, props: ColorPickerProps): ReactElement {
  switch (space) {
    case "srgb":
      return <Hex {...props} />;
    case "display-p3":
      return <P3Channels {...props} />;
    case "oklch":
      return <OklchChannels {...props} />;
  }

  return space satisfies never;
}

/** Derive the active space from the paint on selection, undo, reload and token changes. */
export function ColorPicker(props: ColorPickerProps): ReactElement {
  const { value, label, onCommit, enabled = true } = props;
  const id = useId();
  const activeSpace = colorSpaceOf(value);

  return (
    <div className={enabled ? "color-picker" : "color-picker fill-off"}>
      <div role="tablist" aria-label={label + " space"}>
        {spaces.map((space) => {
          const selected = space.id === activeSpace;

          return (
            <button
              key={space.id}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={id}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " " || event.key === "Tab")
                  event.stopPropagation();

                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                event.stopPropagation();
                const button = event.currentTarget;

                const buttons = Array.from(
                  button.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
                );

                const index = buttons.indexOf(button);

                if (index < 0 || buttons.length === 0) return;
                const delta = event.key === "ArrowRight" ? 1 : -1;
                buttons[(index + delta + buttons.length) % buttons.length]?.focus();
              }}
              title={spaceTitle(value, space.id, space.label)}
              onClick={() => {
                if (!selected) onCommit(convertSpace(value, space.id));
              }}
            >
              {space.label}
            </button>
          );
        })}
      </div>
      <div id={id} role="tabpanel" aria-label={label + " channels"}>
        {renderChannels(activeSpace, props)}
      </div>
    </div>
  );
}
