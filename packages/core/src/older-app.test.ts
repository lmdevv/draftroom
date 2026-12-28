import { assert, describe, it } from "@effect/vitest";
import {
  applyPatch,
  canReadPatch,
  ClientId,
  ColorTokenId,
  defaultShaderFill,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  isShaderFill,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  patchForOlderApp,
  patchFromOlderApp,
  replicaForOlderApp,
  RoomVersion,
  itemStylesVersion,
  settleEdit,
  shaderLinkVersion,
  withShaderColorToken,
  type DesignFile,
  type Layer,
  type PatchOp,
  type Replica,
  type ShaderFill,
  type SyncPatch,
} from "./index.ts";

const ink = ColorTokenId.make("ink");

const card = LayerId.make("card");

const stacked = LayerId.make("stacked");

const older = RoomVersion.make(shaderLinkVersion - 1);

const linked = withShaderColorToken(
  { ...defaultShaderFill("mesh-gradient"), colors: ["#0000ff80", "#ffffff"], speed: 20 },
  "colors.0",
  ink,
);

const paper: ShaderFill = {
  ...defaultShaderFill("paper-texture"),
  params: { ...defaultShaderFill("paper-texture").params, angle: -90 },
};

const box = { x: 0, y: 0, width: 200, height: 120 };

const empty = fromSheet({ version: 1, name: "Mixed versions", layers: [] });

const design: DesignFile = {
  ...empty,
  pages: [
    {
      ...empty.pages[0],
      layers: [
        { ...newLayer(card, "Rectangle", box), fill: linked },
        {
          ...newLayer(stacked, "Rectangle", box),
          fill: paper,
          fillStack: { above: [{ fill: linked, fillEnabled: true, fillOpacity: 1 }], below: [] },
        },
      ],
    },
  ],
  colorTokens: [{ id: ink, name: "Ink", value: "#0000ff" }],
};

const paint = (fill: ShaderFill) => ({ fill, fillEnabled: true, fillOpacity: 1 });

const opId = (seq: number) => ({ clientId: ClientId.make("person"), seq: OperationSeq.make(seq) });

/** Everything an older app would refuse to read. */
const unreadable = (value: Replica | SyncPatch) =>
  /"colors\.0"|"speed":(20|-)|"angle":-/.test(JSON.stringify(value));

function editCard(
  room: Replica,
  change: (layer: Layer) => Layer,
  seq = 1,
  id: LayerId = card,
): SyncPatch {
  const before = normalizeReplica(room);
  const [page, ...rest] = before.pages;
  const layers = page.layers.map((layer) => (layer.id === id ? change(layer) : layer));
  const after = settleEdit(before, { ...before, pages: [{ ...page, layers }, ...rest] }, false);

  return diffReplica(room, after, opId(seq));
}

const editShader = (room: Replica, change: (fill: ShaderFill) => ShaderFill, seq = 1) =>
  editCard(
    room,
    (layer) => (isShaderFill(layer.fill) ? { ...layer, fill: change(layer.fill) } : layer),
    seq,
  );

function shaderOf(room: Replica): ShaderFill {
  const layer = normalizeReplica(room).pages[0].layers.find(({ id }) => id === card);
  assert.isTrue(layer !== undefined && isShaderFill(layer.fill));

  return layer !== undefined && isShaderFill(layer.fill) ? layer.fill : linked;
}

const recolor = (room: Replica, value: string, seq = 1): SyncPatch => ({
  opId: opId(seq),
  ops: [{ op: "colorToken.value", id: ink, value }],
});

describe("a room with linked shader colors and an older app", () => {
  const room = designToReplica(design);

  it("shows the older app a document it can read", () => {
    assert.isTrue(unreadable(room));
    const shown = replicaForOlderApp(room);
    assert.isFalse(unreadable(shown));
    assert.isTrue(isDesign(normalizeReplica(shown)));
    assert.deepEqual(shaderOf(shown).colors, ["#0000ff80", "#ffffff"]);
    assert.strictEqual(shaderOf(shown).speed, 4);
    const second = shown.layers[stacked]?.fields.fill;
    assert.isTrue(second !== undefined && isShaderFill(second) && second.params.angle === 270);
  });

  it("gives back the same document when there is nothing newer in it", () => {
    const plain = designToReplica(
      fromSheet({ version: 1, name: "Plain", layers: [newLayer(card, "Rectangle", box)] }),
    );

    assert.strictEqual(replicaForOlderApp(plain), plain);
    const patch: SyncPatch = { opId: opId(1), ops: [{ op: "doc.name", value: "Next" }] };
    const change = { before: plain, after: applyPatch(plain, patch) };
    assert.strictEqual(patchForOlderApp(patch, change), patch);
    assert.isTrue(canReadPatch(older, patch, () => room));
  });

  it("keeps the older app's copy in step with edits and token changes", () => {
    let current = room;
    let copy = replicaForOlderApp(room);

    const steps = [
      (state: Replica) => recolor(state, "#ff0000", 1),
      (state: Replica) =>
        editShader(state, (fill) => ({ ...fill, params: { ...fill.params, swirl: 0.7 } }), 2),
      () => ({
        opId: opId(3),
        ops: [{ op: "colorToken.alive", id: ink, value: false }] as const,
      }),
      (state: Replica) => editShader(state, (fill) => ({ ...fill, speed: -3 }), 4),
    ];

    for (const step of steps) {
      const patch = step(current);
      const after = applyPatch(current, patch);
      const sent = patchForOlderApp(patch, { before: current, after });
      assert.isFalse(unreadable(sent));
      copy = applyPatch(copy, sent);
      current = after;
      assert.deepEqual(normalizeReplica(copy), normalizeReplica(replicaForOlderApp(current)));
    }

    assert.deepEqual(shaderOf(copy).colors, ["#ff000080", "#ffffff"]);
    assert.strictEqual(shaderOf(copy).params.swirl, 0.7);
  });

  it("keeps the links and values that an edit from the older app left alone", () => {
    const copy = replicaForOlderApp(room);

    const swirl = editShader(copy, (fill) => ({
      ...fill,
      params: { ...fill.params, swirl: 0.7 },
    }));

    assert.isFalse(unreadable(swirl));
    const edited = applyPatch(room, patchFromOlderApp(swirl, room));
    assert.strictEqual(shaderOf(edited).params.swirl, 0.7);
    assert.strictEqual(shaderOf(edited).speed, 20);
    assert.deepEqual(shaderOf(edited).colorTokens, { "colors.0": ink });

    const recolored = editShader(copy, (fill) => ({
      ...fill,
      speed: 2,
      colors: ["#00ff00", "#ffffff"],
    }));

    const changed = applyPatch(room, patchFromOlderApp(recolored, room));
    assert.strictEqual(shaderOf(changed).speed, 2);
    assert.deepEqual(shaderOf(changed).colors, ["#00ff00", "#ffffff"]);
    assert.isUndefined(shaderOf(changed).colorTokens);
  });

  it("keeps the link when the older app edits right after a token change", () => {
    const red = applyPatch(room, recolor(room, "#ff0000"));
    const copy = replicaForOlderApp(red);
    const grain = editShader(copy, (fill) => ({ ...fill, scale: 2 }), 2);
    const edited = applyPatch(red, patchFromOlderApp(grain, red));
    assert.deepEqual(shaderOf(edited).colorTokens, { "colors.0": ink });
    assert.deepEqual(shaderOf(edited).colors, ["#ff000080", "#ffffff"]);
    assert.strictEqual(shaderOf(edited).scale, 2);
  });

  /** The linked color of each fill of the layer with several fills, front first. */
  const stackLinks = (state: Replica) => {
    const layer = normalizeReplica(state).pages[0].layers.find(({ id }) => id === stacked);
    const { above = [], below = [] } = layer?.fillStack ?? {};
    const fills = [...above, ...below].map(({ fill }) => fill);

    return fills.map((fill) => (isShaderFill(fill) ? [fill.colors?.[0], fill.colorTokens] : fill));
  };

  const slow = { ...linked, speed: 2 };

  const several = applyPatch(
    room,
    editCard(
      room,
      (layer) => ({ ...layer, fillStack: { above: [paint(linked)], below: [paint(slow)] } }),
      1,
      stacked,
    ),
  );

  it("recolors several linked fills one by one, so they keep their names", () => {
    const patch = recolor(several, "#ff0000", 2);
    const after = applyPatch(several, patch);
    const sent = patchForOlderApp(patch, { before: several, after });
    const layerOps = sent.ops.filter(({ op }) => op.startsWith("layer."));
    assert.isTrue(layerOps.every(({ op }) => op === "layer.set" || op === "layer.fill.set"));
    assert.isAtLeast(layerOps.length, 3);
    const copy = applyPatch(replicaForOlderApp(several), sent);
    assert.deepEqual(copy.layers[stacked]?.fills, after.layers[stacked]?.fills);
    assert.deepEqual(normalizeReplica(copy), normalizeReplica(replicaForOlderApp(after)));
  });

  it("keeps links when the older app replaces a whole list of fills", () => {
    const copy = replicaForOlderApp(several);

    const patch = editCard(
      copy,
      (layer) => ({
        ...layer,
        fill: "#123456",
        fillStack: {
          above: layer.fillStack?.below ?? [],
          below: [...(layer.fillStack?.above ?? []), { ...paint(slow), fill: "#abcdef" }],
        },
      }),
      2,
      stacked,
    );

    assert.isTrue(patch.ops.some(({ op }) => op === "layer.fill.replace"));
    const edited = applyPatch(several, patchFromOlderApp(patch, several));

    assert.deepEqual(stackLinks(edited), [
      ["#0000ff80", { "colors.0": ink }],
      ["#0000ff80", { "colors.0": ink }],
      "#abcdef",
    ]);
  });

  it("knows which side can read a patch", () => {
    const link = editShader(room, (fill) => ({ ...fill, scale: 2 }));
    assert.isFalse(canReadPatch(older, link, () => room));
    assert.isTrue(canReadPatch(shaderLinkVersion, link, () => room));
    assert.isTrue(canReadPatch(older, recolor(room, "#ff0000"), () => room));
  });

  it("knows which placement styles an app before version 5 refuses", () => {
    const before = RoomVersion.make(itemStylesVersion - 1);

    const ops: readonly PatchOp[] = [
      { op: "layer.style.set", id: card, property: "margin-left", value: "4px" },
      { op: "layer.style.set", id: card, property: "flex-grow", value: null },
      { op: "layer.style.off", id: card, property: "z-index", value: true },
      { op: "layer.set", id: card, set: { field: "otherStyles", value: { order: "1" } } },
      {
        op: "layer.override.set",
        id: card,
        slot: stacked,
        set: { field: "otherStyles", value: { otherStyles: { translate: "1px 2px" } } },
      },
    ];

    for (const op of ops) {
      const patch: SyncPatch = { opId: opId(1), ops: [op] };
      assert.isFalse(
        canReadPatch(before, patch, () => null),
        op.op,
      );
      assert.isTrue(
        canReadPatch(itemStylesVersion, patch, () => null),
        op.op,
      );
    }

    // Properties from before keep reaching everyone.
    assert.isTrue(
      canReadPatch(
        before,
        {
          opId: opId(1),
          ops: [{ op: "layer.style.set", id: card, property: "cursor", value: "pointer" }],
        },
        () => null,
      ),
    );
  });
});
