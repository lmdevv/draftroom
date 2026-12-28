import { canStyleLayer, ColorTokenId, type Layer, type LayerId } from "@draftroom/core";
import { useState, type ReactElement } from "react";
import { paintPatch } from "./fill-stack.ts";
import { session } from "./session.ts";

/** Rank five-bit RGB buckets by visible coverage, retaining their average color. */
export function imageColors(pixels: Uint8ClampedArray): readonly string[] {
  const groups = new Map<number, { r: number; g: number; b: number; weight: number }>();

  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3] ?? 0;

    if (a < 16) continue;
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    const id = (r >> 3) * 1024 + (g >> 3) * 32 + (b >> 3);
    const group = groups.get(id) ?? { r: 0, g: 0, b: 0, weight: 0 };
    group.r += r * a;
    group.g += g * a;
    group.b += b * a;
    group.weight += a;
    groups.set(id, group);
  }

  const swatches: number[][] = [];

  for (const { r, g, b, weight } of Array.from(groups.values()).toSorted(
    (first, second) => second.weight - first.weight,
  )) {
    const rgb = [r, g, b].map((component) => Math.round(component / weight));

    if (
      swatches.some((other) =>
        rgb.every((value, index) => Math.abs(value - (other[index] ?? 0)) < 26),
      )
    )
      continue;
    swatches.push(rgb);

    if (swatches.length === 8) break;
  }

  return swatches.map(
    (rgb) => "#" + rgb.map((value) => value.toString(16).padStart(2, "0")).join(""),
  );
}

/** Keep the palette open while the user selects another destination on the canvas. */
export function ImageColors({
  colors,
  layer,
  index,
  svgGroups,
}: {
  readonly colors: readonly string[];
  readonly layer: Layer | undefined;
  readonly index: number;
  readonly svgGroups?: ReadonlySet<LayerId>;
}): ReactElement {
  const [color, setColor] = useState(colors[0] ?? "");
  const [message, setMessage] = useState("");

  function save() {
    const name = "Image " + color;

    const problem = session.colorToken({
      kind: "define",
      id: ColorTokenId.make(crypto.randomUUID()),
      name,
      value: color,
    });

    setMessage(problem ?? "Saved to theme colors");
  }

  function apply() {
    if (!layer) return;
    session.dispatch({
      kind: "change",
      edits: new Map([[layer.id, paintPatch(layer, index, { fill: color, fillEnabled: true })]]),
    });
    setMessage("Fill updated");
  }

  return (
    <>
      <div className="art-swatches">
        {colors.map((value) => (
          <button
            key={value}
            type="button"
            title={value}
            aria-pressed={value === color}
            aria-label={value}
            style={{ background: value }}
            onClick={() => {
              setColor(value);
              setMessage("");
            }}
          />
        ))}
      </div>
      <div className="art-row">
        <code>{color}</code>
        <button type="button" onClick={apply} disabled={!layer || !canStyleLayer(layer, svgGroups)}>
          Apply to fill
        </button>
        <button type="button" onClick={save}>
          Save theme color
        </button>
      </div>
      <output>{message || "Select a layer to change its fill. Colors stay on this device."}</output>
    </>
  );
}
