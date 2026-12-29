import { assert, it } from "vitest";
import { LayerId, newLayer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import {
  doubleClickTarget,
  isArtboardBody,
  marqueeSelection,
  navigate,
  pointerTarget,
  protectionEdits,
  rowSelection,
  type RowClick,
} from "./selection.ts";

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
});

it("opens one level for each double-click and edits only a layer that is already selected", () => {
  const scene = indexScene({
    version: 1,
    name: "Deck",
    layers: [page, deck, row, badge, tag, caption, other, icon],
  });

  const opened = (id: LayerId, ...selected: LayerId[]) => {
    const found = doubleClickTarget(scene, id, new Set(selected));

    return [found?.layer.id, found?.edit];
  };

  assert.deepEqual(opened(tag.id, deck.id), [row.id, false]);
  assert.deepEqual(opened(tag.id, row.id), [tag.id, false]);
  assert.deepEqual(opened(tag.id, tag.id), [tag.id, true]);
  assert.deepEqual(opened(tag.id, other.id), [tag.id, true]);
  assert.deepEqual(opened(deck.id, deck.id), [deck.id, true]);
});

it("protects locked and hidden ancestors even when their children were selected", () => {
  for (const change of [{ locked: true }, { hidden: true }]) {
    const scene = indexScene({
      version: 1,
      name: "Deck",
      layers: [page, { ...deck, ...change }, row, badge, tag],
    });

    for (const mode of ["shallow", "deep"] as const) {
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

it("only the empty area of an unselected top-level frame with content belongs to the marquee", () => {
  const blank = newLayer(LayerId.make("blank"), "Frame", box);
  const scene = indexScene({ version: 1, name: "Deck", layers: [page, deck, caption, blank] });
  assert.isTrue(isArtboardBody(scene, page, new Set()));
  assert.isFalse(isArtboardBody(scene, page, new Set([page.id])));
  assert.isFalse(isArtboardBody(scene, deck, new Set()));
  assert.isFalse(isArtboardBody(scene, blank, new Set()));
});

const branch = (name: string, parent: LayerId | null = null) =>
  newLayer(LayerId.make(name), "Frame", box, parent);

const leaf = (name: string, parent: LayerId | null = null) =>
  newLayer(LayerId.make(name), "Rectangle", box, parent);

it("moves through several selected layers as Paper does", () => {
  const a = branch("A");
  const c = branch("C", a.id);

  const scene = indexScene({
    version: 1,
    name: "Tree",
    layers: [
      a,
      leaf("B", a.id),
      c,
      leaf("D", c.id),
      leaf("E", c.id),
      leaf("F", c.id),
      leaf("G", a.id),
      leaf("H"),
      leaf("I"),
    ],
  });

  for (const [from, action, to] of [
    ["", "next", "A"],
    ["", "previous", "I"],
    ["B", "next", "C"],
    ["BC", "next", "B"],
    ["CG", "next", "C"],
    ["CG", "all", "BCG"],
    ["CG", "others", "B"],
    ["GH", "all", "AHI"],
    ["GH", "others", "AI"],
    ["CH", "next", "GI"],
    ["CG", "parent", "A"],
    ["BC", "children", "BDEF"],
    ["GI", "previous", "CH"],
    ["D", "all", "DEF"],
    ["DEF", "others", ""],
  ] as const) {
    const found = navigate(
      scene,
      new Set(from.split("").map((name) => LayerId.make(name))),
      action,
    );

    assert.equal([...found].toSorted().join(""), to, from + " " + action);
  }
});

it("selects children of an open top-level frame as units unless the drag covers the frame", () => {
  const board = newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 300, height: 300 });

  const dot = newLayer(
    LayerId.make("dot"),
    "Ellipse",
    { x: 20, y: 20, width: 60, height: 60 },
    board.id,
  );

  const nest = newLayer(
    LayerId.make("box"),
    "Frame",
    { x: 100, y: 20, width: 160, height: 180 },
    board.id,
  );

  const inner = newLayer(
    LayerId.make("inner"),
    "Ellipse",
    { x: 20, y: 20, width: 40, height: 40 },
    nest.id,
  );

  const blank = newLayer(LayerId.make("blank"), "Frame", { x: 400, y: 0, width: 80, height: 60 });

  const scene = indexScene({
    version: 1,
    name: "Marquee",
    layers: [board, dot, nest, inner, blank],
  });

  const drag = (x: number, y: number, X: number, Y: number, deep = false) => [
    ...marqueeSelection(scene, { x, y }, { x: X, y: Y }, deep, new Set()),
  ];

  assert.deepEqual(drag(-20, -20, 40, 50), [dot.id]);
  assert.deepEqual(drag(-20, -20, 140, 90), [dot.id, nest.id]);
  assert.deepEqual(drag(280, 280, 230, 190), [nest.id]);
  assert.deepEqual(drag(-20, -20, 310, 320), [board.id]);
  assert.deepEqual(drag(-20, 310, 10, 280), []);
  assert.deepEqual(drag(380, -20, 420, 30), [blank.id]);
  assert.deepEqual(drag(-20, -20, 140, 90, true), [dot.id, inner.id]);
  assert.deepEqual(drag(50, 50, 50, 150, true), [dot.id]);
});

it("treats a frame whose children are all hidden as an empty one", () => {
  const scene = indexScene({
    version: 1,
    name: "Hidden",
    layers: [page, { ...caption, parent: page.id, hidden: true }],
  });

  assert.isFalse(isArtboardBody(scene, page, new Set()));

  for (const deep of [false, true])
    assert.deepEqual(
      marqueeSelection(scene, { x: 100, y: 100 }, { x: 200, y: 200 }, deep, new Set()),
      new Set([page.id]),
    );
});

it("adds a range of rows, toggles one row and leaves out layers inside a selected frame", () => {
  const scene = indexScene({
    version: 1,
    name: "Deck",
    layers: [page, deck, row, badge, tag, caption, other, icon],
  });

  const click = (
    kind: RowClick,
    id: LayerId,
    { anchor = null, folded = [] }: { anchor?: LayerId | null; folded?: LayerId[] },
    ...selected: LayerId[]
  ) => [...rowSelection(scene, new Set(selected), { id, click: kind, anchor }, new Set(folded))];

  assert.deepEqual(click("only", tag.id, {}, badge.id, tag.id), [tag.id]);
  assert.deepEqual(click("toggle", tag.id, {}, badge.id), [badge.id, tag.id]);
  assert.deepEqual(click("toggle", tag.id, {}, badge.id, tag.id), [badge.id]);
  assert.deepEqual(click("toggle", badge.id, {}, row.id), [row.id]);
  assert.deepEqual(click("toggle", row.id, {}, badge.id, icon.id), [icon.id, row.id]);

  // Rows run page, deck, row, badge, tag, caption, other, icon.
  assert.deepEqual(click("range", caption.id, { anchor: badge.id }, badge.id), [
    badge.id,
    tag.id,
    caption.id,
  ]);
  assert.deepEqual(click("range", badge.id, { anchor: caption.id }, caption.id), [
    caption.id,
    badge.id,
    tag.id,
  ]);
  // A shorter range does not shrink the selection.
  assert.deepEqual(click("range", tag.id, { anchor: badge.id }, badge.id, tag.id, caption.id), [
    badge.id,
    tag.id,
    caption.id,
  ]);
  assert.deepEqual(click("range", icon.id, { anchor: caption.id }, caption.id), [
    caption.id,
    other.id,
  ]);
  // Without a usable anchor the range starts at the newest selected row, or at the top.
  assert.deepEqual(click("range", caption.id, { anchor: icon.id }, badge.id, tag.id), [
    badge.id,
    tag.id,
    caption.id,
  ]);
  assert.deepEqual(click("range", caption.id, {}), [page.id]);
  // Rows inside a collapsed frame are not part of a range.
  assert.deepEqual(click("range", caption.id, { anchor: row.id, folded: [row.id] }, row.id), [
    row.id,
    caption.id,
  ]);
});
