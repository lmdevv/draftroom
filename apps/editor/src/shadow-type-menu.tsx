import "./shadow-type-menu.css";
import { useId, useRef, type ReactElement } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { Layer, ShadowType } from "@draftroom/core";
import { editLayers, shared } from "./inspector-selection.ts";

const types: readonly {
  readonly value: ShadowType;
  readonly label: string;
  readonly hint: string;
}[] = [
  { value: "box", label: "Box shadow", hint: "Follows the layer's box" },
  { value: "drop", label: "Drop shadow", hint: "Follows visible pixels" },
];

/** Menu in the Shadows header that switches the outer shadows between box and drop. */
export function ShadowTypeMenu({ layers }: { readonly layers: readonly Layer[] }): ReactElement {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const current = shared(layers, (layer) => layer.shadowType ?? "box");

  // A path has no box, so a box shadow on one would never paint.
  const boxes = layers.filter((layer) => layer.kind !== "Path");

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
        aria-label="Shadow settings"
        title="Shadow settings"
        aria-haspopup="true"
        popoverTarget={id}
      >
        <SlidersHorizontal />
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
        <fieldset aria-label="Shadow type">
          {types.map(({ value, label, hint }) => (
            <label key={value}>
              <input
                type="radio"
                name={id + "-type"}
                value={value}
                checked={value === current}
                disabled={value === "box" && boxes.length === 0}
                onChange={() =>
                  editLayers(value === "box" ? boxes : layers, () => ({ shadowType: value }))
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
