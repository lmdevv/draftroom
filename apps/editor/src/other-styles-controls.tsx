import type { ReactElement } from "react";
import { X } from "lucide-react";
import type { Layer, OtherStyles } from "@draftroom/core";
import { update } from "./inspector-fields.tsx";
import "./other-styles-controls.css";

/**
 * Inspector panel listing safe extra CSS declarations attached to a layer that have no
 * dedicated inspector control, allowing one-click removal with single-step undo.
 */
export function OtherStylesControls({ layer }: { readonly layer: Layer }): ReactElement | null {
  const entries = layer.otherStyles === undefined ? [] : Object.entries(layer.otherStyles);

  if (entries.length === 0) return null;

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
        {entries.map(([property, value]) => (
          <li key={property} className="other-styles-row">
            <code className="other-styles-decl" title={property + ": " + value}>
              <span className="other-styles-prop">{property}</span>
              <span className="other-styles-sep">: </span>
              <span className="other-styles-val">{value}</span>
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
        ))}
      </ul>
    </section>
  );
}
