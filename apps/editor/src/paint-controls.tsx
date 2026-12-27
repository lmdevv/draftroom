import { editLayers, shared } from "./inspector-selection.ts";
import { ReplaceMixed, SharedColor } from "./mixed-controls.tsx";
import { ColorPicker } from "./color-picker.tsx";
import { FillRows } from "./fill-rows.tsx";
import { changeStack, commonFills, paintLayer, paintPatch, primaryIndex } from "./fill-stack.ts";
import { hasStack } from "./stack-style.ts";
import { imageTypes } from "./import-image.ts";
import { sampleImage } from "./sample-image.ts";
import { useRef, useState, type ReactNode } from "react";
import { Predicate, Struct } from "effect";
import { Plus, ArrowLeftRight, Eye, EyeOff, Pipette, PanelsTopLeft } from "lucide-react";
import {
  addBorderSide,
  blendModes,
  borderStyles,
  isShaderFill,
  shaderRegistry,
  type BorderEdge,
  type ImageFill,
  type ShaderKind,
  ColorTokenId,
  paintEdits,
  type PaintChannel,
  type DesignFile,
  strokeOf,
  strokePatch,
  visibleStroke,
  type Layer,
  type FillPaint,
  LayerId,
} from "@draftroom/core";
import { FilterControls } from "./filter-controls.tsx";
import { paddingBox } from "./geometry.ts";
import { OutlineControls } from "./outline-controls.tsx";
import { TokenControls } from "./token-controls.tsx";
import { ShadowControls } from "./shadow-controls.tsx";
import { GradientControls } from "./gradient-controls.tsx";
import { ShaderControls, ShaderInspector, topShaderKind } from "./shader-controls.tsx";
import { shaderStyle } from "./shader-render.ts";
import { changeFill, gradientCss, isGradient, type Gradient } from "./gradients.ts";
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

const blends = blendModes.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1).replaceAll("-", " "),
}));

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
  readonly select: (index: number) => void;
  readonly active: boolean;
  readonly toggle: () => void;
};

function applyColor(targets: readonly Layer[], channel: PaintChannel, color: string) {
  const edits = paintEdits(targets, channel, color);

  if (edits.size > 0) session.dispatch({ kind: "change", edits });
}

/** A shared swap command applies to each selected layer's own paints. */
export function PaintControls({
  visibility,
  colorTokens,
  paintMode,
  styles,
  layers,
  selection,
  swap,
  sample,
  focusLayer,
  rendered,
  hasChildren,
  inFlow,
}: {
  visibility: ReactNode;
  colorTokens: DesignFile["colorTokens"];
  paintMode: PaintMode;
  styles: (action: StyleAction) => void;
  layers: readonly Layer[];
  selection: ReadonlySet<LayerId>;
  swap: () => void;
  sample: (channel: PaintChannel, layers?: readonly Layer[]) => void;
  focusLayer: (id: LayerId) => void;
  /** Layers with the size they have on the canvas. */
  rendered: ReadonlyMap<LayerId, Layer>;
  hasChildren: boolean;
  inFlow: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [vectorizing, setVectorizing] = useState(false);
  const surfaces = layers.filter((layer) => layer.group !== true);
  const layer = surfaces[0] ?? layers[0];

  if (!layer) return null;
  const paintSize = (item: Layer) => paddingBox(rendered.get(item.id) ?? item);
  const editable = surfaces.length > 0;
  const single = layers.length === 1 && editable;
  const primary = paintMode.index === primaryIndex(layer);
  const first = paintLayer(layer, paintMode.index);
  const stacked = hasStack(layer);
  const fill = first.fillEnabled !== false;
  const text = surfaces.every((item) => item.kind === "Text");

  const common = commonFills(surfaces);
  const topShader = topShaderKind(surfaces, paintMode.index);

  const shadows = shared(surfaces, (item) => item.shadows ?? []);
  const filters = shared(surfaces, (item) => item.filters ?? []);

  const editEach = (patch: (item: Layer) => Partial<FillPaint>) =>
    editLayers(surfaces, (item) => paintPatch(item, paintMode.index, patch(item)));

  const edit = (patch: Partial<FillPaint>) => editEach(() => patch);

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
      fillEnabled: layer.fillEnabled ?? true,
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
          options={blends}
          value={shared(layers, (item) => item.blendMode ?? "normal")}
          onChange={(blendMode) => editLayers(layers, () => ({ blendMode }))}
        />
        {visibility}
        <OpacityInput layers={layers} selection={selection} />
      </div>
    </section>
  );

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
            fillEnabled={shared(surfaces, (item) => paintLayer(item, 0).fillEnabled !== false)}
            fillOpacity={shared(surfaces, (item) => paintLayer(item, 0).fillOpacity ?? 1)}
            colorTokens={colorTokens ?? []}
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
              const enabled = shared(surfaces, (item) => paintLayer(item, 0).fillEnabled !== false);
              edit({ fillEnabled: enabled !== true });
            }}
            onAddFill={add}
            onCommitFillOpacity={(fillOpacity) => edit({ fillOpacity })}
            paintIndex={paintMode.index}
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
                  : !layers.some((item) => item.group !== true && Predicate.isString(item.fill))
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
                <ColorPicker
                  label="Fill"
                  enabled={fill}
                  value={first.fill}
                  onCommit={(color) => edit({ fill: color, fillEnabled: true })}
                />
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
                shader={first.fill}
                colorTokens={colorTokens ?? []}
                apply={(shader) => edit({ fill: shader, fillEnabled: true })}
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
                  gradient={first.fill}
                  size={paintSize(layer)}
                  change={(paint) =>
                    editEach((item) => ({ fill: paint(paintSize(item)), fillEnabled: true }))
                  }
                />
              </>
            ) : null}
          </div>
          {single && primary && Predicate.isString(first.fill) ? (
            <TokenControls<ColorTokenId, string>
              key={JSON.stringify([first.id, first.fillToken])}
              layerId={first.id}
              binding={first.fillToken}
              kind="color"
              tokens={colorTokens ?? []}
              identify={(id) => ColorTokenId.make(id)}
              dispatch={session.colorToken}
              renderFields={(value, change) => (
                <ColorPicker label="Token" value={value} onCommit={change} />
              )}
            />
          ) : null}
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
            first={target}
            layers={targets}
            sample={(channel) => sample(channel, targets)}
            setColor={(channel, color) => applyColor(targets, channel, color)}
          />
        );
      })}
      {editable ? (
        <OutlineControls
          layers={surfaces}
          sample={sample}
          setColor={(channel, color) => applyColor(surfaces, channel, color)}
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
          <ShadowControls layers={surfaces} shadows={shadows} />
        )
      ) : null}
    </>
  );
}

const sides = ["top", "right", "bottom", "left"] as const;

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
  layers,
  first,
  sample,
  setColor,
}: {
  layers: readonly Layer[];
  first: Layer;
  sample: (channel: PaintChannel) => void;
  setColor: (channel: PaintChannel, color: string) => void;
}) {
  const [side, setSide] = useState<(typeof sides)[number]>("top");
  const path = first.kind === "Path";
  const text = first.kind === "Text";
  const independent = shared(layers, (layer) => strokeOf(layer).sides !== undefined);
  const enabled = shared(layers, (layer) => visibleStroke(strokeOf(layer)) !== undefined);
  const channel = independent === true && side !== "top" ? side : "stroke";

  function edgeOf(layer: Layer) {
    const stroke = strokeOf(layer);

    return stroke.sides && side !== "top" && independent === true ? stroke.sides[side] : stroke;
  }

  function change(patch: Partial<BorderEdge>) {
    editLayers(layers, (layer) => {
      const stroke = strokeOf(layer);
      const shown = patch.width === undefined ? {} : { enabled: true };

      const next =
        stroke.sides && side !== "top" && independent === true
          ? {
              ...stroke,
              ...shown,
              sides: { ...stroke.sides, [side]: { ...edgeOf(layer), ...patch } },
            }
          : { ...stroke, ...shown, ...patch };

      return strokePatch(layer, next);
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
                const primary = Struct.pick(edgeOf(layer), ["width", "color", "style", "opacity"]);

                if (independent === true)
                  return {
                    border: { ...Struct.pick(stroke, ["enabled", "placement"]), ...primary },
                  };

                if (stroke.sides) return {};

                return {
                  border: { ...stroke, sides: { right: primary, bottom: primary, left: primary } },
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

              const width =
                stroke.width > 0 || (stroke.sides && visibleStroke({ ...stroke, enabled: true }))
                  ? stroke.width
                  : 1;

              return strokePatch(layer, { ...stroke, width, enabled: enabled !== true });
            })
          }
        />
      </div>
      <div className="fields paint-fields stroke-fields">
        {independent === true ? (
          <fieldset className="border-sides" aria-label="Border side">
            {sides.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={side === value}
                aria-label={"Edit " + value + " border"}
                onClick={() => setSide(value)}
              >
                {value}
              </button>
            ))}
          </fieldset>
        ) : null}
        <SharedColor
          enabled={enabled !== false}
          label={text ? "Text stroke" : path ? "Stroke" : "Border"}
          value={shared(layers, (layer) => edgeOf(layer).color)}
          onCommit={(color) => setColor(channel, color)}
        />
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
