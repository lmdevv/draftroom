import { useEffect, useRef, useState } from "react";
import { Effect, Predicate } from "effect";
import { ArrowDown, ArrowUp, ImagePlus, Minus, Pause, Play, Plus, Trash2 } from "lucide-react";
import {
  applyShaderPreset,
  shaderDefinition,
  shaderFitModes,
  shaderFrameBounds,
  shaderOffsetBounds,
  shaderRotationBounds,
  shaderScaleBounds,
  shaderSpeedBounds,
  type ShaderFill,
  type ShaderFit,
  type ShaderParamDef,
  type ShaderParamValue,
} from "@draftroom/core";
import { ColorSwatchButton } from "./color-panel.tsx";
import { imageTypes, readImage } from "./import-image.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { onShaderAssetReady, shaderImageError } from "./shader-gl.ts";
import "./shader-controls.css";

const extraPalette = ["#38bdf8", "#f472b6", "#f59e0b", "#10b981", "#a855f7", "#ef4444"] as const;

const fitOptions: readonly Choice<ShaderFit>[] = shaderFitModes.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

function nextPaletteColor(colors: readonly string[]): string {
  const existing = new Set(colors.map((entry) => entry.toLowerCase()));

  return (
    extraPalette.find((candidate) => !existing.has(candidate)) ??
    extraPalette[colors.length % extraPalette.length] ??
    "#38bdf8"
  );
}

function swapColorOrder(colors: readonly string[], from: number, to: number): string[] {
  const next = [...colors];
  const moved = next[from];

  if (moved === undefined || to < 0 || to >= next.length) return next;
  next.splice(from, 1);
  next.splice(to, 0, moved);

  return next;
}

function isTransparentHex(hex: string): boolean {
  return hex.length === 9 && hex.slice(7).toLowerCase() === "00";
}

function matchingPresetName(shader: ShaderFill): string {
  const def = shaderDefinition(shader.kind);

  for (const preset of def.presets) {
    const candidate = applyShaderPreset(shader, preset.name);

    const sameColors =
      candidate.colors === undefined
        ? shader.colors === undefined
        : shader.colors !== undefined &&
          candidate.colors.length === shader.colors.length &&
          candidate.colors.every(
            (entry, idx) => entry.toLowerCase() === shader.colors?.[idx]?.toLowerCase(),
          );

    if (!sameColors) continue;

    const sameParams = def.params.every(
      (param) => candidate.params[param.key] === shader.params[param.key],
    );

    if (sameParams) return preset.name;
  }

  return "__custom__";
}

/**
 * Registry-driven parameter inspector for any shader fill.
 * Generates preset, playback, image, reorderable color, parameter, and transform controls
 * directly from `shaderDefinition(shader.kind)` with one undo step per committed edit.
 */
export function ShaderControls({
  slot,
  shader,
  preview,
  apply,
}: {
  /** The fill that holds the shader, for the color picker. */
  readonly slot: { readonly id: string; readonly others: unknown };
  readonly shader: ShaderFill;
  readonly preview?: (next: ShaderFill) => void;
  readonly apply: (next: ShaderFill, mergeKey?: string) => void;
}) {
  const def = shaderDefinition(shader.kind);
  const colors = shader.colors;
  const colorLimits = def.colors;
  const imageInput = useRef<HTMLInputElement>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [, setAssetVersion] = useState(0);

  useEffect(() => onShaderAssetReady(() => setAssetVersion((count) => count + 1)), []);

  const displayedImageError = imageError ?? shaderImageError(shader) ?? null;

  const activePreset = matchingPresetName(shader);

  const presetOptions: readonly Choice<string>[] = [
    ...(activePreset === "__custom__" ? [{ value: "__custom__", label: "Custom" }] : []),
    ...def.presets.map((preset) => ({
      value: preset.name,
      label: preset.name,
    })),
  ];

  function setParam(key: string, value: ShaderParamValue, mergeKey?: string) {
    apply(
      {
        ...shader,
        params: { ...shader.params, [key]: value },
      },
      mergeKey,
    );
  }

  function previewParam(key: string, value: ShaderParamValue) {
    preview?.({
      ...shader,
      params: { ...shader.params, [key]: value },
    });
  }

  function setColor(index: number, color: string, mergeKey?: string) {
    if (colors === undefined) return;

    apply(
      {
        ...shader,
        colors: colors.map((entry, i) => (i === index ? color : entry)),
      },
      mergeKey,
    );
  }

  function previewColor(index: number, color: string) {
    if (colors === undefined) return;

    preview?.({
      ...shader,
      colors: colors.map((entry, i) => (i === index ? color : entry)),
    });
  }

  function reorderColor(from: number, to: number) {
    if (colors === undefined || from === to) return;

    apply({
      ...shader,
      colors: swapColorOrder(colors, from, to),
    });
  }

  function loadShaderImage(file: File) {
    setImageError(null);

    Effect.runFork(
      readImage(file).pipe(
        Effect.match({
          onSuccess: (loaded) => {
            apply({ ...shader, image: loaded.src });
          },
          onFailure: (error) => {
            setImageError(error.reason);
          },
        }),
      ),
    );
  }

  function renderParam(param: ShaderParamDef) {
    const raw = shader.params[param.key];
    const ariaLabel = "Shader " + param.label.toLowerCase();

    switch (param.type) {
      case "number":
      case "integer": {
        const current = Predicate.isNumber(raw) ? raw : param.default;

        return (
          <NumberField
            key={param.key}
            label={ariaLabel}
            caption={param.label}
            min={param.min}
            max={param.max}
            integer={param.type === "integer"}
            value={current}
            onCommit={(next) => setParam(param.key, next)}
          />
        );
      }

      case "boolean": {
        const checked = Predicate.isBoolean(raw) ? raw : param.default;

        return (
          <label key={param.key} className="canvas-option shader-toggle">
            <input
              type="checkbox"
              aria-label={ariaLabel}
              checked={checked}
              onChange={(event) => setParam(param.key, event.currentTarget.checked)}
            />
            {param.label}
          </label>
        );
      }

      case "color": {
        const hex = Predicate.isString(raw) ? raw : param.default;
        const transparent = isTransparentHex(hex);
        const rgb = hex.slice(0, 7);

        return (
          <div key={param.key} className="shader-param-color">
            <div className="field">
              <ColorSwatchButton
                ariaLabel={ariaLabel}
                title={hex}
                target={{
                  id: [slot.id, shader.kind, param.key].join(":"),
                  label: ariaLabel,
                  value: rgb,
                  hexOnly: true,
                  place: { others: slot.others, settings: null },
                  onPreview: ({ color }) => {
                    if (color !== undefined) previewParam(param.key, color);
                  },
                  onCommit: ({ color }, mergeKey) => {
                    if (color !== undefined) setParam(param.key, color, mergeKey);
                  },
                }}
              />
              <span>{param.label}</span>
            </div>
            {param.key === "colorBack" ? (
              <button
                type="button"
                className="shader-alpha-toggle"
                aria-label={"Toggle " + param.label.toLowerCase() + " transparency"}
                aria-pressed={transparent}
                title={transparent ? "Make opaque" : "Make transparent"}
                onClick={() => setParam(param.key, transparent ? rgb : rgb + "00")}
              >
                {transparent ? "Clear" : "Solid"}
              </button>
            ) : null}
          </div>
        );
      }

      case "enum": {
        const current = Predicate.isString(raw) ? raw : param.default;

        const choices: readonly Choice<string>[] = param.options.map((option) => ({
          value: option.value,
          label: option.label,
        }));

        return (
          <div key={param.key} className="shader-full">
            <SelectField
              label={ariaLabel}
              value={current}
              options={choices}
              onChange={(next) => setParam(param.key, next)}
            />
          </div>
        );
      }
    }

    return param satisfies never;
  }

  const defaultFit: ShaderFit =
    def.image !== "none" && def.imageProcessor === undefined
      ? "cover"
      : def.sizingMode === "object"
        ? "contain"
        : "none";

  return (
    <div className="shader-editor fields">
      {presetOptions.length > 0 ? (
        <div className="shader-full">
          <SelectField
            label="Shader preset"
            value={activePreset}
            options={presetOptions}
            onChange={(name) => {
              if (name !== "__custom__") apply(applyShaderPreset(shader, name));
            }}
          />
        </div>
      ) : null}
      {def.animated ? (
        <>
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
            label="Shader speed"
            caption="Speed"
            min={shaderSpeedBounds.minimum}
            max={shaderSpeedBounds.maximum}
            value={shader.speed}
            onCommit={(speed) => apply({ ...shader, speed })}
          />
          <NumberField
            label="Shader frame"
            caption="Frame ms"
            min={shaderFrameBounds.minimum}
            max={shaderFrameBounds.maximum}
            integer
            value={shader.frame ?? 0}
            onCommit={(frame) => apply({ ...shader, frame })}
          />
        </>
      ) : null}
      {def.image !== "none" ? (
        <div className="shader-image-box">
          <input
            ref={imageInput}
            type="file"
            hidden
            accept={imageTypes}
            aria-label="Shader image file"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";

              if (file !== undefined) loadShaderImage(file);
            }}
          />
          {shader.image !== undefined ? (
            <img src={shader.image} alt="" className="shader-image-thumb" />
          ) : null}
          <div className="shader-image-actions">
            <button
              type="button"
              aria-label={
                shader.image !== undefined ? "Replace shader image" : "Upload shader image"
              }
              onClick={() => imageInput.current?.click()}
            >
              <ImagePlus aria-hidden="true" />
              {shader.image !== undefined ? "Replace image" : "Upload image"}
            </button>
            {shader.image !== undefined ? (
              <button
                type="button"
                aria-label="Clear shader image"
                onClick={() => {
                  setImageError(null);
                  const { image: _removed, ...rest } = shader;
                  apply(rest);
                }}
              >
                <Trash2 aria-hidden="true" />
                Clear
              </button>
            ) : (
              <span className="shader-image-note">
                {def.image === "required" ? "Using sample image" : "Optional image mask"}
              </span>
            )}
            {displayedImageError !== null ? <span role="alert">{displayedImageError}</span> : null}
          </div>
        </div>
      ) : null}
      {colorLimits !== undefined && colors !== undefined ? (
        <>
          <div className="fill-head shader-colors-head">
            <h3>Colors</h3>
            <span className="shader-colors-count">
              {colors.length}/{colorLimits.max}
            </span>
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
              <div
                className="shader-color-row"
                key={index}
                draggable={colors.length > 1}
                onDragStart={() => setDragIndex(index)}
                onDragOver={(event) => {
                  if (dragIndex !== null && dragIndex !== index) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();

                  if (dragIndex !== null && dragIndex !== index) reorderColor(dragIndex, index);
                  setDragIndex(null);
                }}
                onDragEnd={() => setDragIndex(null)}
              >
                <div className="field">
                  <ColorSwatchButton
                    ariaLabel={"Shader color " + number}
                    title={hex}
                    target={{
                      id: [slot.id, shader.kind, "color", number].join(":"),
                      label: "Shader color " + number,
                      value: hex.slice(0, 7),
                      hexOnly: true,
                      place: { others: [slot.others, colors.toSpliced(index, 1)], settings: null },
                      onPreview: ({ color }) => {
                        if (color !== undefined) previewColor(index, color);
                      },
                      onCommit: ({ color }, mergeKey) => {
                        if (color !== undefined) setColor(index, color, mergeKey);
                      },
                    }}
                  />
                  <span>{hex.slice(1).toUpperCase()}</span>
                </div>
                <button
                  type="button"
                  className="fill-toggle"
                  title="Move color up"
                  aria-label={"Move shader color " + number + " up"}
                  disabled={index === 0}
                  onClick={() => reorderColor(index, index - 1)}
                >
                  <ArrowUp aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="fill-toggle"
                  title="Move color down"
                  aria-label={"Move shader color " + number + " down"}
                  disabled={index === colors.length - 1}
                  onClick={() => reorderColor(index, index + 1)}
                >
                  <ArrowDown aria-hidden="true" />
                </button>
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
      <h3 className="shader-subhead">Parameters</h3>
      {def.params.map(renderParam)}
      <h3 className="shader-subhead">Transform</h3>
      <NumberField
        label="Shader scale"
        caption="Scale"
        min={shaderScaleBounds.minimum}
        max={shaderScaleBounds.maximum}
        value={shader.scale ?? 1}
        onCommit={(scale) => apply({ ...shader, scale })}
      />
      <NumberField
        label="Shader rotation"
        caption="Rotate °"
        min={shaderRotationBounds.minimum}
        max={shaderRotationBounds.maximum}
        value={shader.rotation ?? 0}
        onCommit={(rotation) => apply({ ...shader, rotation })}
      />
      <NumberField
        label="Shader offset X"
        caption="Offset X"
        min={shaderOffsetBounds.minimum}
        max={shaderOffsetBounds.maximum}
        value={shader.offsetX ?? 0}
        onCommit={(offsetX) => apply({ ...shader, offsetX })}
      />
      <NumberField
        label="Shader offset Y"
        caption="Offset Y"
        min={shaderOffsetBounds.minimum}
        max={shaderOffsetBounds.maximum}
        value={shader.offsetY ?? 0}
        onCommit={(offsetY) => apply({ ...shader, offsetY })}
      />
      <div className="shader-full">
        <SelectField
          label="Shader fit"
          value={shader.fit ?? defaultFit}
          options={fitOptions}
          onChange={(fit) => apply({ ...shader, fit })}
        />
      </div>
    </div>
  );
}
