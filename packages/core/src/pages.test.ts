import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  LayerId,
  PageId,
  DividerId,
  arrangePages,
  updatePages,
  pageList,
  activePage,
  changePage,
  fromSheet,
  isDesign,
  isDesignIncremental,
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

const line = { type: "divider", id: DividerId.make("section") } as const;

const top = { type: "divider", id: DividerId.make("first") } as const;

const bottom = { type: "divider", id: DividerId.make("last") } as const;

it.effect("persists icons and separators without treating them as canvases", () =>
  Effect.gen(function* () {
    const cover = first.activePageId;

    const edited = yield* updatePages(pair, [
      { pageId: cover, name: "Atlas", icon: "arrow" },
      { pageId: id, icon: "design" },
    ]);

    const sorted = yield* arrangePages(edited, [top, id, line, cover, bottom], []);
    const restored = yield* readDesign(yield* writeDesign(sorted));
    assert.deepEqual(restored, sorted);
    assert.deepEqual(
      pageList(restored).map((item) => item.id),
      [top.id, id, line.id, cover, bottom.id],
    );
    assert.equal(activePage(restored).icon, "design");
    assert.deepEqual(restored.pages[1]?.layers, [art]);
    const moved = changePage(restored, { kind: "move", id, index: 2 });
    assert.deepEqual(
      pageList(moved).map((item) => item.id),
      [top.id, line.id, id, cover, bottom.id],
    );

    const raised = changePage(restored, { kind: "move", id: line.id, index: 0 });
    assert.deepEqual(
      pageList(raised).map((item) => item.id),
      [line.id, top.id, id, cover, bottom.id],
    );

    const copy = DividerId.make("copy");
    const doubled = changePage(restored, { kind: "insertDivider", id: copy, after: line.id });
    assert.deepEqual(
      pageList(doubled).map((item) => item.id),
      [top.id, id, line.id, copy, cover, bottom.id],
    );

    const created = changePage(moved, {
      kind: "add",
      id: PageId.make("new"),
      name: "More",
      focus: "preserve",
    });

    assert.equal(created.activePageId, id);
    assert.deepEqual(
      pageList(created).map((item) => item.id),
      [top.id, line.id, id, "new", cover, bottom.id],
    );
    const removed = changePage(restored, { kind: "delete", id });
    assert.equal(removed.activePageId, cover);
    assert.strictEqual(changePage(removed, { kind: "delete", id: cover }), removed);
    const cleared = yield* arrangePages(removed, [cover], [bottom.id, top.id, line.id]);
    assert.deepEqual(cleared, {
      ...first,
      pages: [{ ...first.pages[0], name: "Atlas", icon: "arrow" }],
    });
    const reset = yield* updatePages(cleared, [{ pageId: cover, icon: null, name: "Canvas" }]);
    assert.deepEqual(reset, first);
    assert.strictEqual(yield* updatePages(first, [{ pageId: cover, icon: null }]), first);
    assert.strictEqual(yield* arrangePages(first, [cover], []), first);
  }),
);

it.effect("rejects stale arrangements, collisions and malformed page metadata", () =>
  Effect.gen(function* () {
    const cover = first.activePageId;
    const file = yield* arrangePages(pair, [id, line, cover], []);

    for (const order of [
      [id, cover],
      [cover, line.id],
      [id, cover, line.id, id],
      [cover, line.id, "unknown"],
      [id, line, cover],
      [id, line.id, cover, line],
    ]) {
      assert.isTrue(yield* Effect.isFailure(arrangePages(file, order, [])));
    }

    for (const remove of [
      [line.id, line.id],
      [DividerId.make(cover)],
      [DividerId.make("absent")],
    ]) {
      assert.isTrue(yield* Effect.isFailure(arrangePages(file, [id, cover], remove)));
    }

    for (const pageId of [id, PageId.make(line.id)]) {
      assert.isTrue(
        yield* Effect.isFailure(
          updatePages(file, [
            { pageId: id, name: "Lost" },
            { pageId, icon: "check" },
          ]),
        ),
      );
    }

    const position = { id: line.id, index: 1 };

    for (const dividers of [
      [{ ...position, index: -1 }],
      [{ ...position, index: 3 }],
      [{ ...position, id: cover }],
      [position, { ...position, index: 2 }],
      [position, { id: "new", index: 0 }],
      [position, { id: "new", index: 1 }],
    ]) {
      assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify({ ...file, dividers }))));
    }

    assert.isTrue(
      yield* Effect.isFailure(
        readDesign(JSON.stringify({ ...first, pages: [{ ...first.pages[0], icon: "unknown" }] })),
      ),
    );
  }),
);

it("checks page fills in the incremental check as strictly as in the full one", () => {
  const filled = changePage(first, {
    kind: "fill",
    id: first.activePageId,
    fill: { color: "#123456", opacity: 1 },
  });

  const broken = structuredClone(filled);
  Reflect.set(broken.pages[0], "fill", "not a color");
  const trusted = new Set(broken.pages[0].layers);

  assert.isTrue(isDesignIncremental(filled, new Set(filled.pages[0].layers)));
  assert.isFalse(isDesign(broken));
  assert.isFalse(isDesignIncremental(broken, trusted));
});

it.effect("round-trips the junk page icon", () =>
  Effect.gen(function* () {
    const updated = yield* updatePages(first, [{ pageId: first.activePageId, icon: "junk" }]);
    const restored = yield* readDesign(yield* writeDesign(updated));
    assert.strictEqual(activePage(restored).icon, "junk");
  }),
);
