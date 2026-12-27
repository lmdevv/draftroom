import type { LayerFieldsRecord, LayerLink } from "./collab-schema.ts";
import {
  numberProperties,
  numberValue,
  tokenBindingProperties,
  tokenBindingValue,
  type Layer,
} from "./model.ts";

/** The token links of a layer in a shared room. Each property has its own one, like its value. */
function readLinks({ tokenBindings, numberBindings }: LayerFieldsRecord): readonly LayerLink[] {
  return [
    ...tokenBindingProperties.flatMap((property) =>
      property === "fillOpacity"
        ? []
        : [{ field: "tokenBindings" as const, property, value: tokenBindings?.[property] ?? null }],
    ),
    ...numberProperties.map((property) => ({
      field: "numberBindings" as const,
      property,
      value: numberBindings?.[property] ?? null,
    })),
  ];
}

/** The current link of the property that `link` names. */
export function readLink(fields: LayerFieldsRecord, link: LayerLink): LayerLink {
  return link.field === "tokenBindings"
    ? { ...link, value: fields.tokenBindings?.[link.property] ?? null }
    : { ...link, value: fields.numberBindings?.[link.property] ?? null };
}

export function writeLink(fields: LayerFieldsRecord, link: LayerLink): LayerFieldsRecord {
  if (link.field === "tokenBindings") {
    const { tokenBindings: links, ...rest } = fields;
    const tokenBindings = { ...links };

    if (link.value === null) delete tokenBindings[link.property];
    else tokenBindings[link.property] = link.value;

    return Object.keys(tokenBindings).length === 0 ? rest : { ...rest, tokenBindings };
  }

  const { numberBindings: links, ...rest } = fields;
  const numberBindings = { ...links };

  if (link.value === null) delete numberBindings[link.property];
  else numberBindings[link.property] = link.value;

  return Object.keys(numberBindings).length === 0 ? rest : { ...rest, numberBindings };
}

/** The links that an edit changed. */
export function diffLinks(
  before: LayerFieldsRecord,
  next: LayerFieldsRecord,
): readonly LayerLink[] {
  return readLinks(next).filter((link) => readLink(before, link).value !== link.value);
}

/** The value that a link drives, to notice whether someone changed it. */
export function linkedValue(layer: Layer, link: LayerLink): string {
  const value =
    link.field === "tokenBindings"
      ? tokenBindingValue(layer, link.property)
      : numberValue(layer, link.property);

  return JSON.stringify(value ?? null);
}
