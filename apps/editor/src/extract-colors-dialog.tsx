import "./extract-colors-dialog.css";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Effect, Result } from "effect";
import { Palette, X } from "lucide-react";
import { newLayer, type ImageFill, type Layer, type LayerId } from "@draftroom/core";
import { extractImageColors, type ExtractedColor } from "./extract-colors.ts";
import { session } from "./session.ts";

type Props = {
  readonly layer: Layer;
  readonly fill: ImageFill;
  readonly fresh: () => LayerId;
  readonly onPlaced: (rootId: LayerId) => void;
  readonly onClose: () => void;
};

/** Local palette extraction dialog (zero network requests). */
export function ExtractColorsDialog({
  layer,
  fill,
  fresh,
  onPlaced,
  onClose,
}: Props): ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [colors, setColors] = useState<readonly ExtractedColor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (dialog !== null && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    setColors(null);
    setError(null);
    setNotice(null);

    void Effect.runPromise(
      Effect.result(extractImageColors(fill, layer.width, layer.height, 5)),
    ).then((outcome) => {
      if (!active) return undefined;

      if (Result.isFailure(outcome)) {
        setError(outcome.failure.reason);
      } else if (outcome.success.length === 0) {
        setError("No opaque pixels found in this image.");
      } else {
        setColors(outcome.success);
      }

      return undefined;
    });

    return () => {
      active = false;
    };
  }, [fill, layer.height, layer.width]);

  function addSwatchesToCanvas() {
    if (colors === null || colors.length === 0) return;
    const current = session.get();
    const swatchSize = 56;
    const gap = 8;
    const padding = 10;
    const frameId = fresh();
    const width = colors.length * swatchSize + (colors.length - 1) * gap + padding * 2;
    const height = swatchSize + padding * 2;

    const frame: Layer = {
      ...newLayer(frameId, "Frame", {
        x: layer.x,
        y: layer.y + layer.height + 24,
        width,
        height,
      }),
      name: layer.name + " palette",
      fill: "#ffffff",
      radius: 12,
      layout: {
        direction: "row",
        gap,
        padding,
        align: "center",
        justify: "start",
      },
    };

    const children: Layer[] = colors.map((entry, index) => ({
      ...newLayer(
        fresh(),
        "Rectangle",
        {
          x: padding + index * (swatchSize + gap),
          y: padding,
          width: swatchSize,
          height: swatchSize,
        },
        frameId,
      ),
      name: entry.hex.toUpperCase(),
      fill: entry.hex,
      radius: 8,
    }));

    const committed = session.commitAiBatch(current.file, current.design.activePageId, {
      kind: "add",
      layers: [frame, ...children],
    });

    if (committed) {
      onPlaced(frameId);
      onClose();
    }
  }

  function addAsColorTokens() {
    if (colors === null || colors.length === 0) return;
    const current = session.get();

    const added = session.addExtractedColorTokens(
      current.file,
      colors.map((entry, index) => ({
        name: layer.name + " " + String(index + 1),
        value: entry.hex,
      })),
    );

    if (added > 0) {
      setNotice("Added " + String(added) + (added === 1 ? " color token." : " color tokens."));
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="extract-colors-dialog"
      aria-label="Extract colors"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="extract-colors-head">
        <h2>
          <Palette aria-hidden="true" />
          Extract colors
        </h2>
        <button type="button" aria-label="Close extract colors" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>
      <p className="extract-colors-subtitle">
        Extracted locally from {layer.name} without sending image data over the network.
      </p>
      {error !== null ? (
        <p className="extract-colors-error" role="alert">
          {error}
        </p>
      ) : colors === null ? (
        <p className="extract-colors-status">Analyzing image colors…</p>
      ) : (
        <ul className="extract-colors-list">
          {colors.map((entry) => {
            const label = entry.hex.toUpperCase();
            const percent = Math.max(1, Math.round(entry.share * 100));

            return (
              <li key={entry.hex} className="extract-color-row" data-extracted-color={entry.hex}>
                <span
                  className="extract-color-swatch"
                  style={{ backgroundColor: entry.hex }}
                  aria-hidden="true"
                />
                <span className="extract-color-hex">{label}</span>
                <span className="extract-color-share">{percent}%</span>
                <button
                  type="button"
                  className="extract-color-copy"
                  aria-label={"Copy " + label}
                  onClick={() => {
                    void session.copyColor(entry.hex);
                    setNotice("Copied " + label);
                  }}
                >
                  Copy
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {notice !== null ? <output className="extract-colors-status">{notice}</output> : null}
      <div className="extract-colors-actions">
        <button
          type="button"
          className="extract-colors-secondary"
          disabled={colors === null || colors.length === 0}
          onClick={addAsColorTokens}
        >
          Add color tokens
        </button>
        <button
          type="button"
          className="extract-colors-primary"
          disabled={colors === null || colors.length === 0}
          onClick={addSwatchesToCanvas}
        >
          Add swatches to canvas
        </button>
      </div>
    </dialog>
  );
}
