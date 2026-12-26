import { colorSpaceOf, paintSurface, type Layer } from "@draftroom/core";
import { Predicate } from "effect";
import { ArrowDown, ArrowUp, Eye, EyeOff, Minus } from "lucide-react";
import { changeStack, orderedFills, paintPatch, primaryIndex } from "./fill-stack.ts";
import { shaderSurface } from "./shader-render.ts";
import { editLayers } from "./inspector-selection.ts";
import "./fill-rows.css";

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

  function apply(action: Parameters<typeof changeStack>[1]) {
    const change = changeStack(layer, action);

    if (!change) return;
    editLayers(layers, () => change.patch);
    select(change.index);
  }

  return (
    <div className="fill-rows">
      {rows.map((row, i) => {
        const { fill, fillEnabled, fillOpacity } = row;
        const number = String(i + 1);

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
              onClick={() => select(i)}
            >
              <span className="fill-chip">
                <span style={paintSurface(row, shaderSurface())} />
              </span>
              <span>{label}</span>
              <small>{Math.round(fillOpacity * 100)}%</small>
            </button>
            <button
              type="button"
              aria-label={"Move fill " + number + " up"}
              title="Move up"
              disabled={i === 0}
              onClick={() => apply({ kind: "move", from: i, to: i - 1 })}
            >
              <ArrowUp />
            </button>
            <button
              type="button"
              aria-label={"Move fill " + number + " down"}
              title="Move down"
              disabled={i === rows.length - 1}
              onClick={() => apply({ kind: "move", from: i, to: i + 1 })}
            >
              <ArrowDown />
            </button>
            <button
              type="button"
              aria-label={"Show fill " + number}
              title={fillEnabled ? "Hide fill" : "Show fill"}
              aria-pressed={fillEnabled}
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
