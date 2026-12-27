import { useRef, useState } from "react";
import { Schema, Struct } from "effect";
import {
  Color,
  FontAxisTag,
  FontFeatureTag,
  parseOpaqueCssColor,
  typographyOf,
  underlineBounds,
  type underlineStyles,
  type FontAxes,
  type FontFeatures,
  type Layer,
  type TextUnderline,
  type Typography,
} from "@draftroom/core";
import { ColorSwatchButton } from "./color-panel.tsx";
import type { FontCapabilities, InspectorAxis } from "./font-inspector.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { restorePaints, savePaints } from "./inspector-selection.ts";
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
  mixed,
  axis,
  value,
  onCommit,
}: {
  readonly mixed: boolean;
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
        <span className="axis-slider-value">
          {mixed && draft === null ? "–" : Number(displayed.toFixed(2))}
        </span>
      </div>
      <input
        type="range"
        aria-label={axis.label}
        title={mixed ? "Mixed" : undefined}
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
  read,
  change,
}: {
  readonly typography: Typography;
  readonly fontSize: number;
  readonly capabilities: FontCapabilities;
  readonly read: <T>(get: (type: Typography) => T) => T | undefined;
  readonly change: (edit: (type: Typography) => Typography) => void;
}) {
  const opszAxis = capabilities.axes.find((axis) => axis.tag === opszTag);
  const otherAxes = capabilities.axes.filter((axis) => axis.tag !== opszTag);
  const autoOptical = read((type) => type.opticalSizing !== "none");

  const existingFeatureTags = Object.keys(typography.features ?? {}).filter(isFeatureTag);

  const featureTags = Array.from(
    new Set([...capabilities.features, ...existingFeatureTags]),
  ).toSorted((a, b) => a.localeCompare(b));

  const hasContent = opszAxis !== undefined || otherAxes.length > 0 || featureTags.length > 0;

  if (!hasContent) return null;

  function slider(axis: InspectorAxis) {
    const get = (type: Typography) => type.axes?.[axis.tag] ?? axis.defaultValue;
    const mixed = read(get) === undefined;
    const value = get(typography);

    return (
      <AxisSlider
        axis={axis}
        key={axis.tag}
        mixed={mixed}
        value={value}
        onCommit={(next) =>
          change((type) => {
            const position = mixed
              ? Math.min(axis.max, Math.max(axis.min, get(type) + next - value))
              : next;

            const axes = withAxis(type.axes, axis.tag, position);

            return axis.tag === opszTag
              ? { ...type, opticalSizing: "none", axes }
              : { ...type, axes };
          })
        }
      />
    );
  }

  function setAutoOptical(enabled: boolean) {
    change((type) => {
      if (enabled) {
        const axes = withoutAxis(type.axes, opszTag);
        const rest = Struct.omit(type, ["axes"]);

        return axes === undefined
          ? { ...rest, opticalSizing: "auto" }
          : { ...rest, opticalSizing: "auto", axes };
      }

      const clamped =
        opszAxis !== undefined
          ? Math.min(opszAxis.max, Math.max(opszAxis.min, fontSize))
          : fontSize;

      return {
        ...type,
        opticalSizing: "none",
        axes: withAxis(type.axes, opszTag, Number(clamped.toFixed(2))),
      };
    });
  }

  function resetAxes() {
    change((type) => Struct.omit(type, ["axes", "opticalSizing"]));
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
              checked={autoOptical ?? false}
              ref={(node) => {
                if (node) node.indeterminate = autoOptical === undefined;
              }}
              onChange={(event) => setAutoOptical(event.currentTarget.checked)}
            />
            <span>Automatic optical size</span>
          </label>
          {autoOptical !== true ? slider(opszAxis) : null}
        </div>
      ) : null}

      {otherAxes.length > 0 ? (
        <div className="type-subsection-body">{otherAxes.map(slider)}</div>
      ) : null}

      {featureTags.length > 0 ? (
        <div className="type-features">
          <span className="type-subheading">OpenType features</span>
          {featureTags.map((tag) => {
            const enabled = read((type) => {
              const override = type.features?.[tag];

              return override !== undefined ? override !== 0 : isDefaultOnOpenTypeFeature(tag);
            });

            const label = openTypeFeatureLabel(tag);

            return (
              <label key={tag} className="type-feature-row">
                <input
                  type="checkbox"
                  aria-label={label + " (" + tag + ")"}
                  checked={enabled ?? false}
                  ref={(node) => {
                    if (node) node.indeterminate = enabled === undefined;
                  }}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    change((type) => {
                      const features = toggleFeature(type.features, tag, checked);

                      return features === undefined
                        ? Struct.omit(type, ["features"])
                        : { ...type, features };
                    });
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

/** An underline without a color of its own takes the color of its text. */
function automaticUnderline(type: Typography): Typography {
  const rest = Struct.omit(type.underline ?? {}, ["color"]);

  return Object.keys(rest).length > 0
    ? { ...type, underline: rest }
    : Struct.omit(type, ["underline"]);
}

/** Dedicated Underline section with colour, thickness, offset and style in one undo step per edit. */
export function UnderlineSection({
  typography,
  fallbackColor,
  read,
  preview,
  change,
  layers,
}: {
  readonly typography: Typography;
  readonly fallbackColor: string;
  /** The edited layers, unless a token is edited. */
  readonly layers?: readonly Layer[];
  readonly read: <T>(get: (type: Typography) => T) => T | undefined;
  readonly preview?: (edit: (type: Typography) => Typography) => void;
  readonly change: (edit: (type: Typography) => Typography, mergeKey?: string) => void;
}) {
  const active = read((type) => type.decoration === "underline");
  const color = read((type) => type.underline?.color ?? null);
  const underline = typography.underline ?? {};
  const colorValue = underline.color ?? (isColor(fallbackColor) ? fallbackColor : "#22222a");

  function commitUnderline(patch: Partial<TextUnderline>, mergeKey?: string) {
    change(
      (type) => ({
        ...type,
        decoration: "underline",
        underline: { ...type.underline, ...patch },
      }),
      mergeKey,
    );
  }

  function previewUnderline(patch: Partial<TextUnderline>) {
    preview?.((type) => ({
      ...type,
      decoration: "underline",
      underline: { ...type.underline, ...patch },
    }));
  }

  function clearColor() {
    change(automaticUnderline);
  }

  return (
    <div className="type-subsection underline-section">
      <div className="type-subsection-head">
        <h3>Underline</h3>
        <button
          type="button"
          className="type-reset"
          aria-label="Toggle underline"
          aria-pressed={active ?? "mixed"}
          onClick={() =>
            change((type) => ({ ...type, decoration: active === true ? "none" : "underline" }))
          }
        >
          {active === undefined ? "–" : active ? "On" : "Off"}
        </button>
      </div>
      <div className="fields underline-fields">
        <div className="field underline-color-field">
          <span>Color</span>
          <ColorSwatchButton
            ariaLabel="Underline color"
            target={{
              id: "underline-color",
              label: "Underline",
              value: colorValue,
              ...(color === undefined && { mixed: true }),
              ...(layers !== undefined && {
                capture: () =>
                  savePaints(layers, (layer) => {
                    const own = typographyOf(layer).underline?.color;

                    return own === undefined ? {} : { color: own };
                  }),
                onRestore: (saved) =>
                  restorePaints(layers, saved, (layer, paint) => {
                    const type = typographyOf(layer);

                    return {
                      typography:
                        paint.color === undefined
                          ? automaticUnderline(type)
                          : { ...type, underline: { ...type.underline, color: paint.color } },
                    };
                  }),
              }),
              onPreview: ({ color: next }) => {
                if (next !== undefined) previewUnderline({ color: next });
              },
              onCommit: ({ color: next }, mergeKey) => {
                if (next !== undefined) commitUnderline({ color: next }, mergeKey);
              },
            }}
          />
          <input
            type="text"
            aria-label="Underline color hex"
            key={"hex-" + String(color)}
            title={color === undefined ? "Mixed" : undefined}
            placeholder={color === undefined ? "–" : "Auto"}
            defaultValue={color ?? ""}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            onBlur={(event) => {
              const trimmed = event.currentTarget.value.trim();

              if (trimmed === "") {
                if (color != null) clearColor();

                return;
              }

              const parsed = parseOpaqueCssColor(trimmed, { allowBareHex: true });

              if (parsed !== undefined && parsed !== color) {
                commitUnderline({ color: parsed });
              } else {
                event.currentTarget.value = color ?? "";
              }
            }}
          />
          {color !== null ? (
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
          value={read((type) => type.underline?.thickness ?? 1)}
          onCommit={(thickness) => commitUnderline({ thickness })}
        />
        <NumberField
          label="Underline offset"
          caption="Offset"
          min={underlineBounds.offsetMin}
          max={underlineBounds.offsetMax}
          value={read((type) => type.underline?.offset ?? 0)}
          onCommit={(offset) => commitUnderline({ offset })}
        />
        <SelectField
          label="Underline style"
          value={read((type) => type.underline?.style ?? "solid")}
          options={underlineStyleOptions}
          onChange={(style) => commitUnderline({ style })}
        />
      </div>
    </div>
  );
}
