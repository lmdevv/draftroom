import { assert, describe, it } from "@effect/vitest";
import { Array as Arr, Effect, Equal, Struct } from "effect";
import savedByMain from "./fixtures/instances-saved-by-main.json" with { type: "json" };
import {
  activePage,
  apply,
  applyPatch,
  canonicalDesignJson,
  changeComponent,
  changePage,
  ClientId,
  copyLayers,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  PageId,
  previewSheet,
  readDesign,
  relativeSizing,
  settleEdit,
  writeDesign,
  type DesignFile,
  type Layer,
  type Patch,
  type SlotOverrides,
} from "./index.ts";
import { atSize, fixedSizing } from "./resize.ts";

const id = (name: string) => LayerId.make(name);

const main = id("main");

const board = id("board");

const inst = id("inst");

const other = id("other");

function layerOf(file: DesignFile, target: LayerId): Layer {
  const found = file.pages.flatMap((page) => page.layers).find((layer) => layer.id === target);

  if (found === undefined) throw new Error("Missing layer " + target);

  return found;
}

/** Layers of a branch by the part of the main component they stand for. */
function parts(file: DesignFile, root: LayerId): ReadonlyMap<LayerId, Layer> {
  const inside = new Set<LayerId>();
  const found = new Map<LayerId, Layer>();

  for (const layer of file.pages.flatMap((page) => page.layers)) {
    if (layer.id !== root && (layer.parent === null || !inside.has(layer.parent))) continue;
    inside.add(layer.id);

    const name = root === main ? layer.id : id(layer.id.split("/").at(-1) ?? "");
    found.set(layer.id === root ? main : name, layer);
  }

  return found;
}

function part(file: DesignFile, root: LayerId, slot: string): Layer {
  const found = parts(file, root).get(id(slot));

  if (found === undefined) throw new Error("Missing part " + slot);

  return found;
}

function edit(file: DesignFile, edits: ReadonlyMap<LayerId, Patch>): DesignFile {
  const page = activePage(file);
  const sheet = { version: 1, name: file.name, layers: page.layers } as const;
  const { layers } = apply(sheet, { kind: "change", edits });

  const pages = Arr.map(file.pages, (item) => (item.id === page.id ? { ...item, layers } : item));

  return settleEdit(file, { ...file, pages }, false);
}

const patch = (file: DesignFile, target: LayerId, change: Patch) =>
  edit(file, new Map([[target, change]]));

/** What the canvas shows during a drag, before the release stores it. */
function preview(file: DesignFile, edits: ReadonlyMap<LayerId, Patch>): readonly Layer[] {
  const sheet = { version: 1, name: file.name, layers: activePage(file).layers } as const;

  return previewSheet(file, apply(sheet, { kind: "change", edits })).layers;
}

const sizing = (mode: "fixed" | "hug" | "fill") => ({ mode, min: null, max: null }) as const;

const axes = [
  { origin: "x", length: "width", rule: "widthSizing", own: 300, inner: 60 },
  { origin: "y", length: "height", rule: "heightSizing", own: 180, inner: 44 },
] as const;

const own = (file: DesignFile, slot: string): SlotOverrides =>
  layerOf(file, inst).overrides?.[id(slot)] ?? {};

const child = (
  name: string,
  box: readonly [number, number, number, number],
  more: Partial<Layer> = {},
): Layer => {
  const [x, y, width, height] = box;

  return { ...newLayer(id(name), "Rectangle", { x, y, width, height }, main), name, ...more };
};

const start = Effect.gen(function* () {
  let file = fromSheet({
    version: 1,
    name: "Own size",
    layers: [
      { ...newLayer(board, "Frame", { x: 0, y: 500, width: 600, height: 400 }), name: "Board" },
      { ...newLayer(main, "Frame", { x: 0, y: 0, width: 200, height: 120 }), name: "Card" },
      child("banner", [16, 12, 168, 24], { pins: { horizontal: "stretch", vertical: "start" } }),
      child("close", [170, 44, 16, 16], { pins: { horizontal: "end", vertical: "end" } }),
      child("half", [86, 70, 100, 16], {
        widthSizing: relativeSizing(50),
        pins: { horizontal: "end", vertical: "start" },
      }),
      child("middle", [80, 90, 40, 20], { pins: { horizontal: "center", vertical: "center" } }),
      child("shares", [20, 100, 160, 10], { pins: { horizontal: "scale", vertical: "start" } }),
    ],
  });

  file = yield* changeComponent(file, { kind: "promote", id: main });

  for (const [target, x] of [
    [inst, 10],
    [other, 320],
  ] as const)
    file = yield* changeComponent(file, {
      kind: "instantiate",
      id: target,
      source: main,
      parent: board,
      x,
      y: 10,
    });

  return file;
});

describe("the own size of an instance", () => {
  it.effect("keeps its length when it becomes Fixed again, on both axes and in every layer", () =>
    Effect.gen(function* () {
      const file = yield* start;

      for (const { length, rule, own: size, inner } of axes) {
        for (const [slot, first] of [
          ["main", size],
          ["banner", inner],
        ] as const) {
          for (const between of [relativeSizing(40), sizing("hug"), sizing("fill")]) {
            const target = part(file, inst, slot).id;
            const sized = patch(file, target, { [length]: first });
            const away = patch(sized, target, { [rule]: between });
            const shown = layerOf(away, target)[length];
            const back = patch(away, target, { [length]: shown, [rule]: sizing("fixed") });

            assert.equal(layerOf(back, target)[length], shown);
            assert.equal(own(back, slot)[length], shown);
          }
        }

        // Also when nobody ever typed a size.
        const percent = patch(file, inst, { [rule]: relativeSizing(50) });
        const shown = layerOf(percent, inst)[length];
        const fixed = patch(percent, inst, { [length]: shown, [rule]: sizing("fixed") });
        assert.equal(own(fixed, "main")[length], shown);
        assert.equal(layerOf(patch(fixed, main, { [length]: 260 }), inst)[length], shown);
      }
    }),
  );

  it.effect("stops following the main component as soon as its mode is its own", () =>
    Effect.gen(function* () {
      const hugging = patch(yield* start, main, { widthSizing: sizing("hug") });
      const fixed = patch(hugging, inst, { width: 200, widthSizing: sizing("fixed") });
      assert.equal(own(fixed, "main").width, 200);
      const wider = patch(fixed, main, { width: 260 });
      assert.equal(layerOf(wider, inst).width, 200);
      assert.equal(layerOf(wider, other).width, 260);
    }),
  );

  it.effect("stores the length for overrides that an agent writes", () =>
    Effect.gen(function* () {
      const file = yield* start;

      const write = (from: DesignFile, value: SlotOverrides, slot = main) =>
        changeComponent(from, { kind: "override", id: inst, slot, value });

      const percent = yield* write(file, { widthSizing: relativeSizing(35) });
      assert.equal(layerOf(percent, inst).width, 210);
      const pixels = yield* write(percent, { width: 210 });
      assert.equal(layerOf(pixels, inst).width, 210);
      assert.deepEqual(own(pixels, "main"), { width: 210 });

      const fixed = yield* write(percent, { widthSizing: sizing("fixed") });
      assert.equal(layerOf(fixed, inst).width, 210);
      assert.equal(own(fixed, "main").width, 210);

      const tall = yield* write(file, { heightSizing: sizing("fixed") }, id("banner"));
      assert.equal(own(tall, "banner").height, 24);

      // The content follows this resize too, with the layers that have a size of their own.
      const narrow = patch(file, part(file, inst, "banner").id, { width: 104 });
      const wide = yield* write(narrow, { width: 286 });
      assert.equal(part(wide, inst, "banner").width, 190);
    }),
  );

  it.effect("keeps its last size for pinned content when it fills its container", () =>
    Effect.gen(function* () {
      const file = yield* start;
      const frame = yield* changeComponent(file, { kind: "detach", id: other });

      for (const { length, rule, own: size } of axes) {
        const change = (from: DesignFile, target: LayerId) =>
          patch(patch(from, target, { [length]: size }), target, { [rule]: sizing("fill") });

        const filled = change(file, inst);
        const plain = change(frame, other);

        for (const [slot, layer] of parts(filled, inst))
          assert.deepEqual(boxOf(layer, slot), boxOf(part(plain, other, slot), slot));
        const again = patch(filled, board, { opacity: 0.5 });
        assert.deepEqual(parts(again, inst), parts(filled, inst));
      }
    }),
  );
});

/** The box of a part in its parent. An instance itself can stand anywhere. */
function boxOf(layer: Layer, slot: LayerId) {
  const { x, y, width, height } = layer;

  return slot === main ? { width, height } : { x, y, width, height };
}

describe("a layer with its own size inside an instance", () => {
  it.effect("follows its pins when a person resizes the instance, in one step", () =>
    Effect.gen(function* () {
      const file = yield* start;
      const banner = part(file, inst, "banner").id;
      const narrow = patch(file, banner, { width: 104 });
      assert.equal(layerOf(narrow, banner).width, 104);
      const wide = patch(narrow, inst, { width: 286 });
      assert.equal(layerOf(wide, banner).width, 190);
      assert.equal(own(wide, "banner").width, 190);
      assert.equal(part(wide, other, "banner").width, 168);

      // Back at the size of the main component, the instance has no size of its own to follow.
      const same = patch(wide, inst, { width: 200 });
      assert.isUndefined(own(same, "main").width);
      assert.equal(layerOf(same, banner).width, 104);

      // An edit of the main component leaves it alone.
      const edited = patch(wide, id("banner"), { width: 150 });
      assert.equal(layerOf(edited, banner).width, 190);
      const grown = patch(narrow, main, { width: 260 });
      assert.equal(layerOf(grown, banner).width, 104);
      assert.equal(part(grown, other, "banner").width, 228);
    }),
  );

  it.effect("keeps the side its pins hold when its percentage becomes a length", () =>
    Effect.gen(function* () {
      const file = yield* start;
      const half = part(file, inst, "half").id;
      const wide = patch(file, inst, { width: 300 });
      const { x, width } = layerOf(wide, half);
      const fixed = patch(wide, half, { width, widthSizing: sizing("fixed") });
      assert.equal(layerOf(fixed, half).x, x);
      const wider = patch(fixed, inst, { width: 407 });
      assert.equal(layerOf(wider, half).x, x + 107);
      assert.equal(layerOf(wider, half).width, width);
    }),
  );

  it.effect("moves percentages like a frame when the container changes width", () =>
    Effect.gen(function* () {
      const file = yield* start;
      const slots = ["close", "middle", "shares", "half"] as const;
      const change = { widthSizing: relativeSizing(80, { mode: "fixed", min: 90, max: 180 }) };

      const edits = (from: DesignFile) =>
        slots.reduce(
          (next, slot) => patch(next, part(next, inst, slot).id, change),
          patch(from, inst, { widthSizing: relativeSizing(60) }),
        );

      const sized = edits(file);
      const frame = edits(yield* changeComponent(file, { kind: "detach", id: inst }));

      const boxes = (from: DesignFile) =>
        slots.map((slot) => {
          const { x, width } = part(from, inst, slot);

          return { x: Math.round(x * 1000) / 1000, width };
        });

      for (const width of [390, 1024, 768]) {
        const [inside, plain] = [sized, frame].map((from) => boxes(patch(from, board, { width })));
        assert.deepEqual(inside, plain);
      }
    }),
  );

  it.effect("stays where a handle on any side left it", () =>
    Effect.gen(function* () {
      const file = yield* start;

      for (const slot of ["banner", "close", "middle", "shares"]) {
        const target = part(file, inst, slot).id;
        const { x, y, width, height } = layerOf(file, target);

        for (const change of [
          { x: x - 12, width: width + 12 },
          { width: width + 12 },
          { x: x - 6, width: width + 12 },
          { y: y - 7, height: height + 7 },
          { x: x - 12, y: y - 7, width: width + 12, height: height + 7 },
        ]) {
          const edits = new Map([[target, change]]);
          const shown = preview(file, edits).find((layer) => layer.id === target);
          const released = layerOf(edit(file, edits), target);

          assert.deepEqual(Struct.pick(released, ["x", "y", "width", "height"]), {
            x,
            y,
            width,
            height,
            ...change,
          });
          assert.deepEqual(shown, released);
        }
      }
    }),
  );

  it.effect("holds its pinned edge when the main component changes the layer", () =>
    Effect.gen(function* () {
      const file = yield* start;
      const close = part(file, inst, "close").id;
      const grown = patch(file, close, { x: 130, width: 56 });
      const moved = patch(grown, id("close"), { x: 150, width: 36 });
      assert.deepEqual(Struct.pick(layerOf(moved, close), ["x", "width"]), { x: 130, width: 56 });
      const shifted = patch(grown, id("close"), { x: 160 });
      assert.equal(layerOf(shifted, close).x, 120);
    }),
  );

  it.effect("cannot be moved without a new size, and a reset takes its place along", () =>
    Effect.gen(function* () {
      const file = yield* start;
      const close = part(file, inst, "close").id;
      const nudged = patch(file, close, { x: 160 });
      assert.equal(layerOf(nudged, close).x, 170);
      assert.isUndefined(layerOf(nudged, inst).overrides);

      const sized = patch(file, close, { width: 40, y: 30 });
      assert.equal(layerOf(sized, close).x, 170);
      assert.equal(layerOf(sized, close).y, 30);
      assert.deepEqual(own(sized, "close"), { width: 40, offsetX: 24, offsetY: -14 });

      for (const keys of [["width", "widthSizing"], undefined] as const) {
        const reset = yield* changeComponent(sized, {
          kind: "resetSlots",
          id: inst,
          slots: [id("close")],
          ...(keys !== undefined && { keys }),
        });

        assert.deepEqual(parts(reset, inst), parts(file, inst));
      }
    }),
  );
});

/** The boxes of all layers in a branch, whatever their IDs are. */
function boxesIn(file: DesignFile, root: LayerId) {
  const all = file.pages.flatMap((item) => item.layers);
  const inside = new Set([root]);

  return all.flatMap((layer) => {
    if (layer.parent === null || !inside.has(layer.parent)) return [];
    inside.add(layer.id);

    return [[layer.sourceNodeId, Struct.pick(layer, ["x", "y", "width", "height"])]];
  });
}

/** Mulberry32, so that every failure names a seed that repeats it. */
function random(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type Dice = ReturnType<typeof random>;

const int = (dice: Dice, from: number, to: number) => from + Math.floor(dice() * (to - from + 1));

function pick<T>(dice: Dice, items: readonly T[]): T {
  const item = items[Math.floor(dice() * items.length)];

  if (item === undefined) throw new Error("Nothing to pick");

  return item;
}

const pins = ["start", "end", "center", "stretch", "scale"] as const;

/** A random component. No layer can shrink to nothing, because then a frame forgets its insets. */
function randomTree(dice: Dice): readonly Layer[] {
  const root: Layer = {
    ...newLayer(main, "Frame", {
      x: 0,
      y: 0,
      width: int(dice, 200, 300),
      height: int(dice, 150, 220),
    }),
    name: "main",
  };

  const layers: Layer[] = [root];
  let count = 0;

  const fill = (parent: Layer, depth: number) => {
    for (let left = int(dice, 1, 3); left > 0; left -= 1) {
      const name = "c" + String(count);
      count += 1;
      const kind = depth < 2 && dice() < 0.45 ? "Frame" : "Rectangle";
      const percent = dice() < 0.3;
      const limited = dice() < 0.2;

      const layer: Layer = {
        ...newLayer(
          id(name),
          kind,
          {
            x: int(dice, 0, 30),
            y: int(dice, 0, 30),
            width: int(dice, 100, 170),
            height: int(dice, 90, 140),
          },
          parent.id,
        ),
        name,
        rotation: dice() < 0.2 ? 30 : 0,
        ...(dice() < 0.85 && {
          pins: { horizontal: pick(dice, pins), vertical: pick(dice, pins) },
        }),
      };

      // A Stretch pin at its limit forgets its shares in an instance, which stores the length.
      const rule: Layer["widthSizing"] =
        layer.pins?.horizontal === "scale"
          ? undefined
          : percent
            ? relativeSizing(pick(dice, [50, 75, 100]))
            : limited
              ? { mode: "fixed", min: 90, max: 180 }
              : undefined;

      const ruled = rule === undefined ? layer : { ...layer, widthSizing: rule };

      const settled = atSize(ruled, parent);
      layers.push(settled);

      if (kind === "Frame") fill(settled, depth + 1);
    }
  };

  fill(root, 0);

  return layers;
}

const anchors = (layer: Layer) =>
  Struct.pick({ horizontal: "start", vertical: "start", ...layer.pins }, [
    "horizontal",
    "vertical",
  ]);

const near = (a: Layer, b: Layer, slot: LayerId, slack: number) =>
  Object.values(boxOf(a, slot)).every(
    (value, index) => Math.abs(value - (Object.values(boxOf(b, slot))[index] ?? NaN)) < slack,
  );

/** One handle, field or menu edit. `from` is the layer the person sees. */
function randomEdit(dice: Dice, slot: LayerId): (from: Layer) => Patch {
  const { origin, length, rule } = dice() < 0.5 ? axes[0] : axes[1];
  const by = int(dice, -24, 60);
  const side = dice();

  if (dice() < 0.2) {
    const percent = pick(dice, [60, 80, 100]);

    return (from) => ({ [rule]: relativeSizing(percent, from[rule]) });
  }

  return (from) => {
    const change = side < 0.4 || slot === main ? 0 : side < 0.8 ? -by : -by / 2;

    return {
      [length]: from[length] + by,
      ...((from[rule]?.mode ?? "fixed") !== "fixed" && { [rule]: fixedSizing(from[rule]) }),
      ...(change !== 0 && { [origin]: from[origin] + change }),
    };
  };
}

const places = (file: DesignFile) =>
  new Map(
    file.pages
      .flatMap((page) => page.layers)
      .map(({ id: name, x, y, width, height }) => [name, { x, y, width, height }]),
  );

describe("instances saved before they could have their own size", () => {
  it.effect("stay in place when the file opens, joins a room or changes elsewhere", () =>
    Effect.gen(function* () {
      for (const { text } of savedByMain) {
        const file = yield* readDesign(text);

        const later = [
          normalizeReplica(designToReplica(file)),
          edit(file, new Map([[board, { opacity: 0.4 }]])),
          edit(file, new Map([[id("a"), { fill: "#123456" }]])),
          edit(file, new Map([[id("i3"), { opacity: 0.2 }]])),
        ];

        for (const next of later) assert.deepEqual(places(next), places(file));
      }
    }),
  );
});

describe("random edits", () => {
  it.effect("give an instance the picture of the same frame, during the drag and after it", () =>
    Effect.gen(function* () {
      let steps = 0;

      for (let seed = 1; seed <= 80; seed += 1) {
        const dice = random(seed);
        const tree = randomTree(dice);
        const names = tree.map((layer) => layer.id);

        // The canvas draws both insets of a Stretch pin in half pixels.
        const stretched = tree.some(({ pins: held }) =>
          Object.values(held ?? {}).includes("scale"),
        );

        const slack = stretched ? 1.01 : 0.01;

        let file = fromSheet({
          version: 1,
          name: "Random",
          layers: [
            { ...newLayer(board, "Frame", { x: 0, y: 500, width: 700, height: 500 }) },
            ...tree,
          ],
        });

        file = yield* changeComponent(file, { kind: "promote", id: main });

        file = yield* changeComponent(file, {
          kind: "instantiate",
          id: inst,
          source: main,
          parent: board,
          x: 10,
          y: 10,
        });

        let frame = yield* changeComponent(file, { kind: "detach", id: inst });

        const log: string[] = [];

        for (let step = 0; step < 6; step += 1) {
          const slot = dice() < 0.5 ? main : pick(dice, [main, ...names]);
          const make = randomEdit(dice, slot);
          const from = part(file, inst, slot);
          const edits = new Map([[from.id, make(from)]]);
          log.push(slot + " " + JSON.stringify(make(from)));

          const where = String(seed) + ": " + log.join("; ");
          const shown = preview(file, edits);
          const before = parts(frame, inst);
          file = edit(file, edits);
          frame = edit(frame, edits);

          // A side that shrinks to one pixel forgets its insets in a frame, not in an instance.
          if (
            [...parts(frame, inst).values()].some((layer) => layer.width < 2 || layer.height < 2)
          ) {
            break;
          }

          steps += 1;
          assert.isTrue(isDesign(file), where);
          assert.isTrue(Equal.equals(shown, activePage(file).layers), "preview " + where);

          for (const [name, layer] of parts(file, inst)) {
            const twin = part(frame, inst, name);

            assert.isTrue(
              near(layer, twin, name, slack),
              [
                where,
                name,
                JSON.stringify(layer),
                JSON.stringify(twin),
                JSON.stringify(before.get(name)),
              ].join("\n"),
            );
          }

          const next = edit(file, new Map([[board, { opacity: 0.4 + step / 20 }]]));
          assert.deepEqual(parts(next, inst), parts(file, inst), "unrelated " + where);

          // Back from a percentage, a part has the pins of the main component again, a frame has not.
          const repinned = [...parts(file, inst)].some(
            ([name, layer]) => !Equal.equals(anchors(layer), anchors(part(frame, inst, name))),
          );

          if (repinned) frame = yield* changeComponent(file, { kind: "detach", id: inst });
        }
      }

      assert.isAbove(steps, 300);
    }),
  );

  it.effect("reach a room and another file unchanged", () =>
    Effect.gen(function* () {
      for (let seed = 1; seed <= 60; seed += 1) {
        const dice = random(seed + 5000);
        const tree = randomTree(dice);

        let file = fromSheet({
          version: 1,
          name: "Random",
          layers: [
            { ...newLayer(board, "Frame", { x: 0, y: 500, width: 700, height: 500 }) },
            ...tree,
          ],
        });

        file = yield* changeComponent(file, { kind: "promote", id: main });

        file = yield* changeComponent(file, {
          kind: "instantiate",
          id: inst,
          source: main,
          parent: board,
          x: 10,
          y: 10,
        });

        let replica = designToReplica(file);

        for (let step = 0; step < 5; step += 1) {
          const shown = normalizeReplica(replica);
          const slot = pick(dice, [main, main, ...tree.map((layer) => layer.id)]);
          const root = dice() < 0.25 ? main : inst;
          const from = part(shown, root, slot);
          const change = randomEdit(dice, slot)(from);

          if (from.id === main && change.widthSizing !== undefined) continue;

          if (from.id === main && change.heightSizing !== undefined) continue;
          const next = patch(shown, from.id, change);

          replica = applyPatch(
            replica,
            diffReplica(replica, next, {
              clientId: ClientId.make("a"),
              seq: OperationSeq.make(step + 1),
            }),
          );

          const where = String(seed) + "/" + String(step);
          const room = canonicalDesignJson(normalizeReplica(replica));
          assert.equal(room, canonicalDesignJson(next), "room " + where);
          const saved = yield* readDesign(yield* writeDesign(next));
          assert.equal(canonicalDesignJson(saved), canonicalDesignJson(next), "file " + where);
        }
      }
    }),
  );

  it.effect("stay in a copy on another page", () =>
    Effect.gen(function* () {
      const file = yield* start;
      const close = part(file, inst, "close").id;
      const sized = patch(patch(file, close, { x: 130, width: 56 }), inst, { width: 260 });
      const branch = [...parts(sized, inst).values()];

      const copy = copyLayers(
        branch,
        () => LayerId.make(crypto.randomUUID()),
        ({ x, y }) => ({ parent: null, pins: null, x, y }),
      );

      const [root] = copy.roots;

      if (root === undefined) throw new Error("Missing copy");
      const paged = changePage(sized, { kind: "add", id: PageId.make("second"), name: "Second" });
      const page = activePage(paged);
      const layers = [...page.layers, ...copy.layers];

      const pages = Arr.map(paged.pages, (item) =>
        item.id === page.id ? { ...item, layers } : item,
      );

      const pasted = settleEdit(paged, { ...paged, pages }, false);
      assert.deepEqual(boxesIn(pasted, root), boxesIn(sized, inst));
    }),
  );
});
