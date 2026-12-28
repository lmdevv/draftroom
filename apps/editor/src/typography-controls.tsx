import { useContext } from "react";
import { DesktopFonts } from "./desktop-bridge.ts";
import "./typography.css";
import {
  automaticLineHeight,
  isTypeMetric,
  typeStyleOf,
  typographyOf,
  TypographyTokenId,
  type Color,
  type DesignFile,
  type TypographyToken,
  type Layer,
  type Typography,
  mergeTypeStyle,
} from "@draftroom/core";
import { Predicate } from "effect";
import { editedWeight, webFontFor, webFonts } from "./web-fonts.ts";
import { TokenBindingSelect } from "./token-binding-select.tsx";
import { TokenControls } from "./token-controls.tsx";
import { session } from "./session.ts";
import { MetricInput, NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { colorPreview } from "./color-preview.ts";
import { shared, editLayers, editTypography, layerEdits } from "./inspector-selection.ts";
import { FontMenu } from "./font-menu.tsx";
import { collectFileFamilies } from "./font-menu-model.ts";
import { useFontCapabilities } from "./font-inspector.ts";
import { FormattingButton } from "./formatting-panel.tsx";
import { TextDetailsPanel, UnderlineSection, type TypeEdit } from "./text-details.tsx";
import { FillerTextButton, VerticalAlignControl } from "./text-layout-controls.tsx";
import { OverflowFields } from "./text-overflow-fields.tsx";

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

/** Automatic line height in pixels, or a word when the font sizes differ. */
function automaticHeight(fontSizes: readonly number[]): string {
  const size = shared(fontSizes, (item) => item);

  return size === undefined ? "Auto" : String(automaticLineHeight(size));
}

function TypeMetricInput({
  label,
  field,
  value,
  automatic,
  onCommit,
}: {
  label: "Line height" | "Letter spacing";
  field: "lineHeight" | "letterSpacing";
  value: string | undefined;
  /** Computed value shown while the field is empty, if it can be. */
  automatic?: string;
  onCommit: (next: string) => void;
}) {
  const shown = value === undefined || value === "auto" ? "" : value;

  return (
    <label className="field type-field">
      <span>{label}</span>
      <input
        type="text"
        aria-label={label}
        key={value ?? "mixed"}
        title={value === undefined ? "Mixed" : undefined}
        placeholder={value === undefined ? "–" : automatic}
        defaultValue={shown}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const typed = e.currentTarget.value.trim();

          // Leaving a mixed field empty changes nothing.
          if (typed === "" && value === undefined) return;
          const next = automatic !== undefined && typed === "" ? "auto" : typed;

          if (!isTypeMetric(field, next) && !(automatic !== undefined && next === "auto")) {
            e.currentTarget.value = shown;

            return;
          }

          e.currentTarget.value = next === "auto" ? "" : next;

          if (next !== value) onCommit(next);
        }}
      />
    </label>
  );
}

type TypeValue = TypographyToken["value"];

function TypeFields({
  layers,
  design,
  value,
  change,
  size,
  fileFamilies,
  googleFontsEnabled,
  fallbackColor,
  tokens,
  activeTokenId,
  onSelectToken,
  vertical,
}: {
  layers?: readonly Layer[];
  design?: DesignFile;
  value: TypeValue;
  change: (edit: TypeEdit, mergeKey?: string) => void;
  size: React.ReactNode;
  fileFamilies: readonly Typography["family"][];
  googleFontsEnabled: boolean;
  fallbackColor: Color;
  tokens?: readonly TypographyToken[];
  activeTokenId?: TypographyTokenId;
  onSelectToken?: (id: TypographyTokenId) => void;
  /** Vertical alignment of a layer. A token has none. */
  vertical?: React.ReactNode;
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
  const sharedFamily = read((type) => type.family);

  const presetRange = sharedFamily === undefined ? undefined : (face ?? capabilities.weightRange);

  const variableWeightRange =
    sharedFamily === undefined
      ? undefined
      : face !== undefined
        ? face.variable
          ? face
          : undefined
        : capabilities.weightRange;

  const presets = weightOptions.filter(
    (option) =>
      presetRange === undefined ||
      (option.weight >= presetRange.min && option.weight <= presetRange.max),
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
      {variableWeightRange === undefined ? null : (
        <NumberField
          label="Variable weight"
          caption="Weight"
          integer
          min={variableWeightRange.min}
          max={variableWeightRange.max}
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
        automatic={automaticHeight(layers?.map((item) => item.fontSize) ?? [value.fontSize])}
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
      {vertical}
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
      <OverflowFields
        label="Text overflow"
        types={layers?.map(typographyOf) ?? [typography]}
        change={change}
      />
      {read((type) => type.family) !== undefined ? (
        <TextDetailsPanel
          read={read}
          typography={typography}
          fontSize={value.fontSize}
          previewText={layers === undefined ? undefined : shared(layers, (item) => item.text)}
          capabilities={capabilities}
          change={change}
        />
      ) : null}
      <UnderlineSection
        read={read}
        typography={typography}
        fallbackColor={fallbackColor}
        {...(design !== undefined && { design })}
        {...(layers !== undefined && {
          layers,
          preview: (edit) =>
            colorPreview.setLayers(
              layerEdits(layers, (layer) => {
                const before = typographyOf(layer);
                const next = edit(before, inkOf(layer));

                return next === before ? {} : { typography: next };
              }),
            ),
        })}
        change={change}
      />
    </div>
  );
}

/** The color of a layer's text, or a neutral one when its fill is not a single color. */
function inkOf({ fill }: Layer): Color {
  return Predicate.isString(fill) ? fill : "#22222a";
}

/** Local edits detach just this layer. Token edits stage the same fields until Save. */
export function TypographyControls({
  layers,
  rendered,
  tokens,
  themeTokens,
  design,
  googleFontsEnabled,
}: {
  layers: readonly Layer[];
  /** Layers at their laid-out size. */
  /** The same layers at their rendered size. */
  rendered: readonly Layer[];
  tokens: readonly TypographyToken[];
  themeTokens?: DesignFile["themeTokens"];
  design: DesignFile;
  googleFontsEnabled: boolean;
}) {
  const layer = layers[0];

  if (!layer) return null;
  const content = shared(layers, (item) => item.text);
  const fileFamilies = collectFileFamilies(design);
  const fallbackColor = inkOf(layer);

  const fields = (
    <TypeFields
      layers={layers}
      design={design}
      value={typeStyleOf(layer)}
      change={(edit, mergeKey) =>
        editTypography(layers, (type, item) => edit(type, inkOf(item)), mergeKey)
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
      vertical={<VerticalAlignControl layers={layers} />}
    />
  );

  return (
    <section>
      <div className="fill-head">
        <h2>Typography</h2>
        <FormattingButton layer={layer} layers={layers} />
      </div>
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
      <FillerTextButton layers={rendered} />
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
          merge={mergeTypeStyle}
          renderFields={(value, change) => (
            <TypeFields
              value={value}
              change={(edit) =>
                change({ ...value, typography: edit(value.typography, fallbackColor) })
              }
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
          <TokenBindingSelect
            layerId={layer.id}
            property="fontFamily"
            label="Font family token"
            binding={layer.tokenBindings?.fontFamily}
            tokens={themeTokens}
          />
          <TokenBindingSelect
            layerId={layer.id}
            property="fontWeight"
            label="Font weight token"
            binding={layer.tokenBindings?.fontWeight}
            tokens={themeTokens}
          />
          <TokenBindingSelect
            layerId={layer.id}
            property="fontSize"
            label="Font size token"
            binding={layer.tokenBindings?.fontSize}
            tokens={themeTokens}
          />
          <TokenBindingSelect
            layerId={layer.id}
            property="lineHeight"
            label="Line height token"
            binding={layer.tokenBindings?.lineHeight}
            tokens={themeTokens}
          />
          <TokenBindingSelect
            layerId={layer.id}
            property="letterSpacing"
            label="Letter spacing token"
            binding={layer.tokenBindings?.letterSpacing}
            tokens={themeTokens}
          />
        </TokenControls>
      )}
    </section>
  );
}
