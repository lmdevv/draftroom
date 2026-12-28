import { assert, describe, it } from "@effect/vitest";
import { Array as Arr, Effect } from "effect";
import oldInstances from "./fixtures/instances-before-own-size.json" with { type: "json" };
import {
  activePage,
  apply,
  applyPatch,
  buildUndoPatch,
  canonicalDesignJson,
  canReadPatch,
  captureUndoEntry,
  changeComponent,
  changeNumberVariable,
  changePage,
  changeThemeToken,
  ClientId,
  copyLayers,
  designToReplica,
  diffReplica,
  encodeStyles,
  fromSheet,
  hasInstanceSizeOverrides,
  instanceSizeVersion,
  isDesign,
  LayerId,
  namesInstanceSizeOverrides,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  PageId,
  pasteStyles,
  readDesign,
  relativeSizing,
  ROOM_VERSION,
  RoomVersion,
  settleEdit,
  ThemeModeId,
  ThemeTokenId,
  withoutDeletedInstanceSizeOverrides,
  writeDesign,
  type Command,
  type DesignFile,
  type Layer,
  type Patch,
  type Replica,
  type SyncPatch,
} from "./index.ts";
import { settleDeletedTokens } from "./components.ts";

const id = (name: string) => LayerId.make(name);

const op = (client: string, seq: number) => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(seq),
});

function layerOf(file: DesignFile, target: LayerId): Layer {
  for (const page of file.pages) {
    const found = page.layers.find((layer) => layer.id === target);

    if (found !== undefined) return found;
  }

  throw new Error("Missing layer " + target);
}

function childOf(file: DesignFile, instance: LayerId, slot: LayerId): Layer {
  for (const page of file.pages) {
    const prefix = new Set<LayerId>([instance]);

    for (const layer of page.layers) {
      if (layer.parent !== null && prefix.has(layer.parent)) {
        prefix.add(layer.id);

        if (layer.sourceNodeId === slot) return layer;
      }
    }
  }

  throw new Error("Missing slot " + slot + " in " + instance);
}

function editPage(file: DesignFile, command: Command): DesignFile {
  const page = activePage(file);
  const next = apply({ version: 1, name: file.name, layers: page.layers }, command);

  const edited: DesignFile = {
    ...file,
    pages: Arr.map(file.pages, (item) =>
      item.id === page.id ? { ...item, layers: next.layers } : item,
    ),
  };

  return settleEdit(file, edited, false);
}

function patch(file: DesignFile, target: LayerId, change: Patch): DesignFile {
  return editPage(file, { kind: "change", edits: new Map([[target, change]]) });
}

const card = id("card");

const close = id("close");

const banner = id("banner");

const half = id("half");

const slotFrame = id("slot-frame");

const slotDefault = id("slot-default");

const board = id("board");

const instA = id("inst-a");

const instB = id("inst-b");

const baseDesign = Effect.gen(function* () {
  const sheet = fromSheet({
    version: 1,
    name: "Instance size",
    layers: [
      { ...newLayer(card, "Frame", { x: 0, y: 0, width: 200, height: 120 }), name: "Card" },
      {
        ...newLayer(close, "Rectangle", { x: 176, y: 8, width: 16, height: 16 }, card),
        name: "Close",
        pins: { horizontal: "end", vertical: "start" },
      },
      {
        ...newLayer(banner, "Frame", { x: 16, y: 32, width: 168, height: 32 }, card),
        name: "Banner",
        pins: { horizontal: "stretch", vertical: "start" },
      },
      {
        ...newLayer(half, "Rectangle", { x: 0, y: 72, width: 100, height: 20 }, card),
        name: "Half",
        widthSizing: relativeSizing(50),
      },
      {
        ...newLayer(slotFrame, "Frame", { x: 16, y: 96, width: 168, height: 20 }, card),
        name: "Body",
        pins: { horizontal: "stretch", vertical: "stretch" },
      },
      {
        ...newLayer(slotDefault, "Text", { x: 0, y: 0, width: 80, height: 16 }, slotFrame),
        name: "Default",
        text: "Default",
      },
      { ...newLayer(board, "Frame", { x: 0, y: 200, width: 600, height: 400 }), name: "Board" },
    ],
  });

  const promoted = yield* changeComponent(sheet, { kind: "promote", id: card });

  const slotted = yield* changeComponent(promoted, {
    kind: "setContentSlot",
    id: slotFrame,
    name: "children",
  });

  const withA = yield* changeComponent(slotted, {
    kind: "instantiate",
    id: instA,
    source: card,
    parent: board,
    x: 20,
    y: 20,
  });

  return yield* changeComponent(withA, {
    kind: "instantiate",
    id: instB,
    source: card,
    parent: board,
    x: 260,
    y: 20,
  });
});

describe("instance own size", () => {
  it.effect("overrides width independently of height and reflows pinned and percent children", () =>
    Effect.gen(function* () {
      const start = yield* baseDesign;
      const widened = patch(start, instA, { width: 320 });

      assert.isTrue(isDesign(widened));
      assert.strictEqual(layerOf(widened, instA).width, 320);
      assert.strictEqual(layerOf(widened, instA).height, 120);
      assert.strictEqual(layerOf(widened, instB).width, 200);
      assert.strictEqual(layerOf(widened, card).width, 200);

      // Pinned and relative children react without recording false child overrides.
      assert.strictEqual(childOf(widened, instA, close).x, 296);
      assert.strictEqual(childOf(widened, instA, banner).width, 288);
      assert.strictEqual(childOf(widened, instA, half).width, 160);
      assert.deepEqual(layerOf(widened, instA).overrides, { [card]: { width: 320 } });

      // Main component edits: non-overridden height follows, overridden width stays, new children arrive.
      const mainEdited = patch(widened, card, { width: 240, height: 180, fill: "#dbeafe" });
      assert.strictEqual(layerOf(mainEdited, instA).width, 320);
      assert.strictEqual(layerOf(mainEdited, instA).height, 180);
      assert.strictEqual(layerOf(mainEdited, instA).fill, "#dbeafe");
      assert.strictEqual(layerOf(mainEdited, instB).width, 240);
      assert.strictEqual(layerOf(mainEdited, instB).height, 180);
      assert.strictEqual(childOf(mainEdited, instA, slotFrame).height, 80);

      // Round-trip serialization preserves overridden size.
      const reloaded = yield* readDesign(yield* writeDesign(mainEdited));
      assert.deepEqual(reloaded, mainEdited);
    }),
  );

  it.effect("reflows custom slot content without double-shifting on subsequent edits", () =>
    Effect.gen(function* () {
      const start = yield* baseDesign;
      const aSlot = childOf(start, instA, slotFrame);
      const customId = id("custom-pin");

      const withCustom = editPage(start, {
        kind: "add",
        layers: [
          {
            ...newLayer(customId, "Rectangle", { x: 140, y: 2, width: 20, height: 16 }, aSlot.id),
            name: "Pinned custom",
            pins: { horizontal: "end", vertical: "start" },
          },
        ],
      });

      const widened = patch(withCustom, instA, { width: 300 });
      assert.strictEqual(layerOf(widened, customId).x, 240);

      // Unrelated edit on the instance must NOT shift custom slot content again.
      const faded = patch(widened, instA, { opacity: 0.6 });
      assert.strictEqual(layerOf(faded, customId).x, 240);

      // Resetting width shifts custom slot content back cleanly.
      const reset = yield* changeComponent(faded, {
        kind: "resetSlots",
        id: instA,
        slots: [card],
        keys: ["width", "widthSizing"],
      });

      assert.strictEqual(layerOf(reset, instA).width, 200);
      assert.strictEqual(layerOf(reset, customId).x, 140);
    }),
  );

  it.effect("supports sizing modes, limits, inner layer size overrides and nested instances", () =>
    Effect.gen(function* () {
      const start = yield* baseDesign;

      // Relative width on instA inside board (600px) -> 300px, no fixed width override stored.
      const rel = patch(start, instA, {
        widthSizing: { mode: "relative", percent: 50, min: 120, max: 450 },
      });

      assert.strictEqual(layerOf(rel, instA).width, 300);
      assert.deepEqual(layerOf(rel, instA).overrides, {
        [card]: { widthSizing: { mode: "relative", percent: 50, min: 120, max: 450 } },
      });
      assert.strictEqual(childOf(rel, instA, close).x, 276);

      // Resizing the parent board updates relative instA without creating a fixed width override.
      const widerBoard = patch(rel, board, { width: 800 });
      assert.strictEqual(layerOf(widerBoard, instA).width, 400);
      assert.isUndefined(layerOf(widerBoard, instA).overrides?.[card]?.width);

      // Inner layer size override inside instA.
      const innerBanner = childOf(start, instA, banner);
      const innerResized = patch(start, innerBanner.id, { height: 56 });
      assert.strictEqual(childOf(innerResized, instA, banner).height, 56);
      assert.strictEqual(childOf(innerResized, instB, banner).height, 32);
      assert.deepEqual(layerOf(innerResized, instA).overrides, { [banner]: { height: 56 } });

      // Nested instance inside another component.
      const outerMain = yield* changeComponent(start, { kind: "promote", id: board });
      const outerInst = id("outer-inst");

      const placedOuter = yield* changeComponent(outerMain, {
        kind: "instantiate",
        id: outerInst,
        source: board,
        parent: null,
        x: 700,
        y: 200,
      });

      const nestedInstA = childOf(placedOuter, outerInst, instA);
      const nestedResized = patch(placedOuter, nestedInstA.id, { width: 280 });
      assert.strictEqual(childOf(nestedResized, outerInst, instA).width, 280);
      assert.strictEqual(layerOf(nestedResized, instA).width, 200);
    }),
  );

  it.effect("preserves overridden size across variant switch, detach, copy and style paste", () =>
    Effect.gen(function* () {
      const start = yield* baseDesign;
      const largeId = id("card-large");

      const withVariant = yield* changeComponent(start, {
        kind: "variant",
        id: largeId,
        source: card,
        axis: "Size",
        defaultValue: "Default",
        option: "Large",
      });

      const largerVariant = patch(withVariant, largeId, { width: 260, height: 180 });
      const customWidth = patch(largerVariant, instA, { width: 340 });

      // Switching variant keeps overridden width and takes variant's height.
      const switched = yield* changeComponent(customWidth, {
        kind: "switch",
        id: instA,
        frame: largeId,
      });

      assert.strictEqual(layerOf(switched, instA).width, 340);
      assert.strictEqual(layerOf(switched, instA).height, 180);

      // Copy / duplicate preserves overridden size.
      let seq = 0;

      const copied = copyLayers(
        activePage(switched).layers.filter(
          (item) =>
            item.id === instA ||
            item.parent === instA ||
            item.parent === childOf(switched, instA, slotFrame).id,
        ),
        () => id("copy-" + String(++seq)),
        (root) => ({
          parent: root.parent,
          x: root.x + 20,
          y: root.y + 20,
          pins: root.pins ?? null,
        }),
      );

      assert.strictEqual(copied.layers[0]?.width, 340);
      assert.deepEqual(copied.layers[0]?.overrides, { [card]: { width: 340 } });

      // Paste styles preserves overridden size.
      const encoded = yield* encodeStyles({ ...layerOf(switched, instB), fill: "#fecdd3" });
      const page = activePage(switched);

      const pastedSheet = yield* pasteStyles(
        { version: 1, name: switched.name, layers: page.layers },
        new Set([instA]),
        encoded,
      );

      const pasted = settleEdit(
        switched,
        {
          ...switched,
          pages: Arr.map(switched.pages, (item) =>
            item.id === page.id ? { ...item, layers: pastedSheet.layers } : item,
          ),
        },
        false,
      );

      assert.strictEqual(layerOf(pasted, instA).width, 340);
      assert.strictEqual(layerOf(pasted, instA).fill, "#fecdd3");

      // Detach keeps the visible overridden size.
      const detached = yield* changeComponent(switched, { kind: "detach", id: instA });
      assert.isUndefined(layerOf(detached, instA).instanceOf);
      assert.strictEqual(layerOf(detached, instA).width, 340);
      assert.strictEqual(layerOf(detached, instA).height, 180);

      // Moving instance across pages preserves overridden size.
      const page2 = PageId.make("page-2");
      const withPage2 = changePage(switched, { kind: "add", id: page2, name: "Page 2" });
      assert.strictEqual(layerOf(withPage2, instA).width, 340);
    }),
  );

  it.effect(
    "binds number variables and container size tokens on instances across theme modes",
    () =>
      Effect.gen(function* () {
        const dark = ThemeModeId.make("dark");
        const hVar = NumberVariableId.make("h-var");
        const wTok = ThemeTokenId.make("w-tok");
        const minTok = ThemeTokenId.make("min-tok");
        const start = yield* baseDesign;

        const themed: DesignFile = {
          ...start,
          themeModes: [{ id: dark, name: "Dark" }],
          numberVariables: [
            { id: hVar, name: "CardH", value: 90, overrides: [{ modeId: dark, value: 150 }] },
          ],
          themeTokens: [
            {
              id: wTok,
              kind: "container",
              name: "card-w",
              value: 280,
              overrides: [{ modeId: dark, value: 360 }],
            },
            {
              id: minTok,
              kind: "container",
              name: "card-min",
              value: 140,
              overrides: [{ modeId: dark, value: 200 }],
            },
          ],
        };

        const withW = settleEdit(
          themed,
          yield* changeThemeToken(themed, {
            kind: "bind",
            id: wTok,
            layerId: instA,
            property: "width",
          }),
          false,
        );

        const withMin = settleEdit(
          withW,
          yield* changeThemeToken(withW, {
            kind: "bind",
            id: minTok,
            layerId: instA,
            property: "minWidth",
          }),
          false,
        );

        const withH = settleEdit(
          withMin,
          yield* changeNumberVariable(withMin, {
            kind: "bind",
            id: hVar,
            layerId: instA,
            property: "height",
          }),
          false,
        );

        assert.strictEqual(layerOf(withH, instA).width, 280);
        assert.strictEqual(layerOf(withH, instA).widthSizing?.min, 140);
        assert.strictEqual(layerOf(withH, instA).height, 90);
        assert.strictEqual(layerOf(withH, instB).width, 200);
        assert.strictEqual(layerOf(withH, instB).height, 120);

        // Switching theme mode updates instA's token-driven width/min/height and reflows pinned children.
        const inDark = settleEdit(withH, { ...withH, themeMode: dark }, false);
        assert.strictEqual(layerOf(inDark, instA).width, 360);
        assert.strictEqual(layerOf(inDark, instA).widthSizing?.min, 200);
        assert.strictEqual(layerOf(inDark, instA).height, 150);
        assert.strictEqual(childOf(inDark, instA, close).x, 336);

        // Deleting the number variable keeps the shown height as a literal override.
        const deleted = settleDeletedTokens(
          yield* changeNumberVariable(inDark, { kind: "delete", id: hVar }),
          inDark,
        );

        assert.strictEqual(layerOf(deleted, instA).height, 150);
        assert.isUndefined(layerOf(deleted, instA).numberBindings?.height);
        assert.strictEqual(layerOf(deleted, instA).overrides?.[card]?.height, 150);
      }),
  );

  it.effect(
    "opens old files unchanged without marking historical size differences as overrides",
    () =>
      Effect.gen(function* () {
        const opened = yield* readDesign(JSON.stringify(oldInstances));
        const historical = layerOf(opened, id("inst-historical"));
        const fillRoot = layerOf(opened, id("inst-fill-root"));
        const pill = layerOf(opened, id("inst-pill"));

        // Nothing moved, resized, or gained a size override on open.
        assert.strictEqual(historical.width, 220);
        assert.strictEqual(historical.x, 200);
        assert.deepEqual(historical.overrides, { [id("card-main")]: { opacity: 0.7 } });

        assert.strictEqual(fillRoot.width, 276);
        assert.isUndefined(fillRoot.overrides);

        assert.strictEqual(pill.width, 130);
        assert.deepEqual(pill.overrides, { [id("pill-text")]: { text: "Save changes", runs: [] } });

        // Editing an unrelated ordinary layer does not mark old instances as size-overridden.
        const afterUnrelated = patch(opened, id("ordinary-box"), { opacity: 0.5 });
        assert.isUndefined(
          layerOf(afterUnrelated, id("inst-historical")).overrides?.[id("card-main")]?.width,
        );
        assert.strictEqual(layerOf(afterUnrelated, id("inst-fill-root")).width, 276);
        assert.isUndefined(layerOf(afterUnrelated, id("inst-fill-root")).overrides);
        assert.isUndefined(
          layerOf(afterUnrelated, id("inst-pill")).overrides?.[id("pill-main")]?.width,
        );
      }),
  );

  it.effect("merges concurrent room resizes, main edits, undo and gates version 8 cleanly", () =>
    Effect.gen(function* () {
      const start = yield* baseDesign;
      const room = designToReplica(start);
      assert.isFalse(hasInstanceSizeOverrides(room));
      assert.strictEqual(ROOM_VERSION, instanceSizeVersion);

      // Alice resizes instA width; Bob concurrently resizes instA height.
      const alicePatch = diffReplica(room, patch(start, instA, { width: 320 }), op("alice", 1));
      const bobPatch = diffReplica(room, patch(start, instA, { height: 210 }), op("bob", 1));

      assert.isTrue(namesInstanceSizeOverrides(alicePatch));
      assert.isTrue(namesInstanceSizeOverrides(bobPatch));
      assert.isFalse(canReadPatch(RoomVersion.make(7), alicePatch, () => null));
      assert.isTrue(canReadPatch(instanceSizeVersion, alicePatch, () => null));

      const ab = applyPatch(applyPatch(room, alicePatch), bobPatch);
      const ba = applyPatch(applyPatch(room, bobPatch), alicePatch);
      assert.strictEqual(
        canonicalDesignJson(normalizeReplica(ab)),
        canonicalDesignJson(normalizeReplica(ba)),
      );

      const merged = normalizeReplica(ab);
      assert.strictEqual(layerOf(merged, instA).width, 320);
      assert.strictEqual(layerOf(merged, instA).height, 210);
      assert.strictEqual(childOf(merged, instA, close).x, 296);
      assert.isTrue(hasInstanceSizeOverrides(ab));

      // Bob undoes only his height resize -> Alice's width stays!
      const bobUndoDeltas = captureUndoEntry(room, bobPatch);
      const bobUndo = buildUndoPatch(ab, bobUndoDeltas, op("bob", 2));
      const afterBobUndo = normalizeReplica(applyPatch(ab, bobUndo.patch));
      assert.strictEqual(layerOf(afterBobUndo, instA).width, 320);
      assert.strictEqual(layerOf(afterBobUndo, instA).height, 120);

      // Concurrent main edit (Alice) + instance width resize (Bob).
      const mainPatch = diffReplica(
        room,
        patch(start, card, { width: 260, height: 180, fill: "#fef08a" }),
        op("alice", 2),
      );

      const instPatch = diffReplica(room, patch(start, instA, { width: 340 }), op("bob", 3));

      const mainThenInst = normalizeReplica(applyPatch(applyPatch(room, mainPatch), instPatch));
      const instThenMain = normalizeReplica(applyPatch(applyPatch(room, instPatch), mainPatch));
      assert.strictEqual(canonicalDesignJson(mainThenInst), canonicalDesignJson(instThenMain));
      assert.strictEqual(layerOf(mainThenInst, instA).width, 340);
      assert.strictEqual(layerOf(mainThenInst, instA).height, 180);
      assert.strictEqual(layerOf(mainThenInst, instA).fill, "#fef08a");
      assert.strictEqual(layerOf(mainThenInst, instB).width, 260);
      assert.strictEqual(layerOf(mainThenInst, instB).height, 180);

      // Deleting the resized instance allows an older (v7) app to join cleanly.
      const deletedPatch: SyncPatch = {
        opId: op("alice", 3),
        ops: [{ op: "layer.alive", id: instA, value: false }],
      };

      const afterDelete: Replica = applyPatch(ab, deletedPatch);
      assert.isFalse(hasInstanceSizeOverrides(afterDelete));
      const stripped = withoutDeletedInstanceSizeOverrides(afterDelete);
      assert.isUndefined(stripped.layers[instA]?.fields.overrides?.[card]?.width);
      assert.isUndefined(stripped.layers[instA]?.fields.overrides?.[card]?.height);
    }),
  );

  it.effect(
    "never brings back stale linked size values on edit, detach, or concurrent deletion in a room",
    () =>
      Effect.gen(function* () {
        const dark = ThemeModeId.make("dark");
        const varW = NumberVariableId.make("var-w");
        const tokW = ThemeTokenId.make("tok-w");
        const start = yield* baseDesign;

        const withTokens: DesignFile = {
          ...start,
          themeModes: [{ id: dark, name: "Dark" }],
          numberVariables: [
            { id: varW, name: "CardW", value: 240, overrides: [{ modeId: dark, value: 360 }] },
          ],
          themeTokens: [
            {
              id: tokW,
              kind: "container",
              name: "card-w",
              value: 250,
              overrides: [{ modeId: dark, value: 340 }],
            },
          ],
        };

        // Bind instA width to varW (240) and instB width to tokW (250).
        const boundA = settleEdit(
          withTokens,
          yield* changeNumberVariable(withTokens, {
            kind: "bind",
            id: varW,
            layerId: instA,
            property: "width",
          }),
          false,
        );

        const boundBoth = settleEdit(
          boundA,
          yield* changeThemeToken(boundA, {
            kind: "bind",
            id: tokW,
            layerId: instB,
            property: "width",
          }),
          false,
        );

        // Put boundBoth into a room.
        const room0 = designToReplica(boundBoth);

        // Alice updates varW from 240 -> 320 and tokW from 250 -> 310.
        const editedVar = settleEdit(
          boundBoth,
          yield* changeNumberVariable(boundBoth, {
            kind: "edit",
            id: varW,
            name: "CardW",
            value: 320,
          }),
          false,
        );

        const editedBoth = settleEdit(
          editedVar,
          yield* changeThemeToken(editedVar, {
            kind: "edit",
            id: tokW,
            name: "card-w",
            value: 310,
          }),
          false,
        );

        const pAlice = diffReplica(room0, editedBoth, op("alice", 1));

        // Room after Alice's token edits matches plain local file, including pinned child positions!
        const roomAfterEdit = applyPatch(room0, pAlice);
        const syncedAfterEdit = normalizeReplica(roomAfterEdit);
        assert.strictEqual(layerOf(syncedAfterEdit, instA).width, 320);
        assert.strictEqual(childOf(syncedAfterEdit, instA, close).x, 296);
        assert.strictEqual(layerOf(syncedAfterEdit, instB).width, 310);
        assert.strictEqual(childOf(syncedAfterEdit, instB, close).x, 286);

        // Bob concurrently deletes varW and tokW from room0 (without knowing Alice updated them).
        const delVar = settleDeletedTokens(
          yield* changeNumberVariable(boundBoth, { kind: "delete", id: varW }),
          boundBoth,
        );

        const delBoth = settleDeletedTokens(
          yield* changeThemeToken(delVar, { kind: "delete", id: tokW }),
          delVar,
        );

        // Simulate pure token deletion concurrent with Alice's edits (token alive=false, keeping Alice's links).
        const pBobDelete: SyncPatch = {
          opId: op("bob", 1),
          ops: [
            { op: "numberVariable.alive", id: varW, value: false },
            { op: "themeToken.alive", id: tokW, value: false },
          ],
        };

        // Both orderings converge and show Alice's latest values (320 / 310), NOT stale 240 / 250!
        const roomDelAB = applyPatch(roomAfterEdit, pBobDelete);
        const roomDelBA = applyPatch(applyPatch(room0, pBobDelete), pAlice);
        assert.strictEqual(
          canonicalDesignJson(normalizeReplica(roomDelAB)),
          canonicalDesignJson(normalizeReplica(roomDelBA)),
        );

        const afterDel = normalizeReplica(roomDelAB);
        assert.strictEqual(layerOf(afterDel, instA).width, 320);
        assert.strictEqual(childOf(afterDel, instA, close).x, 296);
        assert.strictEqual(layerOf(afterDel, instB).width, 310);
        assert.strictEqual(childOf(afterDel, instB, close).x, 286);

        // A subsequent unrelated edit (opacity) must NOT revert instA/instB back to stale 240/250!
        const afterOpacity = patch(afterDel, instA, { opacity: 0.7 });
        assert.strictEqual(layerOf(afterOpacity, instA).width, 320);
        assert.strictEqual(childOf(afterOpacity, instA, close).x, 296);
        assert.strictEqual(layerOf(afterOpacity, instA).overrides?.[card]?.width, 320);
        assert.isUndefined(layerOf(afterOpacity, instA).overrides?.[card]?.numberBindings?.width);

        // Local delete path also writes shown value (delBoth checked here so nothing is unused).
        assert.strictEqual(layerOf(delBoth, instA).width, 240);
        assert.strictEqual(layerOf(delBoth, instB).width, 250);

        // Detaching varW while instA is in Dark mode writes Dark mode's shown 360, not stale 240.
        const inDark = patch(boundBoth, board, { themeMode: dark });
        assert.strictEqual(layerOf(inDark, instA).width, 360);

        const detached = settleEdit(
          inDark,
          yield* changeNumberVariable(inDark, {
            kind: "detach",
            layerId: instA,
            property: "width",
          }),
          false,
        );

        assert.strictEqual(layerOf(detached, instA).width, 360);
        assert.strictEqual(layerOf(detached, instA).overrides?.[card]?.width, 360);
        assert.isUndefined(layerOf(detached, instA).overrides?.[card]?.numberBindings?.width);
      }),
  );
});
