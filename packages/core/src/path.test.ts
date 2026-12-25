import { assert, it } from "@effect/vitest";
import { Effect, Struct } from "effect";
import {
  newLayer,
  LayerId,
  fromSheet,
  readDesign,
  writeDesign,
  encodeLayers,
  decodeLayers,
  layerClipboardMarker,
  type Layer,
} from "./index.ts";

const line = newLayer(LayerId.make("skiff"), "Path", { x: 20, y: 30, width: 90, height: 50 });

const path = {
  width: 90,
  height: 50,
  closed: true,
  nodes: [
    { x: 0, y: 0, outgoing: { x: 14, y: -38 } },
    { x: 90, y: 0, incoming: { x: -12, y: -12 } },
    { x: 50, y: 50 },
  ],
};

const hull: Layer = { ...line, path };

const sheet = { version: 1, name: "Skiff", layers: [hull] } as const;

it.effect("paths retain the drawing viewport and tangents through files and clipboard", () =>
  Effect.gen(function* () {
    const design = fromSheet(sheet);
    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
    assert.deepEqual(yield* decodeLayers(yield* encodeLayers([hull])), [hull]);
    assert.deepEqual(yield* decodeLayers(yield* encodeLayers([line])), [line]);
  }),
);

it.effect("reject incomplete and mismatched path records at both boundaries", () =>
  Effect.gen(function* () {
    for (const layer of [
      Struct.omit(hull, ["path"]),
      { ...hull, kind: "Ellipse" },
      { ...hull, path: { ...path, nodes: path.nodes.slice(0, 2) } },
      { ...hull, path: { ...path, width: 0 } },
      { ...hull, path: { ...path, fillRule: "unknown" } },
      { ...hull, path: { ...path, lineCap: "triangle" } },
      { ...hull, path: { ...path, lineJoin: "invalid" } },
      { ...hull, path: { ...path, subpaths: [{ closed: true, nodes: path.nodes.slice(0, 2) }] } },
      { ...hull, path: { ...path, subpaths: [{ closed: false, nodes: [] }] } },
      { ...hull, path: { ...path, nodes: [...path.nodes, { x: 1, y: 1, incoming: { x: 2 } }] } },
      { ...hull, path: { ...path, closed: false, nodes: [] } },
    ]) {
      assert.isTrue(
        yield* Effect.isFailure(readDesign(JSON.stringify({ ...sheet, layers: [layer] }))),
      );
      assert.isTrue(
        yield* Effect.isFailure(
          decodeLayers(layerClipboardMarker + "1\n" + JSON.stringify([layer])),
        ),
      );
    }
  }),
);

it.effect(
  "compound paths preserve holes, fill rules, caps and joins in saved and copied layers",
  () =>
    Effect.gen(function* () {
      const window: Layer = {
        ...hull,
        path: {
          ...path,
          fillRule: "evenodd",
          lineCap: "square",
          lineJoin: "bevel",
          subpaths: [
            {
              closed: true,
              nodes: [
                { x: 32, y: 8 },
                { x: 58, y: 8 },
                { x: 48, y: 22 },
              ],
            },
          ],
        },
      };

      const design = fromSheet({ ...sheet, layers: [window] });
      assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
      assert.deepEqual(yield* decodeLayers(yield* encodeLayers([window])), [window]);
    }),
);
