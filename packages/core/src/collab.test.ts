import { assert, it } from "@effect/vitest";
import { Effect, Schema, Struct } from "effect";
import {
  apply,
  applyPatch,
  BreakpointId,
  buildUndoPatch,
  canonicalDesignJson,
  captureUndoEntry,
  changeBreakpoint,
  changeColorToken,
  changeComponent,
  changeNumberVariable,
  changePage,
  changeTheme,
  changeThemeToken,
  changeTypographyToken,
  ClientId,
  ColorTokenId,
  ThemeTokenId,
  compareOrderKeys,
  ComponentPropId,
  designToReplica,
  diffDesigns,
  diffReplica,
  DividerId,
  fromSheet,
  initialOrderKeys,
  isDesign,
  LayerId,
  mergeUndoEntries,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  OrderKey,
  orderKeyBetween,
  PageId,
  rebasePending,
  replicaToDesign,
  SafeUrl,
  ServerSeq,
  styleRange,
  SyncPatch,
  ThemeModeId,
  TypographyTokenId,
  withSheet,
  type Layer,
  type ConfirmedPatch,
  type DesignFile,
  type OpId,
  type Replica,
} from "./index.ts";

const encodeSyncPatch = Schema.encodeSync(Schema.fromJsonString(SyncPatch));

const decodeSyncPatch = Schema.decodeSync(Schema.fromJsonString(SyncPatch));

function makeOpId(client: string, seq: number): OpId {
  return { clientId: ClientId.make(client), seq: OperationSeq.make(seq) };
}

function starterDesign(): DesignFile {
  const frameA = newLayer(LayerId.make("frame-a"), "Frame", {
    x: 0,
    y: 0,
    width: 400,
    height: 300,
  });

  const frameB = newLayer(LayerId.make("frame-b"), "Frame", {
    x: 450,
    y: 0,
    width: 400,
    height: 300,
  });

  const rect1 = newLayer(
    LayerId.make("rect-1"),
    "Rectangle",
    { x: 20, y: 20, width: 100, height: 80 },
    frameA.id,
  );

  const text1 = newLayer(
    LayerId.make("text-1"),
    "Text",
    { x: 20, y: 120, width: 180, height: 40 },
    frameA.id,
  );

  return fromSheet({
    version: 1,
    name: "Starter",
    layers: [frameA, rect1, text1, frameB],
  });
}

it.prop(
  "fractional order keys stay strictly ordered under random left/right/middle insertions",
  [
    Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 }))).check(
      Schema.isMaxLength(40),
    ),
  ],
  ([positions]) => {
    const keys: OrderKey[] = [...initialOrderKeys(3)];

    for (const rawPos of positions) {
      const idx = rawPos % (keys.length + 1);
      const before = idx > 0 ? (keys[idx - 1] ?? null) : null;
      const after = idx < keys.length ? (keys[idx] ?? null) : null;
      const next = orderKeyBetween(before, after);
      assert.isTrue(Schema.is(OrderKey)(next));
      assert.isFalse(next.endsWith("0"));

      if (before !== null) assert.strictEqual(compareOrderKeys(before, next), -1);

      if (after !== null) assert.strictEqual(compareOrderKeys(next, after), -1);
      keys.splice(idx, 0, next);
    }

    for (let i = 1; i < keys.length; i++) {
      const prev = keys[i - 1];
      const cur = keys[i];

      if (prev !== undefined && cur !== undefined) {
        assert.strictEqual(compareOrderKeys(prev, cur), -1);
      }
    }
  },
);

it("emits minimal order-key writes when reordering one sibling among many", () => {
  const layers = Array.from({ length: 20 }, (_, i) =>
    newLayer(LayerId.make("layer-" + String(i)), "Rectangle", {
      x: i * 10,
      y: 0,
      width: 50,
      height: 50,
    }),
  );

  const before = fromSheet({ version: 1, name: "Order", layers });
  const moved = layers[0];

  if (moved === undefined) throw new Error("expected layer");
  const after = fromSheet({ version: 1, name: "Order", layers: [...layers.slice(1), moved] });
  const replica = designToReplica(before);
  const patch = diffReplica(replica, after, makeOpId("c1", 1));

  const orderOps = patch.ops.filter((op) => op.op === "layer.order");
  assert.strictEqual(orderOps.length, 1);
  assert.strictEqual(orderOps[0]?.id, moved.id);

  const applied = applyPatch(replica, patch, ServerSeq.make(1));
  assert.strictEqual(canonicalDesignJson(replicaToDesign(applied)), canonicalDesignJson(after));
});

it("emits minimal order-key writes when reordering one page with dividers", () => {
  let doc = fromSheet({ version: 1, name: "Pages", layers: [] });

  for (let i = 2; i <= 6; i++) {
    doc = changePage(doc, {
      kind: "add",
      id: PageId.make("p-" + String(i)),
      name: "Page " + String(i),
    });
  }

  doc = changePage(doc, {
    kind: "insertDivider",
    id: DividerId.make("div-1"),
    after: PageId.make("p-3"),
  });

  const moved = changePage(doc, { kind: "move", id: PageId.make("p-2"), index: 6 });
  const replica = designToReplica(doc);
  const patch = diffReplica(replica, moved, makeOpId("c1", 1));
  const orderOps = patch.ops.filter((op) => op.op === "page.order" || op.op === "divider.order");

  assert.strictEqual(orderOps.length, 1);
  assert.strictEqual(
    canonicalDesignJson(replicaToDesign(applyPatch(replica, patch), moved.activePageId)),
    canonicalDesignJson(moved),
  );
});

it("enforces delete-beats-concurrent-edit regardless of delivery order", () => {
  const base = starterDesign();
  const baseReplica = designToReplica(base);
  const targetId = LayerId.make("rect-1");

  const deletedDoc = withSheet(
    base,
    apply(
      { version: 1, name: base.name, layers: base.pages[0].layers },
      {
        kind: "remove",
        ids: new Set([targetId]),
      },
    ),
  );

  const editedDoc = withSheet(
    base,
    apply(
      { version: 1, name: base.name, layers: base.pages[0].layers },
      {
        kind: "change",
        edits: new Map([[targetId, { x: 999, fill: "#ff0000" }]]),
      },
    ),
  );

  const deletePatch = diffReplica(baseReplica, deletedDoc, makeOpId("a", 1));
  const editPatch = diffReplica(baseReplica, editedDoc, makeOpId("b", 1));

  // Order 1: delete then edit
  const r1 = applyPatch(
    applyPatch(baseReplica, deletePatch, ServerSeq.make(1)),
    editPatch,
    ServerSeq.make(2),
  );
  // Order 2: edit then delete

  const r2 = applyPatch(
    applyPatch(baseReplica, editPatch, ServerSeq.make(1)),
    deletePatch,
    ServerSeq.make(2),
  );

  const d1 = normalizeReplica(r1);
  const d2 = normalizeReplica(r2);

  assert.isTrue(isDesign(d1));
  assert.isTrue(isDesign(d2));
  assert.isUndefined(d1.pages[0].layers.find((l) => l.id === targetId));
  assert.strictEqual(canonicalDesignJson(d1), canonicalDesignJson(d2));
});

it("reattaches children concurrently added to a deleted frame to the nearest surviving ancestor or page root", () => {
  const outer = newLayer(LayerId.make("outer"), "Frame", { x: 0, y: 0, width: 500, height: 500 });

  const inner = newLayer(
    LayerId.make("inner"),
    "Frame",
    { x: 20, y: 20, width: 200, height: 200 },
    outer.id,
  );

  const base = fromSheet({ version: 1, name: "Nested", layers: [outer, inner] });
  const baseReplica = designToReplica(base);

  // Client A deletes inner frame
  const afterDelete = fromSheet({ version: 1, name: "Nested", layers: [outer] });
  const patchDelete = diffReplica(baseReplica, afterDelete, makeOpId("a", 1));

  // Client B adds a pinned child inside inner
  const child = {
    ...newLayer(
      LayerId.make("child"),
      "Rectangle",
      { x: 10, y: 10, width: 40, height: 40 },
      inner.id,
    ),
    pins: { horizontal: "start" as const, vertical: "start" as const },
  };

  const afterAdd = fromSheet({ version: 1, name: "Nested", layers: [outer, inner, child] });
  const patchAdd = diffReplica(baseReplica, afterAdd, makeOpId("b", 1));

  const merged1 = normalizeReplica(
    applyPatch(
      applyPatch(baseReplica, patchDelete, ServerSeq.make(1)),
      patchAdd,
      ServerSeq.make(2),
    ),
  );

  const merged2 = normalizeReplica(
    applyPatch(
      applyPatch(baseReplica, patchAdd, ServerSeq.make(1)),
      patchDelete,
      ServerSeq.make(2),
    ),
  );

  assert.isTrue(isDesign(merged1));
  assert.strictEqual(canonicalDesignJson(merged1), canonicalDesignJson(merged2));
  const survivedChild = merged1.pages[0].layers.find((l) => l.id === child.id);
  assert.isDefined(survivedChild);
  assert.strictEqual(survivedChild.parent, outer.id);

  // Now also delete outer -> child reattaches to page root and pins are cleared cleanly
  const deleteOuter = diffReplica(
    baseReplica,
    fromSheet({ version: 1, name: "Nested", layers: [] }),
    makeOpId("a", 2),
  );

  const rootAttached = normalizeReplica(
    applyPatch(
      applyPatch(baseReplica, deleteOuter, ServerSeq.make(1)),
      patchAdd,
      ServerSeq.make(2),
    ),
  );

  assert.isTrue(isDesign(rootAttached));
  const atRoot = rootAttached.pages[0].layers.find((l) => l.id === child.id);
  assert.isDefined(atRoot);
  assert.strictEqual(atRoot.parent, null);
  assert.isUndefined(atRoot.pins);
});

it("ignores the later move when two concurrent moves would form a cycle", () => {
  const frameA = newLayer(LayerId.make("frame-a"), "Frame", {
    x: 0,
    y: 0,
    width: 300,
    height: 300,
  });

  const frameB = newLayer(LayerId.make("frame-b"), "Frame", {
    x: 400,
    y: 0,
    width: 300,
    height: 300,
  });

  const base = fromSheet({ version: 1, name: "Cycles", layers: [frameA, frameB] });
  const baseReplica = designToReplica(base);

  // Move B into A (earlier seq 1)
  const moveBIntoA = diffReplica(
    baseReplica,
    fromSheet({ version: 1, name: "Cycles", layers: [frameA, { ...frameB, parent: frameA.id }] }),
    makeOpId("a", 1),
  );

  // Concurrently move A into B (later seq 2)
  const moveAIntoB = diffReplica(
    baseReplica,
    fromSheet({ version: 1, name: "Cycles", layers: [frameB, { ...frameA, parent: frameB.id }] }),
    makeOpId("b", 1),
  );

  const after1 = applyPatch(baseReplica, moveBIntoA, ServerSeq.make(1));
  const after2 = applyPatch(after1, moveAIntoB, ServerSeq.make(2));
  const design = normalizeReplica(after2);

  assert.isTrue(isDesign(design));
  const outA = design.pages[0].layers.find((l) => l.id === frameA.id);
  const outB = design.pages[0].layers.find((l) => l.id === frameB.id);
  assert.strictEqual(outA?.parent, null);
  assert.strictEqual(outB?.parent, frameA.id);
});

it.effect("resolves dangling tokens, aliases, theme modes, components, and duplicate names", () =>
  Effect.gen(function* () {
    const base = starterDesign();
    const dark = ThemeModeId.make("dark");
    const primary = ColorTokenId.make("primary");
    const accent = ColorTokenId.make("accent");
    const gapVar = NumberVariableId.make("gap");

    let doc = yield* changeTheme(base, { kind: "create", id: dark, name: "Dark" });
    doc = yield* changeColorToken(doc, {
      kind: "define",
      id: primary,
      name: "Brand",
      value: "#112233",
    });
    doc = yield* changeColorToken(doc, {
      kind: "define",
      id: accent,
      name: "Accent",
      value: "#445566",
    });
    doc = yield* changeColorToken(doc, {
      kind: "alias",
      id: accent,
      name: "Accent",
      target: primary,
    });
    doc = yield* changeColorToken(doc, {
      kind: "bind",
      id: primary,
      layerId: LayerId.make("rect-1"),
    });
    doc = yield* changeNumberVariable(doc, {
      kind: "define",
      id: gapVar,
      name: "Width",
      value: 120,
    });
    doc = yield* changeNumberVariable(doc, {
      kind: "bind",
      id: gapVar,
      layerId: LayerId.make("rect-1"),
      property: "width",
    });

    // Promote frame-a to a component and instantiate it
    doc = yield* changeComponent(doc, { kind: "promote", id: LayerId.make("frame-a") });
    doc = yield* changeComponent(doc, {
      kind: "instantiate",
      id: LayerId.make("inst-1"),
      source: LayerId.make("frame-a"),
      parent: null,
      x: 900,
      y: 0,
    });

    const rep = designToReplica(doc);

    // Concurrently: delete primary color token, delete dark mode, delete component main frame-a,
    // and add a duplicate-named color token.
    const patch: SyncPatch = {
      opId: makeOpId("c1", 1),
      ops: [
        { op: "colorToken.alive", id: primary, value: false },
        { op: "themeMode.alive", id: dark, value: false },
        { op: "layer.alive", id: LayerId.make("frame-a"), value: false },
        {
          op: "colorToken.create",
          id: ColorTokenId.make("accent-dup"),
          name: "Accent",
          value: "#778899",
          order: OrderKey.make("z"),
        },
      ],
    };

    const normalized = normalizeReplica(applyPatch(rep, patch, ServerSeq.make(1)));
    assert.isTrue(isDesign(normalized));

    // Accent unlinked its dangling alias to primary; duplicate Accent got deterministic suffix "Accent 2"
    const names = (normalized.colorTokens ?? []).map((t) => t.name);
    assert.deepEqual(names, ["Accent", "Accent 2"]);
    assert.isUndefined(normalized.colorTokens?.[0]?.alias);
    assert.isUndefined(normalized.themeMode);

    // Instance detached cleanly into ordinary layers when its component main was deleted
    const inst = normalized.pages[0].layers.find((l) => l.id === LayerId.make("inst-1"));
    assert.isDefined(inst);
    assert.isUndefined(inst.instanceOf);
  }),
);

it("synthesizes a valid fallback page if all pages are concurrently deleted", () => {
  const base = starterDesign();
  const rep = designToReplica(base);
  const pageId = base.pages[0].id;

  const after = applyPatch(
    rep,
    { opId: makeOpId("a", 1), ops: [{ op: "page.alive", id: pageId, value: false }] },
    ServerSeq.make(1),
  );

  const normalized = normalizeReplica(after);
  assert.isTrue(isDesign(normalized));
  assert.strictEqual(normalized.pages.length, 1);
});

it("operation-based undo reverts only local registers and never reverts remote collaborators", () => {
  const base = starterDesign();
  const r0 = designToReplica(base);
  const rectId = LayerId.make("rect-1");
  const textId = LayerId.make("text-1");

  // User A moves rect-1.x from 20 -> 150
  const aDoc = withSheet(
    base,
    apply(
      { version: 1, name: base.name, layers: base.pages[0].layers },
      {
        kind: "change",
        edits: new Map([[rectId, { x: 150 }]]),
      },
    ),
  );

  const patchA = diffReplica(r0, aDoc, makeOpId("a", 1));
  const undoDeltasA = captureUndoEntry(r0, patchA);
  const r1 = applyPatch(r0, patchA, ServerSeq.make(1));

  // User B concurrently edits rect-1.fill and text-1.x
  const bDoc = withSheet(
    replicaToDesign(r1),
    apply(
      { version: 1, name: base.name, layers: replicaToDesign(r1).pages[0].layers },
      {
        kind: "change",
        edits: new Map([
          [rectId, { fill: "#ff0055" }],
          [textId, { x: 333 }],
        ]),
      },
    ),
  );

  const patchB = diffReplica(r1, bDoc, makeOpId("b", 1));
  const r2 = applyPatch(r1, patchB, ServerSeq.make(2));

  // User A hits Undo: rect-1.x reverts to 20, while B's rect-1.fill and text-1.x remain intact!
  const { patch: undoPatchA, inverse: redoDeltasA } = buildUndoPatch(
    r2,
    undoDeltasA,
    makeOpId("a", 2),
  );

  const r3 = applyPatch(r2, undoPatchA, ServerSeq.make(3));
  const d3 = normalizeReplica(r3);
  assert.isTrue(isDesign(d3));
  const rect3 = d3.pages[0].layers.find((l) => l.id === rectId);
  const text3 = d3.pages[0].layers.find((l) => l.id === textId);
  assert.strictEqual(rect3?.x, 20);
  assert.strictEqual(rect3?.fill, "#ff0055");
  assert.strictEqual(text3?.x, 333);

  // Now User B edits rect-1.x to 250; User A hits Redo -> rect-1.x is no longer 20 so Redo does NOT clobber B!
  const bOverwrite = diffReplica(
    r3,
    withSheet(
      d3,
      apply(
        { version: 1, name: d3.name, layers: d3.pages[0].layers },
        {
          kind: "change",
          edits: new Map([[rectId, { x: 250 }]]),
        },
      ),
    ),
    makeOpId("b", 2),
  );

  const r4 = applyPatch(r3, bOverwrite, ServerSeq.make(4));
  const { patch: redoPatchA } = buildUndoPatch(r4, redoDeltasA, makeOpId("a", 3));
  assert.strictEqual(redoPatchA.ops.length, 0);
  const d5 = normalizeReplica(applyPatch(r4, redoPatchA, ServerSeq.make(5)));
  assert.strictEqual(d5.pages[0].layers.find((l) => l.id === rectId)?.x, 250);
});

const ActionStep = Schema.Struct({
  replica: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  action: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 11 })),
  target: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 })),
  value: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  deliver: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
});

type ActionStep = typeof ActionStep.Type;

const palette = ["#112233", "#e63946", "#2a9d8f", "#f4a261", "#6346ed", "#264653"] as const;

type SimulatedClient = {
  readonly id: ClientId;
  nextOpSeq: number;
  confirmedSeq: number;
  confirmed: Replica;
  pending: SyncPatch[];
  online: boolean;
  inbox: ConfirmedPatch[];
};

function makeLocalEdit(
  client: SimulatedClient,
  step: ActionStep,
  stepIndex: number,
): SyncPatch | null {
  const effective = rebasePending(client.confirmed, client.pending);
  const current = normalizeReplica(effective);
  const page = current.pages[step.target % current.pages.length];

  if (page === undefined) return null;
  const pageDoc: DesignFile = { ...current, activePageId: page.id };
  const sheet = { version: 1 as const, name: pageDoc.name, layers: page.layers };
  const layers = page.layers;
  const frames = layers.filter((l) => l.kind === "Frame" && l.group !== true);

  let nextDesign: DesignFile = pageDoc;

  switch (step.action) {
    case 0: {
      // Add a Rectangle or Text inside a random frame or page root
      const parent =
        frames.length > 0 && step.value % 2 === 0
          ? (frames[step.target % frames.length]?.id ?? null)
          : null;

      const kind = step.value % 3 === 0 ? "Text" : "Rectangle";
      const id = LayerId.make(client.id + "-l-" + String(stepIndex));

      const layer = newLayer(
        id,
        kind,
        {
          x: (step.value % 200) + 10,
          y: ((step.value * 7) % 200) + 10,
          width: (step.value % 120) + 20,
          height: ((step.value * 3) % 100) + 20,
        },
        parent,
      );

      nextDesign = withSheet(pageDoc, apply(sheet, { kind: "add", layers: [layer] }));
      break;
    }

    case 1: {
      // Add a new Frame at root
      const id = LayerId.make(client.id + "-f-" + String(stepIndex));

      const frame = newLayer(id, "Frame", {
        x: step.value % 400,
        y: (step.value * 5) % 300,
        width: 240,
        height: 200,
      });

      nextDesign = withSheet(pageDoc, apply(sheet, { kind: "add", layers: [frame] }));
      break;
    }

    case 2: {
      // Move a layer's x/y
      const layer = layers[step.target % Math.max(1, layers.length)];

      if (layer === undefined) return null;

      nextDesign = withSheet(
        pageDoc,
        apply(sheet, {
          kind: "change",
          edits: new Map([[layer.id, { x: step.value % 500, y: (step.value * 3) % 400 }]]),
        }),
      );
      break;
    }

    case 3: {
      // Change fill and opacity
      const layer = layers[step.target % Math.max(1, layers.length)];

      if (layer === undefined) return null;
      const color = palette[step.value % palette.length] ?? "#112233";

      nextDesign = withSheet(
        pageDoc,
        apply(sheet, {
          kind: "change",
          edits: new Map([
            [layer.id, { fill: color, opacity: Math.max(0.1, (step.value % 10) / 10) }],
          ]),
        }),
      );
      break;
    }

    case 4: {
      // Change width/height/name
      const layer = layers[step.target % Math.max(1, layers.length)];

      if (layer === undefined) return null;

      nextDesign = withSheet(
        pageDoc,
        apply(sheet, {
          kind: "change",
          edits: new Map([
            [
              layer.id,
              {
                width: (step.value % 300) + 20,
                height: ((step.value * 2) % 240) + 20,
                name: "N-" + String(step.value),
              },
            ],
          ]),
        }),
      );
      break;
    }

    case 5: {
      // Delete a layer
      const layer = layers[step.target % Math.max(1, layers.length)];

      if (layer === undefined) return null;
      nextDesign = withSheet(pageDoc, apply(sheet, { kind: "remove", ids: new Set([layer.id]) }));
      break;
    }

    case 6: {
      // Reparent a layer into another frame or page root
      const layer = layers[step.target % Math.max(1, layers.length)];

      if (layer === undefined) return null;
      const candidateFrame = frames[step.value % Math.max(1, frames.length)];

      const newParent =
        candidateFrame !== undefined && candidateFrame.id !== layer.id && step.value % 3 !== 0
          ? candidateFrame.id
          : null;

      const reparented = apply(sheet, {
        kind: "reparent",
        parent: newParent,
        placements: new Map([[layer.id, { x: layer.x, y: layer.y, rotation: layer.rotation }]]),
      });

      nextDesign = withSheet(pageDoc, reparented);
      break;
    }

    case 7: {
      // Reorder a layer among its siblings
      const layer = layers[step.target % Math.max(1, layers.length)];

      if (layer === undefined) return null;
      const dir = step.value % 2 === 0 ? "front" : "back";
      nextDesign = withSheet(
        pageDoc,
        apply(sheet, { kind: "order", ids: new Set([layer.id]), direction: dir }),
      );
      break;
    }

    case 8: {
      // Add or rename a page
      if (step.value % 2 === 0 && pageDoc.pages.length < 4) {
        nextDesign = changePage(pageDoc, {
          kind: "add",
          id: PageId.make(client.id + "-p-" + String(stepIndex)),
          name: "Page " + String(step.value),
        });
      } else {
        nextDesign = changePage(pageDoc, {
          kind: "rename",
          id: page.id,
          name: "P-" + String(step.value),
        });
      }

      break;
    }

    case 9: {
      // Delete a page (if > 1)
      if (pageDoc.pages.length > 1) {
        nextDesign = changePage(pageDoc, { kind: "delete", id: page.id });
      }

      break;
    }

    case 10: {
      // Rename document
      nextDesign = { ...pageDoc, name: "Doc-" + String(step.value) };
      break;
    }

    case 11: {
      // Toggle offline / online for this client
      client.online = !client.online;

      return null;
    }
  }

  if (!isDesign(nextDesign)) return null;
  const opId: OpId = { clientId: client.id, seq: OperationSeq.make(client.nextOpSeq) };
  const patch = diffReplica(effective, nextDesign, opId);

  if (patch.ops.length === 0) return null;
  client.nextOpSeq += 1;

  // Verify wire JSON round trip on every generated patch.
  return decodeSyncPatch(encodeSyncPatch(patch));
}

it.prop(
  "3 concurrent replicas with random delays, duplicates, and offline gaps converge to byte-identical valid canonical JSON",
  [Schema.Array(ActionStep).check(Schema.isMinLength(5), Schema.isMaxLength(45))],
  ([steps]) => {
    const initial = starterDesign();
    const initialReplica = designToReplica(initial);

    let serverReplica = initialReplica;
    let serverSeq = 0;
    const serverApplied = new Map<string, ConfirmedPatch>();
    const serverLog: ConfirmedPatch[] = [];

    const clients: SimulatedClient[] = [0, 1, 2].map((idx) => ({
      id: ClientId.make("client-" + String(idx)),
      nextOpSeq: 1,
      confirmedSeq: 0,
      confirmed: initialReplica,
      pending: [],
      online: true,
      inbox: [],
    }));

    function serverAccept(patch: SyncPatch): ConfirmedPatch {
      const key = patch.opId.clientId + ":" + String(patch.opId.seq);
      const existing = serverApplied.get(key);

      if (existing !== undefined) return existing;
      serverSeq += 1;
      const seq = ServerSeq.make(serverSeq);
      serverReplica = applyPatch(serverReplica, patch, seq);
      const confirmed: ConfirmedPatch = { serverSeq: seq, patch };
      serverApplied.set(key, confirmed);
      serverLog.push(confirmed);

      for (const peer of clients) {
        if (peer.online) {
          peer.inbox.push(confirmed);

          // Randomly inject duplicate broadcast deliveries.
          if (serverSeq % 5 === 0) peer.inbox.push(confirmed);
        }
      }

      return confirmed;
    }

    function deliverOne(client: SimulatedClient): void {
      const msg = client.inbox.shift();

      if (msg === undefined) return;

      if (msg.serverSeq <= client.confirmedSeq) return;
      client.confirmed = applyPatch(client.confirmed, msg.patch, msg.serverSeq);
      client.confirmedSeq = msg.serverSeq;
      client.pending = client.pending.filter(
        (p) => !(p.opId.clientId === msg.patch.opId.clientId && p.opId.seq === msg.patch.opId.seq),
      );
    }

    for (const [idx, step] of steps.entries()) {
      const client = clients[step.replica];

      if (client === undefined) continue;
      const wasOnline = client.online;
      const patch = makeLocalEdit(client, step, idx);

      if (patch !== null) {
        client.pending.push(patch);

        if (client.online) {
          serverAccept(patch);

          // Randomly simulate client resending the same opId (must be a server no-op).
          if (step.deliver === 0) serverAccept(patch);
        }
      }

      // On reconnect, catch up missed log entries and flush pending patches.
      if (!wasOnline && client.online) {
        for (const entry of serverLog) {
          if (entry.serverSeq > client.confirmedSeq) client.inbox.push(entry);
        }

        for (const pendingPatch of client.pending) serverAccept(pendingPatch);
      }

      // Partial/delayed delivery to a peer
      const receiver = clients[step.deliver % clients.length];

      if (receiver !== undefined && receiver.online) deliverOne(receiver);
    }

    // Final sync: bring all 3 clients online, replay pending patches, drain all confirmed log entries.
    for (const client of clients) {
      client.online = true;

      for (const pendingPatch of client.pending) serverAccept(pendingPatch);
    }

    for (const client of clients) {
      for (const entry of serverLog) {
        if (entry.serverSeq > client.confirmedSeq) {
          client.confirmed = applyPatch(client.confirmed, entry.patch, entry.serverSeq);
          client.confirmedSeq = entry.serverSeq;
          client.pending = client.pending.filter(
            (p) =>
              !(
                p.opId.clientId === entry.patch.opId.clientId && p.opId.seq === entry.patch.opId.seq
              ),
          );
        }
      }

      assert.strictEqual(client.pending.length, 0);
    }

    const expected = normalizeReplica(serverReplica);
    assert.isTrue(isDesign(expected));
    const expectedJson = canonicalDesignJson(expected);

    // Check zero duplicate IDs and zero orphan nodes across all pages.
    const seenLayerIds = new Set<LayerId>();

    for (const page of expected.pages) {
      const frames = new Set<LayerId>();

      for (const layer of page.layers) {
        assert.isFalse(seenLayerIds.has(layer.id));
        seenLayerIds.add(layer.id);

        if (layer.parent !== null) assert.isTrue(frames.has(layer.parent));

        if (layer.kind === "Frame") frames.add(layer.id);
      }
    }

    for (const client of clients) {
      const design = normalizeReplica(rebasePending(client.confirmed, client.pending));
      assert.isTrue(isDesign(design));
      assert.strictEqual(canonicalDesignJson(design), expectedJson);
    }
  },
  { timeout: 20_000 },
);

it("preserves slotId on non-Frame variant children through replica normalization", () => {
  const base = starterDesign();

  const promoted = Effect.runSync(
    changeComponent(base, { kind: "promote", id: LayerId.make("frame-a") }),
  );

  const withVariant = Effect.runSync(
    changeComponent(promoted, {
      kind: "variant",
      id: LayerId.make("variant-compact"),
      source: LayerId.make("frame-a"),
      axis: "Size",
      option: "Compact",
      defaultValue: "Regular",
    }),
  );

  const normalized = normalizeReplica(designToReplica(withVariant));
  assert.isTrue(isDesign(normalized));

  const variantChildren = normalized.pages[0].layers.filter(
    (l) => l.parent === LayerId.make("variant-compact"),
  );

  assert.strictEqual(variantChildren.length, 2);

  for (const child of variantChildren) {
    assert.isDefined(child.slotId);
  }
});

it("diffDesigns convenience wrapper round-trips cleanly", () => {
  const before = starterDesign();
  const after = { ...before, name: "Renamed" };
  const patch = diffDesigns(before, after, makeOpId("c1", 1));
  const merged = normalizeReplica(applyPatch(designToReplica(before), patch, ServerSeq.make(1)));
  assert.strictEqual(canonicalDesignJson(merged), canonicalDesignJson(after));
});

const ValidDocSeed = Schema.Struct({
  extraPages: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  includeDivider: Schema.Boolean,
  activePagePick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  themeCount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  activeThemePick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  useColorAlias: Schema.Boolean,
  useTypographyToken: Schema.Boolean,
  useNumberBindings: Schema.Boolean,
  includeComponents: Schema.Boolean,
  includeVariant: Schema.Boolean,
  includeInstanceOverride: Schema.Boolean,
  includeBreakpoints: Schema.Boolean,
  activateBreakpoint: Schema.Boolean,
  includeRichText: Schema.Boolean,
  includePathAndEffects: Schema.Boolean,
  accentIndex: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
});

type ValidDocSeed = typeof ValidDocSeed.Type;

function buildValidDocument(seed: ValidDocSeed): DesignFile {
  const mainFrameId = LayerId.make("artboard-main");
  const cardTextId = LayerId.make("card-title");
  const cardBadgeId = LayerId.make("card-badge");
  const extraFrameId = LayerId.make("artboard-extra");
  const accent = palette[seed.accentIndex % palette.length] ?? "#6346ed";

  const mainFrame = {
    ...newLayer(mainFrameId, "Frame", { x: 0, y: 0, width: 420, height: 320 }),
    name: "Card",
    fill: "#ffffff",
    radius: 12,
    ...(seed.includePathAndEffects && {
      filters: [
        {
          kind: "blur" as const,
          target: "layer" as const,
          visible: true,
          value: 2,
          unit: "px" as const,
        },
        {
          kind: "blur" as const,
          target: "backdrop" as const,
          visible: true,
          value: 4,
          unit: "px" as const,
        },
        {
          kind: "contrast" as const,
          target: "layer" as const,
          visible: true,
          value: 120,
          unit: "%" as const,
        },
      ],
      blendMode: "multiply" as const,
      shadows: [
        {
          inset: false,
          visible: true,
          x: 0,
          y: 4,
          blur: 12,
          spread: 0,
          color: "#000000",
          opacity: 0.15,
        },
      ],
      border: { color: "#d4d4d8", width: 1, placement: "inside" as const },
    }),
  };

  const titleText = "Hello Draftroom Multiplayer";

  const runs = seed.includeRichText
    ? styleRange(titleText, styleRange(titleText, [], 0, 5, { bold: true, color: accent }), 6, 15, {
        italic: true,
        decoration: "underline",
        href: SafeUrl.make("https://draftroom.dev"),
      })
    : undefined;

  const cardText = {
    ...newLayer(cardTextId, "Text", { x: 24, y: 24, width: 260, height: 42 }, mainFrameId),
    name: "Title",
    text: titleText,
    fontSize: 20,
    ...(runs !== undefined && { runs }),
  };

  const cardBadge = {
    ...newLayer(cardBadgeId, "Rectangle", { x: 24, y: 84, width: 96, height: 32 }, mainFrameId),
    name: "Badge",
    fill: accent,
    radius: 8,
  };

  const baseLayers = [mainFrame, cardText, cardBadge];

  if (seed.includePathAndEffects) {
    baseLayers.push(
      newLayer(
        LayerId.make("vector-icon"),
        "Path",
        { x: 140, y: 84, width: 48, height: 48 },
        mainFrameId,
      ),
    );
  }

  baseLayers.push(newLayer(extraFrameId, "Frame", { x: 500, y: 0, width: 375, height: 640 }));

  let doc = fromSheet({ version: 1, name: "Generated Valid Doc", layers: baseLayers });

  // Pages & dividers
  const pageIds: PageId[] = [doc.pages[0].id];

  for (let i = 0; i < seed.extraPages; i++) {
    const pid = PageId.make("page-" + String(i + 2));
    doc = changePage(doc, { kind: "add", id: pid, name: "Page " + String(i + 2) });
    pageIds.push(pid);
  }

  if (seed.includeDivider && pageIds.length > 1) {
    const afterPage = pageIds[0];

    if (afterPage !== undefined) {
      doc = changePage(doc, {
        kind: "insertDivider",
        id: DividerId.make("div-main"),
        after: afterPage,
      });
    }
  }

  // Return to first page while authoring layers/tokens/components.
  const primaryPage = pageIds[0];

  if (primaryPage !== undefined) doc = changePage(doc, { kind: "select", id: primaryPage });

  // Theme modes
  const darkId = ThemeModeId.make("mode-dark");
  const hcId = ThemeModeId.make("mode-hc");

  if (seed.themeCount >= 1) {
    doc = Effect.runSync(changeTheme(doc, { kind: "create", id: darkId, name: "Dark" }));
  }

  if (seed.themeCount >= 2) {
    doc = Effect.runSync(changeTheme(doc, { kind: "create", id: hcId, name: "High Contrast" }));
  }

  if (seed.themeCount >= 1 && seed.activeThemePick === 1) {
    doc = Effect.runSync(changeTheme(doc, { kind: "document", mode: darkId }));
  } else if (seed.themeCount >= 2 && seed.activeThemePick === 2) {
    doc = Effect.runSync(changeTheme(doc, { kind: "document", mode: hcId }));
  }

  // Color tokens (+ optional alias + mode override)
  const brandId = ColorTokenId.make("tok-brand");
  const surfaceId = ColorTokenId.make("tok-surface");

  doc = Effect.runSync(
    changeColorToken(doc, { kind: "define", id: brandId, name: "Brand", value: accent }),
  );

  if (seed.themeCount >= 1) {
    doc = Effect.runSync(
      changeColorToken(doc, {
        kind: "edit",
        id: brandId,
        name: "Brand",
        modeId: darkId,
        value: "#1f2937",
      }),
    );
  }

  if (seed.useColorAlias) {
    doc = Effect.runSync(
      changeColorToken(doc, {
        kind: "define",
        id: surfaceId,
        name: "Surface",
        value: accent,
      }),
    );
    doc = Effect.runSync(
      changeColorToken(doc, {
        kind: "alias",
        id: surfaceId,
        name: "Surface",
        target: brandId,
      }),
    );
    doc = Effect.runSync(
      changeColorToken(doc, { kind: "bind", id: surfaceId, layerId: cardBadgeId }),
    );
  } else {
    doc = Effect.runSync(
      changeColorToken(doc, { kind: "bind", id: brandId, layerId: cardBadgeId }),
    );
  }

  // Typography tokens
  if (seed.useTypographyToken) {
    const headingId = TypographyTokenId.make("tok-heading");
    doc = Effect.runSync(
      changeTypographyToken(doc, {
        kind: "define",
        id: headingId,
        name: "Heading",
        value: {
          fontSize: 22,
          typography: {
            family: "Inter Variable",
            weight: 700,
            italic: false,
            lineHeight: "1.2",
            letterSpacing: "-2%",
            align: "left",
            transform: "none",
            decoration: "none",
            overflow: "visible",
            lines: 2,
          },
        },
      }),
    );
    doc = Effect.runSync(
      changeTypographyToken(doc, { kind: "bind", id: headingId, layerId: cardTextId }),
    );
  }

  // Number variables
  if (seed.useNumberBindings) {
    const radiusVar = NumberVariableId.make("num-radius");
    doc = Effect.runSync(
      changeNumberVariable(doc, {
        kind: "define",
        id: radiusVar,
        name: "Card Radius",
        value: 16,
      }),
    );
    doc = Effect.runSync(
      changeNumberVariable(doc, {
        kind: "bind",
        id: radiusVar,
        layerId: cardBadgeId,
        property: "radius",
      }),
    );
  }

  // Breakpoints on the extra artboard
  if (seed.includeBreakpoints) {
    const mobileBp = BreakpointId.make("bp-mobile");
    const desktopBp = BreakpointId.make("bp-desktop");

    let sheet = { version: 1 as const, name: doc.name, layers: doc.pages[0].layers };
    sheet = Effect.runSync(
      changeBreakpoint(sheet, {
        kind: "add",
        artboardId: extraFrameId,
        breakpoint: { id: mobileBp, label: "Mobile", width: 375 },
        activate: seed.activateBreakpoint,
      }),
    );
    sheet = Effect.runSync(
      changeBreakpoint(sheet, {
        kind: "add",
        artboardId: extraFrameId,
        breakpoint: { id: desktopBp, label: "Desktop", width: 1280 },
      }),
    );
    doc = withSheet(doc, sheet);
  }

  // Components, variants, and instances
  if (seed.includeComponents) {
    doc = Effect.runSync(changeComponent(doc, { kind: "promote", id: mainFrameId }));
    doc = Effect.runSync(
      changeComponent(doc, {
        kind: "property",
        id: mainFrameId,
        property: {
          kind: "text",
          id: ComponentPropId.make("prop-title"),
          name: "Heading",
          slot: cardTextId,
        },
      }),
    );

    const variantFrameId = LayerId.make("card-variant-compact");

    if (seed.includeVariant) {
      doc = Effect.runSync(
        changeComponent(doc, {
          kind: "variant",
          id: variantFrameId,
          source: mainFrameId,
          axis: "Density",
          option: "Compact",
          defaultValue: "Regular",
        }),
      );
    }

    const instId = LayerId.make("card-instance-1");
    doc = Effect.runSync(
      changeComponent(doc, {
        kind: "instantiate",
        id: instId,
        source: seed.includeVariant ? variantFrameId : mainFrameId,
        parent: null,
        x: 960,
        y: 0,
      }),
    );

    if (seed.includeInstanceOverride) {
      doc = Effect.runSync(
        changeComponent(doc, {
          kind: "override",
          id: instId,
          slot: cardTextId,
          value: { text: "Overridden Instance Title" },
        }),
      );
    }
  }

  // Pick final active page
  const chosenPage = pageIds[seed.activePagePick % pageIds.length];

  if (chosenPage !== undefined) doc = changePage(doc, { kind: "select", id: chosenPage });

  return doc;
}

it.prop(
  "replicaToDesign(designToReplica(doc)) equals doc for any valid document with components, variants, breakpoints, tokens, themes, and rich text",
  [ValidDocSeed],
  ([seed]) => {
    const doc = buildValidDocument(seed);
    assert.isTrue(isDesign(doc));

    const roundTripped = replicaToDesign(designToReplica(doc), doc.activePageId);
    assert.isTrue(isDesign(roundTripped));
    assert.strictEqual(canonicalDesignJson(roundTripped), canonicalDesignJson(doc));
    assert.deepEqual(roundTripped, doc);
  },
);

it("syncs the filters register independently of other layer registers and supports unsetting it", () => {
  const base = starterDesign();
  const baseReplica = designToReplica(base);
  const rectId = LayerId.make("rect-1");

  const withFilters = withSheet(
    base,
    apply(
      { version: 1, name: base.name, layers: base.pages[0].layers },
      {
        kind: "change",
        edits: new Map([
          [
            rectId,
            {
              filters: [
                { kind: "blur", target: "layer", visible: true, value: 6, unit: "px" },
                { kind: "saturate", target: "backdrop", visible: true, value: 140, unit: "%" },
              ],
            },
          ],
        ]),
      },
    ),
  );

  const withFill = withSheet(
    base,
    apply(
      { version: 1, name: base.name, layers: base.pages[0].layers },
      {
        kind: "change",
        edits: new Map([[rectId, { fill: "#2a9d8f" }]]),
      },
    ),
  );

  const patchFilters = decodeSyncPatch(
    encodeSyncPatch(diffReplica(baseReplica, withFilters, makeOpId("a", 1))),
  );

  const patchFill = decodeSyncPatch(
    encodeSyncPatch(diffReplica(baseReplica, withFill, makeOpId("b", 1))),
  );

  const mergedReplica = applyPatch(
    applyPatch(baseReplica, patchFilters, ServerSeq.make(1)),
    patchFill,
    ServerSeq.make(2),
  );

  const merged = normalizeReplica(mergedReplica);
  assert.isTrue(isDesign(merged));
  const mergedRect = merged.pages[0].layers.find((layer) => layer.id === rectId);
  assert.strictEqual(mergedRect?.fill, "#2a9d8f");
  assert.strictEqual(mergedRect?.filters?.length, 2);
  assert.strictEqual(mergedRect?.filters?.[0]?.kind, "blur");

  // Removing filters emits layer.unset and clears the register cleanly.
  const clearedDoc = withSheet(merged, {
    version: 1,
    name: merged.name,
    layers: merged.pages[0].layers.map((layer) =>
      layer.id === rectId ? Struct.omit(layer, ["filters"]) : layer,
    ),
  });

  const clearPatch = diffReplica(mergedReplica, clearedDoc, makeOpId("a", 2));
  assert.isTrue(clearPatch.ops.some((op) => op.op === "layer.unset" && op.field === "filters"));

  const cleared = normalizeReplica(applyPatch(mergedReplica, clearPatch, ServerSeq.make(3)));
  assert.isTrue(isDesign(cleared));
  assert.isUndefined(cleared.pages[0].layers.find((layer) => layer.id === rectId)?.filters);
});

it("syncs a page color, keeps other page edits and reverts only the local change", () => {
  const base = starterDesign();
  const baseReplica = designToReplica(base);
  const page = base.pages[0];
  const fill = { color: "#123456", opacity: 0.5 };
  const colored: DesignFile = { ...base, pages: [{ ...page, fill }] };
  const renamed: DesignFile = { ...base, pages: [{ ...page, name: "Renamed" }] };

  assert.deepEqual(replicaToDesign(designToReplica(colored), base.activePageId), colored);

  const colorPatch = decodeSyncPatch(
    encodeSyncPatch(diffReplica(baseReplica, colored, makeOpId("a", 1))),
  );

  const merged = applyPatch(
    applyPatch(baseReplica, colorPatch, ServerSeq.make(1)),
    diffReplica(baseReplica, renamed, makeOpId("b", 1)),
    ServerSeq.make(2),
  );

  assert.deepEqual(normalizeReplica(merged).pages[0].fill, fill);
  assert.strictEqual(normalizeReplica(merged).pages[0].name, "Renamed");

  const { patch, inverse } = buildUndoPatch(
    merged,
    captureUndoEntry(baseReplica, colorPatch),
    makeOpId("a", 2),
  );

  const undone = applyPatch(merged, patch, ServerSeq.make(3));

  assert.isUndefined(normalizeReplica(undone).pages[0].fill);
  assert.strictEqual(normalizeReplica(undone).pages[0].name, "Renamed");

  const redo = buildUndoPatch(undone, inverse, makeOpId("a", 3));
  assert.deepEqual(normalizeReplica(applyPatch(undone, redo.patch)).pages[0].fill, fill);
});

it("keeps the color of a page created in a room", () => {
  const base = starterDesign();
  const fill = { color: "#fafafa", opacity: 1 };

  const added: DesignFile = {
    ...base,
    pages: [...base.pages, { id: PageId.make("second"), name: "Second", fill, layers: [] }],
  };

  const before = designToReplica(base);
  const patch = decodeSyncPatch(encodeSyncPatch(diffReplica(before, added, makeOpId("a", 1))));
  assert.deepEqual(normalizeReplica(applyPatch(before, patch)).pages[1]?.fill, fill);
});

it("syncs flips and the outline as separate layer registers", () => {
  const base = starterDesign();
  const page = base.pages[0];
  const outline = { width: 4, style: "dashed", color: "#e11d48", offset: 6 } as const;

  const changed: DesignFile = {
    ...base,
    pages: [
      {
        ...page,
        layers: page.layers.map((layer) =>
          layer.id === "rect-1"
            ? Object.assign({}, layer, { flipX: true, flipY: true, outline })
            : layer,
        ),
      },
    ],
  };

  const before = designToReplica(base);
  const patch = decodeSyncPatch(encodeSyncPatch(diffReplica(before, changed, makeOpId("a", 1))));

  const rect = normalizeReplica(applyPatch(before, patch)).pages[0].layers.find(
    (layer) => layer.id === "rect-1",
  );

  assert.isDefined(rect);
  assert.isTrue(rect.flipX);
  assert.isTrue(rect.flipY);
  assert.deepEqual(rect.outline, outline);
});

it("syncs, merges, unsets, and undoes otherStyles independently of sibling layer registers", () => {
  const base = starterDesign();
  const page = base.pages[0];
  const rectId = LayerId.make("rect-1");

  const extraStyles = {
    "text-shadow": "0 2px 4px rgba(0, 0, 0, 0.25)",
    "aspect-ratio": "16 / 9",
  };

  // Peer A sets otherStyles while Peer B concurrently renames the same layer.
  const peerADesign: DesignFile = {
    ...base,
    pages: [
      {
        ...page,
        layers: page.layers.map((layer) =>
          layer.id === rectId ? Object.assign({}, layer, { otherStyles: extraStyles }) : layer,
        ),
      },
    ],
  };

  const peerBDesign: DesignFile = {
    ...base,
    pages: [
      {
        ...page,
        layers: page.layers.map((layer) =>
          layer.id === rectId ? Object.assign({}, layer, { name: "Renamed Card" }) : layer,
        ),
      },
    ],
  };

  const r0 = designToReplica(base);
  const patchA = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerADesign, makeOpId("a", 1))));
  const patchB = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerBDesign, makeOpId("b", 1))));
  const undoDeltasA = captureUndoEntry(r0, patchA);

  const mergedReplica = applyPatch(applyPatch(r0, patchA), patchB);

  const mergedRect = normalizeReplica(mergedReplica).pages[0].layers.find(
    (layer) => layer.id === rectId,
  );

  assert.strictEqual(mergedRect?.name, "Renamed Card");
  assert.deepEqual(mergedRect?.otherStyles, extraStyles);

  // Undoing Peer A's patch removes each style it added while preserving Peer B's rename.
  const { patch: undoPatch } = buildUndoPatch(mergedReplica, undoDeltasA, makeOpId("a", 2));
  assert.deepEqual(
    undoPatch.ops,
    Object.keys(extraStyles).map((property) => {
      return { op: "layer.style.set" as const, id: rectId, property, value: null };
    }),
  );

  const afterUndo = normalizeReplica(applyPatch(mergedReplica, undoPatch)).pages[0].layers.find(
    (layer) => layer.id === rectId,
  );

  assert.strictEqual(afterUndo?.name, "Renamed Card");
  assert.isUndefined(afterUndo?.otherStyles);
});

it("undoes joined nudges in one step and leaves another person's edit alone", () => {
  const base = designToReplica(starterDesign());
  const id = LayerId.make("rect-1");

  const move = (from: Replica, x: number, seq: number) => {
    const design = replicaToDesign(from);

    const sheet = apply(
      { version: 1, name: design.name, layers: design.pages[0].layers },
      { kind: "change", edits: new Map([[id, { x }]]) },
    );

    const patch = diffReplica(from, withSheet(design, sheet), makeOpId("a", seq));

    return { next: applyPatch(from, patch), entry: captureUndoEntry(from, patch) };
  };

  const x = (replica: Replica) =>
    normalizeReplica(replica).pages[0].layers.find((layer) => layer.id === id)?.x;

  const start = x(base);
  assert.isDefined(start);
  const first = move(base, start + 1, 1);
  const second = move(first.next, start + 2, 2);
  const joined = mergeUndoEntries(first.entry, second.entry, second.next);
  assert.isDefined(joined);

  const { patch, inverse } = buildUndoPatch(second.next, joined, makeOpId("a", 3));
  const undone = applyPatch(second.next, patch);
  assert.strictEqual(x(undone), start);
  const redo = buildUndoPatch(undone, inverse, makeOpId("a", 4));
  assert.strictEqual(x(applyPatch(undone, redo.patch)), start + 2);

  // Someone else moved the layer after the burst, so the undo keeps their position.
  const other = move(second.next, start + 40, 5).next;
  const late = buildUndoPatch(other, joined, makeOpId("a", 6));
  assert.strictEqual(x(applyPatch(other, late.patch)), start + 40);

  // Someone else moved it between two nudges, so each nudge keeps its own undo step.
  const between = move(first.next, start + 40, 7).next;
  const third = move(between, start + 41, 8);
  assert.isUndefined(mergeUndoEntries(first.entry, third.entry, third.next));
});

function layerIn(replica: Replica, id: LayerId) {
  return normalizeReplica(replica).pages[0].layers.find((layer) => layer.id === id);
}

it("joins the steps of one long edit around a move by someone else", () => {
  const base = designToReplica(starterDesign());
  const id = LayerId.make("rect-1");
  let seq = 1;

  const run = (from: Replica, command: Parameters<typeof apply>[1]) => {
    const design = replicaToDesign(from);

    const sheet = apply({ version: 1, name: design.name, layers: design.pages[0].layers }, command);

    const patch = diffReplica(from, withSheet(design, sheet), makeOpId("a", seq++));

    return { next: applyPatch(from, patch), entry: captureUndoEntry(from, patch) };
  };

  const move = (from: Replica, x: number) =>
    run(from, { kind: "change", edits: new Map([[id, { x }]]) });

  const start = layerIn(base, id)?.x;
  assert.isDefined(start);
  const session = { session: true };

  // Ann moves by 1, someone else by 40, and Ann by 1 again.
  const first = move(base, start + 1);
  const other = move(first.next, start + 41).next;
  const second = move(other, start + 42);
  const joined = mergeUndoEntries(first.entry, second.entry, second.next, session);
  assert.isDefined(joined);
  const undo = buildUndoPatch(second.next, joined, makeOpId("a", seq++));
  assert.strictEqual(layerIn(applyPatch(second.next, undo.patch), id)?.x, start + 40);

  // Back at the start there is nothing left to undo.
  const back = move(first.next, start);
  assert.deepEqual(mergeUndoEntries(first.entry, back.entry, back.next, session), []);

  // A new layer takes its later changes with it, also when it goes away again.
  const added = LayerId.make("added");

  const add = run(base, {
    kind: "add",
    layers: [newLayer(added, "Rectangle", { x: 1, y: 2, width: 30, height: 40 })],
  });

  const wider = run(add.next, { kind: "change", edits: new Map([[added, { width: 90 }]]) });
  const whole = mergeUndoEntries(add.entry, wider.entry, wider.next, session);
  assert.isDefined(whole);
  const gone = buildUndoPatch(wider.next, whole, makeOpId("a", seq++));
  const without = applyPatch(wider.next, gone.patch);
  assert.isUndefined(layerIn(without, added));
  const again = buildUndoPatch(without, gone.inverse, makeOpId("a", seq++));
  assert.strictEqual(layerIn(applyPatch(without, again.patch), added)?.width, 90);

  const removed = run(wider.next, { kind: "remove", ids: new Set([added]) });
  assert.deepEqual(mergeUndoEntries(whole, removed.entry, removed.next, session), []);
});

it("does not join undo entries that do more than set layer fields", () => {
  const base = starterDesign();
  const before = designToReplica(base);
  const patch = diffReplica(before, { ...base, name: "Renamed" }, makeOpId("a", 1));
  assert.isUndefined(mergeUndoEntries([], captureUndoEntry(before, patch), before));
});

it("keeps both collaborators' changes when editing different typed theme tokens concurrently", () => {
  const spacingId = ThemeTokenId.make("space-md");
  const radiusId = ThemeTokenId.make("radius-md");
  const bpId = ThemeTokenId.make("bp-lg");
  const base = starterDesign();
  const frameId = LayerId.make("frame-a");
  const rectId = LayerId.make("rect-1");

  let shared = Effect.runSync(
    changeThemeToken(base, {
      kind: "define",
      tokenKind: "spacing",
      id: spacingId,
      name: "md",
      value: 16,
    }),
  );

  shared = Effect.runSync(
    changeThemeToken(shared, {
      kind: "define",
      tokenKind: "radius",
      id: radiusId,
      name: "md",
      value: 8,
    }),
  );
  shared = Effect.runSync(
    changeThemeToken(shared, {
      kind: "bind",
      id: radiusId,
      layerId: rectId,
      property: "radius",
    }),
  );

  const r0 = designToReplica(shared);

  // Peer A edits spacing and creates a breakpoint token.
  let peerA = Effect.runSync(
    changeThemeToken(shared, {
      kind: "edit",
      id: spacingId,
      name: "md",
      value: 24,
    }),
  );

  peerA = Effect.runSync(
    changeThemeToken(peerA, {
      kind: "define",
      tokenKind: "breakpoint",
      id: bpId,
      name: "lg",
      value: 1024,
    }),
  );

  // Peer B concurrently edits radius (bound to rect-1) and binds minWidth on frame-1.
  const ctrId = ThemeTokenId.make("ctr-sm");

  let peerB = Effect.runSync(
    changeThemeToken(shared, {
      kind: "edit",
      id: radiusId,
      name: "md",
      value: 20,
    }),
  );

  peerB = Effect.runSync(
    changeThemeToken(peerB, {
      kind: "define",
      tokenKind: "container",
      id: ctrId,
      name: "sm",
      value: 384,
    }),
  );
  peerB = Effect.runSync(
    changeThemeToken(peerB, {
      kind: "bind",
      id: ctrId,
      layerId: frameId,
      property: "minWidth",
    }),
  );

  const patchA = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerA, makeOpId("alice", 1))));
  const patchB = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerB, makeOpId("bob", 1))));
  const undoA = captureUndoEntry(r0, patchA);

  // Both orders converge to the exact same canonical DesignFile with BOTH edits intact.
  const ab = normalizeReplica(applyPatch(applyPatch(r0, patchA), patchB));
  const ba = normalizeReplica(applyPatch(applyPatch(r0, patchB), patchA));
  assert.strictEqual(canonicalDesignJson(ab), canonicalDesignJson(ba));
  assert.isTrue(isDesign(ab));

  const tokensById = new Map((ab.themeTokens ?? []).map((t) => [t.id, t]));
  assert.strictEqual(tokensById.get(spacingId)?.value, 24);
  assert.strictEqual(tokensById.get(radiusId)?.value, 20);
  assert.strictEqual(tokensById.get(bpId)?.value, 1024);
  assert.strictEqual(tokensById.get(ctrId)?.value, 384);
  assert.strictEqual(ab.pages[0].layers.find((l) => l.id === rectId)?.radius, 20);
  assert.strictEqual(ab.pages[0].layers.find((l) => l.id === frameId)?.widthSizing?.min, 384);

  // Undoing Alice's patch reverts Alice's tokens while leaving Bob's radius & container intact.
  const merged = applyPatch(applyPatch(r0, patchA), patchB);
  const { patch: undoPatch } = buildUndoPatch(merged, undoA, makeOpId("alice", 2));
  const afterUndo = normalizeReplica(applyPatch(merged, undoPatch));
  const afterMap = new Map((afterUndo.themeTokens ?? []).map((t) => [t.id, t]));
  assert.strictEqual(afterMap.get(spacingId)?.value, 16);
  assert.isUndefined(afterMap.get(bpId));
  assert.strictEqual(afterMap.get(radiusId)?.value, 20);
  assert.strictEqual(afterMap.get(ctrId)?.value, 384);
});

it.effect(
  "merges concurrent different overrides on the same component instance and isolates undo",
  () =>
    Effect.gen(function* () {
      const box = { x: 0, y: 0, width: 200, height: 80 };
      const cardId = LayerId.make("card");
      const labelId = LayerId.make("label");
      const instId = LayerId.make("inst");

      const card: Layer = {
        ...newLayer(cardId, "Frame", box),
        border: { width: 2, color: "#1f2937" },
        radius: 12,
        outline: { width: 1, color: "#334155", enabled: true },
        shadows: [
          {
            inset: false,
            visible: true,
            x: 0,
            y: 2,
            blur: 6,
            spread: 0,
            color: "#000000",
            opacity: 0.2,
          },
        ],
        filters: [{ kind: "blur", target: "layer", visible: true, value: 1, unit: "px" }],
        layout: { direction: "row", gap: 8, padding: 10, align: "start", justify: "start" },
      };

      const label: Layer = { ...newLayer(labelId, "Text", box, cardId), text: "Badge" };

      const baseFile = fromSheet({ version: 1, name: "Overrides Room", layers: [card, label] });
      const promoted = yield* changeComponent(baseFile, { kind: "promote", id: cardId });

      const initial = yield* changeComponent(promoted, {
        kind: "instantiate",
        id: instId,
        source: cardId,
        parent: null,
        x: 300,
        y: 0,
      });

      const r0 = designToReplica(initial);

      // Peer A removes border (null), overrides padding, and changes child text.
      const peerA = yield* changeComponent(
        yield* changeComponent(initial, {
          kind: "override",
          id: instId,
          slot: cardId,
          value: { border: null, layout: { padding: { padding: 24 } } },
        }),
        {
          kind: "override",
          id: instId,
          slot: labelId,
          value: { text: "Peer A" },
        },
      );

      // Peer B concurrently overrides radius, outline, shadows, filters, and gap on the same instance.
      const peerB = yield* changeComponent(initial, {
        kind: "override",
        id: instId,
        slot: cardId,
        value: {
          radius: { topLeft: 20, topRight: 8, bottomRight: 20, bottomLeft: 8 },
          outline: { width: 2, style: "dashed", color: "#2563eb", enabled: true },
          shadows: { shadows: [] },
          filters: [{ kind: "sepia", target: "layer", visible: true, value: 60, unit: "%" }],
          layout: { gap: 28, align: "baseline" },
        },
      });

      const patchA = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerA, makeOpId("a", 1))));
      const patchB = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerB, makeOpId("b", 1))));
      const undoA = captureUndoEntry(r0, patchA);

      assert.isTrue(patchA.ops.some((op) => op.op === "layer.override.set"));
      assert.isTrue(patchB.ops.some((op) => op.op === "layer.override.set"));

      // Apply in both orders and assert identical convergence with BOTH peers' overrides intact.
      const mergedAB = applyPatch(
        applyPatch(r0, patchA, ServerSeq.make(1)),
        patchB,
        ServerSeq.make(2),
      );

      const mergedBA = applyPatch(
        applyPatch(r0, patchB, ServerSeq.make(1)),
        patchA,
        ServerSeq.make(2),
      );

      const designAB = normalizeReplica(mergedAB);
      const designBA = normalizeReplica(mergedBA);
      assert.strictEqual(canonicalDesignJson(designAB), canonicalDesignJson(designBA));

      const inst = designAB.pages[0].layers.find((layer) => layer.id === instId);
      const child = designAB.pages[0].layers.find((layer) => layer.parent === instId);
      assert.isDefined(inst);
      assert.isDefined(child);

      // Peer A's changes survived:
      assert.isUndefined(inst.border);
      assert.strictEqual(inst.overrides?.[cardId]?.border, null);
      assert.strictEqual(inst.layout?.padding, 24);
      assert.strictEqual(child.text, "Peer A");

      // Peer B's changes survived on the exact same slot and layout object:
      assert.deepEqual(inst.radius, { topLeft: 20, topRight: 8, bottomRight: 20, bottomLeft: 8 });
      assert.deepEqual(inst.outline, {
        width: 2,
        style: "dashed",
        color: "#2563eb",
        enabled: true,
      });
      assert.deepEqual(inst.shadows, []);
      assert.deepEqual(inst.filters, [
        { kind: "sepia", target: "layer", visible: true, value: 60, unit: "%" },
      ]);
      assert.strictEqual(inst.layout?.gap, 28);
      assert.strictEqual(inst.layout?.align, "baseline");

      // Peer A undoes their edit -> Peer A's overrides revert, Peer B's overrides stay intact!
      const { patch: undoPatchA } = buildUndoPatch(mergedAB, undoA, makeOpId("a", 2));
      const afterUndoA = normalizeReplica(applyPatch(mergedAB, undoPatchA, ServerSeq.make(3)));
      const instAfterUndo = afterUndoA.pages[0].layers.find((layer) => layer.id === instId);
      const childAfterUndo = afterUndoA.pages[0].layers.find((layer) => layer.parent === instId);
      assert.deepEqual(instAfterUndo?.border, { width: 2, color: "#1f2937" });
      assert.strictEqual(instAfterUndo?.layout?.padding, 10);
      assert.strictEqual(childAfterUndo?.text, "Badge");
      assert.deepEqual(instAfterUndo?.radius, {
        topLeft: 20,
        topRight: 8,
        bottomRight: 20,
        bottomLeft: 8,
      });
      assert.strictEqual(instAfterUndo?.layout?.gap, 28);
      assert.strictEqual(instAfterUndo?.layout?.align, "baseline");
    }),
);

it("merges two collaborators editing different fills on the same layer and isolates undo", () => {
  const rectId = LayerId.make("rect-1");
  const starter = starterDesign();
  const basePage = starter.pages[0];
  const aboveFill = { fill: "#ff8080", fillEnabled: true, fillOpacity: 1 };
  const belowFirst = { fill: "#80c0ff", fillEnabled: true, fillOpacity: 1 };
  const belowSecond = { fill: "#223344", fillEnabled: true, fillOpacity: 1 };

  const startBorder = {
    width: 6,
    color: "#112233",
    sides: {
      right: { width: 0, color: "#112233" },
      bottom: { width: 4, color: "#112233" },
      left: { width: 4, color: "#112233" },
    },
  };

  const base: DesignFile = {
    ...starter,
    pages: [
      {
        ...basePage,
        layers: basePage.layers.map((layer) =>
          layer.id === rectId
            ? Object.assign({}, layer, {
                fill: "#336699",
                fillStack: { above: [aboveFill], below: [belowFirst, belowSecond] },
                border: startBorder,
              })
            : layer,
        ),
      },
    ],
  };

  // Peer A sets blend mode on fillStack.above[0] to multiply and hides Top border side.
  const peerADesign: DesignFile = {
    ...base,
    pages: [
      {
        ...base.pages[0],
        layers: base.pages[0].layers.map((layer) =>
          layer.id === rectId
            ? Object.assign({}, layer, {
                fillStack: {
                  above: [{ ...aboveFill, fillBlendMode: "multiply" as const }],
                  below: [belowFirst, belowSecond],
                },
                border: { ...startBorder, visible: false },
              })
            : layer,
        ),
      },
    ],
  };

  // Peer B concurrently edits primary fillBlendMode and fillStack.below[0] color + opacity.
  const peerBDesign: DesignFile = {
    ...base,
    pages: [
      {
        ...base.pages[0],
        layers: base.pages[0].layers.map((layer) =>
          layer.id === rectId
            ? Object.assign({}, layer, {
                fillBlendMode: "screen" as const,
                fillStack: {
                  above: [aboveFill],
                  below: [{ fill: "#44aa88", fillEnabled: true, fillOpacity: 0.75 }, belowSecond],
                },
              })
            : layer,
        ),
      },
    ],
  };

  const r0 = designToReplica(base);
  const patchA = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerADesign, makeOpId("a", 1))));
  const patchB = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerBDesign, makeOpId("b", 1))));
  const undoDeltasA = captureUndoEntry(r0, patchA);

  assert.isTrue(
    patchA.ops.some((op) => op.op === "layer.fill.set" && op.write.field === "fillBlendMode"),
  );
  assert.isTrue(
    patchB.ops.some((op) => op.op === "layer.fill.set" && op.write.field === "fillOpacity"),
  );

  // Both delivery orders converge byte-for-byte with every fill edit and border visibility preserved.
  const mergedAB = applyPatch(applyPatch(r0, patchA, ServerSeq.make(1)), patchB, ServerSeq.make(2));

  const mergedBA = applyPatch(applyPatch(r0, patchB, ServerSeq.make(1)), patchA, ServerSeq.make(2));

  const designAB = normalizeReplica(mergedAB);
  const designBA = normalizeReplica(mergedBA);
  assert.isTrue(isDesign(designAB));
  assert.strictEqual(canonicalDesignJson(designAB), canonicalDesignJson(designBA));

  const mergedRect = designAB.pages[0].layers.find((layer) => layer.id === rectId);
  assert.strictEqual(mergedRect?.fillBlendMode, "screen");
  assert.strictEqual(mergedRect?.fillStack?.above[0]?.fillBlendMode, "multiply");
  assert.deepEqual(mergedRect?.fillStack?.below[0], {
    fill: "#44aa88",
    fillEnabled: true,
    fillOpacity: 0.75,
  });
  assert.strictEqual(mergedRect?.border?.visible, false);

  // Undoing Peer A's patch reverts only above[0].fillBlendMode and border, keeping Peer B's fills.
  const { patch: undoPatchA } = buildUndoPatch(mergedAB, undoDeltasA, makeOpId("a", 2));
  const afterUndo = normalizeReplica(applyPatch(mergedAB, undoPatchA, ServerSeq.make(3)));
  const undoneRect = afterUndo.pages[0].layers.find((layer) => layer.id === rectId);
  assert.isUndefined(undoneRect?.fillStack?.above[0]?.fillBlendMode);
  assert.isUndefined(undoneRect?.border?.visible);
  assert.strictEqual(undoneRect?.fillBlendMode, "screen");
  assert.strictEqual(undoneRect?.fillStack?.below[0]?.fill, "#44aa88");
});

const authored = (client: string): OpId => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(1),
});

it("keeps the fill blend mode of a layer that someone else turned into a group", () => {
  const starter = starterDesign();
  const id = LayerId.make("frame-b");

  const changed = (patch: Partial<Layer>): DesignFile => ({
    ...starter,
    pages: [
      {
        ...starter.pages[0],
        layers: starter.pages[0].layers.map((layer) =>
          layer.id === id ? { ...layer, ...patch } : layer,
        ),
      },
    ],
  });

  const base = designToReplica(starter);
  const blend = diffReplica(base, changed({ fillBlendMode: "multiply" }), authored("a"));
  const group = diffReplica(base, changed({ group: true }), authored("b"));

  for (const patches of [
    [blend, group],
    [group, blend],
  ]) {
    const merged = normalizeReplica(rebasePending(base, patches));
    const layer = merged.pages[0].layers.find((item) => item.id === id);
    assert.isTrue(layer?.group);
    assert.strictEqual(layer.fillBlendMode, "multiply");
    assert.isTrue(isDesign(merged));
  }
});

it("converges in both orders when two peers drop into a stack at a slot concurrently", () => {
  const stack: Layer = {
    ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 300, height: 120 }),
    layout: { direction: "row", padding: 12, gap: 8, align: "start", justify: "start" },
  };

  const first = newLayer(
    LayerId.make("first"),
    "Rectangle",
    { x: 0, y: 0, width: 60, height: 40 },
    stack.id,
  );

  const second = newLayer(
    LayerId.make("second"),
    "Rectangle",
    { x: 80, y: 0, width: 60, height: 40 },
    stack.id,
  );

  const fromA = newLayer(LayerId.make("from-a"), "Rectangle", {
    x: 200,
    y: 0,
    width: 60,
    height: 40,
  });

  const fromB = newLayer(LayerId.make("from-b"), "Ellipse", {
    x: 280,
    y: 0,
    width: 60,
    height: 40,
  });

  const baseSheet = {
    version: 1 as const,
    name: "Stack collab",
    layers: [stack, first, second, fromA, fromB],
  };

  const base = fromSheet(baseSheet);
  const r0 = designToReplica(base);

  const peerA = withSheet(
    base,
    apply(baseSheet, {
      kind: "reparent",
      parent: stack.id,
      before: first.id,
      placements: new Map([[fromA.id, { x: 10, y: 10, rotation: 0 }]]),
    }),
  );

  const peerB = withSheet(
    base,
    apply(baseSheet, {
      kind: "reparent",
      parent: stack.id,
      before: second.id,
      placements: new Map([[fromB.id, { x: 20, y: 10, rotation: 0 }]]),
    }),
  );

  const patchA = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerA, makeOpId("a", 1))));
  const patchB = decodeSyncPatch(encodeSyncPatch(diffReplica(r0, peerB, makeOpId("b", 1))));

  const mergedAB = normalizeReplica(
    applyPatch(applyPatch(r0, patchA, ServerSeq.make(1)), patchB, ServerSeq.make(2)),
  );

  const mergedBA = normalizeReplica(
    applyPatch(applyPatch(r0, patchB, ServerSeq.make(1)), patchA, ServerSeq.make(2)),
  );

  assert.strictEqual(canonicalDesignJson(mergedAB), canonicalDesignJson(mergedBA));
  const children = mergedAB.pages[0].layers.filter((layer) => layer.parent === stack.id);
  assert.deepEqual(
    children.map((layer) => layer.id),
    [fromA.id, first.id, fromB.id, second.id],
  );
  assert.isTrue(children.every((layer) => layer.pins == null));

  // Concurrent drop before `first` vs deleting `first` converges in both orders.
  const peerDelete = withSheet(
    base,
    apply(baseSheet, { kind: "remove", ids: new Set([first.id]) }),
  );

  const patchDelete = decodeSyncPatch(
    encodeSyncPatch(diffReplica(r0, peerDelete, makeOpId("b", 2))),
  );

  const delAB = normalizeReplica(
    applyPatch(applyPatch(r0, patchA, ServerSeq.make(1)), patchDelete, ServerSeq.make(2)),
  );

  const delBA = normalizeReplica(
    applyPatch(applyPatch(r0, patchDelete, ServerSeq.make(1)), patchA, ServerSeq.make(2)),
  );

  assert.strictEqual(canonicalDesignJson(delAB), canonicalDesignJson(delBA));
  assert.deepEqual(
    delAB.pages[0].layers.filter((layer) => layer.parent === stack.id).map((layer) => layer.id),
    [fromA.id, second.id],
  );
  assert.isNull(delAB.pages[0].layers.find((layer) => layer.id === fromA.id)?.pins);
});
