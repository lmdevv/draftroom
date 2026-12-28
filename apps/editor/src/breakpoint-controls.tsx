import { RichText } from "./text-runs.tsx";
import "./breakpoint-controls.css";
import { useRef, useState, type ReactElement, type ReactNode, type SubmitEvent } from "react";
import { Check, Columns3, Minus, Plus } from "lucide-react";
import {
  BreakpointId,
  defaultBreakpointPresets,
  resizeArtboardToWidth,
  sortBreakpoints,
  typographyOf,
  type Breakpoint,
  type Layer,
  type LayerId,
  type Sheet,
  isHollow,
  leadsOverlap,
} from "@draftroom/core";
import { borderOverlay, innerMinHeight, innerRadius } from "./borders.ts";
import { axis, indexScene, type Scene, drawnScene } from "./geometry.ts";
import { frameStyle, layerStyle } from "./layer-style.ts";
import { PathArt } from "./path-art.tsx";
import { session } from "./session.ts";
import { copyStyle } from "./typography.ts";

/** Formats a pixel width concisely for inspector chips, badges, and preview headers. */
export function formatBreakpointWidth(width: number): string {
  return String(Number(width.toFixed(2)));
}

function BreakpointRow({
  artboardId,
  breakpoint,
  active,
  onError,
}: {
  readonly artboardId: LayerId;
  readonly breakpoint: Breakpoint;
  readonly active: boolean;
  readonly onError: (message: string | null) => void;
}): ReactElement {
  const formattedWidth = formatBreakpointWidth(breakpoint.width);

  return (
    <li
      className="breakpoint-row"
      data-breakpoint-row={breakpoint.id}
      data-active={active ? "true" : undefined}
    >
      <button
        type="button"
        className="breakpoint-activate"
        aria-label={"Activate " + breakpoint.label + " breakpoint"}
        aria-pressed={active}
        title={"Switch to " + breakpoint.label + " (" + formattedWidth + "px)"}
        onClick={() => {
          onError(session.breakpoint({ kind: "select", artboardId, id: breakpoint.id }));
        }}
      >
        <Check aria-hidden="true" />
      </button>
      <input
        type="text"
        className="breakpoint-name-input"
        aria-label={breakpoint.label + " label"}
        key={breakpoint.id + ":" + breakpoint.label}
        defaultValue={breakpoint.label}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.currentTarget.value = breakpoint.label;
            event.currentTarget.blur();
          } else if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          const label = event.currentTarget.value.trim();

          if (label === breakpoint.label) {
            event.currentTarget.value = breakpoint.label;

            return;
          }

          const error = session.breakpoint({
            kind: "update",
            artboardId,
            id: breakpoint.id,
            label,
          });

          if (error !== null) {
            event.currentTarget.value = breakpoint.label;
            onError(error);
          } else {
            onError(null);
          }
        }}
      />
      <label className="breakpoint-width-field">
        <input
          type="number"
          min={1}
          step="any"
          aria-label={breakpoint.label + " width"}
          key={breakpoint.id + ":" + String(breakpoint.width)}
          defaultValue={formattedWidth}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.currentTarget.value = formattedWidth;
              event.currentTarget.blur();
            } else if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
          onBlur={(event) => {
            const width = event.currentTarget.valueAsNumber;

            if (!Number.isFinite(width) || width <= 0) {
              event.currentTarget.value = formattedWidth;
              onError("Enter a positive breakpoint width.");

              return;
            }

            if (width === breakpoint.width) {
              event.currentTarget.value = formattedWidth;
              onError(null);

              return;
            }

            const error = session.breakpoint({
              kind: "update",
              artboardId,
              id: breakpoint.id,
              width,
            });

            if (error !== null) {
              event.currentTarget.value = formattedWidth;
              onError(error);
            } else {
              onError(null);
            }
          }}
        />
        <span aria-hidden="true">px</span>
      </label>
      <button
        type="button"
        className="breakpoint-remove"
        aria-label={"Remove " + breakpoint.label + " breakpoint"}
        title={"Remove " + breakpoint.label}
        onClick={() => {
          onError(session.breakpoint({ kind: "remove", artboardId, id: breakpoint.id }));
        }}
      >
        <Minus aria-hidden="true" />
      </button>
    </li>
  );
}

/** Inspector section for managing responsive breakpoint presets, custom widths, and live comparison. */
export function BreakpointControls({
  layer,
  previewing,
  onTogglePreview,
}: {
  readonly layer: Layer;
  readonly previewing: boolean;
  readonly onTogglePreview: () => void;
}): ReactElement {
  const nameRef = useRef<HTMLInputElement>(null);
  const widthRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const breakpoints = sortBreakpoints(layer.breakpoints ?? []);

  function findPreset(preset: Breakpoint): Breakpoint | undefined {
    return breakpoints.find(
      (item) => item.id === preset.id || item.label.toLowerCase() === preset.label.toLowerCase(),
    );
  }

  function applyPreset(preset: Breakpoint) {
    const existing = findPreset(preset);

    if (existing !== undefined) {
      setError(session.breakpoint({ kind: "select", artboardId: layer.id, id: existing.id }));

      return;
    }

    setError(
      session.breakpoint({
        kind: "add",
        artboardId: layer.id,
        breakpoint: preset,
        activate: true,
      }),
    );
  }

  function handleCustomSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const label = nameRef.current?.value.trim() ?? "";
    const width = widthRef.current?.valueAsNumber ?? Number.NaN;

    if (label === "" || !Number.isFinite(width) || width <= 0) {
      setError("Enter a non-empty breakpoint name and a positive width.");

      return;
    }

    const failure = session.breakpoint({
      kind: "add",
      artboardId: layer.id,
      breakpoint: { id: BreakpointId.make(crypto.randomUUID()), label, width },
      activate: true,
    });

    setError(failure);

    if (failure === null) {
      if (nameRef.current !== null) nameRef.current.value = "";

      if (widthRef.current !== null) widthRef.current.value = "";
    }
  }

  return (
    <section className="breakpoint-controls" aria-label="Breakpoints">
      <div className="fill-head">
        <h2>Breakpoints</h2>
      </div>
      <div className="breakpoint-presets">
        {defaultBreakpointPresets.map((preset) => {
          const existing = findPreset(preset);
          const isActive = existing !== undefined && layer.activeBreakpoint === existing.id;

          return (
            <button
              key={preset.id}
              type="button"
              className="breakpoint-preset"
              aria-pressed={isActive}
              data-defined={existing !== undefined ? "true" : undefined}
              title={
                existing !== undefined
                  ? "Switch to " +
                    existing.label +
                    " (" +
                    formatBreakpointWidth(existing.width) +
                    "px)"
                  : "Add " + preset.label + " preset (" + String(preset.width) + "px)"
              }
              onClick={() => applyPreset(preset)}
            >
              <span>{preset.label}</span>
              <span>{preset.width}</span>
            </button>
          );
        })}
      </div>
      {breakpoints.length > 0 ? (
        <ul className="breakpoint-list">
          {breakpoints.map((breakpoint) => (
            <BreakpointRow
              key={breakpoint.id}
              artboardId={layer.id}
              breakpoint={breakpoint}
              active={layer.activeBreakpoint === breakpoint.id}
              onError={setError}
            />
          ))}
        </ul>
      ) : null}
      <form className="breakpoint-form" noValidate onSubmit={handleCustomSubmit}>
        <label className="field">
          <input
            ref={nameRef}
            type="text"
            aria-label="Breakpoint name"
            placeholder="Custom name"
            onInput={() => {
              if (error !== null) setError(null);
            }}
          />
        </label>
        <label className="field">
          <input
            ref={widthRef}
            type="number"
            min={1}
            step="any"
            aria-label="Breakpoint width"
            placeholder="Width"
            onInput={() => {
              if (error !== null) setError(null);
            }}
          />
        </label>
        <button type="submit" className="breakpoint-add" aria-label="Add breakpoint">
          <Plus aria-hidden="true" />
        </button>
      </form>
      {breakpoints.length > 0 ? (
        <button
          type="button"
          className="breakpoint-preview-toggle"
          aria-pressed={previewing}
          onClick={onTogglePreview}
        >
          <Columns3 aria-hidden="true" />
          Side-by-side preview
        </button>
      ) : null}
      {error !== null ? (
        <p className="breakpoint-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function renderPreviewBranch(scene: Scene, node: Layer, parent: Layer | undefined): ReactNode {
  if (node.hidden) return null;
  const text = node.kind === "Text";
  const type = text ? typographyOf(node) : undefined;
  const frame = node.kind === "Frame";
  const direction = axis(node);

  const baseStyle = layerStyle(node, parent, {
    hollow: isHollow(node, scene.children.get(node.id)),
    roundRelative: true,
    overlap: {
      leads: leadsOverlap(parent, node, scene.children.get(node.parent)),
    },
  });

  const edge = borderOverlay(node);

  const rootStyle =
    parent === undefined
      ? {
          ...baseStyle,
          position: "relative" as const,
          left: 0,
          top: 0,
          transform: undefined,
        }
      : baseStyle;

  return (
    <div
      key={node.id}
      className="breakpoint-preview-node"
      data-preview-layer={node.id}
      data-preview-name={node.name}
      style={{
        ...rootStyle,
        ...(node.kind === "Text" && {
          fontSize: node.fontSize,
          fontWeight: node.bold ? 800 : 400,
        }),
      }}
    >
      {node.path ? <PathArt path={node.path} layer={node} /> : null}
      {type !== undefined ? (
        <span
          className="copy"
          data-final-line={node.text === "" || node.text.endsWith("\n") ? true : undefined}
          style={copyStyle(node)}
        >
          <RichText text={node.text} runs={node.runs} type={type} />
        </span>
      ) : null}
      {frame ? (
        <div
          className="breakpoint-preview-contents"
          style={{
            position: direction === undefined ? "absolute" : "relative",
            height:
              direction === undefined || node.heightSizing?.mode === "hug" ? undefined : "100%",
            minHeight: direction === undefined ? undefined : innerMinHeight(node),
            borderRadius: innerRadius(node),
            ...frameStyle(node),
          }}
        >
          {scene.children.get(node.id)?.map((child) => renderPreviewBranch(scene, child, node))}
        </div>
      ) : null}
      {edge ? <span aria-hidden="true" data-border={node.border?.placement} style={edge} /> : null}
    </div>
  );
}

/**
 * Renders live side-by-side breakpoint previews beneath an artboard on the canvas so
 * designers can inspect flex, grid, and pinned child reflow across every defined width.
 */
export function BreakpointPreviewStrip({
  doc,
  artboard,
  zoom,
  onSelectBreakpoint,
}: {
  readonly doc: Sheet;
  readonly artboard: Layer;
  readonly zoom: number;
  readonly onSelectBreakpoint: (id: BreakpointId) => void;
}): ReactElement | null {
  const breakpoints = sortBreakpoints(artboard.breakpoints ?? []);

  if (breakpoints.length === 0) return null;

  return (
    <div
      className="breakpoint-preview-strip"
      data-breakpoint-preview-strip={artboard.id}
      style={{
        left: artboard.x,
        top: artboard.y + artboard.height + 56,
      }}
    >
      {breakpoints.map((breakpoint) => {
        const previewSheet = resizeArtboardToWidth(doc, artboard.id, breakpoint.width);
        const previewScene = drawnScene(indexScene(previewSheet));
        const root = previewScene.byId.get(artboard.id);

        if (root === undefined) return null;
        const isActive = artboard.activeBreakpoint === breakpoint.id;
        const formattedWidth = formatBreakpointWidth(breakpoint.width);

        return (
          <div
            key={breakpoint.id}
            className="breakpoint-preview-card"
            data-breakpoint-preview={breakpoint.id}
            data-breakpoint-width={breakpoint.width}
            data-active={isActive ? "true" : undefined}
          >
            <button
              type="button"
              className="breakpoint-preview-header"
              aria-label={"Preview " + breakpoint.label + " (" + formattedWidth + "px)"}
              style={{ transform: "scale(" + String(1 / zoom) + ")" }}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onSelectBreakpoint(breakpoint.id);
              }}
            >
              <span>{breakpoint.label}</span>
              <span>{formattedWidth}px</span>
            </button>
            <div className="breakpoint-preview-stage">
              {renderPreviewBranch(previewScene, root, undefined)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
