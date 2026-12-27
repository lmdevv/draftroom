import { ColorPicker } from "./color-picker.tsx";
import { FillRows } from "./fill-rows.tsx";
import { changeStack, paintLayer, paintPatch, primaryIndex } from "./fill-stack.ts";
import { hasStack } from "./stack-style.ts";
import { imageTypes } from "./import-image.ts";
import { useRef, useState } from "react";
import { Predicate, Struct } from "effect";
import {
  Plus,
  ArrowLeftRight,
  Eye,
  EyeOff,
  Pipette,
  PanelsTopLeft,
  MoreHorizontal,
  PenTool,
  Palette,
  Eraser,
} from "lucide-react";
import {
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
import { OutlineControls } from "./outline-controls.tsx";
import { TokenControls } from "./token-controls.tsx";
import { ShadowControls } from "./shadow-controls.tsx";
import { GradientControls } from "./gradient-controls.tsx";
import { ShaderControls } from "./shader-controls.tsx";
import { shaderStyle } from "./shader-render.ts";
import { changeFill, gradientCss, isGradient, type Gradient } from "./gradients.ts";
import {
  OpacityInput,
  NumberField,
  update,
  SelectField,
  type Choice,
} from "./inspector-fields.tsx";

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
  enabled: boolean;
  toggle: () => void;
}) {
  return (
    <button
      type="button"
      className="fill-toggle"
      aria-label={"Show " + name}
      aria-pressed={enabled}
      title={(enabled ? "Hide " : "Show ") + name}
      onClick={toggle}
    >
      {enabled ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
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

/** A shared swap command applies to each selected layer's own paints. */
export function PaintControls({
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
  onExtractColors,
  onRemoveBackground,
}: {
  colorTokens: DesignFile["colorTokens"];
  paintMode: PaintMode;
  styles: (action: StyleAction) => void;
  layers: readonly Layer[];
  selection: ReadonlySet<LayerId>;
  swap: () => void;
  sample: (channel: PaintChannel) => void;
  focusLayer: (id: LayerId) => void;
  /** The first layer with the size it has on the canvas. */
  rendered: Layer | undefined;
  hasChildren: boolean;
  inFlow: boolean;
  onExtractColors?: ((layer: Layer, fill: ImageFill) => void) | undefined;
  onRemoveBackground?: (() => void) | undefined;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [vectorizing, setVectorizing] = useState(false);
  const layer = layers[0];

  if (!layer) return null;
  const first = paintLayer(layer, paintMode.index);
  const stacked = hasStack(layer);
  const primary = paintMode.index === primaryIndex(layer);

  const edit = (patch: Partial<FillPaint>) =>
    update(first.id, paintPatch(layer, paintMode.index, patch));

  const add = () => {
    const change = changeStack(layer, { kind: "add" });

    if (!change) return;
    update(first.id, change.patch);
    paintMode.select(change.index);
  };

  const single = layers.length === 1 && first.group !== true;
  const text = first.kind === "Text";
  const fill = first.fillEnabled !== false;
  const editable = layers.some((item) => item.group !== true);

  function setColor(channel: PaintChannel, color: string) {
    const edits = paintEdits(layers, channel, color);

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
  }

  return (
    <>
      <section>
        <div className="fill-head">
          <h2>{single ? (text ? "Color" : "Fill") : "Opacity"}</h2>
          {editable ? <SampleButton name="Sample fill" sample={() => sample("fill")} /> : null}
          {editable ? (
            <button
              type="button"
              className="fill-toggle"
              aria-label="Swap fill and stroke"
              aria-keyshortcuts="Shift+X"
              title="Swap fill and stroke (Shift+X)"
              disabled={
                single
                  ? !Predicate.isString(first.fill)
                  : !layers.some((item) => item.group !== true && Predicate.isString(item.fill))
              }
              onClick={swap}
            >
              <ArrowLeftRight aria-hidden="true" />
            </button>
          ) : null}
          {single ? (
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
          {single && !stacked ? (
            <PaintToggle
              name="fill"
              enabled={fill}
              toggle={() => update(first.id, { fillEnabled: !fill })}
            />
          ) : null}
        </div>
        {single && stacked ? (
          <FillRows layer={layer} index={paintMode.index} select={paintMode.select} />
        ) : null}
        {single ? (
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
                  id: first.id,
                  index: paintMode.index,
                });
            }}
          />
        ) : null}
        <div className={single ? "fields paint-fields" : undefined}>
          {single ? (
            <SelectField
              label="Fill type"
              value={Predicate.isString(first.fill) ? "solid" : first.fill.kind}
              options={fills}
              onChange={(kind) => {
                if (kind === "image") picker.current?.click();
                else edit({ fill: changeFill(first.fill, kind), fillEnabled: true });
              }}
            />
          ) : null}
          {single ? (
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
          {single ? (
            <NumberField
              label="Fill opacity"
              caption="Fill %"
              value={(first.fillOpacity ?? 1) * 100}
              max={100}
              onCommit={(value) => edit({ fillOpacity: value / 100 })}
            />
          ) : (
            <OpacityInput layers={layers} selection={selection} />
          )}
          {single && !Predicate.isString(first.fill) && first.fill.kind === "image" ? (
            <>
              <ImageSettings
                fill={first.fill}
                edit={edit}
                vectorizable={canVectorize(layer, hasChildren)}
                onVectorize={() => setVectorizing(true)}
                onExtractColors={
                  onExtractColors !== undefined
                    ? (imageFill) => onExtractColors(rendered ?? layer, imageFill)
                    : undefined
                }
                onRemoveBackground={onRemoveBackground}
              />
              {vectorizing ? (
                <VectorizeDialog
                  layer={rendered ?? layer}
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
          {single && isShaderFill(first.fill) ? (
            <ShaderControls
              shader={first.fill}
              apply={(shader) => edit({ fill: shader, fillEnabled: true })}
            />
          ) : null}
          {single && isGradient(first.fill) ? (
            <>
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
              <GradientControls
                gradient={first.fill}
                apply={(gradient) => edit({ fill: gradient, fillEnabled: true })}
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
        {editable ? (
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
        ) : null}
      </section>
      {single ? (
        <StrokeEditor key={first.id} first={first} sample={sample} setColor={setColor} />
      ) : null}
      {single ? (
        <OutlineControls
          key={"outline-" + first.id}
          layer={first}
          sample={sample}
          setColor={setColor}
        />
      ) : null}
      {single ? (
        <section className="compositing">
          <h2>Layer effects</h2>
          <div className="fields">
            <SelectField
              label="Blend mode"
              options={blends}
              value={first.blendMode ?? "normal"}
              onChange={(blendMode) => update(first.id, { blendMode })}
            />
            <OpacityInput layers={layers} selection={selection} />
          </div>
        </section>
      ) : null}
      {single ? <FilterControls layer={first} /> : null}
      {single ? <ShadowControls layer={first} /> : null}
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
  first,
  sample,
  setColor,
}: {
  first: Layer;
  sample: (channel: PaintChannel) => void;
  setColor: (channel: PaintChannel, color: string) => void;
}) {
  const [side, setSide] = useState<(typeof sides)[number]>("top");
  const path = first.kind === "Path";
  const text = first.kind === "Text";
  const stroke = strokeOf(first);
  const enabled = visibleStroke(stroke) !== undefined;

  const width =
    stroke.width > 0 || (stroke.sides && visibleStroke({ ...stroke, enabled: true }))
      ? stroke.width
      : 1;

  const channel = stroke.sides && side !== "top" ? side : "stroke";
  const edge = stroke.sides && side !== "top" ? stroke.sides[side] : stroke;

  function change(patch: Partial<BorderEdge>) {
    const shown = patch.width === undefined ? {} : { enabled: true };

    const next =
      stroke.sides && side !== "top"
        ? { ...stroke, ...shown, sides: { ...stroke.sides, [side]: { ...edge, ...patch } } }
        : { ...stroke, ...shown, ...patch };

    update(first.id, strokePatch(first, next));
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
            title={stroke.sides ? "Apply this side to all borders" : "Edit each border separately"}
            aria-label="Independent borders"
            aria-pressed={stroke.sides !== undefined}
            onClick={() => {
              const primary = Struct.pick(edge, ["width", "color", "style", "opacity"]);

              const border = stroke.sides
                ? { ...Struct.pick(stroke, ["enabled", "placement"]), ...primary }
                : { ...stroke, sides: { right: primary, bottom: primary, left: primary } };

              setSide("top");
              update(first.id, { border });
            }}
          >
            <PanelsTopLeft aria-hidden="true" />
          </button>
        ) : null}
        <PaintToggle
          name={text ? "text stroke" : path ? "stroke" : "border"}
          enabled={enabled}
          toggle={() =>
            update(first.id, strokePatch(first, { ...stroke, width, enabled: !enabled }))
          }
        />
      </div>
      <div className="fields paint-fields stroke-fields">
        {stroke.sides ? (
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
        <ColorPicker
          enabled={enabled}
          label={text ? "Text stroke" : path ? "Stroke" : "Border"}
          value={edge.color}
          onCommit={(color) => setColor(channel, color)}
        />
        <NumberField
          label={text ? "Text stroke width" : path ? "Stroke width" : "Border width"}
          value={edge.width}
          onCommit={(next) => change({ width: next })}
        />
        <NumberField
          label={text ? "Text stroke opacity" : path ? "Stroke opacity" : "Border opacity"}
          caption="α %"
          value={(edge.opacity ?? 1) * 100}
          max={100}
          onCommit={(value) => change({ opacity: value / 100 })}
        />
        {first.path !== undefined ? (
          <>
            <SelectField
              label="Line cap"
              options={lineCaps}
              value={first.path.lineCap ?? "round"}
              onChange={(lineCap) => {
                if (first.path !== undefined)
                  update(first.id, { path: { ...first.path, lineCap } });
              }}
            />
            <SelectField
              label="Line join"
              options={lineJoins}
              value={first.path.lineJoin ?? "round"}
              onChange={(lineJoin) => {
                if (first.path !== undefined)
                  update(first.id, { path: { ...first.path, lineJoin } });
              }}
            />
            <SelectField
              label="Fill rule"
              options={fillRules}
              value={first.path.fillRule ?? "nonzero"}
              onChange={(fillRule) => {
                if (first.path !== undefined)
                  update(first.id, { path: { ...first.path, fillRule } });
              }}
            />
            <SelectField
              label="Stroke scaling"
              options={strokeScalingOptions}
              value={first.path.vectorEffect ?? "none"}
              onChange={(vectorEffect) => {
                if (first.path === undefined) return;

                const nextPath =
                  vectorEffect === "non-scaling-stroke"
                    ? { ...first.path, vectorEffect }
                    : Struct.omit(first.path, ["vectorEffect"]);

                update(first.id, { path: nextPath });
              }}
            />
          </>
        ) : null}
        {!text && !path ? (
          <>
            <SelectField
              label="Border style"
              options={lineStyles}
              value={edge.style ?? "solid"}
              onChange={(style) => change({ style })}
            />
            <SelectField
              label="Border placement"
              options={placements}
              value={stroke.placement ?? "inside"}
              onChange={(placement) => update(first.id, { border: { ...stroke, placement } })}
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
  onExtractColors,
  onRemoveBackground,
}: {
  fill: ImageFill;
  edit: (patch: Partial<FillPaint>) => void;
  vectorizable: boolean;
  onVectorize: () => void;
  onExtractColors?: ((fill: ImageFill) => void) | undefined;
  onRemoveBackground?: (() => void) | undefined;
}) {
  const [menuOpen, setMenuOpen] = useState(false);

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
        {onExtractColors !== undefined || onRemoveBackground !== undefined ? (
          <div className="image-actions-wrap">
            <button
              type="button"
              aria-label="More image actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="More image actions"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MoreHorizontal aria-hidden="true" />
            </button>
            {menuOpen ? (
              <div className="image-actions-popover" role="menu" aria-label="Image actions">
                <button
                  type="button"
                  role="menuitem"
                  disabled={!vectorizable}
                  onClick={() => {
                    setMenuOpen(false);
                    onVectorize();
                  }}
                >
                  <PenTool aria-hidden="true" />
                  Vectorize
                </button>
                {onExtractColors !== undefined ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onExtractColors(fill);
                    }}
                  >
                    <Palette aria-hidden="true" />
                    Extract colors
                  </button>
                ) : null}
                {onRemoveBackground !== undefined ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onRemoveBackground();
                    }}
                  >
                    <Eraser aria-hidden="true" />
                    Remove background
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        <small>Hold Ctrl or ⌘ and drag a resize handle to crop.</small>
      </div>
    </>
  );
}
