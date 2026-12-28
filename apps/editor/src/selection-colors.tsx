import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import {
  bindSelectionColorToken,
  collectSelectionColors,
  detachSelectionColorToken,
  ownFillUse,
  parseOpaqueCssColor,
  replaceSelectionColor,
  replaceSelectionColorOpacity,
  selectionColorScope,
  type Color,
  type DesignFile,
  type Layer,
  type LayerId,
  type Patch,
  type SelectionColorEntry,
} from "@draftroom/core";
import { ColorSwatchButton, useOpenColor } from "./color-swatch.tsx";
import type { ColorPanelTarget, ColorPanelTokenTarget, SavedPaint } from "./color-panel-target.ts";
import { colorPreview } from "./color-preview.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import type { Scene } from "./geometry.ts";
import { dispatchEdits } from "./inspector-selection.ts";
import { selectionChrome } from "./selection-chrome.ts";
import { session } from "./session.ts";
import "./selection-colors.css";

function parseColorInput(raw: string): Color | undefined {
  return parseOpaqueCssColor(raw, { allowBareHex: true, loose: true });
}

function parseOpacityPercent(raw: string): number | undefined {
  const cleaned = raw.trim().replace(/%$/, "").trim();

  if (cleaned === "") return undefined;
  const value = Number(cleaned);

  if (!Number.isFinite(value)) return undefined;

  return Math.max(0, Math.min(100, value));
}

/** Change the colors, without outlines over them for a moment. */
function recolored(edits: ReadonlyMap<LayerId, Patch>, mergeKey?: string) {
  dispatchEdits(edits, mergeKey);
  selectionChrome.hideTemporarily();
}

/** The uses that the open picker edits, and the name of their row. */
type HeldColor = { readonly id: string; readonly uses: ReadonlySet<string> };

/**
 * Inspector panel listing every distinct color across a multi-selection or a container
 * with children, along with opacity editing, color token linking, and a count button
 * that selects the layers using each color.
 *
 * Editing a color or opacity updates every matching use inside the selection in one undo step.
 * Token-bound paints in the selection detach from their token so unselected layers and other
 * pages bound to the same token remain unchanged.
 */
export function SelectionColorsControls({
  scene,
  roots,
  design,
  onSelectLayers,
}: {
  readonly scene: Scene;
  readonly roots: readonly Layer[];
  readonly design: DesignFile;
  readonly onSelectLayers?: (ids: readonly LayerId[]) => void;
}): ReactElement | null {
  const openId = useOpenColor();
  const [held, setHeld] = useState<HeldColor | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const linkedColor = useRef<string | null>(null);

  // A linked color moves to the row of the token's color, and the focus goes with it.
  useLayoutEffect(() => {
    const color = linkedColor.current;
    linkedColor.current = null;

    if (color === null || document.activeElement !== document.body) return;
    list.current
      ?.querySelector<HTMLElement>(
        '[data-selection-color="' + CSS.escape(color) + '"] [aria-haspopup="menu"]',
      )
      ?.focus();
  });

  const hasChildren = roots.some((layer) => (scene.children.get(layer.id)?.length ?? 0) > 0);
  const colorTokens = design.colorTokens ?? [];

  if (roots.length <= 1 && !hasChildren) return null;

  const scope = selectionColorScope(Array.from(scene.byId.values()), roots);
  const active = held !== null && held.id === openId ? held : null;

  const rows = collectSelectionColors(scope, colorTokens, active?.uses, scene.svgGroups).map(
    (entry) => {
      const id = "selection-color:" + entry.color.toLowerCase();

      if (active !== null && entry.held) return { entry, id: active.id };

      return { entry, id: id === active?.id ? id + ":other" : id };
    },
  );

  // An open picker keeps the uses it was opened for, also while they have another color.
  const opened = active === null ? rows.find((row) => row.id === openId) : undefined;

  if (opened !== undefined) setHeld({ id: opened.id, uses: opened.entry.uses });
  else if (active === null && held !== null) setHeld(null);

  if (rows.length === 0) return null;

  const recolor = (entry: SelectionColorEntry, to: Color) =>
    replaceSelectionColor(scope, entry.color, to, entry.uses, scene.svgGroups);

  function tokenTargetFor(entry: SelectionColorEntry, display: string): ColorPanelTokenTarget {
    return {
      label: "Selection color " + display + " token",
      binding: entry.sharedTokenId,
      mixed: entry.sharedTokenId === undefined && entry.tokenIds.length > 0,
      tokens: colorTokens,
      onSelect: (tokenId, resolved) => {
        linkedColor.current = resolved.toLowerCase();
        recolored(
          bindSelectionColorToken(
            scope,
            entry.color,
            tokenId,
            resolved,
            entry.uses,
            scene.svgGroups,
          ),
        );
      },
      onDetach: () => {
        const { edits, detachFillTokens } = detachSelectionColorToken(
          scope,
          entry.color,
          entry.uses,
          scene.svgGroups,
        );

        dispatchEdits(edits, undefined, detachFillTokens);
      },
      onCreate: (id, name) =>
        session.createAndLinkColorToken({
          id,
          name,
          value: entry.color,
          edits: (tokenId) =>
            bindSelectionColorToken(
              scope,
              entry.color,
              tokenId,
              entry.color,
              entry.uses,
              scene.svgGroups,
            ),
        }),
    };
  }

  function panelTarget(
    id: string,
    entry: SelectionColorEntry,
    label: string,
    token: ColorPanelTokenTarget,
  ): ColorPanelTarget {
    return {
      id,
      label,
      value: entry.color,
      token,
      onPreview: ({ color }) => {
        if (color === undefined) return;
        colorPreview.setLayers(recolor(entry, color));
        selectionChrome.hideTemporarily();
      },
      onCommit: ({ color }, mergeKey) => {
        if (color !== undefined) recolored(recolor(entry, color), mergeKey);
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

        recolored(edits);
      },
    };
  }

  return (
    <section className="selection-colors">
      <h2>Selection colors</h2>
      <div className="selection-colors-list" ref={list}>
        {rows.map(({ entry, id }) => {
          const display = entry.color.startsWith("#") ? entry.color.toUpperCase() : entry.color;

          const countTitle =
            String(entry.layerCount) + (entry.layerCount === 1 ? " layer" : " layers");

          const tokenLabel = entry.tokenNames.join(", ");

          const opacityPercent =
            entry.opacity === undefined ? undefined : Math.round(entry.opacity * 100);

          const shownOpacity = opacityPercent === undefined ? "" : String(opacityPercent);
          const tokenTarget = tokenTargetFor(entry, display);

          return (
            <div
              className="selection-color-row"
              key={id}
              data-selection-color={entry.color.toLowerCase()}
            >
              <ColorSwatchButton
                ariaLabel={"Selection color swatch " + display}
                target={panelTarget(id, entry, "Selection color " + display, tokenTarget)}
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
                      recolored(recolor(entry, parsed));
                    } else {
                      event.currentTarget.value = display;
                    }
                  }}
                />
                {entry.sharedTokenId === undefined && tokenLabel !== "" ? (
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
                      recolored(
                        replaceSelectionColorOpacity(
                          scope,
                          entry.color,
                          parsed / 100,
                          entry.uses,
                          scene.svgGroups,
                        ),
                      );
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
              <ColorTokenControl {...tokenTarget} value={entry.color} design={design} compact />
            </div>
          );
        })}
      </div>
    </section>
  );
}
