import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  blurFilter,
  commit,
  copyLayers,
  decodeLayers,
  encodeLayers,
  encodeStyles,
  fromSheet,
  LayerId,
  newLayer,
  paintEdits,
  pasteStyles,
  readDesign,
  readSheet,
  swapPaints,
  writeDesign,
  writeSheet,
  type Layer,
  type Sheet,
} from "./index.ts";

const box = { x: 8, y: 12, width: 120, height: 64 };

const makeLayer = (id: string, kind: Layer["kind"], patch?: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...patch,
});

const sheet = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Compositing", layers });

const expectInvalid = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.flip(effect), (error) => assert.isTrue(Schema.isSchemaError(error)));

it.effect("round-trips compositing fields and rejects invalid values", () =>
  Effect.gen(function* () {
    const border = { color: "#112233", width: 2, opacity: 0.65 };
    const textStroke = { color: "#ff5500", width: 1.5, opacity: 0.3, enabled: true };
    const filters = [blurFilter(6, "layer"), blurFilter(18, "backdrop")] as const;
    const effects = { fillOpacity: 0.4, border, filters } as const;
    const frame = makeLayer("f", "Frame", { ...effects, blendMode: "plus-lighter" });
    const text = makeLayer("text", "Text", { parent: frame.id, textStroke, blendMode: "multiply" });
    const legacy = makeLayer("p", "Rectangle", { border: { color: "#223344", width: 1 } });
    const doc = sheet([frame, text, legacy]);
    const design = fromSheet(doc);
    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
    assert.deepEqual(yield* readSheet(yield* writeSheet(doc)), doc);
    const decoded = yield* decodeLayers(yield* encodeLayers(doc.layers));
    assert.deepEqual(decoded, doc.layers);
    let n = 0;
    const nextId = () => LayerId.make("c" + String(++n));
    const copied = copyLayers(decoded, nextId, () => ({ parent: null, x: 0, y: 0, pins: null }));
    assert.deepEqual(copied.layers[0]?.filters, filters);
    assert.strictEqual(copied.layers[1]?.textStroke?.opacity, 0.3);
    const saved = yield* writeSheet(sheet([legacy]));
    assert.isFalse(/filters|blur|backdropBlur|blendMode|fillOpacity/.test(saved));

    for (const bad of [
      { ...legacy, blur: -1 },
      { ...legacy, backdropBlur: -0.5 },
      { ...legacy, filters: [blurFilter(-1, "layer")] },
      { ...legacy, filters: [blurFilter(4, "layer")], blur: 4 },
      { ...legacy, blendMode: "bogus" },
      { ...legacy, fillOpacity: -0.1 },
      { ...legacy, fillOpacity: 1.1 },
      { ...legacy, border: { color: "#112233", width: 2, opacity: 1.5 } },
      { ...makeLayer("x", "Text"), textStroke: { color: "#112233", width: 1, opacity: -0.2 } },
    ]) {
      yield* expectInvalid(readSheet(JSON.stringify({ ...sheet([]), layers: [bad] })));
    }

    const nan = new Map([[legacy.id, { filters: [blurFilter(Number.NaN, "layer")] }]]);
    yield* expectInvalid(commit(sheet([legacy]), { kind: "change", edits: nan }));
    yield* expectInvalid(encodeStyles({ ...legacy, filters: [blurFilter(-2, "backdrop")] }));
  }),
);

it.effect("swaps paint opacities, keeps legacy omissions and preserves stroke alpha", () =>
  Effect.gen(function* () {
    const border = { color: "#112233", width: 2 };
    const contrast = { color: "#445566", width: 2 };
    const faded = { ...border, opacity: 0.4 };
    const outline = { color: "#00aa00", width: 2, opacity: 0.75, enabled: true };
    const legacy = makeLayer("l", "Rectangle", { fill: "#112233", border: contrast });

    const different = makeLayer("d", "Rectangle", {
      fill: "#112233",
      fillOpacity: 0.4,
      border: border,
    });

    const same = makeLayer("s", "Rectangle", { fill: "#112233", fillOpacity: 0.4, border: faded });

    const text = makeLayer("text", "Text", {
      fill: "#aa0000",
      fillOpacity: 0.25,
      textStroke: outline,
    });

    const start = sheet([legacy, different, same, text]);
    const edits = swapPaints(start.layers);
    assert.isFalse(edits.has(same.id));
    assert.isFalse("fillOpacity" in (edits.get(legacy.id) ?? {}));
    assert.isFalse("opacity" in (edits.get(legacy.id)?.border ?? {}));
    const once = yield* commit(start, { kind: "change", edits });
    const [, swapped, , glyph] = once.layers;
    assert.deepEqual([swapped?.fillOpacity, swapped?.border?.opacity], [1, 0.4]);
    assert.deepEqual([glyph?.fillOpacity, glyph?.textStroke?.opacity], [0.75, 0.25]);
    const twice = yield* commit(once, { kind: "change", edits: swapPaints(once.layers) });
    assert.strictEqual(twice.layers[1]?.fillOpacity, 0.4);
    const recolored = paintEdits(once.layers, "stroke", "#0000ff");
    assert.deepEqual(recolored.get(legacy.id), { border: { width: 2, color: "#0000ff" } });
    const blueText = { textStroke: { width: 2, color: "#0000ff", opacity: 0.25 } };
    assert.deepEqual(recolored.get(text.id), blueText);
  }),
);

it.effect("pastes compositing and stroke opacity across kinds and clears on plain styles", () =>
  Effect.gen(function* () {
    const border = { color: "#123456", width: 3, opacity: 0.8 };
    const filters = [blurFilter(4, "layer"), blurFilter(12, "backdrop")] as const;
    const style = { fillOpacity: 0.35, border, filters } as const;
    const source = makeLayer("s", "Frame", { ...style, blendMode: "overlay" });

    const doc = sheet([
      makeLayer("text", "Text"),
      makeLayer("oval", "Ellipse"),
      makeLayer("group", "Frame", { group: true }),
    ]);

    const all = new Set(doc.layers.map((layer) => layer.id));
    const encoded = yield* encodeStyles(source);
    const pasted = yield* pasteStyles(doc, all, encoded);
    const [text, oval, group] = pasted.layers;
    assert.deepEqual([text?.fillOpacity, text?.textStroke?.opacity], [0.35, 0.8]);
    assert.deepEqual([oval?.filters, oval?.blendMode], [filters, "overlay"]);
    assert.strictEqual(group?.blendMode, undefined);
    assert.strictEqual(yield* pasteStyles(pasted, all, encoded), pasted);
    const cleared = yield* pasteStyles(pasted, all, yield* encodeStyles(makeLayer("p", "Frame")));

    for (const key of ["fillOpacity", "filters", "blendMode"] as const)
      assert.isFalse(key in (cleared.layers[0] ?? {}));
  }),
);
