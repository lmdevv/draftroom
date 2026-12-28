import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Struct } from "effect";
import {
  applyPatch,
  buildUndoPatch,
  canonicalJson,
  captureUndoEntry,
  ClientId,
  commit,
  designToReplica,
  diffReplica,
  drawnLayer,
  explicitPatch,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  ServerSeq,
  settleEdit,
  svgGroupIds,
  type Command,
  type DesignFile,
  type Layer,
  type Patch,
} from "./index.ts";
import { randomFrom, type Random } from "./random-layers.ts";

/** Every style that a group can have, and that nobody but a person may clear. */
const styleFields = [
  "fill",
  "fillEnabled",
  "fillOpacity",
  "border",
  "outline",
  "shadows",
  "radius",
  "drawing",
] as const;

const stylesOf = (layer: Layer) => Struct.pick(layer, [...styleFields]);

const looks: readonly Patch[] = [
  { fillEnabled: true, fill: "#ffeecc", fillOpacity: 0.8 },
  { border: { width: 4, color: "#cc3300", placement: "outside", enabled: true } },
  { border: { width: 6, color: "#3300cc", placement: "inside", enabled: false } },
  { outline: { width: 2, color: "#0000ff", offset: 3, enabled: true } },
  { radius: 12 },
  {
    shadows: [
      {
        x: 0,
        y: 8,
        blur: 12,
        spread: 0,
        color: "#111111",
        opacity: 0.4,
        inset: false,
        visible: true,
      },
    ],
  },
];

const box = { x: 4, y: 6, width: 40, height: 30 };

function path(id: LayerId, parent: LayerId | null): Layer {
  return {
    ...newLayer(id, "Path", box, parent),
    path: {
      width: 40,
      height: 30,
      closed: true,
      nodes: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 20, y: 30 },
      ],
    },
  };
}

const group = (id: LayerId, parent: LayerId | null, overflow: "hidden" | "visible"): Layer => ({
  ...newLayer(id, "Frame", { x: 10, y: 20, width: 120, height: 80 }, parent),
  group: true,
  overflow,
});

function startDesign(): DesignFile {
  const [icon, inner, card, plain] = ["icon", "inner", "card", "plain"].map((name) =>
    LayerId.make(name),
  );

  assert(icon !== undefined && inner !== undefined && card !== undefined && plain !== undefined);
  const base = fromSheet({ version: 1, name: "Random SVGs", layers: [] });

  const layers: readonly Layer[] = [
    { ...group(icon, null, "hidden"), ...looks[0], ...looks[1], radius: 8 },
    path(LayerId.make("a"), icon),
    { ...group(inner, icon, "visible"), ...looks[0], ...looks[3], drawing: false },
    path(LayerId.make("b"), inner),
    newLayer(card, "Frame", { x: 200, y: 0, width: 200, height: 200 }),
    group(plain, card, "visible"),
    newLayer(LayerId.make("tile"), "Rectangle", box, plain),
  ];

  return { ...base, pages: [{ ...base.pages[0], layers }] };
}

/** The rule in the slowest and plainest words, to check the quick one. */
function isSvg(layers: readonly Layer[], id: LayerId): boolean {
  const inside = (parent: LayerId): readonly Layer[] =>
    layers
      .filter((layer) => layer.parent === parent)
      .flatMap((layer) => (layer.group === true ? inside(layer.id) : [layer]));

  const all = inside(id);

  return all.length > 0 && all.every(({ kind }) => kind === "Path");
}

function randomCommand(random: Random, layers: readonly Layer[], made: LayerId): Command {
  const groups = layers.filter((layer) => layer.group === true);
  const target = random.pick(groups);
  const layer = random.pick(layers);
  const parent = random.pick(layers.filter(({ kind }) => kind === "Frame"))?.id ?? null;

  if (target === undefined || layer === undefined)
    return { kind: "add", layers: [group(made, null, "hidden")] };

  switch (random.below(8)) {
    case 0:
      return { kind: "add", layers: [newLayer(made, "Rectangle", box, target.id)] };
    case 1:
      return { kind: "add", layers: [path(made, target.id)] };
    case 2:
      return { kind: "add", layers: [group(made, target.id, "hidden")] };
    case 3:
      return { kind: "remove", ids: new Set([layer.id]) };
    case 4:
      return {
        kind: "reparent",
        parent,
        placements: new Map([[layer.id, { x: random.below(90), y: 5, rotation: 0 }]]),
      };
    case 5:
      return { kind: "change", edits: new Map([[layer.id, { x: random.below(90) }]]) };
    default:
      return { kind: "change", edits: new Map([[target.id, random.pick(looks) ?? {}]]) };
  }
}

/** A file may mix branches in its flat list, which a room does not. The order in a parent counts. */
function byBranch(layers: readonly Layer[], parent: LayerId | null = null): readonly Layer[] {
  return layers.flatMap((layer) =>
    layer.parent === parent ? [layer].concat(byBranch(layers, layer.id)) : [],
  );
}

function assertSame(shown: DesignFile, expected: DesignFile, at: string) {
  const [a, b] = [shown, expected].map((file) => byBranch(file.pages[0].layers));
  assert(a !== undefined && b !== undefined);
  assert.strictEqual(a.map(({ id }) => id).join(), b.map(({ id }) => id).join(), at);

  assert.strictEqual(a.map(canonicalJson).join("\n"), b.map(canonicalJson).join("\n"), at);
}

function runRoom(seed: number) {
  const random = randomFrom(seed * 6151);
  const start = startDesign();
  let room = designToReplica(start);
  let local = start;
  let seq = 0;
  let hidden = 0;
  let returned = 0;

  const opId = () => {
    seq += 1;

    return {
      clientId: ClientId.make(random.chance(0.5) ? "ana" : "ben"),
      seq: OperationSeq.make(seq),
    };
  };

  for (let step = 0; step < 40; step += 1) {
    const at = "seed " + String(seed) + " step " + String(step);
    const [page] = local.pages;
    const command = randomCommand(random, page.layers, LayerId.make("new-" + String(step)));

    const sheet = Option.getOrUndefined(
      Effect.runSync(
        Effect.option(commit({ version: 1, name: local.name, layers: page.layers }, command)),
      ),
    );

    if (sheet === undefined || sheet.layers === page.layers) continue;

    const next = settleEdit(local, { ...local, pages: [{ ...page, layers: sheet.layers }] }, false);
    const before = room;
    const patch = diffReplica(before, next, opId());
    room = applyPatch(before, patch, ServerSeq.make(seq));
    const shown = normalizeReplica(room);
    assert.isTrue(isDesign(shown), at);
    assertSame(shown, next, at);
    assertSame(
      normalizeReplica(applyPatch(before, explicitPatch(before, patch), ServerSeq.make(seq))),
      next,
      at,
    );

    // Undo gives exactly the file from before, and redo the one from after.
    const undo = buildUndoPatch(room, captureUndoEntry(before, patch), opId());
    const undone = applyPatch(room, undo.patch, ServerSeq.make(seq));
    assertSame(normalizeReplica(undone), local, at);
    const redo = buildUndoPatch(undone, undo.inverse, opId());
    room = applyPatch(undone, redo.patch, ServerSeq.make(seq));
    assertSame(normalizeReplica(room), next, at);

    const { layers } = next.pages[0];
    const svgs = svgGroupIds(layers);
    const previous = new Map(page.layers.map((layer) => [layer.id, layer]));
    const previousSvgs = svgGroupIds(page.layers);

    for (const layer of layers) {
      if (layer.group !== true) continue;
      assert.strictEqual(svgs.has(layer.id), isSvg(layers, layer.id), at);
      const drawn = drawnLayer(layer, svgs);

      if (svgs.has(layer.id)) assert.strictEqual(drawn, layer, at);
      else assert.isTrue(drawn.fillEnabled !== true && drawn.shadows === undefined, at);
      const old = previous.get(layer.id);

      if (old === undefined) continue;

      if (previousSvgs.has(layer.id) !== svgs.has(layer.id)) {
        if (svgs.has(layer.id)) returned += 1;
        else hidden += 1;
      }

      // Only an edit of these styles may change them.
      if (command.kind !== "change" || command.edits.get(layer.id) === undefined)
        assert.deepStrictEqual(stylesOf(layer), stylesOf(old), at);
    }

    local = next;
  }

  return { hidden, returned };
}

describe("random edits in and around SVGs", () => {
  it("keep the styles, and show the same in a room, in a local file and after undo", () => {
    const runs = Array.from({ length: 40 }, (_, index) => runRoom(index + 1));
    const total = (key: "hidden" | "returned") => runs.reduce((sum, run) => sum + run[key], 0);

    assert.isAbove(total("hidden"), 40);
    assert.isAbove(total("returned"), 40);
  });
});
