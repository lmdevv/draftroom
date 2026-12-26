import { useContext } from "react";
import { DesktopFonts } from "./desktop-bridge.ts";
import "./typography.css";
import {
  isTypeMetric,
  typeStyleOf,
  typographyOf,
  TypographyTokenId,
  type DesignFile,
  type TypographyToken,
  type Layer,
  type Typography,
} from "@draftroom/core";
import { Predicate } from "effect";
import { editedWeight, webFontFor, webFonts } from "./web-fonts.ts";
import { TokenControls } from "./token-controls.tsx";
import { session } from "./session.ts";
import { MetricInput, NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { shared, editLayers } from "./inspector-selection.ts";
import { FontMenu } from "./font-menu.tsx";
import { collectFileFamilies } from "./font-menu-model.ts";
import { useFontCapabilities } from "./font-inspector.ts";
import { TextDetailsPanel, UnderlineSection } from "./text-details.tsx";

const weightOptions = [
  { value: "100", weight: 100, label: "100 Thin" },
  { value: "200", weight: 200, label: "200 Extra light" },
  { value: "300", weight: 300, label: "300 Light" },
  { value: "400", weight: 400, label: "400 Regular" },
  { value: "500", weight: 500, label: "500 Medium" },
  { value: "600", weight: 600, label: "600 Semibold" },
  { value: "700", weight: 700, label: "700 Bold" },
  { value: "800", weight: 800, label: "800 Extra bold" },
  { value: "900", weight: 900, label: "900 Black" },
] as const;

const textAlignOptions: readonly Choice<Typography["align"]>[] = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
  { value: "justify", label: "Justify" },
];

const textTransformOptions: readonly Choice<Typography["transform"]>[] = [
  { value: "none", label: "None" },
  { value: "uppercase", label: "Uppercase" },
  { value: "lowercase", label: "Lowercase" },
  { value: "capitalize", label: "Capitalize" },
];

const textDecorationOptions: readonly Choice<Typography["decoration"]>[] = [
  { value: "none", label: "None" },
  { value: "underline", label: "Underline" },
  { value: "line-through", label: "Line-through" },
];

const textOverflowOptions: readonly Choice<Typography["overflow"]>[] = [
  { value: "visible", label: "Visible" },
  { value: "clip", label: "Clip" },
  { value: "ellipsis", label: "Ellipsis" },
  { value: "clamp", label: "Clamp" },
];

function TypeMetricInput({
  label,
  field,
  value,
  onCommit,
}: {
  label: "Line height" | "Letter spacing";
  field: "lineHeight" | "letterSpacing";
  value: string | undefined;
  onCommit: (next: string) => void;
}) {
  return (
    <label className="field type-field">
      <span>{label}</span>
      <input
        type="text"
        aria-label={label}
        key={value ?? "mixed"}
        title={value === undefined ? "Mixed" : undefined}
        placeholder={value === undefined ? "–" : undefined}
        defaultValue={value ?? ""}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.value.trim();

          if (!isTypeMetric(field, next)) {
            e.currentTarget.value = value ?? "";

            return;
          }

          e.currentTarget.value = next;

          if (next !== value) onCommit(next);
        }}
      />
    </label>
  );
}

function MaxLinesInput({
  value,
  onCommit,
}: {
  value: number | undefined;
  onCommit: (next: number) => void;
}) {
  return (
    <label className="field type-field">
      <span>Max lines</span>
      <input
        type="number"
        min={1}
        max={1000}
        step={1}
        aria-label="Max lines"
        key={value ?? "mixed"}
        title={value === undefined ? "Mixed" : undefined}
        placeholder={value === undefined ? "–" : undefined}
        defaultValue={value ?? ""}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.currentTarget.validity.badInput) {
            e.currentTarget.value = String(value ?? "");

            return;
          }

          const raw = e.currentTarget.value.trim();
          const next = Number(raw);

          if (raw === "" || !Number.isInteger(next) || next < 1 || next > 1000) {
            e.currentTarget.value = String(value ?? "");

            return;
          }

          e.currentTarget.value = String(next);

          if (next !== value) onCommit(next);
        }}
      />
    </label>
  );
}

type TypeValue = TypographyToken["value"];

function TypeFields({
  layers,
  value,
  change,
  size,
  fileFamilies,
  googleFontsEnabled,
  fallbackColor,
  tokens,
  activeTokenId,
  onSelectToken,
}: {
  layers?: readonly Layer[];
  value: TypeValue;
  change: (edit: (type: Typography) => Typography) => void;
  size: React.ReactNode;
  fileFamilies: readonly Typography["family"][];
  googleFontsEnabled: boolean;
  fallbackColor: string;
  tokens?: readonly TypographyToken[];
  activeTokenId?: TypographyTokenId;
  onSelectToken?: (id: TypographyTokenId) => void;
}) {
  const { typography } = value;
  const families = useContext(DesktopFonts);
  const capabilities = useFontCapabilities(typography.family, typography.italic === true);

  function read<T>(get: (type: Typography) => T) {
    return layers === undefined
      ? get(typography)
      : shared(layers, (item) => get(typographyOf(item)));
  }

  const isBold = read((type) => type.weight >= 700);
  const italic = read((type) => type.italic === true);
  const weight = String(typography.weight);

  const familyKey = webFontFor(typography.family);
  const face = familyKey === undefined ? undefined : webFonts[familyKey];

  const weightRange =
    read((type) => type.family) === undefined ? undefined : (face ?? capabilities.weightRange);

  const presets = weightOptions.filter(
    (option) =>
      weightRange === undefined ||
      (option.weight >= weightRange.min && option.weight <= weightRange.max),
  );

  const weights = presets.some((option) => option.value === weight)
    ? presets
    : [...presets, { label: weight, value: weight, weight: typography.weight }];

  function setWeight(next: number) {
    change((type) => ({ ...type, weight: next }));
  }

  return (
    <div className="fields type-fields">
      <FontMenu
        value={read((type) => type.family)}
        {...(tokens !== undefined && { tokens })}
        {...(activeTokenId !== undefined && { activeTokenId })}
        {...(onSelectToken !== undefined && { onSelectToken })}
        fileFamilies={fileFamilies}
        localFamilies={families}
        googleFontsEnabled={googleFontsEnabled}
        onChange={(family) =>
          change((type) => ({
            ...type,
            family,
            weight:
              webFontFor(family) === undefined ? type.weight : editedWeight(family, type.weight),
          }))
        }
      />
      <SelectField
        label="Font weight"
        value={read((type) => String(type.weight))}
        options={weights}
        onChange={(next) => {
          const picked = weights.find((option) => option.value === next);

          if (picked !== undefined) setWeight(picked.weight);
        }}
      />
      {size}
      {weightRange === undefined ? null : (
        <NumberField
          label="Variable weight"
          caption="Weight"
          integer
          min={weightRange.min}
          max={weightRange.max}
          value={read((type) => type.weight)}
          onCommit={setWeight}
        />
      )}
      <div className="type-emphasis">
        <button
          type="button"
          className="field"
          aria-pressed={isBold ?? "mixed"}
          onClick={() => setWeight(isBold === true ? 400 : 800)}
        >
          Bold
        </button>
        <button
          type="button"
          className="field"
          aria-pressed={italic ?? "mixed"}
          onClick={() => change((type) => ({ ...type, italic: italic !== true }))}
        >
          Italic
        </button>
      </div>
      <TypeMetricInput
        label="Line height"
        field="lineHeight"
        value={read((type) => type.lineHeight)}
        onCommit={(lineHeight) => change((type) => ({ ...type, lineHeight }))}
      />
      <TypeMetricInput
        label="Letter spacing"
        field="letterSpacing"
        value={read((type) => type.letterSpacing)}
        onCommit={(letterSpacing) => change((type) => ({ ...type, letterSpacing }))}
      />
      <SelectField
        label="Text align"
        value={read((type) => type.align)}
        options={textAlignOptions}
        onChange={(align) => change((type) => ({ ...type, align }))}
      />
      <SelectField
        label="Text transform"
        value={read((type) => type.transform)}
        options={textTransformOptions}
        onChange={(transform) => change((type) => ({ ...type, transform }))}
      />
      <SelectField
        label="Text decoration"
        value={read((type) => type.decoration)}
        options={textDecorationOptions}
        onChange={(decoration) => change((type) => ({ ...type, decoration }))}
      />
      <SelectField
        label="Text overflow"
        value={read((type) => type.overflow)}
        options={textOverflowOptions}
        onChange={(overflow) => change((type) => ({ ...type, overflow }))}
      />
      {(layers?.some((item) => typographyOf(item).overflow === "clamp") ??
      typography.overflow === "clamp") ? (
        <MaxLinesInput
          value={
            layers === undefined
              ? typography.lines
              : shared(
                  layers.filter((item) => typographyOf(item).overflow === "clamp"),
                  (item) => typographyOf(item).lines,
                )
          }
          onCommit={(lines) =>
            change((type) => (type.overflow === "clamp" ? { ...type, lines } : type))
          }
        />
      ) : null}
      {read((type) => type.family) !== undefined ? (
        <TextDetailsPanel
          read={read}
          typography={typography}
          fontSize={value.fontSize}
          capabilities={capabilities}
          change={change}
        />
      ) : null}
      <UnderlineSection
        read={read}
        typography={typography}
        fallbackColor={fallbackColor}
        change={change}
      />
    </div>
  );
}

/** Local edits detach just this layer. Token edits stage the same fields until Save. */
export function TypographyControls({
  layers,
  tokens,
  design,
  googleFontsEnabled,
}: {
  layers: readonly Layer[];
  tokens: readonly TypographyToken[];
  design: DesignFile;
  googleFontsEnabled: boolean;
}) {
  const layer = layers[0];

  if (!layer) return null;
  const content = shared(layers, (item) => item.text);
  const fileFamilies = collectFileFamilies(design);
  const fallbackColor = Predicate.isString(layer.fill) ? layer.fill : "#22222a";

  const fields = (
    <TypeFields
      layers={layers}
      value={typeStyleOf(layer)}
      change={(edit) =>
        editLayers(layers, (item) => {
          const before = typographyOf(item);
          const typography = edit(before);

          return typography === before ? {} : { typography, bold: typography.weight >= 700 };
        })
      }
      fileFamilies={fileFamilies}
      googleFontsEnabled={googleFontsEnabled}
      fallbackColor={fallbackColor}
      {...(layers.length === 1 && {
        tokens,
        onSelectToken: (id: TypographyTokenId) =>
          session.typographyToken({ kind: "bind", id, layerId: layer.id }),
      })}
      {...(layer.typographyToken !== undefined && { activeTokenId: layer.typographyToken })}
      size={<MetricInput field="fontSize" label="Size" layers={layers} />}
    />
  );

  return (
    <section>
      <h2>Typography</h2>
      <textarea
        aria-label="Text content"
        key={JSON.stringify([content])}
        placeholder={content === undefined ? "–" : undefined}
        title={content === undefined ? "Mixed" : undefined}
        defaultValue={content ?? ""}
        onBlur={(e) => {
          const text = e.currentTarget.value;

          if (text !== (content ?? "")) editLayers(layers, () => ({ text }));
        }}
      />
      {layers.length > 1 ? (
        fields
      ) : (
        <TokenControls<TypographyTokenId, TypeValue>
          key={JSON.stringify([layer.id, layer.typographyToken])}
          kind="typography"
          layerId={layer.id}
          binding={layer.typographyToken}
          tokens={tokens}
          identify={(id) => TypographyTokenId.make(id)}
          dispatch={session.typographyToken}
          renderFields={(value, change) => (
            <TypeFields
              value={value}
              change={(edit) => change({ ...value, typography: edit(value.typography) })}
              fileFamilies={fileFamilies}
              googleFontsEnabled={googleFontsEnabled}
              fallbackColor={fallbackColor}
              size={
                <NumberField
                  label="Token font size"
                  caption="Size"
                  value={value.fontSize}
                  min={1}
                  onCommit={(fontSize) => change({ ...value, fontSize })}
                />
              }
            />
          )}
        >
          {fields}
        </TokenControls>
      )}
    </section>
  );
}
