import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  applyPatch,
  ClientId,
  ColorTokenId,
  deleteTokens,
  designToReplica,
  diffReplica,
  duplicateTokens,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  PageId,
  readDesign,
  reorderTokens,
  ThemeModeId,
  ThemeTokenId,
  TypographyTokenId,
  writeDesign,
  type DesignFile,
  type TokenRef,
} from "./index.ts";

function makeDoc(): DesignFile {
  const pageId = PageId.make("canvas");
  const frameId = LayerId.make("card");
  const textId = LayerId.make("heading");
  const night = ThemeModeId.make("night");

  return {
    version: 2,
    name: "Batch Tokens",
    activePageId: pageId,
    pages: [
      {
        id: pageId,
        name: "Canvas",
        layers: [
          {
            ...newLayer(frameId, "Frame", { x: 0, y: 0, width: 320, height: 180 }),
            name: "Card",
            fill: "#111827",
            fillToken: ColorTokenId.make("c1"),
            radius: 8,
            tokenBindings: { radius: ThemeTokenId.make("r2") },
            numberBindings: { padding: NumberVariableId.make("n1") },
            layout: { direction: "column", gap: 8, padding: 16, align: "start", justify: "start" },
          },
          {
            ...newLayer(textId, "Text", { x: 0, y: 0, width: 200, height: 40 }, frameId),
            name: "Heading",
            text: "Hello",
            fill: "#111827",
            fontSize: 24,
            bold: true,
            typography: {
              family: "Inter Variable",
              weight: 700,
              lineHeight: "1.25",
              letterSpacing: "-2%",
              align: "left",
              transform: "none",
              decoration: "none",
              overflow: "visible",
              lines: 2,
            },
            typographyToken: TypographyTokenId.make("t1"),
          },
        ],
      },
    ],
    themeModes: [{ id: night, name: "Night" }],
    colorTokens: [
      { id: ColorTokenId.make("c1"), name: "Gray 900", value: "#111827" },
      {
        id: ColorTokenId.make("c2"),
        name: "Blue 500",
        value: "#3b82f6",
        overrides: [{ modeId: night, value: "#60a5fa" }],
      },
      {
        id: ColorTokenId.make("c3"),
        name: "Primary",
        value: "#3b82f6",
        alias: ColorTokenId.make("c2"),
        overrides: [{ modeId: night, value: "#60a5fa" }],
      },
    ],
    themeTokens: [
      { id: ThemeTokenId.make("r1"), kind: "radius", name: "sm", value: 4 },
      { id: ThemeTokenId.make("s1"), kind: "spacing", name: "md", value: 16 },
      { id: ThemeTokenId.make("r2"), kind: "radius", name: "md", value: 8 },
      { id: ThemeTokenId.make("r3"), kind: "radius", name: "lg", value: 12 },
      { id: ThemeTokenId.make("s2"), kind: "spacing", name: "lg", value: 24 },
    ],
    typographyTokens: [
      {
        id: TypographyTokenId.make("t1"),
        name: "Heading",
        value: {
          fontSize: 24,
          typography: {
            family: "Inter Variable",
            weight: 700,
            lineHeight: "1.25",
            letterSpacing: "-2%",
            align: "left",
            transform: "none",
            decoration: "none",
            overflow: "visible",
            lines: 2,
          },
        },
      },
      {
        id: TypographyTokenId.make("t2"),
        name: "Body",
        value: {
          fontSize: 16,
          typography: {
            family: "Inter Variable",
            weight: 400,
            lineHeight: "1.5",
            letterSpacing: "0%",
            align: "left",
            transform: "none",
            decoration: "none",
            overflow: "visible",
            lines: 2,
          },
        },
      },
    ],
    numberVariables: [
      { id: NumberVariableId.make("n1"), name: "Pad", value: 16 },
      { id: NumberVariableId.make("n2"), name: "Gap", value: 8 },
    ],
  };
}

describe("token batch operations", () => {
  it.effect(
    "reorders single and multi-selected tokens within their groups and survives save/reload",
    () =>
      Effect.gen(function* () {
        const doc = makeDoc();
        assert.isTrue(isDesign(doc));

        // Move single color up
        const movedUp = reorderTokens(
          doc,
          [{ family: "color", id: ColorTokenId.make("c3") }],
          "up",
        );

        assert.deepEqual(
          movedUp.colorTokens?.map((t) => t.id),
          [ColorTokenId.make("c1"), ColorTokenId.make("c3"), ColorTokenId.make("c2")],
        );

        // No-op move returns exact same reference (zero history entry)
        const noOp = reorderTokens(
          doc,
          [{ family: "color", id: ColorTokenId.make("c1") }],
          "first",
        );

        assert.strictEqual(noOp, doc);

        // Move multiple radius tokens first without disturbing spacing tokens
        const movedRadius = reorderTokens(
          doc,
          [
            { family: "theme", kind: "radius", id: ThemeTokenId.make("r2") },
            { family: "theme", kind: "radius", id: ThemeTokenId.make("r3") },
          ],
          "first",
        );

        assert.deepEqual(
          movedRadius.themeTokens?.flatMap((t) => (t.kind === "radius" ? [t.id] : [])),
          [ThemeTokenId.make("r2"), ThemeTokenId.make("r3"), ThemeTokenId.make("r1")],
        );
        assert.deepEqual(
          movedRadius.themeTokens?.flatMap((t) => (t.kind === "spacing" ? [t.id] : [])),
          [ThemeTokenId.make("s1"), ThemeTokenId.make("s2")],
        );

        // Move down & last
        const movedLast = reorderTokens(
          movedRadius,
          [{ family: "theme", kind: "radius", id: ThemeTokenId.make("r2") }],
          "last",
        );

        assert.deepEqual(
          movedLast.themeTokens?.flatMap((t) => (t.kind === "radius" ? [t.id] : [])),
          [ThemeTokenId.make("r3"), ThemeTokenId.make("r1"), ThemeTokenId.make("r2")],
        );

        // Order survives save and reload
        const saved = yield* writeDesign(movedLast);
        const reloaded = yield* readDesign(saved);
        assert.deepEqual(reloaded.themeTokens, movedLast.themeTokens);
      }),
  );

  it("converges to the exact same token order when two collaborators move tokens concurrently", () => {
    const base = makeDoc();
    const replicaA = designToReplica(base);
    const replicaB = designToReplica(base);

    // Collaborator A moves c3 to first; Collaborator B moves c2 to first concurrently
    const targetA = reorderTokens(
      base,
      [{ family: "color", id: ColorTokenId.make("c3") }],
      "first",
    );

    const targetB = reorderTokens(
      base,
      [{ family: "color", id: ColorTokenId.make("c2") }],
      "first",
    );

    const patchA = diffReplica(replicaA, targetA, {
      clientId: ClientId.make("alice"),
      seq: OperationSeq.make(1),
    });

    const patchB = diffReplica(replicaB, targetB, {
      clientId: ClientId.make("bob"),
      seq: OperationSeq.make(1),
    });

    // Apply in both orders (A then B, vs B then A) to confirm deterministic convergence
    const ab = normalizeReplica(
      applyPatch(applyPatch(replicaA, patchA), patchB),
      base.activePageId,
    );

    const ba = normalizeReplica(
      applyPatch(applyPatch(replicaB, patchB), patchA),
      base.activePageId,
    );

    assert.deepEqual(
      ab.colorTokens?.map((t) => t.id),
      ba.colorTokens?.map((t) => t.id),
    );
    assert.strictEqual(ab.colorTokens?.length, 3);

    // Also test concurrent moves of typed theme tokens
    const typedA = reorderTokens(
      base,
      [{ family: "theme", kind: "radius", id: ThemeTokenId.make("r3") }],
      "first",
    );

    const typedB = reorderTokens(
      base,
      [{ family: "theme", kind: "radius", id: ThemeTokenId.make("r2") }],
      "first",
    );

    const tPatchA = diffReplica(replicaA, typedA, {
      clientId: ClientId.make("alice"),
      seq: OperationSeq.make(2),
    });

    const tPatchB = diffReplica(replicaB, typedB, {
      clientId: ClientId.make("bob"),
      seq: OperationSeq.make(2),
    });

    const tab = normalizeReplica(
      applyPatch(applyPatch(replicaA, tPatchA), tPatchB),
      base.activePageId,
    );

    const tba = normalizeReplica(
      applyPatch(applyPatch(replicaB, tPatchB), tPatchA),
      base.activePageId,
    );

    assert.deepEqual(
      tab.themeTokens?.map((t) => t.id),
      tba.themeTokens?.map((t) => t.id),
    );
  });

  it("duplicates multiple tokens in one step directly after their originals with unique names", () => {
    const doc = makeDoc();

    const refs: readonly TokenRef[] = [
      { family: "color", id: ColorTokenId.make("c2") },
      { family: "theme", kind: "radius", id: ThemeTokenId.make("r1") },
      { family: "number", id: NumberVariableId.make("n1") },
      { family: "typography", id: TypographyTokenId.make("t1") },
    ];

    const first = duplicateTokens(doc, refs);
    assert.isTrue(isDesign(first.design));
    assert.strictEqual(first.created.length, 4);
    assert.deepEqual(
      first.design.colorTokens?.map((t) => t.name),
      ["Gray 900", "Blue 500", "Blue 500 2", "Primary"],
    );
    assert.deepEqual(
      first.design.themeTokens?.flatMap((t) => (t.kind === "radius" ? [t.name] : [])),
      ["sm", "sm 2", "md", "lg"],
    );
    assert.deepEqual(
      first.design.numberVariables?.map((t) => t.name),
      ["Pad", "Pad 2", "Gap"],
    );
    assert.deepEqual(
      first.design.typographyTokens?.map((t) => t.name),
      ["Heading", "Heading 2", "Body"],
    );

    // Duplicating the same original again produces "Blue 500 3"
    const second = duplicateTokens(first.design, [
      { family: "color", id: ColorTokenId.make("c2") },
    ]);

    assert.isTrue(isDesign(second.design));
    assert.strictEqual(second.design.colorTokens?.[2]?.name, "Blue 500 3");
  });

  it("deletes multiple tokens atomically, detaching bound layers while preserving values and unlinking aliases", () => {
    const doc = makeDoc();

    const deleted = deleteTokens(doc, [
      { family: "color", id: ColorTokenId.make("c1") },
      { family: "color", id: ColorTokenId.make("c2") },
      { family: "theme", kind: "radius", id: ThemeTokenId.make("r2") },
      { family: "number", id: NumberVariableId.make("n1") },
      { family: "typography", id: TypographyTokenId.make("t1") },
    ]);

    assert.isTrue(isDesign(deleted));

    // c3 was aliased to c2; c3 survives, unlinked, keeping its resolved value & overrides
    assert.deepEqual(
      deleted.colorTokens?.map((t) => ({ id: t.id, alias: t.alias, value: t.value })),
      [{ id: ColorTokenId.make("c3"), alias: undefined, value: "#3b82f6" }],
    );

    const card = deleted.pages[0].layers[0];
    const heading = deleted.pages[0].layers[1];
    assert.strictEqual(card?.fillToken, undefined);
    assert.strictEqual(card?.fill, "#111827");
    assert.strictEqual(card?.tokenBindings, undefined);
    assert.strictEqual(card?.radius, 8);
    assert.strictEqual(card?.numberBindings, undefined);
    assert.strictEqual(card?.layout?.padding, 16);
    assert.strictEqual(heading?.typographyToken, undefined);
    assert.strictEqual(heading?.fontSize, 24);
  });
});
