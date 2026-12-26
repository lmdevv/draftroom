import { sizeLabel, type ExportSize } from "./export-size.ts";
import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { LayerId, type Layer, type Point } from "@draftroom/core";
import { Check, Copy, Layers } from "lucide-react";
import {
  placementShortcut,
  styleShortcut,
  styleCommands,
  styleKeys,
  type TransferAction,
} from "./layer-transfer.ts";
import type { CopyOptions } from "./copy-layer.ts";
import { codeChoices, copyShortcut, pngCopyTitle, pngKeyShortcuts } from "./export-controls.tsx";
import { ancestry, canvasLayer, type Scene } from "./geometry.ts";

const transferChoices = [
  { action: "copy", label: "Copy layers", keys: "⌘ / Ctrl C", shortcut: "Control+C Meta+C" },
  { action: "cut", label: "Cut layers", keys: "⌘ / Ctrl X", shortcut: "Control+X Meta+X" },
  {
    action: "overlay",
    label: "Paste on top",
    keys: "⌘ / Ctrl Shift V",
    shortcut: "Control+Shift+V Meta+Shift+V",
  },
  {
    action: "replace",
    label: "Paste to replace",
    keys: "⌘ / Ctrl Shift R",
    shortcut: "Control+Shift+R Meta+Shift+R",
  },
] as const;

const styleChoices = styleCommands.map(({ action, label, key }) => ({
  action,
  label,
  keys: /mac/i.test(navigator.platform) ? "⌘⌥" + key : "Alt Shift " + key,
  shortcut: styleKeys(key),
}));

const allChoices = [...transferChoices, ...styleChoices];

/** Discriminated canvas context menu state for layer picking or copy actions. */
export type Picker = Point &
  (
    | { readonly kind: "layers"; readonly layers: readonly Layer[] }
    | { readonly kind: "copy"; readonly styles: boolean }
  );

/** Resolve the browser's painted stack, including ancestors of visible overflow. */
export function layersAt(
  stage: HTMLElement,
  scene: Scene,
  point: Point,
): Extract<Picker, { readonly kind: "layers" }> {
  const found = new Map<LayerId, Layer>();
  const parents = new Map<LayerId, Layer>();

  for (const element of document.elementsFromPoint(point.x, point.y)) {
    if (!stage.contains(element)) continue;
    const id = canvasLayer(element)?.dataset.id;

    if (id === undefined) continue;
    const layers = ancestry(scene, LayerId.make(id));

    if (layers.some((node) => node.hidden || node.locked)) continue;

    const top = layers[0];

    if (top === undefined) continue;
    found.set(top.id, top);

    for (const layer of layers.slice(1)) parents.set(layer.id, layer);
  }

  for (const layer of parents.values()) if (!found.has(layer.id)) found.set(layer.id, layer);

  return { ...point, kind: "layers", layers: [...found.values()] };
}

/** Let a user pick obscured layers or copy the selected layer at the pointer. */
export function LayerPicker({
  picker,
  selection,
  exportScale,
  choose,
  copySelection,
  copyLink,
  transfer,
  dismiss,
}: {
  readonly picker: Picker;
  readonly selection: ReadonlySet<LayerId>;
  readonly exportScale: ExportSize;
  readonly choose: (id: LayerId) => void;
  readonly transfer: (action: TransferAction) => void;
  readonly copySelection: (options: CopyOptions) => void;
  readonly copyLink?: () => void;
  readonly dismiss: () => void;
}) {
  const ref = useRef<HTMLFieldSetElement>(null);

  useLayoutEffect(() => {
    const popup = ref.current;

    if (popup === null) return;

    if (!popup.matches(":popover-open")) popup.showPopover();
    popup.style.left =
      String(Math.max(0, Math.min(picker.x, window.innerWidth - popup.offsetWidth))) + "px";
    popup.style.top =
      String(Math.max(0, Math.min(picker.y, window.innerHeight - popup.offsetHeight))) + "px";
    popup.querySelector("button")?.focus();
  }, [picker]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (
      picker.kind === "copy" &&
      (copyShortcut(event.nativeEvent) !== undefined ||
        placementShortcut(event.nativeEvent) !== undefined ||
        styleShortcut(event.nativeEvent) !== undefined)
    ) {
      dismiss();

      return;
    }

    event.stopPropagation();

    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = [...(ref.current?.querySelectorAll("button") ?? [])];
      const index = buttons.findIndex((button) => button === event.currentTarget);
      const step = event.key === "ArrowDown" ? 1 : -1;
      buttons[(index + step + buttons.length) % buttons.length]?.focus();
    }
  }

  return (
    <fieldset
      className="layer-picker"
      aria-label={picker.kind === "layers" ? "Layers at pointer" : "Copy selection"}
      ref={ref}
      popover="auto"
      onToggle={(event) => {
        if (event.newState === "closed") dismiss();
      }}
    >
      {picker.kind === "layers" ? (
        <>
          <h2>
            <Layers size={14} aria-hidden="true" />
            Layers at pointer
          </h2>
          {picker.layers.map((layer) => (
            <button
              key={layer.id}
              type="button"
              onKeyDown={onKeyDown}
              onClick={() => choose(layer.id)}
            >
              <span>{layer.name}</span>
              {selection.has(layer.id) ? <Check size={14} aria-hidden="true" /> : null}
            </button>
          ))}
        </>
      ) : (
        <>
          <h2>
            <Copy size={14} aria-hidden="true" />
            Copy as
          </h2>
          {codeChoices.map(({ format, name, key }) => (
            <button
              key={format}
              type="button"
              aria-label={"Copy " + name}
              aria-keyshortcuts={"Alt+" + key}
              onKeyDown={onKeyDown}
              onClick={() => {
                dismiss();
                copySelection({ format });
              }}
            >
              <span>{name}</span>
              <kbd>Alt+{key}</kbd>
            </button>
          ))}
          <button
            type="button"
            aria-label="Copy CSS"
            onKeyDown={onKeyDown}
            onClick={() => {
              dismiss();
              copySelection({ format: "css" });
            }}
          >
            <span>CSS</span>
          </button>
          <button
            type="button"
            aria-label="Copy PNG"
            aria-keyshortcuts={pngKeyShortcuts}
            title={pngCopyTitle(exportScale)}
            onKeyDown={onKeyDown}
            onClick={() => {
              dismiss();
              copySelection({ format: "png", scale: exportScale });
            }}
          >
            <span>PNG · {sizeLabel(exportScale)}</span>
            <kbd>⌘ / Ctrl Shift C</kbd>
          </button>
          <button
            type="button"
            aria-label="Copy clone tag"
            title="Copy an HTML reference to this layer for use in this file"
            onKeyDown={onKeyDown}
            onClick={() => {
              dismiss();
              copySelection({ format: "clone" });
            }}
          >
            <span>Clone tag</span>
          </button>
          {copyLink !== undefined ? (
            <button
              type="button"
              aria-label="Copy link"
              onKeyDown={onKeyDown}
              onClick={() => {
                dismiss();
                copyLink();
              }}
            >
              <span>Copy link</span>
            </button>
          ) : null}
          <h2>Layers</h2>
          {(picker.styles ? allChoices : transferChoices).map(
            ({ action, label, keys, shortcut }) => (
              <button
                type="button"
                key={action}
                aria-label={label}
                aria-keyshortcuts={shortcut}
                onKeyDown={onKeyDown}
                onClick={() => {
                  dismiss();
                  transfer(action);
                }}
              >
                <span>{label}</span>
                <kbd>{keys}</kbd>
              </button>
            ),
          )}
        </>
      )}
    </fieldset>
  );
}
