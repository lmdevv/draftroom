import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import {
  activePage,
  applyPatch,
  buildUndoPatch,
  canBeContentSlot,
  captureUndoEntry,
  changeComponent,
  ClientId,
  commit,
  diffReplica,
  designToReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  OperationSeq,
  readDesign,
  replicaToDesign,
  ServerSeq,
  settleEdit,
  writeDesign,
  type Command,
  type ComponentCommand,
  type ComponentId,
  type DesignFile,
  type Layer,
  type RegisterDelta,
  type Replica,
  type Shown,
  type SyncPatch,
} from "./index.ts";
import { reachableComponents } from "./components.ts";
import { stackBoxes } from "./stack-boxes.ts";
import { applyMatrix, layerMatrix } from "./transforms.ts";

/** The same seed always gives the same run, so a failure names the run to repeat. */
function randomFrom(seed: number) {
  let state = seed;

  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };

  return {
    below: (limit: number) => Math.floor(next() * limit),
    chance: (share: number) => next() < share,
    pick: <Item>(items: readonly Item[]): Item | undefined =>
      items[Math.floor(next() * items.length)],
  };
}

type Random = ReturnType<typeof randomFrom>;

const id = (value: string) => LayerId.make(value);

function frame(
  name: string,
  [x, y, width, height]: readonly [number, number, number, number],
  parent?: string,
  extra: Partial<Layer> = {},
): Layer {
  const box = { x, y, width, height };

  return {
    ...newLayer(id(name), "Frame", box, parent === undefined ? null : id(parent)),
    name,
    ...extra,
  };
}

const layersOf = (file: DesignFile): readonly Layer[] => file.pages.flatMap(({ layers }) => layers);

const childrenOf = (file: DesignFile, parent: LayerId) =>
  layersOf(file).filter((layer) => layer.parent === parent);

function branchOf(file: DesignFile, roots: readonly LayerId[]): ReadonlySet<LayerId> {
  const branch = new Set(roots);

  for (const { id: child, parent } of layersOf(file)) {
    if (parent !== null && branch.has(parent)) branch.add(child);
  }

  return branch;
}

/** What a browser would draw. A stack puts its children elsewhere than their saved positions say. */
function drawn(file: DesignFile): Shown {
  return () => {
    const layers = layersOf(file);
    const boxOf = stackBoxes(layers);

    return new Map(
      layers.map((layer) => {
        const { x, y, width, height } = boxOf(layer);

        return [layer.id, { ...layer, x, y, width, height }];
      }),
    );
  };
}

/** Edit the open page the way the editor does, or refuse. */
function dispatch(file: DesignFile, command: Command): DesignFile | undefined {
  const page = activePage(file);
  const sheet = { version: 1 as const, name: file.name, layers: page.layers };
  const next = Effect.runSync(Effect.option(commit(sheet, command, drawn(file))));

  if (Option.isNone(next) || next.value === sheet) return undefined;

  const [first, ...rest] = file.pages;
  const design: DesignFile = { ...file, pages: [{ ...first, layers: next.value.layers }, ...rest] };
  const settled = settleEdit(file, design, false, drawn(file));

  return settled === file ? undefined : settled;
}

function change(file: DesignFile, command: ComponentCommand): DesignFile | undefined {
  return Option.getOrUndefined(
    Effect.runSync(Effect.option(changeComponent(file, command, drawn(file)))),
  );
}

function must(file: DesignFile | undefined): DesignFile {
  assert.isDefined(file);

  return file;
}

/** Instances in a turned frame, in a stack, on the page and inside another component. */
function startFile(): DesignFile {
  const layers = [
    frame("card", [0, 0, 280, 260]),
    frame("header", [16, 16, 248, 36], "card"),
    { ...newLayer(id("title"), "Text", { x: 8, y: 8, width: 180, height: 20 }, id("header")) },
    frame("body", [16, 64, 248, 80], "card"),
    { ...newLayer(id("default"), "Text", { x: 4, y: 4, width: 100, height: 20 }, id("body")) },
    frame("foot", [16, 160, 248, 60], "card"),
    frame("button", [0, 400, 80, 30]),
    { ...newLayer(id("label"), "Text", { x: 4, y: 4, width: 60, height: 20 }, id("button")) },
    frame("wrapper", [0, 1000, 500, 400]),
    frame("turned", [900, 600, 400, 400], undefined, { rotation: 30 }),
    frame("stack", [1400, 0, 400, 800], undefined, {
      layout: { direction: "column", gap: 10, padding: 10, align: "start", justify: "start" },
    }),
  ];

  const commands: readonly ComponentCommand[] = [
    { kind: "promote", id: id("card") },
    { kind: "promote", id: id("button") },
    { kind: "promote", id: id("wrapper") },
    { kind: "setContentSlot", id: id("body"), name: "children" },
    { kind: "setContentSlot", id: id("foot"), name: "footer" },
    {
      kind: "variant",
      id: id("compact"),
      source: id("card"),
      axis: "Size",
      option: "Compact",
      defaultValue: "Regular",
    },
    ...[
      { name: "on-page", source: "card", parent: null, x: 340 },
      { name: "in-turned", source: "card", parent: id("turned"), x: 20 },
      { name: "in-stack", source: "card", parent: id("stack"), x: 0 },
      { name: "in-wrapper", source: "card", parent: id("wrapper"), x: 5 },
      { name: "wrapped", source: "wrapper", parent: null, x: 600 },
    ].map(({ name, source, parent, x }) => ({
      kind: "instantiate" as const,
      id: id(name),
      source: id(source),
      parent,
      x,
      y: name === "wrapped" ? 1100 : 20,
    })),
  ];

  return commands.reduce(
    (file, command) => must(change(file, command)),
    fromSheet({ version: 1, name: "Random slots", layers }),
  );
}

type PageBoxes = {
  readonly byId: ReadonlyMap<LayerId, Layer>;
  readonly boxOf: ReturnType<typeof stackBoxes>;
};

const boxesOf = (file: DesignFile): PageBoxes => {
  const layers = layersOf(file);

  return { byId: new Map(layers.map((layer) => [layer.id, layer])), boxOf: stackBoxes(layers) };
};

/** Where the middle of a layer is drawn on the page. */
function placeOf({ byId, boxOf }: PageBoxes, layer: Layer): string {
  const box = boxOf(layer);
  let x = box.x + box.width / 2;
  let y = box.y + box.height / 2;
  let { parent } = layer;

  while (parent !== null) {
    const around = byId.get(parent);
    assert.isDefined(around, "every parent is in the file");
    const { width, height, ...corner } = boxOf(around);
    const turned = applyMatrix(layerMatrix(around), { x: x - width / 2, y: y - height / 2 });
    x = corner.x + width / 2 + turned.x;
    y = corner.y + height / 2 + turned.y;
    ({ parent } = around);
  }

  return Math.round(x) + 0 + "," + (Math.round(y) + 0);
}

const boxFields: ReadonlySet<string> = new Set(["x", "y", "width", "height", "rotation"]);

type Step = {
  readonly name: string;
  readonly next: DesignFile | undefined;
  /** Layers that this edit removes, moves or copies on purpose. */
  readonly touched?: ReadonlySet<LayerId>;
  readonly removes?: boolean;
  readonly adds?: LayerId;
};

const slotFrames = (file: DesignFile) =>
  layersOf(file).filter(
    (layer) => layer.contentSlot !== undefined && layer.sourceNodeId !== undefined,
  );

const placeAt = (layer: Layer, x: number) =>
  new Map([[layer.id, { x, y: x, rotation: layer.rotation }]]);

/** One random edit that a person could make. */
function randomStep(
  file: DesignFile,
  own: ReadonlySet<LayerId>,
  random: Random,
  name: string,
): Step {
  const layers = layersOf(file);
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const mains = layers.filter(({ componentId, variantOf }) => componentId ?? variantOf);

  const inMains = branchOf(
    file,
    mains.map((layer) => layer.id),
  );

  const parts = layers.filter(
    (layer) =>
      inMains.has(layer.id) &&
      !mains.includes(layer) &&
      layer.sourceNodeId === undefined &&
      !own.has(layer.id),
  );

  const slot = random.pick(slotFrames(file));
  const instance = random.pick(layers.filter((layer) => layer.instanceOf !== undefined));
  const mine = random.pick(layers.filter((layer) => own.has(layer.id)));
  const part = random.pick(parts);

  const partFrame = random.pick(
    parts.filter((layer) => layer.kind === "Frame" && !layer.instanceOf),
  );

  const added = id(name);

  switch (random.below(16)) {
    case 0:
    case 1:
    case 2: {
      if (slot === undefined) break;
      const box = { x: random.below(40), y: random.below(40), width: 40, height: 30 };
      const kind = random.chance(0.5) ? "Frame" : "Rectangle";
      const layer = { ...newLayer(added, kind, box, slot.id), rotation: random.below(4) * 15 };

      return { name: "fill", next: dispatch(file, { kind: "add", layers: [layer] }), adds: added };
    }

    case 3: {
      if (slot === undefined) break;
      const source = random.pick([id("button"), id("card"), id("wrapper")]);

      if (source === undefined || !byId.has(source)) break;
      const at = { source, parent: slot.id, x: 2, y: 2 };

      return {
        name: "put an instance in a slot",
        next: change(file, { kind: "instantiate", id: added, ...at }),
        adds: added,
      };
    }

    case 4:
      if (part === undefined) break;

      return {
        name: "delete a part of a main component",
        next: dispatch(file, { kind: "remove", ids: new Set([part.id]) }),
        touched: branchOf(file, [part.id]),
        removes: true,
      };
    case 5: {
      if (partFrame === undefined) break;
      const inside = childrenOf(file, partFrame.id);

      const placements = new Map(
        inside.map(({ id: child, x }) => [child, { x, y: x, rotation: 0 }]),
      );

      return {
        name: "ungroup a part",
        next: dispatch(file, { kind: "ungroup", ids: new Set([partFrame.id]), placements }),
        touched: branchOf(file, [partFrame.id]),
      };
    }

    case 6: {
      const target = random.pick([null, id("turned"), id("header"), id("foot"), id("button")]);

      if (part === undefined || target === undefined) break;
      const placements = placeAt(part, 5);

      return {
        name: "move a part",
        next: dispatch(file, { kind: "reparent", parent: target, placements }),
        touched: branchOf(file, [part.id]),
      };
    }

    case 7: {
      const slotName = random.pick(["children", "footer", "other"]);

      if (partFrame === undefined || slotName === undefined || !canBeContentSlot(byId, partFrame))
        break;

      return {
        name: "use as slot",
        next: change(file, { kind: "setContentSlot", id: partFrame.id, name: slotName }),
      };
    }

    case 8: {
      const marked = random.pick(parts.filter((layer) => layer.contentSlot !== undefined));

      if (marked === undefined) break;

      return {
        name: "stop using as slot",
        next: change(file, { kind: "setContentSlot", id: marked.id, name: null }),
      };
    }

    case 9: {
      const choices = mains.filter(
        (layer) => (layer.componentId ?? layer.variantOf) === instance?.instanceOf,
      );

      const chosen = random.pick(choices);

      if (instance === undefined || chosen === undefined) break;

      return {
        name: "switch variant",
        next: change(file, { kind: "switch", id: instance.id, frame: chosen.id }),
      };
    }

    case 10:
      if (instance === undefined || random.chance(0.6)) break;

      return {
        name: "detach",
        next: change(file, { kind: "detach", id: instance.id }),
        touched: branchOf(file, [instance.id]),
      };
    case 11:
      if (mine === undefined) break;

      return {
        name: "delete own content",
        next: dispatch(file, { kind: "remove", ids: new Set([mine.id]) }),
        touched: branchOf(file, [mine.id]),
        removes: true,
      };
    case 12: {
      const target = random.pick([null, ...slotFrames(file).map((layer) => layer.id)]);

      if (mine === undefined || target === undefined) break;

      return {
        name: "move own content",
        next: dispatch(file, { kind: "reparent", parent: target, placements: placeAt(mine, 3) }),
        touched: branchOf(file, [mine.id]),
      };
    }

    case 13: {
      const main = random.pick(mains);

      if (main === undefined || random.chance(0.85)) break;

      return {
        name: "delete a main component",
        next: dispatch(file, { kind: "remove", ids: new Set([main.id]) }),
        touched: branchOf(file, [main.id]),
        removes: true,
      };
    }

    case 14: {
      if (slot === undefined || random.chance(0.6)) break;
      let owner = byId.get(slot.id);

      while (owner !== undefined && owner.instanceOf === undefined)
        owner = owner.parent === null ? undefined : byId.get(owner.parent);

      if (owner === undefined) break;

      return {
        name: "reset a slot",
        next: change(file, { kind: "resetContentSlots", id: owner.id, slotLayerId: slot.id }),
        touched: branchOf(file, [slot.id]),
        removes: true,
      };
    }

    default: {
      const main = random.pick(mains);

      if (main === undefined || random.chance(0.8)) break;

      return {
        name: "stop being a component",
        next: change(file, { kind: "demote", id: main.id }),
      };
    }
  }

  return { name: "nothing", next: undefined };
}

const homes = (file: DesignFile) =>
  new Map(layersOf(file).map((layer) => [layer.id, layer.parent]));

const componentsOf = (file: DesignFile) =>
  new Set(
    layersOf(file).flatMap(({ componentId }) => (componentId === undefined ? [] : [componentId])),
  );

type Layers = ReadonlyMap<LayerId, Layer>;

/** The slot that a layer is in, by its instance and name. */
function slotAround(byId: Layers, { parent }: Layer): string | undefined {
  let around = parent === null ? undefined : byId.get(parent);
  const name = around?.contentSlot?.toLowerCase();

  while (around !== undefined && around.instanceOf === undefined)
    around = around.parent === null ? undefined : byId.get(around.parent);

  return name === undefined || around === undefined ? undefined : around.id + " " + name;
}

function sameSlot(now: Layers, layer: Layer, then: Layers, prior: Layer): boolean {
  const slot = slotAround(now, layer);

  return slot !== undefined && slot === slotAround(then, prior);
}

/** Whether a link to `target` closes a circle at this layer, because it leads to a component around it. */
function closesCircle(file: DesignFile, now: Layers, layer: Layer, target: ComponentId): boolean {
  const reached = reachableComponents(file.pages).get(target);
  let around = layer.parent === null ? undefined : now.get(layer.parent);

  while (around !== undefined) {
    const component = around.instanceOf ?? around.componentId ?? around.variantOf;

    if (component !== undefined && reached?.has(component) === true) return true;
    around = around.parent === null ? undefined : now.get(around.parent);
  }

  return false;
}

/** Everybody's own layers exist once, and what nobody touched is where it was. */
function checkKept(
  before: DesignFile,
  after: DesignFile,
  own: ReadonlySet<LayerId>,
  touched: ReadonlySet<LayerId>,
  run: string,
) {
  const all = layersOf(after);
  assert.strictEqual(new Set(all.map((layer) => layer.id)).size, all.length, run + ": one ID each");
  const boxesNow = boxesOf(after);
  const boxesThen = boxesOf(before);
  const now = boxesNow.byId;
  const then = boxesThen.byId;
  const drawnAt = (layer: Layer) => placeOf(boxesNow, layer);
  const drawnBefore = (layer: Layer) => placeOf(boxesThen, layer);
  const components = componentsOf(after);

  for (const { id: layerId, instanceOf } of then.values()) {
    if (instanceOf === undefined || !components.has(instanceOf) || touched.has(layerId)) continue;
    const layer = now.get(layerId);

    // Two edits together can close a circle of components. A room breaks it by unlinking one.
    if (
      layer !== undefined &&
      layer.parent === then.get(layerId)?.parent &&
      !(layer.instanceOf === undefined && closesCircle(after, now, layer, instanceOf))
    )
      assert.strictEqual(layer.instanceOf, instanceOf, run + ": unlinked " + layerId);
  }

  for (const layerId of own) {
    const layer = now.get(layerId);
    const prior = then.get(layerId);
    assert.isDefined(layer, run + ": lost " + layerId);

    if (prior === undefined || touched.has(layerId)) continue;

    // The slot itself can be another part in another variant. Its content keeps its place in it.
    if (layer.parent === prior.parent || sameSlot(now, layer, then, prior))
      assert.deepEqual([layer.x, layer.y], [prior.x, prior.y], run + ": moved " + layerId);
    else assert.strictEqual(drawnAt(layer), drawnBefore(prior), run + ": moved " + layerId);
  }
}

type Edit = {
  readonly name: string;
  readonly patch: SyncPatch;
  readonly touched: ReadonlySet<LayerId>;
};

const seedsUpTo = (last: number) => Array.from({ length: last }, (_, index) => index + 1);

const fileSeeds = seedsUpTo(14);

// The seeds above 100 found a layer that jumped or got lost.
const roomSeeds = [...seedsUpTo(4), 140, 208, 244, 330, 1218, 1331, 2114, 5133];

describe("random edits around content slots", () => {
  it.effect("keep every own layer once and in place in a file that saves after each step", () =>
    Effect.gen(function* () {
      const start = startFile();
      const applied = new Set<string>();

      for (const seed of fileSeeds) {
        const random = randomFrom(seed);
        const own = new Set<LayerId>();
        let file = start;

        for (let count = 0; count < 60; count += 1) {
          const step = randomStep(file, own, random, "own-" + String(count));

          if (step.next === undefined) continue;
          const run = "seed " + String(seed) + ", step " + String(count) + " (" + step.name + ")";
          applied.add(step.name);
          const touched = step.touched ?? new Set<LayerId>();
          const { next } = step;

          if (step.removes === true) for (const layerId of touched) own.delete(layerId);
          checkKept(file, next, own, touched, run);
          const reopened = yield* Effect.option(writeDesign(next).pipe(Effect.flatMap(readDesign)));
          assert.isTrue(Option.isSome(reopened), run + ": the file saves");

          if (Option.isSome(reopened)) file = reopened.value;

          if (step.adds !== undefined) own.add(step.adds);
        }
      }

      assert.isAtLeast(applied.size, 14);
    }),
  );

  it.each(roomSeeds)("keep every own layer once and in place in a shared room, run %i", (seed) => {
    const random = randomFrom(seed);
    const own = new Set<LayerId>();
    const moved = new Set<LayerId>();
    const sequences = new Map<string, number>();
    let server: Replica = designToReplica(startFile());
    let revision = 1;

    for (let round = 0; round < 6; round += 1) {
      const lanes = ["ana", "ben", "cy"].map((person) => {
        const queue: Edit[] = [];
        let replica = server;
        let undo: readonly RegisterDelta[] | undefined;
        let undone: ReadonlySet<LayerId> = new Set();

        const opId = () => {
          const sequence = (sequences.get(person) ?? 0) + 1;
          sequences.set(person, sequence);

          return { clientId: ClientId.make(person), seq: OperationSeq.make(sequence) };
        };

        for (let count = 0; count < 3; count += 1) {
          if (undo !== undefined && random.chance(0.15)) {
            const { patch } = buildUndoPatch(replica, undo, opId());
            undo = undefined;
            replica = applyPatch(replica, patch);
            queue.push({ name: "undo", patch, touched: undone });
            continue;
          }

          const file = replicaToDesign(replica);
          const name = [person, seed, round, count].join("-");
          const step = randomStep(file, own, random, name);

          if (step.next === undefined) continue;
          const patch = diffReplica(replica, step.next, opId());
          undo = undefined;

          // An undo of these two takes own layers away again.
          if (step.adds !== undefined) own.add(step.adds);
          else if (step.removes === true) for (const key of step.touched ?? []) own.delete(key);
          else undo = captureUndoEntry(replica, patch);

          for (const key of step.touched ?? []) moved.add(key);
          replica = applyPatch(replica, patch);
          undone = step.touched ?? new Set();
          queue.push({ name: step.name, patch, touched: undone });
        }

        return queue;
      });

      while (lanes.some((queue) => queue.length > 0)) {
        const edit = random.pick(lanes.filter((queue) => queue.length > 0))?.shift();
        assert.isDefined(edit);
        const run = ["seed " + String(seed), "round " + String(round), edit.name].join(", ");
        const before = replicaToDesign(server);
        revision += 1;
        server = applyPatch(server, edit.patch, ServerSeq.make(revision));
        const after = replicaToDesign(server);
        assert.isTrue(isDesign(after), run + ": the server accepts it");

        const present = new Set([...own].filter((key) => server.layers[key] !== undefined));

        const placed = new Set(
          edit.patch.ops.flatMap((op) =>
            op.op === "layer.parent" || (op.op === "layer.set" && boxFields.has(op.set.field))
              ? [op.id]
              : [],
          ),
        );

        // The person who edited also moved everything in the frames that they moved.
        const touched = new Set([...moved, ...edit.touched]);

        const homesBefore = homes(before);
        const homesAfter = homes(after);

        for (const key of present) {
          const home = server.layers[key]?.parent;
          let around: LayerId | null = key;

          while (around !== null && !placed.has(around))
            around = server.layers[around]?.parent ?? null;

          if (around !== null) touched.add(key);

          // An undo brought its slot back, so the layer is in there again.
          if (homesAfter.get(key) === home && homesBefore.get(key) !== home) touched.add(key);
        }

        checkKept(before, after, present, touched, run);
      }
    }
  });
});
