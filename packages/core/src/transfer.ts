import { Schema, SchemaGetter, SchemaTransformation } from "effect";
import { MigratedLayer, validTree, type Layer } from "./model.ts";
import { freezeFill } from "./resize.ts";

/** Identifies portable Draftroom layer clipboard payloads. */
export const layerClipboardMarker = "Draftroom layers v";

const layerClipboardPrefix = layerClipboardMarker + "1\n";

function validClipboardTree(layers: readonly Layer[]): boolean {
  const normalized: Layer[] = [];

  for (const layer of layers) {
    if (layer.parent === null) {
      if (layer.hidden || layer.locked) return false;
      const { pins: _pins, ...rest } = layer;
      normalized.push({ ...rest, ...freezeFill(rest) });
    } else {
      normalized.push(layer);
    }
  }

  return validTree({ layers: normalized });
}

const clipboardLayers = Schema.Array(MigratedLayer).check(
  Schema.isNonEmpty(),
  Schema.makeFilter(validClipboardTree),
);

/** Wraps a JSON-encoded schema with CRLF normalization and a versioned header line. */
export function prefixedClipboard<S extends Schema.Constraint>(prefix: string, schema: S) {
  return Schema.String.pipe(
    Schema.decode({
      decode: SchemaGetter.transform((text) => text.replaceAll("\r\n", "\n")),
      encode: SchemaGetter.passthrough(),
    }),
    Schema.check(Schema.isStartingWith(prefix)),
    Schema.decodeTo(
      Schema.fromJsonString(schema),
      SchemaTransformation.transform({
        decode: (text) => text.slice(prefix.length),
        encode: (json) => `${prefix}${json}`,
      }),
    ),
  );
}

const clipboardText = prefixedClipboard(layerClipboardPrefix, clipboardLayers);

/** Preserve root pins on the clipboard so pasted children can reattach in another frame. */
export const encodeLayers = Schema.encodeEffect(clipboardText);

/** Reject unsupported versions, unknown fields and malformed branches before insertion. */
export const decodeLayers = Schema.decodeEffect(clipboardText, { onExcessProperty: "error" });
