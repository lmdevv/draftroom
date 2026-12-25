import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  changeTheme,
  changeColorToken,
  changeNumberVariable,
  changeTypographyToken,
  ColorTokenId,
  NumberVariableId,
  TypographyTokenId,
  ThemeModeId,
  LayerId,
  PageId,
  newLayer,
  fromSheet,
  readDesign,
  writeDesign,
  reconcileTokens,
  withSheet,
  typeStyleOf,
  type Layer,
  type DesignFile,
} from "./index.ts";

const night = ThemeModeId.make("night");

const fog = ThemeModeId.make("fog");

const ink = ColorTokenId.make("ink");

const inset = NumberVariableId.make("inset");

const heading = TypographyTokenId.make("heading");

const box = { x: 0, y: 0, width: 100, height: 100 };

const board = newLayer(LayerId.make("board"), "Frame", box);

const inner = { ...board, id: LayerId.make("inner"), parent: board.id };

const text: Layer = {
  ...newLayer(LayerId.make("text"), "Text", box),
  parent: inner.id,
  fill: "#ffffff",
  fillToken: ink,
  typographyToken: heading,
  numberBindings: { width: inset },
};

const base = fromSheet({ version: 1, name: "Beacon", layers: [] });

const page = base.pages[0];

const headingValue = typeStyleOf(text);

const file: DesignFile = {
  ...base,
  colorTokens: [{ id: ink, name: "Ink", value: "#ffffff" }],
  numberVariables: [{ id: inset, name: "Inset", value: 100 }],
  typographyTokens: [{ id: heading, name: "Heading", value: headingValue }],
  pages: [
    { ...page, layers: [board, inner, text] },
    {
      id: PageId.make("second"),
      name: "Second",
      layers: [
        { ...text, id: LayerId.make("protected"), parent: null, locked: true, hidden: true },
      ],
    },
  ],
};

const themed = Effect.gen(function* () {
  const created = yield* changeTheme(file, {
    kind: "create",
    id: night,
    name: " Night ",
    frameId: board.id,
  });

  const painted = yield* changeColorToken(created, {
    kind: "edit",
    id: ink,
    name: "Ink",
    modeId: night,
    value: "#113355",
  });

  const sized = yield* changeNumberVariable(painted, {
    kind: "edit",
    id: inset,
    name: "Inset",
    modeId: night,
    value: 70,
  });

  return yield* changeTypographyToken(sized, {
    kind: "edit",
    id: heading,
    name: "Heading",
    modeId: night,
    value: { ...headingValue, fontSize: 36 },
  });
});

it.effect("nested overrides, explicit Base and locked inactive uses follow document changes", () =>
  Effect.gen(function* () {
    const scoped = yield* themed;
    const original = activePage(scoped).layers[2];
    assert.strictEqual(original?.fill, "#113355");
    assert.strictEqual(original?.width, 70);
    assert.strictEqual(original?.fontSize, 36);
    assert.strictEqual(scoped.pages[1]?.layers[0]?.fill, "#ffffff");
    const global = yield* changeTheme(scoped, { kind: "document", mode: night });
    assert.strictEqual(global.pages[1]?.layers[0]?.width, 70);
    const isolated = yield* changeTheme(global, { kind: "frame", frameId: inner.id, mode: null });
    assert.strictEqual(activePage(isolated).layers[2]?.fill, "#ffffff");

    const nested = yield* changeTheme(isolated, {
      kind: "create",
      id: fog,
      name: "Fog",
      frameId: inner.id,
    });

    const restyled = yield* changeColorToken(nested, {
      kind: "edit",
      id: ink,
      name: "Ink",
      value: "#555555",
    });

    assert.strictEqual(activePage(restyled).layers[2]?.fill, "#555555");
    assert.strictEqual(restyled.pages[1]?.layers[0]?.fill, "#113355");
    const renamed = yield* changeTheme(restyled, { kind: "rename", id: fog, name: "Mist" });
    assert.deepEqual(yield* readDesign(yield* writeDesign(renamed)), renamed);
    const inherited = yield* changeTheme(renamed, { kind: "delete", id: fog });
    assert.strictEqual(activePage(inherited).layers[2]?.fill, "#113355");
    const reset = yield* changeColorToken(inherited, { kind: "reset", id: ink, modeId: night });
    assert.strictEqual(reset.pages[1]?.layers[0]?.fill, "#555555");
    assert.strictEqual(
      yield* changeColorToken(reset, { kind: "reset", id: ink, modeId: night }),
      reset,
    );
    const removed = yield* changeTheme(reset, { kind: "delete", id: night });
    assert.isUndefined(removed.themeModes);
    assert.isUndefined(removed.themeMode);
    assert.isUndefined(removed.typographyTokens?.[0]?.overrides);
    assert.deepEqual(removed.numberVariables, file.numberVariables);
    assert.strictEqual(activePage(removed).layers[2]?.width, 100);
    assert.deepEqual(yield* readDesign(yield* writeDesign(removed)), removed);
  }),
);

it.effect(
  "moving a branch resolves its destination while explicit local changes detach independently",
  () =>
    Effect.gen(function* () {
      const scoped = yield* themed;
      const selected = activePage(scoped).layers[2];

      if (!selected) assert.fail("Missing title");
      const inserted = { ...selected, id: LayerId.make("inserted"), parent: null };

      const moved = reconcileTokens(
        withSheet(scoped, {
          version: 1,
          name: "Beacon",
          layers: [board, { ...inner, parent: null }, { ...selected, width: 95 }, inserted],
        }),
        scoped,
      );

      const child = activePage(moved).layers[2];
      assert.strictEqual(child?.fillToken, ink);
      assert.strictEqual(child?.fill, "#ffffff");
      assert.strictEqual(child?.width, 95);
      assert.isUndefined(child?.numberBindings);
      assert.strictEqual(child?.fontSize, headingValue.fontSize);
      assert.strictEqual(activePage(moved).layers[3]?.width, 100);
      assert.deepEqual(yield* readDesign(yield* writeDesign(moved)), moved);
    }),
);

it.effect("malformed definitions and assignments fail before history or export", () =>
  Effect.gen(function* () {
    const scoped = yield* themed;
    const definition = { id: night, name: "Night" };
    const token = scoped.colorTokens?.[0];

    if (!token) assert.fail("Missing token");
    const duplicate = { modeId: night, value: "#332211" };

    for (const bad of [
      { ...scoped, themeMode: fog },
      { ...scoped, themeModes: [definition, definition] },
      { ...scoped, themeModes: [definition, { id: fog, name: "NIGHT" }] },
      { ...scoped, themeModes: [{ id: "base", name: "Bad" }] },
      { ...scoped, colorTokens: [{ ...token, overrides: [duplicate, duplicate] }] },
      { ...scoped, colorTokens: [{ ...token, overrides: [{ ...duplicate, modeId: fog }] }] },
      { ...scoped, pages: [{ ...page, layers: [board, inner, text] }], themeMode: night },
      { ...scoped, pages: [{ ...page, layers: [board, inner, { ...text, themeMode: night }] }] },
    ])
      assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(bad))));

    for (const name of ["", "Inherit", "BASE", "night"])
      assert.isTrue(
        yield* Effect.isFailure(changeTheme(scoped, { kind: "create", name, id: fog })),
      );
    assert.isTrue(
      yield* Effect.isFailure(
        changeTheme(scoped, { kind: "frame", frameId: text.id, mode: night }),
      ),
    );
    assert.isTrue(
      yield* Effect.isFailure(
        changeNumberVariable(scoped, {
          kind: "edit",
          id: inset,
          name: "Inset",
          modeId: night,
          value: 0,
        }),
      ),
    );
    assert.isTrue(
      yield* Effect.isFailure(
        changeColorToken(scoped, {
          kind: "edit",
          id: ink,
          name: "Ink",
          modeId: fog,
          value: "#ff0000",
        }),
      ),
    );
  }),
);
