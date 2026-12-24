import { maxGuideCount, type Layer, type LayoutGuide } from "@draftroom/core";
import { Eye, EyeOff, Minus, Plus } from "lucide-react";
import { paddingBox } from "./geometry.ts";
import { NumberField, SelectField, update, type Choice } from "./inspector-fields.tsx";

export type GuideVisibility = {
  readonly shown: boolean;
  readonly setShown: (shown: boolean) => void;
};

const kinds: readonly Choice<LayoutGuide["kind"]>[] = [
  { value: "columns", label: "Columns" },
  { value: "rows", label: "Rows" },
  { value: "grid", label: "Grid" },
];

function changeKind(layer: Layer, kind: LayoutGuide["kind"], previous?: LayoutGuide): LayoutGuide {
  const { color, opacity, visible } = previous ?? {
    color: "#7550ed",
    opacity: 0.16,
    visible: true,
  };

  if (kind === "grid") return { kind, size: 16, color, opacity, visible };

  if (previous && previous.kind !== "grid") return { ...previous, kind };
  const area = paddingBox(layer);
  const span = kind === "columns" ? area.width : area.height;
  // Reserve at least half the span for tracks on narrow frames.
  const scale = Math.min(1, span / (2 * (2 * 16 + 3 * 12)));

  return {
    kind,
    count: 4,
    margin: 16 * scale,
    gap: 12 * scale,
    color,
    opacity,
    visible,
  };
}

/** Each guide set belongs to the frame. The master switch only changes the view. */
export function GuideControls({
  layer,
  visibility,
}: {
  layer: Layer;
  visibility: GuideVisibility;
}) {
  const guides = layer.layoutGuides ?? [];

  return (
    <section className="layout-guides">
      <div className="fill-head">
        <h2>Layout guides</h2>
        <button
          className="fill-toggle"
          title="Show layout guides (Shift+G)"
          aria-label="Show layout guides"
          aria-keyshortcuts="Shift+G"
          aria-pressed={visibility.shown}
          onClick={() => visibility.setShown(!visibility.shown)}
        >
          {visibility.shown ? <Eye /> : <EyeOff />}
        </button>
        <button
          className="fill-toggle"
          title="Add layout guide"
          aria-label="Add layout guide"
          onClick={() => {
            const kind =
              kinds.find((option) => !guides.some((guide) => guide.kind === option.value))?.value ??
              "columns";

            update(layer.id, { layoutGuides: [...guides, changeKind(layer, kind)] });
            visibility.setShown(true);
          }}
        >
          <Plus />
        </button>
      </div>
      {guides.map((guide, index) => {
        const save = (next: LayoutGuide) =>
          update(layer.id, { layoutGuides: guides.with(index, next) });

        const name = "Layout guide " + String(index + 1);

        return (
          <fieldset className="inspector-set" aria-label={name} key={name}>
            <div className="fill-head">
              <SelectField
                label="Type"
                options={kinds}
                value={guide.kind}
                onChange={(kind) => save(changeKind(layer, kind, guide))}
              />
              <button
                className="fill-toggle"
                aria-label="Show guide"
                title="Show guide"
                aria-pressed={guide.visible}
                onClick={() => save({ ...guide, visible: !guide.visible })}
              >
                {guide.visible ? <Eye /> : <EyeOff />}
              </button>
              <button
                className="fill-toggle"
                aria-label="Remove guide"
                title="Remove guide"
                onClick={() => update(layer.id, { layoutGuides: guides.toSpliced(index, 1) })}
              >
                <Minus />
              </button>
            </div>
            <div className="fields">
              {guide.kind === "grid" ? (
                <NumberField
                  label="Size"
                  min={1}
                  value={guide.size}
                  onCommit={(size) => save({ ...guide, size })}
                />
              ) : (
                <>
                  <NumberField
                    label="Count"
                    min={1}
                    max={maxGuideCount}
                    integer
                    value={guide.count}
                    onCommit={(count) => save({ ...guide, count })}
                  />
                  <NumberField
                    label="Gutter"
                    value={guide.gap}
                    onCommit={(gap) => save({ ...guide, gap })}
                  />
                  <NumberField
                    label="Margin"
                    value={guide.margin}
                    onCommit={(margin) => save({ ...guide, margin })}
                  />
                </>
              )}
              <NumberField
                label="Tint %"
                max={100}
                value={guide.opacity * 100}
                onCommit={(percent) => save({ ...guide, opacity: percent / 100 })}
              />
              <label className="field guide-color">
                <span style={{ background: guide.color }} />
                <input
                  aria-label="Guide hex"
                  key={guide.color}
                  defaultValue={guide.color}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") event.currentTarget.value = guide.color;

                    if (event.key === "Escape" || event.key === "Enter") event.currentTarget.blur();
                  }}
                  onBlur={(event) => {
                    const input = event.currentTarget;
                    const color = "#" + input.value.replace(/^#/, "").toLowerCase();

                    if (!/^#[\da-f]{6}$/.test(color) || color === guide.color)
                      input.value = guide.color;
                    else save({ ...guide, color });
                  }}
                />
              </label>
            </div>
          </fieldset>
        );
      })}
    </section>
  );
}
