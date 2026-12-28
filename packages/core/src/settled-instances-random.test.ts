import { assert, describe, it } from "@effect/vitest";
import { Array as Arr, Effect, Option } from "effect";
import {
  activePage,
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  changeColorToken,
  changeComponent,
  changeNumberVariable,
  changePage,
  changeTheme,
  ClientId,
  ColorTokenId,
  commit,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  PageId,
  previewSheet,
  relativeSizing,
  settleEdit,
  ThemeModeId,
  type Command,
  type ComponentCommand,
  type DesignFile,
  type Layer,
  type Patch,
  type RegisterDelta,
  type Replica,
} from "./index.ts";
import { randomFrom, type Random } from "./random-layers.ts";

/**
 * Settling an edit reuses the layers of instances that it did not touch. A copy of a file shares no
 * object with it, so nothing is known about the copy and every instance is worked out again. Both
 * have to end up the same, after any edit and in any order.
 */

const id = (name: string) => LayerId.make(name);

const radius = NumberVariableId.make("radius");

const brand = ColorTokenId.make("brand");

const dark = ThemeModeId.make("dark");

const secondPage = PageId.make("second");

const layersOf = (file: DesignFile): readonly Layer[] => file.pages.flatMap(({ layers }) => layers);

const isPart = (layer: Layer) => layer.sourceNodeId !== undefined;

const isInstance = (layer: Layer) => layer.instanceOf !== undefined;

const isMain = (layer: Layer) => (layer.componentId ?? layer.variantOf) !== undefined;

const instanceLayers = (file: DesignFile) =>
  layersOf(file).filter((layer) => isInstance(layer) || isPart(layer));

type Action = {
  readonly name: string;
  /** Does the same to a copy of the file. */
  readonly run: (file: DesignFile) => DesignFile | undefined;
};

const ran = <Error>(change: Effect.Effect<DesignFile, Error>): DesignFile | undefined =>
  Option.getOrUndefined(Effect.runSync(Effect.option(change)));

const component = (command: ComponentCommand) => (file: DesignFile) =>
  ran(changeComponent(file, command));

/** Edit the open page before anything settles. */
function planned(file: DesignFile, command: Command): DesignFile | undefined {
  const page = activePage(file);
  const sheet = { version: 1 as const, name: file.name, layers: page.layers };

  return Option.getOrUndefined(
    Option.map(Effect.runSync(Effect.option(commit(sheet, command))), ({ layers }) => ({
      ...file,
      pages: Arr.map(file.pages, (item) => (item === page ? { ...item, layers } : item)),
    })),
  );
}

const dispatch =
  (command: Command) =>
  (file: DesignFile): DesignFile | undefined => {
    const next = planned(file, command);

    return next && settleEdit(file, next, false);
  };

const patched = (target: LayerId, patch: Patch) =>
  dispatch({ kind: "change", edits: new Map([[target, patch]]) });

const linkRadius = (layerId: LayerId) => (file: DesignFile) => {
  const next = ran(
    changeNumberVariable(file, { kind: "bind", id: radius, layerId, property: "radius" }),
  );

  return next && settleEdit(file, next, false);
};

const linkFill = (layerId: LayerId) => (file: DesignFile) => {
  const next = ran(changeColorToken(file, { kind: "bind", id: brand, layerId }));

  return next && settleEdit(file, next, false);
};

const boxOf = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

/** Two components, one inside the other, with a variant, a slot, a variable and a color token. */
function startFile(): DesignFile {
  const layers: Layer[] = [
    newLayer(id("badge"), "Frame", boxOf(0, 0, 60, 20)),
    { ...newLayer(id("dot"), "Rectangle", boxOf(4, 4, 12, 12), id("badge")), radius: 4 },
    { ...newLayer(id("count"), "Text", boxOf(20, 2, 30, 16), id("badge")), text: "1" },
    newLayer(id("card"), "Frame", boxOf(0, 100, 200, 120)),
    {
      ...newLayer(id("picture"), "Rectangle", boxOf(8, 8, 60, 60), id("card")),
      pins: { horizontal: "scale", vertical: "start" },
    },
    newLayer(id("body"), "Frame", boxOf(80, 8, 110, 60), id("card")),
    { ...newLayer(id("words"), "Text", boxOf(4, 4, 80, 20), id("body")), text: "Words" },
    newLayer(id("foot"), "Frame", boxOf(80, 80, 110, 30), id("card")),
    newLayer(id("board"), "Frame", boxOf(300, 0, 800, 600)),
    newLayer(id("night"), "Frame", boxOf(1200, 0, 400, 400)),
    {
      ...newLayer(id("stack"), "Frame", boxOf(300, 700, 300, 400)),
      layout: { direction: "column", gap: 8, padding: 8, align: "start", justify: "start" },
    },
    newLayer(id("plain"), "Rectangle", boxOf(20, 20, 40, 40), id("board")),
    newLayer(id("loose"), "Ellipse", boxOf(1700, 0, 40, 40)),
  ];

  const place = (name: string, source: string, parent: string | null, x: number) =>
    component({
      kind: "instantiate",
      id: id(name),
      source: id(source),
      parent: parent === null ? null : id(parent),
      x,
      y: 200,
    });

  const steps: readonly Action["run"][] = [
    component({ kind: "promote", id: id("badge") }),
    component({ kind: "promote", id: id("card") }),
    component({ kind: "setContentSlot", id: id("body"), name: "children" }),
    component({ kind: "setContentSlot", id: id("foot"), name: "footer" }),
    place("inner", "badge", "card", 8),
    component({
      kind: "variant",
      id: id("wide"),
      source: id("card"),
      axis: "Size",
      option: "Wide",
      defaultValue: "Regular",
    }),
    place("one", "card", "board", 20),
    place("two", "card", "night", 20),
    place("three", "card", "stack", 0),
    place("four", "badge", null, 1800),
    place("five", "badge", "board", 400),
    (file) => ran(changeTheme(file, { kind: "create", id: dark, name: "Dark" })),
    (file) => ran(changeTheme(file, { kind: "frame", frameId: id("night"), mode: dark })),
    (file) =>
      ran(changeNumberVariable(file, { kind: "define", id: radius, name: "Radius", value: 4 })),
    (file) =>
      ran(changeColorToken(file, { kind: "define", id: brand, name: "Brand", value: "#2563eb" })),
    linkRadius(id("dot")),
    linkFill(id("picture")),
    patched(id("three"), { widthSizing: relativeSizing(50) }),
    (file) =>
      settleEdit(
        file,
        { ...file, pages: [...file.pages, { id: secondPage, name: "Second", layers: [] }] },
        false,
      ),
  ];

  return steps.reduce(
    (file, step, index) => {
      const next = step(file);

      if (next === undefined) throw new Error("Step " + String(index) + " of the start failed");

      return next;
    },
    fromSheet({ version: 1, name: "Settled instances", layers }),
  );
}

const onPage = (layer: Layer): Layer => ({ ...layer, parent: null, pins: null });

function moveToOtherPage(file: DesignFile, root: LayerId): DesignFile {
  const branch = new Set([root]);

  for (const layer of layersOf(file))
    if (layer.parent !== null && branch.has(layer.parent)) branch.add(layer.id);

  const from = file.pages.find((page) => page.layers.some((layer) => layer.id === root));

  const moved = layersOf(file)
    .filter((layer) => branch.has(layer.id))
    .map((layer) => (layer.id === root ? onPage(layer) : layer));

  const pages = Arr.map(file.pages, (page) => {
    if (page === from)
      return { ...page, layers: page.layers.filter((layer) => !branch.has(layer.id)) };

    return page === file.pages.find((item) => item !== from)
      ? { ...page, layers: [...page.layers, ...moved] }
      : page;
  });

  return settleEdit(file, { ...file, pages }, false);
}

const tokenValueFor = (random: Random) => ["#dc2626", "#16a34a", "#2563eb"][random.below(3)];

/** One random edit that a person could make. */
function randomAction(file: DesignFile, random: Random, name: string): Action | undefined {
  const layers = activePage(file).layers;
  const all = layersOf(file);
  const owners = new Set(layers.filter(isMain).map((layer) => layer.id));

  for (const layer of layers)
    if (layer.parent !== null && owners.has(layer.parent)) owners.add(layer.id);

  const ofMain = (layer: Layer) => owners.has(layer.id) && !isMain(layer) && !isPart(layer);
  const plain = (layer: Layer) => !owners.has(layer.id) && !isPart(layer) && !isInstance(layer);

  const target = random.pick(
    layers.filter(random.pick([plain, isInstance, isPart, ofMain, isMain]) ?? plain),
  );

  const frame = random.pick(
    layers.filter(
      (layer) => layer.kind === "Frame" && (!isPart(layer) || layer.contentSlot !== undefined),
    ),
  );

  const instance = random.pick(all.filter(isInstance));
  const x = random.below(120);
  const placement = { x, y: 10, rotation: 0 };
  const added = id(name);

  switch (random.below(22)) {
    case 0:
    case 1:
    case 2:
      return target && { name: "nudge", run: patched(target.id, { x: target.x + 1 }) };
    case 3:
      return (
        target && {
          name: "resize",
          run: patched(
            target.id,
            random.chance(0.3) ? { widthSizing: relativeSizing(20 + x / 2) } : { width: 20 + x },
          ),
        }
      );
    case 4:
      return (
        target && { name: "paint", run: patched(target.id, { fill: tokenValueFor(random) ?? "" }) }
      );
    case 5: {
      const words = random.pick(layers.filter((layer) => layer.kind === "Text"));

      return words && { name: "type", run: patched(words.id, { text: "Text " + String(x) }) };
    }

    case 6: {
      const box = { x, y: 5, width: 20, height: 20 };
      const layer = newLayer(added, "Rectangle", box, frame?.id ?? null);

      return { name: "add", run: dispatch({ kind: "add", layers: [layer] }) };
    }

    case 7:
      return (
        target && { name: "delete", run: dispatch({ kind: "remove", ids: new Set([target.id]) }) }
      );
    case 8:
    case 9:
      return (
        target && {
          name: "move into another frame",
          run: dispatch({
            kind: "reparent",
            parent: random.chance(0.3) ? null : (frame?.id ?? null),
            placements: new Map([[target.id, placement]]),
          }),
        }
      );
    case 10: {
      const sibling = random.pick(layers.filter((layer) => layer.parent === target?.parent));

      return (
        target &&
        sibling && {
          name: "reorder",
          run: dispatch({ kind: "insert", id: target.id, before: sibling.id }),
        }
      );
    }

    case 11: {
      const root = random.pick(layers.filter((layer) => layer.parent === null));

      return (
        root && {
          name: "move to the other page",
          run: (from) => moveToOtherPage(from, root.id),
        }
      );
    }

    case 12: {
      const page = random.pick(file.pages);

      return (
        page && {
          name: "open a page",
          run: (from) => changePage(from, { kind: "select", id: page.id }),
        }
      );
    }

    case 13: {
      const choice = random.pick(
        all.filter((layer) => (layer.componentId ?? layer.variantOf) === instance?.instanceOf),
      );

      return (
        instance &&
        choice && {
          name: "switch variant",
          run: component({ kind: "switch", id: instance.id, frame: choice.id }),
        }
      );
    }

    case 14:
      return instance && { name: "reset", run: component({ kind: "reset", id: instance.id }) };
    case 15: {
      const source = random.pick(all.filter(isMain));
      const at = { parent: frame?.id ?? null, x, y: 5 };

      return (
        source && {
          name: "instantiate",
          run: component({ kind: "instantiate", id: added, source: source.id, ...at }),
        }
      );
    }

    case 16: {
      const slot = random.pick(
        all.filter((layer) => isPart(layer) && layer.contentSlot !== undefined),
      );

      const byId = new Map(all.map((layer) => [layer.id, layer]));
      let owner = slot;

      while (owner !== undefined && !isInstance(owner))
        owner = owner.parent === null ? undefined : byId.get(owner.parent);

      return (
        slot &&
        owner && {
          name: "clear or reset a slot",
          run: component({
            kind: random.chance(0.6) ? "clearContentSlot" : "resetContentSlots",
            id: owner.id,
            slotLayerId: slot.id,
          }),
        }
      );
    }

    case 17:
      if (random.chance(0.8)) return undefined;

      return instance && { name: "detach", run: component({ kind: "detach", id: instance.id }) };
    case 18: {
      const inDark = random.chance(0.5) ? { modeId: dark } : {};

      return {
        name: "change the variable",
        run: (from) =>
          ran(changeNumberVariable(from, { kind: "edit", id: radius, value: x, ...inDark })),
      };
    }

    case 19: {
      const box = random.pick(layers.filter((layer) => layer.kind === "Rectangle"));

      return box && { name: "link a radius", run: linkRadius(box.id) };
    }

    case 20: {
      const value = tokenValueFor(random) ?? "";
      const inDark = random.chance(0.5) ? { modeId: dark } : {};

      if (target === undefined || random.chance(0.5))
        return {
          name: "change the color",
          run: (from) => ran(changeColorToken(from, { kind: "edit", id: brand, value, ...inDark })),
        };

      return { name: "link a fill", run: linkFill(target.id) };
    }

    default: {
      const mode = random.pick([dark, null, "inherit"] as const) ?? null;
      const onDocument = frame === undefined || random.chance(0.3) || mode === "inherit";

      return {
        name: "change a theme mode",
        run: (from) =>
          ran(
            changeTheme(
              from,
              onDocument
                ? { kind: "document", mode: mode === "inherit" ? null : mode }
                : { kind: "frame", frameId: frame.id, mode },
            ),
          ),
      };
    }
  }
}

const opIds = (client: string) => {
  let seq = 0;

  return () => {
    seq += 1;

    return { clientId: ClientId.make(client), seq: OperationSeq.make(seq) };
  };
};

const sameOpId = { clientId: ClientId.make("same"), seq: OperationSeq.make(1) };

const seeds = [1, 2, 3, 4, 5];

describe("random edits around instances", () => {
  it.each(seeds)("settle a known file like one that nothing is known about, run %i", (seed) => {
    const done = new Set<string>();
    const random = randomFrom(seed);
    let past: readonly DesignFile[] = [];
    let future: readonly DesignFile[] = [];
    let file = startFile();

    for (let step = 0; step < 60; step += 1) {
      const back = random.chance(0.2);
      const [from, to] = back ? [past, future] : [future, past];
      const stored = back || random.chance(0.1) ? from.at(-1) : undefined;

      if (stored !== undefined) {
        if (back) [past, future] = [from.slice(0, -1), [...to, file]];
        else [past, future] = [[...to, file], from.slice(0, -1)];
        file = stored;
        done.add(back ? "undo" : "redo");
        continue;
      }

      const action = randomAction(file, random, "new-" + String(step));

      if (action === undefined) continue;
      const at = "seed " + String(seed) + ", step " + String(step) + ", " + action.name;
      const copy = structuredClone(file);
      const next = action.run(file);
      const expected = action.run(copy);
      assert.deepStrictEqual(next, expected, at);

      if (next === undefined || next === file) continue;
      assert.isTrue(isDesign(next), at + ": valid");
      const base = designToReplica(file);

      assert.deepStrictEqual(
        diffReplica(base, next, sameOpId),
        diffReplica(designToReplica(copy), expected ?? next, sameOpId),
        at + ": patch",
      );
      done.add(action.name);
      past = [...past, file];
      future = [];
      file = next;
    }

    assert.isAtLeast(done.size, 12, [...done].join(", "));
  });

  it.each(seeds)("settle a known room like one that nothing is known about, run %i", (seed) => {
    let undone = 0;
    const random = randomFrom(seed);
    let server: Replica = designToReplica(startFile());

    const people = ["ana", "ben"].map((name) => {
      const undo: (readonly RegisterDelta[])[] = [];

      return { name, nextId: opIds(name), undo };
    });

    for (let round = 0; round < 15; round += 1) {
      const confirmed = server;

      // Both edit the same room before either one hears of the other.
      const patches = people.flatMap((person) => {
        const design = normalizeReplica(confirmed);
        const last = random.chance(0.25) ? person.undo.pop() : undefined;

        if (last !== undefined) {
          undone += 1;

          return [buildUndoPatch(confirmed, last, person.nextId()).patch];
        }

        const name = [person.name, round].join("-");
        const next = randomAction(design, random, name)?.run(design);

        if (next === undefined || next === design) return [];
        const patch = diffReplica(confirmed, next, person.nextId());
        const cold = structuredClone([confirmed, next] as const);
        assert.deepStrictEqual(diffReplica(cold[0], cold[1], patch.opId), patch);
        person.undo.push(captureUndoEntry(confirmed, patch));

        return [patch];
      });

      for (const patch of patches) {
        server = applyPatch(server, patch);

        assert.deepStrictEqual(
          normalizeReplica(server),
          normalizeReplica(structuredClone(server)),
          "seed " + String(seed) + ", round " + String(round),
        );
      }
    }

    assert.isAtLeast(undone, 1);
  });
});

describe("an edit next to settled instances", () => {
  const nudge = { kind: "change", edits: new Map([[id("plain"), { x: 21 }]]) } as const;

  it("of a plain layer leaves every layer of an instance the same object", () => {
    const file = startFile();
    const next = dispatch(nudge)(file);
    assert.isDefined(next);
    assert.isAtLeast(instanceLayers(file).length, 20);
    assert.isTrue(
      instanceLayers(next).every((layer, index) => layer === instanceLayers(file)[index]),
    );
  });

  it("leaves them the same objects in a room, also with a variable and a theme mode", () => {
    const file = startFile();
    const room = designToReplica(file);
    const shown = normalizeReplica(room);
    const next = dispatch(nudge)(shown);
    assert.isDefined(next);
    const after = normalizeReplica(applyPatch(room, diffReplica(room, next, sameOpId)));
    assert.strictEqual(layersOf(after).find((layer) => layer.id === id("plain"))?.x, 21);
    assert.isTrue(
      instanceLayers(after).every((layer, index) => layer === instanceLayers(shown)[index]),
    );
  });

  it("does not bring back an earlier state of a slot whose content is gone", () => {
    const file = startFile();
    const slot = layersOf(file).find((layer) => layer.id === id("one/foot"));
    assert.isDefined(slot);
    const own = newLayer(id("own"), "Rectangle", boxOf(0, 0, 10, 10), slot.id);
    const filled = dispatch({ kind: "add", layers: [own] })(file);
    assert.isDefined(filled);
    const emptied = dispatch({ kind: "remove", ids: new Set([own.id]) })(filled);
    assert.isDefined(emptied);
    const left = layersOf(emptied).find((layer) => layer.id === slot.id);
    assert.isUndefined(slot.contentSlotCleared);
    assert.isTrue(left?.contentSlotCleared);
  });

  it("shows the same in a preview as after the edit", () => {
    const file = startFile();
    const instance = { kind: "change", edits: new Map([[id("one"), { width: 260 }]]) } as const;
    const edited = planned(file, instance);
    assert.isDefined(edited);
    const { layers } = activePage(edited);
    const preview = previewSheet(file, { version: 1, name: file.name, layers });
    assert.deepStrictEqual(preview.layers, activePage(settleEdit(file, edited, false)).layers);
  });
});
