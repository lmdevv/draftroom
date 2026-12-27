import { Effect, Equal, Exit, Schema } from "effect";
import { documentSchema, Layer, sheetHeader, validTree, type Sheet } from "./model.ts";

const decodeSheet = Schema.decodeEffect(documentSchema);

const decodeHeader = Schema.decodeExit(sheetHeader);

const decodeLayer = Schema.decodeExit(Layer);

/**
 * Layers that the schema accepted as they are, without filling anything in or leaving anything out.
 * Nothing changes a layer in place, so the answer holds for as long as the object exists.
 */
const accepted = new WeakSet<Layer>();

/**
 * Check a sheet as `documentSchema` does, but ask the schema only about layers it has not seen.
 *
 * Unchanged layers stay the same objects. The canvas skips those when it renders, and undo steps
 * share them instead of each holding a copy of the page. Whatever this check does not accept goes
 * through the whole schema, which decides and explains.
 */
export function checkSheet(sheet: Sheet): Effect.Effect<Sheet, Schema.SchemaError> {
  return Effect.suspend(() => {
    const header = decodeHeader(sheet);

    if (Exit.isFailure(header)) return decodeSheet(sheet);
    const layers: Layer[] = [];

    for (const layer of sheet.layers) {
      if (accepted.has(layer)) {
        layers.push(layer);
        continue;
      }

      const decoded = decodeLayer(layer);

      if (Exit.isFailure(decoded)) return decodeSheet(sheet);

      if (Equal.equals(decoded.value, layer)) {
        accepted.add(layer);
        layers.push(layer);
      } else layers.push(decoded.value);
    }

    const checked = { ...header.value, layers };

    return validTree(checked) ? Effect.succeed(checked) : decodeSheet(sheet);
  });
}
