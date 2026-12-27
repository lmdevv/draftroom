import type { ReactElement } from "react";
import { X } from "lucide-react";
import type { Layer, OtherStyles } from "@draftroom/core";
import { update } from "./inspector-fields.tsx";
import "./other-styles-controls.css";

function displayOtherStyleValue(value: string): string {
  return value.replace(
    /data:image\/([a-z]+);base64,[A-Za-z0-9+/=]{24,}/gi,
    "data:image/$1;base64,…",
  );
}

/**
 * Inspector panel listing safe extra CSS declarations attached to a layer that have no
 * dedicated inspector control, sorted by name, with per-row enable switches and removal.
 */
export function OtherStylesControls({ layer }: { readonly layer: Layer }): ReactElement | null {
  const entries =
    layer.otherStyles === undefined
      ? []
      : Object.entries(layer.otherStyles).toSorted(([left], [right]) => left.localeCompare(right));

  if (entries.length === 0) return null;

  const disabled = new Set(layer.otherStylesDisabled ?? []);

  function toggleProperty(property: string) {
    const next = new Set(disabled);

    if (next.has(property)) next.delete(property);
    else next.add(property);

    update(layer.id, {
      otherStylesDisabled: Array.from(next).toSorted((left, right) => left.localeCompare(right)),
    });
  }

  function removeProperty(property: string) {
    const next: Record<string, string> = {};

    for (const [key, value] of entries) {
      if (key !== property) next[key] = value;
    }

    const updated: OtherStyles = next;
    update(layer.id, { otherStyles: updated });
  }

  return (
    <section className="other-styles" aria-label="Other styles">
      <div className="fill-head">
        <h2>Other styles</h2>
        <span className="other-styles-count">{entries.length}</span>
      </div>
      <ul className="other-styles-list">
        {entries.map(([property, value]) => {
          const enabled = !disabled.has(property);
          const shownValue = displayOtherStyleValue(value);

          return (
            <li
              key={property}
              className={"other-styles-row" + (enabled ? "" : " is-disabled")}
              data-style-property={property}
              data-style-enabled={String(enabled)}
            >
              <input
                type="checkbox"
                className="other-styles-toggle"
                aria-label={"Toggle " + property}
                title={(enabled ? "Disable " : "Enable ") + property}
                checked={enabled}
                onChange={() => toggleProperty(property)}
              />
              <code className="other-styles-decl" title={property + ": " + shownValue}>
                <span className="other-styles-prop">{property}</span>
                <span className="other-styles-sep">: </span>
                <span className="other-styles-val">{shownValue}</span>
              </code>
              <button
                type="button"
                className="other-styles-remove"
                aria-label={"Remove " + property}
                title={"Remove " + property}
                onClick={() => removeProperty(property)}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
