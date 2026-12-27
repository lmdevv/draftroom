import { assert, describe, it } from "@effect/vitest";
import {
  applyPatch,
  captureUndoEntry,
  ClientId,
  ColorTokenId,
  designToReplica,
  diffReplica,
  isDesign,
  normalizeReplica,
  OperationSeq,
  PageId,
  ServerSeq,
  ThemeModeId,
  type DesignFile,
  type Replica,
} from "./index.ts";
import { randomFrom, randomLayers, randomRevision, type Random } from "./random-layers.ts";

const night = ThemeModeId.make("night");

const brand = ColorTokenId.make("brand");

function startFile(random: Random): DesignFile {
  const layers = randomLayers(random, 40);

  return {
    version: 2,
    name: "Room",
    activePageId: PageId.make("one"),
    pages: [{ id: PageId.make("one"), name: "One", layers }],
    themeModes: [{ id: night, name: "Night" }],
    colorTokens: [{ id: brand, name: "Brand", value: "#112233" }],
  };
}

/** The next version of the file, or undefined when it would not be a valid one. */
function revise(random: Random, file: DesignFile): DesignFile | undefined {
  const [first] = file.pages;
  let next: DesignFile = file;

  switch (random.below(10)) {
    case 0: {
      const { themeModes: _modes, ...rest } = file;
      next =
        file.themeModes === undefined
          ? { ...file, themeModes: [{ id: night, name: "Night" }] }
          : rest;
      break;
    }

    case 1:
      next = {
        ...file,
        pages: [
          {
            ...first,
            layers: first.layers.map((layer) =>
              layer.kind === "Frame" && random.chance(0.2) ? { ...layer, themeMode: night } : layer,
            ),
          },
        ],
      };
      break;
    case 2:
      next = {
        ...file,
        pages: [
          {
            ...first,
            layers: first.layers.map((layer) =>
              layer.fillToken === undefined && layer.group !== true && random.chance(0.1)
                ? { ...layer, fill: "#112233", fillToken: brand }
                : layer,
            ),
          },
        ],
      };
      break;
    default:
      next = { ...file, pages: [{ ...first, layers: randomRevision(random, first.layers) }] };
  }

  return isDesign(next) ? next : undefined;
}

/** A copy has no object in common with the original, so nothing about it can be remembered. */
const afresh = <Value>(value: Value): Value => structuredClone(value);

describe("reading a room again after a change", () => {
  for (const seed of [21, 22, 23, 24, 25, 26]) {
    it("compares and reads like the first time, run " + String(seed), () => {
      const random = randomFrom(seed);
      let file = startFile(random);
      let replica: Replica = designToReplica(file);
      let changes = 0;

      for (let step = 1; step <= 120; step += 1) {
        const next = revise(random, file);

        if (next === undefined) continue;
        const opId = { clientId: ClientId.make("ada"), seq: OperationSeq.make(step) };
        const patch = diffReplica(replica, next, opId);

        assert.deepStrictEqual(patch, diffReplica(afresh(replica), afresh(next), opId));
        assert.deepStrictEqual(
          captureUndoEntry(replica, patch),
          captureUndoEntry(afresh(replica), afresh(patch)),
        );
        replica = applyPatch(replica, patch, ServerSeq.make(step));
        const read = normalizeReplica(replica, next.activePageId);

        assert.deepStrictEqual(read, normalizeReplica(afresh(replica), next.activePageId));
        assert.isTrue(isDesign(read));

        if (patch.ops.length > 0) changes += 1;
        // Sometimes the own edit stays, and sometimes the server's copy arrives.
        file = random.chance(0.5) ? next : read;
      }

      assert.isAbove(changes, 20);
    });
  }

  it("gives the same objects for layers that nobody changed", () => {
    const file = startFile(randomFrom(27));
    const replica = designToReplica(file);
    const before = normalizeReplica(replica);
    const [page] = before.pages;
    const [layer, ...others] = page.layers;
    assert.isDefined(layer);

    const moved: DesignFile = {
      ...before,
      pages: [{ ...page, layers: [{ ...layer, x: 777 }, ...others] }],
    };

    const patch = diffReplica(replica, moved, {
      clientId: ClientId.make("ben"),
      seq: OperationSeq.make(1),
    });

    const [after] = normalizeReplica(applyPatch(replica, patch)).pages;

    assert.strictEqual(after.layers.find(({ id }) => id === layer.id)?.x, 777);
    assert.deepStrictEqual(
      after.layers.filter((item, index) => item !== page.layers[index]).map(({ id }) => id),
      [layer.id],
    );
  });
});
