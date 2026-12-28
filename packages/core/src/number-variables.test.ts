import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  changeNumberVariable,
  commit,
  fromSheet,
  LayerId,
  newLayer,
  NumberVariableId,
  PageId,
  readDesign,
  reconcileTokens,
  withSheet,
  writeDesign,
  type DesignFile,
  type Layer,
  type NumberProperty,
  type NumberVariableCommand,
  type Sheet,
} from "./index.ts";

const flow = (
  gap = 16,
  padding = 24,
  lineGap = 12,
  enabled = true,
  direction: "row" | "free" = "row",
) =>
  ({
    direction,
    gap,
    padding,
    align: "start",
    justify: "start",
    wrap: { enabled, gap: lineGap, align: "start" },
  }) as const;

const make = (id: string, kind: Layer["kind"], patch?: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), kind, { x: 10, y: 20, width: 120, height: 60 }),
  ...patch,
});

const variableId = (id: string) => NumberVariableId.make(id);

const sizing = (mode: "hug" | "fill") => ({ mode, min: null, max: null });

const corners = { topLeft: 4, topRight: 4, bottomRight: 4, bottomLeft: 4 } as const;

const space = { id: variableId("space"), name: "Space", value: 16 };

const zero = { id: variableId("zero"), name: "Zero", value: 0 };

const other = { id: variableId("other"), name: "Other", value: 24 };

const widthLink = { width: space.id };

const radiusLink = { radius: space.id };

const gapLink = { gap: space.id };

const frame = make("frame", "Frame", { radius: 8, layout: flow() });

const card = make("card", "Rectangle", { width: 80, height: 40, radius: 0 });

const sheet: Sheet = { version: 1, name: "Layout", layers: [frame, card] };

const base = fromSheet(sheet);

const fileOf = (
  layers: readonly Layer[],
  variables = [space],
  inactive?: readonly Layer[],
): DesignFile => ({
  ...base,
  numberVariables: variables,
  pages: inactive
    ? [
        { ...base.pages[0], layers },
        { id: PageId.make("p2"), name: "P2", layers: inactive },
      ]
    : [{ ...base.pages[0], layers }],
});

const cmd = {
  create: (id: NumberVariableId, name: string, layerId: LayerId, property: NumberProperty) =>
    ({ kind: "create", id, name, layerId, property }) as const,
  bind: (id: NumberVariableId, layerId: LayerId, property: NumberProperty) =>
    ({ kind: "bind", id, layerId, property }) as const,
  detach: (layerId: LayerId, property: NumberProperty) =>
    ({ kind: "detach", layerId, property }) as const,
  edit: (id: NumberVariableId, name: string, value: number) =>
    ({ kind: "edit", id, name, value }) as const,
};

it.effect("samples the current value and detaches just one property at a time", () =>
  Effect.gen(function* () {
    const decodeId = Schema.decodeUnknownEffect(NumberVariableId);

    for (const ok of ["space", "gap-1", "0-9"]) assert.strictEqual(yield* decodeId(ok), ok);

    for (const bad of ["", "Space", "gap_1", "gap 1"])
      assert.isTrue(yield* Effect.isFailure(decodeId(bad)));

    const withGap = yield* changeNumberVariable(
      base,
      cmd.create(space.id, " Space ", frame.id, "gap"),
    );

    assert.deepEqual(withGap.numberVariables, [space]);

    const withZero = yield* changeNumberVariable(
      withGap,
      cmd.create(zero.id, "Zero", card.id, "radius"),
    );

    const padded = yield* changeNumberVariable(withZero, cmd.bind(space.id, frame.id, "padding"));
    assert.strictEqual(
      yield* changeNumberVariable(padded, cmd.bind(space.id, frame.id, "padding")),
      padded,
    );
    const wrapped = yield* changeNumberVariable(padded, cmd.bind(space.id, frame.id, "lineGap"));
    const sized = yield* changeNumberVariable(wrapped, cmd.bind(space.id, frame.id, "width"));
    const target = activePage(sized).layers[0];
    assert.deepEqual(
      [target?.width, target?.layout?.padding, target?.layout?.wrap?.gap],
      [16, 16, 16],
    );
    const detached = yield* changeNumberVariable(sized, cmd.detach(frame.id, "padding"));
    assert.strictEqual(activePage(detached).layers[0]?.layout?.padding, 16);
    assert.deepEqual(activePage(detached).layers[0]?.numberBindings, {
      gap: space.id,
      lineGap: space.id,
      width: space.id,
    });
    assert.strictEqual(
      yield* changeNumberVariable(detached, cmd.detach(frame.id, "padding")),
      detached,
    );
    const unlinked = yield* changeNumberVariable(detached, cmd.detach(card.id, "radius"));
    assert.deepEqual(
      [activePage(unlinked).layers[1]?.radius, activePage(unlinked).layers[1]?.numberBindings],
      [0, undefined],
    );
  }),
);

it.effect(
  "edits shared values on locked and hidden layers and deletes without changing appearance",
  () =>
    Effect.gen(function* () {
      const square = { width: 16, height: 16, radius: 16 };
      const all = { ...widthLink, ...radiusLink, ...gapLink, padding: space.id, lineGap: space.id };
      const labelLinks = { height: other.id, radius: space.id };
      const lockedLinks = { gap: space.id, lineGap: space.id, height: space.id };

      const panel = make("f1", "Frame", {
        ...square,
        layout: flow(16, 16, 16),
        numberBindings: all,
      });

      const label = make("c1", "Rectangle", { height: 24, radius: 16, numberBindings: labelLinks });

      const locked = make("lk", "Frame", {
        ...square,
        locked: true,
        layout: flow(16, 16, 16),
        numberBindings: lockedLinks,
      });

      const hidden = make("hd", "Rectangle", {
        ...square,
        hidden: true,
        numberBindings: { ...widthLink, ...radiusLink },
      });

      const edited = yield* changeNumberVariable(
        fileOf([panel, label], [space, other], [locked, hidden]),
        cmd.edit(space.id, " Rhythm ", 20),
      );

      assert.deepEqual(edited.numberVariables, [
        { id: space.id, name: "Rhythm", value: 20 },
        other,
      ]);

      const [visibleFrame, visibleLabel, lockedFrame, hiddenCard] = edited.pages.flatMap(
        (item) => item.layers,
      );

      assert.deepEqual(
        [
          visibleFrame?.width,
          visibleFrame?.radius,
          visibleFrame?.layout?.gap,
          visibleFrame?.layout?.padding,
          visibleFrame?.layout?.wrap?.gap,
        ],
        [20, 20, 20, 20, 20],
      );
      assert.deepEqual(
        [
          visibleLabel?.radius,
          visibleLabel?.height,
          lockedFrame?.height,
          lockedFrame?.layout?.wrap?.gap,
          hiddenCard?.width,
          hiddenCard?.radius,
        ],
        [20, 24, 20, 20, 20, 20],
      );
      assert.strictEqual(
        yield* changeNumberVariable(edited, cmd.edit(space.id, "Rhythm", 20)),
        edited,
      );
      const renamed = yield* changeNumberVariable(edited, cmd.edit(space.id, "rhythm", 20));
      assert.strictEqual(renamed.pages, edited.pages);
      assert.deepEqual(yield* readDesign(yield* writeDesign(renamed)), renamed);
      const removed = yield* changeNumberVariable(renamed, { kind: "delete", id: space.id });
      assert.deepEqual(removed.numberVariables, [other]);

      const [remainingFrame, remainingLabel, remainingLocked, remainingHidden] =
        removed.pages.flatMap((item) => item.layers);

      assert.deepEqual(
        [
          remainingFrame?.width,
          remainingFrame?.layout?.wrap?.gap,
          remainingLabel?.radius,
          remainingLocked?.height,
          remainingHidden?.width,
        ],
        [20, 20, 20, 20, 20],
      );
      assert.deepEqual(
        [
          remainingFrame?.numberBindings,
          remainingLabel?.numberBindings,
          remainingLocked?.numberBindings,
          remainingHidden?.numberBindings,
        ],
        [undefined, { height: other.id }, undefined, undefined],
      );
      const empty = yield* changeNumberVariable(removed, { kind: "delete", id: other.id });
      assert.isFalse("numberVariables" in empty);
      assert.deepEqual(yield* readDesign(yield* writeDesign(empty)), empty);
    }),
);

it.effect("rejects incompatible bindings, inaccessible layers and zero edits atomically", () =>
  Effect.gen(function* () {
    const blocked: readonly [Layer, readonly NumberProperty[]][] = [
      [make("g", "Frame", { group: true }), ["width", "radius"]],
      [card, ["gap", "padding", "lineGap"]],
      [make("f", "Frame", { layout: flow(16, 24, 12, true, "free") }), ["gap", "lineGap"]],
      [make("n", "Frame", { layout: flow(16, 24, 12, false) }), ["lineGap"]],
      [make("r", "Rectangle", { radius: corners }), ["radius"]],
      [make("e", "Ellipse"), ["radius"]],
      [make("t", "Text"), ["radius"]],
      [
        make("h", "Frame", { widthSizing: sizing("hug"), heightSizing: sizing("fill") }),
        ["width", "height"],
      ],
    ];

    const parent = make("par", "Frame", { locked: true });
    const child = make("ch", "Rectangle", { parent: parent.id });
    const hidden = make("hid", "Rectangle", { hidden: true });
    const away = make("away", "Rectangle");

    const lockedWidth = make("dim", "Rectangle", {
      width: 16,
      locked: true,
      numberBindings: widthLink,
    });

    const bound: Layer = { ...frame, numberBindings: { gap: space.id, padding: other.id } };
    const p1 = [bound, ...blocked.map(([layer]) => layer), parent, child, hidden];
    const file = fileOf(p1, [space, zero, other], [away, lockedWidth]);
    const missing = variableId("missing");

    const invalid: NumberVariableCommand[] = [
      cmd.create(missing, " ", card.id, "width"),
      cmd.create(missing, "ZERO", card.id, "width"),
      cmd.create(space.id, "Dup", card.id, "width"),
      cmd.bind(missing, card.id, "width"),
      cmd.bind(zero.id, card.id, "width"),
      cmd.bind(zero.id, card.id, "height"),
      cmd.edit(missing, "X", 8),
      cmd.edit(space.id, " ", 8),
      cmd.edit(space.id, "zero", 8),
      ...[-1, Number.NaN, Number.POSITIVE_INFINITY, 0].map((value) =>
        cmd.edit(space.id, "Space", value),
      ),
      { kind: "delete", id: missing },
    ];

    for (const [layer, properties] of blocked)
      for (const property of properties)
        invalid.push(
          cmd.create(missing, "F", layer.id, property),
          cmd.bind(space.id, layer.id, property),
        );

    for (const id of [parent.id, child.id, hidden.id, away.id, LayerId.make("absent")])
      invalid.push(
        cmd.create(missing, "F", id, "width"),
        cmd.bind(space.id, id, "width"),
        cmd.detach(id, "width"),
      );

    for (const item of invalid)
      assert.isAbove(
        (yield* Effect.flip(changeNumberVariable(file, item))).reason.trim().length,
        0,
      );

    const zeroPadding = yield* changeNumberVariable(file, cmd.edit(other.id, "Other", 0));
    assert.strictEqual(activePage(zeroPadding).layers[0]?.layout?.padding, 0);
  }),
);

it.effect("drives a gap below zero, and nothing else", () =>
  Effect.gen(function* () {
    const stack = make("frame", "Frame", { layout: flow() });

    const file = yield* changeNumberVariable(fileOf([stack]), cmd.bind(space.id, stack.id, "gap"));

    const lower = yield* changeNumberVariable(file, cmd.edit(space.id, "Space", -12));
    const layer = lower.pages[0].layers[0];
    assert.strictEqual(layer?.layout?.gap, -12);
    assert.deepEqual(yield* readDesign(yield* writeDesign(lower)), lower);

    for (const property of ["padding", "radius", "width"] as const)
      assert.isTrue(
        yield* Effect.isFailure(
          changeNumberVariable(lower, cmd.bind(space.id, stack.id, property)),
        ),
      );

    // A variable that also sets a padding cannot go below zero.
    const both = yield* changeNumberVariable(file, cmd.bind(space.id, stack.id, "padding"));

    const refused = yield* Effect.flip(changeNumberVariable(both, cmd.edit(space.id, "Space", -1)));

    assert.include(refused.reason, "Only a gap can be negative");
  }),
);

it.effect("detaches overridden or stale references while retaining valid links", () =>
  Effect.gen(function* () {
    const bindings = { ...widthLink, ...radiusLink, ...gapLink, lineGap: space.id };

    const linked = make("frame", "Frame", {
      width: 16,
      radius: 16,
      layout: flow(16, 24, 16),
      numberBindings: bindings,
    });

    const file = fileOf([linked, card]);
    const current: Sheet = { version: 1, name: file.name, layers: activePage(file).layers };

    const moved = yield* commit(current, {
      kind: "change",
      edits: new Map([[frame.id, { x: 17 }]]),
    });

    const movedFile = withSheet(file, moved);
    assert.strictEqual(reconcileTokens(movedFile, file), movedFile);
    const patch = { radius: 4, widthSizing: sizing("hug"), layout: flow(16, 24, 16, false) };

    const overridden = yield* commit(moved, {
      kind: "change",
      edits: new Map([[frame.id, patch]]),
    });

    const reconciled = reconcileTokens(withSheet(file, overridden), file);
    assert.deepEqual(activePage(reconciled).layers[0]?.numberBindings, gapLink);
    assert.deepEqual(yield* readDesign(yield* writeDesign(reconciled)), reconciled);

    const dangling = make("d", "Rectangle", { width: 16 });
    const mismatch = make("m", "Rectangle", { width: 99 });
    const unsupported = make("k", "Ellipse", { radius: 16 });
    const partial = make("p", "Frame", { radius: 4, layout: flow(16), numberBindings: gapLink });
    const copy = { ...linked, id: LayerId.make("copy") };

    const pasted: Layer[] = [
      { ...dangling, numberBindings: { width: variableId("missing") } },
      { ...mismatch, numberBindings: widthLink },
      { ...unsupported, numberBindings: radiusLink },
      { ...partial, numberBindings: { ...gapLink, ...radiusLink } },
      copy,
    ];

    const repaired = reconcileTokens(fileOf(file.pages[0].layers, [space], pasted), file);
    assert.deepEqual(repaired.pages[1]?.layers, [dangling, mismatch, unsupported, partial, copy]);
    assert.strictEqual(reconcileTokens(repaired), repaired);
    assert.isUndefined(activePage(fromSheet(current)).layers[0]?.numberBindings);
  }),
);

it.effect(
  "opens legacy files, round trips zero and rejects malformed variable definitions and links",
  () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* readDesign(JSON.stringify(sheet)), base);
      assert.deepEqual(yield* readDesign(JSON.stringify(base)), base);
      assert.isUndefined((yield* readDesign(JSON.stringify(base))).numberVariables);
      const lineGapLink = { lineGap: space.id };

      const zeroInset = make("frame", "Frame", {
        layout: flow(16, 0, 16),
        numberBindings: { ...gapLink, ...lineGapLink, padding: zero.id },
      });

      const linkedFile = fileOf([zeroInset], [space, zero]);
      assert.deepEqual(yield* readDesign(yield* writeDesign(linkedFile)), linkedFile);

      const boundCard: Layer = { ...card, width: 16, numberBindings: widthLink };

      const bad: readonly unknown[] = [
        { ...sheet, layers: [boundCard] },
        { ...sheet, numberVariables: [space] },
        { ...base, pages: [{ ...base.pages[0], layers: [boundCard] }] },
        { ...base, numberVariables: [space, { id: space.id, name: "Dup", value: 8 }] },
        { ...base, numberVariables: [space, { id: variableId("d"), name: "space", value: 8 }] },
        { ...base, numberVariables: [{ id: "BadId", name: "Space", value: 8 }] },
        { ...base, numberVariables: [{ id: "space", name: " Space ", value: 8 }] },
        { ...base, numberVariables: [{ id: "space", name: "Space", value: -10_001 }] },
        fileOf(
          [
            make("p", "Frame", {
              layout: flow(16, 24, 0),
              numberBindings: { padding: variableId("low") },
            }),
          ],
          [{ id: variableId("low"), name: "Low", value: -4 }],
        ),
        fileOf([{ ...card, width: 16, numberBindings: { width: variableId("missing") } }]),
        fileOf([{ ...card, width: 99, numberBindings: widthLink }]),
        fileOf([make("g", "Frame", { group: true, width: 16, numberBindings: widthLink })]),
        fileOf([make("e", "Ellipse", { radius: 16, numberBindings: radiusLink })]),
        fileOf([make("c", "Rectangle", { radius: corners, numberBindings: radiusLink })]),
        fileOf([
          make("f", "Frame", { layout: flow(16, 24, 12, true, "free"), numberBindings: gapLink }),
        ]),
        fileOf([
          make("n", "Frame", { layout: flow(16, 24, 16, false), numberBindings: lineGapLink }),
        ]),
        fileOf([
          make("h", "Frame", { width: 16, widthSizing: sizing("hug"), numberBindings: widthLink }),
        ]),
      ];

      for (const input of bad)
        assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(input))));
    }),
);
