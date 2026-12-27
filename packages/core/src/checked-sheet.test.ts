import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import { checkSheet } from "./checked-sheet.ts";
import { commit, LayerId, newLayer, type Layer, type Sheet } from "./index.ts";
import { documentSchema } from "./model.ts";
import { randomFrom, randomLayers, randomRevision } from "./random-layers.ts";

const wholeCheck = Schema.decodeExit(documentSchema);

const check = (sheet: Sheet) => Effect.runSyncExit(checkSheet(sheet));

const page = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Page", layers });

describe("checking a sheet after an edit", () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    it("decides and answers like the whole schema, run " + String(seed), () => {
      const random = randomFrom(seed);
      let sheet = page(randomLayers(random, 40));
      let refused = 0;

      assert.isTrue(Exit.isSuccess(wholeCheck(sheet)));

      for (let step = 0; step < 150; step += 1) {
        const next = page(randomRevision(random, sheet.layers));
        const quick = check(next);
        const whole = wholeCheck(next);

        assert.strictEqual(Exit.isSuccess(quick), Exit.isSuccess(whole));

        if (Exit.isFailure(whole) || Exit.isFailure(quick)) {
          assert.strictEqual(String(quick), String(whole));
          refused += 1;
          continue;
        }

        assert.deepStrictEqual(quick.value, whole.value);
        sheet = quick.value;
      }

      // Both answers have to come up for the comparison to mean something.
      assert.isAbove(refused, 10);
      assert.isBelow(refused, 140);
    });
  }

  it.effect("keeps every layer that a command did not change", () =>
    Effect.gen(function* () {
      const layers = randomLayers(randomFrom(7), 30);
      const [first] = layers;
      assert.isDefined(first);
      const before = page(layers);
      const edits = new Map([[first.id, { opacity: 0.25 }]]);
      const after = yield* commit(before, { kind: "change", edits });

      assert.strictEqual(after.layers[0]?.opacity, 0.25);
      assert.isTrue(after.layers.slice(1).every((layer, index) => layer === layers[index + 1]));
    }),
  );

  it("still fills in what the schema fills in", () => {
    const layer: Layer = {
      ...newLayer(LayerId.make("shader"), "Rectangle", { x: 0, y: 0, width: 10, height: 10 }),
      fill: { kind: "mesh-gradient", params: {}, colors: ["#ff0000"], speed: 0, paused: true },
    };

    const sheet = page([layer]);
    const quick = check(sheet);

    assert.deepStrictEqual(quick, wholeCheck(sheet));
    assert.deepStrictEqual(check(sheet), quick);
  });
});
