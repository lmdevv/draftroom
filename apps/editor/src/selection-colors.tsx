import type { ReactElement } from "react";
import {
  collectSelectionColors,
  parseOpaqueCssColor,
  replaceSelectionColor,
  selectionColorScope,
  type Color,
  type ColorToken,
  type Layer,
} from "@draftroom/core";
import { ColorSwatchButton } from "./color-panel.tsx";
import { colorPreview } from "./color-preview.ts";
import type { Scene } from "./geometry.ts";
import { session } from "./session.ts";
import "./selection-colors.css";

function parseColorInput(raw: string): Color | undefined {
  return parseOpaqueCssColor(raw, { allowBareHex: true });
}

/**
 * Inspector panel listing every distinct color across a multi-selection or a container
 * with children, along with the number of layers using each color.
 *
 * Editing a color updates every matching use inside the selection in one undo step.
 * Token-bound fills in the selection detach from their token via `reconcileTokens` so
 * unselected layers and other pages bound to the same token remain unchanged.
 */
export function SelectionColorsControls({
  scene,
  roots,
  colorTokens,
}: {
  readonly scene: Scene;
  readonly roots: readonly Layer[];
  readonly colorTokens: readonly ColorToken[] | undefined;
}): ReactElement | null {
  const hasChildren = roots.some((layer) => (scene.children.get(layer.id)?.length ?? 0) > 0);

  if (roots.length <= 1 && !hasChildren) return null;

  const scope = selectionColorScope(Array.from(scene.byId.values()), roots);
  const entries = collectSelectionColors(scope, colorTokens);

  if (entries.length === 0) return null;

  function commitColor(from: Color, to: Color, mergeKey?: string) {
    const edits = replaceSelectionColor(scope, from, to);

    if (edits.size > 0)
      session.dispatch(
        { kind: "change", edits },
        mergeKey === undefined ? {} : { merge: mergeKey },
      );
  }

  return (
    <section className="selection-colors">
      <h2>Selection colors</h2>
      <div className="selection-colors-list">
        {entries.map((entry) => {
          const display = entry.color.startsWith("#") ? entry.color.toUpperCase() : entry.color;

          const countTitle =
            String(entry.layerCount) + (entry.layerCount === 1 ? " layer" : " layers");

          const tokenLabel = entry.tokenNames.join(", ");

          return (
            <div
              className="selection-color-row"
              key={entry.color.toLowerCase()}
              data-selection-color={entry.color.toLowerCase()}
            >
              <ColorSwatchButton
                ariaLabel={"Selection color swatch " + display}
                target={{
                  id: "selection-color:" + entry.color.toLowerCase(),
                  label: "Selection color " + display,
                  value: entry.color,
                  onPreview: ({ color }) =>
                    colorPreview.setLayers(replaceSelectionColor(scope, entry.color, color)),
                  onCancelPreview: () => colorPreview.clear(),
                  onCommit: ({ color }, mergeKey) => {
                    if (color.toLowerCase() !== entry.color.toLowerCase())
                      commitColor(entry.color, color, mergeKey);
                  },
                }}
              />
              <div className="selection-color-meta">
                <input
                  className="selection-color-hex"
                  aria-label={"Selection color " + display}
                  defaultValue={display}
                  spellCheck={false}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") event.currentTarget.value = display;

                    if (event.key === "Enter" || event.key === "Escape") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
                  onBlur={(event) => {
                    const parsed = parseColorInput(event.currentTarget.value);

                    if (
                      parsed !== undefined &&
                      parsed.toLowerCase() !== entry.color.toLowerCase()
                    ) {
                      commitColor(entry.color, parsed);
                    } else {
                      event.currentTarget.value = display;
                    }
                  }}
                />
                {tokenLabel !== "" ? (
                  <span
                    className="selection-color-token"
                    title={
                      "Token: " +
                      tokenLabel +
                      " — editing detaches selected uses while keeping the token intact"
                    }
                  >
                    {tokenLabel}
                  </span>
                ) : null}
              </div>
              <span className="selection-color-count" title={countTitle}>
                {entry.layerCount}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
