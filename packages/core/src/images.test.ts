import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  decodeLayers,
  encodeLayers,
  encodeStyles,
  fromSheet,
  ImageFill,
  LayerId,
  newLayer,
  pasteStyles,
  readDesign,
  writeDesign,
  type Sheet,
} from "./index.ts";

const src =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

const fill = ImageFill.make({
  kind: "image",
  src,
  width: 1,
  height: 1,
  fit: "contain",
  crop: { x: -0.25, y: 0, width: 1.5, height: 1 },
});

const box = { x: 0, y: 0, width: 64, height: 64 };

const tile = { ...newLayer(LayerId.make("tile"), "Rectangle", box), fill, fillOpacity: 0.5 };

const target = newLayer(LayerId.make("label"), "Text", box);

const sheet: Sheet = { version: 1, name: "Swatch", layers: [tile, target] };

it.effect(
  "keeps the embedded asset and crop across document, layer clipboard and style transfers",
  () =>
    Effect.gen(function* () {
      const design = fromSheet(sheet);
      assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers(sheet.layers)), sheet.layers);
      const applied = yield* pasteStyles(sheet, new Set([target.id]), yield* encodeStyles(tile));
      assert.deepEqual(applied.layers[1]?.fill, fill);
      assert.strictEqual(applied.layers[1]?.fillOpacity, 0.5);
    }),
);

it.effect(
  "refuses remote or active sources, injected markup, invalid dimensions and malformed crops",
  () =>
    Effect.gen(function* () {
      for (const invalid of [
        { src: "https://example.invalid/image.png" },
        { src: "data:image/svg+xml;base64,PHN2Zy8+" },
        { src: src.replace("png", "jpeg") },
        { src: src + '"/>x' },
        { src: src.slice(0, -1) },
        { width: 0 },
        { height: 0.5 },
        { fit: "repeat" },
        { crop: { x: 0, y: 0, width: -1, height: 1 } },
      ]) {
        const candidate = { ...sheet, layers: [{ ...tile, fill: { ...fill, ...invalid } }] };
        assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(candidate))));
      }
    }),
);
