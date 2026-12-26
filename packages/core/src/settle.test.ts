import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  apply,
  changeComponent,
  ColorTokenId,
  designToReplica,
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
    const older = reconcileTokens(edited, before);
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
