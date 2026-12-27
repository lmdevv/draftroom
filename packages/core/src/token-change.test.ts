import { assert, describe, it } from "@effect/vitest";
import { Effect, Equal } from "effect";
import {
  changeColorToken,
  changeThemeToken,
  ColorTokenId,
  fromSheet,
  mergeTypeStyle,
  ThemeModeId,
  ThemeTokenId,
  tokenChange,
  type DesignFile,
  type TypographyToken,
} from "./index.ts";

const brand = ColorTokenId.make("brand");

const base = ColorTokenId.make("base");

const night = ThemeModeId.make("night");

const file: DesignFile = {
  ...fromSheet({ version: 1, name: "Tokens", layers: [] }),
  themeModes: [{ id: night, name: "Night" }],
  colorTokens: [
    { id: brand, name: "brand", value: "#111111" },
    { id: base, name: "base", value: "#222222" },
  ],
};

const opened = { name: "brand", value: "#111111", alias: null } as const;

const change = (left: Partial<{ name: string; value: string; alias: ColorTokenId | null }>) =>
  tokenChange<ColorTokenId, string>(brand, opened, { ...opened, ...left });

describe("saving a token form", () => {
  it.effect("writes only the property that the person changed", () =>
    Effect.gen(function* () {
      const recolored = change({ value: "#00aa00" });
      const renamed = change({ name: "primary" });
      const linked = change({ alias: base });
      assert.isDefined(recolored);
      assert.isDefined(renamed);
      assert.isDefined(linked);

      // Somebody else renamed the token while this form was open.
      const theirs = yield* changeColorToken(file, { kind: "rename", id: brand, name: "theirs" });
      const color = yield* changeColorToken(theirs, recolored);
      assert.deepEqual(color.colorTokens?.[0], { id: brand, name: "theirs", value: "#00aa00" });
      const alias = yield* changeColorToken(theirs, linked);
      assert.deepEqual(alias.colorTokens?.[0], {
        id: brand,
        name: "theirs",
        value: "#222222",
        alias: base,
      });

      // Somebody else changed the value or linked the token.
      const valued = yield* changeColorToken(file, { kind: "edit", id: brand, value: "#0000ff" });
      const named = yield* changeColorToken(valued, renamed);
      assert.deepEqual(named.colorTokens?.[0], { id: brand, name: "primary", value: "#0000ff" });
      const followed = yield* changeColorToken(file, { kind: "alias", id: brand, target: base });
      const kept = yield* changeColorToken(followed, renamed);
      assert.strictEqual(kept.colorTokens?.[0]?.alias, base);
      assert.strictEqual(kept.colorTokens?.[0]?.name, "primary");
    }),
  );

  it.effect("writes the value to the mode it was edited in", () =>
    Effect.gen(function* () {
      const command = tokenChange<ColorTokenId, string>(
        brand,
        opened,
        { ...opened, value: "#00aa00" },
        night,
      );

      assert.deepEqual(command, { kind: "edit", id: brand, value: "#00aa00", modeId: night });
      assert.isDefined(command);
      const { colorTokens } = yield* changeColorToken(file, command);
      assert.strictEqual(colorTokens?.[0]?.value, "#111111");
      assert.deepEqual(colorTokens?.[0]?.overrides, [{ modeId: night, value: "#00aa00" }]);
    }),
  );

  it("writes nothing when nothing changed", () => {
    assert.isUndefined(change({}));
    assert.isUndefined(change({ name: " brand " }));
  });

  it.effect("checks a new name of a typed token too", () =>
    Effect.gen(function* () {
      const typed: DesignFile = {
        ...file,
        themeTokens: [
          { id: ThemeTokenId.make("a"), kind: "radius", name: "a", value: 1 },
          { id: ThemeTokenId.make("b"), kind: "radius", name: "b", value: 2 },
        ],
      };

      const id = ThemeTokenId.make("a");
      const renamed = yield* changeThemeToken(typed, { kind: "rename", id, name: "c" });
      assert.strictEqual(renamed.themeTokens?.[0]?.name, "c");
      yield* Effect.flip(changeThemeToken(typed, { kind: "rename", id, name: "B" }));
      yield* Effect.flip(changeThemeToken(typed, { kind: "rename", id, name: " " }));
      const same = yield* changeThemeToken(typed, { kind: "rename", id, name: "a" });
      assert.strictEqual(same, typed);
    }),
  );

  it("joins the fields of a type style that two people changed", () => {
    const before: TypographyToken["value"] = {
      fontSize: 20,
      typography: {
        family: "Inter Variable",
        weight: 400,
        italic: true,
        lineHeight: "1.5",
        letterSpacing: "0%",
        align: "left",
        transform: "none",
        decoration: "none",
        overflow: "visible",
        lines: 2,
      },
    };

    const { italic: _italic, ...upright } = before.typography;
    const mine = { fontSize: 24, typography: upright };
    const theirs = { ...before, typography: { ...before.typography, weight: 700 } };

    assert.isTrue(
      Equal.equals(mergeTypeStyle(before, mine, theirs), {
        fontSize: 24,
        typography: { ...upright, weight: 700 },
      }),
    );
  });
});
