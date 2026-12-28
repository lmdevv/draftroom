import { canStyleLayer, type DesignFile, type Layer, type LayerId } from "@draftroom/core";
import { Predicate } from "effect";
import { Scan } from "lucide-react";
import { expandedCorners } from "./corners.ts";
import { NumberField } from "./inspector-fields.tsx";
import { editLayers, shared } from "./inspector-selection.ts";
import { session } from "./session.ts";
import { TokenBindingSelect } from "./token-binding-select.tsx";

const fields = [
  ["topLeft", "Top left", "╭"],
  ["topRight", "Top right", "╮"],
  ["bottomLeft", "Bottom left", "╰"],
  ["bottomRight", "Bottom right", "╯"],
] as const;

const kinds = ["Rectangle", "Ellipse"] as const;

/** Ellipses keep the shape menu but only rectangular surfaces expose their corners. */
export function CornerControls({
  layers,
  themeTokens,
  svgGroups,
}: {
  layers: readonly Layer[];
  themeTokens?: DesignFile["themeTokens"];
  svgGroups?: ReadonlySet<LayerId>;
}) {
  const convertible = layers.filter(
    (layer) =>
      layer.sourceNodeId === undefined && (layer.kind === "Rectangle" || layer.kind === "Ellipse"),
  );

  const targets = layers.filter(
    (layer) =>
      layer.kind === "Rectangle" || (layer.kind === "Frame" && canStyleLayer(layer, svgGroups)),
  );

  if (targets.length === 0 && convertible.length === 0) return null;
  const layerKind = shared(convertible, (layer) => layer.kind);
  const uniform = shared(targets, (layer) => Predicate.isNumber(layer.radius));
  const radius = shared(targets, (layer) => layer.radius);
  const set = (next: number) => editLayers(targets, () => ({ radius: next }));

  return (
    <section>
      <div className="fill-head">
        <h2>Radius</h2>
        {convertible.length > 0 ? (
          <select
            aria-label="Shape"
            title={layerKind === undefined ? "Mixed" : undefined}
            value={layerKind ?? ""}
            onChange={(event) => {
              const picked = kinds.find((item) => item === event.currentTarget.value);

              if (picked && picked !== layerKind)
                session.dispatch({
                  kind: "shape",
                  layerKind: picked,
                  ids: new Set(convertible.map((layer) => layer.id)),
                });
            }}
          >
            {layerKind === undefined ? (
              <option disabled value="">
                –
              </option>
            ) : null}
            {kinds.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {targets.length > 0 ? (
        <div className="corner-controls">
          <div className="corner-actions">
            {uniform !== false ? (
              <NumberField
                label="radius"
                caption="Radius"
                value={Predicate.isNumber(radius) ? radius : undefined}
                onCommit={set}
              />
            ) : (
              <span>Radius</span>
            )}
            <button
              type="button"
              aria-label="Independent corners"
              aria-pressed={uniform === undefined ? "mixed" : !uniform}
              title={
                uniform !== false
                  ? "Edit corners independently"
                  : "Apply top left radius to all corners"
              }
              onClick={() =>
                editLayers(targets, (layer) => {
                  const corners = expandedCorners(layer.radius);

                  return { radius: uniform === false ? corners.topLeft : corners };
                })
              }
            >
              <Scan />
            </button>
            <button
              type="button"
              aria-label="Pill corners"
              title="Pill corners (9999 px)"
              disabled={radius === 9999}
              onClick={() => set(9999)}
            >
              <span className="pill-icon" aria-hidden="true" />
            </button>
          </div>
          {uniform === true ? null : (
            <div className="fields">
              {fields.map(([key, name, caption]) => (
                <NumberField
                  key={key}
                  label={name + " radius"}
                  caption={caption}
                  value={shared(targets, (layer) => expandedCorners(layer.radius)[key])}
                  onCommit={(next) =>
                    editLayers(targets, (layer) => ({
                      radius: { ...expandedCorners(layer.radius), [key]: next },
                    }))
                  }
                />
              ))}
            </div>
          )}
          {(() => {
            const single = targets.length === 1 ? targets[0] : undefined;

            if (single === undefined) return null;

            return Predicate.isNumber(single.radius) ? (
              <TokenBindingSelect
                layerId={single.id}
                property="radius"
                label="Radius token"
                binding={single.tokenBindings?.radius}
                tokens={themeTokens}
              />
            ) : (
              <>
                {fields.map(([key, name]) => (
                  <TokenBindingSelect
                    key={key}
                    layerId={single.id}
                    property={key}
                    label={name + " radius token"}
                    binding={single.tokenBindings?.[key]}
                    tokens={themeTokens}
                  />
                ))}
              </>
            );
          })()}
        </div>
      ) : null}
    </section>
  );
}
