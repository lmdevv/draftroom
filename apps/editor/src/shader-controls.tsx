import { Minus, Pause, Play, Plus } from "lucide-react";
import {
  shaderIntensityBounds,
  shaderScaleBounds,
  shaderSeedBounds,
  shaderSpeedBounds,
  type ShaderFill,
} from "@draftroom/core";
import { NumberField } from "./inspector-fields.tsx";
import "./shader-controls.css";

const extraPalette = ["#38bdf8", "#f472b6", "#f59e0b", "#10b981"] as const;

function nextPaletteColor(colors: readonly string[]): string {
  const existing = new Set(colors.map((entry) => entry.toLowerCase()));

  return (
    extraPalette.find((candidate) => !existing.has(candidate)) ??
    extraPalette[colors.length % extraPalette.length] ??
    "#38bdf8"
  );
}

/** Inspector controls for procedural shader and texture parameters, one undo step per commit. */
export function ShaderControls({
  shader,
  apply,
}: {
  shader: ShaderFill;
  apply: (next: ShaderFill) => void;
}) {
  const { colors } = shader;

  function setColor(index: number, color: string) {
    apply({
      ...shader,
      colors: colors.map((entry, i) => (i === index ? color : entry)),
    });
  }

  return (
    <div className="shader-editor fields">
      <button
        type="button"
        className="shader-pause"
        aria-label="Pause animation"
        aria-pressed={shader.paused}
        title={shader.paused ? "Resume animation" : "Pause animation"}
        onClick={() => apply({ ...shader, paused: !shader.paused })}
      >
        {shader.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        <span>{shader.paused ? "Animation paused" : "Pause animation"}</span>
      </button>
      <NumberField
        label="Shader scale"
        caption="Scale"
        min={shaderScaleBounds.minimum}
        max={shaderScaleBounds.maximum}
        value={shader.scale}
        onCommit={(scale) => apply({ ...shader, scale })}
      />
      <NumberField
        label="Shader intensity"
        caption="Intensity"
        min={shaderIntensityBounds.minimum}
        max={shaderIntensityBounds.maximum}
        value={shader.intensity}
        onCommit={(intensity) => apply({ ...shader, intensity })}
      />
      <NumberField
        label="Shader seed"
        caption="Seed"
        min={shaderSeedBounds.minimum}
        max={shaderSeedBounds.maximum}
        integer
        value={shader.seed}
        onCommit={(seed) => apply({ ...shader, seed })}
      />
      <NumberField
        label="Shader speed"
        caption="Speed"
        min={shaderSpeedBounds.minimum}
        max={shaderSpeedBounds.maximum}
        value={shader.speed}
        onCommit={(speed) => apply({ ...shader, speed })}
      />
      <div className="fill-head shader-colors-head">
        <h3>Colors</h3>
        <button
          type="button"
          className="fill-toggle"
          title="Add shader color"
          aria-label="Add shader color"
          disabled={colors.length >= 4}
          onClick={() => apply({ ...shader, colors: [...colors, nextPaletteColor(colors)] })}
        >
          <Plus aria-hidden="true" />
        </button>
      </div>
      {colors.map((hex, index) => {
        const number = String(index + 1);

        return (
          <div className="shader-color-row" key={index}>
            <label className="field">
              <input
                type="color"
                aria-label={"Shader color " + number}
                title={hex}
                value={hex}
                onChange={(event) => setColor(index, event.currentTarget.value)}
              />
              <span>{hex.slice(1).toUpperCase()}</span>
            </label>
            <button
              type="button"
              className="fill-toggle"
              title="Remove shader color"
              aria-label={"Remove shader color " + number}
              disabled={colors.length <= 2}
              onClick={() => apply({ ...shader, colors: colors.toSpliced(index, 1) })}
            >
              <Minus aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
