import { assert, it } from "@effect/vitest";
import { Array as Arr, Effect, Schema } from "effect";
import {
  activePage,
  apply,
  changeComponent,
  ColorTokenId,
  designToReplica,
  findLostEdit,
  LayerId,
  newLayer,
  normalizeReplica,
  readDesign,
  reconcileTokens,
  settleEdit,
  typeStyleOf,
  withSheet,
  writeDesign,
  type DesignFile,
  type Layer,
} from "./index.ts";

const box = { x: 0, y: 0, width: 80, height: 40 };

const pill = LayerId.make("pill");

const label = LayerId.make("label");

const copy = LayerId.make("copy");

const heading = typeStyleOf(newLayer(label, "Text", box));

/** An instance of a component whose fill and text style come from tokens. */
const start = Effect.gen(function* () {
  const design = yield* readDesign(
    yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Json))({
      version: 2,
      name: "Pills",
      activePageId: "main",
      colorTokens: [{ id: "brand", name: "Brand", value: "#114488" }],
      typographyTokens: [{ id: "head", name: "Head", value: heading }],
      pages: [
        {
          id: "main",
          name: "Main",
          layers: [
            { ...newLayer(pill, "Frame", box), fill: "#114488", fillToken: "brand" },
            {
              ...newLayer(label, "Text", box, pill),
              fill: "#114488",
              fillToken: "brand",
              fontSize: heading.fontSize,
              typographyToken: "head",
            },
          ],
        },
      ],
    }),
  );

  const promoted = yield* changeComponent(design, { kind: "promote", id: pill });

  return yield* changeComponent(promoted, {
    kind: "instantiate",
    id: copy,
    source: pill,
    parent: null,
    x: 200,
    y: 0,
  });
});

function copied(design: DesignFile, slot?: LayerId): Layer {
  const layer = activePage(design).layers.find((item) =>
    slot === undefined ? item.id === copy : item.parent === copy && item.sourceNodeId === slot,
  );

  assert.isDefined(layer);

  return layer;
}

const editInstance = Effect.gen(function* () {
  const before = yield* start;

  const edited = withSheet(
    before,
    apply(
      { version: 1, name: before.name, layers: activePage(before).layers },
      {
        kind: "change",
        edits: new Map([
          [copy, { fill: "#ff0000" }],
          [copied(before, label).id, { fill: "#00ff00", fontSize: 33 }],
        ]),
      },
    ),
  );

  return { before, edited };
});

function assertEdited(design: DesignFile) {
  assert.equal(copied(design).fill, "#ff0000");
  assert.isUndefined(copied(design).fillToken);
  assert.equal(copied(design, label).fill, "#00ff00");
  assert.equal(copied(design, label).fontSize, 33);
  assert.isUndefined(copied(design, label).typographyToken);
}

it.effect("an edited token value on an instance survives a shared room", () =>
  Effect.gen(function* () {
    const { before, edited } = yield* editInstance;
    const settled = settleEdit(before, edited, false);
    const shared = normalizeReplica(designToReplica(settled));

    assertEdited(settled);
    assertEdited(shared);
    assert.deepEqual(shared.pages, settled.pages);
  }),
);

it.effect("an edited instance in an older file survives being shared", () =>
  Effect.gen(function* () {
    const { before, edited } = yield* editInstance;
    // Earlier versions detached the layer but left the token in its override.
    const detached = reconcileTokens(edited, before);
    const [page, ...others] = detached.pages;

    const older: DesignFile = {
      ...detached,
      pages: [
        {
          ...page,
          layers: Arr.map(page.layers, (layer) =>
            layer.id === copy
              ? {
                  ...layer,
                  overrides: {
                    [pill]: { fill: { fill: "#ff0000", fillToken: ColorTokenId.make("brand") } },
                    [label]: {
                      ...layer.overrides?.[label],
                      fill: { fill: "#00ff00", fillToken: ColorTokenId.make("brand") },
                    },
                  },
                }
              : layer,
          ),
        },
        ...others,
      ],
    };

    assert.isDefined(copied(older).overrides?.[pill]?.fill?.fillToken);

    const opened = yield* readDesign(yield* writeDesign(older));

    assertEdited(normalizeReplica(designToReplica(opened)));
  }),
);

it.effect("an override that keeps its token still follows it", () =>
  Effect.gen(function* () {
    const before = yield* start;

    const linked = yield* changeComponent(before, {
      kind: "override",
      id: copy,
      slot: label,
      value: { fill: { fill: "#114488", fillToken: ColorTokenId.make("brand") } },
    });

    const settled = settleEdit(before, linked, true);
    assert.equal(copied(settled).overrides?.[label]?.fill?.fillToken, "brand");
    assert.equal(copied(settled, label).fillToken, "brand");
  }),
);

it.effect("finds edits that an instance puts back", () =>
  Effect.gen(function* () {
    const before = yield* start;
    const { layers } = activePage(before);
    const child = copied(before, label);
    const loose = newLayer(LayerId.make("loose"), "Text", box);

    const lost = (next: readonly Layer[], changed: LayerId[], removed: LayerId[] = []) => {
      const [first, ...rest] = before.pages;
      const planned: DesignFile = { ...before, pages: [{ ...first, layers: next }, ...rest] };

      return findLostEdit(before, planned, settleEdit(before, planned, false), {
        changed,
        removed,
      });
    };

    const revise = (id: LayerId, patch: Partial<Layer>) =>
      layers.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer));

    const without = layers.filter((layer) => layer.id !== child.id);
    assert.equal(lost(without, [], [child.id]), child.id);
    assert.equal(lost(revise(child.id, { name: "Mine" }), [child.id]), child.id);
    assert.equal(lost(revise(child.id, { x: 500 }), [child.id]), child.id);
    assert.equal(lost([...layers, { ...loose, parent: copy }], [loose.id]), loose.id);

    assert.isUndefined(lost(revise(child.id, { width: 500 }), [child.id]));
    assert.isUndefined(lost(revise(child.id, { text: "Mine", width: 500 }), [child.id]));
    assert.isUndefined(lost(revise(copy, { x: 5, fill: "#ff0000" }), [copy]));
    assert.isUndefined(lost(revise(label, { name: "Theirs" }), [label]));
    assert.isUndefined(lost([...layers, loose], [loose.id]));

    // Settling tidies a new instance. That is not a lost edit.
    const second = { ...copied(before), id: LayerId.make("second"), variantProps: {} };
    const inner = { ...child, id: LayerId.make("inner"), parent: second.id };
    assert.isUndefined(lost([...layers, second, inner], [second.id, inner.id]));

    assert.isUndefined(
      lost(
        layers.filter(({ id }) => id !== label),
        [],
        [label],
      ),
    );
  }),
);
