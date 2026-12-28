import { assert, it } from "@effect/vitest";
import { Array as Arr, Effect, Predicate, Struct } from "effect";
import {
  activePage,
  apply,
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  changeColorToken,
  changeComponent,
  changeNumberVariable,
  changeTheme,
  ClientId,
  ColorTokenId,
  designToReplica,
  diffReplica,
  findLostEdit,
  indexBranches,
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
  ThemeTokenId,
  TypographyTokenId,
  typeStyleOf,
  withSheet,
  writeDesign,
  type Command,
  type DesignFile,
  type Layer,
  type SlotOverrides,
} from "./index.ts";

const box = { x: 0, y: 0, width: 200, height: 100 };

const card = LayerId.make("card");

const dot = LayerId.make("dot");

const caption = LayerId.make("caption");

const one = LayerId.make("one");

const two = LayerId.make("two");

const holder = LayerId.make("holder");

const dark = ThemeModeId.make("dark");

const size = NumberVariableId.make("size");

const ink = ColorTokenId.make("ink");

const head = TypographyTokenId.make("head");

const tokens = {
  soft: ThemeTokenId.make("soft"),
  round: ThemeTokenId.make("round"),
  space: ThemeTokenId.make("space"),
  large: ThemeTokenId.make("large"),
};

const heading = typeStyleOf(newLayer(caption, "Text", box));

const corners = { topLeft: 1, topRight: 20, bottomRight: 3, bottomLeft: 30 };

const flex = {
  direction: "row",
  gap: 6,
  padding: 10,
  align: "start",
  justify: "start",
  wrap: { enabled: true, gap: 5, align: "start" },
} as const;

/** One component with a frame, a rectangle and a text, and an instance inside a themed frame. */
const start = Effect.gen(function* () {
  const file = yield* readDesign(
    JSON.stringify({
      version: 2,
      name: "Overrides",
      activePageId: "main",
      themeModes: [{ id: dark, name: "Dark" }],
      numberVariables: [
        { id: size, name: "Size", value: 8, overrides: [{ modeId: dark, value: 24 }] },
      ],
      colorTokens: [
        { id: ink, name: "Ink", value: "#111111", overrides: [{ modeId: dark, value: "#eeeeee" }] },
      ],
      typographyTokens: [
        {
          id: head,
          name: "Head",
          value: heading,
          overrides: [{ modeId: dark, value: { ...heading, fontSize: 40 } }],
        },
      ],
      themeTokens: [
        {
          id: tokens.soft,
          kind: "opacity",
          name: "soft",
          value: 40,
          overrides: [{ modeId: dark, value: 80 }],
        },
        {
          id: tokens.round,
          kind: "radius",
          name: "round",
          value: 8,
          overrides: [{ modeId: dark, value: 24 }],
        },
        {
          id: tokens.space,
          kind: "spacing",
          name: "space",
          value: 8,
          overrides: [{ modeId: dark, value: 24 }],
        },
        {
          id: tokens.large,
          kind: "fontSize",
          name: "large",
          value: 30,
          overrides: [{ modeId: dark, value: 40 }],
        },
      ],
      pages: [
        {
          id: "main",
          name: "Main",
          layers: [
            { ...newLayer(card, "Frame", box), radius: 4, layout: flex },
            { ...newLayer(dot, "Rectangle", box, card), radius: 5 },
            newLayer(caption, "Text", box, card),
            newLayer(holder, "Frame", { ...box, y: 300 }),
          ],
        },
      ],
    }),
  );

  const main = yield* changeComponent(file, { kind: "promote", id: card });
  const place = { kind: "instantiate", source: card, x: 300, y: 0 } as const;
  const first = yield* changeComponent(main, { ...place, id: one, parent: holder });

  return yield* changeComponent(first, { ...place, id: two, parent: null });
});

function get(file: DesignFile, id: LayerId, slot?: LayerId): Layer {
  const branch = indexBranches(file)(id);
  const layer = slot ? branch?.find((item) => item.sourceNodeId === slot) : branch?.[0];
  assert.isDefined(layer);

  return layer;
}

function edit(file: DesignFile, command: Command): DesignFile {
  const sheet = { version: 1, name: file.name, layers: activePage(file).layers } as const;

  return settleEdit(file, withSheet(file, apply(sheet, command)), true);
}

function patch(file: DesignFile, id: LayerId, change: Partial<Layer>): DesignFile {
  return edit(file, { kind: "change", edits: new Map([[id, change]]) });
}

const op = (client: string) => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(1),
});

const override = (file: DesignFile, slot: LayerId, value: SlotOverrides) =>
  changeComponent(file, { kind: "override", id: one, slot, value });

/** Everyone in a room and a reopened file must see the same document. */
const assertShared = Effect.fnUntraced(function* (file: DesignFile) {
  assert.isTrue(isDesign(file));
  assert.deepEqual(yield* readDesign(yield* writeDesign(file)), file);
  assert.deepEqual(normalizeReplica(designToReplica(file)).pages, file.pages);
});

it.effect("a corner override waits while the main is an ellipse and then applies again", () =>
  Effect.gen(function* () {
    const custom = yield* override(yield* start, dot, { radius: corners });

    const redraw = (file: DesignFile, layerKind: "Ellipse" | "Rectangle") =>
      edit(file, { kind: "shape", ids: new Set([dot]), layerKind });

    const round = redraw(custom, "Ellipse");
    assert.equal(get(round, one, dot).kind, "Ellipse");
    assert.equal(get(round, one, dot).radius, 5);
    assert.deepEqual(get(round, one).overrides?.[dot]?.radius, corners);
    yield* assertShared(round);

    // Other edits leave the waiting override alone.
    const moved = patch(round, get(round, one, dot).id, { opacity: 0.5 });
    assert.deepEqual(get(moved, one).overrides?.[dot], { radius: corners, opacity: 0.5 });

    const square = redraw(moved, "Rectangle");
    assert.deepEqual(get(square, one, dot).radius, corners);
    yield* assertShared(square);
  }),
);

it.effect("a room keeps every instance linked when a main changes shape during a corner edit", () =>
  Effect.gen(function* () {
    const base = yield* start;
    const replica = designToReplica(base);
    const alice = yield* override(base, dot, { radius: corners });
    const bob = edit(base, { kind: "shape", ids: new Set([dot]), layerKind: "Ellipse" });
    const fromAlice = diffReplica(replica, alice, op("alice"));
    const fromBob = diffReplica(replica, bob, op("bob"));

    for (const order of [
      [fromAlice, fromBob],
      [fromBob, fromAlice],
    ]) {
      let merged = replica;

      for (const [index, item] of order.entries())
        merged = applyPatch(merged, item, ServerSeq.make(index + 1));
      const room = normalizeReplica(merged);

      assert.isDefined(get(room, one).instanceOf);
      assert.isDefined(get(room, two).instanceOf);
      assert.equal(get(room, one, dot).kind, "Ellipse");
      assert.deepEqual(get(room, one).overrides?.[dot]?.radius, corners);
      assert.isTrue(isDesign(room));
    }
  }),
);

it.effect("switching to a variant with an ellipse keeps the corner override", () =>
  Effect.gen(function* () {
    const round = LayerId.make("round");

    const variant = yield* changeComponent(yield* start, {
      kind: "variant",
      id: round,
      source: card,
      axis: "Shape",
      defaultValue: "Square",
      option: "Round",
    });

    const slot = activePage(variant).layers.find(
      (layer) => layer.parent === round && layer.slotId === dot,
    );

    assert.isDefined(slot);

    const ready = yield* override(
      edit(variant, { kind: "shape", ids: new Set([slot.id]), layerKind: "Ellipse" }),
      dot,
      { radius: corners },
    );

    const switched = yield* changeComponent(ready, { kind: "switch", id: one, frame: round });
    assert.equal(get(switched, one, dot).kind, "Ellipse");
    yield* assertShared(switched);

    const back = yield* changeComponent(switched, { kind: "switch", id: one, frame: card });
    assert.deepEqual(get(back, one, dot).radius, corners);
  }),
);

/** One value for every field an override can hold, each different from the main. */
const everyOverride: Required<SlotOverrides> = {
  text: "Mine",
  runs: [],
  hidden: true,
  opacity: 0.4,
  width: 222,
  height: 111,
  widthSizing: { mode: "fixed", min: 80, max: 320 },
  heightSizing: { mode: "fixed", min: 40, max: 200 },
  offsetX: -4,
  offsetY: 6,
  fill: {
    fill: "#ff0000",
    fillEnabled: true,
    fillOpacity: 0.5,
    fillStack: { above: [], below: [] },
  },
  typography: { fontSize: 33, bold: true, textWrap: "balance" },
  exports: [],
  border: { width: 3, color: "#00ff00" },
  textStroke: { width: 2, color: "#111111", order: "above" },
  radius: corners,
  outline: { width: 2, color: "#0000ff" },
  shadows: { shadows: [], shadowType: "drop" },
  filters: [{ kind: "blur", target: "layer", visible: true, value: 2, unit: "px" }],
  otherStyles: { otherStyles: { "clip-path": "inset(4px)" } },
  layout: { direction: "grid", gap: 2, align: "baseline", wrap: null, grid: null },
  numberBindings: { topLeft: size, gap: size },
  tokenBindings: { opacity: tokens.soft, topRight: tokens.round, fontSize: tokens.large },
};

const slots: readonly Partial<Layer>[] = [
  { kind: "Frame", layout: flex },
  { kind: "Frame", group: true },
  { kind: "Rectangle" },
  { kind: "Ellipse" },
  { kind: "Text" },
  {
    kind: "Path",
    path: {
      width: 10,
      height: 10,
      closed: false,
      nodes: [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ],
    },
  },
];

it.effect("no override can unlink instances or make a room's document invalid", () =>
  Effect.gen(function* () {
    const base = yield* start;

    for (const target of slots) {
      for (const key of Struct.keys(everyOverride)) {
        const value =
          key === "runs"
            ? { text: everyOverride.text, runs: everyOverride.runs }
            : { [key]: everyOverride[key] };

        // Peers can produce any pair of slot and override, so write both without the planners.
        const [page, ...others] = base.pages;

        const mixed: DesignFile = {
          ...base,
          pages: [
            {
              ...page,
              layers: Arr.map(page.layers, (layer) => {
                if (layer.id === dot || layer.sourceNodeId === dot) return { ...layer, ...target };

                return layer.id === one ? { ...layer, overrides: { [dot]: value } } : layer;
              }),
            },
            ...others,
          ],
        };

        const label = JSON.stringify([target, key]);
        const room = normalizeReplica(designToReplica(mixed));
        assert.isTrue(isDesign(room), label);
        assert.isDefined(get(room, one).instanceOf, label);
        assert.isDefined(get(room, two).instanceOf, label);
        assert.deepEqual(normalizeReplica(designToReplica(room)).pages, room.pages, label);
      }
    }
  }),
);

type Shown = Layer["fill"] | Layer["radius"] | undefined;

type Bound = {
  readonly name: string;
  readonly main: Partial<Layer>;
  readonly slot: LayerId | undefined;
  readonly read: (layer: Layer) => Shown;
  readonly values: readonly [base: Shown, dark: Shown];
};

const number = (
  name: string,
  main: Partial<Layer>,
  read: Bound["read"],
  slot?: LayerId,
): Bound => ({ name, main, slot, read, values: [8, 24] });

const bound: readonly Bound[] = [
  number("radius", { radius: 8, numberBindings: { radius: size } }, (layer) => layer.radius),
  number(
    "corner",
    { radius: { ...corners, topRight: 8 }, numberBindings: { topRight: size } },
    (layer) => (Predicate.isNumber(layer.radius) ? undefined : layer.radius.topRight),
    dot,
  ),
  number(
    "gap",
    { layout: { ...flex, gap: 8 }, numberBindings: { gap: size } },
    (layer) => layer.layout?.gap,
  ),
  number(
    "padding",
    { layout: { ...flex, padding: 8 }, numberBindings: { padding: size } },
    (layer) => layer.layout?.padding,
  ),
  number(
    "line gap",
    { layout: { ...flex, wrap: { ...flex.wrap, gap: 8 } }, numberBindings: { lineGap: size } },
    (layer) => layer.layout?.wrap?.gap,
  ),
  number("width", { width: 8, numberBindings: { width: size } }, (layer) => layer.width, dot),
  {
    name: "color",
    main: { fill: "#111111", fillToken: ink },
    slot: caption,
    read: (layer) => layer.fill,
    values: ["#111111", "#eeeeee"],
  },
  {
    name: "text style",
    main: { ...heading, typographyToken: head },
    slot: caption,
    read: (layer) => layer.fontSize,
    values: [heading.fontSize, 40],
  },
  {
    name: "opacity token",
    main: { opacity: 0.4, tokenBindings: { opacity: tokens.soft } },
    slot: caption,
    read: (layer) => layer.opacity,
    values: [0.4, 0.8],
  },
  {
    name: "fill opacity token",
    main: { fill: "#ff0000", fillOpacity: 0.4, tokenBindings: { fillOpacity: tokens.soft } },
    slot: dot,
    read: (layer) => layer.fillOpacity,
    values: [0.4, 0.8],
  },
  {
    name: "radius token",
    main: { radius: 8, tokenBindings: { radius: tokens.round } },
    slot: undefined,
    read: (layer) => layer.radius,
    values: [8, 24],
  },
  {
    name: "gap token",
    main: { layout: { ...flex, gap: 8 }, tokenBindings: { gap: tokens.space } },
    slot: undefined,
    read: (layer) => layer.layout?.gap,
    values: [8, 24],
  },
  {
    name: "font size token",
    main: { fontSize: 30, tokenBindings: { fontSize: tokens.large } },
    slot: caption,
    read: (layer) => layer.fontSize,
    values: [30, 40],
  },
];

const links = (layer: Layer) =>
  Struct.pick(layer, ["fillToken", "typographyToken", "numberBindings", "tokenBindings"]);

/** Finish a change the way the editor does, and check that a peer in a room ends up with the same. */
function settled(before: DesignFile, after: DesignFile): DesignFile {
  const editor = settleEdit(before, after, false);
  const replica = designToReplica(before);
  const change = diffReplica(replica, editor, op("peer"));
  const room = normalizeReplica(applyPatch(replica, change, ServerSeq.make(1)));
  assert.deepEqual(room.pages, editor.pages);

  return editor;
}

for (const { name, main, slot, read, values } of bound)
  it.effect("switching theme modes around an instance stores no override for its " + name, () =>
    Effect.gen(function* () {
      const file = patch(yield* start, slot ?? card, main);
      const linked = links(get(file, one, slot));
      assert.isAbove(Object.keys(linked).length, 0);

      let current = file;

      for (const [mode, value] of [
        [dark, values[1]],
        [null, values[0]],
        [dark, values[1]],
      ] as const) {
        const next = yield* changeTheme(current, { kind: "frame", frameId: holder, mode });
        current = settled(current, next);
        const layer = get(current, one, slot);
        assert.equal(read(layer), value);
        assert.deepEqual(links(layer), linked);
        assert.isUndefined(get(current, one).overrides);
        assert.equal(read(get(current, two, slot)), values[0]);
      }

      // An unrelated edit to the main leaves the instance in its own mode.
      const faded = patch(current, slot ?? card, { rotation: 5 });
      assert.equal(read(get(faded, one, slot)), values[1]);
      assert.deepEqual(links(get(faded, one, slot)), linked);
      yield* assertShared(faded);

      const whole = settled(faded, yield* changeTheme(faded, { kind: "document", mode: dark }));
      assert.equal(read(get(whole, two, slot)), values[1]);
      assert.isUndefined(get(whole, two).overrides);
    }),
  );

const bindings = [
  ["radius", undefined, 4, { radius: 17 }, (layer: Layer) => layer.radius],
  ["gap", undefined, 6, { layout: { gap: 17 } }, (layer: Layer) => layer.layout?.gap],
  [
    "padding",
    undefined,
    10,
    { layout: { padding: { padding: 17 } } },
    (layer: Layer) => layer.layout?.padding,
  ],
  [
    "lineGap",
    undefined,
    5,
    { layout: { wrap: { ...flex.wrap, gap: 17 } } },
    (layer: Layer) => layer.layout?.wrap?.gap,
  ],
  ["radius", dot, 5, { radius: 17 }, (layer: Layer) => layer.radius],
] as const;

for (const [property, slot, original, typedValue, read] of bindings)
  it.effect(
    "a variable bound to the " + property + " of an instance " + (slot ?? "root") + " is followed",
    () =>
      Effect.gen(function* () {
        const base = yield* start;
        const layerId = get(base, one, slot).id;
        const key = slot ?? card;

        const attached = settleEdit(
          base,
          yield* changeNumberVariable(base, { kind: "bind", id: size, layerId, property }),
          false,
        );

        assert.equal(read(get(attached, one, slot)), 8);
        assert.equal(read(get(attached, two, slot)), original);
        assert.deepEqual(get(attached, one).overrides?.[key]?.numberBindings, { [property]: size });
        yield* assertShared(attached);

        const value = { kind: "edit", id: size, name: "Size", value: 12 } as const;
        const wider = settleEdit(attached, yield* changeNumberVariable(attached, value), false);
        assert.equal(read(get(wider, one, slot)), 12);

        // Later edits rebuild the instance from its override, whose own number is still 8.
        const faded = patch(wider, key, { opacity: 0.5 });
        assert.equal(read(get(faded, one, slot)), 12);
        assert.equal(get(faded, one, slot).numberBindings?.[property], size);
        yield* assertShared(faded);

        const night = settled(
          faded,
          yield* changeTheme(faded, { kind: "frame", frameId: holder, mode: dark }),
        );

        assert.equal(read(get(night, one, slot)), 24);
        assert.deepEqual(get(night, one).overrides, get(faded, one).overrides);

        // Deleting the variable keeps the number people see.
        const gone = yield* changeNumberVariable(faded, { kind: "delete", id: size });
        const after = patch(settleEdit(faded, gone, false), key, { opacity: 1 });
        assert.equal(read(get(after, one, slot)), 12);
        assert.isUndefined(get(after, one).overrides?.[key]?.numberBindings);
        yield* assertShared(after);

        const reset = yield* changeComponent(faded, {
          kind: "reset",
          id: one,
          field: { slot: key, key: property === "radius" ? "radius" : "layout" },
        });

        assert.equal(read(get(reset, one, slot)), original);
        assert.isUndefined(get(reset, one).overrides);
        assert.isUndefined(get(reset, one, slot).numberBindings);

        // A typed number unlinks the variable.
        const typed = yield* override(faded, key, typedValue);

        assert.equal(read(get(typed, one, slot)), 17);
        assert.isUndefined(get(typed, one, slot).numberBindings);
      }),
  );

it.effect("unlinking a variable on an instance keeps the number and stops following the main", () =>
  Effect.gen(function* () {
    const linked = patch(yield* start, card, { radius: 8, numberBindings: { radius: size } });

    const detached = settleEdit(
      linked,
      yield* changeNumberVariable(linked, { kind: "detach", layerId: one, property: "radius" }),
      false,
    );

    assert.isUndefined(get(detached, one).numberBindings);

    const value = { kind: "edit", id: size, name: "Size", value: 12 } as const;
    const wider = settleEdit(detached, yield* changeNumberVariable(detached, value), false);
    assert.equal(get(patch(wider, card, { opacity: 0.5 }), one).radius, 8);
    assert.equal(get(wider, two).radius, 12);
  }),
);

it.effect("deleting a color token keeps its last color on an instance that overrides with it", () =>
  Effect.gen(function* () {
    const base = yield* start;
    const layerId = get(base, one, dot).id;

    const attached = settleEdit(
      base,
      yield* changeColorToken(base, { kind: "bind", id: ink, layerId }),
      false,
    );

    const value = { kind: "edit", id: ink, name: "Ink", value: "#222222" } as const;
    const edited = yield* changeColorToken(attached, value);
    const gone = yield* changeColorToken(edited, { kind: "delete", id: ink });
    assert.equal(get(patch(gone, dot, { opacity: 0.5 }), one, dot).fill, "#222222");
  }),
);

it.effect("a layout override keeps the variable links of the values it does not replace", () =>
  Effect.gen(function* () {
    const linked = patch(yield* start, card, {
      layout: { ...flex, gap: 8, padding: 8, wrap: { ...flex.wrap, gap: 8 } },
      numberBindings: { gap: size, padding: size, lineGap: size },
    });

    const padded = yield* override(linked, card, { layout: { padding: { padding: 30 } } });
    assert.equal(get(padded, one).layout?.padding, 30);
    assert.deepEqual(get(padded, one).numberBindings, { gap: size, lineGap: size });
    yield* assertShared(padded);

    const spaced = yield* override(padded, card, {
      layout: { gap: 40, wrap: { ...flex.wrap, gap: 2 } },
    });

    assert.isUndefined(get(spaced, one).numberBindings);

    const value = { kind: "edit", id: size, name: "Size", value: 12 } as const;
    const wider = settleEdit(padded, yield* changeNumberVariable(padded, value), false);
    assert.equal(get(wider, one).layout?.padding, 30);
    assert.equal(get(wider, one).layout?.gap, 12);

    // Links return with the layout that uses them.
    const free = yield* override(linked, card, { layout: { direction: "free" } });
    assert.isUndefined(get(free, one).numberBindings);
    assert.deepEqual(get(free, one).overrides, { [card]: { layout: { direction: "free" } } });
    const { layout } = get(linked, one);
    assert.isDefined(layout);
    const row = patch(free, one, { layout });
    assert.isUndefined(get(row, one).overrides);
    assert.deepEqual(get(row, one).numberBindings, get(linked, card).numberBindings);
  }),
);

it.effect(
  "a free part of an instance moves with its own margins, and back when they are reset",
  () =>
    Effect.gen(function* () {
      const pins = { horizontal: "start", vertical: "start" } as const;
      const loose = patch(yield* start, dot, { pins, x: 40, y: 10 });

      // The place of a layer includes its margins, in the main component and in its instances.
      const main = patch(loose, dot, {
        otherStyles: { "margin-left": "20px", translate: "0px 5px" },
      });

      const { id } = get(main, one, dot);
      assert.deepEqual([get(main, one, dot).x, get(main, one, dot).y], [60, 15]);

      const own = patch(main, id, { otherStylesDisabled: ["margin-left"] });
      assert.deepEqual([get(own, one, dot).x, get(own, one, dot).y], [40, 15]);
      assert.deepEqual([get(own, two, dot).x, get(own, two, dot).y], [60, 15]);
      yield* assertShared(own);

      const moved = patch(own, dot, { x: 100 });
      assert.equal(get(moved, one, dot).x, 80);
      assert.equal(get(moved, two, dot).x, 100);

      const again = yield* changeComponent(own, { kind: "reset", id: one });
      assert.deepEqual(get(again, one, dot), get(main, one, dot));
    }),
);

const shade = (blur: number) => ({
  inset: false,
  visible: true,
  x: 0,
  y: 2,
  blur,
  spread: 0,
  color: "#000000",
  opacity: 0.2,
});

it.effect("a value that paints like the main's leaves no override", () =>
  Effect.gen(function* () {
    const base = yield* start;

    const styled = patch(base, card, {
      border: { width: 2, color: "#ABCDEF" },
      shadows: [shade(4)],
    });

    const custom = patch(styled, one, {
      border: { width: 5, color: "#ff0000" },
      shadows: [shade(9)],
    });

    assert.hasAllKeys(get(custom, one).overrides?.[card], ["border", "shadows"]);

    const border = { width: 2, color: "#abcdef", enabled: true, opacity: 1 };
    const same = patch(custom, one, { border, shadows: [shade(4)], shadowType: "box" });
    assert.isUndefined(get(same, one).overrides);
    assert.equal(
      get(patch(same, card, { border: { width: 7, color: "#000000" } }), one).border?.width,
      7,
    );

    for (const hidden of [
      { width: 0, color: "#ff0000" },
      { width: 3, color: "#ff0000", enabled: false },
    ])
      assert.isUndefined(get(patch(base, one, { border: hidden }), one).overrides);
  }),
);

it.effect("reports an edit an instance drops, but not one that already shows", () =>
  Effect.gen(function* () {
    const base = yield* start;

    const lost = (change: Partial<Layer>) => {
      const [page, ...others] = base.pages;

      const layers = page.layers.map((layer) =>
        layer.id === one ? { ...layer, ...change } : layer,
      );

      const planned: DesignFile = { ...base, pages: [{ ...page, layers }, ...others] };
      const touched = { changed: [one], removed: [] };

      return findLostEdit(base, planned, settleEdit(base, planned, false), touched);
    };

    const nothing: readonly Partial<Layer>[] = [
      { border: { width: 0, color: "#000000", enabled: false } },
      { outline: { width: 0, color: "#000000", enabled: false } },
      { shadows: [] },
      { filters: [] },
      { layout: { ...flex, align: "start" } },
    ];

    for (const change of nothing) assert.isUndefined(lost({ ...change, radius: 20 }));
    assert.equal(lost({ width: 900, numberBindings: { width: size } }), one);
    assert.isUndefined(lost({ opacity: 0.4, tokenBindings: { opacity: tokens.soft } }));
    assert.isUndefined(lost({ radius: 8, tokenBindings: { radius: tokens.round } }));

    for (const property of ["width", "minWidth", "maxWidth"] as const)
      assert.equal(lost({ tokenBindings: { [property]: tokens.space } }), one);
  }),
);

it.effect("undo leaves a field that another person changed since", () =>
  Effect.gen(function* () {
    const base = designToReplica(yield* start);

    const step = Effect.fnUntraced(function* (
      replica: typeof base,
      client: string,
      seq: number,
      value: SlotOverrides,
    ) {
      const next = yield* override(normalizeReplica(replica), card, value);
      const change = diffReplica(replica, next, op(client));

      return {
        replica: applyPatch(replica, change, ServerSeq.make(seq)),
        undo: captureUndoEntry(replica, change),
      };
    });

    const mine = yield* step(base, "alice", 1, {
      opacity: 0.2,
      radius: 8,
      layout: { gap: 21 },
      numberBindings: { radius: size },
    });

    const theirs = yield* step(mine.replica, "bob", 2, { radius: 50, layout: { gap: 33 } });
    const { patch: revert } = buildUndoPatch(theirs.replica, mine.undo, op("undo"));

    const undone = get(
      normalizeReplica(applyPatch(theirs.replica, revert, ServerSeq.make(3))),
      one,
    );

    assert.equal(undone.opacity, 1);
    assert.equal(undone.radius, 50);
    assert.equal(undone.layout?.gap, 33);

    // Without the other person, undo removes the link together with its value.
    const alone = buildUndoPatch(mine.replica, mine.undo, op("undo"));
    const restored = normalizeReplica(applyPatch(mine.replica, alone.patch, ServerSeq.make(2)));
    assert.isUndefined(get(restored, one).overrides);
    assert.equal(get(restored, one).radius, 4);
  }),
);

it.effect("partial layout writes add to the overrides already stored", () =>
  Effect.gen(function* () {
    const first = yield* override(yield* start, card, {
      layout: { gap: 8 },
      numberBindings: { gap: size },
    });

    const second = yield* override(first, card, { layout: { padding: { padding: 30 } } });

    assert.deepEqual(get(second, one).overrides?.[card], {
      layout: { gap: 8, padding: { padding: 30 } },
      numberBindings: { gap: size },
    });

    const third = yield* override(second, card, { layout: { gap: 3 } });
    assert.deepEqual(get(third, one).overrides?.[card], {
      layout: { gap: 3, padding: { padding: 30 } },
    });
    assert.equal(get(third, one).layout?.gap, 3);

    // A link alone is enough, and deleting its variable keeps the number people see.
    const linked = yield* override(yield* start, card, { numberBindings: { gap: size } });
    assert.equal(get(linked, one).layout?.gap, 8);
    const gone = yield* changeNumberVariable(linked, { kind: "delete", id: size });
    assert.equal(get(patch(gone, card, { opacity: 0.5 }), one).layout?.gap, 8);
  }),
);

it.effect("refuses a variable link that the slot cannot follow", () =>
  Effect.gen(function* () {
    const base = yield* start;
    const missing = NumberVariableId.make("missing");

    for (const [slot, value] of [
      [card, { numberBindings: { radius: missing } }],
      [card, { numberBindings: { topLeft: size } }],
      [dot, { numberBindings: { gap: size } }],
      [card, { tokenBindings: { radius: ThemeTokenId.make("missing") } }],
      [card, { tokenBindings: { radius: tokens.soft } }],
      [card, { tokenBindings: { topLeft: tokens.round } }],
      [dot, { tokenBindings: { fontSize: tokens.large } }],
    ] as const)
      assert.isTrue(yield* Effect.isFailure(override(base, slot, value)));
  }),
);
