import { assert, it } from "@effect/vitest";
import { Effect, Struct } from "effect";
import {
  apply,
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
      { ...hull, path: { ...path, vectorEffect: "non-scaling-size" } },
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
          vectorEffect: "non-scaling-stroke",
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

it("resizing a vector group container scales unpinned children and nested groups proportionally while respecting pins", () => {
  const container: Layer = {
    ...newLayer(LayerId.make("svg-root"), "Frame", { x: 0, y: 0, width: 200, height: 100 }),
    group: true,
  };

  const nested: Layer = {
    ...newLayer(
      LayerId.make("svg-group"),
      "Frame",
      { x: 20, y: 10, width: 100, height: 50 },
      container.id,
    ),
    group: true,
  };

  const childPath: Layer = {
    ...hull,
    id: LayerId.make("svg-path"),
    parent: nested.id,
    x: 10,
    y: 5,
    width: 80,
    height: 40,
  };

  const pinnedBadge: Layer = {
    ...newLayer(
      LayerId.make("pinned"),
      "Rectangle",
      { x: 160, y: 10, width: 20, height: 20 },
      container.id,
    ),
    pins: { horizontal: "end", vertical: "start" },
  };

  const next = apply(
    { version: 1, name: "Vector group", layers: [container, nested, childPath, pinnedBadge] },
    { kind: "change", edits: new Map([[container.id, { width: 400, height: 150 }]]) },
  );

  const [nextRoot, nextNested, nextPath, nextPinned] = next.layers;

  assert.equal(nextRoot?.width, 400);
  assert.equal(nextRoot?.height, 150);
  assert.deepEqual(
    {
      x: nextNested?.x,
      y: nextNested?.y,
      width: nextNested?.width,
      height: nextNested?.height,
    },
    { x: 40, y: 15, width: 200, height: 75 },
  );
  assert.deepEqual(
    {
      x: nextPath?.x,
      y: nextPath?.y,
      width: nextPath?.width,
      height: nextPath?.height,
    },
    { x: 20, y: 7.5, width: 160, height: 60 },
  );
  // Pinned child follows its end/start constraints instead of proportional group scaling.
  assert.deepEqual(
    {
      x: nextPinned?.x,
      y: nextPinned?.y,
      width: nextPinned?.width,
      height: nextPinned?.height,
    },
    { x: 360, y: 10, width: 20, height: 20 },
  );
});
