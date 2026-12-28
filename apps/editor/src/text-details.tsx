import { useContext, useId, useRef, useState } from "react";
import { Eye, EyeOff, X } from "lucide-react";
import { Schema, Struct } from "effect";
import {
  type Color,
  type ColorTokenId,
  type DesignFile,
  FontAxisTag,
  FontFeatureTag,
  isUnderlineVisible,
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
import { AxisPreviewsShown, axisPreviewSample, axisPreviewStyle } from "./axis-preview.ts";
import { ColorSwatchButton } from "./color-swatch.tsx";
import type { ColorPanelChange, ColorPanelTokenTarget } from "./color-panel-target.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import type { FontCapabilities, InspectorAxis } from "./font-inspector.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { layerEdits, restorePaints, savePaints } from "./inspector-selection.ts";
import { isDefaultOnOpenTypeFeature, openTypeFeatureLabel } from "./opentype-tables.ts";
import { session } from "./session.ts";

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
  typography,
  sample,
  onCommit,
}: {
  readonly mixed: boolean;
  readonly axis: InspectorAxis;
  readonly value: number;
  readonly typography: Typography;
  readonly sample: string;
  readonly onCommit: (next: number) => void;
}) {
  const inputId = useId();
  const dragging = useRef(false);
  const [draft, setDraft] = useState<number | null>(null);
  const displayed = draft ?? value;
  const step = axisStep(axis);
  const shown = useContext(AxisPreviewsShown) && axis.drawn;

  const preview = (end: "min" | "max") =>
    shown ? (
      <span
        className="axis-preview"
        data-testid={"axis-preview-" + axis.tag + "-" + end}
        title={axis.label + ": " + String(Number(axis[end].toFixed(2)))}
        aria-hidden="true"
        style={axisPreviewStyle(typography, axis, axis[end])}
      >
        {sample}
      </span>
    ) : null;

  return (
    <div className="axis-slider">
      <div className="axis-slider-head">
        <label htmlFor={inputId}>{axis.label}</label>
        <span className="axis-slider-value">
          {mixed && draft === null ? "–" : Number(displayed.toFixed(2))}
        </span>
      </div>
      <div className="axis-slider-control">
        {preview("min")}
        <input
          id={inputId}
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
        {preview("max")}
      </div>
    </div>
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
  previewText,
  capabilities,
  read,
  change,
}: {
  readonly typography: Typography;
  readonly fontSize: number;
  readonly previewText?: string | undefined;
  readonly capabilities: FontCapabilities;
  readonly read: <T>(get: (type: Typography) => T) => T | undefined;
  readonly change: (edit: (type: Typography) => Typography) => void;
}) {
  const opszAxis = capabilities.axes.find((axis) => axis.tag === opszTag);
  const otherAxes = capabilities.axes.filter((axis) => axis.tag !== opszTag);
  const autoOptical = read((type) => type.opticalSizing !== "none");
  const sample = axisPreviewSample(previewText);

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
        typography={typography}
        sample={sample}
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
  const rest = Struct.omit(type.underline ?? {}, [
    "color",
    "colorToken",
    "opacity",
    "colorEnabled",
  ]);

  return Object.keys(rest).length > 0
    ? { ...type, underline: rest }
    : Struct.omit(type, ["underline"]);
}

/** Edits a type style. `ink` is the color its text has, which an underline without a color shares. */
export type TypeEdit = (type: Typography, ink: Color) => Typography;

/** Give an underline a color, an opacity or both. A color that was hidden shows again. */
function paintUnderline({ color, opacity }: ColorPanelChange): TypeEdit {
  return (type, ink) => {
    const { color: own = ink, opacity: before = 1 } = type.underline ?? {};

    const rest =
      color !== undefined
        ? Struct.omit(type.underline ?? {}, ["color", "colorToken", "opacity", "colorEnabled"])
        : Struct.omit(type.underline ?? {}, ["color", "opacity", "colorEnabled"]);

    const next = opacity ?? before;

    return {
      ...type,
      decoration: "underline",
      underline: { ...rest, color: color ?? own, ...(next < 1 && { opacity: next }) },
    };
  };
}

function linkUnderlineToken(tokenId: ColorTokenId, resolvedColor: Color): TypeEdit {
  return (type) => {
    const rest = Struct.omit(type.underline ?? {}, ["color", "colorToken", "colorEnabled"]);

    return {
      ...type,
      decoration: "underline",
      underline: { ...rest, color: resolvedColor, colorToken: tokenId },
    };
  };
}

function detachUnderlineToken(): TypeEdit {
  return (type) => {
    if (type.underline?.colorToken === undefined) return type;

    return {
      ...type,
      underline: Struct.omit(type.underline, ["colorToken"]),
    };
  };
}

/** Dedicated Underline section with thickness, offset, color, opacity, hide/show and removal in one undo step per edit. */
export function UnderlineSection({
  typography,
  fallbackColor,
  design,
  read,
  preview,
  change,
  layers,
}: {
  readonly typography: Typography;
  readonly fallbackColor: Color;
  /** Design file for color token linking (omitted when editing a typography token). */
  readonly design?: DesignFile;
  /** The edited layers, unless a token is edited. */
  readonly layers?: readonly Layer[];
  readonly read: <T>(get: (type: Typography) => T) => T | undefined;
  readonly preview?: (edit: TypeEdit) => void;
  readonly change: (edit: TypeEdit, mergeKey?: string) => void;
}) {
  const hasUnderline = read((type) => type.decoration === "underline");
  const visible = read((type) => isUnderlineVisible(type));
  const color = read((type) => type.underline?.color ?? null);
  const colorVisible = read((type) => type.underline?.colorEnabled !== false);
  const offset = read((type) => type.underline?.offset ?? null);
  const underline = typography.underline ?? {};
  const colorValue = underline.color ?? fallbackColor;
  const underlineToken = read((type) => type.underline?.colorToken);

  const underlineTokenMixed =
    layers !== undefined &&
    underlineToken === undefined &&
    layers.some((item) => typographyOf(item).underline?.colorToken !== undefined);

  const underlineTokenTarget: ColorPanelTokenTarget | undefined =
    layers !== undefined && design !== undefined
      ? {
          label: "Underline token",
          binding: underlineToken,
          mixed: underlineTokenMixed,
          tokens: design.colorTokens ?? [],
          onSelect: (tokenId, resolved) => change(linkUnderlineToken(tokenId, resolved)),
          onDetach: () => change(detachUnderlineToken()),
          onCreate: (id, name) =>
            session.createAndLinkColorToken({
              id,
              name,
              value: colorValue,
              edits: (tokenId) =>
                layerEdits(layers, (item) => ({
                  typography: linkUnderlineToken(tokenId, colorValue)(
                    typographyOf(item),
                    colorValue,
                  ),
                })),
            }),
        }
      : undefined;

  function commitUnderline(patch: Partial<TextUnderline>) {
    change((type) => {
      const next = { ...type.underline, ...patch };

      return {
        ...type,
        decoration: "underline",
        underline: next,
      };
    });
  }

  function toggleUnderline() {
    change((type) => {
      if (visible === true) {
        return {
          ...type,
          decoration: "underline",
          underline: { ...type.underline, enabled: false },
        };
      }

      const nextUnderline = Struct.omit(type.underline ?? {}, ["enabled"]);
      const base = Struct.omit(type, ["underline"]);

      return {
        ...base,
        decoration: "underline",
        ...(Object.keys(nextUnderline).length > 0 && { underline: nextUnderline }),
      };
    });
  }

  function removeUnderline() {
    change((type) => ({ ...Struct.omit(type, ["underline"]), decoration: "none" }));
  }

  function toggleColorVisible() {
    change((type) => {
      if (type.underline?.color === undefined) return type;

      if (colorVisible === true) {
        return {
          ...type,
          underline: { ...type.underline, colorEnabled: false },
        };
      }

      const nextUnderline = Struct.omit(type.underline, ["colorEnabled"]);

      return {
        ...type,
        underline: nextUnderline,
      };
    });
  }

  function clearColor() {
    change(automaticUnderline);
  }

  const shownOffset = offset === undefined || offset === null ? "" : String(offset);

  return (
    <div className="type-subsection underline-section">
      <div className="type-subsection-head">
        <h3>Underline</h3>
        <div className="underline-actions">
          <button
            type="button"
            className="fill-toggle"
            aria-label="Show underline"
            aria-pressed={visible ?? "mixed"}
            title={visible === true ? "Hide underline" : "Show underline"}
            onClick={toggleUnderline}
          >
            {visible === true ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
          </button>
          {hasUnderline !== false ? (
            <button
              type="button"
              className="fill-toggle"
              aria-label="Remove underline"
              title="Remove underline"
              onClick={removeUnderline}
            >
              <X aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      <div
        className={
          visible === false ? "fields underline-fields fill-off" : "fields underline-fields"
        }
      >
        <NumberField
          label="Underline thickness"
          caption="Thickness"
          min={underlineBounds.thicknessMin}
          max={underlineBounds.thicknessMax}
          value={read((type) => type.underline?.thickness ?? 1)}
          onCommit={(thickness) => commitUnderline({ thickness })}
        />
        <label className="field">
          <span>Offset</span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Underline offset"
            key={"offset-" + String(offset)}
            title={offset === undefined ? "Mixed" : undefined}
            placeholder={offset === undefined ? "–" : "Auto"}
            defaultValue={shownOffset}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.value = shownOffset;
                event.currentTarget.blur();
              } else if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            onBlur={(event) => {
              const trimmed = event.currentTarget.value.trim();

              if (trimmed === "") {
                if (offset != null) {
                  change((type) => {
                    const rest = Struct.omit(type.underline ?? {}, ["offset"]);

                    return Object.keys(rest).length > 0
                      ? { ...type, underline: rest }
                      : Struct.omit(type, ["underline"]);
                  });
                }

                return;
              }

              const parsed = Number(trimmed);

              if (
                Number.isFinite(parsed) &&
                parsed >= underlineBounds.offsetMin &&
                parsed <= underlineBounds.offsetMax
              ) {
                if (parsed !== offset) commitUnderline({ offset: parsed });
              } else {
                event.currentTarget.value = shownOffset;
              }
            }}
          />
        </label>
        <div className="color-token-row underline-color-row">
          <div
            className={
              colorVisible === false
                ? "field underline-color-field fill-off"
                : "field underline-color-field"
            }
          >
            <span>Color</span>
            <ColorSwatchButton
              ariaLabel="Underline color"
              target={{
                id: "underline-color",
                label: "Underline",
                value: colorValue,
                mixed: color === undefined,
                opacity: underline.opacity ?? 1,
                opacityMixed: read((type) => type.underline?.opacity ?? 1) === undefined,
                ...(underlineTokenTarget !== undefined && { token: underlineTokenTarget }),
                ...(layers !== undefined && {
                  capture: () =>
                    savePaints(layers, (layer) => {
                      const entry = typographyOf(layer).underline;

                      return {
                        ...(entry?.color !== undefined && { color: entry.color }),
                        ...(entry?.opacity !== undefined && { opacity: entry.opacity }),
                        ...(entry?.colorToken !== undefined && { fillToken: entry.colorToken }),
                      };
                    }),
                  onRestore: (saved) =>
                    restorePaints(
                      layers,
                      saved,
                      (layer, { color: own, opacity = 1, fillToken }) => {
                        const type = typographyOf(layer);

                        if (own === undefined) return { typography: automaticUnderline(type) };
                        const next = paintUnderline({ color: own, opacity })(type, own);

                        return {
                          typography:
                            fillToken !== undefined && next.underline !== undefined
                              ? { ...next, underline: { ...next.underline, colorToken: fillToken } }
                              : next,
                        };
                      },
                    ),
                }),
                onPreview: (next) => preview?.(paintUnderline(next)),
                onCommit: (next, mergeKey) => change(paintUnderline(next), mergeKey),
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
                if (event.key === "Escape") {
                  event.currentTarget.value = color ?? "";
                  event.currentTarget.blur();
                } else if (event.key === "Enter") {
                  event.currentTarget.blur();
                }
              }}
              onBlur={(event) => {
                const trimmed = event.currentTarget.value.trim();

                if (trimmed === "") {
                  if (color != null) clearColor();

                  return;
                }

                const parsed = parseOpaqueCssColor(trimmed, { allowBareHex: true, loose: true });

                if (parsed !== undefined && parsed !== color) {
                  change(paintUnderline({ color: parsed }));
                } else {
                  event.currentTarget.value = color ?? "";
                }
              }}
            />
            {color !== null ? (
              <>
                <button
                  type="button"
                  className="fill-toggle"
                  aria-label="Show underline color"
                  aria-pressed={colorVisible ?? "mixed"}
                  title={colorVisible === true ? "Hide underline color" : "Show underline color"}
                  onClick={toggleColorVisible}
                >
                  {colorVisible === true ? (
                    <Eye aria-hidden="true" />
                  ) : (
                    <EyeOff aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="fill-toggle"
                  aria-label="Remove underline color"
                  title="Remove underline color"
                  onClick={clearColor}
                >
                  <X aria-hidden="true" />
                </button>
              </>
            ) : null}
          </div>
          {underlineTokenTarget !== undefined && design !== undefined ? (
            <ColorTokenControl {...underlineTokenTarget} value={colorValue} design={design} />
          ) : null}
        </div>
        <NumberField
          label="Underline opacity"
          caption="α %"
          percentage
          max={100}
          value={read((type) => (type.underline?.opacity ?? 1) * 100)}
          onCommit={(percent) => change(paintUnderline({ opacity: percent / 100 }))}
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
