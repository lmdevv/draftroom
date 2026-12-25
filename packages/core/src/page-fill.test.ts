import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  LayerId,
  PageId,
  activePage,
  changePage,
  defaultPageFill,
  fromSheet,
  newLayer,
  pageFillOf,
  readDesign,
  updatePages,
  writeDesign,
  type Sheet,
} from "./index.ts";

const frame = newLayer(LayerId.make("frame"), "Frame", { x: 20, y: 20, width: 200, height: 140 });

const legacy: Sheet = { version: 1, name: "Poster", layers: [frame] };

it.effect("keeps files without page fill readable and exposes Paper's EEEEEE default", () =>
  Effect.gen(function* () {
    const fromLegacy = yield* readDesign(JSON.stringify(legacy));
    assert.isUndefined(activePage(fromLegacy).fill);
    assert.deepEqual(pageFillOf(activePage(fromLegacy).fill), defaultPageFill);
    assert.deepEqual(defaultPageFill, { color: "#eeeeee", opacity: 1 });

    const serialized = yield* writeDesign(fromLegacy);
    const reopened = yield* readDesign(serialized);
    assert.isUndefined(activePage(reopened).fill);
  }),
);

it.effect(
  "persists independent page fills across pages, updates, and serialization round trips",
  () =>
    Effect.gen(function* () {
      const base = fromSheet(legacy);
      const secondId = PageId.make("second");
      const pair = changePage(base, { kind: "add", id: secondId, name: "Page 2" });

      const dark = { color: "#1e293b", opacity: 0.8 };
      const p3 = { color: "color(display-p3 0.92 0.88 0.82)", opacity: 0.65 };

      const firstEdited = changePage(pair, {
        kind: "fill",
        id: base.activePageId,
        fill: dark,
      });

      const bothEdited = yield* updatePages(firstEdited, [{ pageId: secondId, fill: p3 }]);

      // Identical edits are no-ops.
      assert.strictEqual(
        changePage(bothEdited, { kind: "fill", id: base.activePageId, fill: dark }),
        bothEdited,
      );

      const reopened = yield* readDesign(yield* writeDesign(bothEdited));
      assert.deepEqual(reopened, bothEdited);
      assert.deepEqual(reopened.pages[0].fill, dark);
      assert.deepEqual(reopened.pages[1]?.fill, p3);

      // Clearing page fill restores undefined.
      const cleared = yield* updatePages(reopened, [{ pageId: secondId, fill: null }]);
      assert.isUndefined(cleared.pages[1]?.fill);
      assert.deepEqual(cleared.pages[0].fill, dark);
    }),
);

it.effect("rejects invalid page fill colors and out-of-range opacity", () =>
  Effect.gen(function* () {
    const base = fromSheet(legacy);
    const [first] = base.pages;

    const invalid = [
      { ...base, pages: [{ ...first, fill: { color: "not-a-color", opacity: 1 } }] },
      { ...base, pages: [{ ...first, fill: { color: "#eeeeee", opacity: -0.1 } }] },
      { ...base, pages: [{ ...first, fill: { color: "#eeeeee", opacity: 1.5 } }] },
    ];

    for (const candidate of invalid) {
      assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(candidate))));
    }
  }),
);
