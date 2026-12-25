import { useRef, useState } from "react";
import { Schema, Struct } from "effect";
import {
  Color,
  FontAxisTag,
  FontFeatureTag,
  underlineBounds,
  type underlineStyles,
  type FontAxes,
  type FontFeatures,
  type TextUnderline,
  type Typography,
} from "@draftroom/core";
import type { FontCapabilities, InspectorAxis } from "./font-inspector.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { isDefaultOnOpenTypeFeature, openTypeFeatureLabel } from "./opentype-tables.ts";

const isColor = Schema.is(Color);

const isFeatureTag = Schema.is(FontFeatureTag);

const underlineStyleOptions: readonly Choice<(typeof underlineStyles)[number]>[] = [
  { value: "solid", label: "Solid" },
  { value: "double", label: "Double" },
  { value: "dotted", label: "Dotted" },
  { value: "dashed", label: "Dashed" },
  { value: "wavy", label: "Wavy" },
];

const opszTag = FontAxisTag.make("opsz");

function axisStep(axis: InspectorAxis): number {
  const span = axis.max - axis.min;

  if (span <= 2) return 0.01;

  if (span <= 20) return 0.1;

  return 1;
}

function AxisSlider({
  axis,
  value,
  onCommit,
}: {
  readonly axis: InspectorAxis;
  readonly value: number;
  readonly onCommit: (next: number) => void;
}) {
  const dragging = useRef(false);
  const [draft, setDraft] = useState<number | null>(null);
  const displayed = draft ?? value;
  const step = axisStep(axis);

  return (
    <label className="axis-slider">
      <div className="axis-slider-head">
        <span>{axis.label}</span>
        <span className="axis-slider-value">{Number(displayed.toFixed(2))}</span>
      </div>
      <input
        type="range"
        aria-label={axis.label}
        min={axis.min}
        max={axis.max}
        step={step}
        value={displayed}
        onPointerDown={() => {
          dragging.current = true;
        }}
        onChange={(event) => {
          const next = Number(event.currentTarget.value);

          if (!Number.isFinite(next)) return;

          if (dragging.current) {
            setDraft(next);
          } else if (next !== value) {
            onCommit(next);
          }
        }}
        onPointerUp={() => {
          dragging.current = false;

          if (draft !== null && draft !== value) onCommit(draft);
          setDraft(null);
        }}
        onBlur={() => {
          dragging.current = false;

          if (draft !== null && draft !== value) onCommit(draft);
          setDraft(null);
        }}
      />
    </label>
  );
}

function withoutAxis(axes: FontAxes | undefined, tag: FontAxisTag): FontAxes | undefined {
  if (axes === undefined) return undefined;
  const entries = Object.entries(axes).filter(([key]) => key !== tag);

  if (entries.length === 0) return undefined;

  return Object.fromEntries(entries);
}

function withAxis(axes: FontAxes | undefined, tag: FontAxisTag, value: number): FontAxes {
  return { ...axes, [tag]: value };
}

function toggleFeature(
  features: FontFeatures | undefined,
  tag: FontFeatureTag,
  nextEnabled: boolean,
): FontFeatures | undefined {
  const defaultOn = isDefaultOnOpenTypeFeature(tag);
  const entries = Object.entries(features ?? {}).filter(([key]) => key !== tag);

  if (nextEnabled !== defaultOn) {
    entries.push([tag, nextEnabled ? 1 : 0]);
  }

  if (entries.length === 0) return undefined;

  return Object.fromEntries(entries);
}

/** Variable axis sliders, automatic optical sizing and OpenType feature toggles from the font file. */
export function TextDetailsPanel({
  typography,
  fontSize,
  capabilities,
  onChange,
}: {
  readonly typography: Typography;
  readonly fontSize: number;
  readonly capabilities: FontCapabilities;
  readonly onChange: (next: Typography) => void;
}) {
  const opszAxis = capabilities.axes.find((axis) => axis.tag === opszTag);
  const otherAxes = capabilities.axes.filter((axis) => axis.tag !== opszTag);
  const autoOptical = typography.opticalSizing !== "none";

  const existingFeatureTags = Object.keys(typography.features ?? {}).filter(isFeatureTag);

  const featureTags = Array.from(
    new Set([...capabilities.features, ...existingFeatureTags]),
  ).toSorted((a, b) => a.localeCompare(b));

  const hasContent = opszAxis !== undefined || otherAxes.length > 0 || featureTags.length > 0;

  if (!hasContent) return null;

  function setAxis(tag: FontAxisTag, value: number) {
    const nextAxes = withAxis(typography.axes, tag, value);

    onChange(
      tag === opszTag
        ? { ...typography, opticalSizing: "none", axes: nextAxes }
        : { ...typography, axes: nextAxes },
    );
  }

  function setAutoOptical(enabled: boolean) {
    if (enabled) {
      const nextAxes = withoutAxis(typography.axes, opszTag);
      const rest = Struct.omit(typography, ["axes"]);

      onChange(
        nextAxes === undefined
          ? { ...rest, opticalSizing: "auto" }
          : { ...rest, opticalSizing: "auto", axes: nextAxes },
      );

      return;
    }

    const clamped =
      opszAxis !== undefined ? Math.min(opszAxis.max, Math.max(opszAxis.min, fontSize)) : fontSize;

    onChange({
      ...typography,
      opticalSizing: "none",
      axes: withAxis(typography.axes, opszTag, Number(clamped.toFixed(2))),
    });
  }

  function resetAxes() {
    onChange(Struct.omit(typography, ["axes", "opticalSizing"]));
  }

  const hasAxisOverrides =
    (typography.axes !== undefined && Object.keys(typography.axes).length > 0) ||
    typography.opticalSizing === "none";

  return (
    <div className="type-subsection">
      <div className="type-subsection-head">
        <h3>Text details</h3>
        {hasAxisOverrides ? (
          <button type="button" className="type-reset" onClick={resetAxes}>
            Reset
          </button>
        ) : null}
      </div>

      {opszAxis !== undefined ? (
        <div className="type-subsection-body">
          <label className="type-toggle-row">
            <input
              type="checkbox"
              aria-label="Automatic optical size"
              checked={autoOptical}
              onChange={(event) => setAutoOptical(event.currentTarget.checked)}
            />
            <span>Automatic optical size</span>
          </label>
          {!autoOptical ? (
            <AxisSlider
              axis={opszAxis}
              value={typography.axes?.[opszTag] ?? opszAxis.defaultValue}
              onCommit={(next) => setAxis(opszTag, next)}
            />
          ) : null}
        </div>
      ) : null}

      {otherAxes.length > 0 ? (
        <div className="type-subsection-body">
          {otherAxes.map((axis) => (
            <AxisSlider
              key={axis.tag}
              axis={axis}
              value={typography.axes?.[axis.tag] ?? axis.defaultValue}
              onCommit={(next) => setAxis(axis.tag, next)}
            />
          ))}
        </div>
      ) : null}

      {featureTags.length > 0 ? (
        <div className="type-features">
          <span className="type-subheading">OpenType features</span>
          {featureTags.map((tag) => {
            const override = typography.features?.[tag];

            const enabled =
              override !== undefined ? override !== 0 : isDefaultOnOpenTypeFeature(tag);

            const label = openTypeFeatureLabel(tag);

            return (
              <label key={tag} className="type-feature-row">
                <input
                  type="checkbox"
                  aria-label={label + " (" + tag + ")"}
                  checked={enabled}
                  onChange={(event) => {
                    const nextFeatures = toggleFeature(
                      typography.features,
                      tag,
                      event.currentTarget.checked,
                    );

                    const rest = Struct.omit(typography, ["features"]);

                    onChange(
                      nextFeatures === undefined ? rest : { ...rest, features: nextFeatures },
                    );
                  }}
                />
                <span className="type-feature-label">{label}</span>
                <code className="type-feature-tag">{tag}</code>
              </label>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Dedicated Underline section with colour, thickness, offset and style in one undo step per edit. */
export function UnderlineSection({
  typography,
  fallbackColor,
  onChange,
}: {
  readonly typography: Typography;
  readonly fallbackColor: string;
  readonly onChange: (next: Typography) => void;
}) {
  const active = typography.decoration === "underline";
  const underline = typography.underline ?? {};
  const colorValue = underline.color ?? (isColor(fallbackColor) ? fallbackColor : "#22222a");

  function commitUnderline(patch: Partial<TextUnderline>) {
    const next: TextUnderline = { ...underline, ...patch };

    onChange({
      ...typography,
      decoration: "underline",
      underline: next,
    });
  }

  function clearColor() {
    const rest = Struct.omit(underline, ["color"]);
    const hasRemaining = Object.keys(rest).length > 0;
    const base = Struct.omit(typography, ["underline"]);

    onChange(hasRemaining ? { ...base, underline: rest } : base);
  }

  return (
    <div className="type-subsection underline-section">
      <div className="type-subsection-head">
        <h3>Underline</h3>
        <button
          type="button"
          className="type-reset"
          aria-label="Toggle underline"
          aria-pressed={active}
          onClick={() =>
            onChange({
              ...typography,
              decoration: active ? "none" : "underline",
            })
          }
        >
          {active ? "On" : "Off"}
        </button>
      </div>
      <div className="fields underline-fields">
        <div className="field underline-color-field">
          <span>Color</span>
          <input
            type="color"
            aria-label="Underline color"
            key={colorValue}
            defaultValue={colorValue.startsWith("#") ? colorValue : "#22222a"}
            onChange={(event) => {
              const next = event.currentTarget.value.toLowerCase();

              if (isColor(next)) commitUnderline({ color: next });
            }}
          />
          <input
            type="text"
            aria-label="Underline color hex"
            key={"hex-" + (underline.color ?? "")}
            placeholder="Auto"
            defaultValue={underline.color ?? ""}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            onBlur={(event) => {
              const trimmed = event.currentTarget.value.trim();

              if (trimmed === "") {
                if (underline.color !== undefined) clearColor();

                return;
              }

              const candidate = trimmed.startsWith("color(")
                ? trimmed
                : "#" + trimmed.replace(/^#/, "").toLowerCase();

              if (isColor(candidate) && candidate !== underline.color) {
                commitUnderline({ color: candidate });
              } else {
                event.currentTarget.value = underline.color ?? "";
              }
            }}
          />
          {underline.color !== undefined ? (
            <button
              type="button"
              className="type-reset"
              aria-label="Reset underline color"
              onClick={clearColor}
            >
              Auto
            </button>
          ) : null}
        </div>
        <NumberField
          label="Underline thickness"
          caption="Thickness"
          min={underlineBounds.thicknessMin}
          max={underlineBounds.thicknessMax}
          value={underline.thickness ?? 1}
          onCommit={(thickness) => commitUnderline({ thickness })}
        />
        <NumberField
          label="Underline offset"
          caption="Offset"
          min={underlineBounds.offsetMin}
          max={underlineBounds.offsetMax}
          value={underline.offset ?? 0}
          onCommit={(offset) => commitUnderline({ offset })}
        />
        <SelectField
          label="Underline style"
          value={underline.style ?? "solid"}
          options={underlineStyleOptions}
          onChange={(style) => commitUnderline({ style })}
        />
      </div>
    </div>
  );
}
