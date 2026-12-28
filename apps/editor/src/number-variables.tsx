import { useState } from "react";
import {
  numberProperties,
  numberValue,
  lowestGap,
  NumberVariableId,
  type Layer,
  type LayerId,
  type NumberVariable,
  type NumberProperty,
  canStyleLayer,
} from "@draftroom/core";
import { NumberField, SelectField } from "./inspector-fields.tsx";
import { session } from "./session.ts";
import { TokenControls } from "./token-controls.tsx";

function propertyNames(layer: Layer): Record<NumberProperty, string> {
  const column = layer.layout?.direction === "column";
  const wrap = layer.layout?.direction === "grid" || layer.layout?.wrap?.enabled === true;

  return {
    gap: wrap ? (column ? "Row gap" : "Column gap") : "Gap",
    lineGap: column ? "Column gap" : "Row gap",
    width: "Width",
    height: "Height",
    padding: "Padding",
    radius: "Radius",
    topLeft: "Top left",
    topRight: "Top right",
    bottomRight: "Bottom right",
    bottomLeft: "Bottom left",
  };
}

/** Select the affected property before creating, binding or editing a file-wide variable. */
export function NumberVariables({
  layer,
  variables,
  svgGroups,
}: {
  layer: Layer;
  variables: readonly NumberVariable[];
  svgGroups?: ReadonlySet<LayerId>;
}) {
  const [selected, select] = useState<NumberProperty | undefined>(() =>
    numberProperties.find((key) => layer.numberBindings?.[key] !== undefined),
  );

  if (!canStyleLayer(layer, svgGroups)) return null;
  const names = propertyNames(layer);

  const options = numberProperties.flatMap((key) => {
    const value = numberValue(layer, key);

    if (value === undefined) return [];
    const linked = layer.numberBindings?.[key] !== undefined;

    return [
      {
        value: key,
        label: names[key] + " · " + String(Number(value.toFixed(2))) + " px" + (linked ? " •" : ""),
      },
    ];
  });

  const property = options.find(({ value }) => value === selected)?.value ?? options[0]?.value;

  if (property === undefined) return null;
  const binding = layer.numberBindings?.[property];

  return (
    <section className="number-variables">
      <h2>Variables</h2>
      <SelectField label="Property" value={property} options={options} onChange={select} />
      <TokenControls<NumberVariableId, number>
        key={JSON.stringify([property, binding])}
        layerId={layer.id}
        binding={binding}
        kind="number"
        tokens={variables}
        identify={(id) => NumberVariableId.make(id)}
        dispatch={(command) =>
          session.numberVariable("layerId" in command ? { ...command, property } : command)
        }
        renderFields={(value, change) => (
          <NumberField
            label="Variable value"
            caption="Pixels"
            min={property === "gap" || property === "lineGap" ? lowestGap : 0}
            value={value}
            onCommit={change}
          />
        )}
      />
    </section>
  );
}
