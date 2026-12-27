import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  changeComponent,
  changeTheme,
  changeThemeToken,
  designToReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  readDesign,
  settleEdit,
  ThemeModeId,
  ThemeTokenId,
  writeDesign,
  type DesignFile,
  type Layer,
  type ThemeTokenCommand,
} from "./index.ts";

const card = LayerId.make("card");

const title = LayerId.make("title");

const copy = LayerId.make("copy");

const board = LayerId.make("board");

const box = { x: 0, y: 0, width: 200, height: 80 };

const tokens = [
  ["opacity", "soft", 40],
  ["opacity", "faint", 20],
  ["radius", "round", 18],
  ["fontSize", "large", 40],
] as const;

/** Act as the editor does: one command, then component propagation and token settling. */
const act = Effect.fn("test.act")(function* (file: DesignFile, command: ThemeTokenCommand) {
  return settleEdit(file, yield* changeThemeToken(file, command), false);
});

const start = Effect.gen(function* () {
  let file = fromSheet({
    version: 1,
    name: "Overrides",
    layers: [
      { ...newLayer(card, "Frame", box), radius: 4 },
      { ...newLayer(title, "Text", box, card), fontSize: 20 },
      newLayer(board, "Frame", { x: 0, y: 400, width: 500, height: 300 }),
    ],
  });

  for (const [tokenKind, name, value] of tokens)
    file = yield* changeThemeToken(file, {
      kind: "define",
      tokenKind,
      id: ThemeTokenId.make(name),
      name,
      value,
    });

  file = yield* changeComponent(file, { kind: "promote", id: card });

  return yield* changeComponent(file, {
    kind: "instantiate",
    id: copy,
    source: card,
    parent: null,
    x: 400,
    y: 0,
  });
});

function layerOf(file: DesignFile, id: LayerId): Layer {
  const layer = activePage(file).layers.find((item) => item.id === id);
  assert.isDefined(layer);

  return layer;
}

function copyOf(file: DesignFile, slot: LayerId): Layer {
  const layer = activePage(file).layers.find(
    (item) => item.sourceNodeId === slot && item.parent === copy,
  );

  assert.isDefined(layer);

  return layer;
}

const byId = (file: DesignFile) =>
  new Map(activePage(file).layers.map((layer) => [layer.id, layer]));

/** The result must also be what a saved file and a shared room show. */
const assertStable = Effect.fn("test.assertStable")(function* (file: DesignFile) {
  assert.isTrue(isDesign(file));
  assert.deepEqual(yield* readDesign(yield* writeDesign(file)), file);
  const shared = normalizeReplica(designToReplica(file));
  // A room lists the layers in tree order.
  assert.deepEqual(byId(shared), byId(file));
});

/** Any later edit of the main component rebuilds its instances. */
const touchMain = (file: DesignFile) => {
  const [page, ...rest] = file.pages;

  const layers = page.layers.map((layer) =>
    layer.id === card ? { ...layer, height: layer.height + 10 } : layer,
  );

  return settleEdit(file, { ...file, pages: [{ ...page, layers }, ...rest] }, false);
};

const id = (name: (typeof tokens)[number][1]) => ThemeTokenId.make(name);

describe("typed tokens on a component instance", () => {
  it.effect("keeps a link on the instance and on a layer inside it", () =>
    Effect.gen(function* () {
      let file = yield* start;
      const inner = copyOf(file, title).id;
      file = yield* act(file, {
        kind: "bind",
        id: id("large"),
        layerId: inner,
        property: "fontSize",
      });
      file = yield* act(file, {
        kind: "bind",
        id: id("soft"),
        layerId: copy,
        property: "opacity",
      });
      file = yield* act(file, {
        kind: "bind",
        id: id("round"),
        layerId: copy,
        property: "radius",
      });
      assert.deepEqual(layerOf(file, copy).tokenBindings, {
        opacity: id("soft"),
        radius: id("round"),
      });
      assert.deepEqual(copyOf(file, title).tokenBindings, { fontSize: id("large") });
      assert.isUndefined(layerOf(file, card).tokenBindings);
      yield* assertStable(file);

      file = yield* act(file, { kind: "edit", id: id("large"), name: "large", value: 48 });
      file = yield* act(file, { kind: "edit", id: id("round"), name: "round", value: 6 });
      file = touchMain(file);
      assert.strictEqual(copyOf(file, title).fontSize, 48);
      assert.strictEqual(layerOf(file, copy).radius, 6);
      assert.strictEqual(layerOf(file, copy).opacity, 0.4);
      assert.strictEqual(layerOf(file, title).fontSize, 20);
      assert.deepEqual(copyOf(file, title).tokenBindings, { fontSize: id("large") });
      yield* assertStable(file);
    }),
  );

  it.effect("keeps a detached property detached and at its value", () =>
    Effect.gen(function* () {
      let file = yield* start;
      file = yield* act(file, {
        kind: "bind",
        id: id("soft"),
        layerId: card,
        property: "opacity",
      });
      assert.deepEqual(layerOf(file, copy).tokenBindings, { opacity: id("soft") });

      file = yield* act(file, { kind: "detach", layerId: copy, property: "opacity" });
      file = yield* act(file, { kind: "edit", id: id("soft"), name: "soft", value: 70 });
      file = touchMain(file);
      assert.strictEqual(layerOf(file, card).opacity, 0.7);
      assert.strictEqual(layerOf(file, copy).opacity, 0.4);
      assert.isUndefined(layerOf(file, copy).tokenBindings);
      yield* assertStable(file);

      const reset = yield* changeComponent(file, {
        kind: "reset",
        id: copy,
        field: { slot: card, key: "opacity" },
      });

      assert.strictEqual(layerOf(reset, copy).opacity, 0.7);
      assert.deepEqual(layerOf(reset, copy).tokenBindings, { opacity: id("soft") });
    }),
  );

  it.effect("lets a value typed on the instance win over an inherited link", () =>
    Effect.gen(function* () {
      let file = yield* start;
      file = yield* act(file, {
        kind: "bind",
        id: id("soft"),
        layerId: card,
        property: "opacity",
      });
      const [page] = file.pages;

      const layers = page.layers.map((layer) =>
        layer.id === copy ? { ...layer, opacity: 0.9 } : layer,
      );

      file = settleEdit(file, { ...file, pages: [{ ...page, layers }] }, false);
      file = touchMain(file);
      assert.strictEqual(layerOf(file, copy).opacity, 0.9);
      assert.isUndefined(layerOf(file, copy).tokenBindings);
      assert.deepEqual(layerOf(file, card).tokenBindings, { opacity: id("soft") });
      yield* assertStable(file);
    }),
  );

  it.effect("keeps the last value when the linked token is deleted", () =>
    Effect.gen(function* () {
      let file = yield* start;
      file = yield* act(file, {
        kind: "bind",
        id: id("faint"),
        layerId: copy,
        property: "opacity",
      });
      file = yield* act(file, { kind: "edit", id: id("faint"), name: "faint", value: 30 });
      file = yield* act(file, { kind: "delete", id: id("faint") });
      file = touchMain(file);
      assert.strictEqual(layerOf(file, copy).opacity, 0.3);
      assert.isUndefined(layerOf(file, copy).tokenBindings);
      yield* assertStable(file);
    }),
  );

  it.effect("resolves an inherited link in the mode around the instance", () =>
    Effect.gen(function* () {
      const night = ThemeModeId.make("night");
      const nested = LayerId.make("nested");
      const create = { kind: "create", id: night, name: "Night", frameId: board } as const;
      let file = yield* changeTheme(yield* start, create);

      file = yield* changeComponent(file, {
        kind: "instantiate",
        id: nested,
        source: card,
        parent: board,
        x: 0,
        y: 0,
      });

      file = yield* act(file, {
        kind: "edit",
        id: id("soft"),
        name: "soft",
        value: 90,
        modeId: night,
      });

      file = yield* act(file, {
        kind: "bind",
        id: id("soft"),
        layerId: card,
        property: "opacity",
      });

      for (const design of [file, touchMain(file)]) {
        assert.strictEqual(layerOf(design, card).opacity, 0.4);
        assert.strictEqual(layerOf(design, copy).opacity, 0.4);
        assert.strictEqual(layerOf(design, nested).opacity, 0.9);
        assert.deepEqual(layerOf(design, nested).tokenBindings, { opacity: id("soft") });
        yield* assertStable(design);
      }
    }),
  );
});
