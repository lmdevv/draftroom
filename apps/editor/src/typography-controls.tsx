import "./typography.css";
import { isTypeMetric, typographyOf, type Layer, type Typography } from "@draftroom/core";
import { MetricInput, SelectField, update, type Choice } from "./inspector-fields.tsx";

const familyOptions: readonly Choice<Typography["family"]>[] = [
  { value: "Inter Variable", label: "Inter" },
  { value: "system-ui", label: "System UI" },
  { value: "serif", label: "Serif" },
  { value: "sans-serif", label: "Sans-serif" },
  { value: "monospace", label: "Monospace" },
];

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

/** Controls the complete text layer. Truncation never alters the source text. */
export function TypographyControls({ layer }: { layer: Layer }) {
  const typography = typographyOf(layer);
  const isBold = typography.weight >= 700;
  const weight = String(typography.weight);

  const weights = weightOptions.some((option) => option.value === weight)
    ? weightOptions
    : [...weightOptions, { label: weight, value: weight, weight: typography.weight }];

  function change(next: Typography) {
    update(layer.id, { typography: next });
  }

  function setWeight(next: number) {
    update(layer.id, {
      bold: next >= 700,
      typography: { ...typography, weight: next },
    });
  }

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
      <div className="fields">
        <SelectField
          label="Font family"
          value={typography.family}
          options={familyOptions}
          onChange={(family) => change({ ...typography, family })}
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
        <MetricInput field="fontSize" label="Size" layer={layer} />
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
      </div>
    </section>
  );
}
