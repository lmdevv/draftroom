import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  applyPatch,
  assignExportFileNames,
  buildUndoPatch,
  captureUndoEntry,
  changeComponent,
  ClientId,
  commit,
  copyLayers,
  decodeLayers,
  designToReplica,
  detachInstance,
  diffReplica,
  encodeLayers,
  exportFileName,
  formatExportSize,
  fromSheet,
  LayerExports,
  LayerId,
  maxLayerExports,
  newLayer,
  nextLayerExport,
  normalizeReplica,
  OperationSeq,
  OpId,
  parseExportSizeInput,
  propagateComponents,
  readDesign,
  readSheet,
  sanitizeExportSegment,
  settleEdit,
  SyncPatch,
  updateExportRowFormat,
  updateExportRowSize,
  updateExportRowSuffix,
  withSheet,
  writeDesign,
  writeSheet,
  type DesignFile,
  type Layer,
  type LayerExport,
  type Sheet,
} from "./index.ts";

const makeLayer = (
  id: string,
  kind: Layer["kind"],
  box = { x: 10, y: 20, width: 320, height: 180 },
  patch?: Partial<Layer>,
): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...patch,
});

const makeOpId = (client: string, seq: number) =>
  OpId.make({ clientId: ClientId.make(client), seq: OperationSeq.make(seq) });

const expectSchemaError = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.flip(effect), (error) => assert.isTrue(Schema.isSchemaError(error)));

it("parses and formats raster size presets and custom inputs", () => {
  assert.deepEqual(parseExportSizeInput("0.5x"), { kind: "scale", value: 0.5 });
  assert.deepEqual(parseExportSizeInput("1X"), { kind: "scale", value: 1 });
  assert.deepEqual(parseExportSizeInput("2×"), { kind: "scale", value: 2 });
  assert.deepEqual(parseExportSizeInput("1.5"), { kind: "scale", value: 1.5 });
  assert.deepEqual(parseExportSizeInput("720p"), { kind: "height", pixels: 720 });
  assert.deepEqual(parseExportSizeInput("1080p"), { kind: "height", pixels: 1080 });
  assert.deepEqual(parseExportSizeInput("1440p"), { kind: "height", pixels: 1440 });
  assert.deepEqual(parseExportSizeInput("2160p"), { kind: "height", pixels: 2160 });
  assert.deepEqual(parseExportSizeInput("512w"), { kind: "width", pixels: 512 });
  assert.deepEqual(parseExportSizeInput("512h"), { kind: "height", pixels: 512 });

  assert.isUndefined(parseExportSizeInput(""));
  assert.isUndefined(parseExportSizeInput("0x"));
  assert.isUndefined(parseExportSizeInput("-2x"));
  assert.isUndefined(parseExportSizeInput("0w"));
  assert.isUndefined(parseExportSizeInput("1.5w"));
  assert.isUndefined(parseExportSizeInput("abc"));

  assert.equal(formatExportSize({ kind: "scale", value: 0.5 }), "0.5x");
  assert.equal(formatExportSize({ kind: "scale", value: 2 }), "2x");
  assert.equal(formatExportSize({ kind: "width", pixels: 512 }), "512w");
  assert.equal(formatExportSize({ kind: "height", pixels: 512 }), "512h");
  assert.equal(formatExportSize({ kind: "height", pixels: 720 }), "720p");
  assert.equal(formatExportSize({ kind: "height", pixels: 1080 }), "1080p");
  assert.equal(formatExportSize({ kind: "height", pixels: 1440 }), "1440p");
  assert.equal(formatExportSize({ kind: "height", pixels: 2160 }), "2160p");
});

it("adds default rows at the top following 1x->2x->3x->3x on frames and 2x->3x->3x on small shapes", () => {
  const frame = makeLayer("frame", "Frame", { x: 0, y: 0, width: 400, height: 300 });
  const rows: LayerExport[] = [];

  for (let i = 0; i < 4; i++) {
    rows.unshift(nextLayerExport(frame, rows));
  }

  assert.deepEqual(rows, [
    { format: "png", size: { kind: "scale", value: 3 }, suffix: "@3x", colorSpace: "srgb" },
    { format: "png", size: { kind: "scale", value: 3 }, suffix: "@3x", colorSpace: "srgb" },
    { format: "png", size: { kind: "scale", value: 2 }, suffix: "@2x", colorSpace: "srgb" },
    { format: "png", size: { kind: "scale", value: 1 }, colorSpace: "srgb" },
  ]);

  const smallRect = makeLayer("icon", "Rectangle", { x: 0, y: 0, width: 64, height: 64 });
  const rectRows: LayerExport[] = [];

  for (let i = 0; i < 3; i++) {
    rectRows.unshift(nextLayerExport(smallRect, rectRows));
  }

  assert.deepEqual(rectRows, [
    { format: "png", size: { kind: "scale", value: 3 }, suffix: "@3x", colorSpace: "srgb" },
    { format: "png", size: { kind: "scale", value: 3 }, suffix: "@3x", colorSpace: "srgb" },
    { format: "png", size: { kind: "scale", value: 2 }, suffix: "@2x", colorSpace: "srgb" },
  ]);
});

it("refreshes auto-suffixes on size or format changes while preserving user suffixes", () => {
  const twoX = {
    format: "png",
    size: { kind: "scale", value: 2 },
    suffix: "@2x",
    colorSpace: "srgb",
  } as const;

  assert.deepEqual(updateExportRowSize(twoX, { kind: "scale", value: 3 }), {
    format: "png",
    size: { kind: "scale", value: 3 },
    suffix: "@3x",
    colorSpace: "srgb",
  });
  assert.deepEqual(updateExportRowSize(twoX, { kind: "scale", value: 1 }), {
    format: "png",
    size: { kind: "scale", value: 1 },
    colorSpace: "srgb",
  });
  assert.deepEqual(updateExportRowFormat(twoX, "pdf"), { format: "pdf", quality: "high" });

  const custom = updateExportRowSuffix(twoX, "-hero");
  assert.deepEqual(updateExportRowFormat(custom, "pdf"), {
    format: "pdf",
    quality: "high",
    suffix: "-hero",
  });
  assert.deepEqual(
    updateExportRowFormat(
      { format: "png", size: { kind: "scale", value: 2 }, colorSpace: "display-p3" },
      "jpeg",
    ),
    { format: "jpeg", size: { kind: "scale", value: 2 }, colorSpace: "srgb" },
  );
});

it("sanitizes and deduplicates export file names case-insensitively", () => {
  assert.equal(sanitizeExportSegment("Hero/Card\\v1\u0000"), "Hero-Card-v1");
  assert.equal(exportFileName("Canal pass", "@2x", "png"), "Canal pass@2x.png");
  assert.equal(exportFileName("Hero/Card", undefined, "jpeg"), "Hero-Card.jpg");
  assert.equal(exportFileName("   ", "@2x", "tailwind"), "layer@2x.tsx");

  // A long name keeps its suffix and stays within the 255 bytes that file systems allow.
  const long = exportFileName("界".repeat(250), "@2x", "png");
  assert.isAtMost(new TextEncoder().encode(long).length, 250);
  assert.match(long, /^界+@2x\.png$/);
  assert.isAtMost(
    new TextEncoder().encode(exportFileName("a", "é".repeat(120), "png")).length,
    250,
  );
  assert.equal(exportFileName("..", "", "pdf"), "layer.pdf");

  assert.deepEqual(
    assignExportFileNames([
      { layerName: "Card", suffix: "@3x", format: "png" },
      { layerName: "Card", suffix: "@3x", format: "png" },
      { layerName: "card", suffix: "@3x", format: "png" },
      { layerName: "Card", suffix: "@3x-2", format: "png" },
      { layerName: "Card", suffix: undefined, format: "pdf" },
    ]),
    ["Card@3x.png", "Card@3x-2.png", "card@3x-3.png", "Card@3x-2-2.png", "Card.pdf"],
  );
});

it.effect(
  "round-trips saved exports through sheets, designs, clipboards, and copies while keeping old files valid",
  () =>
    Effect.gen(function* () {
      const exportsList: LayerExport[] = [
        { format: "png", size: { kind: "scale", value: 1 }, colorSpace: "srgb" },
        {
          format: "png",
          size: { kind: "scale", value: 2 },
          suffix: "@2x",
          colorSpace: "display-p3",
        },
        { format: "jpeg", size: { kind: "width", pixels: 512 }, suffix: "-thumb" },
        { format: "webp", size: { kind: "height", pixels: 1080 } },
        { format: "avif", size: { kind: "scale", value: 0.5 }, suffix: "@0.5x" },
        { format: "pdf", quality: "medium", suffix: "-print" },
        { format: "svg" },
        { format: "tsx", liveShaders: true, suffix: "-live" },
        { format: "tailwind", liveShaders: false },
        { format: "html" },
        { format: "css" },
      ];

      const frame = makeLayer("f", "Frame", undefined, { exports: exportsList });
      const legacy = makeLayer("old", "Rectangle");
      const doc: Sheet = { version: 1, name: "Exports", layers: [frame, legacy] };
      const design = fromSheet(doc);

      const savedSheet = yield* writeSheet(doc);
      assert.deepEqual(yield* readSheet(savedSheet), doc);

      const savedDesign = yield* writeDesign(design);
      assert.deepEqual(yield* readDesign(savedDesign), design);

      // Old file with no `exports` property anywhere stays valid.
      const legacyOnly: Sheet = { version: 1, name: "Legacy", layers: [legacy] };
      const rawLegacy = yield* writeSheet(legacyOnly);
      assert.isFalse(rawLegacy.includes('"exports"'));
      assert.deepEqual(yield* readSheet(rawLegacy), legacyOnly);

      // Copy and clipboard preserve exports.
      const clip = yield* encodeLayers(doc.layers);
      assert.deepEqual(yield* decodeLayers(clip), doc.layers);

      let counter = 0;

      const copied = copyLayers(
        [frame],
        () => LayerId.make("copy-" + String(++counter)),
        (root) => ({ parent: root.parent, x: root.x + 20, y: root.y }),
      );

      assert.deepEqual(copied.layers[0]?.exports, exportsList);
    }),
);

it.effect("rejects malformed export rows at schema boundaries", () =>
  Effect.gen(function* () {
    const decode = Schema.decodeUnknownEffect(LayerExports, { onExcessProperty: "error" });

    const invalid: unknown[] = [
      [{ format: "png", size: { kind: "scale", value: 0 } }],
      [{ format: "png", size: { kind: "scale", value: -1 } }],
      [{ format: "png", size: { kind: "width", pixels: 1.5 } }],
      [{ format: "jpeg", size: { kind: "scale", value: 1 }, colorSpace: "display-p3" }],
      [{ format: "png", size: { kind: "scale", value: 1 }, suffix: "bad\nname" }],
      [{ format: "pdf", size: { kind: "scale", value: 1 } }],
      [{ format: "gif", size: { kind: "scale", value: 1 } }],
      Array.from({ length: maxLayerExports + 1 }, () => ({
        format: "png",
        size: { kind: "scale", value: 1 },
      })),
    ];

    for (const candidate of invalid) {
      yield* expectSchemaError(decode(candidate));
    }
  }),
);

it.effect("propagates main component exports to instances and preserves instance overrides", () =>
  Effect.gen(function* () {
    const mainRow: LayerExport = {
      format: "png",
      size: { kind: "scale", value: 1 },
      colorSpace: "srgb",
    };

    const updatedMainRow: LayerExport = {
      format: "png",
      size: { kind: "scale", value: 2 },
      suffix: "@2x",
      colorSpace: "srgb",
    };

    const instanceRow: LayerExport = {
      format: "pdf",
      quality: "high",
      suffix: "-spec",
    };

    const mainFrame = makeLayer("main", "Frame", undefined, {
      name: "Card",
      exports: [mainRow],
    });

    let design = fromSheet({ version: 1, name: "Components", layers: [mainFrame] });
    design = yield* changeComponent(design, { kind: "promote", id: mainFrame.id });

    const instAId = LayerId.make("inst-a");
    const instBId = LayerId.make("inst-b");

    design = yield* changeComponent(design, {
      kind: "instantiate",
      id: instAId,
      source: mainFrame.id,
      parent: null,
      x: 400,
      y: 20,
    });
    design = yield* changeComponent(design, {
      kind: "instantiate",
      id: instBId,
      source: mainFrame.id,
      parent: null,
      x: 800,
      y: 20,
    });

    // Instances inherit main's exports.
    assert.deepEqual(activePage(design).layers.find((l) => l.id === instAId)?.exports, [mainRow]);

    // Override exports on instA via a regular layer change + settleEdit.
    const editedSheet = yield* commit(
      { version: 1, name: design.name, layers: activePage(design).layers },
      { kind: "change", edits: new Map([[instAId, { exports: [instanceRow] }]]) },
    );

    design = settleEdit(design, withSheet(design, editedSheet), false);
    assert.deepEqual(activePage(design).layers.find((l) => l.id === instAId)?.exports, [
      instanceRow,
    ]);

    // Updating main propagates to instB (unoverridden) without overwriting instA's override.
    const mainEditedSheet = yield* commit(
      { version: 1, name: design.name, layers: activePage(design).layers },
      { kind: "change", edits: new Map([[mainFrame.id, { exports: [updatedMainRow] }]]) },
    );

    design = propagateComponents(withSheet(design, mainEditedSheet), design);
    assert.deepEqual(activePage(design).layers.find((l) => l.id === instBId)?.exports, [
      updatedMainRow,
    ]);
    assert.deepEqual(activePage(design).layers.find((l) => l.id === instAId)?.exports, [
      instanceRow,
    ]);

    // Detaching preserves resolved exports.
    const detached = detachInstance(design, instAId);
    assert.deepEqual(activePage(detached).layers.find((l) => l.id === instAId)?.exports, [
      instanceRow,
    ]);

    // Resetting overrides restores main's exports.
    const resetDesign = yield* changeComponent(design, { kind: "reset", id: instAId });
    assert.deepEqual(activePage(resetDesign).layers.find((l) => l.id === instAId)?.exports, [
      updatedMainRow,
    ]);
  }),
);

it("syncs, merges, unsets, and undoes exports in collaborative replicas independently of sibling fields", () => {
  const rect = makeLayer("rect", "Rectangle", undefined, { name: "Badge" });
  const base = fromSheet({ version: 1, name: "Collab", layers: [rect] });
  const replicaBase = designToReplica(base);

  const rows: LayerExport[] = [
    { format: "png", size: { kind: "scale", value: 2 }, suffix: "@2x", colorSpace: "srgb" },
    { format: "pdf", quality: "high" },
  ];

  const [only] = base.pages;

  const peerADesign: DesignFile = {
    ...base,
    pages: [
      {
        ...only,
        layers: only.layers.map((layer) =>
          layer.id === rect.id ? Object.assign({}, layer, { exports: rows }) : layer,
        ),
      },
    ],
  };

  const peerBDesign: DesignFile = {
    ...base,
    pages: [
      {
        ...only,
        layers: only.layers.map((layer) =>
          layer.id === rect.id ? Object.assign({}, layer, { name: "Renamed Badge" }) : layer,
        ),
      },
    ],
  };

  const encodePatch = Schema.encodeSync(Schema.fromJsonString(SyncPatch));
  const decodePatch = Schema.decodeSync(Schema.fromJsonString(SyncPatch));

  const patchA = decodePatch(encodePatch(diffReplica(replicaBase, peerADesign, makeOpId("a", 1))));
  const patchB = decodePatch(encodePatch(diffReplica(replicaBase, peerBDesign, makeOpId("b", 1))));

  const undoDeltasA = captureUndoEntry(replicaBase, patchA);

  const mergedReplica = applyPatch(applyPatch(replicaBase, patchA), patchB);
  const merged = normalizeReplica(mergedReplica);
  const mergedLayer = activePage(merged).layers.find((l) => l.id === rect.id);

  assert.equal(mergedLayer?.name, "Renamed Badge");
  assert.deepEqual(mergedLayer?.exports, rows);

  // Undoing peer A's exports edit removes exports while preserving peer B's rename.
  const { patch: undoPatch } = buildUndoPatch(mergedReplica, undoDeltasA, makeOpId("a", 2));

  assert.isTrue(undoPatch.ops.some((op) => op.op === "layer.unset" && op.field === "exports"));
  const afterUndo = normalizeReplica(applyPatch(mergedReplica, undoPatch));
  const afterLayer = activePage(afterUndo).layers.find((l) => l.id === rect.id);

  assert.equal(afterLayer?.name, "Renamed Badge");
  assert.isUndefined(afterLayer?.exports);
});
