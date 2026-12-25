import { Minus, Pause, Play, Plus } from "lucide-react";
import {
  shaderDefinition,
  shaderScaleBounds,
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

/** Inspector controls for shader parameters, one undo step per commit. */
export function ShaderControls({
  shader,
  apply,
}: {
  shader: ShaderFill;
  apply: (next: ShaderFill) => void;
}) {
  const def = shaderDefinition(shader.kind);
  const colors = shader.colors;
  const colorLimits = def.colors;

  function setColor(index: number, color: string) {
    if (colors === undefined) return;

    apply({
      ...shader,
      colors: colors.map((entry, i) => (i === index ? color : entry)),
    });
  }

  return (
    <div className="shader-editor fields">
      {def.animated ? (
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
      ) : null}
      <NumberField
        label="Shader scale"
        caption="Scale"
        min={shaderScaleBounds.minimum}
        max={shaderScaleBounds.maximum}
        value={shader.scale ?? 1}
        onCommit={(scale) => apply({ ...shader, scale })}
      />
      {def.animated ? (
        <NumberField
          label="Shader speed"
          caption="Speed"
          min={shaderSpeedBounds.minimum}
          max={shaderSpeedBounds.maximum}
          value={shader.speed}
          onCommit={(speed) => apply({ ...shader, speed })}
        />
      ) : null}
      {colorLimits !== undefined && colors !== undefined ? (
        <>
          <div className="fill-head shader-colors-head">
            <h3>Colors</h3>
            <button
              type="button"
              className="fill-toggle"
              title="Add shader color"
              aria-label="Add shader color"
              disabled={colors.length >= colorLimits.max}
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
                    value={hex.slice(0, 7)}
                    onChange={(event) => setColor(index, event.currentTarget.value)}
                  />
                  <span>{hex.slice(1).toUpperCase()}</span>
                </label>
                <button
                  type="button"
                  className="fill-toggle"
                  title="Remove shader color"
                  aria-label={"Remove shader color " + number}
                  disabled={colors.length <= colorLimits.min}
                  onClick={() => apply({ ...shader, colors: colors.toSpliced(index, 1) })}
                >
                  <Minus aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </>
      ) : null}
    </div>
  );
}
