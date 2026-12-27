import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  apply,
  applyPatch,
  buildUndoPatch,
  canBeContentSlot,
  canResetContentSlots,
  canonicalDesignJson,
  captureUndoEntry,
  changeComponent,
  ClientId,
  ComponentId,
  ComponentPropId,
  copyLayers,
  createLayerCommentAnchor,
  designToReplica,
  detachInstance,
  diffReplica,
  enclosingInstanceOf,
  fromSheet,
  indexBranches,
  instanceContentSlots,
  isDesign,
  LayerId,
  newLayer,
  nextContentSlotName,
  OperationSeq,
  PageId,
  readDesign,
  replicaToDesign,
  resolveCommentAnchor,
  ServerSeq,
  withSheet,
  writeDesign,
  type DesignFile,
  type Layer,
  type OpId,
  type Sheet,
} from "./index.ts";

const id = (value: string) => LayerId.make(value);

function makeOpId(client: string, seq: number): OpId {
  return { clientId: ClientId.make(client), seq: OperationSeq.make(seq) };
}

function sheetOf(file: DesignFile): Sheet {
  return { version: 1, name: file.name, layers: activePage(file).layers };
}

function makeCardFixture(options?: { readonly defaultText?: string }) {
  const card: Layer = {
    ...newLayer(id("card"), "Frame", { x: 0, y: 0, width: 280, height: 200 }),
    name: "Card",
    fill: "#ffffff",
  };

  const header: Layer = {
    ...newLayer(id("header"), "Frame", { x: 16, y: 16, width: 248, height: 36 }, card.id),
    name: "Header",
    fill: "#f1f5f9",
  };

  const title: Layer = {
    ...newLayer(id("title"), "Text", { x: 8, y: 8, width: 180, height: 20 }, header.id),
    name: "Title",
    text: "Card Title",
  };

  const body: Layer = {
    ...newLayer(id("body"), "Frame", { x: 16, y: 64, width: 248, height: 120 }, card.id),
    name: "Body",
    fill: "#f8fafc",
  };

  const layers: Layer[] = [card, header, title, body];

  if (options?.defaultText !== undefined) {
    layers.push({
      ...newLayer(id("default-copy"), "Text", { x: 12, y: 12, width: 200, height: 24 }, body.id),
      name: "Default Copy",
      text: options.defaultText,
    });
  }

  return Effect.gen(function* () {
    const base = fromSheet({ version: 1, name: "Slots", layers });
    const promoted = yield* changeComponent(base, { kind: "promote", id: card.id });

    const withSlot = yield* changeComponent(promoted, {
      kind: "setContentSlot",
      id: body.id,
      name: "children",
    });

    return yield* changeComponent(withSlot, {
      kind: "instantiate",
      id: id("card-inst"),
      source: card.id,
      parent: null,
      x: 340,
      y: 0,
    });
  });
}

function findInstanceSlot(file: DesignFile, instanceId: LayerId, slotName = "children"): Layer {
  const branch = indexBranches(file)(instanceId);
  assert.isDefined(branch);
  const slot = instanceContentSlots(branch).find((item) => item.contentSlot === slotName);
  assert.isDefined(slot);

  return slot;
}

function childrenOf(file: DesignFile, parentId: LayerId): readonly Layer[] {
  return activePage(file).layers.filter((item) => item.parent === parentId);
}

describe("component content slots", () => {
  it.effect("preserves filled slot content untouched while main component updates around it", () =>
    Effect.gen(function* () {
      const file = yield* makeCardFixture({ defaultText: "Default body" });
      const slotFrame = findInstanceSlot(file, id("card-inst"));

      // Untouched instance inherits default content from main.
      const defaultChildren = childrenOf(file, slotFrame.id);
      assert.strictEqual(defaultChildren.length, 1);
      assert.strictEqual(defaultChildren[0]?.text, "Default body");
      assert.isDefined(defaultChildren[0]?.sourceNodeId);
      assert.isFalse(canResetContentSlots(file, id("card-inst")));

      // Fill the slot with an ordinary layer -> replaces main's default content.
      const customRect: Layer = {
        ...newLayer(
          id("custom-rect"),
          "Rectangle",
          { x: 10, y: 10, width: 90, height: 48 },
          slotFrame.id,
        ),
        name: "Custom Box",
        fill: "#2563eb",
      };

      const filled = withSheet(file, apply(sheetOf(file), { kind: "add", layers: [customRect] }));
      assert.isTrue(isDesign(filled));

      const filledChildren = childrenOf(filled, slotFrame.id);
      assert.strictEqual(filledChildren.length, 1);
      assert.strictEqual(filledChildren[0]?.id, customRect.id);
      assert.isUndefined(filledChildren[0]?.sourceNodeId);
      assert.isTrue(canResetContentSlots(filled, id("card-inst")));
      assert.isTrue(canResetContentSlots(filled, id("card-inst"), slotFrame.id));

      // enclosingInstanceOf treats custom slot layers as ordinary (not structural instance layers).
      const byId = new Map(activePage(filled).layers.map((item) => [item.id, item] as const));
      const filledBox = byId.get(customRect.id);
      assert.isDefined(filledBox);
      assert.isUndefined(enclosingInstanceOf(byId, filledBox));
      assert.strictEqual(enclosingInstanceOf(byId, slotFrame)?.id, id("card-inst"));

      // Update main component: change card fill, title text, slot fill, and add a new sibling badge.
      const sheet = sheetOf(filled);

      const badge: Layer = {
        ...newLayer(
          id("main-badge"),
          "Ellipse",
          { x: 240, y: 20, width: 16, height: 16 },
          id("card"),
        ),
        name: "Badge",
        fill: "#dc2626",
      };

      const updatedSheet = apply(
        apply(sheet, {
          kind: "change",
          edits: new Map([
            [id("card"), { fill: "#fef3c7" }],
            [id("title"), { text: "Updated Title" }],
            [id("body"), { fill: "#e0f2fe" }],
          ]),
        }),
        { kind: "add", layers: [badge] },
      );

      const updated = withSheet(filled, updatedSheet);
      assert.isTrue(isDesign(updated));

      const instBranch = indexBranches(updated)(id("card-inst"));
      assert.isDefined(instBranch);
      assert.strictEqual(instBranch[0]?.fill, "#fef3c7");

      assert.strictEqual(
        instBranch.find((item) => item.sourceNodeId === id("title"))?.text,
        "Updated Title",
      );

      assert.strictEqual(
        instBranch.find((item) => item.sourceNodeId === id("body"))?.fill,
        "#e0f2fe",
      );

      assert.isDefined(instBranch.find((item) => item.sourceNodeId === id("main-badge")));

      // Custom slot content stayed completely intact with its original ID and properties.
      const afterChildren = childrenOf(updated, slotFrame.id);
      assert.strictEqual(afterChildren.length, 1);
      assert.strictEqual(afterChildren[0]?.id, customRect.id);
      assert.strictEqual(afterChildren[0]?.fill, "#2563eb");
    }),
  );

  it.effect(
    "keeps an explicitly emptied slot empty across main updates and reload, and resets cleanly",
    () =>
      Effect.gen(function* () {
        const file = yield* makeCardFixture({ defaultText: "Default body" });
        const slotFrame = findInstanceSlot(file, id("card-inst"));

        // Fill the slot, then delete its custom child -> slot stays empty (contentSlotCleared: true).
        const custom: Layer = {
          ...newLayer(id("custom-1"), "Text", { x: 8, y: 8, width: 100, height: 24 }, slotFrame.id),
          text: "Custom",
        };

        const filled = withSheet(file, apply(sheetOf(file), { kind: "add", layers: [custom] }));

        const emptied = withSheet(
          filled,
          apply(sheetOf(filled), { kind: "remove", ids: new Set([custom.id]) }),
        );

        assert.isTrue(isDesign(emptied));
        const emptiedSlot = findInstanceSlot(emptied, id("card-inst"));
        assert.strictEqual(emptiedSlot.contentSlotCleared, true);
        assert.strictEqual(childrenOf(emptied, emptiedSlot.id).length, 0);
        assert.isTrue(canResetContentSlots(emptied, id("card-inst"), emptiedSlot.id));

        // Changing main's default copy does NOT refill the emptied slot.
        const mainEdited = withSheet(
          emptied,
          apply(sheetOf(emptied), {
            kind: "change",
            edits: new Map([[id("default-copy"), { text: "New default" }]]),
          }),
        );

        assert.strictEqual(childrenOf(mainEdited, emptiedSlot.id).length, 0);
        assert.strictEqual(findInstanceSlot(mainEdited, id("card-inst")).contentSlotCleared, true);

        // Save and reload preserves emptied state.
        const reloaded = yield* readDesign(yield* writeDesign(mainEdited));
        assert.strictEqual(childrenOf(reloaded, emptiedSlot.id).length, 0);
        assert.strictEqual(findInstanceSlot(reloaded, id("card-inst")).contentSlotCleared, true);

        // Reset slots restores main's current default content and clears the flag.
        const reset = yield* changeComponent(reloaded, {
          kind: "resetContentSlots",
          id: id("card-inst"),
          slotLayerId: emptiedSlot.id,
        });

        const resetSlot = findInstanceSlot(reset, id("card-inst"));
        assert.isUndefined(resetSlot.contentSlotCleared);
        const restoredChildren = childrenOf(reset, resetSlot.id);
        assert.strictEqual(restoredChildren.length, 1);
        assert.strictEqual(restoredChildren[0]?.text, "New default");
        assert.isFalse(canResetContentSlots(reset, id("card-inst")));

        // Deleting the default child directly on an untouched slot also marks it emptied.
        const defaultChildId = restoredChildren[0]?.id;
        assert.isDefined(defaultChildId);

        const clearedDefault = withSheet(
          reset,
          apply(sheetOf(reset), { kind: "remove", ids: new Set([defaultChildId]) }),
        );

        assert.strictEqual(childrenOf(clearedDefault, resetSlot.id).length, 0);
        assert.strictEqual(
          findInstanceSlot(clearedDefault, id("card-inst")).contentSlotCleared,
          true,
        );
      }),
  );

  it.effect(
    "preserves matching named slot content on variant switch and rescues unmatched slots",
    () =>
      Effect.gen(function* () {
        const base = yield* makeCardFixture();

        // Add a second named slot "footer" on main component.
        const footerMain: Layer = {
          ...newLayer(id("footer"), "Frame", { x: 16, y: 150, width: 248, height: 34 }, id("card")),
          name: "Footer",
        };

        const withFooterFrame = withSheet(
          base,
          apply(sheetOf(base), { kind: "add", layers: [footerMain] }),
        );

        const byId = new Map(
          activePage(withFooterFrame).layers.map((item) => [item.id, item] as const),
        );

        const footerNode = byId.get(footerMain.id);
        const cardNode = byId.get(id("card"));
        assert.isDefined(footerNode);
        assert.isDefined(cardNode);
        assert.strictEqual(canBeContentSlot(byId, footerNode)?.id, cardNode.id);
        assert.strictEqual(nextContentSlotName(withFooterFrame, cardNode, "Footer"), "footer");

        const withTwoSlots = yield* changeComponent(withFooterFrame, {
          kind: "setContentSlot",
          id: footerMain.id,
          name: "footer",
        });

        // Create a "Compact" variant that keeps `children` slot (even on a brand-new frame ID)
        // and stops using `footer` as a slot.
        const withVariant = yield* changeComponent(withTwoSlots, {
          kind: "variant",
          id: id("card-compact"),
          source: id("card"),
          axis: "Density",
          defaultValue: "Regular",
          option: "Compact",
        });

        const compactBranch = indexBranches(withVariant)(id("card-compact"));
        assert.isDefined(compactBranch);
        const compactFooter = compactBranch.find((item) => item.contentSlot === "footer");
        assert.isDefined(compactFooter);

        const compactNoFooter = yield* changeComponent(withVariant, {
          kind: "setContentSlot",
          id: compactFooter.id,
          name: null,
        });

        // Fill BOTH slots on the instance.
        const bodySlot = findInstanceSlot(compactNoFooter, id("card-inst"), "children");
        const footerSlot = findInstanceSlot(compactNoFooter, id("card-inst"), "footer");

        const bodyItem: Layer = {
          ...newLayer(id("body-item"), "Text", { x: 8, y: 8, width: 120, height: 24 }, bodySlot.id),
          text: "Stays in children",
        };

        const footerItem: Layer = {
          ...newLayer(
            id("footer-item"),
            "Rectangle",
            { x: 4, y: 4, width: 60, height: 24 },
            footerSlot.id,
          ),
          name: "Footer Button",
          fill: "#16a34a",
        };

        const filled = withSheet(
          compactNoFooter,
          apply(sheetOf(compactNoFooter), { kind: "add", layers: [bodyItem, footerItem] }),
        );

        // Switch instance to Compact variant.
        const switched = yield* changeComponent(filled, {
          kind: "switch",
          id: id("card-inst"),
          frame: id("card-compact"),
        });

        assert.isTrue(isDesign(switched));
        const newBodySlot = findInstanceSlot(switched, id("card-inst"), "children");
        assert.strictEqual(childrenOf(switched, newBodySlot.id)[0]?.id, bodyItem.id);

        // Footer item was rescued (not silently dropped!) as a sibling right after the instance.
        const layers = activePage(switched).layers;
        const rescued = layers.find((item) => item.id === footerItem.id);
        assert.isDefined(rescued);
        assert.strictEqual(rescued.parent, null);
        assert.strictEqual(rescued.fill, "#16a34a");
        assert.deepEqual([rescued.x, rescued.y], [340 + 16 + 4, 150 + 4]);
      }),
  );

  it.effect(
    "detaches an instance cleanly while keeping slot content in place and nested instances alive",
    () =>
      Effect.gen(function* () {
        const cardFile = yield* makeCardFixture();

        // Add a second component "Badge" and instantiate it inside card-inst's slot.
        const badgeMain: Layer = {
          ...newLayer(id("badge-main"), "Frame", { x: 0, y: 260, width: 80, height: 28 }),
          name: "Badge",
          fill: "#4f46e5",
        };

        const badgeLabel: Layer = {
          ...newLayer(
            id("badge-label"),
            "Text",
            { x: 8, y: 4, width: 64, height: 20 },
            badgeMain.id,
          ),
          text: "New",
        };

        const withBadgeLayers = withSheet(
          cardFile,
          apply(sheetOf(cardFile), { kind: "add", layers: [badgeMain, badgeLabel] }),
        );

        const withBadgeComp = yield* changeComponent(withBadgeLayers, {
          kind: "promote",
          id: badgeMain.id,
        });

        const slotFrame = findInstanceSlot(withBadgeComp, id("card-inst"));

        const withNested = yield* changeComponent(withBadgeComp, {
          kind: "instantiate",
          id: id("nested-badge"),
          source: badgeMain.id,
          parent: slotFrame.id,
          x: 12,
          y: 12,
        });

        assert.isTrue(isDesign(withNested));

        // Detach outer Card instance -> Card and its slot frame become ordinary frames,
        // while nested-badge stays inside the slot frame AND remains a live instance of Badge!
        const detached = detachInstance(withNested, id("card-inst"));
        assert.isTrue(isDesign(detached));

        const layers = activePage(detached).layers;
        const detachedCard = layers.find((item) => item.id === id("card-inst"));
        const detachedSlot = layers.find((item) => item.id === slotFrame.id);
        const nestedBadge = layers.find((item) => item.id === id("nested-badge"));

        assert.isUndefined(detachedCard?.instanceOf);
        assert.isUndefined(detachedSlot?.sourceNodeId);
        assert.isUndefined(detachedSlot?.contentSlot);
        assert.strictEqual(nestedBadge?.parent, slotFrame.id);
        assert.strictEqual(nestedBadge?.instanceOf, ComponentId.make("badge-main"));

        // Updating Badge main still propagates to nested-badge!
        const badgeUpdated = withSheet(
          detached,
          apply(sheetOf(detached), {
            kind: "change",
            edits: new Map([[badgeLabel.id, { text: "Live" }]]),
          }),
        );

        const nestedBranch = indexBranches(badgeUpdated)(id("nested-badge"));

        assert.strictEqual(
          nestedBranch?.find((item) => item.sourceNodeId === badgeLabel.id)?.text,
          "Live",
        );
      }),
  );

  it.effect(
    "preserves filled content when a slot is renamed, stopped, or its frame is deleted in main",
    () =>
      Effect.gen(function* () {
        const file = yield* makeCardFixture();
        const slotFrame = findInstanceSlot(file, id("card-inst"));

        const note: Layer = {
          ...newLayer(
            id("pinned-note"),
            "Text",
            { x: 14, y: 18, width: 120, height: 24 },
            slotFrame.id,
          ),
          text: "Keep me",
        };

        const filled = withSheet(file, apply(sheetOf(file), { kind: "add", layers: [note] }));

        // Pin a comment to the layer inside the filled slot.
        const anchor = createLayerCommentAnchor(filled.pages, activePage(filled).id, note.id, {
          x: 6,
          y: 6,
        });

        assert.isDefined(anchor);
        assert.strictEqual(resolveCommentAnchor(filled.pages, anchor).orphaned, false);

        // 1. Renaming the slot in main keeps `note` inside the slot!
        const renamed = yield* changeComponent(filled, {
          kind: "setContentSlot",
          id: id("body"),
          name: "content",
        });

        const renamedSlot = findInstanceSlot(renamed, id("card-inst"), "content");
        assert.strictEqual(renamedSlot.id, slotFrame.id);
        assert.strictEqual(childrenOf(renamed, renamedSlot.id)[0]?.id, note.id);
        assert.strictEqual(resolveCommentAnchor(renamed.pages, anchor).orphaned, false);

        // 2. Stopping the frame from being a slot rescues `note` without dropping it!
        const stopped = yield* changeComponent(renamed, {
          kind: "setContentSlot",
          id: id("body"),
          name: null,
        });

        const rescuedOnStop = activePage(stopped).layers.find((item) => item.id === note.id);
        assert.isDefined(rescuedOnStop);
        assert.strictEqual(rescuedOnStop.parent, null);
        assert.strictEqual(rescuedOnStop.text, "Keep me");
        assert.deepEqual([rescuedOnStop.x, rescuedOnStop.y], [340 + 16 + 14, 64 + 18]);
        assert.strictEqual(resolveCommentAnchor(stopped.pages, anchor).orphaned, false);

        // 3. Deleting the slot frame layer in main also rescues `note` without dropping it!
        const deletedSlotFrame = withSheet(
          renamed,
          apply(sheetOf(renamed), { kind: "remove", ids: new Set([id("body")]) }),
        );

        assert.isTrue(isDesign(deletedSlotFrame));

        const rescuedOnDelete = activePage(deletedSlotFrame).layers.find(
          (item) => item.id === note.id,
        );

        assert.isDefined(rescuedOnDelete);
        assert.strictEqual(rescuedOnDelete.parent, null);
        assert.strictEqual(rescuedOnDelete.text, "Keep me");
        assert.deepEqual([rescuedOnDelete.x, rescuedOnDelete.y], [340 + 16 + 14, 64 + 18]);
        assert.strictEqual(resolveCommentAnchor(deletedSlotFrame.pages, anchor).orphaned, false);
      }),
  );

  it.effect(
    "rejects self-containment through slots directly, through multiple steps, and in shared rooms",
    () =>
      Effect.gen(function* () {
        const base = yield* makeCardFixture();
        const slotFrame = findInstanceSlot(base, id("card-inst"));

        // Direct cycle: Card instance cannot contain another Card instance in its slot.
        const directFailure = yield* Effect.isFailure(
          changeComponent(base, {
            kind: "instantiate",
            id: id("card-self"),
            source: id("card"),
            parent: slotFrame.id,
            x: 0,
            y: 0,
          }),
        );

        assert.isTrue(directFailure);

        // Somebody's own layer sits in the slot that both people below edit around.
        const ownNote: Layer = {
          ...newLayer(id("own-note"), "Text", { x: 9, y: 7, width: 90, height: 20 }, slotFrame.id),
          text: "Mine",
        };

        // Multi-step cycle: Component B contains a Card instance; placing a B instance into Card's slot must fail!
        const boxB: Layer = {
          ...newLayer(id("comp-b"), "Frame", { x: 0, y: 260, width: 320, height: 240 }),
          name: "Wrapper",
        };

        const withB = yield* changeComponent(
          withSheet(base, apply(sheetOf(base), { kind: "add", layers: [boxB, ownNote] })),
          { kind: "promote", id: boxB.id },
        );

        const bContainsCard = yield* changeComponent(withB, {
          kind: "instantiate",
          id: id("card-inside-b"),
          source: id("card"),
          parent: boxB.id,
          x: 10,
          y: 10,
        });

        const multiStepFailure = yield* Effect.isFailure(
          changeComponent(bContainsCard, {
            kind: "instantiate",
            id: id("b-inside-card-slot"),
            source: boxB.id,
            parent: slotFrame.id,
            x: 0,
            y: 0,
          }),
        );

        assert.isTrue(multiStepFailure);

        // Shared room concurrent cycle:
        // Peer 1 puts an instance of B into card-inst's slot; Peer 2 concurrently puts an instance of Card into Main B.
        const bInstInSlot = yield* changeComponent(withB, {
          kind: "instantiate",
          id: id("b-in-slot"),
          source: boxB.id,
          parent: slotFrame.id,
          x: 8,
          y: 8,
        });

        const baseRep = designToReplica(withB);
        const patchA = diffReplica(baseRep, bInstInSlot, makeOpId("peer-a", 1));
        const patchB = diffReplica(baseRep, bContainsCard, makeOpId("peer-b", 1));

        const mergedAB = applyPatch(
          applyPatch(baseRep, patchA, ServerSeq.make(1)),
          patchB,
          ServerSeq.make(2),
        );

        const mergedBA = applyPatch(
          applyPatch(baseRep, patchB, ServerSeq.make(1)),
          patchA,
          ServerSeq.make(2),
        );

        const designAB = replicaToDesign(mergedAB, activePage(withB).id);
        const designBA = replicaToDesign(mergedBA, activePage(withB).id);

        assert.isTrue(isDesign(designAB));
        assert.isTrue(isDesign(designBA));
        assert.strictEqual(canonicalDesignJson(designAB), canonicalDesignJson(designBA));

        // Breaking the cycle costs a link at most. Everybody's layers are still there, once.
        const { layers } = activePage(designAB);

        for (const kept of ["own-note", "b-in-slot", "card-inside-b", "card-inst"]) {
          assert.strictEqual(layers.filter((layer) => layer.id === kept).length, 1, kept);
        }

        const note = layers.find((layer) => layer.id === ownNote.id);
        assert.isDefined(note);
        assert.strictEqual(note.parent, slotFrame.id);
        assert.deepEqual([note.x, note.y], [9, 7]);
        assert.isDefined(layers.find((layer) => layer.id === "card-inst")?.instanceOf);
      }),
  );

  it.effect(
    "merges two people editing the same slot concurrently with a third person editing the main component",
    () =>
      Effect.gen(function* () {
        const base = yield* makeCardFixture({ defaultText: "Default" });
        const slotFrame = findInstanceSlot(base, id("card-inst"));
        const baseRep = designToReplica(base);

        // Peer 1 adds a blue rectangle inside the slot.
        const layerA: Layer = {
          ...newLayer(
            id("peer-a-rect"),
            "Rectangle",
            { x: 8, y: 8, width: 60, height: 40 },
            slotFrame.id,
          ),
          name: "From A",
          fill: "#2563eb",
        };

        const designA = withSheet(base, apply(sheetOf(base), { kind: "add", layers: [layerA] }));
        const patchA = diffReplica(baseRep, designA, makeOpId("peer-a", 1));

        // Peer 2 concurrently adds a green text layer inside the SAME slot.
        const layerB: Layer = {
          ...newLayer(
            id("peer-b-text"),
            "Text",
            { x: 80, y: 8, width: 100, height: 24 },
            slotFrame.id,
          ),
          name: "From B",
          text: "Hello from B",
          fill: "#16a34a",
        };

        const designB = withSheet(base, apply(sheetOf(base), { kind: "add", layers: [layerB] }));
        const patchB = diffReplica(baseRep, designB, makeOpId("peer-b", 1));

        // Peer 3 concurrently updates the main component's card background and title.
        const designC = withSheet(
          base,
          apply(sheetOf(base), {
            kind: "change",
            edits: new Map([
              [id("card"), { fill: "#fde68a" }],
              [id("title"), { text: "Main Updated" }],
            ]),
          }),
        );

        const patchC = diffReplica(baseRep, designC, makeOpId("peer-c", 1));

        // Apply all 3 patches in different orders -> deterministic convergence with ALL edits preserved!
        const rep123 = applyPatch(
          applyPatch(applyPatch(baseRep, patchA, ServerSeq.make(1)), patchB, ServerSeq.make(2)),
          patchC,
          ServerSeq.make(3),
        );

        const rep321 = applyPatch(
          applyPatch(applyPatch(baseRep, patchC, ServerSeq.make(1)), patchB, ServerSeq.make(2)),
          patchA,
          ServerSeq.make(3),
        );

        const merged123 = replicaToDesign(rep123, activePage(base).id);
        const merged321 = replicaToDesign(rep321, activePage(base).id);

        assert.isTrue(isDesign(merged123));
        assert.isTrue(isDesign(merged321));
        assert.strictEqual(canonicalDesignJson(merged123), canonicalDesignJson(merged321));

        const finalSlotChildren = childrenOf(merged123, slotFrame.id);
        assert.strictEqual(finalSlotChildren.length, 2);
        assert.isTrue(finalSlotChildren.some((item) => item.id === layerA.id));
        assert.isTrue(finalSlotChildren.some((item) => item.id === layerB.id));

        assert.strictEqual(
          activePage(merged123).layers.find((item) => item.id === id("card-inst"))?.fill,
          "#fde68a",
        );

        // Peer A undoes their addition in the room -> removes ONLY layerA, keeping layerB and Main's update!
        const undoEntryA = captureUndoEntry(baseRep, patchA);
        const undoResult = buildUndoPatch(rep123, undoEntryA, makeOpId("peer-a", 2));

        const afterUndo = replicaToDesign(
          applyPatch(rep123, undoResult.patch, ServerSeq.make(4)),
          activePage(base).id,
        );

        const afterUndoChildren = childrenOf(afterUndo, slotFrame.id);
        assert.strictEqual(afterUndoChildren.length, 1);
        assert.strictEqual(afterUndoChildren[0]?.id, layerB.id);

        assert.strictEqual(
          activePage(afterUndo).layers.find((item) => item.id === id("card-inst"))?.fill,
          "#fde68a",
        );
      }),
  );

  it.effect(
    "opens old v1 and v2 files without content slots unchanged and copies slot layers to another file",
    () =>
      Effect.gen(function* () {
        // Old v1 and v2 files with a component and instance, no contentSlot fields anywhere.
        const legacyCard: Layer = {
          ...newLayer(id("old-card"), "Frame", { x: 0, y: 0, width: 200, height: 100 }),
          name: "Old Card",
          componentId: ComponentId.make("old-card"),
          componentProps: [
            {
              kind: "text",
              id: ComponentPropId.make("p1"),
              name: "Heading",
              slot: id("old-title"),
            },
          ],
        };

        const legacyTitle: Layer = {
          ...newLayer(
            id("old-title"),
            "Text",
            { x: 12, y: 12, width: 160, height: 24 },
            legacyCard.id,
          ),
          text: "Legacy",
        };

        const legacyInst: Layer = {
          ...newLayer(id("old-inst"), "Frame", { x: 240, y: 0, width: 200, height: 100 }),
          name: "Old Card instance",
          instanceOf: ComponentId.make("old-card"),
        };

        const legacyInstTitle: Layer = {
          ...newLayer(
            id("old-inst/old-title"),
            "Text",
            { x: 12, y: 12, width: 160, height: 24 },
            legacyInst.id,
          ),
          text: "Legacy",
          sourceNodeId: id("old-title"),
        };

        const rawV1 = JSON.stringify({
          version: 1,
          name: "Legacy V1",
          layers: [legacyCard, legacyTitle, legacyInst, legacyInstTitle],
        });

        const decodedV1 = yield* readDesign(rawV1);
        assert.strictEqual(activePage(decodedV1).layers.length, 4);

        assert.isTrue(
          activePage(decodedV1).layers.every(
            (item) => item.contentSlot === undefined && item.contentSlotCleared === undefined,
          ),
        );

        const rawV2 = JSON.stringify({
          version: 2,
          name: "Legacy File",
          activePageId: PageId.make("canvas"),
          pages: [
            {
              id: PageId.make("canvas"),
              name: "Canvas",
              layers: [legacyCard, legacyTitle, legacyInst, legacyInstTitle],
            },
          ],
        });

        const decoded = yield* readDesign(rawV2);
        const reencoded = yield* writeDesign(decoded);
        const roundTripped = yield* readDesign(reencoded);
        assert.deepStrictEqual(roundTripped, decoded);

        assert.isTrue(
          activePage(decoded).layers.every(
            (item) => item.contentSlot === undefined && item.contentSlotCleared === undefined,
          ),
        );

        // Copy an instance with a filled slot into another file that does NOT have the main component.
        const withSlot = yield* makeCardFixture();
        const slotFrame = findInstanceSlot(withSlot, id("card-inst"));

        const inside: Layer = {
          ...newLayer(
            id("inside-box"),
            "Rectangle",
            { x: 10, y: 10, width: 50, height: 50 },
            slotFrame.id,
          ),
          name: "Carried Box",
          fill: "#0ea5e9",
        };

        const filled = withSheet(
          withSlot,
          apply(sheetOf(withSlot), { kind: "add", layers: [inside] }),
        );

        const branch = indexBranches(filled)(id("card-inst"));
        assert.isDefined(branch);
        let seq = 0;

        const copied = copyLayers(
          branch,
          () => LayerId.make("pasted-" + String((seq += 1))),
          (root) => ({ parent: null, x: root.x, y: root.y, pins: null }),
        );

        const otherFile = fromSheet({ version: 1, name: "Other File", layers: [] });

        const pasted = withSheet(
          otherFile,
          apply(sheetOf(otherFile), { kind: "add", layers: copied.layers }),
        );

        assert.isTrue(isDesign(pasted));
        const pastedLayers = activePage(pasted).layers;

        // Orphaned instance freezes into ordinary frames while preserving the slot's carried content!
        assert.isTrue(
          pastedLayers.every(
            (item) => item.instanceOf === undefined && item.contentSlot === undefined,
          ),
        );

        const carried = pastedLayers.find((item) => item.name === "Carried Box");
        assert.isDefined(carried);
        assert.strictEqual(carried.fill, "#0ea5e9");
      }),
  );
});
