import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  ColorTokenId,
  commit,
  decodeLayers,
  encodeLayers,
  encodeStyles,
  FillPaint,
  fromSheet,
  layerClipboardMarker,
  LayerId,
  newLayer,
  pasteStyles,
  readDesign,
  writeDesign,
  type DesignFile,
  type Sheet,
} from "./index.ts";

const box = { x: 0, y: 0, width: 80, height: 48 };

const plain = newLayer(LayerId.make("plain"), "Rectangle", box);

const label = newLayer(LayerId.make("label"), "Text", box);

const group = { ...newLayer(LayerId.make("group"), "Frame", box), group: true as const };

const sheet: Sheet = { version: 1, name: "Banner", layers: [plain, label, group] };

const stops = [
  { position: 0, color: "#ffffff", opacity: 0.8 },
  { position: 100, color: "#101828", opacity: 0 },
];

const gradient = { kind: "linear" as const, angle: 135, stops };

const stack = {
  above: [
    FillPaint.make({ fill: gradient, fillEnabled: true, fillOpacity: 0.45 }),
    FillPaint.make({ fill: "#f59e0b", fillEnabled: false, fillOpacity: 0.7 }),
  ],
  below: [FillPaint.make({ fill: "#0f172a", fillEnabled: true, fillOpacity: 0.9 })],
};

it.effect("keeps stacked fills across documents, clipboard, styles and old single fills", () =>
  Effect.gen(function* () {
    const brand = { id: ColorTokenId.make("brand"), name: "Brand", value: "#2a6df4" };
    const card = newLayer(LayerId.make("card"), "Rectangle", box);
    const stacked = { ...card, fill: brand.value, fillToken: brand.id, fillStack: stack };
    const migrated = yield* readDesign(JSON.stringify(sheet));
    assert.deepEqual(migrated, fromSheet(sheet));
    assert.isFalse("fillStack" in (migrated.pages[0].layers[0] ?? {}));
    const page = { ...migrated.pages[0], layers: [stacked, plain, label] };
    const design: DesignFile = { ...migrated, colorTokens: [brand], pages: [page] };
    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
    assert.deepEqual(yield* decodeLayers(yield* encodeLayers([stacked, plain])), [stacked, plain]);
    const targets = new Set([label.id, group.id]);
    const styled = yield* pasteStyles(sheet, targets, yield* encodeStyles(stacked));
    assert.deepEqual(styled.layers[1], { ...label, fill: brand.value, fillStack: stack });
    assert.deepEqual(styled.layers[2], group);
    const cleared = yield* pasteStyles(styled, new Set([label.id]), yield* encodeStyles(plain));
    assert.deepEqual(cleared.layers[1], { ...label, fill: plain.fill });
    assert.isFalse("fillStack" in (cleared.layers[1] ?? {}));
  }),
);

it.effect("rejects missing or invalid stack fields and any fill stack on a group", () =>
  Effect.gen(function* () {
    for (const fillStack of [
      { below: [] },
      { above: [] },
      { above: [{ fill: "#112233", fillOpacity: 1 }], below: [] },
      { above: [{ fill: "#112233", fillEnabled: true }], below: [] },
      { above: [], below: [{ fillEnabled: true, fillOpacity: 1 }] },
      { above: [{ fill: "#123", fillEnabled: true, fillOpacity: 1 }], below: [] },
      { above: [{ fill: "#112233", fillEnabled: true, fillOpacity: 1.5 }], below: [] },
      { above: [{ fill: "#112233", fillEnabled: "yes", fillOpacity: 1 }], below: [] },
      { above: [], below: [], extra: true },
    ]) {
      const layers = [{ ...plain, fillStack }];
      const clip = layerClipboardMarker + "1\n" + JSON.stringify(layers);
      const style = { kind: "Rectangle", fill: "#112233", opacity: 1, radius: 0, fillStack };
      const styleClip = "Draftroom styles v1\n" + JSON.stringify(style);
      assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify({ ...sheet, layers }))));
      assert.isTrue(yield* Effect.isFailure(decodeLayers(clip)));
      assert.isTrue(yield* Effect.isFailure(pasteStyles(sheet, new Set([label.id]), styleClip)));
    }

    for (const fillStack of [{ above: [], below: [] }, stack]) {
      const layers = [{ ...group, fillStack }];
      const clip = layerClipboardMarker + "1\n" + JSON.stringify(layers);
      const edits = new Map([[group.id, { fillStack }]]);
      assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify({ ...sheet, layers }))));
      assert.isTrue(yield* Effect.isFailure(decodeLayers(clip)));
      assert.isTrue(yield* Effect.isFailure(commit(sheet, { kind: "change", edits })));
    }
  }),
);
