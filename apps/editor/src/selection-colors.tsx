import type { ReactElement } from "react";
import {
  collectSelectionColors,
  parseOpaqueCssColor,
  replaceSelectionColor,
  replaceSelectionColorOpacity,
  selectionColorScope,
  toSrgbHex,
  type Color,
  type ColorToken,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { session } from "./session.ts";
import "./selection-colors.css";

function parseColorInput(raw: string): Color | undefined {
  return parseOpaqueCssColor(raw, { allowBareHex: true });
}

function parseOpacityPercent(raw: string): number | undefined {
  const cleaned = raw.trim().replace(/%$/, "").trim();

  if (cleaned === "") return undefined;
  const value = Number(cleaned);

  if (!Number.isFinite(value)) return undefined;

  return Math.max(0, Math.min(100, value));
}

/**
 * Inspector panel listing every distinct color across a multi-selection or a container
 * with children, along with opacity editing and a count button that selects the layers
 * using each color.
 *
 * Editing a color or opacity updates every matching use inside the selection in one undo step.
 * Token-bound fills in the selection detach from their token via `reconcileTokens` so
 * unselected layers and other pages bound to the same token remain unchanged.
 */
export function SelectionColorsControls({
  scene,
  roots,
  colorTokens,
  onSelectLayers,
}: {
  readonly scene: Scene;
  readonly roots: readonly Layer[];
  readonly colorTokens: readonly ColorToken[] | undefined;
  readonly onSelectLayers?: (ids: readonly LayerId[]) => void;
}): ReactElement | null {
  const hasChildren = roots.some((layer) => (scene.children.get(layer.id)?.length ?? 0) > 0);

  if (roots.length <= 1 && !hasChildren) return null;

  const scope = selectionColorScope(Array.from(scene.byId.values()), roots);
  const entries = collectSelectionColors(scope, colorTokens);

  if (entries.length === 0) return null;

  function commitColor(from: Color, to: Color) {
    const edits = replaceSelectionColor(scope, from, to);

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
  }

  function commitOpacity(color: Color, percent: number) {
    const edits = replaceSelectionColorOpacity(scope, color, percent / 100);

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
  }

  return (
    <section className="selection-colors">
      <h2>Selection colors</h2>
      <div className="selection-colors-list">
        {entries.map((entry) => {
          const display = entry.color.startsWith("#") ? entry.color.toUpperCase() : entry.color;
          const swatchHex = toSrgbHex(entry.color);

          const countTitle =
            String(entry.layerCount) + (entry.layerCount === 1 ? " layer" : " layers");

          const tokenLabel = entry.tokenNames.join(", ");

          const opacityPercent =
            entry.opacity === undefined ? undefined : Math.round(entry.opacity * 100);

          const shownOpacity = opacityPercent === undefined ? "" : String(opacityPercent);

          return (
            <div
              className="selection-color-row"
              key={entry.color.toLowerCase()}
              data-selection-color={entry.color.toLowerCase()}
            >
              <input
                type="color"
                aria-label={"Selection color swatch " + display}
                defaultValue={swatchHex}
                ref={(input) => {
                  if (input === null) return undefined;

                  const onChange = () => {
                    if (input.value.toLowerCase() !== entry.color.toLowerCase()) {
                      commitColor(entry.color, input.value.toLowerCase());
                    }
                  };

                  input.addEventListener("change", onChange);

                  return () => input.removeEventListener("change", onChange);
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
              <label
                className="selection-color-opacity"
                title={opacityPercent === undefined ? "Mixed" : "Opacity"}
              >
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={"Selection color opacity " + display}
                  key={"opacity-" + entry.color.toLowerCase() + "-" + shownOpacity}
                  placeholder={opacityPercent === undefined ? "–" : undefined}
                  defaultValue={shownOpacity}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") event.currentTarget.value = shownOpacity;

                    if (event.key === "Enter" || event.key === "Escape") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
                  onBlur={(event) => {
                    const parsed = parseOpacityPercent(event.currentTarget.value);

                    if (parsed !== undefined && parsed !== opacityPercent) {
                      commitOpacity(entry.color, parsed);
                    } else {
                      event.currentTarget.value = shownOpacity;
                    }
                  }}
                />
                <span aria-hidden="true">%</span>
              </label>
              <button
                type="button"
                className="selection-color-count"
                title={"Select " + countTitle}
                aria-label={"Select " + countTitle + " using " + display}
                onClick={() => onSelectLayers?.(entry.layerIds)}
              >
                {entry.layerCount}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
