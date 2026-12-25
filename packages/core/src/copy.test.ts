import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { copyLayers, indexBranches } from "./copy.ts";
import { apply, newLayer, reconcileTokens } from "./index.ts";
import {
  ColorTokenId,
  documentSchema,
  LayerId,
  NumberVariableId,
  ThemeModeId,
  TypographyTokenId,
  validTree,
  type Layer,
  type Sheet,
} from "./model.ts";
import {
  changePage,
  fromSheet,
  PageId,
  readDesign,
  withSheet,
  writeDesign,
  type DesignFile,
} from "./pages.ts";
import { typographyOf } from "./typography.ts";

const box = { x: 10, y: 20, width: 120, height: 80 };

const id = (name: string) => LayerId.make(name);

const frame = (name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer => ({
  ...newLayer(id(name), "Frame", box, parent),
  ...extra,
});

const rect = (name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer => ({
  ...newLayer(id(name), "Rectangle", box, parent),
  ...extra,
});

const text = (name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer => ({
  ...newLayer(id(name), "Text", box, parent),
  ...extra,
});

const counter = (prefix: string) => {
  let next = 1;

  return () => {
    const value = LayerId.make(`${prefix}-${String(next)}`);
    next += 1;

    return value;
  };
};

const sheet = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Copy", layers });

it.effect(
  "clones nested branches with remapped parents, preserved fields, and repeated independence",
  () =>
    Effect.gen(function* () {
      const root = frame("card", null, {
        name: "Card",
        fill: "#112233",
        fillEnabled: false,
        opacity: 0.85,
        radius: 12,
        rotation: 5,
        border: { width: 2, color: "#abcdef", enabled: true },
        layout: {
          direction: "column",
          gap: 8,
          padding: 16,
          align: "center",
          justify: "space-between",
        },
        overflow: "scroll",
        widthSizing: { mode: "fixed", min: 80, max: 400 },
        heightSizing: { mode: "hug", min: 40, max: null },
      });

      const inner = frame("group", root.id, {
        name: "Inner",
        group: true,
        pins: { horizontal: "stretch", vertical: "end" },
        x: 14,
        y: 28,
      });

      const label = text("label", inner.id, {
        name: "Title",
        text: "Hello",
        fontSize: 18,
        bold: true,
        fill: "#eeeeee",
        textStroke: { width: 1, color: "#000000", enabled: true },
        typography: {
          family: "Inter Variable",
          weight: 600,
          italic: true,
          lineHeight: "1.4",
          letterSpacing: "0.5px",
          align: "center",
          transform: "uppercase",
          decoration: "underline",
          overflow: "ellipsis",
          lines: 3,
        },
        pins: { horizontal: "center", vertical: "start" },
        x: 4,
        y: 6,
      });

      const source = [root, inner, label];
      const placedRoots: LayerId[] = [];

      const first = copyLayers(source, counter("c1"), (item) => {
        placedRoots.push(item.id);

        return { parent: null, x: item.x + 100, y: item.y + 50 };
      });

      assert.deepEqual(placedRoots, [root.id]);
      assert.deepEqual(first.roots, [id("c1-1")]);
      assert.deepEqual(first.layers, [
        { ...root, id: id("c1-1"), x: 110, y: 70 },
        { ...inner, id: id("c1-2"), parent: id("c1-1") },
        { ...label, id: id("c1-3"), parent: id("c1-2") },
      ]);

      const second = copyLayers(source, counter("c2"), (item) => ({
        parent: root.id,
        x: item.x + 200,
        y: item.y + 80,
        pins: { horizontal: "end", vertical: "start" },
      }));

      assert.deepEqual(second.roots, [id("c2-1")]);
      assert.deepEqual(second.layers, [
        {
          ...root,
          id: id("c2-1"),
          parent: root.id,
          x: 210,
          y: 100,
          pins: { horizontal: "end", vertical: "start" },
        },
        { ...inner, id: id("c2-2"), parent: id("c2-1") },
        { ...label, id: id("c2-3"), parent: id("c2-2") },
      ]);
      assert.equal(root.x, 10);
      assert.equal(root.y, 20);
      assert.equal(first.layers[0]?.id, id("c1-1"));

      const combined = apply(apply(sheet(source), { kind: "add", layers: first.layers }), {
        kind: "add",
        layers: second.layers,
      });

      assert.deepEqual(yield* Schema.decodeEffect(documentSchema)(combined), combined);
    }),
);

it.effect("clears pins on placed roots while keeping nested pins intact", () =>
  Effect.gen(function* () {
    const outer = frame("outer");
    const target = frame("target");

    const branchRoot = frame("sub", outer.id, {
      pins: { horizontal: "end", vertical: "stretch" },
      x: 25,
      y: 35,
    });

    const nestedPinned = rect("badge", branchRoot.id, {
      pins: { horizontal: "center", vertical: "end" },
      x: 5,
      y: 7,
    });

    const source = [branchRoot, nestedPinned];

    const omittedPins = copyLayers(source, counter("omit"), () => ({
      parent: null,
      x: 300,
      y: 400,
    }));

    const [omittedRoot, omittedChild] = omittedPins.layers;
    assert.isDefined(omittedRoot);
    assert.isDefined(omittedChild);
    assert.isFalse("pins" in omittedRoot);
    assert.isUndefined(omittedRoot.pins);
    assert.deepEqual(omittedChild.pins, nestedPinned.pins);
    assert.deepEqual(
      yield* Schema.decodeEffect(documentSchema)(sheet(omittedPins.layers)),
      sheet(omittedPins.layers),
    );

    const nullPins = copyLayers(source, counter("null"), () => ({
      parent: null,
      x: 12,
      y: 18,
      pins: null,
    }));

    const [nullRoot, nullChild] = nullPins.layers;
    assert.isDefined(nullRoot);
    assert.isDefined(nullChild);
    assert.isNull(nullRoot.pins);
    assert.deepEqual(nullChild.pins, nestedPinned.pins);
    assert.deepEqual(
      yield* Schema.decodeEffect(documentSchema)(sheet(nullPins.layers)),
      sheet(nullPins.layers),
    );

    const repinned = copyLayers(source, counter("pin"), () => ({
      parent: target.id,
      x: 8,
      y: 9,
      pins: { horizontal: "start", vertical: "start" },
    }));

    assert.deepEqual(repinned.layers[0]?.pins, { horizontal: "start", vertical: "start" });
    assert.deepEqual(repinned.layers[1]?.pins, nestedPinned.pins);
    assert.isTrue(validTree(sheet([target, ...repinned.layers])));
  }),
);

it("handles multiple roots, overlapping subsets, ID reuse, and empty input", () => {
  let emptyCalls = 0;

  const empty = copyLayers(
    [],
    () => {
      emptyCalls += 1;

      return id("unused");
    },
    (root) => {
      emptyCalls += 1;

      return { parent: root.parent, x: root.x, y: root.y };
    },
  );

  assert.deepEqual(empty, { layers: [], roots: [] });
  assert.equal(emptyCalls, 0);

  const outer = frame("outer");
  const r1 = frame("r1", null, { x: 10, y: 20 });

  const r2 = frame("r2", outer.id, {
    x: 30,
    y: 40,
    pins: { horizontal: "start", vertical: "end" },
  });

  const c1 = rect("c1", r1.id, { x: 1, y: 2 });
  const c2 = rect("c2", r2.id, { x: 3, y: 4 });
  const g1 = rect("g1", r1.id, { x: 5, y: 6 });
  const placed: LayerId[] = [];

  const multi = copyLayers([r1, r2, c1, c2, g1], counter("m"), (root) => {
    placed.push(root.id);

    return root.pins === undefined
      ? { parent: root.parent, x: root.x + 20, y: root.y + 20 }
      : { parent: root.parent, x: root.x + 20, y: root.y + 20, pins: root.pins };
  });

  assert.deepEqual(placed, [r1.id, r2.id]);
  assert.deepEqual(multi.roots, [id("m-1"), id("m-2")]);
  assert.deepEqual(
    multi.layers.map((layer) => [layer.id, layer.parent, layer.x, layer.y]),
    [
      [id("m-1"), null, 30, 40],
      [id("m-2"), outer.id, 50, 60],
      [id("m-3"), id("m-1"), 1, 2],
      [id("m-4"), id("m-2"), 3, 4],
      [id("m-5"), id("m-1"), 5, 6],
    ],
  );
  assert.deepEqual(multi.layers[1]?.pins, r2.pins);

  // Fresh IDs overlapping source IDs must still remap edges using original IDs.
  const queue = [id("r2"), id("c1"), id("fresh")];
  let cursor = 0;

  const overlappingIds = copyLayers(
    [r1, c1, g1],
    () => {
      const next = queue[cursor] ?? id("fallback");
      cursor += 1;

      return next;
    },
    (root) => ({ parent: null, x: root.x, y: root.y }),
  );

  assert.deepEqual(overlappingIds.roots, [id("r2")]);
  assert.deepEqual(
    overlappingIds.layers.map((layer) => [layer.id, layer.parent]),
    [
      [id("r2"), null],
      [id("c1"), id("r2")],
      [id("fresh"), id("r2")],
    ],
  );
});

it("indexes noncontiguous siblings, overlapping branches, and unknown IDs with original refs", () => {
  const f1 = frame("f1");
  const f2 = frame("f2");
  const c1 = frame("c1", f1.id);
  const d1 = rect("d1", f2.id);
  const c2 = rect("c2", f1.id);
  const g1 = rect("g1", c1.id);
  const d2 = rect("d2", f2.id);
  const c3 = rect("c3", f1.id);

  const file = fromSheet(sheet([f1, f2, c1, d1, c2, g1, d2, c3]));
  const branchOf = indexBranches(file);

  assert.deepEqual(branchOf("f1"), [f1, c1, g1, c2, c3]);
  assert.deepEqual(branchOf("f2"), [f2, d1, d2]);
  assert.deepEqual(branchOf("c1"), [c1, g1]);
  assert.strictEqual(branchOf("f1")?.[2], g1);
  assert.strictEqual(branchOf("c1")?.[1], g1);

  for (const missing of ["", "missing", " f1", "f1 ", "toString", "constructor", "__proto__"])
    assert.isUndefined(branchOf(missing));
});

it("preserves locked and hidden descendants across indexBranches and copyLayers", () => {
  const parent = frame("host", null, { locked: true });
  const hiddenGroup = frame("hidden-group", parent.id, { hidden: true });
  const lockedLeaf = rect("locked-leaf", hiddenGroup.id, { locked: true, hidden: false });
  const hiddenLeaf = text("hidden-leaf", parent.id, { hidden: true, locked: true });

  const file = fromSheet(sheet([parent, hiddenGroup, lockedLeaf, hiddenLeaf]));
  const branch = indexBranches(file)("host");
  assert.isDefined(branch);
  assert.deepEqual(branch, [parent, hiddenGroup, lockedLeaf, hiddenLeaf]);

  const cloned = copyLayers(branch, counter("lh"), () => ({ parent: null, x: 50, y: 60 }));
  assert.deepEqual(
    cloned.layers.map((layer) => [layer.id, layer.parent, layer.locked, layer.hidden]),
    [
      [id("lh-1"), null, true, false],
      [id("lh-2"), id("lh-1"), false, true],
      [id("lh-3"), id("lh-2"), true, false],
      [id("lh-4"), id("lh-1"), true, true],
    ],
  );
  assert.isTrue(validTree(sheet(cloned.layers)));
});

it.effect("indexes and clones branches across pages without altering source pages", () =>
  Effect.gen(function* () {
    const destFrame = frame("dest");
    const page1 = fromSheet(sheet([destFrame]));
    const page2Id = PageId.make("library");
    const twoPages = changePage(page1, { kind: "add", id: page2Id, name: "Library" });

    const component = frame("button", null, { name: "Button", fill: "#334455" });

    const icon = rect("icon", component.id, {
      pins: { horizontal: "start", vertical: "center" },
    });

    const caption = text("caption", component.id, { text: "Save" });

    const populated: DesignFile = changePage(
      withSheet(twoPages, sheet([component, icon, caption])),
      { kind: "select", id: page1.activePageId },
    );

    const branchOf = indexBranches(populated);
    const libraryBranch = branchOf("button");
    const destBranch = branchOf("dest");

    assert.isDefined(libraryBranch);
    assert.isDefined(destBranch);
    assert.strictEqual(libraryBranch[0], component);
    assert.strictEqual(libraryBranch[1], icon);
    assert.strictEqual(libraryBranch[2], caption);
    assert.strictEqual(destBranch[0], destFrame);

    const instance = copyLayers(libraryBranch, counter("inst"), () => ({
      parent: destFrame.id,
      x: 24,
      y: 32,
    }));

    const updatedPage1 = apply(sheet([destFrame]), { kind: "add", layers: instance.layers });
    assert.deepEqual(yield* Schema.decodeEffect(documentSchema)(updatedPage1), updatedPage1);
    assert.equal(updatedPage1.layers.length, 4);
    assert.equal(updatedPage1.layers[1]?.parent, destFrame.id);
    assert.equal(updatedPage1.layers[2]?.parent, instance.roots[0]);
    assert.equal(updatedPage1.layers[3]?.parent, instance.roots[0]);
  }),
);

it("traverses and clones deep branches iteratively without recursion limits", () => {
  const depth = 4000;
  const root = frame("d0");
  const layers: Layer[] = [root];
  let parent = root.id;

  for (let index = 1; index < depth; index++) {
    const node = frame(`d${String(index)}`, parent);
    layers.push(node);
    parent = node.id;
  }

  const leafA = rect("leaf-a", parent);
  const leafB = rect("leaf-b", parent);
  layers.push(leafA, leafB);

  const branch = indexBranches(fromSheet(sheet(layers)))("d0");
  assert.isDefined(branch);
  assert.equal(branch.length, depth + 2);
  assert.strictEqual(branch[0], root);
  assert.strictEqual(branch.at(-2), leafA);
  assert.strictEqual(branch.at(-1), leafB);

  const cloned = copyLayers(branch, counter("deep"), () => ({ parent: null, x: 0, y: 0 }));
  assert.equal(cloned.layers.length, depth + 2);
  assert.deepEqual(cloned.roots, [id("deep-1")]);
  assert.equal(cloned.layers.at(-1)?.parent, id(`deep-${String(depth)}`));
  assert.isTrue(validTree(sheet(cloned.layers)));
});

it.effect(
  "cloning token-bound branches keeps fresh IDs and reconciles bindings across theme modes",
  () =>
    Effect.gen(function* () {
      const dark = ThemeModeId.make("dark");
      const brand = ColorTokenId.make("brand");
      const heading = TypographyTokenId.make("heading");
      const cardWidth = NumberVariableId.make("card-width");

      const baseHeading = {
        fontSize: 28,
        typography: typographyOf({ bold: true }),
      };

      const darkHeading = {
        fontSize: 36,
        typography: typographyOf({ bold: true }),
      };

      const darkScope = frame("dark-scope", null, {
        name: "Dark scope",
        themeMode: dark,
      });

      const card = frame("card", darkScope.id, {
        name: "Card",
        width: 240,
        fill: "#aabbcc",
        fillToken: brand,
        numberBindings: { width: cardWidth },
      });

      const label = text("label", card.id, {
        name: "Label",
        text: "Hello",
        fontSize: 36,
        bold: true,
        typography: darkHeading.typography,
        typographyToken: heading,
        fill: "#aabbcc",
        fillToken: brand,
      });

      const file: DesignFile = {
        version: 2,
        name: "Tokens",
        activePageId: PageId.make("p1"),
        themeModes: [{ id: dark, name: "Dark" }],
        colorTokens: [
          {
            id: brand,
            name: "Brand",
            value: "#112233",
            overrides: [{ modeId: dark, value: "#aabbcc" }],
          },
        ],
        typographyTokens: [
          {
            id: heading,
            name: "Heading",
            value: baseHeading,
            overrides: [{ modeId: dark, value: darkHeading }],
          },
        ],
        numberVariables: [
          {
            id: cardWidth,
            name: "Card width",
            value: 200,
            overrides: [{ modeId: dark, value: 240 }],
          },
        ],
        pages: [{ id: PageId.make("p1"), name: "Canvas", layers: [darkScope, card, label] }],
      };

      const sourceBranch = indexBranches(file)(card.id);
      assert.isDefined(sourceBranch);

      const cloned = copyLayers(sourceBranch, counter("tok"), () => ({
        parent: null,
        x: 320,
        y: 40,
        pins: null,
      }));

      const nextSheet = apply(
        { version: 1, name: file.name, layers: file.pages[0].layers },
        { kind: "add", layers: cloned.layers },
      );

      const reconciled = reconcileTokens(withSheet(file, nextSheet), file);
      const roundTripped = yield* readDesign(yield* writeDesign(reconciled));
      const clonedCard = roundTripped.pages[0].layers.find((layer) => layer.id === id("tok-1"));
      const clonedLabel = roundTripped.pages[0].layers.find((layer) => layer.id === id("tok-2"));

      assert.isDefined(clonedCard);
      assert.isDefined(clonedLabel);
      assert.notEqual(clonedCard.id, card.id);
      assert.notEqual(clonedLabel.id, label.id);
      assert.equal(clonedLabel.parent, clonedCard.id);

      // Cloned into Base scope: bindings stay intact and values reconcile to Base mode
      assert.equal(clonedCard.fillToken, brand);
      assert.equal(clonedCard.fill, "#112233");
      assert.equal(clonedCard.numberBindings?.width, cardWidth);
      assert.equal(clonedCard.width, 200);
      assert.equal(clonedLabel.fillToken, brand);
      assert.equal(clonedLabel.fill, "#112233");
      assert.equal(clonedLabel.typographyToken, heading);
      assert.equal(clonedLabel.fontSize, 28);
    }),
);
