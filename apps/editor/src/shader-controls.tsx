import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Effect, Predicate } from "effect";
import { Eye, EyeOff, ImagePlus, Minus, Pause, Pipette, Play, Plus, Trash2 } from "lucide-react";
import {
  applyShaderPreset,
  clearShaderImage,
  isClearedShaderImage,
  isShaderFill,
  legacyShaderDefaultFit,
  orderedFills,
  setShaderColorSlot,
  shaderColorSlotValue,
  shaderDefinition,
  shaderFrameBounds,
  shaderImageSrc,
  shaderRotationBounds,
  withShaderColor,
  withShaderColorToken,
  type ColorToken,
  type ColorTokenId,
  type DesignFile,
  type Layer,
  type LayerId,
  type ShaderColorParam,
  type ShaderFill,
  type ShaderFit,
  type ShaderKind,
  type ShaderParamDef,
  type ShaderParamValue,
} from "@draftroom/core";
import { FillRows } from "./fill-rows.tsx";
import { paintPatch } from "./fill-stack.ts";
import { imageTypes, readImage } from "./import-image.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { colorPreview } from "./color-preview.ts";
import { editLayers, layerEdits, shared } from "./inspector-selection.ts";
import { styleCommands, styleKeys, type StyleAction } from "./layer-transfer.ts";
import { ReplaceMixed } from "./mixed-controls.tsx";
import { ShaderColorRow } from "./shader-color-row.tsx";
import {
  shaderColorTarget,
  useShaderColorTargets,
  type PaintSlot,
  type ShaderEditing,
  type UpdateShaders,
} from "./shader-color-target.ts";
import { joinShaderHex, splitShaderHex } from "./shader-hex.ts";
import {
  shaderPanelSpecs,
  type ShaderCollapsibleSection,
  type ShaderColorSection,
  type ShaderTransformField,
} from "./shader-panel-spec.ts";
import {
  editSeenShaders,
  frontColorSlot,
  seenShaders,
  takePalette,
  takesPalette,
  type SeenShader,
} from "./shader-palette.ts";
import { onShaderAssetReady, shaderImageError } from "./shader-gl.ts";
import { ShaderSliderField } from "./shader-slider.tsx";
import { session } from "./session.ts";
import "./segments.css";
import "./shader-controls.css";

const extraPalette = ["#38bdf8", "#f472b6", "#f59e0b", "#10b981", "#a855f7", "#ef4444"] as const;

const emptyColorTokens: readonly ColorToken[] = [];

const fitChoices: readonly Choice<ShaderFit>[] = [
  { value: "contain", label: "Contain" },
  { value: "cover", label: "Cover" },
  { value: "none", label: "None" },
];

/** Return the shared ShaderKind when every selected surface's top fill is a shader of the same kind. */
export function topShaderKind(
  surfaces: readonly Layer[],
  paintIndex: number,
): ShaderKind | undefined {
  if (surfaces.length === 0 || paintIndex !== 0) return undefined;
  let kind: ShaderKind | undefined;

  for (const layer of surfaces) {
    const top = orderedFills(layer)[0]?.fill;

    if (top === undefined || !isShaderFill(top)) return undefined;

    if (kind === undefined) kind = top.kind;
    else if (kind !== top.kind) return undefined;
  }

  return kind;
}

function nextPaletteColor(colors: readonly string[]): string {
  const existing = new Set(colors.map((entry) => entry.toLowerCase()));

  return (
    extraPalette.find((candidate) => !existing.has(candidate)) ??
    extraPalette[colors.length % extraPalette.length] ??
    "#38bdf8"
  );
}

function isTransparentHex(hex: string): boolean {
  return hex.length === 9 && hex.slice(7).toLowerCase() === "00";
}

function remapTokensOnSwap(
  tokens: ShaderFill["colorTokens"],
  from: number,
  to: number,
): ShaderFill["colorTokens"] {
  if (tokens === undefined) return undefined;
  const next: Record<string, ColorTokenId> = {};

  for (const [slot, id] of Object.entries(tokens)) {
    const match = /^colors\.(\d+)$/.exec(slot);

    if (match === null) {
      next[slot] = id;
      continue;
    }

    const idx = Number(match[1]);
    let mapped = idx;

    if (idx === from) mapped = to;
    else if (from < to && idx > from && idx <= to) mapped = idx - 1;
    else if (to < from && idx >= to && idx < from) mapped = idx + 1;

    next["colors." + String(mapped)] = id;
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

function remapTokensOnRemove(
  tokens: ShaderFill["colorTokens"],
  removed: number,
): ShaderFill["colorTokens"] {
  if (tokens === undefined) return undefined;
  const next: Record<string, ColorTokenId> = {};

  for (const [slot, id] of Object.entries(tokens)) {
    const match = /^colors\.(\d+)$/.exec(slot);

    if (match === null) {
      next[slot] = id;
      continue;
    }

    const idx = Number(match[1]);

    if (idx === removed) continue;
    next["colors." + String(idx > removed ? idx - 1 : idx)] = id;
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

function reorderShaderColors(shader: ShaderFill, from: number, to: number): ShaderFill {
  if (shader.colors === undefined || from === to) return shader;
  const moved = shader.colors[from];

  if (moved === undefined || to < 0 || to >= shader.colors.length) return shader;
  const colors = [...shader.colors];
  colors.splice(from, 1);
  colors.splice(to, 0, moved);
  const colorTokens = remapTokensOnSwap(shader.colorTokens, from, to);

  if (colorTokens === undefined) {
    const { colorTokens: _removed, ...rest } = shader;

    return { ...rest, colors };
  }

  return { ...shader, colors, colorTokens };
}

function removeShaderColor(shader: ShaderFill, index: number): ShaderFill {
  if (shader.colors === undefined) return shader;
  const colors = shader.colors.toSpliced(index, 1);
  const colorTokens = remapTokensOnRemove(shader.colorTokens, index);

  if (colorTokens === undefined) {
    const { colorTokens: _removed, ...rest } = shader;

    return { ...rest, colors };
  }

  return { ...shader, colors, colorTokens };
}

function effectiveFit(shader: ShaderFill): ShaderFit {
  return shader.fit ?? legacyShaderDefaultFit(shader.kind);
}

function matchingPresetName(shader: ShaderFill): string | null {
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

    if (def.animated && candidate.speed !== shader.speed) continue;

    if ((shader.scale ?? 1) !== (candidate.scale ?? 1)) continue;

    if ((shader.rotation ?? 0) !== (candidate.rotation ?? 0)) continue;

    if ((shader.offsetX ?? 0) !== (candidate.offsetX ?? 0)) continue;

    if ((shader.offsetY ?? 0) !== (candidate.offsetY ?? 0)) continue;

    if (effectiveFit(shader) !== effectiveFit(candidate)) continue;

    const sameParams = def.params.every((param) => {
      const a = candidate.params[param.key];
      const b = shader.params[param.key];

      return Predicate.isString(a) && Predicate.isString(b)
        ? a.toLowerCase() === b.toLowerCase()
        : a === b;
    });

    if (sameParams) return preset.name;
  }

  return null;
}

function useImageDimensions(
  src: string | undefined,
): { width: number; height: number } | undefined {
  const [dims, setDims] = useState<{ src: string; width: number; height: number } | undefined>();

  useEffect(() => {
    if (src === undefined) return undefined;
    let active = true;
    const img = new Image();
    img.addEventListener(
      "load",
      () => {
        if (active && img.naturalWidth > 0 && img.naturalHeight > 0) {
          setDims({ src, width: img.naturalWidth, height: img.naturalHeight });
        }
      },
      { once: true },
    );
    img.src = src;

    return () => {
      active = false;
    };
  }, [src]);

  return src !== undefined && dims?.src === src
    ? { width: dims.width, height: dims.height }
    : undefined;
}

/** The commands of one color row, for every selected shader. */
function colorEdits(
  slot: string,
  updateShaders: UpdateShaders,
  layers: readonly Layer[],
  index: number,
) {
  return {
    onCommit: (hex: string) => updateShaders((shader) => withShaderColor(shader, slot, hex)),
    onCommitOpacity: (percent: number) =>
      updateShaders((shader) => {
        const current = shaderColorSlotValue(shader, slot);

        return current === undefined
          ? shader
          : withShaderColor(shader, slot, joinShaderHex(current, percent));
      }),
    onBindToken: (tokenId: ColorTokenId | null, resolvedRgb?: string) =>
      updateShaders((shader) => {
        const updated =
          tokenId !== null && resolvedRgb !== undefined
            ? setShaderColorSlot(shader, slot, resolvedRgb)
            : shader;

        return withShaderColorToken(updated, slot, tokenId);
      }),
    onCreateToken: (id: ColorTokenId, name: string, rgb: string) =>
      session.createAndLinkColorToken({
        id,
        name,
        value: rgb,
        edits: (tokenId) =>
          layerEdits(layers, (item) => {
            const fill = orderedFills(item)[index]?.fill;

            if (fill === undefined || !isShaderFill(fill)) return {};

            return paintPatch(item, index, {
              fill: withShaderColorToken(setShaderColorSlot(fill, slot, rgb), slot, tokenId),
              fillEnabled: true,
            });
          }),
      }),
  };
}

/** Give a shader the color list of another one, with its token links. */
function withColorsOf(shader: ShaderFill, source: ShaderFill): ShaderFill {
  if (source.colors === undefined) return shader;
  let next: ShaderFill = { ...shader, colors: source.colors };

  for (const slot of Object.keys(shader.colorTokens ?? {}))
    if (slot.startsWith("colors.")) next = withShaderColorToken(next, slot, null);

  for (const [slot, id] of Object.entries(source.colorTokens ?? {}))
    if (slot.startsWith("colors.")) next = withShaderColorToken(next, slot, id);

  return next;
}

/** Whether a color section holds the color that the dropper changes. */
function hasFrontColor(section: ShaderColorSection, shader: ShaderFill): boolean {
  const slot = frontColorSlot(shader);

  if (slot === undefined) return false;

  if (section.kind === "list") return true;

  return section.kind === "group" ? section.keys.includes(slot) : section.key === slot;
}

function DropperButton({ sample }: { readonly sample: () => void }): ReactElement {
  const label = "Pick shader colors from the canvas";

  return (
    <button type="button" className="fill-toggle" aria-label={label} title={label} onClick={sample}>
      <Pipette aria-hidden="true" />
    </button>
  );
}

type SectionsProps = {
  readonly editing: ShaderEditing;
  readonly layers: readonly Layer[];
  readonly paintIndex: number;
  readonly design?: DesignFile;
  readonly colorTokens: readonly ColorToken[];
  /** The shaders as they are now, for changes that take a while. */
  readonly seen: () => readonly SeenShader[];
  readonly standaloneSections: boolean;
  readonly sample: () => void;
  readonly firstLayerName?: string;
};

function SectionShell({
  standalone,
  className,
  children,
}: {
  readonly standalone: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}): ReactElement {
  if (standalone) {
    return <section className={className}>{children}</section>;
  }

  return (
    <div className={"shader-inline-section" + (className !== undefined ? " " + className : "")}>
      {children}
    </div>
  );
}

const withParam = (key: string, value: ShaderParamValue) => (shader: ShaderFill) => ({
  ...shader,
  params: { ...shader.params, [key]: value },
});

function ShaderSections({
  editing,
  layers,
  paintIndex,
  design,
  colorTokens,
  seen,
  standaloneSections,
  sample,
  firstLayerName,
}: SectionsProps): ReactElement | null {
  const { shaders, update: updateShaders, preview: previewShaders } = editing;
  const listTarget = useShaderColorTargets(editing);
  const imageInput = useRef<HTMLInputElement>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  /** Sections that stay open at zero. This lasts as long as the same layers stay selected. */
  const [keptOpen, setKeptOpen] = useState<ReadonlySet<string>>(() => new Set());
  const imageLoads = useRef(0);
  const [, setAssetVersion] = useState(0);

  useEffect(() => onShaderAssetReady(() => setAssetVersion((count) => count + 1)), []);

  const sharedImage = shared(shaders, (item) => shaderImageSrc(item.image));

  const anyImage = shaders
    .map((item) => shaderImageSrc(item.image))
    .find((src) => src !== undefined);

  const anyCleared = shaders.some((item) => isClearedShaderImage(item.image));
  const imageDims = useImageDimensions(anyImage);

  const displayedImageError =
    imageError ??
    shaders.map((item) => shaderImageError(item)).find((msg) => msg !== undefined) ??
    null;

  const first = shaders[0];

  if (first === undefined) return null;
  const lead = first;
  const def = shaderDefinition(lead.kind);
  const spec = shaderPanelSpecs[lead.kind];

  const paramsByKey = new Map<string, ShaderParamDef>(
    def.params.map((param) => [param.key, param]),
  );

  const segmentedSet = new Set(spec.segmentedParams ?? []);

  const activePreset = shared(shaders, matchingPresetName);
  const sharedPaused = shared(shaders, (item) => item.paused);
  const sharedSpeed = shared(shaders, (item) => item.speed);
  const sharedScale = shared(shaders, (item) => item.scale ?? 1);
  const sharedRotation = shared(shaders, (item) => item.rotation ?? 0);
  const sharedOffsetX = shared(shaders, (item) => item.offsetX ?? 0);
  const sharedOffsetY = shared(shaders, (item) => item.offsetY ?? 0);
  const sharedFit = shared(shaders, effectiveFit);
  const sharedFrame = shared(shaders, (item) => item.frame ?? 0);

  function keepOpen(id: string, open: boolean) {
    setKeptOpen((previous) => {
      const next = new Set(previous);

      if (open) next.add(id);
      else next.delete(id);

      return next;
    });
  }

  function setParam(key: string, value: ShaderParamValue) {
    for (const block of spec.blocks)
      if (block.type === "collapsible" && block.section.params.includes(key))
        keepOpen(block.section.id, true);

    updateShaders(withParam(key, value));
  }

  /** Save and preview one slider. */
  const slides = (change: (value: number) => (shader: ShaderFill) => ShaderFill) => ({
    onCommit: (value: number) => updateShaders(change(value)),
    onPreview: (value: number | null) => previewShaders(value === null ? null : change(value)),
  });

  function setParams(entries: Readonly<Record<string, ShaderParamValue>>) {
    updateShaders((shader) => ({
      ...shader,
      params: { ...shader.params, ...entries },
    }));
  }

  function loadShaderImage(file: File) {
    setImageError(null);
    const targets = seen();
    const load = ++imageLoads.current;

    Effect.runFork(
      readImage(file).pipe(
        Effect.match({
          onSuccess: ({ src }) => {
            // Another picture that was chosen or removed meanwhile is the newer wish.
            if (load !== imageLoads.current) return;
            editSeenShaders(targets, (current, before) =>
              current.image === before.image ? { ...current, image: src } : current,
            );
          },
          onFailure: (error) => {
            if (load === imageLoads.current) setImageError(error.reason);
          },
        }),
      ),
    );
  }

  function handleExtractColors() {
    if (anyImage === undefined) return;
    setImageError(null);

    takePalette(seen(), anyImage, (current, before) => current.image === before.image).catch(() =>
      setImageError("Could not read the colors of this picture"),
    );
  }

  function renderParamControl(key: string): ReactElement | null {
    const param = paramsByKey.get(key);

    if (param === undefined) return null;
    const ariaLabel = "Shader " + param.label.toLowerCase();

    switch (param.type) {
      case "number":
      case "integer": {
        const value = shared(shaders, (item) => {
          const raw = item.params[param.key];

          return Predicate.isNumber(raw) ? raw : param.default;
        });

        const neutral = param.min < 0 && param.max > 0 ? 0 : param.default;

        return (
          <ShaderSliderField
            key={param.key}
            label={param.label}
            ariaLabel={ariaLabel}
            unit={param.unit}
            min={param.min}
            max={param.max}
            step={param.step}
            integer={param.type === "integer"}
            neutral={neutral}
            value={value}
            onCommit={(next) => setParam(param.key, next)}
            onPreview={(next) => previewShaders(next === null ? null : withParam(param.key, next))}
          />
        );
      }

      case "boolean": {
        const value = shared(shaders, (item) => {
          const raw = item.params[param.key];

          return Predicate.isBoolean(raw) ? raw : param.default;
        });

        return (
          <div key={param.key} className="shader-control-block">
            <div className="shader-slider-head">
              <span>{param.label}</span>
            </div>
            <fieldset className="segments" aria-label={ariaLabel}>
              <button
                type="button"
                aria-pressed={value === false}
                onClick={() => setParam(param.key, false)}
              >
                Off
              </button>
              <button
                type="button"
                aria-pressed={value === true}
                onClick={() => setParam(param.key, true)}
              >
                On
              </button>
            </fieldset>
          </div>
        );
      }

      case "enum": {
        const value = shared(shaders, (item) => {
          const raw = item.params[param.key];

          return Predicate.isString(raw) ? raw : param.default;
        });

        if (segmentedSet.has(param.key)) {
          return (
            <div key={param.key} className="shader-control-block">
              <div className="shader-slider-head">
                <span>{param.label}</span>
              </div>
              <fieldset className="segments" aria-label={ariaLabel}>
                {param.options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={value === option.value}
                    onClick={() => setParam(param.key, option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </fieldset>
            </div>
          );
        }

        const choices: readonly Choice<string>[] = param.options.map((option) => ({
          value: option.value,
          label: option.label,
        }));

        return (
          <div key={param.key} className="shader-control-block">
            <SelectField
              label={param.label}
              value={value}
              options={choices}
              onChange={(next) => setParam(param.key, next)}
            />
          </div>
        );
      }

      case "color":
        return null;
    }

    return param satisfies never;
  }

  function renderCollapsible(section: ShaderCollapsibleSection): ReactElement {
    const open = keptOpen.has(section.id) || shaders.some((item) => section.isOpen(item.params));

    return (
      <SectionShell key={section.id} standalone={standaloneSections} className="shader-section">
        <div className="fill-head">
          <h2>{section.title}</h2>
          {open ? (
            <button
              type="button"
              className="fill-toggle"
              aria-label={"Remove " + section.title.toLowerCase()}
              title={"Remove " + section.title.toLowerCase()}
              onClick={() => {
                keepOpen(section.id, false);
                setParams(section.closeValues);
              }}
            >
              <Minus aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="fill-toggle"
              aria-label={"Add " + section.title.toLowerCase()}
              title={"Add " + section.title.toLowerCase()}
              onClick={() => {
                if (section.zeroOnOpen === true) keepOpen(section.id, true);
                setParams(section.openValues);
              }}
            >
              <Plus aria-hidden="true" />
            </button>
          )}
        </div>
        {open ? <div className="shader-stack">{section.params.map(renderParamControl)}</div> : null}
      </SectionShell>
    );
  }

  function renderTransformField(field: ShaderTransformField): ReactElement {
    switch (field) {
      case "rotation":
        return (
          <ShaderSliderField
            key="rotation"
            label="Rotation"
            ariaLabel="Shader rotation"
            unit="degrees"
            min={shaderRotationBounds.minimum}
            max={shaderRotationBounds.maximum}
            step={1}
            neutral={0}
            value={sharedRotation}
            {...slides((rotation) => (shader) => ({ ...shader, rotation }))}
          />
        );
      case "offsetX":
        return (
          <ShaderSliderField
            key="offsetX"
            label="Offset X"
            ariaLabel="Shader offset x"
            unit="percent"
            min={-1}
            max={1}
            step={0.01}
            neutral={0}
            value={sharedOffsetX}
            {...slides((offsetX) => (shader) => ({ ...shader, offsetX }))}
          />
        );
      case "offsetY":
        return (
          <ShaderSliderField
            key="offsetY"
            label="Offset Y"
            ariaLabel="Shader offset y"
            unit="percent"
            min={-1}
            max={1}
            step={0.01}
            neutral={0}
            value={sharedOffsetY}
            {...slides((offsetY) => (shader) => ({ ...shader, offsetY }))}
          />
        );
    }

    return field satisfies never;
  }

  function renderMoreTransformDetails(
    extraFields: readonly ShaderTransformField[],
    summaryLabel: string,
  ): ReactElement | null {
    const showFitInMore = spec.media?.hasFit !== true;
    const showScaleInMore = !spec.showScaleInParameters;

    if (extraFields.length === 0 && !showFitInMore && !showScaleInMore) return null;

    return (
      <details className="shader-more-transform">
        <summary>{summaryLabel}</summary>
        <div className="shader-stack">
          {showScaleInMore ? (
            <ShaderSliderField
              label="Scale"
              ariaLabel="Shader scale"
              unit="percent"
              min={def.scaleRange.min}
              max={def.scaleRange.max}
              step={def.scaleRange.step}
              neutral={1}
              value={sharedScale}
              {...slides((scale) => (shader) => ({ ...shader, scale }))}
            />
          ) : null}
          {extraFields.map(renderTransformField)}
          {showFitInMore ? (
            <div className="shader-control-block">
              <div className="shader-slider-head">
                <span>Fit</span>
              </div>
              <fieldset className="segments" aria-label="Shader fit">
                {fitChoices.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={sharedFit === option.value}
                    onClick={() => updateShaders((shader) => ({ ...shader, fit: option.value }))}
                  >
                    {option.label}
                  </button>
                ))}
              </fieldset>
            </div>
          ) : null}
        </div>
      </details>
    );
  }

  function renderTransformBlock(fields: readonly ShaderTransformField[]): ReactElement {
    const shown = new Set<ShaderTransformField>(fields);

    const extraFields = (["rotation", "offsetX", "offsetY"] as const).filter(
      (entry) => !shown.has(entry),
    );

    return (
      <SectionShell key="transform" standalone={standaloneSections} className="shader-section">
        <div className="fill-head">
          <h2>Transform</h2>
        </div>
        <div className="shader-stack">
          {fields.map(renderTransformField)}
          {def.animated ? (
            <NumberField
              label="Shader frame"
              caption="Frame ms"
              min={shaderFrameBounds.minimum}
              max={shaderFrameBounds.maximum}
              integer
              value={sharedFrame}
              onCommit={(frame) => updateShaders((shader) => ({ ...shader, frame }))}
            />
          ) : null}
          {renderMoreTransformDetails(extraFields, "More transform")}
        </div>
      </SectionShell>
    );
  }

  function renderColorParam(key: string): ReactElement | null {
    const param = paramsByKey.get(key);

    if (param === undefined || param.type !== "color") return null;
    const boundTokenId = shared(shaders, (item) => item.colorTokens?.[key]);

    const boundTokenMixed =
      boundTokenId === undefined && shaders.some((item) => item.colorTokens?.[key] !== undefined);

    return (
      <ShaderColorRow
        key={key}
        ariaLabel={"Shader " + param.label.toLowerCase()}
        target={shaderColorTarget(editing, key, "Shader " + param.label.toLowerCase())}
        value={shared(shaders, (item) => {
          const raw = item.params[key];

          return Predicate.isString(raw) ? raw : param.default;
        })}
        boundTokenId={boundTokenId}
        boundTokenMixed={boundTokenMixed}
        colorTokens={colorTokens}
        {...(design !== undefined && { design })}
        {...colorEdits(key, updateShaders, layers, paintIndex)}
      />
    );
  }

  function renderColorSection(section: ShaderColorSection): ReactElement | null {
    if (section.kind === "list") {
      const colorLimits = def.colors;

      if (colorLimits === undefined) return null;
      const sharedCount = shared(shaders, (item) => item.colors?.length);

      return (
        <SectionShell
          key={"colors-list-" + section.title}
          standalone={standaloneSections}
          className="shader-section"
        >
          <div className="fill-head">
            <h2>{section.title}</h2>
            <DropperButton sample={sample} />
            <button
              type="button"
              className="fill-toggle"
              title="Add shader color"
              aria-label="Add shader color"
              disabled={sharedCount !== undefined && sharedCount >= colorLimits.max}
              onClick={() =>
                updateShaders((shader) => {
                  const list = shader.colors ?? [...colorLimits.default];

                  if (list.length >= colorLimits.max) return shader;

                  return { ...shader, colors: [...list, nextPaletteColor(list)] };
                })
              }
            >
              <Plus aria-hidden="true" />
            </button>
          </div>
          {sharedCount === undefined ? (
            <ReplaceMixed
              name="colors"
              source={firstLayerName ?? def.label}
              replace={() => updateShaders((shader) => withColorsOf(shader, lead))}
            />
          ) : (
            <div className="shader-color-list">
              {Array.from({ length: sharedCount }, (_, displayIdx) => {
                // Paper lists Foreground colors from top (last index) down to index 0.
                const realIdx = sharedCount - 1 - displayIdx;
                const number = String(displayIdx + 1);
                const slot = "colors." + String(realIdx);
                const value = shared(shaders, (item) => item.colors?.[realIdx]);
                const boundTokenId = shared(shaders, (item) => item.colorTokens?.[slot]);

                return (
                  <div
                    key={displayIdx}
                    className="shader-color-drag"
                    draggable={sharedCount > 1}
                    onDragStart={() => setDragIndex(realIdx)}
                    onDragOver={(event) => {
                      if (dragIndex !== null && dragIndex !== realIdx) event.preventDefault();
                    }}
                    onDrop={(event) => {
                      event.preventDefault();

                      if (dragIndex !== null && dragIndex !== realIdx) {
                        const from = dragIndex;
                        updateShaders((shader) => reorderShaderColors(shader, from, realIdx));
                      }

                      setDragIndex(null);
                    }}
                    onDragEnd={() => setDragIndex(null)}
                  >
                    <ShaderColorRow
                      ariaLabel={"Shader color " + number}
                      target={listTarget(slot, "Shader color " + number)}
                      value={value}
                      boundTokenId={boundTokenId}
                      boundTokenMixed={
                        boundTokenId === undefined &&
                        shaders.some((item) => item.colorTokens?.[slot] !== undefined)
                      }
                      colorTokens={colorTokens}
                      {...(design !== undefined && { design })}
                      {...colorEdits(slot, updateShaders, layers, paintIndex)}
                      onMoveUp={() =>
                        updateShaders((shader) => reorderShaderColors(shader, realIdx, realIdx + 1))
                      }
                      onMoveDown={() =>
                        updateShaders((shader) => reorderShaderColors(shader, realIdx, realIdx - 1))
                      }
                      moveUpLabel={"Move shader color " + number + " up"}
                      moveDownLabel={"Move shader color " + number + " down"}
                      moveUpDisabled={displayIdx === 0}
                      moveDownDisabled={displayIdx === sharedCount - 1}
                      onRemove={() => updateShaders((shader) => removeShaderColor(shader, realIdx))}
                      removeLabel={"Remove shader color " + number}
                      removeDisabled={sharedCount <= colorLimits.min}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </SectionShell>
      );
    }

    if (section.kind === "group") {
      return (
        <SectionShell
          key={"colors-group-" + section.title}
          standalone={standaloneSections}
          className="shader-section"
        >
          <div className="fill-head">
            <h2>{section.title}</h2>
            {hasFrontColor(section, lead) ? <DropperButton sample={sample} /> : null}
          </div>
          <div className="shader-color-list">{section.keys.map(renderColorParam)}</div>
        </SectionShell>
      );
    }

    const param = paramsByKey.get(section.key);

    if (param === undefined || param.type !== "color") return null;
    const colorParam: ShaderColorParam = param;

    const value = shared(shaders, (item) => {
      const raw = item.params[colorParam.key];

      return Predicate.isString(raw) ? raw : colorParam.default;
    });

    const boundTokenId = shared(shaders, (item) => item.colorTokens?.[colorParam.key]);

    const allTransparent = shaders.every((item) => {
      const raw = item.params[colorParam.key];

      return Predicate.isString(raw) && isTransparentHex(raw);
    });

    const open = section.optional !== true || !allTransparent;

    return (
      <SectionShell
        key={"color-single-" + section.key}
        standalone={standaloneSections}
        className="shader-section"
      >
        <div className="fill-head">
          <h2>{section.title}</h2>
          {open && hasFrontColor(section, lead) ? <DropperButton sample={sample} /> : null}
          {section.optional === true ? (
            open ? (
              <button
                type="button"
                className="fill-toggle"
                aria-label={"Remove " + section.title.toLowerCase() + " color"}
                title={"Remove " + section.title.toLowerCase() + " color"}
                onClick={() =>
                  updateShaders((shader) => {
                    const current = shader.params[colorParam.key];
                    const rgb = Predicate.isString(current) ? current.slice(0, 7) : "#ffffff";

                    return withShaderColorToken(
                      { ...shader, params: { ...shader.params, [colorParam.key]: rgb + "00" } },
                      colorParam.key,
                      null,
                    );
                  })
                }
              >
                <Minus aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className="fill-toggle"
                aria-label={"Add " + section.title.toLowerCase() + " color"}
                title={"Add " + section.title.toLowerCase() + " color"}
                onClick={() => {
                  const restored = isTransparentHex(colorParam.default)
                    ? "#ffffff"
                    : colorParam.default;

                  updateShaders((shader) => withShaderColor(shader, colorParam.key, restored));
                }}
              >
                <Plus aria-hidden="true" />
              </button>
            )
          ) : null}
        </div>
        {open ? (
          <ShaderColorRow
            ariaLabel={"Shader " + section.title.toLowerCase()}
            target={shaderColorTarget(
              editing,
              colorParam.key,
              "Shader " + section.title.toLowerCase(),
            )}
            value={value}
            boundTokenId={boundTokenId}
            boundTokenMixed={
              boundTokenId === undefined &&
              shaders.some((item) => item.colorTokens?.[colorParam.key] !== undefined)
            }
            colorTokens={colorTokens}
            {...(design !== undefined && { design })}
            {...colorEdits(colorParam.key, updateShaders, layers, paintIndex)}
          />
        ) : null}
        {section.last === undefined ? null : renderColorParam(section.last)}
      </SectionShell>
    );
  }

  const hasTransformBlock = spec.blocks.some((block) => block.type === "transform");
  const speedRange = def.speedRange ?? { min: 0, max: 5, step: 0.01 };

  return (
    <>
      <SectionShell standalone={standaloneSections} className="shader-section">
        <div className="fill-head">
          <h2>Presets</h2>
        </div>
        <fieldset className="shader-preset-grid" aria-label="Shader presets">
          {def.presets.map((preset) => (
            <button
              key={preset.name}
              type="button"
              className="shader-preset-btn"
              aria-pressed={activePreset === preset.name}
              onClick={() => updateShaders((shader) => applyShaderPreset(shader, preset.name))}
            >
              {preset.name}
            </button>
          ))}
        </fieldset>
      </SectionShell>

      {spec.media !== undefined ? (
        <SectionShell standalone={standaloneSections} className="shader-section">
          <div className="fill-head">
            <h2>{spec.media.kind === "image" ? "Image" : "Shape"}</h2>
            {spec.media.kind === "image" && anyImage !== undefined && takesPalette(lead.kind) ? (
              <button
                type="button"
                className="fill-toggle"
                aria-label="Extract colors from image"
                title="Take shader colors from image"
                onClick={handleExtractColors}
              >
                <Pipette aria-hidden="true" />
              </button>
            ) : null}
            {anyImage !== undefined ? (
              <button
                type="button"
                className="fill-toggle"
                aria-label="Clear shader image"
                title="Clear shader image"
                onClick={() => {
                  setImageError(null);
                  updateShaders(clearShaderImage);
                }}
              >
                <Trash2 aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <div className="shader-stack">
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
            {spec.media.maskParam !== undefined ? renderParamControl(spec.media.maskParam) : null}
            <div className="shader-image-box">
              {anyImage !== undefined ? (
                <img src={anyImage} alt="" className="shader-image-thumb" />
              ) : null}
              <div className="shader-image-meta">
                {anyImage !== undefined ? (
                  <>
                    <span className="shader-image-name">
                      {sharedImage === undefined ? "Mixed images" : "Image"}
                    </span>
                    {imageDims !== undefined ? (
                      <span className="shader-image-dims">
                        {imageDims.width} × {imageDims.height}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="shader-image-note">
                    {spec.media.kind === "image"
                      ? anyCleared || def.image !== "required"
                        ? "No image"
                        : "Sample image"
                      : "Optional image mask"}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="shader-image-edit"
                aria-label={anyImage !== undefined ? "Replace shader image" : "Upload shader image"}
                onClick={() => imageInput.current?.click()}
              >
                <ImagePlus aria-hidden="true" />
                {spec.media.kind === "shape" && anyImage === undefined ? "Choose file" : "Edit"}
              </button>
              {displayedImageError !== null ? (
                <span className="shader-image-error" role="alert">
                  {displayedImageError}
                </span>
              ) : null}
            </div>
            {spec.media.hasFit === true ? (
              <div className="shader-control-block">
                <div className="shader-slider-head">
                  <span>Fit</span>
                </div>
                <fieldset className="segments" aria-label="Shader fit">
                  {fitChoices.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={sharedFit === option.value}
                      onClick={() => updateShaders((shader) => ({ ...shader, fit: option.value }))}
                    >
                      {option.label}
                    </button>
                  ))}
                </fieldset>
              </div>
            ) : null}
            {spec.media.params?.map(renderParamControl)}
          </div>
        </SectionShell>
      ) : null}

      <SectionShell standalone={standaloneSections} className="shader-section">
        <div className="fill-head">
          <h2>Parameters</h2>
          {def.animated ? (
            <button
              type="button"
              className="fill-toggle"
              aria-label="Pause animation"
              aria-pressed={sharedPaused ?? "mixed"}
              title={sharedPaused === true ? "Resume animation" : "Pause animation"}
              onClick={() =>
                updateShaders((shader) => ({
                  ...shader,
                  paused: sharedPaused !== true,
                }))
              }
            >
              {sharedPaused === true ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            </button>
          ) : null}
        </div>
        <div className="shader-stack">
          {def.animated ? (
            <ShaderSliderField
              label="Speed"
              ariaLabel="Shader speed"
              unit="percent"
              min={speedRange.min}
              max={speedRange.max}
              step={speedRange.step}
              neutral={speedRange.min < 0 ? 0 : 1}
              value={sharedSpeed}
              {...slides((speed) => (shader) => ({ ...shader, speed }))}
            />
          ) : null}
          {spec.showScaleInParameters ? (
            <ShaderSliderField
              label="Scale"
              ariaLabel="Shader scale"
              unit="percent"
              min={def.scaleRange.min}
              max={def.scaleRange.max}
              step={def.scaleRange.step}
              neutral={1}
              value={sharedScale}
              {...slides((scale) => (shader) => ({ ...shader, scale }))}
            />
          ) : null}
          {spec.parameterOrder.map(renderParamControl)}
          {!hasTransformBlock && def.animated ? (
            <NumberField
              label="Shader frame"
              caption="Frame ms"
              min={shaderFrameBounds.minimum}
              max={shaderFrameBounds.maximum}
              integer
              value={sharedFrame}
              onCommit={(frame) => updateShaders((shader) => ({ ...shader, frame }))}
            />
          ) : null}
          {!hasTransformBlock
            ? renderMoreTransformDetails(["rotation", "offsetX", "offsetY"], "Transform")
            : null}
        </div>
      </SectionShell>

      {spec.blocks.map((block) => {
        switch (block.type) {
          case "collapsible":
            return renderCollapsible(block.section);
          case "group":
            return (
              <SectionShell
                key={block.id}
                standalone={standaloneSections}
                className="shader-section"
              >
                <div className="fill-head">
                  <h2>{block.title}</h2>
                </div>
                <div className="shader-stack">{block.params.map(renderParamControl)}</div>
              </SectionShell>
            );
          case "transform":
            return renderTransformBlock(block.fields);
          case "colors":
            return renderColorSection(block.section);
        }

        return block satisfies never;
      })}
    </>
  );
}

type ShaderInspectorProps = {
  /** The top fill, for the color picker. */
  readonly slot: PaintSlot;
  readonly surfaces: readonly Layer[];
  readonly layer: Layer;
  readonly stacked: boolean;
  readonly common: boolean;
  readonly text: boolean;
  readonly fillEnabled: boolean | undefined;
  readonly fillOpacity: number | undefined;
  readonly design?: DesignFile;
  readonly colorTokens: readonly ColorToken[];
  readonly fillChoices: readonly Choice<string>[];
  readonly onChangeFillType: (kind: string) => void;
  readonly onToggleFill: () => void;
  readonly onAddFill: () => void;
  readonly onCommitFillOpacity: (opacity: number) => void;
  readonly fillOpacityToken: ReactNode;
  readonly paintIndex: number;
  readonly fillIds?: readonly string[];
  readonly onMoveFill?: (from: number, to: number) => void;
  readonly selectPaint: (index: number, id?: string) => void;
  readonly sample: () => void;
  readonly styles: (action: StyleAction) => void;
  readonly singleSelection: boolean;
};

/** Edit the shaders that some layers have at one place in their fills. */
function shaderEditing(
  slot: PaintSlot,
  layers: readonly Layer[],
  index: number,
  shaders: readonly ShaderFill[],
): ShaderEditing {
  const edit = (change: (shader: ShaderFill, layer: LayerId) => ShaderFill) => (item: Layer) => {
    const fill = orderedFills(item)[index]?.fill;

    return fill === undefined || !isShaderFill(fill)
      ? {}
      : paintPatch(item, index, { fill: change(fill, item.id), fillEnabled: true });
  };

  return {
    slot,
    shaders,
    layers: layers.map((item) => item.id),
    update: (change, merge) => editLayers(layers, edit(change), merge),
    preview: (change) => {
      if (change === null) colorPreview.clear();
      else colorPreview.setLayers(layerEdits(layers, edit(change)));
    },
  };
}

/**
 * Full Paper-ordered inspector for layers whose top fill is a shader:
 * Presets, Image/Shape, Parameters, shader sub-sections, Transform, Color sections,
 * then Fill (background color, fill type switcher, fill stack, opacity, style actions).
 */
export function ShaderInspector({
  slot,
  surfaces,
  layer,
  stacked,
  common,
  text,
  fillEnabled,
  fillOpacity,
  design,
  colorTokens,
  fillChoices,
  onChangeFillType,
  onToggleFill,
  onAddFill,
  onCommitFillOpacity,
  fillOpacityToken,
  paintIndex,
  fillIds,
  onMoveFill,
  selectPaint,
  sample,
  styles,
  singleSelection,
}: ShaderInspectorProps): ReactElement | null {
  const shaders: ShaderFill[] = [];

  for (const item of surfaces) {
    const top = orderedFills(item)[0]?.fill;

    if (top === undefined || !isShaderFill(top)) return null;
    shaders.push(top);
  }

  const first = shaders[0];

  if (first === undefined) return null;
  const def = shaderDefinition(first.kind);

  const backParam = def.params.find(
    (param): param is ShaderColorParam => param.type === "color" && param.key === "colorBack",
  );

  const editing = shaderEditing(slot, surfaces, 0, shaders);
  const updateShaders = editing.update;

  const backValue =
    backParam === undefined
      ? undefined
      : shared(shaders, (item) => {
          const raw = item.params.colorBack;

          return Predicate.isString(raw) ? raw : backParam.default;
        });

  const backTokenId =
    backParam === undefined ? undefined : shared(shaders, (item) => item.colorTokens?.colorBack);

  const backCleared =
    backParam !== undefined &&
    shaders.every((item) => {
      const raw = item.params.colorBack;

      return Predicate.isString(raw) && isTransparentHex(raw);
    });

  return (
    <>
      <ShaderSections
        key={[first.kind, ...surfaces.map((item) => item.id)].join(" ")}
        editing={editing}
        layers={surfaces}
        paintIndex={0}
        {...(design !== undefined && { design })}
        colorTokens={colorTokens}
        seen={() => seenShaders(surfaces, 0)}
        standaloneSections
        sample={sample}
        firstLayerName={layer.name}
      />
      <section className="shader-section shader-fill-section">
        <div className="fill-head">
          <h2>{text ? "Color" : "Fill"}</h2>
          {common ? (
            <button
              type="button"
              className="fill-toggle"
              aria-label="Add fill"
              title="Add fill"
              onClick={onAddFill}
            >
              <Plus aria-hidden="true" />
            </button>
          ) : null}
          {!stacked ? (
            <button
              type="button"
              className="fill-toggle"
              aria-label="Show fill"
              aria-pressed={fillEnabled ?? "mixed"}
              title={(fillEnabled === true ? "Hide " : "Show ") + "fill"}
              onClick={onToggleFill}
            >
              {fillEnabled === true ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            </button>
          ) : null}
        </div>
        {common && stacked ? (
          <FillRows
            layers={surfaces}
            layer={layer}
            index={paintIndex}
            {...(fillIds !== undefined && { fillIds })}
            {...(onMoveFill !== undefined && { onMoveFill })}
            select={selectPaint}
          />
        ) : null}
        <div className="shader-stack">
          {backParam !== undefined ? (
            <ShaderColorRow
              ariaLabel="Shader background"
              target={shaderColorTarget(editing, "colorBack", "Shader background")}
              value={backValue}
              boundTokenId={backTokenId}
              boundTokenMixed={
                backTokenId === undefined &&
                shaders.some((item) => item.colorTokens?.colorBack !== undefined)
              }
              colorTokens={colorTokens}
              {...(design !== undefined && { design })}
              {...colorEdits("colorBack", updateShaders, surfaces, 0)}
              {...(!backCleared && {
                onRemove: () =>
                  updateShaders((shader) => {
                    const raw = shader.params.colorBack;
                    const rgb = Predicate.isString(raw) ? splitShaderHex(raw).rgb : "#000000";

                    return withShaderColorToken(
                      {
                        ...shader,
                        params: { ...shader.params, colorBack: joinShaderHex(rgb, 0) },
                      },
                      "colorBack",
                      null,
                    );
                  }),
                removeLabel: "Clear shader background",
              })}
            />
          ) : null}
          <div className="shader-fill-footer">
            <SelectField
              label="Fill type"
              value={first.kind}
              options={fillChoices}
              onChange={onChangeFillType}
            />
            <NumberField
              label="Fill opacity"
              caption="Fill %"
              percentage
              value={fillOpacity === undefined ? undefined : fillOpacity * 100}
              max={100}
              onCommit={(value) => onCommitFillOpacity(value / 100)}
            />
          </div>
          {fillOpacityToken}
          <div className="wrap-actions">
            {styleCommands.map(({ action, label, key }) => (
              <button
                key={action}
                type="button"
                title={label + " (Alt+Shift+" + key + " / ⌘⌥" + key + ")"}
                aria-keyshortcuts={styleKeys(key)}
                disabled={action === "copyStyles" && !singleSelection}
                onClick={() => styles(action)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

/**
 * Embedded shader controls rendered inside the Fill section when a shader is an extra fill
 * rather than the layer's top fill.
 */
export function ShaderControls({
  slot,
  shader,
  layers,
  index,
  design,
  colorTokens = emptyColorTokens,
  sample,
}: {
  /** The fill that holds the shader, for the color picker. */
  readonly slot: PaintSlot;
  readonly shader: ShaderFill;
  /** The layers that have this shader, and which of their fills it is. */
  readonly layers: readonly Layer[];
  readonly index: number;
  readonly design?: DesignFile;
  readonly colorTokens?: readonly ColorToken[];
  readonly sample: () => void;
}): ReactElement {
  const def = shaderDefinition(shader.kind);

  const editing = shaderEditing(
    slot,
    layers,
    index,
    layers.map(() => shader),
  );

  const backParam = def.params.find(
    (param): param is ShaderColorParam => param.type === "color" && param.key === "colorBack",
  );

  const backRaw = backParam === undefined ? undefined : shader.params.colorBack;

  const backValue =
    backParam === undefined ? undefined : Predicate.isString(backRaw) ? backRaw : backParam.default;

  return (
    <div className="shader-editor">
      <ShaderSections
        key={[shader.kind, index, ...layers.map((item) => item.id)].join(" ")}
        editing={editing}
        layers={layers}
        paintIndex={index}
        {...(design !== undefined && { design })}
        colorTokens={colorTokens}
        seen={() => seenShaders(layers, index)}
        standaloneSections={false}
        sample={sample}
      />
      {backParam !== undefined ? (
        <div className="shader-inline-section">
          <div className="fill-head">
            <h2>Background</h2>
          </div>
          <ShaderColorRow
            ariaLabel="Shader background"
            target={shaderColorTarget(editing, "colorBack", "Shader background")}
            value={backValue}
            boundTokenId={shader.colorTokens?.colorBack}
            colorTokens={colorTokens}
            {...(design !== undefined && { design })}
            {...colorEdits("colorBack", editing.update, layers, index)}
          />
        </div>
      ) : null}
    </div>
  );
}
