import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  LayerId,
  newLayer,
  pasteAtTargets,
  type Layer,
  type PasteMode,
  type Sheet,
} from "./index.ts";
import { validTree } from "./model.ts";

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

const sheet = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Paste", layers });

const idsOf = (doc: Sheet) => doc.layers.map((layer) => layer.id);

const pick = (...names: readonly string[]) => new Set(names.map(id));

const expectTargetError = <A>(
  effect: Effect.Effect<
    A,
    { readonly _tag: "PasteTargetError"; readonly reason: string } | Schema.SchemaError
  >,
) =>
  Effect.gen(function* () {
    const caught = yield* effect.pipe(
      Effect.as(null),
      Effect.catchTag("PasteTargetError", (error) => Effect.succeed(error)),
    );

    assert.isNotNull(caught);
    assert.isTrue(caught.reason.length > 0);

    return caught.reason;
  });

const expectSchemaError = <A>(
  effect: Effect.Effect<
    A,
    { readonly _tag: "PasteTargetError"; readonly reason: string } | Schema.SchemaError
  >,
) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(effect);
    assert.isTrue(Schema.isSchemaError(error));

    return error;
  });

const makeBranchBuilder = (prefix: string) => {
  let next = 1;

  return (target: Layer) => {
    const rootId = id(`${prefix}-${String(next)}`);
    const childId = id(`${prefix}-${String(next)}-child`);
    next += 1;
    const root = frame(rootId, target.parent, { x: target.x + 16, y: target.y + 16 });
    const child = rect(childId, root.id, { x: 4, y: 8 });

    return { layers: [root, child], roots: [root.id] };
  };
};

it.effect(
  "overlays pasted branches immediately after root and nested targets without mutating originals",
  () =>
    Effect.gen(function* () {
      const before = rect("before");
      const target = frame("target");
      const child = frame("child", target.id);
      const grandchild = text("grandchild", child.id);
      const after = rect("after");
      const doc = sheet([before, target, child, grandchild, after]);
      const snapshot = structuredClone(doc);

      const overlay = yield* pasteAtTargets(doc, pick("target"), "overlay", (item) => {
        const first = frame("p1", item.parent);
        const firstChild = rect("p1-c", first.id);
        const second = rect("p2", item.parent);

        return { layers: [first, firstChild, second], roots: [first.id, second.id] };
      });

      assert.deepEqual(idsOf(overlay.sheet), [
        "before",
        "target",
        "child",
        "grandchild",
        "p1",
        "p1-c",
        "p2",
        "after",
      ]);
      assert.deepEqual(overlay.roots, [id("p1"), id("p2")]);
      assert.isTrue(validTree(overlay.sheet));
      assert.deepEqual(doc, snapshot);

      const outer = frame("outer");
      const nestedBefore = rect("n-before", outer.id);
      const nestedTarget = frame("n-target", outer.id);
      const nestedChild = rect("n-child", nestedTarget.id);
      const nestedAfter = rect("n-after", outer.id);
      const outside = rect("outside");

      const nestedDoc = sheet([
        outer,
        nestedBefore,
        nestedTarget,
        nestedChild,
        nestedAfter,
        outside,
      ]);

      const nestedOverlay = yield* pasteAtTargets(
        nestedDoc,
        pick("n-target"),
        "overlay",
        makeBranchBuilder("ov"),
      );

      assert.deepEqual(idsOf(nestedOverlay.sheet), [
        "outer",
        "n-before",
        "n-target",
        "n-child",
        "ov-1",
        "ov-1-child",
        "n-after",
        "outside",
      ]);
      assert.deepEqual(nestedOverlay.roots, [id("ov-1")]);
      assert.equal(nestedOverlay.sheet.layers[4]?.parent, outer.id);
      assert.isTrue(validTree(nestedOverlay.sheet));
    }),
);

it.effect(
  "allows overlay over a frame with protected descendants while rejecting replace atomically",
  () =>
    Effect.gen(function* () {
      const host = frame("host");
      const hiddenGroup = frame("hidden-group", host.id, { hidden: true });
      const lockedLeaf = rect("locked-leaf", hiddenGroup.id, { locked: true });
      const tail = rect("tail");
      const doc = sheet([host, hiddenGroup, lockedLeaf, tail]);

      const overlaid = yield* pasteAtTargets(doc, pick("host"), "overlay", makeBranchBuilder("ok"));
      assert.deepEqual(idsOf(overlaid.sheet), [
        "host",
        "hidden-group",
        "locked-leaf",
        "ok-1",
        "ok-1-child",
        "tail",
      ]);
      assert.deepEqual(overlaid.roots, [id("ok-1")]);

      let replaceCalls = 0;

      yield* expectTargetError(
        pasteAtTargets(doc, pick("host"), "replace", (item) => {
          replaceCalls += 1;

          return { layers: [rect("unused", item.parent)], roots: [id("unused")] };
        }),
      );

      assert.equal(replaceCalls, 0);
    }),
);

it.effect(
  "replaces target subtrees in their exact sibling slot across root and nested levels",
  () =>
    Effect.gen(function* () {
      const outer = frame("outer");
      const first = rect("first", outer.id);
      const target = frame("target", outer.id);
      const child = frame("child", target.id);
      const leaf = text("leaf", child.id);
      const last = rect("last", outer.id);
      const sibling = rect("sibling");
      const doc = sheet([outer, first, target, child, leaf, last, sibling]);

      const replaced = yield* pasteAtTargets(doc, pick("target"), "replace", (item) => {
        const nextA = frame("r1", item.parent);
        const nextChild = rect("r1-c", nextA.id);
        const nextB = rect("r2", item.parent);

        return { layers: [nextA, nextChild, nextB], roots: [nextA.id, nextB.id] };
      });

      assert.deepEqual(idsOf(replaced.sheet), [
        "outer",
        "first",
        "r1",
        "r1-c",
        "r2",
        "last",
        "sibling",
      ]);
      assert.deepEqual(replaced.roots, [id("r1"), id("r2")]);
      assert.equal(replaced.sheet.layers[2]?.parent, outer.id);
      assert.equal(replaced.sheet.layers[4]?.parent, outer.id);
      assert.isTrue(validTree(replaced.sheet));
    }),
);

it.effect(
  "dedupes ancestor-descendant selections, invokes build in document order, and handles multi-target paste",
  () =>
    Effect.gen(function* () {
      const f1 = frame("f1");
      const a1 = frame("a1", f1.id);
      const g1 = rect("g1", a1.id);
      const a2 = rect("a2", f1.id);
      const f2 = frame("f2");
      const b1 = rect("b1", f2.id);
      const b2 = rect("b2", f2.id);
      const doc = sheet([f1, a1, g1, a2, f2, b1, b2]);

      // Selection passed out of document order, including a descendant of f1.
      const overlayTargets: LayerId[] = [];
      const overlayBuilder = makeBranchBuilder("mo");

      const multiOverlay = yield* pasteAtTargets(
        doc,
        new Set([id("b2"), id("g1"), id("f1"), id("b1")]),
        "overlay",
        (item) => {
          overlayTargets.push(item.id);

          return overlayBuilder(item);
        },
      );

      assert.deepEqual(overlayTargets, [id("f1"), id("b1"), id("b2")]);
      assert.deepEqual(idsOf(multiOverlay.sheet), [
        "f1",
        "a1",
        "g1",
        "a2",
        "mo-1",
        "mo-1-child",
        "f2",
        "b1",
        "mo-2",
        "mo-2-child",
        "b2",
        "mo-3",
        "mo-3-child",
      ]);
      assert.deepEqual(multiOverlay.roots, [id("mo-1"), id("mo-2"), id("mo-3")]);

      const replaceTargets: LayerId[] = [];
      const replaceBuilder = makeBranchBuilder("mr");

      const multiReplace = yield* pasteAtTargets(
        doc,
        new Set([id("b2"), id("a1"), id("f1"), id("g1")]),
        "replace",
        (item) => {
          replaceTargets.push(item.id);

          return replaceBuilder(item);
        },
      );

      assert.deepEqual(replaceTargets, [id("f1"), id("b2")]);
      assert.deepEqual(idsOf(multiReplace.sheet), [
        "mr-1",
        "mr-1-child",
        "f2",
        "b1",
        "mr-2",
        "mr-2-child",
      ]);
      assert.deepEqual(multiReplace.roots, [id("mr-1"), id("mr-2")]);
      assert.isTrue(validTree(multiReplace.sheet));
    }),
);

it.effect(
  "handles interleaved noncontiguous descendants for overlay, replacement, and replace protection",
  () =>
    Effect.gen(function* () {
      const f1 = frame("f1");
      const f2 = frame("f2");
      const a1 = frame("a1", f1.id);
      const b1 = rect("b1", f2.id);
      const a2 = rect("a2", f1.id);
      const g1 = rect("g1", a1.id);
      const interleaved = sheet([f1, f2, a1, b1, a2, g1]);

      const overlaid = yield* pasteAtTargets(
        interleaved,
        pick("f1"),
        "overlay",
        makeBranchBuilder("io"),
      );

      assert.deepEqual(idsOf(overlaid.sheet), [
        "f1",
        "a1",
        "g1",
        "a2",
        "io-1",
        "io-1-child",
        "f2",
        "b1",
      ]);
      assert.deepEqual(overlaid.roots, [id("io-1")]);
      assert.isTrue(validTree(overlaid.sheet));

      const replaced = yield* pasteAtTargets(
        interleaved,
        pick("f1"),
        "replace",
        makeBranchBuilder("ir"),
      );

      assert.deepEqual(idsOf(replaced.sheet), ["ir-1", "ir-1-child", "f2", "b1"]);
      assert.deepEqual(replaced.roots, [id("ir-1")]);
      assert.isTrue(validTree(replaced.sheet));

      // Protected deep noncontiguous descendant aborts the entire replace before build.
      const protectedInterleaved = sheet([f1, f2, a1, b1, a2, { ...g1, locked: true }]);
      let calls = 0;

      yield* expectTargetError(
        pasteAtTargets(protectedInterleaved, pick("f1", "f2"), "replace", (item) => {
          calls += 1;

          return { layers: [rect("nope", item.parent)], roots: [id("nope")] };
        }),
      );

      assert.equal(calls, 0);
    }),
);

it.effect("validates all destinations atomically before invoking build", () =>
  Effect.gen(function* () {
    const editable = rect("editable");
    const locked = frame("locked", null, { locked: true });
    const underLockedFrame = frame("under-locked-frame", locked.id);
    const underLockedLeaf = rect("under-locked-leaf", underLockedFrame.id);
    const hidden = frame("hidden", null, { hidden: true });
    const underHiddenLeaf = rect("under-hidden-leaf", hidden.id);
    const host = frame("host");
    const lockedChild = rect("locked-child", host.id, { locked: true });
    const hiddenChild = rect("hidden-child", host.id, { hidden: true });
    const editableChild = rect("editable-child", host.id);

    const doc = sheet([
      editable,
      locked,
      underLockedFrame,
      underLockedLeaf,
      hidden,
      underHiddenLeaf,
      host,
      lockedChild,
      hiddenChild,
      editableChild,
    ]);

    const modes: readonly PasteMode[] = ["overlay", "replace"];

    const badSelections: readonly ReadonlySet<LayerId>[] = [
      new Set(),
      pick("missing"),
      pick("editable", "missing"),
      pick("locked"),
      pick("hidden"),
      pick("editable", "locked"),
      pick("editable", "hidden"),
      pick("under-locked-frame"),
      pick("under-locked-leaf"),
      pick("under-hidden-leaf"),
      pick("editable", "under-locked-leaf"),
      pick("host", "locked-child"),
      pick("host", "hidden-child"),
    ];

    for (const mode of modes) {
      for (const selection of badSelections) {
        let calls = 0;

        yield* expectTargetError(
          pasteAtTargets(doc, selection, mode, (item) => {
            calls += 1;

            return { layers: [rect("unused", item.parent)], roots: [id("unused")] };
          }),
        );

        assert.equal(calls, 0);
      }
    }

    // Sibling of protected children inside an editable frame remains pasteable in both modes.
    for (const mode of modes) {
      const ok = yield* pasteAtTargets(doc, pick("editable-child"), mode, makeBranchBuilder("sib"));
      assert.deepEqual(ok.roots, [id("sib-1")]);
      assert.isTrue(validTree(ok.sheet));
    }
  }),
);

it.effect("prevents empty build results and rejects schema-invalid candidate documents", () =>
  Effect.gen(function* () {
    const a = frame("a");
    const b = rect("b");
    const doc = sheet([a, b]);
    const snapshot = structuredClone(doc);

    // Laziness: creating the effect does not call build.
    let lazyCalls = 0;

    const lazyEffect = pasteAtTargets(doc, pick("a"), "overlay", (item) => {
      lazyCalls += 1;

      return { layers: [rect("lazy", item.parent)], roots: [id("lazy")] };
    });

    assert.equal(lazyCalls, 0);
    yield* lazyEffect;
    assert.equal(lazyCalls, 1);

    // Empty layers or empty roots fail with PasteTargetError (even on second target).
    for (const mode of ["overlay", "replace"] as const) {
      let step = 0;

      yield* expectTargetError(
        pasteAtTargets(doc, pick("a", "b"), mode, (item) => {
          step += 1;

          return step === 1
            ? { layers: [rect("ok", item.parent)], roots: [id("ok")] }
            : { layers: [], roots: [] };
        }),
      );

      yield* expectTargetError(
        pasteAtTargets(doc, pick("a"), mode, (item) => ({
          layers: [rect("no-roots", item.parent)],
          roots: [],
        })),
      );

      yield* expectTargetError(
        pasteAtTargets(doc, pick("a"), mode, () => ({
          layers: [],
          roots: [id("ghost")],
        })),
      );
    }

    assert.deepEqual(doc, snapshot);

    // Duplicate ID colliding with a surviving layer fails with SchemaError.
    yield* expectSchemaError(
      pasteAtTargets(doc, pick("a"), "overlay", (item) => ({
        layers: [rect("b", item.parent)],
        roots: [id("b")],
      })),
    );

    // Duplicate IDs across two targets fail with SchemaError.
    yield* expectSchemaError(
      pasteAtTargets(doc, pick("a", "b"), "replace", (item) => ({
        layers: [rect("dup", item.parent)],
        roots: [id("dup")],
      })),
    );

    // Invalid layer field fails with SchemaError.
    yield* expectSchemaError(
      pasteAtTargets(doc, pick("a"), "replace", (item) => ({
        layers: [rect("bad-width", item.parent, { width: 0 })],
        roots: [id("bad-width")],
      })),
    );

    // Pinned root at top level fails documentSchema with SchemaError.
    yield* expectSchemaError(
      pasteAtTargets(doc, pick("a"), "overlay", () => ({
        layers: [rect("bad-pin", null, { pins: { horizontal: "start", vertical: "start" } })],
        roots: [id("bad-pin")],
      })),
    );

    // Parent pointing at removed target in replace mode fails documentSchema with SchemaError.
    yield* expectSchemaError(
      pasteAtTargets(doc, pick("a"), "replace", (item) => ({
        layers: [rect("dangling", item.id)],
        roots: [id("dangling")],
      })),
    );

    // Malformed child-before-parent input sheet is never silently repaired.
    const childFirst = rect("child-first", a.id);

    yield* expectSchemaError(
      pasteAtTargets(sheet([childFirst, a]), pick("a"), "overlay", makeBranchBuilder("bad")),
    );
  }),
);

it.effect("handles deep nesting iteratively without recursion limits", () =>
  Effect.gen(function* () {
    const depth = 4000;
    const root = frame("d0");
    const layers: Layer[] = [root];
    let parent = root.id;

    for (let index = 1; index < depth; index++) {
      const node = frame(`d${String(index)}`, parent);
      layers.push(node);
      parent = node.id;
    }

    const leaf = rect("leaf", parent);
    layers.push(leaf);
    const deep = sheet(layers);

    const overlaid = yield* pasteAtTargets(deep, pick("leaf"), "overlay", (item) => ({
      layers: [rect("leaf-overlay", item.parent)],
      roots: [id("leaf-overlay")],
    }));

    assert.equal(overlaid.sheet.layers.length, depth + 2);
    assert.equal(overlaid.sheet.layers.at(-2)?.id, id("leaf"));
    assert.equal(overlaid.sheet.layers.at(-1)?.id, id("leaf-overlay"));

    const replaced = yield* pasteAtTargets(deep, pick("d0"), "replace", (item) => ({
      layers: [rect("flat", item.parent)],
      roots: [id("flat")],
    }));

    assert.deepEqual(idsOf(replaced.sheet), ["flat"]);

    const lockedDeep = sheet([...layers.slice(0, -1), { ...leaf, locked: true }]);
    let calls = 0;

    yield* expectTargetError(
      pasteAtTargets(lockedDeep, pick("d0"), "replace", (item) => {
        calls += 1;

        return { layers: [rect("nope", item.parent)], roots: [id("nope")] };
      }),
    );

    assert.equal(calls, 0);
  }),
);
