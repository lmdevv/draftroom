import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { decodeLayers, encodeLayers, LayerId, newLayer, type Layer } from "./index.ts";
import { documentSchema, validTree } from "./model.ts";

const layerClipboardPrefix = "Draftroom layers v1\n";

const box = { x: 12, y: 24, width: 160, height: 96 };

const id = (name: string) => LayerId.make(name);

const frame = (name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer => ({
  ...newLayer(id(name), "Frame", box, parent),
  ...extra,
});

const rect = (name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer => ({
  ...newLayer(id(name), "Rectangle", box, parent),
  ...extra,
});

const text = (name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer => ({
  ...newLayer(id(name), "Text", box, parent),
  ...extra,
});

const expectDecodeFailure = (input: string) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(decodeLayers(input));
    assert.isTrue(Schema.isSchemaError(error));
  });

const expectEncodeFailure = (layers: readonly Layer[]) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(encodeLayers(layers));
    assert.isTrue(Schema.isSchemaError(error));
  });

it.effect(
  "round-trips editable branches with root pins and protected descendants while keeping document validation strict",
  () =>
    Effect.gen(function* () {
      const rootPins = { horizontal: "end", vertical: "stretch" } as const;

      const card = frame("card", null, {
        name: "Card",
        fill: "#112233",
        fillEnabled: false,
        opacity: 0.9,
        radius: 10,
        rotation: 15,
        pins: rootPins,
        border: { width: 2, color: "#abcdef", enabled: true },
        layout: {
          direction: "column",
          gap: 8,
          padding: 12,
          align: "center",
          justify: "space-between",
        },
        overflow: "scroll",
        widthSizing: { mode: "fixed", min: 80, max: 400 },
        heightSizing: { mode: "hug", min: 40, max: null },
      });

      const hiddenGroup = frame("hidden-group", card.id, {
        name: "Hidden Group",
        group: true,
        hidden: true,
        pins: { horizontal: "stretch", vertical: "start" },
      });

      const lockedLeaf = rect("locked-leaf", hiddenGroup.id, {
        name: "Locked Leaf",
        locked: true,
        pins: { horizontal: "center", vertical: "end" },
      });

      const hiddenLockedText = text("protected-text", card.id, {
        name: "Protected Label",
        text: "Line 1\r\nLine 2",
        fontSize: 18,
        bold: true,
        hidden: true,
        locked: true,
        textStroke: { width: 1, color: "#000000", enabled: true },
        typography: {
          family: "Inter Variable",
          weight: 600,
          italic: true,
          lineHeight: "1.4",
          letterSpacing: "0.5px",
          align: "center",
          transform: "uppercase",
          decoration: "underline",
          overflow: "ellipsis",
          lines: 2,
        },
      });

      const nullPinnedRoot = rect("badge", null, { pins: null });
      const unpinnedRoot = text("note", null, { text: "Unpinned" });

      const branches: readonly Layer[] = [
        card,
        hiddenGroup,
        lockedLeaf,
        hiddenLockedText,
        nullPinnedRoot,
        unpinnedRoot,
      ];

      // Document validation must still reject pinned roots.
      assert.isFalse(validTree({ layers: branches }));
      assert.isTrue(
        yield* Effect.isFailure(
          Schema.decodeEffect(documentSchema)({ version: 1, name: "Sheet", layers: branches }),
        ),
      );

      const encoded = yield* encodeLayers(branches);
      assert.isTrue(encoded.startsWith(layerClipboardPrefix));
      assert.deepEqual(JSON.parse(encoded.slice(layerClipboardPrefix.length)), branches);

      const decoded = yield* decodeLayers(encoded);
      assert.deepEqual(decoded, branches);
      assert.deepEqual(decoded[0]?.pins, rootPins);
      assert.isNull(decoded[4]?.pins);
      assert.isDefined(decoded[5]);
      assert.isFalse("pins" in decoded[5]);
    }),
);

it.effect("accepts OS CRLF normalization without altering escaped text newlines", () =>
  Effect.gen(function* () {
    const root = frame("root", null, { pins: { horizontal: "center", vertical: "start" } });
    const caption = text("caption", root.id, { text: "Alpha\r\nBeta\nGamma", locked: true });
    const branches = [root, caption];
    const encoded = yield* encodeLayers(branches);

    const crlfHeader = encoded.replace("\n", "\r\n");
    assert.deepEqual(yield* decodeLayers(crlfHeader), branches);

    const prettyCrlf = `${layerClipboardPrefix.replace("\n", "\r\n")}${JSON.stringify(branches, null, 2).replaceAll("\n", "\r\n")}\r\n`;
    assert.deepEqual(yield* decodeLayers(prettyCrlf), branches);
  }),
);

it.effect("rejects missing, wrong-version, or malformed prefixes and non-JSON payloads", () =>
  Effect.gen(function* () {
    const root = frame("root");
    const encoded = yield* encodeLayers([root]);
    const payload = encoded.slice(layerClipboardPrefix.length);

    for (const bad of [
      "",
      payload,
      `Draftroom layers v2\n${payload}`,
      `Draftroom layers v0\n${payload}`,
      `Draftroom layer v1\n${payload}`,
      `draftroom layers v1\n${payload}`,
      ` ${encoded}`,
      `\n${encoded}`,
      `Draftroom layers v1${payload}`,
      `Draftroom layers v1 ${payload}`,
      `Draftroom layers v1\r${payload}`,
      `Draftroom layers v1\r\r\n${payload}`,
      `${layerClipboardPrefix}[{broken`,
      `${layerClipboardPrefix}{}`,
      `${layerClipboardPrefix}null`,
      `${layerClipboardPrefix}"layers"`,
      `${encoded}!`,
    ]) {
      yield* expectDecodeFailure(bad);
    }
  }),
);

it.effect(
  "rejects empty arrays, non-editable roots, and invalid tree structures on encode and decode",
  () =>
    Effect.gen(function* () {
      const root = frame("root");
      const child = rect("child", root.id);
      const otherRoot = frame("other");
      const childText = text("label", root.id);

      const invalidCases: readonly (readonly Layer[])[] = [
        [],
        [frame("hidden-root", null, { hidden: true })],
        [frame("locked-root", null, { locked: true })],
        [root, rect("hidden-second", null, { hidden: true })],
        [root, rect("locked-second", null, { locked: true })],
        [root, { ...root }],
        [root, { ...child, id: root.id }],
        [child, root],
        [rect("orphan", id("missing-frame"))],
        [rect("non-frame-parent"), rect("nested", id("non-frame-parent"))],
        [
          rect("bad-layout-root", null, {
            layout: {
              direction: "row",
              gap: 4,
              padding: 4,
              align: "start",
              justify: "start",
            },
          }),
        ],
        [root, rect("bad-overflow-child", root.id, { overflow: "hidden" })],
        [root, text("bad-group-child", root.id, { group: true })],
        [
          frame("bad-typography-frame", null, {
            typography: {
              family: "Inter Variable",
              weight: 400,
              italic: false,
              lineHeight: "1.2",
              letterSpacing: "0px",
              align: "left",
              transform: "none",
              decoration: "none",
              overflow: "visible",
              lines: 1,
            },
          }),
        ],
        [
          root,
          rect("bad-text-stroke-child", root.id, {
            textStroke: { width: 1, color: "#111111" },
          }),
        ],
        [otherRoot, childText],
      ];

      for (const layers of invalidCases) {
        yield* expectEncodeFailure(layers);
        yield* expectDecodeFailure(`${layerClipboardPrefix}${JSON.stringify(layers)}`);
      }
    }),
);

it.effect(
  "rejects malformed layers, bad pins, and excess properties on decode and invalid values on encode",
  () =>
    Effect.gen(function* () {
      const root = frame("root");
      const child = rect("child", root.id);

      const malformedPayloads: readonly unknown[] = [
        [{ ...root, pins: { horizontal: "left", vertical: "start" } }],
        [{ ...root, pins: { horizontal: "start" } }],
        [root, { ...child, pins: { horizontal: "start", vertical: "bottom" } }],
        [root, { ...child, width: 0 }],
        [root, { ...child, height: -10 }],
        [root, { ...child, opacity: 1.5 }],
        [root, { ...child, fill: "red" }],
        [root, { ...child, id: "" }],
        [root, { ...child, kind: "Polygon" }],
        [root, { ...child, unknownField: true }],
        [root, { id: "partial", parent: root.id, kind: "Rectangle" }],
      ];

      for (const payload of malformedPayloads) {
        yield* expectDecodeFailure(`${layerClipboardPrefix}${JSON.stringify(payload)}`);
      }

      const invalidEncodedLayers: readonly (readonly Layer[])[] = [
        [{ ...root, width: 0 }],
        [root, { ...child, opacity: -0.1 }],
        [root, { ...child, fill: "not-a-hex" }],
        [{ ...root, radius: -1 }],
      ];

      for (const layers of invalidEncodedLayers) {
        yield* expectEncodeFailure(layers);
      }
    }),
);
