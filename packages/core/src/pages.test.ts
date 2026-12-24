import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  LayerId,
  PageId,
  activePage,
  changePage,
  fromSheet,
  newLayer,
  readDesign,
  withSheet,
  writeDesign,
  type Sheet,
} from "./index.ts";

const art = newLayer(LayerId.make("travel"), "Frame", { x: 40, y: 88, width: 320, height: 180 });

const legacy: Sheet = { version: 1, name: "Atlas", layers: [art] };

const first = fromSheet(legacy);

const id = PageId.make("two");

const pair = changePage(first, { kind: "add", id, name: "Marks" });

it.effect(
  "migrates a single sheet without changing layer IDs and preserves page order on disk",
  () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* readDesign(JSON.stringify(legacy)), first);

      const child = newLayer(LayerId.make("dot"), "Ellipse", {
        x: 30,
        y: 60,
        width: 20,
        height: 20,
      });

      const drawn = withSheet(pair, { ...legacy, layers: [child] });
      const moved = changePage(drawn, { kind: "move", id, index: 0 });
      const renamed = changePage(moved, { kind: "rename", id, name: "  Map key  " });
      const reopened = yield* readDesign(yield* writeDesign(renamed));
      assert.deepEqual(reopened, renamed);
      assert.equal(activePage(reopened).name, "Map key");
      assert.deepEqual(
        reopened.pages.map((page) => page.layers),
        [[child], [art]],
      );
      assert.deepEqual(changePage(reopened, { kind: "delete", id }), first);
    }),
);

it("prevents invalid page edits and chooses an adjacent page after deleting the active page", () => {
  assert.strictEqual(changePage(first, { kind: "delete", id: first.activePageId }), first);
  assert.strictEqual(changePage(pair, { kind: "rename", id, name: " " }), pair);
  assert.strictEqual(changePage(pair, { kind: "add", id, name: "Duplicate" }), pair);
  assert.strictEqual(changePage(pair, { kind: "move", id, index: 2 }), pair);
  const third = PageId.make("third");
  const three = changePage(pair, { kind: "add", id: third, name: "Cover" });
  const selected = changePage(three, { kind: "select", id });
  assert.equal(changePage(selected, { kind: "delete", id }).activePageId, third);
  assert.equal(changePage(three, { kind: "delete", id: third }).activePageId, id);
});

it.effect(
  "rejects corrupt versions, duplicate IDs and cross-page parents instead of dropping layers",
  () =>
    Effect.gen(function* () {
      const [one] = first.pages;
      const two = activePage(pair);

      const child = newLayer(
        LayerId.make("outside"),
        "Rectangle",
        { x: 0, y: 0, width: 20, height: 10 },
        art.id,
      );

      const invalid = [
        { ...first, version: 3 },
        { ...legacy, pages: [one] },
        { ...first, layers: [] },
        { ...first, pages: [] },
        { ...first, activePageId: "missing" },
        { ...first, pages: [one, one] },
        { ...first, pages: [one, { ...two, name: " " }] },
        { ...first, pages: [one, { ...two, layers: [art] }] },
        { ...first, pages: [one, { ...two, layers: [child] }] },
      ];

      for (const input of invalid)
        assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(input))));
    }),
);
