import {
  colorSpaceOf,
  fillBlendModes,
  lowestVisibleFill,
  paintSurface,
  type BlendMode,
  type Layer,
} from "@draftroom/core";
import { Predicate } from "effect";
import { ArrowDown, ArrowUp, Droplet, Eye, EyeOff, Minus } from "lucide-react";
import { stopActivationKeys } from "./activation-keys.ts";
import { blendModeLabel, fillBlendModeChoices } from "./blend-modes.ts";
import { ChoiceMenu } from "./choice-menu.tsx";
import { changeStack, orderedFills, paintPatch, primaryIndex } from "./fill-stack.ts";
import { shaderSurface } from "./shader-render.ts";
import { editLayers } from "./inspector-selection.ts";
import "./fill-rows.css";

function FillBlendMenu({
  number,
  mode,
  onChange,
}: {
  readonly number: string;
  readonly mode: BlendMode;
  readonly onChange: (mode: BlendMode) => void;
}) {
  const supported = fillBlendModes.includes(mode);
  const blended = supported && mode !== "normal";

  const title = supported
    ? blended
      ? "Blend mode: " + blendModeLabel(mode)
      : "Blend mode"
    : blendModeLabel(mode) + " has no effect on a single fill";

  return (
    <ChoiceMenu
      label={"Blend mode for fill " + number}
      title={title}
      menuLabel={"Fill " + number + " blend mode"}
      className="fill-blend-trigger"
      data={{ "data-blended": blended ? "true" : undefined }}
      icon={<Droplet fill={blended ? "currentColor" : "none"} aria-hidden="true" />}
      options={fillBlendModeChoices}
      value={mode}
      onChange={onChange}
    />
  );
}

/** Paint focus is transient. Only changes to the paints themselves enter document history. */
export function FillRows({
  layers,
  layer,
  index,
  select,
}: {
  layers: readonly Layer[];
  layer: Layer;
  index: number;
  select: (index: number) => void;
}) {
  const rows = orderedFills(layer);
  const lowestVisible = lowestVisibleFill(rows);

  function apply(action: Parameters<typeof changeStack>[1]) {
    const change = changeStack(layer, action);

    if (!change) return;
    editLayers(layers, () => change.patch);
    select(change.index);
  }

  return (
    <div className="fill-rows">
      {rows.map((row, i) => {
        const { fill, fillEnabled, fillOpacity, fillBlendMode } = row;
        const number = String(i + 1);
        const isBottom = i === rows.length - 1;

        const label = Predicate.isString(fill)
          ? colorSpaceOf(fill) === "srgb"
            ? fill.toUpperCase()
            : colorSpaceOf(fill) === "oklch"
              ? "OKLCH"
              : "Display P3"
          : fill.kind;

        return (
          <div key={i} className="fill-row" data-active={index === i} data-visible={fillEnabled}>
            <button
              type="button"
              className="fill-pick"
              aria-label={"Edit fill " + number}
              title={i === primaryIndex(layer) ? "Primary fill" : label}
              aria-pressed={index === i}
              onKeyDown={stopActivationKeys}
              onClick={() => select(i)}
            >
              <span className="fill-chip">
                <span style={paintSurface(row, shaderSurface())} />
              </span>
              <span className="fill-label">{label}</span>
              <small>{Math.round(fillOpacity * 100)}%</small>
            </button>
            <button
              type="button"
              aria-label={"Move fill " + number + " up"}
              title="Move up"
              disabled={i === 0}
              onKeyDown={stopActivationKeys}
              onClick={() => apply({ kind: "move", from: i, to: i - 1 })}
            >
              <ArrowUp />
            </button>
            <button
              type="button"
              aria-label={"Move fill " + number + " down"}
              title="Move down"
              disabled={isBottom}
              onKeyDown={stopActivationKeys}
              onClick={() => apply({ kind: "move", from: i, to: i + 1 })}
            >
              <ArrowDown />
            </button>
            {i >= lowestVisible ? (
              <span className="fill-blend-empty" aria-hidden="true" />
            ) : (
              <FillBlendMenu
                number={number}
                mode={fillBlendMode ?? "normal"}
                onChange={(mode) =>
                  editLayers(layers, (item) => paintPatch(item, i, { fillBlendMode: mode }))
                }
              />
            )}
            <button
              type="button"
              aria-label={"Show fill " + number}
              title={fillEnabled ? "Hide fill" : "Show fill"}
              aria-pressed={fillEnabled}
              onKeyDown={stopActivationKeys}
              onClick={() =>
                editLayers(layers, (item) => paintPatch(item, i, { fillEnabled: !fillEnabled }))
              }
            >
              {fillEnabled ? <Eye /> : <EyeOff />}
            </button>
            <button
              type="button"
              aria-label={"Remove fill " + number}
              title="Remove fill"
              onKeyDown={stopActivationKeys}
              onClick={() => apply({ kind: "remove", index: i })}
            >
              <Minus />
            </button>
          </div>
        );
      })}
    </div>
  );
}
