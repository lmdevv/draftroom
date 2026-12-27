import { Effect, Predicate, Schema } from "effect";
import { expect, it } from "vitest";
import {
  commit,
  defaultShaderFill,
  isShaderFill,
  LayerId,
  newLayer,
  shaderGroups,
  shaderKinds,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { EditCall, ReadCall } from "./mcp-protocol.ts";
import { describeShaders, planShaderFill } from "./mcp-shaders.ts";

const samplePng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const isReadCall = Schema.is(ReadCall);

const isEditCall = Schema.is(EditCall);

function makeSheet(layers: readonly Layer[]): Sheet {
  return { version: 1, name: "Shaders MCP", layers };
}

it("lists all 30 shaders in menu order with parameter descriptors and filters by group or kind", () => {
  const all = describeShaders({});
  expect(all.groups).toHaveLength(shaderGroups.length);
  const shaders = all.shaders;
  expect(Array.isArray(shaders)).toBe(true);

  if (!Array.isArray(shaders)) return;
  expect(shaders).toHaveLength(30);

  expect(
    shaders.map((entry) => (Predicate.isObject(entry) && "kind" in entry ? entry.kind : null)),
  ).toEqual([...shaderKinds]);

  const logos = describeShaders({ group: "logo-animations" });
  expect(logos.shaders).toHaveLength(3);

  const single = describeShaders({ kind: "halftone-dots" });
  expect(single.shaders).toHaveLength(1);
  expect(single.shaders).toEqual([
    expect.objectContaining({
      kind: "halftone-dots",
      group: "image-filters",
      label: "Halftone Dots",
      componentName: "HalftoneDots",
      image: "required",
    }),
  ]);
});

it("validates MCP read and edit shader call schemas", () => {
  expect(isReadCall({ name: "list_shaders", arguments: {} })).toBe(true);
  expect(isReadCall({ name: "list_shaders", arguments: { group: "effects" } })).toBe(true);
  expect(isReadCall({ name: "list_shaders", arguments: { kind: "mesh-gradient" } })).toBe(true);
  expect(isReadCall({ name: "list_shaders", arguments: { kind: "unknown" } })).toBe(false);

  expect(
    isReadCall({
      name: "get_jsx",
      arguments: { nodeId: LayerId.make("poster"), liveShaders: true },
    }),
  ).toBe(true);

  expect(isEditCall({ name: "set_shader_fill", arguments: { kind: "warp" } })).toBe(true);
  expect(
    isEditCall({
      name: "set_shader_fill",
      arguments: { nodeId: LayerId.make("card"), paused: true },
    }),
  ).toBe(true);
  expect(isEditCall({ name: "set_shader_fill", arguments: {} })).toBe(false);
  expect(
    isEditCall({
      name: "set_shader_fill",
      arguments: { nodeId: LayerId.make("card"), targetNodeId: LayerId.make("frame") },
    }),
  ).toBe(false);
});

it("creates a new shader layer on the canvas or inside a frame and commits cleanly", () => {
  const frameId = LayerId.make("board");
  const createdId = LayerId.make("shader-rect");

  const frame: Layer = {
    ...newLayer(frameId, "Frame", { x: 0, y: 0, width: 600, height: 400 }),
    name: "Board",
  };

  const sheet = makeSheet([frame]);

  const batch = Effect.runSync(
    planShaderFill(
      {
        targetNodeId: frameId,
        kind: "mesh-gradient",
        name: "Hero Mesh",
        x: 24,
        y: 32,
        width: 400,
        height: 220,
        preset: "Beach",
        params: { distortion: 0.6 },
        paused: true,
        speed: 0.5,
      },
      sheet,
      () => createdId,
    ),
  );

  expect(batch.changed).toEqual([createdId]);
  expect(batch.removed).toEqual([]);

  let next = sheet;

  for (const command of batch.commands) next = Effect.runSync(commit(next, command));

  const created = next.layers.find((layer) => layer.id === createdId);
  expect(created).toBeDefined();

  if (created === undefined) return;
  expect(created.parent).toBe(frameId);
  expect(created.name).toBe("Hero Mesh");
  expect(created.width).toBe(400);
  expect(created.height).toBe(220);
  expect(isShaderFill(created.fill)).toBe(true);

  if (!isShaderFill(created.fill)) return;
  expect(created.fill.kind).toBe("mesh-gradient");
  expect(created.fill.params.distortion).toBe(0.6);
  expect(created.fill.paused).toBe(true);
  expect(created.fill.speed).toBe(0.5);
});

it("edits an existing image layer into a shader fill preserving its image and rejects invalid inputs", () => {
  const photoId = LayerId.make("photo");
  const groupId = LayerId.make("group");
  const solidId = LayerId.make("solid");

  const photo: Layer = {
    ...newLayer(photoId, "Rectangle", { x: 0, y: 0, width: 200, height: 200 }),
    name: "Photo",
    fill: { kind: "image", src: samplePng, width: 1, height: 1, fit: "cover" },
  };

  const group: Layer = {
    ...newLayer(groupId, "Frame", { x: 240, y: 0, width: 200, height: 200 }),
    name: "Group",
    group: true,
  };

  const solid: Layer = {
    ...newLayer(solidId, "Rectangle", { x: 480, y: 0, width: 200, height: 200 }),
    name: "Solid",
    fill: "#334455",
  };

  const sheet = makeSheet([photo, group, solid]);

  // Convert photo to fluted-glass while preserving the image source.
  const firstBatch = Effect.runSync(
    planShaderFill({ nodeId: photoId, kind: "fluted-glass", params: { size: 0.7 } }, sheet, () =>
      LayerId.make("unused"),
    ),
  );

  let next = sheet;

  for (const command of firstBatch.commands) next = Effect.runSync(commit(next, command));

  const updated = next.layers.find((layer) => layer.id === photoId);
  expect(updated !== undefined && isShaderFill(updated.fill)).toBe(true);

  if (updated === undefined || !isShaderFill(updated.fill)) return;
  expect(updated.fill.kind).toBe("fluted-glass");
  expect(updated.fill.image).toBe(samplePng);
  expect(updated.fill.params.size).toBe(0.7);

  // Edit existing shader without repeating kind.
  const secondBatch = Effect.runSync(
    planShaderFill({ nodeId: photoId, params: { highlights: 0.5 }, scale: 1.5 }, next, () =>
      LayerId.make("unused"),
    ),
  );

  for (const command of secondBatch.commands) next = Effect.runSync(commit(next, command));
  const edited = next.layers.find((layer) => layer.id === photoId);
  expect(edited !== undefined && isShaderFill(edited.fill)).toBe(true);

  if (edited === undefined || !isShaderFill(edited.fill)) return;
  expect(edited.fill.params.highlights).toBe(0.5);
  expect(edited.fill.scale).toBe(1.5);

  // Reject group, unknown preset, out-of-range param, and missing kind on solid layer.
  const failures = [
    planShaderFill({ nodeId: groupId, kind: "mesh-gradient" }, next, () => LayerId.make("u1")),
    planShaderFill({ nodeId: photoId, preset: "NoSuchPreset" }, next, () => LayerId.make("u2")),
    planShaderFill({ nodeId: photoId, params: { size: 999 } }, next, () => LayerId.make("u3")),
    planShaderFill({ nodeId: solidId, paused: true }, next, () => LayerId.make("u4")),
    planShaderFill({ targetNodeId: solidId, kind: "warp" }, next, () => LayerId.make("u5")),
  ];

  for (const attempt of failures) {
    expect(Effect.runSync(Effect.isFailure(attempt))).toBe(true);
  }

  // Existing shader layer keeps its kind when re-passed.
  const seeded = makeSheet([
    {
      ...solid,
      fill: defaultShaderFill("voronoi"),
    },
  ]);

  const keepBatch = Effect.runSync(
    planShaderFill({ nodeId: solidId, kind: "voronoi", params: { stepsPerColor: 3 } }, seeded, () =>
      LayerId.make("u6"),
    ),
  );

  expect(keepBatch.changed).toEqual([solidId]);

  // Omitting sizing on creation uses new Default preset; omitting on edit keeps existing values; null resets to new Default.
  const createdPaperBatch = Effect.runSync(
    planShaderFill({ kind: "paper-texture" }, makeSheet([]), () => LayerId.make("p-new")),
  );

  let paperSheet = makeSheet([]);

  for (const command of createdPaperBatch.commands)
    paperSheet = Effect.runSync(commit(paperSheet, command));

  const createdPaper = paperSheet.layers[0];
  expect(createdPaper !== undefined && isShaderFill(createdPaper.fill)).toBe(true);

  if (createdPaper !== undefined && isShaderFill(createdPaper.fill)) {
    expect(createdPaper.fill.scale).toBe(0.9);
    expect(createdPaper.fill.fit).toBe("contain");
  }

  const resetBatch = Effect.runSync(
    planShaderFill({ nodeId: LayerId.make("p-new"), scale: 2, fit: "cover" }, paperSheet, () =>
      LayerId.make("u7"),
    ),
  );

  for (const command of resetBatch.commands)
    paperSheet = Effect.runSync(commit(paperSheet, command));

  const resetToDefault = Effect.runSync(
    planShaderFill({ nodeId: LayerId.make("p-new"), scale: null, fit: null }, paperSheet, () =>
      LayerId.make("u8"),
    ),
  );

  for (const command of resetToDefault.commands)
    paperSheet = Effect.runSync(commit(paperSheet, command));

  const afterReset = paperSheet.layers[0];

  if (afterReset !== undefined && isShaderFill(afterReset.fill)) {
    expect(afterReset.fill.scale).toBe(0.9);
    expect(afterReset.fill.fit).toBe("contain");
  }
});
