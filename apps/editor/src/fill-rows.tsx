import {
  colorSpaceOf,
  fillBlendModes,
  lowestVisibleFill,
  paintSurface,
  type BlendMode,
  type Layer,
} from "@draftroom/core";
import { Predicate } from "effect";
import { ArrowDown, ArrowUp, Check, Droplet, Eye, EyeOff, Minus } from "lucide-react";
import { useId, useRef, type KeyboardEvent } from "react";
import { stopActivationKeys } from "./activation-keys.ts";
import { blendModeLabel, fillBlendModeChoices } from "./blend-modes.ts";
import { changeStack, orderedFills, paintPatch, primaryIndex } from "./fill-stack.ts";
import { shaderSurface } from "./shader-render.ts";
import { editLayers } from "./inspector-selection.ts";
import "./fill-rows.css";

const openingKeys: ReadonlySet<string> = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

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
  const supported = fillBlendModes.includes(mode);
  const blended = supported && mode !== "normal";

  const title = supported
    ? blended
      ? "Blend mode: " + blendModeLabel(mode)
      : "Blend mode"
    : blendModeLabel(mode) + " has no effect on a single fill";

  function place() {
    const button = trigger.current?.getBoundingClientRect();
    const element = menu.current;

    if (button === undefined || element === null) return;
    element.style.right = String(Math.max(8, innerWidth - button.right)) + "px";
    element.style.top =
      String(Math.max(8, Math.min(button.bottom + 4, innerHeight - element.offsetHeight - 8))) +
      "px";
  }

  function options() {
    return [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
  }

  function open() {
    place();
    const items = options();
    const selected = items.find((item) => item.getAttribute("aria-checked") === "true");
    (selected ?? items[0])?.focus();
  }

  function close() {
    menu.current?.hidePopover();
    trigger.current?.focus();
  }

  function onTriggerKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (!openingKeys.has(event.key)) return;
    event.preventDefault();
    event.stopPropagation();

    // The toggle event comes later, and the next key must already reach the menu.
    if (menu.current?.matches(":popover-open") === false) menu.current.showPopover();
    open();
  }

  function onMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    event.stopPropagation();
    const items = options();
    const focused = items.findIndex((item) => item === document.activeElement);

    switch (event.key) {
      case "ArrowDown":
        items.at((focused + 1) % items.length)?.focus();
        break;
      case "ArrowUp":
        items.at(Math.max(focused, 0) - 1)?.focus();
        break;
      case "Home":
        items[0]?.focus();
        break;
      case "End":
        items.at(-1)?.focus();
        break;
      case "Escape":
        close();
        break;
      case "Tab":
        // The browser moves on from the trigger, because the menu is closed by then.
        close();

        return;
      default:
        // Enter and Space press the focused option.
        return;
    }

    event.preventDefault();
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="fill-blend-trigger"
        data-blended={blended ? "true" : undefined}
        aria-label={"Blend mode for fill " + number}
        title={title}
        aria-haspopup="menu"
        popoverTarget={id}
        onKeyDown={onTriggerKey}
      >
        <Droplet fill={blended ? "currentColor" : "none"} aria-hidden="true" />
      </button>
      <div
        ref={menu}
        id={id}
        role="menu"
        tabIndex={-1}
        aria-label={"Fill " + number + " blend mode"}
        className="fill-blend-menu"
        popover="auto"
        onKeyDown={onMenuKey}
        onToggle={(event) => {
          if (event.newState === "open" && !event.currentTarget.contains(document.activeElement))
            open();
        }}
      >
        {fillBlendModeChoices.map(({ value, label }) => {
          const selected = value === mode;

          return (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              tabIndex={-1}
              className="fill-blend-option"
              data-selected={selected ? "true" : undefined}
              onClick={() => {
                // Choosing the current mode again must not add an undo step.
                if (value !== mode) onChange(value);
                close();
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
