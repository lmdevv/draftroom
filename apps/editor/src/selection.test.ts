import { assert, it } from "vitest";
import { LayerId, newLayer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { pointerTarget, protectionEdits } from "./selection.ts";

const box = { x: 0, y: 0, width: 120, height: 120 };

const page = newLayer(LayerId.make("page"), "Frame", box);

const deck = newLayer(LayerId.make("deck"), "Frame", box, page.id);

const row = { ...newLayer(LayerId.make("row"), "Frame", box, deck.id), group: true as const };

const badge = newLayer(LayerId.make("badge"), "Ellipse", box, row.id);

const tag = newLayer(LayerId.make("tag"), "Text", box, row.id);

const caption = newLayer(LayerId.make("caption"), "Text", box, deck.id);

const other = newLayer(LayerId.make("other"), "Frame", box, page.id);

const icon = newLayer(LayerId.make("icon"), "Ellipse", box, other.id);

it("opens selected branches independently and leaves other frames as units", () => {
  const scene = indexScene({
    version: 1,
    name: "Deck",
    layers: [page, deck, row, badge, tag, caption, other, icon],
  });

  const target = (id: LayerId, ...selected: LayerId[]) =>
    pointerTarget(scene, id, new Set(selected), "shallow")?.id;

  assert.equal(target(badge.id), deck.id);
  assert.equal(target(badge.id, deck.id), deck.id);
  assert.equal(target(badge.id, caption.id), row.id);
  assert.equal(target(badge.id, tag.id), badge.id);
  assert.equal(target(badge.id, icon.id, tag.id), badge.id);
  assert.equal(target(icon.id, tag.id), other.id);
  assert.equal(target(icon.id, icon.id, tag.id), icon.id);
  assert.equal(pointerTarget(scene, badge.id, new Set(), "deep")?.id, badge.id);
  assert.equal(pointerTarget(scene, badge.id, new Set(), "marquee")?.id, row.id);
});

it("protects locked and hidden ancestors even when their children were selected", () => {
  for (const change of [{ locked: true }, { hidden: true }]) {
    const scene = indexScene({
      version: 1,
      name: "Deck",
      layers: [page, { ...deck, ...change }, row, badge, tag],
    });

    for (const mode of ["shallow", "deep", "marquee"] as const) {
      assert.isUndefined(pointerTarget(scene, tag.id, new Set([badge.id]), mode));
      assert.isUndefined(pointerTarget(scene, badge.id, new Set([badge.id]), mode));
      assert.isUndefined(pointerTarget(scene, deck.id, new Set(), mode));
      assert.isUndefined(pointerTarget(scene, icon.id, new Set(), mode));
    }
  }
});

it("unlocks every locked layer on the page in one edit map and skips when none are locked", () => {
  const lockedPage = { ...page, locked: true };
  const lockedBadge = { ...badge, locked: true };
  const lockedIcon = { ...icon, locked: true };
  const layers = [lockedPage, deck, row, lockedBadge, tag, caption, other, lockedIcon];

  const edits = protectionEdits(layers, new Set(), "locked", true);
  assert.deepEqual(
    [...edits.entries()],
    [
      [lockedPage.id, { locked: false }],
      [lockedBadge.id, { locked: false }],
      [lockedIcon.id, { locked: false }],
    ],
  );

  assert.equal(
    protectionEdits([page, deck, row, badge, tag], new Set([badge.id]), "locked", true).size,
    0,
  );
});
