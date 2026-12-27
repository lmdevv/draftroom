import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  changeColorToken,
  changeShaderColor,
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
  isShaderFill,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  patchShaderFill,
  readDesign,
  ServerSeq,
  shaderColors,
  settleEdit,
  ThemeModeId,
  withShaderColorToken,
  writeDesign,
  type DesignFile,
  type Layer,
  type ShaderFill,
} from "./index.ts";
import { setTokenValues } from "./tokens.ts";

const ink = ColorTokenId.make("ink");

const leaf = ColorTokenId.make("leaf");

const dark = ThemeModeId.make("dark");

const mesh = LayerId.make("mesh");

const card = LayerId.make("card");

const copy = LayerId.make("copy");

const board = LayerId.make("board");

const box = { x: 0, y: 0, width: 200, height: 120 };

const plain: ShaderFill = {
  ...defaultShaderFill("mesh-gradient"),
  colors: ["#0000ff80", "#00ff00", "#ffffff"],
};

const linked = withShaderColorToken(plain, "colors.0", ink);

const start: DesignFile = {
  ...fromSheet({
    version: 1,
    name: "Links",
    layers: [
      { ...newLayer(card, "Frame", box), fill: plain },
      { ...newLayer(mesh, "Rectangle", box), fill: plain },
      newLayer(board, "Frame", { x: 0, y: 400, width: 500, height: 300 }),
    ],
  }),
  themeModes: [{ id: dark, name: "Dark" }],
  colorTokens: [
    { id: ink, name: "Ink", value: "#0000ff", overrides: [{ modeId: dark, value: "#ffee00" }] },
    { id: leaf, name: "Leaf", value: "#118811" },
  ],
};

function edit(file: DesignFile, id: LayerId, change: (layer: Layer) => Layer): DesignFile {
  const [page, ...rest] = file.pages;
  const layers = page.layers.map((layer) => (layer.id === id ? change(layer) : layer));

  return settleEdit(file, { ...file, pages: [{ ...page, layers }, ...rest] }, false);
}

const editShader = (file: DesignFile, id: LayerId, change: (fill: ShaderFill) => ShaderFill) =>
  edit(file, id, (layer) =>
    isShaderFill(layer.fill) ? { ...layer, fill: change(layer.fill) } : layer,
  );

const distort = (value: number) => (fill: ShaderFill) => ({
  ...fill,
  params: { ...fill.params, distortion: value },
});

function layerOf(file: DesignFile, id: LayerId): Layer {
  const layer = activePage(file).layers.find((item) => item.id === id);
  assert.isDefined(layer);

  return layer;
}

function shaderOf(file: DesignFile, id: LayerId): ShaderFill {
  const { fill } = layerOf(file, id);
  assert.isTrue(isShaderFill(fill));

  return isShaderFill(fill) ? fill : plain;
}

const token = Effect.fn("test.token")(function* (
  file: DesignFile,
  command: Parameters<typeof changeColorToken>[1],
) {
  return settleEdit(file, yield* changeColorToken(file, command), false);
});

const recolor = (file: DesignFile, value: string, id = ink) =>
  token(file, { kind: "edit", id, name: id, value });

const discard = (file: DesignFile) => token(file, { kind: "delete", id: ink });

const linkedStart = editShader(start, mesh, () => linked);

const opId = (person: string, seq = 1) => ({
  clientId: ClientId.make(person.repeat(8)),
  seq: OperationSeq.make(seq),
});

/** Two people edit the same document at once. Every order of arrival must agree. */
function meet(base: DesignFile, one: DesignFile, two: DesignFile): DesignFile {
  const replica = designToReplica(base);
  const patches = [diffReplica(replica, one, opId("a")), diffReplica(replica, two, opId("b"))];

  const [first, second] = [patches, patches.toReversed()].map((order) =>
    normalizeReplica(
      order.reduce(
        (current, patch, index) => applyPatch(current, patch, ServerSeq.make(index + 1)),
        replica,
      ),
    ),
  );

  assert.isDefined(first);
  assert.deepEqual(first, second);
  assert.isTrue(isDesign(first));

  return first;
}

describe("two people and a linked shader color", () => {
  it.effect("keeps a parameter and a new token color", () =>
    Effect.gen(function* () {
      const merged = shaderOf(
        meet(
          linkedStart,
          yield* recolor(linkedStart, "#ff0000"),
          editShader(linkedStart, mesh, distort(0.3)),
        ),
        mesh,
      );

      assert.strictEqual(merged.params.distortion, 0.3);
      assert.deepEqual(merged.colors, ["#ff000080", "#00ff00", "#ffffff"]);
      assert.deepEqual(merged.colorTokens, { "colors.0": ink });
    }),
  );

  it.effect("keeps a parameter and the last color of a deleted token", () =>
    Effect.gen(function* () {
      const red = yield* recolor(linkedStart, "#ff0000");

      const merged = shaderOf(
        meet(red, yield* discard(red), editShader(red, mesh, distort(0.3))),
        mesh,
      );

      assert.strictEqual(merged.params.distortion, 0.3);
      assert.deepEqual(merged.colors, ["#ff000080", "#00ff00", "#ffffff"]);
      assert.isUndefined(merged.colorTokens);
    }),
  );

  it.effect("sends a token change without the fills that follow it", () =>
    Effect.gen(function* () {
      const paint = { fill: linked, fillEnabled: true, fillOpacity: 1 };
      const calm = { ...linked, speed: 0.5 };

      const stacked = edit(linkedStart, mesh, (layer) => ({
        ...layer,
        fillStack: { above: [paint], below: [{ ...paint, fill: calm }] },
      }));

      const red = yield* recolor(stacked, "#ff0000");
      const patch = diffReplica(designToReplica(stacked), red, opId("a"));
      assert.isTrue(patch.ops.every(({ op }) => op.startsWith("colorToken.")));
      assert.deepEqual(
        normalizeReplica(applyPatch(designToReplica(stacked), patch)).pages,
        red.pages,
      );
    }),
  );

  it.effect("keeps a parameter and a theme switch", () =>
    Effect.gen(function* () {
      const night = settleEdit(
        linkedStart,
        yield* changeTheme(linkedStart, { kind: "document", mode: dark }),
        false,
      );

      const merged = shaderOf(
        meet(linkedStart, night, editShader(linkedStart, mesh, distort(0.3))),
        mesh,
      );

      assert.strictEqual(merged.params.distortion, 0.3);
      assert.deepEqual(merged.colors, ["#ffee0080", "#00ff00", "#ffffff"]);
      assert.deepEqual(merged.colorTokens, { "colors.0": ink });
    }),
  );

  it.effect("accepts a new link while the token changes, goes away or switches mode", () =>
    Effect.gen(function* () {
      const linking = editShader(start, mesh, () => linked);
      const changed = shaderOf(meet(start, yield* recolor(start, "#ff0000"), linking), mesh);
      assert.deepEqual(changed.colors, ["#ff000080", "#00ff00", "#ffffff"]);
      assert.deepEqual(changed.colorTokens, { "colors.0": ink });

      const lost = shaderOf(meet(start, yield* discard(start), linking), mesh);
      assert.deepEqual(lost.colors, plain.colors);
      assert.isUndefined(lost.colorTokens);

      const night = settleEdit(
        start,
        yield* changeTheme(start, { kind: "document", mode: dark }),
        false,
      );

      assert.deepEqual(shaderOf(meet(start, night, linking), mesh).colors, [
        "#ffee0080",
        "#00ff00",
        "#ffffff",
      ]);
    }),
  );

  it.effect("sends only the token when a token changes or is deleted", () =>
    Effect.gen(function* () {
      const replica = designToReplica(linkedStart);

      for (const next of [yield* recolor(linkedStart, "#ff0000"), yield* discard(linkedStart)]) {
        const { ops } = diffReplica(replica, next, opId("a"));
        assert.isTrue(ops.length > 0);
        assert.deepEqual(
          ops.filter((op) => !op.op.startsWith("colorToken.")),
          [],
        );
        const patched = applyPatch(replica, { opId: opId("a"), ops }, ServerSeq.make(1));
        assert.deepEqual(shaderOf(normalizeReplica(patched), mesh), shaderOf(next, mesh));
        // Later edits compare with what the room shows, so nothing is left to send.
        assert.deepEqual(diffReplica(patched, normalizeReplica(patched), opId("a", 2)).ops, []);
      }
    }),
  );

  it.effect("links the color again when the deletion is undone", () =>
    Effect.gen(function* () {
      const replica = designToReplica(linkedStart);
      const deletion = diffReplica(replica, yield* discard(linkedStart), opId("a"));
      const entry = captureUndoEntry(replica, deletion);
      const deleted = applyPatch(replica, deletion, ServerSeq.make(1));
      const { patch } = buildUndoPatch(deleted, entry, opId("a", 2));
      const restored = normalizeReplica(applyPatch(deleted, patch, ServerSeq.make(2)));
      assert.deepEqual(shaderOf(restored, mesh), shaderOf(linkedStart, mesh));
    }),
  );

  it.effect("follows the token in a shader that is an extra fill", () =>
    Effect.gen(function* () {
      const base = edit(start, mesh, (layer) => ({
        ...layer,
        fill: "#333333",
        fillStack: { above: [{ fill: linked, fillEnabled: true, fillOpacity: 1 }], below: [] },
      }));

      const slower = edit(base, mesh, (layer) => ({
        ...layer,
        fillStack: {
          above: [{ fill: distort(0.3)(linked), fillEnabled: true, fillOpacity: 1 }],
          below: [],
        },
      }));

      const merged = layerOf(meet(base, yield* recolor(base, "#ff0000"), slower), mesh);
      const row = merged.fillStack?.above[0]?.fill;
      assert.isTrue(row !== undefined && isShaderFill(row));

      if (row !== undefined && isShaderFill(row)) {
        assert.strictEqual(row.params.distortion, 0.3);
        assert.strictEqual(row.colors?.[0], "#ff000080");
      }
    }),
  );
});

const withInstance = Effect.gen(function* () {
  let file = editShader(start, card, () => linked);
  file = yield* changeComponent(file, { kind: "promote", id: card });

  return yield* changeComponent(file, {
    kind: "instantiate",
    id: copy,
    source: card,
    parent: board,
    x: 0,
    y: 0,
  });
});

describe("a linked shader color on a component instance", () => {
  it.effect("follows the main component after a theme switch around the instance", () =>
    Effect.gen(function* () {
      let file = yield* withInstance;
      file = settleEdit(
        file,
        yield* changeTheme(file, { kind: "frame", frameId: board, mode: dark }),
        false,
      );
      assert.strictEqual(shaderOf(file, copy).colors?.[0], "#ffee0080");
      assert.isUndefined(layerOf(file, copy).overrides);
      file = editShader(file, card, distort(0.2));
      assert.strictEqual(shaderOf(file, copy).params.distortion, 0.2);
      assert.strictEqual(shaderOf(file, copy).colors?.[0], "#ffee0080");
      assert.isUndefined(layerOf(file, copy).overrides);
      const shared = normalizeReplica(designToReplica(file));
      assert.deepEqual(layerOf(shared, copy), layerOf(file, copy));
    }),
  );

  it.effect("keeps the latest color of a deleted token in an override", () =>
    Effect.gen(function* () {
      let file = editShader(yield* withInstance, copy, distort(0.4));
      assert.isDefined(layerOf(file, copy).overrides?.[card]?.fill);
      file = yield* recolor(file, "#ff00ff");
      file = yield* discard(file);
      const { fill } = layerOf(file, copy).overrides?.[card]?.fill ?? {};
      assert.isTrue(fill !== undefined && isShaderFill(fill) && fill.colorTokens === undefined);
      assert.strictEqual(shaderOf(file, copy).colors?.[0], "#ff00ff80");
      const saved = yield* readDesign(yield* writeDesign(file));
      const shared = normalizeReplica(designToReplica(saved));
      assert.deepEqual(layerOf(shared, copy), layerOf(file, copy));
    }),
  );

  it.effect("keeps an override edit while someone changes or deletes the token", () =>
    Effect.gen(function* () {
      const base = editShader(yield* withInstance, copy, distort(0.4));
      const slower = editShader(base, copy, distort(0.1));
      const red = meet(base, yield* recolor(base, "#ff0000"), slower);
      assert.strictEqual(shaderOf(red, copy).params.distortion, 0.1);
      assert.strictEqual(shaderOf(red, copy).colors?.[0], "#ff000080");
      const lost = meet(base, yield* discard(base), slower);
      assert.strictEqual(shaderOf(lost, copy).params.distortion, 0.1);
      assert.strictEqual(shaderOf(lost, copy).colors?.[0], "#0000ff80");
      assert.isUndefined(shaderOf(lost, copy).colorTokens);
      const { fill } = layerOf(lost, copy).overrides?.[card]?.fill ?? {};
      assert.isTrue(fill !== undefined && isShaderFill(fill) && fill.colorTokens === undefined);
    }),
  );
});

describe("a new color list for a shader", () => {
  const twins: ShaderFill = { ...linked, colors: ["#0000ff", "#0000ff", "#ffffff"] };

  const linksAfter = (colors: readonly string[], fill = twins) =>
    patchShaderFill(fill, { colors })?.colorTokens;

  it("gives up a link when it cannot tell which of two equal colors stayed", () => {
    assert.isUndefined(linksAfter(["#0000ff", "#ffffff"]));
  });

  it("moves a link with its color", () => {
    assert.deepEqual(linksAfter(["#ffffff", "#0000ff", "#0000ff"]), { "colors.1": ink });
    assert.deepEqual(linksAfter(["#00ff00", "#0000ff80"], linked), { "colors.1": ink });
  });

  it("keeps a link when only the opacity changes", () => {
    assert.deepEqual(linksAfter(["#0000ff40", "#0000ff", "#ffffff"]), { "colors.0": ink });

    const glass: ShaderFill = {
      ...defaultShaderFill("neuro-noise"),
      params: { ...defaultShaderFill("neuro-noise").params, colorFront: "#0000ff" },
    };

    const bound = withShaderColorToken(glass, "colorFront", ink);
    assert.deepEqual(patchShaderFill(bound, { params: { colorFront: "#0000ff40" } })?.colorTokens, {
      colorFront: ink,
    });
    assert.isUndefined(patchShaderFill(bound, { params: { colorFront: "#ff0000" } })?.colorTokens);
  });

  it("still drops a link when its color goes away", () => {
    assert.isUndefined(linksAfter(["#00ff00", "#ffffff"], linked));
  });
});

const colorAt = (fill: ShaderFill, slot: string) =>
  shaderColors(fill).find((color) => color.slot === slot);

const recolored = (fill: ShaderFill, slot: string, hex: string, seen = fill) => {
  const target = colorAt(seen, slot);
  assert.isDefined(target);

  return changeShaderColor(fill, target, hex);
};

describe("one color of a shader that can move", () => {
  const listed: ShaderFill = { ...linked, colors: ["#0000ff80", "#00ff00", "#ffffff"] };

  it("keeps the link for a new opacity and drops it for a new color", () => {
    const faded = recolored(listed, "colors.0", "#0000ff33");
    assert.deepEqual(faded?.fill.colorTokens, { "colors.0": ink });
    assert.deepEqual(faded?.target, { slot: "colors.0", color: "#0000ff33", token: ink });
    const red = recolored(listed, "colors.0", "#ff0000");
    assert.isUndefined(red?.fill.colorTokens);
    assert.deepEqual(red?.target, { slot: "colors.0", color: "#ff0000" });
  });

  it("follows its color after others are added, removed or reordered", () => {
    const moved = patchShaderFill(listed, { colors: ["#ffffff", "#0000ff80", "#00ff00"] });
    assert.isDefined(moved);
    const next = recolored(moved, "colors.1", "#123456", listed);
    assert.deepEqual(next?.fill.colors, ["#ffffff", "#0000ff80", "#123456"]);
    assert.deepEqual(next?.fill.colorTokens, { "colors.1": ink });
  });

  it("changes a linked color that has a new token value, and nothing once the color is gone", () => {
    const red = { ...listed, colors: ["#ff000080", "#00ff00", "#ffffff"] };
    assert.deepEqual(recolored(red, "colors.0", "#ff000011", listed)?.fill.colorTokens, {
      "colors.0": ink,
    });
    const shorter = patchShaderFill(listed, { colors: ["#0000ff80", "#ffffff"] });
    assert.isDefined(shorter);
    assert.isUndefined(recolored(shorter, "colors.1", "#123456", listed));
  });
});

describe("changing several color tokens at once", () => {
  const both = editShader(linkedStart, mesh, (fill) =>
    withShaderColorToken(
      { ...fill, colors: ["#0000ff80", "#118811", "#ffffff"] },
      "colors.1",
      leaf,
    ),
  );

  it.effect("recolors every linked shader color in the theme mode of its layer", () =>
    Effect.gen(function* () {
      const values = {
        colors: new Map([
          [ink, "#ff0000"],
          [leaf, "#00ffff"],
        ]),
        types: new Map(),
        numbers: new Map(),
        typed: new Map(),
      };

      const base = shaderOf((yield* setTokenValues(both, values)).design, mesh);
      assert.deepEqual(base.colors, ["#ff000080", "#00ffff", "#ffffff"]);
      assert.deepEqual(base.colorTokens, { "colors.0": ink, "colors.1": leaf });

      const inDark = shaderOf((yield* setTokenValues(both, values, dark)).design, mesh);
      assert.deepEqual(inDark.colors, shaderOf(both, mesh).colors);
    }),
  );

  it("keeps the last colors when the tokens are deleted", () => {
    const refs = [ink, leaf].map((id) => ({ family: "color" as const, id }));
    const file = deleteTokens(both, refs);
    const fill = shaderOf(file, mesh);

    assert.deepEqual(fill.colors, shaderOf(both, mesh).colors);
    assert.isUndefined(fill.colorTokens);
    assert.isTrue(isDesign(file));
    assert.strictEqual(settleEdit(both, file, false).colorTokens, undefined);
  });

  it("keeps the link to a token that stays", () => {
    const fill = shaderOf(deleteTokens(both, [{ family: "color", id: ink }]), mesh);

    assert.deepEqual(fill.colorTokens, { "colors.1": leaf });
  });
});
