import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  apply,
  applyPatch,
  changeTheme,
  changeThemeToken,
  ClientId,
  designToReplica,
  diffReplica,
  fromSheet,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  reconcileTokens,
  relativeSizing,
  ServerSeq,
  ThemeModeId,
  ThemeTokenId,
  withSheet,
  type Command,
  type DesignFile,
  type Layer,
  type Patch,
  type TokenBindingProperty,
} from "./index.ts";

const board = newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 400, height: 200 });

const child = newLayer(
  LayerId.make("child"),
  "Rectangle",
  { x: 40, y: 0, width: 100, height: 50 },
  board.id,
);

const card = ThemeTokenId.make("card");

const half = { widthSizing: relativeSizing(50) };

const stretch = { pins: { horizontal: "scale", vertical: "start" } } as const;

/** A file with a 240 px container token next to the board and its child. */
const fileWith = (patch: Partial<Layer> = {}): DesignFile => ({
  ...fromSheet({ version: 1, name: "Tokens", layers: [board, { ...child, ...patch }] }),
  themeTokens: [{ id: card, kind: "container", name: "card", value: 240 }],
});

const childOf = (file: DesignFile) => {
  const layer = file.pages[0].layers.find(({ id }) => id === child.id);
  assert(layer !== undefined);

  return layer;
};

const edited = (file: DesignFile, patch: Patch, shown?: Parameters<typeof apply>[2]) => {
  const command: Command = { kind: "change", edits: new Map([[child.id, patch]]) };
  const sheet = { version: 1, name: file.name, layers: file.pages[0].layers } as const;

  return reconcileTokens(withSheet(file, apply(sheet, command, shown)), file);
};

const bind = (
  file: DesignFile,
  property: TokenBindingProperty = "width",
  shown?: Parameters<typeof apply>[2],
) => changeThemeToken(file, { kind: "bind", id: card, layerId: child.id, property }, shown);

describe("a width token next to a size that is a part of the parent", () => {
  it.effect("choosing a percentage or Stretch clears the token", () =>
    Effect.gen(function* () {
      const linked = yield* bind(fileWith());
      assert.equal(childOf(linked).tokenBindings?.width, card);
      assert.equal(childOf(linked).width, 240);

      for (const patch of [half, stretch]) {
        const layer = childOf(edited(linked, patch));
        assert.isUndefined(layer.tokenBindings);
      }

      assert.equal(childOf(edited(linked, half)).width, 200);
      assert.equal(childOf(edited(linked, stretch)).width, 240);
    }),
  );

  it.effect("binding a token clears the percentage and keeps its limits", () =>
    Effect.gen(function* () {
      const file = edited(fileWith(), { widthSizing: { ...relativeSizing(50), max: 300 } });
      const layer = childOf(yield* bind(file));
      assert.deepEqual(layer.widthSizing, { mode: "fixed", min: null, max: 300 });
      assert.equal(layer.width, 240);
      assert.equal(layer.tokenBindings?.width, card);
    }),
  );

  it.effect("binding a token ends Stretch at the place on screen", () =>
    Effect.gen(function* () {
      const file = edited(fileWith(), stretch);

      // The browser shows the board twice as wide as the file says.
      const shown = () =>
        new Map(
          file.pages[0].layers.map((layer) => [
            layer.id,
            layer.id === board.id
              ? {
                  ...layer,
                  width: 800,
                  widthSizing: { mode: "fill", min: null, max: null } as const,
                }
              : { ...layer, x: 80, width: 200 },
          ]),
        );

      const wide: DesignFile = withSheet(file, {
        version: 1,
        name: file.name,
        layers: [{ ...board, widthSizing: { mode: "fill", min: null, max: null } }, childOf(file)],
      });

      const layer = childOf(yield* bind(wide, "width", shown));
      assert.deepEqual(layer.pins, { horizontal: "start", vertical: "start" });
      assert.deepEqual([layer.x, layer.width], [80, 240]);
      assert.equal(layer.tokenBindings?.width, card);
      const saved = childOf(yield* bind(wide));
      assert.deepEqual([saved.x, saved.width], [40, 240]);
    }),
  );

  it.effect("a room keeps one of the two, whichever edit arrives last", () =>
    Effect.gen(function* () {
      const starts = [fileWith(), edited(fileWith(), half), edited(fileWith(), stretch)];

      for (const file of starts) {
        const base = designToReplica(file);

        for (const patch of [{ widthSizing: relativeSizing(30) }, stretch]) {
          const linked = yield* bind(file);

          const patches = [linked, edited(file, patch)].map((next, index) =>
            diffReplica(base, next, {
              clientId: ClientId.make("client-" + String(index)),
              seq: OperationSeq.make(1),
            }),
          );

          for (const order of [patches, patches.toReversed()]) {
            const layer = childOf(
              normalizeReplica(
                order.reduce(
                  (replica, next, at) => applyPatch(replica, next, ServerSeq.make(at + 1)),
                  base,
                ),
              ),
            );

            const parted =
              layer.widthSizing?.mode === "relative" || layer.pins?.horizontal === "scale";

            assert.equal(parted, layer.tokenBindings?.width === undefined);
          }
        }
      }
    }),
  );

  it.effect("limit tokens stay next to a percentage, as limits do in CSS", () =>
    Effect.gen(function* () {
      const dark = ThemeModeId.make("dark");

      for (const patch of [half, stretch]) {
        const file = edited(fileWith({ width: 200 }), patch);
        const wide = yield* bind(file, "minWidth");
        const layer = childOf(wide);
        assert.equal(layer.tokenBindings?.minWidth, card);
        assert.equal(layer.widthSizing?.mode ?? "fixed", patch === half ? "relative" : "fixed");
        assert.equal(layer.pins?.horizontal === "scale", patch === stretch);
        assert.equal(layer.width, 240);

        const themed = yield* changeTheme(wide, { kind: "create", id: dark, name: "Dark" });

        const edit = yield* changeThemeToken(themed, {
          kind: "edit",
          id: card,
          name: "card",
          value: 320,
          modeId: dark,
        });

        const switched = yield* changeTheme(edit, { kind: "document", mode: dark });
        assert.equal(childOf(switched).width, 320);
        const [relative] = [childOf(switched).widthSizing];

        if (patch === half) assert.include(relative, { mode: "relative", percent: 50, min: 320 });
      }
    }),
  );
});
