import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import {
  ColorTokenId,
  designWriter,
  DividerId,
  isDesign,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  writeDesign,
  type DesignFile,
} from "./index.ts";
import { randomFrom, randomLayers, randomRevision, type Random } from "./random-layers.ts";

const token = (name: string, value: string) => ({ id: ColorTokenId.make(name), name, value });

function startFile(random: Random): DesignFile {
  return {
    version: 2,
    name: 'A "file"',
    activePageId: PageId.make("one"),
    pages: [
      { id: PageId.make("one"), name: "One", layers: randomLayers(random, 25) },
      { id: PageId.make("two"), name: "Two", icon: "junk", layers: randomLayers(random, 10) },
    ],
    colorTokens: [token("brand", "#112233")],
  };
}

/** Change the layers of a page, or something about the file around them. */
function revise(random: Random, file: DesignFile): DesignFile {
  const [first, second, ...rest] = file.pages;

  if (second === undefined) return startFile(random);

  switch (random.below(12)) {
    case 0:
      return { ...file, name: "Renamed " + String(random.below(9)) };
    case 1:
      return { ...file, activePageId: PageId.make(random.chance(0.7) ? "two" : "nowhere") };
    case 2:
      return { ...file, pages: [second, first, ...rest] };
    case 3:
      return { ...file, dividers: [{ id: DividerId.make("line"), index: random.below(4) }] };
    case 4:
      // A layer that uses the token no longer matches it after this.
      return { ...file, colorTokens: [token("brand", random.chance(0.5) ? "#445566" : "#112233")] };
    case 5: {
      const bound = {
        ...newLayer(LayerId.make("bound"), "Rectangle", { x: 0, y: 0, width: 9, height: 9 }),
        fill: "#112233",
        fillToken: ColorTokenId.make(random.chance(0.8) ? "brand" : "gone"),
      };

      return { ...file, pages: [{ ...first, layers: [...first.layers, bound] }, second, ...rest] };
    }

    case 6: {
      // The same layer on two pages.
      const twice = first.layers.slice(0, 1);

      return { ...file, pages: [first, { ...second, layers: [...second.layers, ...twice] }] };
    }

    case 7:
      return {
        ...file,
        pages: [first, { ...second, layers: randomRevision(random, second.layers) }],
      };
    default:
      return {
        ...file,
        pages: [{ ...first, layers: randomRevision(random, first.layers) }, second, ...rest],
      };
  }
}

describe("writing one version of a document after another", () => {
  for (const seed of [11, 12, 13, 14, 15, 16]) {
    it("gives the text or the error of the whole schema, run " + String(seed), () => {
      const random = randomFrom(seed);
      const write = designWriter();
      let file = startFile(random);
      let refused = 0;

      assert.isTrue(isDesign(file));

      for (let step = 0; step < 150; step += 1) {
        const next = revise(random, file);
        const quick = Effect.runSyncExit(write(next));
        const whole = Effect.runSyncExit(writeDesign(next));

        if (Exit.isFailure(whole)) {
          assert.strictEqual(String(quick), String(whole));
          refused += 1;
          continue;
        }

        assert.deepStrictEqual(quick, whole);
        file = next;
      }

      // Both answers have to come up for the comparison to mean something.
      assert.isAbove(refused, 10);
      assert.isBelow(refused, 140);
    });
  }

  it.effect("writes text that opens as the same document", () =>
    Effect.gen(function* () {
      const file = startFile(randomFrom(17));
      const write = designWriter();
      yield* write(file);

      assert.deepStrictEqual(yield* readDesign(yield* write(file)), file);
    }),
  );
});
