import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema, Struct } from "effect";
import {
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  changeColorToken,
  changeComponent,
  changeTheme,
  ClientId,
  ColorTokenId,
  defaultShaderFill,
  deleteTokens,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  ServerSeq,
  settleEdit,
  ThemeModeId,
  typographyOf,
  withoutColorLinks,
  withShaderColorToken,
  type DesignFile,
  type Gradient,
  type Layer,
} from "./index.ts";

const ink = ColorTokenId.make("ink");

const sea = ColorTokenId.make("sea");

const dark = ThemeModeId.make("dark");

const dim = ThemeModeId.make("dim");

const modeIds = { dark, dim, base: null, inherit: "inherit" } as const;

const id = (name: string) => LayerId.make(name);

const box = { x: 10, y: 10, width: 120, height: 60 };

const link = { color: "#112233", colorToken: ink };

const gradient: Gradient = {
  kind: "linear",
  angle: 90,
  stops: [
    { position: 0, opacity: 0.5, ...link },
    { position: 100, color: "#ffffff", opacity: 1 },
  ],
};

const shadow = { inset: false, visible: true, x: 0, y: 4, blur: 8, spread: 0, opacity: 0.4 };

const shader = withShaderColorToken(
  { ...defaultShaderFill("mesh-gradient"), colors: ["#112233", "#ffffff"] },
  "colors.0",
  ink,
);

type Part = { readonly kind: "Rectangle" | "Text"; readonly style: Partial<Layer> };

/** One linked color in each place that can hold a link. */
const places = {
  fill: { kind: "Rectangle", style: { fill: "#112233", fillToken: ink } },
  gradient: { kind: "Rectangle", style: { fill: gradient } },
  shader: { kind: "Rectangle", style: { fill: shader } },
  "extra fill": {
    kind: "Rectangle",
    style: {
      fillStack: {
        above: [{ fill: "#112233", fillToken: ink, fillEnabled: true, fillOpacity: 0.5 }],
        below: [],
      },
    },
  },
  border: { kind: "Rectangle", style: { border: { width: 2, ...link } } },
  "border side": {
    kind: "Rectangle",
    style: {
      border: {
        width: 2,
        color: "#abcdef",
        sides: {
          right: { width: 1, ...link },
          bottom: { width: 1, color: "#abcdef" },
          left: { width: 3, ...link },
        },
      },
    },
  },
  outline: { kind: "Rectangle", style: { outline: { width: 3, ...link } } },
  shadows: {
    kind: "Rectangle",
    style: {
      shadows: [
        { ...shadow, ...link },
        { ...shadow, color: "#abcdef" },
      ],
    },
  },
  "text stroke": { kind: "Text", style: { textStroke: { width: 1, ...link } } },
  underline: {
    kind: "Text",
    style: {
      typography: {
        ...typographyOf({ bold: false }),
        decoration: "underline",
        underline: { thickness: 2, ...link },
      },
    },
  },
  "text run": { kind: "Text", style: { runs: [{ start: 0, end: 4, ...link }] } },
} as const satisfies Record<string, Part>;

type Place = keyof typeof places;

const everyPlace = Struct.keys(places);

const tree = {
  main: id("main"),
  shell: id("shell"),
  host: id("host"),
  instance: id("instance"),
  shellInstance: id("shell-instance"),
};

const settled = (before: DesignFile, next: DesignFile) => settleEdit(before, next, false);

const changeLayers = (file: DesignFile, change: (layer: Layer) => Layer): DesignFile =>
  settled(file, {
    ...file,
    pages: [{ ...file.pages[0], layers: file.pages[0].layers.map(change) }],
  });

const partId = (place: Place) => id(place.replace(" ", "-"));

/** A component with a linked color in every given place, used once on its own and once nested. */
const makeFile = Effect.fn("test.makeFile")(function* (shown: readonly Place[]) {
  const frame = { x: 0, y: 0, width: 200, height: 200 };

  const parts = shown.map((place): Layer => {
    const { kind, style } = places[place];
    const layer = newLayer(partId(place), kind, box, tree.main);

    return { ...layer, ...(kind === "Text" && { text: "Harbor" }), ...style };
  });

  const start: DesignFile = {
    ...fromSheet({ version: 1, name: "Modes", layers: [] }),
    themeModes: [
      { id: dark, name: "Dark" },
      { id: dim, name: "Dim" },
    ],
    colorTokens: [
      {
        id: ink,
        name: "Ink",
        value: "#112233",
        overrides: [
          { modeId: dark, value: "#eeddcc" },
          { modeId: dim, value: "#667788" },
        ],
      },
      { id: sea, name: "Sea", value: "#008899" },
    ],
  };

  let file: DesignFile = {
    ...start,
    pages: [
      {
        ...start.pages[0],
        layers: [
          newLayer(tree.main, "Frame", frame),
          ...parts,
          newLayer(tree.shell, "Frame", { ...frame, x: 300 }),
          newLayer(tree.host, "Frame", { ...frame, x: 600, width: 500 }),
        ],
      },
    ],
  };

  const place = { x: 0, y: 0 };

  file = yield* changeComponent(file, { kind: "promote", id: tree.main });
  file = yield* changeComponent(file, {
    ...place,
    kind: "instantiate",
    id: id("nested"),
    source: tree.main,
    parent: tree.shell,
  });
  file = yield* changeComponent(file, { kind: "promote", id: tree.shell });

  for (const [instance, source] of [
    [tree.instance, tree.main],
    [tree.shellInstance, tree.shell],
  ] as const)
    file = yield* changeComponent(file, {
      ...place,
      kind: "instantiate",
      id: instance,
      source,
      parent: tree.host,
    });

  assert.isTrue(isDesign(file));

  return file;
});

const setMode = (file: DesignFile, frameId: LayerId, mode: ThemeModeId | null | "inherit") =>
  changeTheme(file, { kind: "frame", frameId, mode }).pipe(
    Effect.map((next) => settled(file, next)),
  );

const layersOf = (file: DesignFile) => file.pages[0].layers;

const overridesOf = (file: DesignFile) =>
  layersOf(file).flatMap(({ id: layer, overrides }) =>
    overrides === undefined ? [] : [[layer, overrides]],
  );

/** What every layer looks like, whatever its colors follow. */
const looks = (file: DesignFile) =>
  new Map(
    layersOf(file).map((layer) => [layer.id, Struct.omit(withoutColorLinks(layer), ["overrides"])]),
  );

const linkedLayers = (file: DesignFile) =>
  layersOf(file).filter((layer) => JSON.stringify(layer).includes('"' + ink + '"'));

const op = (seq: number) => ({ clientId: ClientId.make("ann"), seq: OperationSeq.make(seq) });

describe("a theme mode switch never pins a color on an instance", () => {
  for (const place of everyPlace) {
    it.effect(place + " keeps following the main component", () =>
      Effect.gen(function* () {
        const start = yield* makeFile([place]);
        const inDark = yield* setMode(start, tree.host, dark);
        const inDim = yield* setMode(inDark, tree.host, dim);
        assert.deepStrictEqual(overridesOf(inDark), []);
        assert.deepStrictEqual(overridesOf(inDim), []);

        // Every part of the main component gets another look, so each instance shows it too.
        const plain = changeLayers(inDim, (layer) =>
          layer.id === partId(place) ? { ...withoutColorLinks(layer), opacity: 0.5 } : layer,
        );

        const main = layersOf(plain).find((layer) => layer.id === partId(place));

        const copies = layersOf(plain).filter((layer) => layer.sourceNodeId === partId(place));
        assert.isDefined(main);
        assert.isAtLeast(copies.length, 1);
        const own = ["id", "parent", "slotId", "sourceNodeId"] as const;

        for (const copy of copies)
          assert.deepStrictEqual(Struct.omit(copy, own), Struct.omit(main, own));
      }),
    );
  }

  it.effect.prop(
    "for any mode switches and any main component edits in between",
    [
      Schema.Array(
        Schema.Struct({
          target: Schema.Literals(["main", "shell", "host", "document", "edit"]),
          mode: Schema.Literals(["dark", "dim", "base", "inherit"]),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
    ],
    ([steps]) =>
      Effect.gen(function* () {
        const start = yield* makeFile(everyPlace);

        // An override that somebody chose stays exactly as it is.
        let file = changeLayers(start, (layer) =>
          layer.parent === tree.instance && layer.sourceNodeId === partId("outline")
            ? { ...layer, outline: { width: 3, color: "#008899", colorToken: sea } }
            : layer,
        );

        const chosen = overridesOf(file);
        assert.lengthOf(chosen, 1);
        let width = 2;

        for (const { target, mode } of steps) {
          if (target === "edit") {
            width += 1;
            file = changeLayers(file, (layer) =>
              layer.id === partId("border") && layer.border !== undefined
                ? { ...layer, border: { ...layer.border, width } }
                : layer,
            );
          } else if (target === "document") {
            const next = yield* changeTheme(file, {
              kind: "document",
              mode: mode === "inherit" ? null : modeIds[mode],
            });

            file = settled(file, next);
          } else file = yield* setMode(file, tree[target], modeIds[mode]);

          assert.isTrue(isDesign(file));
          assert.deepStrictEqual(overridesOf(file), chosen);
        }

        for (const layer of layersOf(file))
          if (layer.sourceNodeId === partId("border"))
            assert.strictEqual(layer.border?.width, width);
      }),
  );
});

describe("deleting a color token never changes a color", () => {
  for (const place of everyPlace) {
    it.effect(place + " in an instance with another theme mode", () =>
      Effect.gen(function* () {
        const file = yield* makeFile([place]).pipe(
          Effect.flatMap((start) => setMode(start, tree.host, dark)),
        );

        const one = yield* changeColorToken(file, { kind: "delete", id: ink });
        const many = deleteTokens(file, [{ family: "color", id: ink }]);

        for (const deleted of [one, many]) {
          assert.isTrue(isDesign(deleted));
          assert.deepStrictEqual(looks(deleted), looks(file));
          assert.deepStrictEqual(linkedLayers(deleted), []);

          // The next edit brings every instance up to date again.
          const nudged = changeLayers(deleted, (layer) =>
            layer.id === tree.host ? { ...layer, name: "Nudged" } : layer,
          );

          const host = looks(file).get(tree.host);
          assert.isDefined(host);

          assert.deepStrictEqual(
            looks(nudged),
            new Map(looks(file)).set(tree.host, { ...host, name: "Nudged" }),
          );
        }
      }),
    );
  }

  it.effect("only pins what the main component no longer shows", () =>
    Effect.gen(function* () {
      const start = yield* makeFile(["outline"]);
      const deleted = yield* changeColorToken(start, { kind: "delete", id: ink });
      assert.deepStrictEqual(overridesOf(deleted), []);
    }),
  );

  it.effect("in a room, where undo brings every link back", () =>
    Effect.gen(function* () {
      const file = yield* makeFile(everyPlace).pipe(
        Effect.flatMap((start) => setMode(start, tree.host, dark)),
      );

      const room = designToReplica(file);
      const shown = normalizeReplica(room);
      assert.deepStrictEqual(looks(shown), looks(file));
      const deleted = yield* changeColorToken(shown, { kind: "delete", id: ink });
      const patch = diffReplica(room, deleted, op(1));
      const after = applyPatch(room, patch, ServerSeq.make(1));
      const without = normalizeReplica(after);
      assert.isTrue(isDesign(without));
      assert.deepStrictEqual(looks(without), looks(file));
      assert.deepStrictEqual(linkedLayers(without), []);

      const undo = buildUndoPatch(after, captureUndoEntry(room, patch), op(2));
      const undone = normalizeReplica(applyPatch(after, undo.patch, ServerSeq.make(2)));
      assert.deepStrictEqual(undone, shown);
    }),
  );
});
