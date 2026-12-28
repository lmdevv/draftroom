import {
  dispatchEdits,
  editLayers,
  layerEdits,
  restorePaints,
  savePaints,
  shared,
} from "./inspector-selection.ts";
import type { ColorPanelChange, ColorPanelTokenTarget, SavedPaint } from "./color-panel-target.ts";
import { colorPreview } from "./color-preview.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import { ReplaceMixed, SharedColor } from "./mixed-controls.tsx";
import { ColorPicker } from "./color-picker.tsx";
import { FillRows } from "./fill-rows.tsx";
import {
  changeStack,
  commonFills,
  orderedFills,
  paintLayer,
  paintPatch,
  primaryIndex,
} from "./fill-stack.ts";
import { hasStack } from "./stack-style.ts";
import { imageTypes } from "./import-image.ts";
import { sampleImage } from "./sample-image.ts";
import { useRef, useState, type ReactNode } from "react";
import { Predicate, Struct } from "effect";
import { Plus, ArrowLeftRight, Eye, EyeOff, Minus, Pipette, PanelsTopLeft } from "lucide-react";
import {
  addBorderSide,
  borderStyles,
  canStyleLayer,
  isFillEnabled,
  isShaderFill,
  shaderRegistry,
  type BorderEdge,
  type ImageFill,
  type ShaderKind,
  paintEdits,
  type PaintChannel,
  type DesignFile,
  strokeOf,
  strokePatch,
  visibleStroke,
  type Layer,
  type FillPaint,
  type Patch,
  LayerId,
} from "@draftroom/core";
import { blendModeChoices } from "./blend-modes.ts";
import { FilterControls } from "./filter-controls.tsx";
import { paddingBox } from "./geometry.ts";
import { OutlineControls } from "./outline-controls.tsx";
import { TextStrokeOrderMenu } from "./text-stroke-order-menu.tsx";
import { TokenBindingSelect } from "./token-binding-select.tsx";
import { stopActivationKeys } from "./activation-keys.ts";
import { ShadowControls } from "./shadow-controls.tsx";
import { GradientControls } from "./gradient-controls.tsx";
import { ShaderControls, ShaderInspector, topShaderKind } from "./shader-controls.tsx";
import type { PaintSlot } from "./shader-color-target.ts";
import { shaderStyle } from "./shader-render.ts";
import { changeFill, gradientCss, isGradient, type Gradient } from "./gradients.ts";
import { NumberInput } from "./number-input.tsx";
import { OpacityInput, NumberField, SelectField, type Choice } from "./inspector-fields.tsx";

import { styleCommands, styleKeys, type StyleAction } from "./layer-transfer.ts";
import { session } from "./session.ts";
import { canVectorize } from "./vectorize.ts";
import { VectorizeDialog } from "./vectorize-dialog.tsx";

const fills: readonly Choice<Gradient["kind"] | ShaderKind | "solid" | "image">[] = [
  { value: "solid", label: "Solid" },
  { value: "image", label: "Image" },
  { value: "linear", label: "Linear gradient" },
  { value: "radial", label: "Radial gradient" },
  { value: "conic", label: "Conic gradient" },
  ...shaderRegistry.map((entry) => ({ value: entry.kind, label: entry.label })),
];

export function SampleButton({ name, sample }: { name: string; sample: () => void }) {
  return (
    <button type="button" className="fill-toggle" aria-label={name} title={name} onClick={sample}>
      <Pipette aria-hidden="true" />
    </button>
  );
}

function PaintToggle({
  name,
  enabled,
  toggle,
}: {
  name: string;
  enabled: boolean | undefined;
  toggle: () => void;
}) {
  return (
    <button
      type="button"
      className="fill-toggle"
      aria-label={"Show " + name}
      aria-pressed={enabled ?? "mixed"}
      title={(enabled === true ? "Hide " : "Show ") + name}
      onClick={toggle}
    >
      {enabled === true ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
    </button>
  );
}

/** Selected inspector paint and its optional canvas handles. */
export type PaintMode = {
  readonly index: number;
  /** The stable ID of the active fill. */
  readonly id?: string;
  /** Stable IDs of the layer's fills, front to back. */
  readonly ids?: readonly string[];
  readonly onMoveFill?: (from: number, to: number) => void;
  readonly select: (index: number, id?: string) => void;
  readonly active: boolean;
  readonly toggle: () => void;
};

function applyColor(
  targets: readonly Layer[],
  channel: PaintChannel,
  color: string,
  svgGroups?: ReadonlySet<LayerId>,
) {
  dispatchEdits(paintEdits(targets, channel, color, svgGroups));
}

/** A new color also shows the fill. An opacity leaves a hidden fill hidden. */
function fillChange({ color, opacity }: ColorPanelChange): Partial<FillPaint> {
  return {
    ...(color !== undefined && { fill: color, fillEnabled: true }),
    ...(opacity !== undefined && { fillOpacity: opacity }),
  };
}

/** A shared swap command applies to each selected layer's own paints. */
export function PaintControls({
  visibility,
  design,
  paintMode,
  styles,
  layers,
  selection,
  swap,
  sample,
  focusLayer,
  rendered,
  svgGroups,
  hasChildren,
  inFlow,
}: {
  visibility: ReactNode;
  design: DesignFile;
  paintMode: PaintMode;
  styles: (action: StyleAction) => void;
  layers: readonly Layer[];
  selection: ReadonlySet<LayerId>;
  swap: () => void;
  sample: (channel: PaintChannel, layers?: readonly Layer[]) => void;
  focusLayer: (id: LayerId) => void;
  /** Layers with the size they have on the canvas. */
  rendered: ReadonlyMap<LayerId, Layer>;
  svgGroups?: ReadonlySet<LayerId>;
  hasChildren: boolean;
  inFlow: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [vectorizing, setVectorizing] = useState(false);
  const surfaces = layers.filter((layer) => canStyleLayer(layer, svgGroups));
  const layer = surfaces[0] ?? layers[0];

  if (!layer) return null;
  const paintSize = (item: Layer) => paddingBox(rendered.get(item.id) ?? item);
  const editable = surfaces.length > 0;
  const single = layers.length === 1 && editable;
  const primary = paintMode.index === primaryIndex(layer);
  const first = paintLayer(layer, paintMode.index);
  const stacked = hasStack(layer);
  const fill = isFillEnabled(first);
  const text = surfaces.every((item) => item.kind === "Text");

  const common = commonFills(surfaces);
  const topShader = topShaderKind(surfaces, paintMode.index);

  const shadows = shared(surfaces, (item) => item.shadows ?? []);
  const filters = shared(surfaces, (item) => item.filters ?? []);

  const editEach = (patch: (item: Layer) => Partial<FillPaint>, merge?: string) =>
    editLayers(surfaces, (item) => paintPatch(item, paintMode.index, patch(item)), merge);

  const previewEach = (patch: (item: Layer) => Partial<FillPaint>) =>
    colorPreview.setLayers(
      layerEdits(surfaces, (item) => paintPatch(item, paintMode.index, patch(item))),
    );

  const edit = (patch: Partial<FillPaint>, merge?: string) => editEach(() => patch, merge);

  // Without a name of its own, a fill is known by the other fills around it.
  const slot: PaintSlot = {
    id: "fill:" + (paintMode.id ?? String(paintMode.index)),
    others: paintMode.id === undefined ? orderedFills(layer).toSpliced(paintMode.index, 1) : null,
  };

  const saveFill = (item: Layer): SavedPaint => {
    const {
      fill: color,
      fillOpacity,
      fillToken,
      tokenBindings,
    } = paintLayer(item, paintMode.index);

    const linked = primary ? tokenBindings?.fillOpacity : undefined;

    return {
      ...(Predicate.isString(color) && { color }),
      opacity: fillOpacity ?? 1,
      ...(fillToken !== undefined && { fillToken }),
      ...(linked !== undefined && { opacityToken: linked }),
    };
  };

  const restoreFill = (item: Layer, paint: SavedPaint): Patch => ({
    ...paintPatch(item, paintMode.index, {
      ...(paint.color !== undefined && { fill: paint.color }),
      ...(paint.opacity !== undefined && { fillOpacity: paint.opacity }),
      ...(paint.fillToken !== undefined && { fillToken: paint.fillToken }),
    }),
    ...(paint.opacityToken !== undefined && {
      tokenBindings: { ...item.tokenBindings, fillOpacity: paint.opacityToken },
    }),
  });

  const colorTokens = design.colorTokens ?? [];

  const fillTokenBinding = shared(surfaces, (item) => paintLayer(item, paintMode.index).fillToken);

  const fillTokenMixed =
    fillTokenBinding === undefined &&
    surfaces.some((item) => paintLayer(item, paintMode.index).fillToken !== undefined);

  const fillTokenTarget: ColorPanelTokenTarget | undefined =
    common && Predicate.isString(first.fill)
      ? {
          label: "Fill token",
          binding: fillTokenBinding,
          mixed: fillTokenMixed,
          tokens: colorTokens,
          onSelect: (tokenId, resolved) =>
            edit({ fill: resolved, fillToken: tokenId, fillEnabled: true }),
          onDetach: () => {
            if (primary) {
              dispatchEdits(new Map(), undefined, new Set(surfaces.map((item) => item.id)));
            } else {
              editLayers(surfaces, (item) => paintPatch(item, paintMode.index, {}, true));
            }
          },
          onCreate: (id, name) =>
            session.createAndLinkColorToken({
              id,
              name,
              value: Predicate.isString(first.fill) ? first.fill : "#000000",
              edits: (tokenId) =>
                layerEdits(surfaces, (item) =>
                  paintPatch(item, paintMode.index, {
                    fill: Predicate.isString(first.fill) ? first.fill : "#000000",
                    fillToken: tokenId,
                    fillEnabled: true,
                  }),
                ),
            }),
        }
      : undefined;

  const add = () => {
    const change = changeStack(layer, { kind: "add" });

    if (!change) return;
    editLayers(surfaces, () => change.patch);
    paintMode.select(change.index);
  };

  const replaceFills = () => {
    editLayers(surfaces, () => ({
      fill: layer.fill,
      fillOpacity: layer.fillOpacity ?? 1,
      fillEnabled: isFillEnabled(layer),
      fillBlendMode: layer.fillBlendMode ?? "normal",
      fillStack: layer.fillStack ?? { above: [], below: [] },
    }));
    paintMode.select(primaryIndex(layer));
  };

  const compositing = (
    <section className="compositing">
      <h2>{topShader !== undefined ? "Blending" : "Layer effects"}</h2>
      <div className="fields">
        <SelectField
          label="Blend mode"
          options={blendModeChoices}
          value={shared(layers, (item) => item.blendMode ?? "normal")}
          onChange={(blendMode) => editLayers(layers, () => ({ blendMode }))}
        />
        {visibility}
        <OpacityInput layers={layers} selection={selection} />
      </div>
      {layers.length === 1 ? (
        <TokenBindingSelect
          layerId={layer.id}
          property="opacity"
          label="Layer opacity token"
          binding={layer.tokenBindings?.opacity}
          tokens={design.themeTokens}
        />
      ) : null}
    </section>
  );

  const fillOpacityToken =
    single && primary ? (
      <TokenBindingSelect
        layerId={first.id}
        property="fillOpacity"
        label="Fill opacity token"
        binding={first.tokenBindings?.fillOpacity}
        tokens={design.themeTokens}
      />
    ) : null;

  return (
    <>
      {editable && topShader !== undefined ? (
        <>
          {compositing}
          <ShaderInspector
            surfaces={surfaces}
            layer={layer}
            stacked={stacked}
            common={common}
            text={text}
            fillEnabled={shared(surfaces, (item) => isFillEnabled(paintLayer(item, 0)))}
            fillOpacity={shared(surfaces, (item) => paintLayer(item, 0).fillOpacity ?? 1)}
            slot={slot}
            design={design}
            colorTokens={design.colorTokens ?? []}
            fillChoices={fills}
            onChangeFillType={(kind) => {
              const picked = fills.find((choice) => choice.value === kind);

              if (picked === undefined) return;
              editEach((item) => ({
                fill:
                  picked.value === "image"
                    ? sampleImage
                    : changeFill(paintLayer(item, 0).fill, picked.value, paintSize(item)),
                fillEnabled: true,
              }));
            }}
            onToggleFill={() => {
              const enabled = shared(surfaces, (item) => isFillEnabled(paintLayer(item, 0)));
              edit({ fillEnabled: enabled !== true });
            }}
            onAddFill={add}
            onCommitFillOpacity={(fillOpacity) => edit({ fillOpacity })}
            fillOpacityToken={fillOpacityToken}
            paintIndex={paintMode.index}
            {...(paintMode.ids !== undefined && { fillIds: paintMode.ids })}
            {...(paintMode.onMoveFill !== undefined && { onMoveFill: paintMode.onMoveFill })}
            selectPaint={paintMode.select}
            sample={() => sample("fill")}
            styles={styles}
            singleSelection={selection.size === 1}
          />
        </>
      ) : null}
      {editable && topShader === undefined ? (
        <section>
          <div className="fill-head">
            <h2>{text ? "Color" : "Fill"}</h2>
            <SampleButton name="Sample fill" sample={() => sample("fill")} />
            <button
              type="button"
              className="fill-toggle"
              aria-label="Swap fill and stroke"
              aria-keyshortcuts="Shift+X"
              title="Swap fill and stroke (Shift+X)"
              disabled={
                common
                  ? !Predicate.isString(first.fill)
                  : !layers.some(
                      (item) => canStyleLayer(item, svgGroups) && Predicate.isString(item.fill),
                    )
              }
              onClick={swap}
            >
              <ArrowLeftRight aria-hidden="true" />
            </button>
            {common ? (
              <button
                type="button"
                className="fill-toggle"
                aria-label="Add fill"
                title="Add fill"
                onKeyDown={stopActivationKeys}
                onClick={add}
              >
                <Plus />
              </button>
            ) : null}
            {common && !stacked ? (
              <PaintToggle name="fill" enabled={fill} toggle={() => edit({ fillEnabled: !fill })} />
            ) : null}
          </div>
          {common && stacked ? (
            <FillRows
              layers={surfaces}
              layer={layer}
              index={paintMode.index}
              {...(paintMode.ids !== undefined && { fillIds: paintMode.ids })}
              {...(paintMode.onMoveFill !== undefined && { onMoveFill: paintMode.onMoveFill })}
              select={paintMode.select}
            />
          ) : null}
          {common ? (
            <input
              type="file"
              hidden
              accept={imageTypes}
              ref={picker}
              aria-label="Image fill file"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";

                if (file)
                  void session.importImages([file], {
                    kind: "replace",
                    ids: surfaces.map((item) => item.id),
                    index: paintMode.index,
                  });
              }}
            />
          ) : null}
          <div className={common ? "fields paint-fields" : undefined}>
            {common ? (
              <SelectField
                label="Fill type"
                value={Predicate.isString(first.fill) ? "solid" : first.fill.kind}
                options={fills}
                onChange={(kind) => {
                  editEach((item) => ({
                    fill:
                      kind === "image"
                        ? sampleImage
                        : changeFill(first.fill, kind, paintSize(item)),
                    fillEnabled: true,
                  }));
                }}
              />
            ) : null}
            {common ? (
              Predicate.isString(first.fill) ? (
                <div className="color-token-row">
                  <ColorPicker
                    label="Fill"
                    enabled={fill}
                    value={first.fill}
                    panel={{
                      id: slot.id,
                      opacity: first.fillOpacity ?? 1,
                      place: { others: slot.others, settings: first.fillBlendMode },
                      onPreview: (next) => previewEach(() => fillChange(next)),
                      onCommit: (next, mergeKey) => edit(fillChange(next), mergeKey),
                      capture: () => savePaints(surfaces, saveFill),
                      onRestore: (saved) => restorePaints(surfaces, saved, restoreFill),
                      ...(fillTokenTarget !== undefined && { token: fillTokenTarget }),
                    }}
                    onCommit={(color) => edit({ fill: color, fillEnabled: true })}
                  />
                  {fillTokenTarget !== undefined ? (
                    <ColorTokenControl {...fillTokenTarget} value={first.fill} design={design} />
                  ) : null}
                </div>
              ) : first.fill.kind === "image" ? (
                <button
                  type="button"
                  className="image-preview"
                  onClick={() => picker.current?.click()}
                  aria-label="Replace image"
                  title="Replace image"
                >
                  <img src={first.fill.src} alt="" />
                  Replace
                </button>
              ) : isShaderFill(first.fill) ? (
                <div className={fill ? "gradient-swatch" : "gradient-swatch fill-off"}>
                  <div style={shaderStyle(first.fill, 64, 32, first.fillOpacity ?? 1)} />
                </div>
              ) : (
                <div className={fill ? "gradient-swatch" : "gradient-swatch fill-off"}>
                  <div style={{ backgroundImage: gradientCss(first.fill, first.fillOpacity) }} />
                </div>
              )
            ) : null}
            {common ? (
              <NumberField
                label="Fill opacity"
                caption="Fill %"
                percentage
                value={(first.fillOpacity ?? 1) * 100}
                max={100}
                onCommit={(value) => edit({ fillOpacity: value / 100 })}
              />
            ) : (
              <ReplaceMixed name="fills" source={layer.name} replace={replaceFills} />
            )}
            {common && !Predicate.isString(first.fill) && first.fill.kind === "image" ? (
              <>
                <ImageSettings
                  fill={first.fill}
                  edit={edit}
                  vectorizable={single && canVectorize(layer, hasChildren)}
                  onVectorize={() => setVectorizing(true)}
                />
                {vectorizing ? (
                  <VectorizeDialog
                    layer={rendered.get(layer.id) ?? layer}
                    fill={first.fill}
                    inFlow={inFlow}
                    fresh={() => LayerId.make(crypto.randomUUID())}
                    onCommit={async (built) => {
                      const createdId = await session.vectorizeLayer(layer.id, built);

                      if (createdId !== undefined) focusLayer(createdId);
                    }}
                    onClose={() => setVectorizing(false)}
                  />
                ) : null}
              </>
            ) : null}
            {common && isShaderFill(first.fill) ? (
              <ShaderControls
                slot={slot}
                shader={first.fill}
                layers={surfaces}
                index={paintMode.index}
                design={design}
                colorTokens={design.colorTokens ?? []}
                sample={() => sample("fill")}
              />
            ) : null}
            {common && isGradient(first.fill) ? (
              <>
                {single ? (
                  <button
                    className="edit-gradient"
                    type="button"
                    aria-pressed={paintMode.active}
                    aria-label="Edit gradient on canvas"
                    aria-keyshortcuts="G"
                    disabled={!fill}
                    onClick={paintMode.toggle}
                  >
                    {paintMode.active ? "Done editing" : "Edit on canvas"}
                    <kbd>G</kbd>
                  </button>
                ) : null}
                <GradientControls
                  slot={slot}
                  gradient={first.fill}
                  size={paintSize(layer)}
                  design={design}
                  preview={(paint) =>
                    previewEach((item) => ({ fill: paint(paintSize(item)), fillEnabled: true }))
                  }
                  change={(paint, mergeKey) =>
                    editEach(
                      (item) => ({ fill: paint(paintSize(item)), fillEnabled: true }),
                      mergeKey,
                    )
                  }
                  onCreateStopToken={(stopIndex, id, name) => {
                    const stopColor = isGradient(first.fill)
                      ? (first.fill.stops[stopIndex]?.color ?? "#000000")
                      : "#000000";

                    return session.createAndLinkColorToken({
                      id,
                      name,
                      value: stopColor,
                      edits: (tokenId) =>
                        layerEdits(surfaces, (item) => {
                          const current = paintLayer(item, paintMode.index).fill;

                          if (!isGradient(current)) return {};

                          const existing = current.stops[stopIndex];

                          if (existing === undefined) return {};

                          return paintPatch(item, paintMode.index, {
                            fill: {
                              ...current,
                              stops: current.stops.with(stopIndex, {
                                ...existing,
                                color: stopColor,
                                colorToken: tokenId,
                              }),
                            },
                            fillEnabled: true,
                          });
                        }),
                    });
                  }}
                />
              </>
            ) : null}
          </div>
          {fillOpacityToken}
          <div className="wrap-actions">
            {styleCommands.map(({ action, label, key }) => (
              <button
                key={action}
                type="button"
                title={label + " (Alt+Shift+" + key + " / ⌘⌥" + key + ")"}
                aria-keyshortcuts={styleKeys(key)}
                disabled={action === "copyStyles" && selection.size !== 1}
                onClick={() => styles(action)}
              >
                {label}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {(["Border", "Stroke", "Text stroke"] as const).map((label) => {
        const targets = surfaces.filter((item) => {
          if (item.kind === "Text") return label === "Text stroke";

          if (item.kind === "Path") return label === "Stroke";

          return label === "Border";
        });

        const target = targets[0];

        return target === undefined ? null : (
          <StrokeEditor
            key={label}
            design={design}
            first={target}
            layers={targets}
            sample={(channel) => sample(channel, targets)}
            setColor={(channel, color) => applyColor(targets, channel, color, svgGroups)}
          />
        );
      })}
      {editable ? (
        <OutlineControls
          design={design}
          layers={surfaces}
          sample={sample}
          setColor={(channel, color) => applyColor(surfaces, channel, color, svgGroups)}
        />
      ) : null}
      {topShader === undefined ? compositing : null}
      {editable ? (
        filters === undefined ? (
          <section>
            <h2>Filters</h2>
            <ReplaceMixed
              name="filters"
              source={layer.name}
              replace={() => editLayers(surfaces, () => ({ filters: layer.filters ?? [] }))}
            />
          </section>
        ) : (
          <FilterControls layers={surfaces} filters={filters} />
        )
      ) : null}
      {editable ? (
        shadows === undefined ? (
          <section>
            <h2>Shadows</h2>
            <ReplaceMixed
              name="shadows"
              source={layer.name}
              replace={() =>
                editLayers(surfaces, (item) => ({
                  shadows: layer.shadows ?? [],
                  // A path has no box, so a box shadow on one would never paint.
                  shadowType: item.kind === "Path" ? "drop" : (layer.shadowType ?? "box"),
                }))
              }
            />
          </section>
        ) : (
          <ShadowControls design={design} layers={surfaces} shadows={shadows} />
        )
      ) : null}
    </>
  );
}

const sides = ["top", "right", "bottom", "left"] as const;

type BorderSide = (typeof sides)[number];

const sideLabels: Readonly<Record<BorderSide, string>> = {
  top: "Top",
  right: "Right",
  bottom: "Bottom",
  left: "Left",
};

function sideEdgeOf(layer: Layer, key: BorderSide): BorderEdge {
  const stroke = strokeOf(layer);

  return stroke.sides && key !== "top" ? stroke.sides[key] : stroke;
}

function unhideEdge(edge: BorderEdge): BorderEdge {
  return Struct.omit(edge, ["visible"]);
}

function updateSideEdge(
  stroke: NonNullable<Layer["border"]>,
  key: BorderSide,
  nextEdge: BorderEdge,
  enableBorder?: boolean,
): NonNullable<Layer["border"]> {
  if (stroke.sides && key !== "top") {
    return {
      ...stroke,
      ...(enableBorder === true && { enabled: true }),
      sides: { ...stroke.sides, [key]: nextEdge },
    };
  }

  return {
    ...Struct.omit(stroke, ["visible"]),
    ...(enableBorder === true && { enabled: true }),
    ...nextEdge,
  };
}

const lineStyles = borderStyles.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

const placements = [
  { value: "inside", label: "Inside" },
  { value: "center", label: "Center" },
  { value: "outside", label: "Outside" },
] as const;

const lineCaps = [
  { value: "round", label: "Round" },
  { value: "butt", label: "Butt" },
  { value: "square", label: "Square" },
] as const;

const lineJoins = [
  { value: "round", label: "Round" },
  { value: "bevel", label: "Bevel" },
  { value: "miter", label: "Miter" },
] as const;

const fillRules = [
  { value: "nonzero", label: "Nonzero" },
  { value: "evenodd", label: "Even-odd" },
] as const;

const strokeScalingOptions = [
  { value: "none", label: "Scale with zoom" },
  { value: "non-scaling-stroke", label: "Fixed on screen" },
] as const;

function StrokeEditor({
  design,
  layers,
  first,
  sample,
  setColor,
}: {
  design: DesignFile;
  layers: readonly Layer[];
  first: Layer;
  sample: (channel: PaintChannel) => void;
  setColor: (channel: PaintChannel, color: string) => void;
}) {
  const [side, setSide] = useState<BorderSide>("top");
  const path = first.kind === "Path";
  const text = first.kind === "Text";
  const independent = shared(layers, (layer) => strokeOf(layer).sides !== undefined);
  const enabled = shared(layers, (layer) => visibleStroke(strokeOf(layer)) !== undefined);

  const presentSides =
    independent === true
      ? sides.filter((value) => layers.some((layer) => sideEdgeOf(layer, value).width > 0))
      : [];

  const activeSide: BorderSide =
    independent === true && presentSides.length > 0 && !presentSides.includes(side)
      ? (presentSides[0] ?? side)
      : side;

  const channel = independent === true && activeSide !== "top" ? activeSide : "stroke";

  function edgeOf(layer: Layer) {
    return independent === true ? sideEdgeOf(layer, activeSide) : strokeOf(layer);
  }

  /** Edits for one side, or for the whole border when its sides are not separate. */
  function edgeEdits(
    targetSide: BorderSide,
    patchOf: (edge: BorderEdge, layer: Layer) => Partial<BorderEdge>,
    detachToken = false,
  ) {
    return layerEdits(layers, (layer) => {
      const stroke = strokeOf(layer);
      const current = independent === true ? sideEdgeOf(layer, targetSide) : stroke;
      const patch = patchOf(current, layer);

      const base =
        detachToken || (patch.color !== undefined && patch.colorToken === undefined)
          ? Struct.omit(current, ["colorToken"])
          : current;

      const merged = { ...base, ...patch };
      const cleaned = merged.visible === true ? unhideEdge(merged) : merged;

      const enableBorder = (patch.width !== undefined && patch.width > 0) || patch.visible === true;

      if (independent === true && stroke.sides) {
        return strokePatch(layer, updateSideEdge(stroke, targetSide, cleaned, enableBorder));
      }

      return strokePatch(layer, {
        ...(detachToken || (patch.color !== undefined && patch.colorToken === undefined)
          ? Struct.omit(stroke, ["colorToken"])
          : stroke),
        ...(enableBorder && { enabled: true }),
        ...cleaned,
      });
    });
  }

  function changeAt(targetSide: BorderSide, patch: Partial<BorderEdge>) {
    dispatchEdits(edgeEdits(targetSide, () => patch));
  }

  function change(patch: Partial<BorderEdge>) {
    changeAt(activeSide, patch);
  }

  /** A new color also shows the side it is for. An opacity leaves a hidden side hidden. */
  function paintSide({ color, opacity }: ColorPanelChange) {
    return edgeEdits(activeSide, (edge) => ({
      ...(color !== undefined && { color, visible: true, width: edge.width || 1 }),
      ...(opacity !== undefined && { opacity }),
    }));
  }

  function removeSide(targetSide: BorderSide) {
    const fallback = presentSides.find((value) => value !== targetSide);

    if (activeSide === targetSide && fallback !== undefined) setSide(fallback);

    editLayers(layers, (layer) => {
      const stroke = strokeOf(layer);

      if (!stroke.sides) return {};
      const current = sideEdgeOf(layer, targetSide);
      const zeroed: BorderEdge = { ...Struct.omit(current, ["visible"]), width: 0 };

      return { border: updateSideEdge(stroke, targetSide, zeroed) };
    });
  }

  function moveSide(from: BorderSide, to: BorderSide) {
    if (from === to) return;
    setSide(to);
    editLayers(layers, (layer) => {
      const stroke = strokeOf(layer);

      if (!stroke.sides) return {};
      const source = sideEdgeOf(layer, from);
      const cleared: BorderEdge = { ...Struct.omit(source, ["visible"]), width: 0 };
      const withCleared = updateSideEdge(stroke, from, cleared);

      return { border: updateSideEdge(withCleared, to, source) };
    });
  }

  return (
    <section>
      <div className="fill-head">
        <h2>{text ? "Text stroke" : path ? "Stroke" : "Border"}</h2>
        <SampleButton
          name={text ? "Sample text stroke" : path ? "Sample stroke" : "Sample border"}
          sample={() => sample(channel)}
        />
        {text ? <TextStrokeOrderMenu layers={layers} /> : null}
        {!text && !path ? (
          <button
            type="button"
            className="fill-toggle"
            title={
              independent === true
                ? "Apply this side to all borders"
                : "Edit each border separately"
            }
            aria-label="Independent borders"
            aria-pressed={independent ?? "mixed"}
            onClick={() => {
              setSide("top");
              editLayers(layers, (layer) => {
                const stroke = strokeOf(layer);

                const primary = Struct.pick(edgeOf(layer), [
                  "width",
                  "color",
                  "colorToken",
                  "style",
                  "opacity",
                ]);

                if (independent === true)
                  return {
                    border: { ...Struct.pick(stroke, ["enabled", "placement"]), ...primary },
                  };

                if (stroke.sides) return {};

                return {
                  border: {
                    ...Struct.omit(stroke, ["visible"]),
                    sides: { right: primary, bottom: primary, left: primary },
                  },
                };
              });
            }}
          >
            <PanelsTopLeft aria-hidden="true" />
          </button>
        ) : null}
        {!text && !path ? (
          <button
            type="button"
            className="fill-toggle"
            aria-label="Add border side"
            title="Add a border side"
            onClick={() => {
              setSide(addBorderSide(strokeOf(first)).side);
              editLayers(layers, (layer) => ({ border: addBorderSide(strokeOf(layer)).border }));
            }}
          >
            <Plus aria-hidden="true" />
          </button>
        ) : null}
        <PaintToggle
          name={text ? "text stroke" : path ? "stroke" : "border"}
          enabled={enabled}
          toggle={() =>
            editLayers(layers, (layer) => {
              const stroke = strokeOf(layer);
              const nextEnabled = enabled !== true;

              if (
                nextEnabled &&
                stroke.sides !== undefined &&
                visibleStroke({ ...stroke, enabled: true }) === undefined
              ) {
                const topUnhidden = Struct.omit(stroke, ["visible"]);

                const restored: NonNullable<Layer["border"]> = {
                  ...topUnhidden,
                  enabled: true,
                  sides: {
                    right: unhideEdge(stroke.sides.right),
                    bottom: unhideEdge(stroke.sides.bottom),
                    left: unhideEdge(stroke.sides.left),
                  },
                };

                if (visibleStroke(restored) !== undefined) return strokePatch(layer, restored);
              }

              const width =
                stroke.width > 0 || (stroke.sides && visibleStroke({ ...stroke, enabled: true }))
                  ? stroke.width
                  : 1;

              return strokePatch(layer, { ...stroke, width, enabled: nextEnabled });
            })
          }
        />
      </div>
      {independent === true && presentSides.length > 0 ? (
        <fieldset className="border-side-rows" aria-label="Border sides">
          {presentSides.map((value) => {
            const sideVisible = shared(
              layers,
              (layer) => sideEdgeOf(layer, value).visible !== false,
            );

            const sideColor = shared(layers, (layer) => sideEdgeOf(layer, value).color);
            const sideWidth = shared(layers, (layer) => sideEdgeOf(layer, value).width);
            const choices = sides.filter((s) => s === value || !presentSides.includes(s));

            return (
              <div
                key={value}
                className="border-side-row"
                data-active={activeSide === value}
                data-visible={sideVisible !== false}
              >
                <button
                  type="button"
                  className="border-side-pick"
                  aria-label={"Edit " + value + " border"}
                  aria-pressed={activeSide === value}
                  title={"Edit " + value + " border"}
                  onKeyDown={stopActivationKeys}
                  onClick={() => setSide(value)}
                >
                  <span
                    className="border-side-swatch"
                    style={{ backgroundColor: sideColor ?? "transparent" }}
                  />
                </button>
                <NumberInput
                  label={sideLabels[value] + " border width"}
                  value={sideWidth}
                  min={0}
                  unit="px"
                  onCommit={(width) => {
                    setSide(value);
                    changeAt(value, { width });
                  }}
                />
                <select
                  className="border-side-select"
                  aria-label={sideLabels[value] + " border side"}
                  value={value}
                  disabled={choices.length <= 1}
                  onChange={(event) => {
                    const next = sides.find((candidate) => candidate === event.currentTarget.value);

                    if (next !== undefined) moveSide(value, next);
                  }}
                >
                  {choices.map((option) => (
                    <option key={option} value={option}>
                      {sideLabels[option]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label={"Show " + value + " border"}
                  aria-pressed={sideVisible ?? "mixed"}
                  title={(sideVisible === true ? "Hide " : "Show ") + value + " border"}
                  onKeyDown={stopActivationKeys}
                  onClick={() => changeAt(value, { visible: sideVisible !== true })}
                >
                  {sideVisible === true ? (
                    <Eye aria-hidden="true" />
                  ) : (
                    <EyeOff aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={"Remove " + value + " border"}
                  title={"Remove " + value + " border"}
                  onKeyDown={stopActivationKeys}
                  onClick={() => removeSide(value)}
                >
                  <Minus aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </fieldset>
      ) : null}
      <div className="fields paint-fields stroke-fields">
        {independent === true && presentSides.length === 0 ? (
          <fieldset className="border-sides" aria-label="Border side">
            {sides.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={activeSide === value}
                aria-label={"Edit " + value + " border"}
                onClick={() => setSide(value)}
              >
                {value}
              </button>
            ))}
          </fieldset>
        ) : null}
        {(() => {
          const strokeName = text ? "Text stroke" : path ? "Stroke" : "Border";

          const tokenLabel =
            independent === true ? sideLabels[activeSide] + " border token" : strokeName + " token";

          const edgeTokenBinding = shared(layers, (layer) => edgeOf(layer).colorToken);

          const edgeTokenMixed =
            edgeTokenBinding === undefined &&
            layers.some((layer) => edgeOf(layer).colorToken !== undefined);

          const strokeTokenTarget: ColorPanelTokenTarget = {
            label: tokenLabel,
            binding: edgeTokenBinding,
            mixed: edgeTokenMixed,
            tokens: design.colorTokens ?? [],
            onSelect: (tokenId, resolved) =>
              dispatchEdits(
                edgeEdits(activeSide, (edge) => ({
                  color: resolved,
                  colorToken: tokenId,
                  visible: true,
                  width: edge.width || 1,
                })),
              ),
            onDetach: () => dispatchEdits(edgeEdits(activeSide, () => ({}), true)),
            onCreate: (id, name) =>
              session.createAndLinkColorToken({
                id,
                name,
                value: edgeOf(first).color,
                edits: (tokenId) =>
                  edgeEdits(activeSide, (edge) => ({
                    color: edgeOf(first).color,
                    colorToken: tokenId,
                    visible: true,
                    width: edge.width || 1,
                  })),
              }),
          };

          return (
            <div className="color-token-row">
              <SharedColor
                enabled={enabled !== false}
                label={strokeName}
                value={shared(layers, (layer) => edgeOf(layer).color)}
                first={edgeOf(first).color}
                panel={{
                  id: ["stroke", first.kind, independent === true ? activeSide : "all"].join(":"),
                  opacity: edgeOf(first).opacity ?? 1,
                  opacityMixed: shared(layers, (layer) => edgeOf(layer).opacity ?? 1) === undefined,
                  onPreview: (next) => colorPreview.setLayers(paintSide(next)),
                  onCommit: (next, mergeKey) => dispatchEdits(paintSide(next), mergeKey),
                  capture: () =>
                    savePaints(layers, (layer) => {
                      const { color, colorToken, opacity = 1 } = edgeOf(layer);

                      return {
                        color,
                        opacity,
                        ...(colorToken !== undefined && { fillToken: colorToken }),
                      };
                    }),
                  onRestore: (saved) =>
                    dispatchEdits(
                      edgeEdits(activeSide, (_edge, layer) => {
                        const savedPaint = saved.get(layer.id);

                        if (savedPaint === undefined) return {};

                        return {
                          ...(savedPaint.color !== undefined && { color: savedPaint.color }),
                          ...(savedPaint.opacity !== undefined && { opacity: savedPaint.opacity }),
                          ...(savedPaint.fillToken !== undefined && {
                            colorToken: savedPaint.fillToken,
                          }),
                        };
                      }),
                    ),
                  token: strokeTokenTarget,
                }}
                onCommit={(color) => setColor(channel, color)}
              />
              <ColorTokenControl
                {...strokeTokenTarget}
                value={edgeOf(first).color}
                design={design}
              />
            </div>
          );
        })()}
        <NumberField
          label={text ? "Text stroke width" : path ? "Stroke width" : "Border width"}
          value={shared(layers, (layer) => edgeOf(layer).width)}
          onCommit={(next) => change({ width: next })}
        />
        <NumberField
          label={text ? "Text stroke opacity" : path ? "Stroke opacity" : "Border opacity"}
          caption="α %"
          percentage
          value={shared(layers, (layer) => (edgeOf(layer).opacity ?? 1) * 100)}
          max={100}
          onCommit={(value) => change({ opacity: value / 100 })}
        />
        {first.path !== undefined ? (
          <>
            <SelectField
              label="Line cap"
              options={lineCaps}
              value={shared(layers, (layer) => layer.path?.lineCap ?? "round")}
              onChange={(lineCap) =>
                editLayers(layers, (layer) =>
                  layer.path ? { path: { ...layer.path, lineCap } } : {},
                )
              }
            />
            <SelectField
              label="Line join"
              options={lineJoins}
              value={shared(layers, (layer) => layer.path?.lineJoin ?? "round")}
              onChange={(lineJoin) =>
                editLayers(layers, (layer) =>
                  layer.path ? { path: { ...layer.path, lineJoin } } : {},
                )
              }
            />
            <SelectField
              label="Fill rule"
              options={fillRules}
              value={shared(layers, (layer) => layer.path?.fillRule ?? "nonzero")}
              onChange={(fillRule) =>
                editLayers(layers, (layer) =>
                  layer.path ? { path: { ...layer.path, fillRule } } : {},
                )
              }
            />
            <SelectField
              label="Stroke scaling"
              options={strokeScalingOptions}
              value={shared(layers, (layer) => layer.path?.vectorEffect ?? "none")}
              onChange={(vectorEffect) =>
                editLayers(layers, (layer) =>
                  layer.path
                    ? {
                        path:
                          vectorEffect === "none"
                            ? Struct.omit(layer.path, ["vectorEffect"])
                            : { ...layer.path, vectorEffect },
                      }
                    : {},
                )
              }
            />
          </>
        ) : null}
        {!text && !path ? (
          <>
            <SelectField
              label="Border style"
              options={lineStyles}
              value={shared(layers, (layer) => edgeOf(layer).style ?? "solid")}
              onChange={(style) => change({ style })}
            />
            <SelectField
              label="Border placement"
              options={placements}
              value={shared(layers, (layer) => strokeOf(layer).placement ?? "inside")}
              onChange={(placement) =>
                editLayers(layers, (layer) => ({ border: { ...strokeOf(layer), placement } }))
              }
            />
          </>
        ) : null}
      </div>
    </section>
  );
}

const fitOptions: readonly Choice<ImageFill["fit"]>[] = [
  { value: "cover", label: "Cover" },
  { value: "contain", label: "Contain" },
  { value: "fill", label: "Fill" },
];

function ImageSettings({
  fill,
  edit,
  vectorizable,
  onVectorize,
}: {
  fill: ImageFill;
  edit: (patch: Partial<FillPaint>) => void;
  vectorizable: boolean;
  onVectorize: () => void;
}) {
  function fitImage(fit: ImageFill["fit"]) {
    edit({ fill: { ...Struct.omit(fill, ["crop"]), fit } });
  }

  return (
    <>
      <SelectField label="Image fit" value={fill.fit} options={fitOptions} onChange={fitImage} />
      <div className="image-details">
        <span>
          {fill.width} × {fill.height} px
        </span>
        {fill.crop ? (
          <button type="button" onClick={() => fitImage(fill.fit)}>
            Reset crop
          </button>
        ) : null}
        {vectorizable ? (
          <button type="button" onClick={onVectorize}>
            Vectorize
          </button>
        ) : null}
        <small>Hold Ctrl or ⌘ and drag a resize handle to crop.</small>
      </div>
    </>
  );
}
