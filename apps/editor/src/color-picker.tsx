import { useId, useState, type ReactElement } from "react";
import { Schema } from "effect";
import {
  Color,
  colorSpaceOf,
  displayP3,
  isOutOfSrgbGamut,
  parseColor,
  toDisplayP3,
  toSrgbHex,
} from "@draftroom/core";
import "./color-picker.css";

type Props = {
  readonly label: string;
  readonly value: Color;
  readonly onCommit: (value: Color) => void;
  readonly enabled?: boolean;
};

const isColor = Schema.is(Color);

function Hex({ label, value, onCommit }: Props) {
  return (
    <div className="field hex-field">
      <input
        type="color"
        aria-label={label === "Fill" ? "Color" : label + " color"}
        defaultValue={value}
        ref={(input) => {
          if (!input) return undefined;

          // Native input events preview every drag. Only change marks the final selection.
          const commit = () => {
            if (input.value !== value.toLowerCase()) onCommit(input.value);
          };

          input.addEventListener("change", commit);

          return () => input.removeEventListener("change", commit);
        }}
      />
      <input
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
          const next = "#" + input.value.trim().replace(/^#/, "").toLowerCase();

          if (isColor(next) && next !== value.toLowerCase()) onCommit(next);
          else input.value = value;
        }}
      />
    </div>
  );
}

const channels = ["R", "G", "B"] as const;

function P3Channels({ label, value, onCommit }: Props) {
  const initial = parseColor(value).components;
  const original = { R: String(initial[0]), G: String(initial[1]), B: String(initial[2]) };
  const [draft, setDraft] = useState(original);
  const components = [Number(draft.R), Number(draft.G), Number(draft.B)] as const;
  const valid = components.every((v) => v >= 0 && v <= 1) && !Object.values(draft).includes("");
  const preview = valid ? displayP3(components) : value;
  const outside = isOutOfSrgbGamut(preview);

  return (
    <div
      className="p3-channels"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;

        if (valid && components.some((v, i) => v !== initial[i]) && preview !== value)
          onCommit(preview);
        else setDraft(original);
      }}
    >
      <span className="p3-chip" style={{ backgroundColor: preview }} title={preview} />
      {channels.map((channel) => (
        <label key={channel} className="field">
          <span>{channel}</span>
          <input
            type="number"
            min={0}
            max={1}
            step="any"
            aria-label={label + " " + channel}
            value={draft[channel]}
            onChange={(event) => setDraft({ ...draft, [channel]: event.currentTarget.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setDraft(original);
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
  );
}

/** Derive the active space from the paint on selection, undo, reload and token changes. */
export function ColorPicker(props: Props): ReactElement {
  const { value, label, onCommit, enabled = true } = props;
  const id = useId();
  const srgb = colorSpaceOf(value) === "srgb";

  return (
    <div className={enabled ? "color-picker" : "color-picker fill-off"}>
      <div role="tablist" aria-label={label + " space"}>
        {["sRGB", "Display P3"].map((space) => {
          const selected = (space === "sRGB") === srgb;

          return (
            <button
              key={space}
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
                const other = button.nextElementSibling ?? button.previousElementSibling;

                if (other instanceof HTMLButtonElement) other.focus();
              }}
              title={
                space === "sRGB" && isOutOfSrgbGamut(value)
                  ? "Convert to sRGB and clip out-of-gamut channels"
                  : "Convert to " + space
              }
              onClick={() => {
                if (!selected) onCommit(srgb ? toDisplayP3(value) : toSrgbHex(value));
              }}
            >
              {space}
            </button>
          );
        })}
      </div>
      <div id={id} role="tabpanel" aria-label={label + " channels"} key={value}>
        {srgb ? <Hex {...props} /> : <P3Channels {...props} />}
      </div>
    </div>
  );
}
