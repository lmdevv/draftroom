import { assert, describe, it } from "@effect/vitest";
import { Array as Arr, Effect, Equal } from "effect";
import {
  activePage,
  apply,
  applyPatch,
  buildUndoPatch,
  canonicalDesignJson,
  captureUndoEntry,
  changeComponent,
  changeNumberVariable,
  changeThemeToken,
  ClientId,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  relativeSizing,
  settleEdit,
  ThemeTokenId,
  type Command,
  type DesignFile,
  type Layer,
  type LayerSizing,
  type Patch,
  type Replica,
  type SyncPatch,
} from "./index.ts";

/** Deterministic PRNG (mulberry32) so failures reproduce identically. */
function makeRng(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rng: () => number, items: readonly T[]): T => {
  const item = items[Math.floor(rng() * items.length)];

  if (item === undefined) throw new Error("Empty choice list");

  return item;
};

const randInt = (rng: () => number, min: number, max: number) =>
  min + Math.floor(rng() * (max - min + 1));

const id = (name: string) => LayerId.make(name);

function layerOf(file: DesignFile, target: LayerId): Layer {
  for (const page of file.pages) {
    const found = page.layers.find((layer) => layer.id === target);

    if (found !== undefined) return found;
  }

  throw new Error("Missing layer " + target);
}

function editPage(file: DesignFile, command: Command): DesignFile {
  const page = activePage(file);
  const next = apply({ version: 1, name: file.name, layers: page.layers }, command);

  const edited: DesignFile = {
    ...file,
    pages: Arr.map(file.pages, (item) =>
      item.id === page.id ? { ...item, layers: next.layers } : item,
    ),
  };

  return settleEdit(file, edited, false);
}

function patch(file: DesignFile, target: LayerId, change: Patch): DesignFile {
  return editPage(file, { kind: "change", edits: new Map([[target, change]]) });
}

type AxisState = {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly widthSizing?: LayerSizing | undefined;
  readonly heightSizing?: LayerSizing | undefined;
};

type ModelInstance = {
  readonly variant: "default" | "alt";
  readonly root: AxisState;
  readonly child: AxisState;
};

type SimpleModel = {
  readonly main: {
    readonly default: {
      readonly width: number;
      readonly height: number;
      readonly childWidth: number;
      readonly childHeight: number;
    };
    readonly alt: {
      readonly width: number;
      readonly height: number;
      readonly childWidth: number;
      readonly childHeight: number;
    };
  };
  readonly instances: Record<string, ModelInstance>;
};

const defaultSizing: LayerSizing = { mode: "fixed", min: null, max: null };

function sameSizing(a: LayerSizing | undefined, b: LayerSizing | undefined): boolean {
  return Equal.equals(a ?? defaultSizing, b ?? defaultSizing);
}

function clampRule(value: number, rule: LayerSizing) {
  let v = Math.max(1, value);

  if (rule.min !== null) v = Math.max(rule.min, v);

  if (rule.max !== null) v = Math.min(rule.max, v);

  return v;
}

function expectedSize(
  sourceSize: { readonly width: number; readonly height: number },
  state: AxisState,
  parentWidth: number,
) {
  const widthSizing = state.widthSizing ?? defaultSizing;

  const rawW =
    widthSizing.mode === "relative"
      ? widthSizing.percent === 100
        ? parentWidth
        : Math.round((parentWidth * widthSizing.percent) / 100)
      : (state.width ?? sourceSize.width);

  const rawH = state.height ?? sourceSize.height;

  return {
    width: widthSizing.mode === "relative" ? clampRule(rawW, widthSizing) : rawW,
    height: rawH,
  };
}

function modelOf(model: SimpleModel, target: LayerId): ModelInstance {
  const entry = model.instances[target];

  if (entry === undefined) throw new Error("Missing model instance " + target);

  return entry;
}

function slotChildOf(file: DesignFile, parent: LayerId, slot: LayerId): Layer {
  const found = activePage(file).layers.find(
    (l) => l.parent === parent && (l.sourceNodeId === slot || l.id === slot || l.slotId === slot),
  );

  if (found === undefined) throw new Error("Missing slot child " + slot + " in " + parent);

  return found;
}

describe("random model-based tests for instance sizes", () => {
  it.effect("matches a simple oracle across random resizes, main edits, variants and undo", () =>
    Effect.gen(function* () {
      for (const seed of [11, 29, 47, 73, 101]) {
        const rng = makeRng(seed);
        const board = id("board");
        const main = id("main");
        const alt = id("alt");
        const box = id("box");
        const pinEnd = id("pin-end");
        const instIds = [id("inst-0"), id("inst-1"), id("inst-2")];
        const boardW = 800;

        let file = fromSheet({
          version: 1,
          name: "Random-" + String(seed),
          layers: [
            {
              ...newLayer(board, "Frame", { x: 0, y: 0, width: boardW, height: 600 }),
              name: "Board",
            },
            { ...newLayer(main, "Frame", { x: 0, y: 0, width: 200, height: 120 }), name: "Card" },
            {
              ...newLayer(box, "Rectangle", { x: 12, y: 12, width: 80, height: 40 }, main),
              name: "Box",
            },
            {
              ...newLayer(pinEnd, "Rectangle", { x: 172, y: 8, width: 20, height: 20 }, main),
              name: "PinEnd",
              pins: { horizontal: "end", vertical: "start" },
            },
          ],
        });

        file = yield* changeComponent(file, { kind: "promote", id: main });
        file = yield* changeComponent(file, {
          kind: "variant",
          id: alt,
          source: main,
          axis: "Size",
          defaultValue: "Default",
          option: "Alt",
        });
        file = patch(file, alt, { width: 280, height: 160 });

        for (const [index, instId] of instIds.entries()) {
          file = yield* changeComponent(file, {
            kind: "instantiate",
            id: instId,
            source: main,
            parent: board,
            x: 20 + index * 240,
            y: 20,
          });
        }

        let model: SimpleModel = {
          main: {
            default: { width: 200, height: 120, childWidth: 80, childHeight: 40 },
            alt: { width: 280, height: 160, childWidth: 80, childHeight: 40 },
          },
          instances: Object.fromEntries(
            instIds.map((instId) => [instId, { variant: "default", root: {}, child: {} }]),
          ),
        };

        const history: { readonly file: DesignFile; readonly model: SimpleModel }[] = [];

        const verify = (step: number) => {
          assert.isTrue(isDesign(file), `seed=${seed} step=${step} invalid design`);

          for (const instId of instIds) {
            const instModel = model.instances[instId];

            if (instModel === undefined) continue;
            const src = model.main[instModel.variant];
            const expectedRoot = expectedSize(src, instModel.root, boardW);
            const actualRoot = layerOf(file, instId);

            assert.strictEqual(
              actualRoot.width,
              expectedRoot.width,
              `seed=${seed} step=${step} ${instId} width`,
            );
            assert.strictEqual(
              actualRoot.height,
              expectedRoot.height,
              `seed=${seed} step=${step} ${instId} height`,
            );

            // Check pinned end child reacted to root width.
            const pinChild = slotChildOf(file, instId, pinEnd);

            assert.strictEqual(
              pinChild.x,
              expectedRoot.width - 28,
              `seed=${seed} step=${step} ${instId} pinEnd.x`,
            );

            // Check inner box child matches model.
            const boxChild = slotChildOf(file, instId, box);

            const expectedChild = expectedSize(
              { width: src.childWidth, height: src.childHeight },
              instModel.child,
              expectedRoot.width,
            );

            assert.strictEqual(
              boxChild.width,
              expectedChild.width,
              `seed=${seed} step=${step} ${instId} child width`,
            );
            assert.strictEqual(
              boxChild.height,
              expectedChild.height,
              `seed=${seed} step=${step} ${instId} child height`,
            );
          }
        };

        for (let step = 0; step < 50; step++) {
          const action = randInt(rng, 0, 9);

          if (action === 9 && history.length > 0) {
            const prev = history.pop();

            if (prev !== undefined) {
              file = prev.file;
              model = prev.model;
            }

            verify(step);
            continue;
          }

          history.push({ file, model });

          if (action === 0) {
            // Resize an instance width (fixed).
            const target = pick(rng, instIds);
            const cur = modelOf(model, target);
            const src = model.main[cur.variant];
            const w = randInt(rng, 100, 420);
            const curSizing = cur.root.widthSizing;

            file = patch(file, target, {
              width: w,
              ...(curSizing?.mode === "relative" && {
                widthSizing: { mode: "fixed", min: curSizing.min, max: curSizing.max },
              }),
            });

            const nextSizing =
              curSizing?.mode === "relative"
                ? { mode: "fixed" as const, min: curSizing.min, max: curSizing.max }
                : curSizing;

            model = {
              ...model,
              instances: {
                ...model.instances,
                [target]: {
                  ...cur,
                  root: {
                    ...cur.root,
                    width: w === src.width ? undefined : w,
                    widthSizing: sameSizing(nextSizing, undefined) ? undefined : nextSizing,
                  },
                },
              },
            };
          } else if (action === 1) {
            // Resize an instance height (fixed).
            const target = pick(rng, instIds);
            const cur = modelOf(model, target);
            const src = model.main[cur.variant];
            const h = randInt(rng, 60, 260);
            file = patch(file, target, { height: h });

            model = {
              ...model,
              instances: {
                ...model.instances,
                [target]: {
                  ...cur,
                  root: { ...cur.root, height: h === src.height ? undefined : h },
                },
              },
            };
          } else if (action === 2) {
            // Set relative percentage width on an instance.
            const target = pick(rng, instIds);
            const cur = modelOf(model, target);
            const pct = pick(rng, [25, 40, 50, 75]);
            const nextSizing = relativeSizing(pct);
            file = patch(file, target, { widthSizing: nextSizing });

            model = {
              ...model,
              instances: {
                ...model.instances,
                [target]: {
                  ...cur,
                  root: { ...cur.root, width: undefined, widthSizing: nextSizing },
                },
              },
            };
          } else if (action === 3) {
            // Resize an inner child inside an instance.
            const target = pick(rng, instIds);
            const cur = modelOf(model, target);
            const src = model.main[cur.variant];
            const child = slotChildOf(file, target, box);
            const w = randInt(rng, 30, 140);
            file = patch(file, child.id, { width: w });

            model = {
              ...model,
              instances: {
                ...model.instances,
                [target]: {
                  ...cur,
                  child: { ...cur.child, width: w === src.childWidth ? undefined : w },
                },
              },
            };
          } else if (action === 4) {
            // Edit main component (or alt variant) size.
            const which = pick(rng, ["default", "alt"] as const);
            const frameId = which === "default" ? main : alt;
            const w = randInt(rng, 140, 320);
            const h = randInt(rng, 80, 220);
            file = patch(file, frameId, { width: w, height: h });

            model = {
              ...model,
              main: {
                ...model.main,
                [which]: { ...model.main[which], width: w, height: h },
              },
            };
          } else if (action === 5) {
            // Edit main component child width.
            const which = pick(rng, ["default", "alt"] as const);
            const ownerId = which === "default" ? main : alt;
            const child = slotChildOf(file, ownerId, box);
            const w = randInt(rng, 40, 120);
            file = patch(file, child.id, { width: w });

            model = {
              ...model,
              main: {
                ...model.main,
                [which]: { ...model.main[which], childWidth: w },
              },
            };
          } else if (action === 6) {
            // Switch variant on an instance.
            const target = pick(rng, instIds);
            const cur = modelOf(model, target);
            const nextVariant = cur.variant === "default" ? "alt" : "default";
            file = yield* changeComponent(file, {
              kind: "switch",
              id: target,
              frame: nextVariant === "default" ? main : alt,
            });

            model = {
              ...model,
              instances: {
                ...model.instances,
                [target]: { ...cur, variant: nextVariant },
              },
            };
          } else if (action === 7) {
            // Reset single axis (width or height) on an instance root.
            const target = pick(rng, instIds);
            const cur = modelOf(model, target);
            const resetW = rng() < 0.5;
            file = yield* changeComponent(file, {
              kind: "resetSlots",
              id: target,
              slots: [main],
              keys: resetW ? ["width", "widthSizing"] : ["height", "heightSizing"],
            });

            model = {
              ...model,
              instances: {
                ...model.instances,
                [target]: {
                  ...cur,
                  root: resetW
                    ? { ...cur.root, width: undefined, widthSizing: undefined }
                    : { ...cur.root, height: undefined, heightSizing: undefined },
                },
              },
            };
          } else {
            // Reset all overrides on an instance.
            const target = pick(rng, instIds);
            file = yield* changeComponent(file, { kind: "reset", id: target });

            model = {
              ...model,
              instances: {
                ...model.instances,
                [target]: { variant: "default", root: {}, child: {} },
              },
            };
          }

          verify(step);
        }
      }
    }),
  );

  it.effect("converges identically across 2 and 3 concurrent collaborators with local undo", () =>
    Effect.gen(function* () {
      for (const seed of [17, 53, 89, 131]) {
        const rng = makeRng(seed);
        const board = id("board");
        const main = id("main");
        const alt = id("alt");
        const badge = id("badge");
        const inst1 = id("inst-1");
        const inst2 = id("inst-2");

        let start = fromSheet({
          version: 1,
          name: "CollabRandom-" + String(seed),
          layers: [
            { ...newLayer(board, "Frame", { x: 0, y: 0, width: 900, height: 600 }), name: "Board" },
            { ...newLayer(main, "Frame", { x: 0, y: 0, width: 200, height: 120 }), name: "Card" },
            {
              ...newLayer(badge, "Rectangle", { x: 160, y: 12, width: 28, height: 24 }, main),
              name: "Badge",
              pins: { horizontal: "end", vertical: "start" },
            },
          ],
        });

        start = yield* changeComponent(start, { kind: "promote", id: main });
        start = yield* changeComponent(start, {
          kind: "variant",
          id: alt,
          source: main,
          axis: "Kind",
          defaultValue: "Base",
          option: "Wide",
        });
        start = patch(start, alt, { width: 260, height: 150 });
        start = yield* changeComponent(start, {
          kind: "instantiate",
          id: inst1,
          source: main,
          parent: board,
          x: 20,
          y: 20,
        });
        start = yield* changeComponent(start, {
          kind: "instantiate",
          id: inst2,
          source: main,
          parent: board,
          x: 340,
          y: 20,
        });

        const peers = ["alice", "bob", "carol"] as const;
        let seq = 0;
        let replica: Replica = designToReplica(start);

        for (let round = 0; round < 12; round++) {
          const baseDesign = normalizeReplica(replica);

          const roundPatches: {
            readonly peer: string;
            readonly patch: SyncPatch;
            readonly before: Replica;
          }[] = [];

          for (const peer of peers) {
            seq += 1;
            const kind = randInt(rng, 0, 5);
            const targetInst = pick(rng, [inst1, inst2]);
            let nextDesign: DesignFile;

            if (kind === 0) {
              nextDesign = patch(baseDesign, targetInst, { width: randInt(rng, 140, 380) });
            } else if (kind === 1) {
              nextDesign = patch(baseDesign, targetInst, { height: randInt(rng, 80, 240) });
            } else if (kind === 2) {
              nextDesign = patch(baseDesign, main, {
                width: randInt(rng, 160, 280),
                height: randInt(rng, 100, 200),
              });
            } else if (kind === 3) {
              const b = slotChildOf(baseDesign, targetInst, badge);
              nextDesign = patch(baseDesign, b.id, { height: randInt(rng, 16, 60) });
            } else if (kind === 4) {
              nextDesign = yield* changeComponent(baseDesign, {
                kind: "switch",
                id: targetInst,
                frame: rng() < 0.5 ? main : alt,
              });
            } else {
              nextDesign = yield* changeComponent(baseDesign, {
                kind: "resetSlots",
                id: targetInst,
                slots: [main],
                keys: rng() < 0.5 ? ["width", "widthSizing"] : ["height", "heightSizing"],
              });
            }

            const p = diffReplica(replica, nextDesign, {
              clientId: ClientId.make(peer),
              seq: OperationSeq.make(seq),
            });

            roundPatches.push({ peer, patch: p, before: replica });
          }

          // Apply in forward order (server canonical order) and verify valid DesignFile.
          let forward = replica;

          for (const entry of roundPatches) forward = applyPatch(forward, entry.patch);
          const forwardDesign = normalizeReplica(forward);
          assert.isTrue(isDesign(forwardDesign), `seed=${seed} round=${round} forward invalid`);

          // Verify disjoint-axis concurrent edits in different orders converge identically:
          // Alice edits inst1 width, Bob edits inst1 height, Carol edits inst2 width.
          const pA = diffReplica(
            forward,
            patch(forwardDesign, inst1, { width: randInt(rng, 150, 350) }),
            { clientId: ClientId.make("alice"), seq: OperationSeq.make(++seq) },
          );

          const pB = diffReplica(
            forward,
            patch(forwardDesign, inst1, { height: randInt(rng, 90, 220) }),
            { clientId: ClientId.make("bob"), seq: OperationSeq.make(++seq) },
          );

          const pC = diffReplica(
            forward,
            patch(forwardDesign, inst2, { width: randInt(rng, 150, 350) }),
            { clientId: ClientId.make("carol"), seq: OperationSeq.make(++seq) },
          );

          const order1 = normalizeReplica(applyPatch(applyPatch(applyPatch(forward, pA), pB), pC));
          const order2 = normalizeReplica(applyPatch(applyPatch(applyPatch(forward, pC), pB), pA));
          const order3 = normalizeReplica(applyPatch(applyPatch(applyPatch(forward, pB), pC), pA));

          assert.strictEqual(canonicalDesignJson(order1), canonicalDesignJson(order2));
          assert.strictEqual(canonicalDesignJson(order1), canonicalDesignJson(order3));

          // Bob undoes only his height edit; Alice's inst1 width and Carol's inst2 width survive.
          const combined = applyPatch(applyPatch(applyPatch(forward, pA), pB), pC);
          const bobDeltas = captureUndoEntry(forward, pB);

          const bobUndo = buildUndoPatch(combined, bobDeltas, {
            clientId: ClientId.make("bob"),
            seq: OperationSeq.make(++seq),
          });

          const afterUndo = applyPatch(combined, bobUndo.patch);
          const undoneDesign = normalizeReplica(afterUndo);
          assert.isTrue(isDesign(undoneDesign));
          assert.strictEqual(layerOf(undoneDesign, inst1).width, layerOf(order1, inst1).width);
          assert.strictEqual(layerOf(undoneDesign, inst2).width, layerOf(order1, inst2).width);

          replica = afterUndo;
        }
      }
    }),
  );

  it.effect(
    "matches a plain local file for every peer across random room edits with size overrides and tokens",
    () =>
      Effect.gen(function* () {
        const varW = NumberVariableId.make("room-var-w");
        const varH = NumberVariableId.make("room-var-h");
        const tokW = ThemeTokenId.make("room-tok-w");
        const tokMin = ThemeTokenId.make("room-tok-min");

        for (let seed = 401; seed <= 406; seed++) {
          const rng = makeRng(seed);
          const board = id("board");
          const main = id("main");
          const alt = id("alt");
          const badge = id("badge");
          const inst1 = id("inst-1");
          const inst2 = id("inst-2");

          let base = fromSheet({
            version: 1,
            name: "RoomLocal-" + String(seed),
            layers: [
              {
                ...newLayer(board, "Frame", { x: 0, y: 0, width: 900, height: 600 }),
                name: "Board",
              },
              { ...newLayer(main, "Frame", { x: 0, y: 0, width: 200, height: 120 }), name: "Card" },
              {
                ...newLayer(badge, "Rectangle", { x: 160, y: 12, width: 28, height: 24 }, main),
                name: "Badge",
                pins: { horizontal: "end", vertical: "start" },
              },
            ],
          });

          base = yield* changeComponent(base, { kind: "promote", id: main });

          base = yield* changeComponent(base, {
            kind: "variant",
            id: alt,
            source: main,
            axis: "Kind",
            defaultValue: "Base",
            option: "Wide",
          });

          base = patch(base, alt, { width: 260, height: 150 });

          base = yield* changeComponent(base, {
            kind: "instantiate",
            id: inst1,
            source: main,
            parent: board,
            x: 20,
            y: 20,
          });

          base = yield* changeComponent(base, {
            kind: "instantiate",
            id: inst2,
            source: main,
            parent: board,
            x: 340,
            y: 20,
          });

          const start: DesignFile = {
            ...base,
            numberVariables: [
              { id: varW, name: "VarW", value: 210 },
              { id: varH, name: "VarH", value: 110 },
            ],
            themeTokens: [
              { id: tokW, kind: "container", name: "tok-w", value: 250 },
              { id: tokMin, kind: "container", name: "tok-min", value: 120 },
            ],
          };

          let alice: Replica = designToReplica(start);
          let bob: Replica = designToReplica(start);
          let carol: Replica = designToReplica(start);
          let local: DesignFile = normalizeReplica(alice);
          let seq = 0;

          const peers = [
            { name: "alice", get: () => alice },
            { name: "bob", get: () => bob },
            { name: "carol", get: () => carol },
          ] as const;

          for (let step = 0; step < 24; step++) {
            const actor = pick(rng, peers);
            const targetInst = rng() < 0.5 ? inst1 : inst2;
            const kind = randInt(rng, 0, 10);
            const widthVal = randInt(rng, 130, 340);
            const heightVal = randInt(rng, 80, 220);
            const mainW = randInt(rng, 160, 260);
            const mainH = randInt(rng, 90, 170);
            const badgeH = randInt(rng, 16, 56);
            const variantTarget = rng() < 0.5 ? main : alt;

            const resetKeys: readonly ("width" | "widthSizing" | "height" | "heightSizing")[] =
              rng() < 0.5 ? ["width", "widthSizing"] : ["height", "heightSizing"];

            const editVarW = rng() < 0.5;
            const varVal = randInt(rng, 130, 310);
            const tokVal = randInt(rng, 140, 320);
            const minVal = randInt(rng, 90, 140);

            const applyAction = (doc: DesignFile) =>
              Effect.gen(function* () {
                if (kind === 0) return patch(doc, targetInst, { width: widthVal });

                if (kind === 1) return patch(doc, targetInst, { height: heightVal });

                if (kind === 2) {
                  return patch(doc, main, { width: mainW, height: mainH });
                }

                if (kind === 3) {
                  const b = slotChildOf(doc, targetInst, badge);

                  return patch(doc, b.id, { height: badgeH });
                }

                if (kind === 4) {
                  return yield* changeComponent(doc, {
                    kind: "switch",
                    id: targetInst,
                    frame: variantTarget,
                  });
                }

                if (kind === 5) {
                  return yield* changeComponent(doc, {
                    kind: "resetSlots",
                    id: targetInst,
                    slots: [main],
                    keys: resetKeys,
                  });
                }

                if (kind === 6) {
                  const targetLayer = layerOf(doc, targetInst);

                  if (targetLayer.numberBindings?.width !== undefined) {
                    return settleEdit(
                      doc,
                      yield* changeNumberVariable(doc, {
                        kind: "detach",
                        layerId: targetInst,
                        property: "width",
                      }),
                      false,
                    );
                  }

                  const fixed = patch(doc, targetInst, {
                    widthSizing: { mode: "fixed", min: null, max: null },
                  });

                  return settleEdit(
                    fixed,
                    yield* changeNumberVariable(fixed, {
                      kind: "bind",
                      id: varW,
                      layerId: targetInst,
                      property: "width",
                    }),
                    false,
                  );
                }

                if (kind === 7) {
                  return settleEdit(
                    doc,
                    yield* changeNumberVariable(doc, {
                      kind: "edit",
                      id: editVarW ? varW : varH,
                      name: editVarW ? "VarW" : "VarH",
                      value: varVal,
                    }),
                    false,
                  );
                }

                if (kind === 8) {
                  const targetLayer = layerOf(doc, targetInst);

                  if (targetLayer.tokenBindings?.width !== undefined) {
                    return settleEdit(
                      doc,
                      yield* changeThemeToken(doc, {
                        kind: "detach",
                        layerId: targetInst,
                        property: "width",
                      }),
                      false,
                    );
                  }

                  const fixed = patch(doc, targetInst, {
                    widthSizing: { mode: "fixed", min: null, max: null },
                  });

                  return settleEdit(
                    fixed,
                    yield* changeThemeToken(fixed, {
                      kind: "bind",
                      id: tokW,
                      layerId: targetInst,
                      property: "width",
                    }),
                    false,
                  );
                }

                if (kind === 9) {
                  return settleEdit(
                    doc,
                    yield* changeThemeToken(doc, {
                      kind: "edit",
                      id: tokW,
                      name: "tok-w",
                      value: tokVal,
                    }),
                    false,
                  );
                }

                return settleEdit(
                  doc,
                  yield* changeThemeToken(doc, {
                    kind: "edit",
                    id: tokMin,
                    name: "tok-min",
                    value: minVal,
                  }),
                  false,
                );
              });

            const actorReplica = actor.get();
            const actorLocalBefore = normalizeReplica(actorReplica);
            const nextLocal = yield* applyAction(local);
            const nextFromActor = yield* applyAction(actorLocalBefore);

            const p = diffReplica(actorReplica, nextFromActor, {
              clientId: ClientId.make(actor.name),
              seq: OperationSeq.make(++seq),
            });

            alice = applyPatch(alice, p);
            bob = applyPatch(bob, p);
            carol = applyPatch(carol, p);
            local = nextLocal;

            const expectedJson = canonicalDesignJson(local);

            for (const peer of peers) {
              const peerDoc = normalizeReplica(peer.get());
              assert.isTrue(isDesign(peerDoc), `seed=${seed} step=${step} ${peer.name} invalid`);
              assert.strictEqual(
                canonicalDesignJson(peerDoc),
                expectedJson,
                `seed=${seed} step=${step} kind=${kind} ${peer.name} diverged from local file`,
              );
            }
          }
        }
      }),
  );
});
