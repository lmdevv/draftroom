import { colorSpaceOf, paintSurface, type BlendMode, type Layer } from "@draftroom/core";
import { Predicate } from "effect";
import { ArrowDown, ArrowUp, Check, Droplet, Eye, EyeOff, Minus } from "lucide-react";
import { useId, useRef } from "react";
import { blendModeChoices, blendModeLabel } from "./blend-modes.ts";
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
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const blended = mode !== "normal";

  function place() {
    const button = trigger.current?.getBoundingClientRect();
    const element = menu.current;

    if (button === undefined || element === null) return;
    element.style.right = String(Math.max(8, innerWidth - button.right)) + "px";
    element.style.top =
      String(Math.max(8, Math.min(button.bottom + 4, innerHeight - element.offsetHeight - 8))) +
      "px";
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="fill-blend-trigger"
        data-blended={blended ? "true" : undefined}
        aria-label={"Blend mode for fill " + number}
        title={blended ? "Blend mode: " + blendModeLabel(mode) : "Blend mode"}
        aria-haspopup="menu"
        popoverTarget={id}
      >
        <Droplet fill={blended ? "currentColor" : "none"} aria-hidden="true" />
      </button>
      <div
        ref={menu}
        id={id}
        role="menu"
        aria-label={"Fill " + number + " blend mode"}
        className="fill-blend-menu"
        popover="auto"
        onToggle={(event) => {
          if (event.newState === "open") place();
        }}
      >
        {blendModeChoices.map(({ value, label }) => {
          const selected = value === mode;

          return (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              className="fill-blend-option"
              data-selected={selected ? "true" : undefined}
              onClick={() => {
                onChange(value);
                menu.current?.hidePopover();
              }}
            >
              <span className="fill-blend-check" aria-hidden="true">
                {selected ? <Check /> : null}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </>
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
              onClick={() => apply({ kind: "move", from: i, to: i - 1 })}
            >
              <ArrowUp />
            </button>
            <button
              type="button"
              aria-label={"Move fill " + number + " down"}
              title="Move down"
              disabled={isBottom}
              onClick={() => apply({ kind: "move", from: i, to: i + 1 })}
            >
              <ArrowDown />
            </button>
            {isBottom ? (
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
