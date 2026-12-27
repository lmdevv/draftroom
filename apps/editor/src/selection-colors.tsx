import { useState, type ReactElement } from "react";
import {
  collectSelectionColors,
  ownFillUse,
  parseOpaqueCssColor,
  replaceSelectionColor,
  selectionColorScope,
  type Color,
  type ColorToken,
  type Layer,
  type SelectionColorEntry,
} from "@draftroom/core";
import { ColorSwatchButton, useOpenColor } from "./color-panel.tsx";
import type { ColorPanelTarget, SavedPaint } from "./color-panel-target.ts";
import { colorPreview } from "./color-preview.ts";
import type { Scene } from "./geometry.ts";
import { dispatchEdits } from "./inspector-selection.ts";
import "./selection-colors.css";

function parseColorInput(raw: string): Color | undefined {
  return parseOpaqueCssColor(raw, { allowBareHex: true });
}

/** The uses that the open picker edits, and the name of their row. */
type HeldColor = { readonly id: string; readonly uses: ReadonlySet<string> };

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
  const openId = useOpenColor();
  const [held, setHeld] = useState<HeldColor | null>(null);
  const hasChildren = roots.some((layer) => (scene.children.get(layer.id)?.length ?? 0) > 0);

  if (roots.length <= 1 && !hasChildren) return null;

  const scope = selectionColorScope(Array.from(scene.byId.values()), roots);
  const active = held !== null && held.id === openId ? held : null;

  const rows = collectSelectionColors(scope, colorTokens, active?.uses).map((entry) => {
    const id = "selection-color:" + entry.color.toLowerCase();

    if (active !== null && entry.held) return { entry, id: active.id };

    return { entry, id: id === active?.id ? id + ":other" : id };
  });

  // An open picker keeps the uses it was opened for, also while they have another color.
  const opened = active === null ? rows.find((row) => row.id === openId) : undefined;

  if (opened !== undefined) setHeld({ id: opened.id, uses: opened.entry.uses });
  else if (active === null && held !== null) setHeld(null);

  if (rows.length === 0) return null;

  const recolor = (entry: SelectionColorEntry, to: Color) =>
    replaceSelectionColor(scope, entry.color, to, entry.uses);

  function panelTarget(id: string, entry: SelectionColorEntry, label: string): ColorPanelTarget {
    return {
      id,
      label,
      value: entry.color,
      onPreview: ({ color }) => {
        if (color !== undefined) colorPreview.setLayers(recolor(entry, color));
      },
      onCommit: ({ color }, mergeKey) => {
        if (color !== undefined) dispatchEdits(recolor(entry, color), mergeKey);
      },
      capture: () =>
        new Map(
          scope.map(({ id: layerId, fillToken }): [typeof layerId, SavedPaint] => [
            layerId,
            {
              color: entry.color,
              ...(fillToken !== undefined && entry.uses.has(ownFillUse(layerId)) && { fillToken }),
            },
          ]),
        ),
      onRestore: (saved) => {
        const color = saved.values().next().value?.color;

        if (color === undefined) return;
        const edits = new Map(recolor(entry, color));

        for (const [layerId, patch] of edits) {
          const fillToken = saved.get(layerId)?.fillToken;

          if (fillToken !== undefined) edits.set(layerId, { ...patch, fillToken });
        }

        dispatchEdits(edits);
      },
    };
  }

  return (
    <section className="selection-colors">
      <h2>Selection colors</h2>
      <div className="selection-colors-list">
        {rows.map(({ entry, id }) => {
          const display = entry.color.startsWith("#") ? entry.color.toUpperCase() : entry.color;

          const countTitle =
            String(entry.layerCount) + (entry.layerCount === 1 ? " layer" : " layers");

          const tokenLabel = entry.tokenNames.join(", ");

          return (
            <div
              className="selection-color-row"
              key={id}
              data-selection-color={entry.color.toLowerCase()}
            >
              <ColorSwatchButton
                ariaLabel={"Selection color swatch " + display}
                target={panelTarget(id, entry, "Selection color " + display)}
              />
              <div className="selection-color-meta">
                <input
                  className="selection-color-hex"
                  aria-label={"Selection color " + display}
                  key={display}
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
                      dispatchEdits(recolor(entry, parsed));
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
