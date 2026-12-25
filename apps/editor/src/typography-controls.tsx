import { useContext } from "react";
import { DesktopFonts } from "./desktop-bridge.ts";
import "./typography.css";
import {
  isTypeMetric,
  typeStyleOf,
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
import { MetricInput, NumberField, SelectField, update, type Choice } from "./inspector-fields.tsx";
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
  value: string;
  onCommit: (next: string) => void;
}) {
  return (
    <label className="field type-field">
      <span>{label}</span>
      <input
        type="text"
        aria-label={label}
        key={value}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.value.trim();

          if (!isTypeMetric(field, next)) {
            e.currentTarget.value = value;

            return;
          }

          e.currentTarget.value = next;

          if (next !== value) onCommit(next);
        }}
      />
    </label>
  );
}

function MaxLinesInput({ value, onCommit }: { value: number; onCommit: (next: number) => void }) {
  return (
    <label className="field type-field">
      <span>Max lines</span>
      <input
        type="number"
        min={1}
        max={1000}
        step={1}
        aria-label="Max lines"
        key={value}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.currentTarget.validity.badInput) {
            e.currentTarget.value = String(value);

            return;
          }

          const raw = e.currentTarget.value.trim();
          const next = Number(raw);

          if (raw === "" || !Number.isInteger(next) || next < 1 || next > 1000) {
            e.currentTarget.value = String(value);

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
  value: TypeValue;
  change: (next: Typography) => void;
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
  const isBold = typography.weight >= 700;
  const weight = String(typography.weight);

  const familyKey = webFontFor(typography.family);
  const face = familyKey === undefined ? undefined : webFonts[familyKey];
  const weightRange = face ?? capabilities.weightRange;

  const presets = weightOptions.filter(
    (option) =>
      weightRange === undefined ||
      (option.weight >= weightRange.min && option.weight <= weightRange.max),
  );

  const weights = presets.some((option) => option.value === weight)
    ? presets
    : [...presets, { label: weight, value: weight, weight: typography.weight }];

  function setWeight(next: number) {
    change({ ...typography, weight: next });
  }

  return (
    <div className="fields type-fields">
      <FontMenu
        value={typography.family}
        {...(tokens !== undefined && { tokens })}
        {...(activeTokenId !== undefined && { activeTokenId })}
        {...(onSelectToken !== undefined && { onSelectToken })}
        fileFamilies={fileFamilies}
        localFamilies={families}
        googleFontsEnabled={googleFontsEnabled}
        onChange={(family) =>
          change({
            ...typography,
            family,
            weight:
              webFontFor(family) === undefined
                ? typography.weight
                : editedWeight(family, typography.weight),
          })
        }
      />
      <SelectField
        label="Font weight"
        value={weight}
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
          value={typography.weight}
          onCommit={setWeight}
        />
      )}
      <div className="type-emphasis">
        <button
          type="button"
          className="field"
          aria-pressed={isBold}
          onClick={() => setWeight(isBold ? 400 : 800)}
        >
          Bold
        </button>
        <button
          type="button"
          className="field"
          aria-pressed={typography.italic === true}
          onClick={() => change({ ...typography, italic: typography.italic !== true })}
        >
          Italic
        </button>
      </div>
      <TypeMetricInput
        label="Line height"
        field="lineHeight"
        value={typography.lineHeight}
        onCommit={(lineHeight) => change({ ...typography, lineHeight })}
      />
      <TypeMetricInput
        label="Letter spacing"
        field="letterSpacing"
        value={typography.letterSpacing}
        onCommit={(letterSpacing) => change({ ...typography, letterSpacing })}
      />
      <SelectField
        label="Text align"
        value={typography.align}
        options={textAlignOptions}
        onChange={(align) => change({ ...typography, align })}
      />
      <SelectField
        label="Text transform"
        value={typography.transform}
        options={textTransformOptions}
        onChange={(transform) => change({ ...typography, transform })}
      />
      <SelectField
        label="Text decoration"
        value={typography.decoration}
        options={textDecorationOptions}
        onChange={(decoration) => change({ ...typography, decoration })}
      />
      <SelectField
        label="Text overflow"
        value={typography.overflow}
        options={textOverflowOptions}
        onChange={(overflow) => change({ ...typography, overflow })}
      />
      {typography.overflow === "clamp" ? (
        <MaxLinesInput
          value={typography.lines}
          onCommit={(lines) => change({ ...typography, lines })}
        />
      ) : null}
      <TextDetailsPanel
        typography={typography}
        fontSize={value.fontSize}
        capabilities={capabilities}
        onChange={change}
      />
      <UnderlineSection typography={typography} fallbackColor={fallbackColor} onChange={change} />
    </div>
  );
}

/** Local edits detach just this layer. Token edits stage the same fields until Save. */
export function TypographyControls({
  layer,
  tokens,
  design,
  googleFontsEnabled,
}: {
  layer: Layer;
  tokens: readonly TypographyToken[];
  design: DesignFile;
  googleFontsEnabled: boolean;
}) {
  const fileFamilies = collectFileFamilies(design);
  const fallbackColor = Predicate.isString(layer.fill) ? layer.fill : "#22222a";

  return (
    <section>
      <h2>Typography</h2>
      <textarea
        aria-label="Text content"
        key={layer.text}
        defaultValue={layer.text}
        onBlur={(e) => {
          const text = e.currentTarget.value;

          if (text !== layer.text) update(layer.id, { text });
        }}
      />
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
            change={(typography) => change({ ...value, typography })}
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
        <TypeFields
          value={typeStyleOf(layer)}
          change={(typography) => update(layer.id, { typography, bold: typography.weight >= 700 })}
          fileFamilies={fileFamilies}
          googleFontsEnabled={googleFontsEnabled}
          fallbackColor={fallbackColor}
          tokens={tokens}
          {...(layer.typographyToken !== undefined && { activeTokenId: layer.typographyToken })}
          onSelectToken={(id) => session.typographyToken({ kind: "bind", id, layerId: layer.id })}
          size={<MetricInput field="fontSize" label="Size" layer={layer} />}
        />
      </TokenControls>
    </section>
  );
}
