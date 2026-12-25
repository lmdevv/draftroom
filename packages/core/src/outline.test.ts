import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  LayerId,
  encodeStyles,
  fromSheet,
  newLayer,
  outlineOutset,
  pasteStyles,
  readDesign,
  visibleOutline,
  writeDesign,
  type Layer,
  type Sheet,
} from "./index.ts";

it.effect("round-trips outline alongside border and preserves legacy files without outline", () =>
  Effect.gen(function* () {
    const plain = newLayer(LayerId.make("plain"), "Rectangle", {
      x: 0,
      y: 0,
      width: 100,
      height: 80,
    });

    const styled: Layer = {
      ...newLayer(LayerId.make("styled"), "Frame", { x: 120, y: 0, width: 160, height: 100 }),
      border: { width: 3, style: "solid", color: "#1d4ed8", placement: "inside" },
      outline: {
        width: 4,
        style: "dashed",
        color: "#e11d48",
        opacity: 0.75,
        offset: 6,
        enabled: true,
      },
    };

    const hidden: Layer = {
      ...newLayer(LayerId.make("hidden-outline"), "Ellipse", {
        x: 320,
        y: 0,
        width: 80,
        height: 80,
      }),
      outline: {
        width: 2,
        style: "dotted",
        color: "#059669",
        offset: -3,
        enabled: false,
      },
    };

    const file = fromSheet({ version: 1, name: "Outlines", layers: [plain, styled, hidden] });
    const reopened = yield* readDesign(yield* writeDesign(file));
    assert.deepEqual(reopened, file);
    assert.isUndefined(reopened.pages[0].layers[0]?.outline);
    assert.equal(outlineOutset(styled.outline), 10);
    assert.isUndefined(visibleOutline(hidden.outline));
    assert.equal(outlineOutset(hidden.outline), 0);
    assert.equal(outlineOutset({ width: 2, color: "#000000", offset: -5, enabled: true }), 0);
  }),
);

it.effect("copies and pastes both border and outline together through style transfer", () =>
  Effect.gen(function* () {
    const source: Layer = {
      ...newLayer(LayerId.make("source"), "Rectangle", { x: 0, y: 0, width: 100, height: 80 }),
      border: { width: 2, style: "solid", color: "#0f172a" },
      outline: { width: 3, style: "double", color: "#7c3aed", opacity: 0.9, offset: 4 },
    };

    const target = newLayer(LayerId.make("target"), "Rectangle", {
      x: 150,
      y: 0,
      width: 100,
      height: 80,
    });

    const sheet: Sheet = { version: 1, name: "Styles", layers: [source, target] };
    const clipboard = yield* encodeStyles(source);
    const pasted = yield* pasteStyles(sheet, new Set([target.id]), clipboard);
    assert.deepEqual(pasted.layers[1]?.border, source.border);
    assert.deepEqual(pasted.layers[1]?.outline, source.outline);
  }),
);

it.effect("rejects invalid outline width, opacity, and style", () =>
  Effect.gen(function* () {
    const base = newLayer(LayerId.make("bad"), "Rectangle", {
      x: 0,
      y: 0,
      width: 80,
      height: 80,
    });

    const cases = [
      { ...base, outline: { width: -1, color: "#000000" } },
      { ...base, outline: { width: 2, color: "#000000", opacity: 2 } },
      { ...base, outline: { width: 2, color: "#000000", style: "wavy" } },
      { ...base, outline: { width: 2, color: "nope" } },
    ];

    for (const candidate of cases) {
      const encoded = JSON.stringify({
        version: 1,
        name: "Invalid",
        layers: [candidate],
      });

      assert.isTrue(yield* Effect.isFailure(readDesign(encoded)));
    }
  }),
);
