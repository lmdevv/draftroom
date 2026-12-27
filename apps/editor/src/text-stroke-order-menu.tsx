import "./shadow-type-menu.css";
import { useId, useRef, type ReactElement } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
  strokeOf,
  strokePatch,
  textStrokeOrderOf,
  type Layer,
  type TextStrokeOrder,
} from "@draftroom/core";
import { editLayers, shared } from "./inspector-selection.ts";

const orders: readonly {
  readonly value: TextStrokeOrder;
  readonly label: string;
  readonly hint: string;
}[] = [
  { value: "above", label: "Above fill", hint: "Draws over the text fill" },
  { value: "below", label: "Below fill", hint: "Draws behind the text fill" },
];

/** Menu in the Text stroke row that switches stroke painting above or below the fill. */
export function TextStrokeOrderMenu({
  layers,
}: {
  readonly layers: readonly Layer[];
}): ReactElement {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const current = shared(layers, (layer) => textStrokeOrderOf(layer.textStroke));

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
        className="fill-toggle"
        aria-label="Text stroke order"
        title="Text stroke order"
        aria-haspopup="true"
        popoverTarget={id}
      >
        <SlidersHorizontal aria-hidden="true" />
      </button>
      <div
        ref={menu}
        id={id}
        className="shadow-type-menu"
        popover="auto"
        onToggle={(event) => {
          if (event.newState === "open") place();
        }}
      >
        <fieldset aria-label="Text stroke paint order">
          {orders.map(({ value, label, hint }) => (
            <label key={value}>
              <input
                type="radio"
                name={id + "-order"}
                value={value}
                checked={value === current}
                onChange={() =>
                  editLayers(layers, (layer) =>
                    strokePatch(layer, { ...strokeOf(layer), order: value }),
                  )
                }
                onClick={() => menu.current?.hidePopover()}
              />
              <span>
                {label}
                <small>{hint}</small>
              </span>
            </label>
          ))}
        </fieldset>
      </div>
    </>
  );
}
