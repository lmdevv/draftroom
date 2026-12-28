import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  apply,
  applyPatch,
  changeComponent,
  changeNumberVariable,
  changeTheme,
  changeThemeToken,
  changeTypographyToken,
  ClientId,
  convertNumberVariableKind,
  designToReplica,
  diffReplica,
  findLostEdit,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  readDesign,
  ServerSeq,
  settleEdit,
  ThemeModeId,
  ThemeToken,
  ThemeTokenId,
  TypographyTokenId,
  typographyOf,
  writeDesign,
  type DesignFile,
  type Layer,
  type SlotOverrides,
  type SlotTokenProperty,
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
  ["spacing", "space", 14],
  ["container", "narrow", 150],
  ["fontFamily", "sans", "system-ui"],
  ["fontWeight", "heavy", 800],
  ["lineHeight", "loose", "2"],
  ["letterSpacing", "wide", "2px"],
] as const;

const flex = {
  direction: "row",
  gap: 6,
  padding: 10,
  align: "start",
  justify: "start",
  wrap: { enabled: true, gap: 5, align: "start" },
} as const;

const themeToken = ([kind, name, value]: (typeof tokens)[number]) =>
  Schema.decodeUnknownSync(ThemeToken)({ id: name, kind, name, value });

/** Act as the editor does: one command, then component propagation and token settling. */
const act = Effect.fn("test.act")(function* (file: DesignFile, command: ThemeTokenCommand) {
  return settleEdit(file, yield* changeThemeToken(file, command), false);
});

const start = Effect.gen(function* () {
  let file = fromSheet({
    version: 1,
    name: "Overrides",
    layers: [
      { ...newLayer(card, "Frame", box), radius: 4, layout: flex },
      { ...newLayer(title, "Text", box, card), fontSize: 20 },
      newLayer(board, "Frame", { x: 0, y: 400, width: 500, height: 300 }),
    ],
  });

  file = { ...file, themeTokens: tokens.map(themeToken) };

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

/** Every property of an instance slot that a typed token can drive, with a way to read it. */
const slotCases: readonly (readonly [
  property: SlotTokenProperty,
  name: (typeof tokens)[number][1],
  slot: LayerId,
  field: keyof SlotOverrides,
  read: (layer: Layer) => string | number | Layer["radius"] | undefined,
])[] = [
  ["opacity", "soft", card, "opacity", (layer) => layer.opacity],
  ["fillOpacity", "soft", card, "fill", (layer) => layer.fillOpacity ?? 1],
  ["radius", "round", card, "radius", (layer) => layer.radius],
  ["padding", "space", card, "layout", (layer) => layer.layout?.padding],
  ["gap", "space", card, "layout", (layer) => layer.layout?.gap],
  ["lineGap", "space", card, "layout", (layer) => layer.layout?.wrap?.gap],
  ["fontFamily", "sans", title, "typography", (layer) => typographyOf(layer).family],
  ["fontWeight", "heavy", title, "typography", (layer) => typographyOf(layer).weight],
  ["fontSize", "large", title, "typography", (layer) => layer.fontSize],
  ["lineHeight", "loose", title, "typography", (layer) => typographyOf(layer).lineHeight],
  ["letterSpacing", "wide", title, "typography", (layer) => typographyOf(layer).letterSpacing],
];

const slotOf = (file: DesignFile, slot: LayerId) =>
  slot === card ? layerOf(file, copy) : copyOf(file, slot);

for (const [property, name, slot, field, read] of slotCases)
  it.effect("an instance keeps, unlinks, loses and resets its own link on " + property, () =>
    Effect.gen(function* () {
      const base = yield* start;
      const layerId = slotOf(base, slot).id;
      const original = read(slotOf(base, slot));
      const linked = yield* act(base, { kind: "bind", id: id(name), layerId, property });
      const value = read(slotOf(linked, slot));
      assert.notDeepEqual(value, original);
      assert.deepEqual(slotOf(linked, slot).tokenBindings, { [property]: id(name) });
      assert.deepEqual(layerOf(linked, copy).overrides?.[slot]?.tokenBindings, {
        [property]: id(name),
      });
      assert.deepEqual(read(slotOf(touchMain(linked), slot)), value);
      assert.deepEqual(read(layerOf(linked, slot)), original);
      yield* assertStable(linked);

      const detached = yield* act(linked, { kind: "detach", layerId, property });
      const gone = yield* act(linked, { kind: "delete", id: id(name) });

      for (const file of [touchMain(detached), touchMain(gone)]) {
        assert.deepEqual(read(slotOf(file, slot)), value);
        assert.isUndefined(slotOf(file, slot).tokenBindings);
        assert.isUndefined(layerOf(file, copy).overrides?.[slot]?.tokenBindings);
        yield* assertStable(file);
      }

      const reset = yield* changeComponent(linked, {
        kind: "reset",
        id: copy,
        field: { slot, key: field },
      });

      assert.deepEqual(read(slotOf(reset, slot)), original);
      assert.isUndefined(layerOf(reset, copy).overrides);
    }),
  );

const op = (client: string) => ({
  clientId: ClientId.make(client.repeat(8)),
  seq: OperationSeq.make(1),
});

/** What a room shows after two people edit the same document at once, for each order of arrival. */
function meet(file: DesignFile, a: DesignFile, b: DesignFile): readonly DesignFile[] {
  const base = designToReplica(file);
  const mine = diffReplica(base, a, op("a"));
  const theirs = diffReplica(base, b, op("b"));

  return [
    [mine, theirs],
    [theirs, mine],
  ].map((patches) => {
    const ops = patches.flatMap((patch) => patch.ops);
    assert.isTrue(ops.some((entry) => entry.op === "layer.override.set"));

    const room = normalizeReplica(
      patches.reduce(
        (replica, patch, index) => applyPatch(replica, patch, ServerSeq.make(index + 1)),
        base,
      ),
    );

    assert.isTrue(isDesign(room));

    return room;
  });
}

describe("two people override one instance slot", () => {
  it.effect("keeps both links when they are on different properties", () =>
    Effect.gen(function* () {
      const file = yield* start;
      const bind = { kind: "bind", layerId: copy } as const;

      const rooms = meet(
        file,
        yield* act(file, { ...bind, id: id("soft"), property: "opacity" }),
        yield* act(file, { ...bind, id: id("space"), property: "gap" }),
      );

      const links = { opacity: id("soft"), gap: id("space") };

      for (const merged of rooms) {
        assert.deepEqual(layerOf(merged, copy).tokenBindings, links);
        assert.deepEqual(layerOf(merged, copy).overrides?.[card]?.tokenBindings, links);
        assert.strictEqual(layerOf(merged, copy).opacity, 0.4);
        assert.strictEqual(layerOf(merged, copy).layout?.gap, 14);
        yield* assertStable(merged);
      }
    }),
  );

  it.effect("keeps one link when a variable and a typed token meet on one property", () =>
    Effect.gen(function* () {
      const nine = NumberVariableId.make("nine");
      const body = TypographyTokenId.make("body");

      let file = yield* changeNumberVariable(yield* start, {
        kind: "define",
        id: nine,
        name: "nine",
        value: 9,
      });

      file = yield* changeTypographyToken(file, {
        kind: "define",
        id: body,
        name: "Body",
        value: { fontSize: 14, typography: typographyOf({ bold: false }) },
      });

      const inner = copyOf(file, title).id;

      const variable = settleEdit(
        file,
        yield* changeNumberVariable(file, {
          kind: "bind",
          id: nine,
          layerId: copy,
          property: "radius",
        }),
        false,
      );

      const round = { kind: "bind", id: id("round"), layerId: copy, property: "radius" } as const;

      for (const room of meet(file, variable, yield* act(file, round))) {
        assert.deepEqual(layerOf(room, copy).numberBindings, { radius: nine });
        assert.isUndefined(layerOf(room, copy).tokenBindings);
        assert.strictEqual(layerOf(room, copy).radius, 9);
      }

      const styled = settleEdit(
        file,
        yield* changeTypographyToken(file, { kind: "bind", id: body, layerId: inner }),
        false,
      );

      const large = {
        kind: "bind",
        id: id("large"),
        layerId: inner,
        property: "fontSize",
      } as const;

      // The whole type style is one override, so the later write wins together with its links.
      const [styleFirst, tokenFirst] = meet(file, styled, yield* act(file, large)).map((room) =>
        copyOf(room, title),
      );

      assert.isDefined(styleFirst);
      assert.isDefined(tokenFirst);
      assert.strictEqual(styleFirst.fontSize, 40);
      assert.deepEqual(styleFirst.tokenBindings, { fontSize: id("large") });
      assert.isUndefined(styleFirst.typographyToken);
      assert.strictEqual(tokenFirst.fontSize, 14);
      assert.isUndefined(tokenFirst.tokenBindings);
      assert.strictEqual(tokenFirst.typographyToken, body);
    }),
  );
});

describe("links of an instance", () => {
  it.effect("binds and follows container size tokens on an instance", () =>
    Effect.gen(function* () {
      let file = yield* start;
      const touched = { changed: [copy], removed: [] };

      for (const property of ["width", "minWidth", "maxWidth"] as const) {
        const bind = { kind: "bind", id: id("narrow"), layerId: copy, property } as const;
        const planned = yield* changeThemeToken(file, bind);
        const settled = settleEdit(file, planned, false);
        assert.isUndefined(findLostEdit(file, planned, settled, touched));
        assert.strictEqual(layerOf(settled, copy).tokenBindings?.[property], id("narrow"));
        assert.strictEqual(
          layerOf(settled, copy).overrides?.[card]?.tokenBindings?.[property],
          id("narrow"),
        );
        file = settled;
      }

      assert.strictEqual(layerOf(file, copy).width, 150);
      assert.strictEqual(layerOf(file, copy).widthSizing?.min, 150);
      assert.strictEqual(layerOf(file, copy).widthSizing?.max, 150);
      assert.strictEqual(layerOf(file, card).width, 200);
      yield* assertStable(file);
    }),
  );

  it.effect("a type style replaces an inherited font token", () =>
    Effect.gen(function* () {
      const body = TypographyTokenId.make("body");
      let file = yield* start;
      file = yield* act(file, {
        kind: "bind",
        id: id("large"),
        layerId: title,
        property: "fontSize",
      });
      assert.deepEqual(copyOf(file, title).tokenBindings, { fontSize: id("large") });

      const defined = yield* changeTypographyToken(file, {
        kind: "define",
        id: body,
        name: "Body",
        value: { fontSize: 14, typography: typographyOf({ bold: false }) },
      });

      const layerId = copyOf(file, title).id;
      const bound = yield* changeTypographyToken(defined, { kind: "bind", id: body, layerId });
      file = touchMain(settleEdit(defined, bound, false));
      assert.isUndefined(copyOf(file, title).tokenBindings);
      assert.strictEqual(copyOf(file, title).typographyToken, body);
      assert.strictEqual(copyOf(file, title).fontSize, 14);
      assert.deepEqual(layerOf(file, title).tokenBindings, { fontSize: id("large") });
      yield* assertStable(file);
    }),
  );

  it.effect("follows a variable that becomes a typed token", () =>
    Effect.gen(function* () {
      const nine = NumberVariableId.make("nine");

      let file = yield* changeNumberVariable(yield* start, {
        kind: "define",
        id: nine,
        name: "nine",
        value: 9,
      });

      const bind = { kind: "bind", id: nine, layerId: copy, property: "radius" } as const;
      file = settleEdit(file, yield* changeNumberVariable(file, bind), false);
      file = settleEdit(file, yield* convertNumberVariableKind(file, nine, "radius"), false);
      const link = { radius: ThemeTokenId.make(nine) };
      assert.deepEqual(layerOf(touchMain(file), copy).tokenBindings, link);
      assert.deepEqual(layerOf(file, copy).overrides?.[card]?.tokenBindings, link);
      assert.isUndefined(layerOf(file, copy).overrides?.[card]?.numberBindings);
      yield* assertStable(file);
    }),
  );

  it.effect("keeps a link that waits for a slot it fits", () =>
    Effect.gen(function* () {
      const bind = { kind: "bind", id: id("space"), layerId: copy, property: "gap" } as const;
      const linked = yield* act(yield* start, bind);

      const direction = (file: DesignFile, value: "free" | "row") => {
        const [page, ...rest] = file.pages;

        const { layers } = apply(
          { version: 1, name: file.name, layers: page.layers },
          {
            kind: "change",
            edits: new Map([
              [card, { layout: value === "row" ? flex : { ...flex, direction: value } }],
            ]),
          },
        );

        return settleEdit(file, { ...file, pages: [{ ...page, layers }, ...rest] }, false);
      };

      const free = direction(linked, "free");
      assert.isUndefined(layerOf(free, copy).tokenBindings);
      assert.deepEqual(layerOf(free, copy).overrides?.[card]?.tokenBindings, { gap: id("space") });
      yield* assertStable(free);

      const back = direction(free, "row");
      assert.deepEqual(layerOf(back, copy).tokenBindings, { gap: id("space") });
      assert.strictEqual(layerOf(back, copy).layout?.gap, 14);
    }),
  );
});
