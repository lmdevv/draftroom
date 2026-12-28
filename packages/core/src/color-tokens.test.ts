import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  changeColorToken,
  ColorToken,
  ColorTokenId,
  commit,
  fromSheet,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  readSheet,
  reconcileTokens,
  withSheet,
  writeDesign,
  writeSheet,
  type ColorTokenCommand,
  type DesignFile,
  type Layer,
  type Sheet,
} from "./index.ts";

const box = { x: 10, y: 20, width: 120, height: 60 };

const linearGradient = {
  kind: "linear",
  angle: 90,
  stops: [
    { position: 0, color: "#ff0000", opacity: 1 },
    { position: 100, color: "#0000ff", opacity: 1 },
  ],
} as const;

const makeLayer = (id: string, kind: Layer["kind"], overrides?: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...overrides,
});

const tokenId = (id: string) => ColorTokenId.make(id);

it.effect("validates ColorTokenId and ColorToken schemas", () =>
  Effect.gen(function* () {
    const decodeId = Schema.decodeUnknownEffect(ColorTokenId);
    const decodeToken = Schema.decodeUnknownEffect(ColorToken);

    for (const valid of ["brand", "accent-1", "0-9", "a"]) {
      assert.strictEqual(yield* decodeId(valid), valid);
    }

    for (const invalid of ["", "Brand", "brand_1", "brand 1", "#brand", "café"]) {
      assert.isTrue(yield* Effect.isFailure(decodeId(invalid)));
    }

    const parsed = yield* decodeToken({
      id: "brand-primary",
      name: "Brand Primary",
      value: "#3B82F6",
    });

    assert.deepEqual(parsed, {
      id: tokenId("brand-primary"),
      name: "Brand Primary",
      value: "#3B82F6",
    });

    for (const bad of [
      { id: "Bad", name: "Brand", value: "#112233" },
      { id: "brand", name: "", value: "#112233" },
      { id: "brand", name: "   ", value: "#112233" },
      { id: "brand", name: " Brand", value: "#112233" },
      { id: "brand", name: "Brand ", value: "#112233" },
      { id: "brand", name: "Brand", value: "#fff" },
      { id: "brand", name: "Brand", value: "red" },
      { id: "brand", name: "Brand", value: "#12345g" },
    ]) {
      assert.isTrue(yield* Effect.isFailure(decodeToken(bad)));
    }
  }),
);

const primary = makeLayer("primary", "Rectangle", { fill: "#3B82F6" });

const caption = makeLayer("caption", "Text", { fill: linearGradient });

const brand = { id: tokenId("brand"), name: "Brand", value: "#3b82f6" };

const accent = { id: tokenId("accent"), name: "Accent", value: "#112233" };

const sheet: Sheet = { version: 1, name: "Chart", layers: [primary, caption] };

const base = fromSheet(sheet);

const page = base.pages[0];

const create = { kind: "create", layerId: primary.id, id: brand.id, name: " Brand " } as const;

const linked = { ...primary, fill: brand.value, fillToken: brand.id };

const edit = { kind: "edit", id: brand.id, name: "Ocean", value: "#10b981" } as const;

it.effect("creates from a solid, binds a gradient layer and detaches without repainting", () =>
  Effect.gen(function* () {
    const created = yield* changeColorToken(base, create);
    assert.deepEqual(created.colorTokens, [brand]);
    assert.deepEqual(activePage(created).layers, [linked, caption]);
    const bind = { kind: "bind", id: brand.id, layerId: caption.id } as const;
    const bound = yield* changeColorToken(created, bind);
    assert.deepEqual(activePage(bound).layers[1], {
      ...caption,
      fill: brand.value,
      fillToken: brand.id,
    });
    assert.strictEqual(yield* changeColorToken(bound, bind), bound);
    const detach = { kind: "detach", layerId: caption.id } as const;
    const detached = yield* changeColorToken(bound, detach);
    assert.deepEqual(activePage(detached).layers, [linked, { ...caption, fill: brand.value }]);
    assert.strictEqual(yield* changeColorToken(detached, detach), detached);
  }),
);

it.effect(
  "editing and removing a definition updates locked and hidden bindings on other pages",
  () =>
    Effect.gen(function* () {
      const locked = { ...linked, id: LayerId.make("locked"), locked: true };
      const hidden = { ...linked, id: LayerId.make("hidden"), hidden: true };
      const separate = { ...caption, fill: accent.value, fillToken: accent.id };

      const file: DesignFile = {
        ...base,
        colorTokens: [brand, accent],
        pages: [
          { ...page, layers: [linked, separate] },
          { id: PageId.make("two"), name: "Two", layers: [locked, hidden] },
        ],
      };

      const edited = yield* changeColorToken(file, edit);
      assert.deepEqual(edited.colorTokens, [
        { ...brand, name: edit.name, value: edit.value },
        accent,
      ]);
      assert.deepEqual(
        edited.pages.flatMap((item) => item.layers),
        [
          { ...linked, fill: edit.value },
          separate,
          { ...locked, fill: edit.value },
          { ...hidden, fill: edit.value },
        ],
      );
      assert.strictEqual(
        yield* changeColorToken(edited, { ...edit, name: " Ocean ", value: "#10B981" }),
        edited,
      );
      const renamed = yield* changeColorToken(edited, { ...edit, name: "ocean" });
      assert.strictEqual(renamed.pages, edited.pages);
      assert.strictEqual(renamed.colorTokens?.[0]?.name, "ocean");
      assert.deepEqual(yield* readDesign(yield* writeDesign(renamed)), renamed);
      const removed = yield* changeColorToken(renamed, { kind: "delete", id: brand.id });
      assert.deepEqual(removed.colorTokens, [accent]);

      for (const item of removed.pages.flatMap((p) => p.layers)) {
        if (item.id === separate.id) assert.deepEqual(item, separate);
        else {
          assert.strictEqual(item.fill, edit.value);
          assert.isUndefined(item.fillToken);
        }
      }

      const empty = yield* changeColorToken(removed, { kind: "delete", id: accent.id });
      assert.isFalse("colorTokens" in empty);
      assert.deepEqual(yield* readDesign(yield* writeDesign(empty)), empty);
    }),
);

it.effect("rejects inaccessible targets and invalid definitions with a reason", () =>
  Effect.gen(function* () {
    const parent = makeLayer("parent", "Frame", { locked: true });
    const child = makeLayer("child", "Rectangle", { parent: parent.id });
    const group = makeLayer("group", "Frame", { group: true, fill: "#123456" });
    const hidden = makeLayer("hidden", "Rectangle", { hidden: true });
    const other = makeLayer("other", "Text");

    const file: DesignFile = {
      ...base,
      colorTokens: [brand, accent],
      pages: [
        { ...page, layers: [linked, caption, parent, child, hidden, group] },
        { id: PageId.make("other"), name: "Other", layers: [other] },
      ],
    };

    const missing = tokenId("missing");
    const fresh = { ...create, id: missing, name: "Fresh" };
    const bind = { kind: "bind", id: brand.id, layerId: primary.id } as const;

    const invalid: ColorTokenCommand[] = [
      { ...fresh, name: " " },
      { ...fresh, name: "BRAND" },
      { ...fresh, id: brand.id },
      { ...fresh, layerId: caption.id },
      { ...fresh, layerId: group.id },
      { ...bind, layerId: group.id },
      { ...bind, id: missing },
      { ...edit, id: missing },
      { ...edit, name: " " },
      { ...edit, name: "accent" },
      { ...edit, value: "#fff" },
      { kind: "delete", id: missing },
    ];

    for (const layerId of [parent.id, child.id, hidden.id, other.id, LayerId.make("absent")]) {
      invalid.push({ ...fresh, layerId }, { ...bind, layerId }, { kind: "detach", layerId });
    }

    for (const command of invalid) {
      const error = yield* Effect.flip(changeColorToken(file, command));
      assert.isAbove(error.reason.trim().length, 0);
    }
  }),
);

it.effect("raw paint edits and foreign pastes detach stale links but keep matching bindings", () =>
  Effect.gen(function* () {
    const file = yield* changeColorToken(base, create);
    const original = { ...sheet, layers: activePage(file).layers };

    const moved = yield* commit(original, {
      kind: "change",
      edits: new Map([[primary.id, { x: 17 }]]),
    });

    assert.deepEqual(yield* readSheet(yield* writeSheet(moved)), moved);
    const movedFile = withSheet(file, moved);
    assert.strictEqual(reconcileTokens(movedFile, file), movedFile);
    assert.strictEqual(activePage(movedFile).layers[0]?.fillToken, brand.id);

    for (const fill of ["#123456", linearGradient]) {
      const updated = yield* commit(moved, {
        kind: "change",
        edits: new Map([[primary.id, { fill }]]),
      });

      const detached = reconcileTokens(withSheet(file, updated), file);
      assert.deepEqual(activePage(detached).layers[0], { ...primary, x: 17, fill });
      assert.deepEqual(yield* readDesign(yield* writeDesign(detached)), detached);
    }

    const dangling = makeLayer("dangling", "Text", { fill: accent.value });
    const mismatch = makeLayer("mismatch", "Rectangle", { fill: "#998877" });
    const matching = { ...linked, id: LayerId.make("copy") };

    const pasted: DesignFile = {
      ...file,
      pages: [
        file.pages[0],
        {
          id: PageId.make("other"),
          name: "Other",
          layers: [
            { ...dangling, fillToken: accent.id },
            { ...mismatch, fillToken: brand.id },
            matching,
          ],
        },
      ],
    };

    const repaired = reconcileTokens(pasted, file);
    assert.strictEqual(repaired.pages[0], file.pages[0]);
    assert.deepEqual(repaired.pages[1]?.layers, [dangling, mismatch, matching]);
    assert.strictEqual(reconcileTokens(repaired), repaired);
    assert.deepEqual(activePage(fromSheet(original)).layers[0], { ...primary, fill: brand.value });
  }),
);

it.effect("preserves legacy files and rejects invalid persisted color token data on decode", () =>
  Effect.gen(function* () {
    const rect = makeLayer("rect", "Rectangle", { fill: "#336699" });
    const legacyV1: Sheet = { version: 1, name: "Old V1", layers: [rect] };
    const legacyV2 = fromSheet(legacyV1);

    assert.deepEqual(yield* readDesign(JSON.stringify(legacyV1)), legacyV2);
    assert.deepEqual(yield* readDesign(JSON.stringify(legacyV2)), legacyV2);
    assert.strictEqual((yield* readDesign(JSON.stringify(legacyV2))).colorTokens, undefined);

    const legacyToken = { id: tokenId("brand"), name: "Brand", value: "#336699" };

    // Valid v2 with case-equivalent hex color and disabled fill decodes cleanly.
    const validV2: DesignFile = {
      ...legacyV2,
      colorTokens: [legacyToken],
      pages: [
        {
          ...legacyV2.pages[0],
          layers: [{ ...rect, fill: "#336699", fillEnabled: false, fillToken: legacyToken.id }],
        },
      ],
    };

    assert.deepEqual(yield* readDesign(yield* writeDesign(validV2)), validV2);

    const group = makeLayer("group", "Frame", { group: true, fill: "#336699" });
    const grad = makeLayer("grad", "Rectangle", { fill: linearGradient });

    const invalidInputs: readonly unknown[] = [
      // Imported v1 file with dangling fillToken or v2 colorTokens property.
      { ...legacyV1, layers: [{ ...rect, fillToken: legacyToken.id }] },
      { ...legacyV1, colorTokens: [legacyToken] },
      // Duplicate token IDs.
      {
        ...legacyV2,
        colorTokens: [legacyToken, { id: legacyToken.id, name: "Other", value: "#112233" }],
      },
      // Duplicate token names (exact and case-insensitive).
      {
        ...legacyV2,
        colorTokens: [legacyToken, { id: tokenId("other"), name: "Brand", value: "#112233" }],
      },
      {
        ...legacyV2,
        colorTokens: [legacyToken, { id: tokenId("other"), name: "brand", value: "#112233" }],
      },
      // Invalid token metadata.
      { ...legacyV2, colorTokens: [{ id: "BadId", name: "Brand", value: "#336699" }] },
      { ...legacyV2, colorTokens: [{ id: "brand", name: " Brand ", value: "#336699" }] },
      { ...legacyV2, colorTokens: [{ id: "brand", name: "Brand", value: "#123" }] },
      // Dangling fillToken (no tokens or missing ID).
      {
        ...legacyV2,
        pages: [{ ...legacyV2.pages[0], layers: [{ ...rect, fillToken: legacyToken.id }] }],
      },
      {
        ...legacyV2,
        colorTokens: [legacyToken],
        pages: [{ ...legacyV2.pages[0], layers: [{ ...rect, fillToken: tokenId("missing") }] }],
      },
      // Inconsistent layer fill color vs token value.
      {
        ...legacyV2,
        colorTokens: [legacyToken],
        pages: [
          {
            ...legacyV2.pages[0],
            layers: [{ ...rect, fill: "#000000", fillToken: legacyToken.id }],
          },
        ],
      },
      // Token on gradient layer.
      {
        ...legacyV2,
        colorTokens: [legacyToken],
        pages: [{ ...legacyV2.pages[0], layers: [{ ...grad, fillToken: legacyToken.id }] }],
      },
    ];

    for (const input of invalidInputs) {
      assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(input))));
    }

    // A group keeps its token, also while its fill is hidden.
    const linkedGroup = { ...group, fill: legacyToken.value, fillToken: legacyToken.id };

    const grouped = yield* readDesign(
      JSON.stringify({
        ...legacyV2,
        colorTokens: [legacyToken],
        pages: [{ ...legacyV2.pages[0], layers: [linkedGroup] }],
      }),
    );

    assert.strictEqual(grouped.pages[0].layers[0]?.fillToken, legacyToken.id);
  }),
);
