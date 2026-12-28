import { assert, it } from "@effect/vitest";
import { Effect, Predicate } from "effect";
import {
  commit,
  editableRoots,
  LayerId,
  newLayer,
  patchLayer,
  readSheet,
  writeSheet,
} from "./index.ts";
import type { Layer, Sheet } from "./model.ts";
import { paintEdits, strokeOf, strokePatch, swapPaints, visibleStroke } from "./paints.ts";

const box = { x: 0, y: 0, width: 80, height: 40 };

const make = (name: string, kind: Layer["kind"], overrides?: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(name), kind, box),
  ...overrides,
});

const sheet = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Paints", layers });

const visiblePaint = (layer: Layer) => ({
  fill:
    layer.fillEnabled === false
      ? undefined
      : Predicate.isString(layer.fill)
        ? layer.fill.toLowerCase()
        : layer.fill,
  stroke: (() => {
    const stroke = visibleStroke(strokeOf(layer));

    return stroke === undefined
      ? undefined
      : { color: stroke.color.toLowerCase(), width: stroke.width };
  })(),
});

it("resolves visibleStroke, strokeOf and strokePatch by layer kind", () => {
  assert.strictEqual(visibleStroke(undefined), undefined);
  assert.strictEqual(visibleStroke({ color: "#112233", width: 0 }), undefined);
  assert.strictEqual(visibleStroke({ color: "#112233", width: 0, enabled: true }), undefined);
  assert.strictEqual(visibleStroke({ color: "#112233", width: 3, enabled: false }), undefined);

  const legacy = { color: "#112233", width: 2 };
  const enabled = { color: "#112233", width: 2, enabled: true };
  assert.strictEqual(visibleStroke(legacy), legacy);
  assert.strictEqual(visibleStroke(enabled), enabled);

  const rect = make("rect", "Rectangle");
  const textWithOldBorder = make("title", "Text", { border: legacy });
  const textWithStroke = make("label", "Text", { border: legacy, textStroke: enabled });
  assert.deepEqual(strokeOf(rect), { color: "#000000", width: 0 });
  assert.deepEqual(strokeOf(textWithOldBorder), { color: "#000000", width: 0 });
  assert.strictEqual(strokeOf(textWithStroke), enabled);

  assert.deepEqual(strokePatch(rect, enabled), { border: enabled });
  assert.deepEqual(strokePatch(textWithOldBorder, enabled), { textStroke: enabled });
});

it("skips groups, locked, hidden, invisible pairs and equivalent visible colors", () => {
  const group = make("group", "Frame", {
    group: true,
    fill: "#ff0000",
    border: { color: "#00ff00", width: 2 },
  });

  const locked = make("locked", "Rectangle", {
    locked: true,
    fill: "#ff0000",
    border: { color: "#00ff00", width: 2 },
  });

  const hidden = make("hidden", "Ellipse", {
    hidden: true,
    fill: "#ff0000",
    border: { color: "#00ff00", width: 2 },
  });

  const bothOffMissing = make("off-missing", "Rectangle", { fillEnabled: false });

  const bothOffZero = make("off-zero", "Rectangle", {
    fillEnabled: false,
    border: { color: "#112233", width: 0, enabled: true },
  });

  const bothOffDisabled = make("off-disabled", "Frame", {
    fillEnabled: false,
    border: { color: "#112233", width: 4, enabled: false },
  });

  const sameCaseInsensitive = make("same-color", "Rectangle", {
    fill: "#aabbcc",
    border: { color: "#AABBCC", width: 2 },
  });

  const textOffWithOldBorder = make("text-off", "Text", {
    fillEnabled: false,
    border: { color: "#aa0000", width: 2 },
  });

  const sameColorOneOff = make("same-one-off", "Rectangle", {
    fill: "#aabbcc",
    border: { color: "#AABBCC", width: 3, enabled: false },
  });

  const edits = swapPaints([
    group,
    locked,
    hidden,
    bothOffMissing,
    bothOffZero,
    bothOffDisabled,
    sameCaseInsensitive,
    textOffWithOldBorder,
    sameColorOneOff,
  ]);

  assert.strictEqual(swapPaints([]).size, 0);
  assert.deepEqual([...edits.keys()], [sameColorOneOff.id]);
  assert.deepEqual(edits.get(sameColorOneOff.id), {
    fill: "#AABBCC",
    fillEnabled: false,
    border: { color: "#aabbcc", width: 3, enabled: true },
  });
});

it.effect(
  "swaps colors and visibility through commit, preserving stroke widths and text borders on repeated swaps",
  () =>
    Effect.gen(function* () {
      const fillOnly = make("fill-only", "Rectangle", { fill: "#9d9bff" });

      const zeroStroke = make("zero-stroke", "Ellipse", {
        fill: "#ff5500",
        border: { color: "#184f45", width: 0 },
      });

      const disabledStroke = make("disabled-stroke", "Frame", {
        fill: "#112233",
        border: { color: "#445566", width: 4, enabled: false },
      });

      const strokeOnly = make("stroke-only", "Rectangle", {
        fill: "#ffffff",
        fillEnabled: false,
        border: { color: "#00aa88", width: 3 },
      });

      const bothVisible = make("both-visible", "Ellipse", {
        fill: "#111111",
        border: { color: "#eeeeee", width: 2 },
      });

      const legacyBorder = { color: "#aa0000", width: 5 };
      const text = make("text", "Text", { fill: "#22222a", border: legacyBorder });

      const textBoth = make("text-both", "Text", {
        fill: "#102030",
        textStroke: { color: "#f0e0d0", width: 2 },
        border: legacyBorder,
      });

      const child = {
        ...newLayer(LayerId.make("child"), "Rectangle", box, disabledStroke.id),
        fill: "#abcdef",
      };

      const start = sheet([
        fillOnly,
        zeroStroke,
        disabledStroke,
        child,
        strokeOnly,
        bothVisible,
        text,
        textBoth,
      ]);

      const selection = new Set(start.layers.map((layer) => layer.id));
      const onceEdits = swapPaints(editableRoots(start.layers, selection));
      assert.isFalse(onceEdits.has(child.id));

      const once = yield* commit(start, { kind: "change", edits: onceEdits });
      const byIdOnce = new Map(once.layers.map((layer) => [layer.id, layer]));

      // Paper strokes a layer that has no border with an outline.
      assert.isUndefined(byIdOnce.get(fillOnly.id)?.border);
      assert.deepEqual(byIdOnce.get(fillOnly.id)?.outline, {
        color: "#9d9bff",
        width: 1,
        style: "solid",
        offset: 0,
        enabled: true,
      });
      assert.strictEqual(byIdOnce.get(fillOnly.id)?.fillEnabled, false);

      assert.deepEqual(byIdOnce.get(zeroStroke.id)?.border, {
        color: "#ff5500",
        width: 1,
        enabled: true,
      });
      assert.strictEqual(byIdOnce.get(zeroStroke.id)?.fill, "#184f45");
      assert.strictEqual(byIdOnce.get(zeroStroke.id)?.fillEnabled, false);

      assert.deepEqual(byIdOnce.get(disabledStroke.id)?.border, {
        color: "#112233",
        width: 4,
        enabled: true,
      });
      assert.strictEqual(byIdOnce.get(disabledStroke.id)?.fill, "#445566");
      assert.strictEqual(byIdOnce.get(disabledStroke.id)?.fillEnabled, false);
      assert.strictEqual(byIdOnce.get(child.id)?.fill, "#abcdef");

      assert.strictEqual(byIdOnce.get(strokeOnly.id)?.fill, "#00aa88");
      assert.strictEqual(byIdOnce.get(strokeOnly.id)?.fillEnabled, true);
      assert.deepEqual(byIdOnce.get(strokeOnly.id)?.border, {
        color: "#ffffff",
        width: 3,
        enabled: false,
      });

      assert.strictEqual(byIdOnce.get(bothVisible.id)?.fill, "#eeeeee");
      assert.deepEqual(byIdOnce.get(bothVisible.id)?.border, {
        color: "#111111",
        width: 2,
        enabled: true,
      });

      assert.deepEqual(byIdOnce.get(text.id)?.border, legacyBorder);
      assert.deepEqual(byIdOnce.get(text.id)?.textStroke, {
        color: "#22222a",
        width: 1,
        enabled: true,
      });
      assert.strictEqual(byIdOnce.get(text.id)?.fillEnabled, false);

      assert.deepEqual(byIdOnce.get(textBoth.id)?.border, legacyBorder);
      assert.strictEqual(byIdOnce.get(textBoth.id)?.fill, "#f0e0d0");
      assert.deepEqual(byIdOnce.get(textBoth.id)?.textStroke, {
        color: "#102030",
        width: 2,
        enabled: true,
      });

      const twice = yield* commit(once, {
        kind: "change",
        edits: swapPaints(editableRoots(once.layers, selection)),
      });

      assert.deepEqual(twice.layers.map(visiblePaint), start.layers.map(visiblePaint));

      const byIdTwice = new Map(twice.layers.map((layer) => [layer.id, layer]));
      assert.deepEqual(byIdTwice.get(disabledStroke.id)?.border, {
        color: "#445566",
        width: 4,
        enabled: false,
      });
      assert.deepEqual(byIdTwice.get(strokeOnly.id)?.border, {
        color: "#00aa88",
        width: 3,
        enabled: true,
      });
      assert.deepEqual(byIdTwice.get(text.id)?.border, legacyBorder);
      assert.deepEqual(byIdTwice.get(text.id)?.textStroke, {
        color: "#000000",
        width: 1,
        enabled: false,
      });
      assert.deepEqual(byIdTwice.get(textBoth.id)?.border, legacyBorder);
    }),
);

it.effect(
  "round trips earlier and new paint fields and rejects invalid textStroke, colors and widths",
  () =>
    Effect.gen(function* () {
      const earlier = sheet([
        make("old-frame", "Frame", { border: { color: "#123456", width: 2 } }),
        make("old-rect", "Rectangle"),
        make("old-text", "Text", { border: { color: "#654321", width: 1 } }),
      ]);

      assert.deepEqual(yield* readSheet(yield* writeSheet(earlier)), earlier);

      const modern = sheet([
        make("rect", "Rectangle", {
          fillEnabled: false,
          border: { color: "#12ab34", width: 0, enabled: false },
        }),
        make("ellipse", "Ellipse", {
          fillEnabled: true,
          border: { color: "#ABCDEF", width: 2.5, enabled: true },
        }),
        make("text", "Text", {
          fillEnabled: false,
          border: { color: "#111111", width: 1 },
          textStroke: { color: "#ff00aa", width: 1.5, enabled: true },
        }),
      ]);

      assert.deepEqual(yield* readSheet(yield* writeSheet(modern)), modern);

      const validStroke = { color: "#112233", width: 2, enabled: true };

      for (const kind of ["Frame", "Rectangle", "Ellipse"] as const) {
        const layer = make("non-text-" + kind, kind);

        assert.isTrue(
          yield* Effect.isFailure(
            readSheet(JSON.stringify(sheet([{ ...layer, textStroke: validStroke }]))),
          ),
        );
        assert.isTrue(
          yield* Effect.isFailure(
            commit(sheet([layer]), {
              kind: "change",
              edits: new Map([[layer.id, { textStroke: validStroke }]]),
            }),
          ),
        );
      }

      const rect = make("r", "Rectangle");
      const text = make("t", "Text");

      for (const badColor of ["#fff", "red", "#12345g", "123456", ""]) {
        assert.isTrue(
          yield* Effect.isFailure(readSheet(JSON.stringify(sheet([{ ...rect, fill: badColor }])))),
        );
        assert.isTrue(
          yield* Effect.isFailure(
            readSheet(JSON.stringify(sheet([{ ...rect, border: { color: badColor, width: 1 } }]))),
          ),
        );
        assert.isTrue(
          yield* Effect.isFailure(
            readSheet(
              JSON.stringify(sheet([{ ...text, textStroke: { color: badColor, width: 1 } }])),
            ),
          ),
        );
      }

      for (const badWidth of [-1, -0.01]) {
        assert.isTrue(
          yield* Effect.isFailure(
            readSheet(
              JSON.stringify(sheet([{ ...rect, border: { color: "#112233", width: badWidth } }])),
            ),
          ),
        );
        assert.isTrue(
          yield* Effect.isFailure(
            readSheet(
              JSON.stringify(
                sheet([{ ...text, textStroke: { color: "#112233", width: badWidth } }]),
              ),
            ),
          ),
        );
      }

      for (const badWidth of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
        assert.isTrue(
          yield* Effect.isFailure(
            commit(sheet([rect]), {
              kind: "change",
              edits: new Map([[rect.id, { border: { color: "#112233", width: badWidth } }]]),
            }),
          ),
        );
        assert.isTrue(
          yield* Effect.isFailure(
            commit(sheet([text]), {
              kind: "change",
              edits: new Map([[text.id, { textStroke: { color: "#112233", width: badWidth } }]]),
            }),
          ),
        );
      }
    }),
);

it("sampling skips unchanged and protected paints, and restores a hidden glyph stroke at its original width", () => {
  const color = "#acdd24";

  const title = make("title", "Text", {
    textStroke: { color, width: 4, enabled: false },
    border: { width: 1, color: "#111111" },
    fill: color.toUpperCase(),
  });

  const locked = make("lock", "Ellipse", { locked: true });
  const group = make("group", "Frame", { group: true });
  const hidden = make("hidden", "Rectangle", { hidden: true });
  const layers = [title, locked, group, hidden];
  assert.strictEqual(paintEdits(layers, "fill", color).size, 0);
  const edits = paintEdits(layers, "stroke", color);
  assert.strictEqual(edits.size, 1);
  assert.deepStrictEqual(edits.get(title.id), { textStroke: { width: 4, color } });
});

it.effect(
  "preserves independent sides in files and paint actions and rejects malformed sides",
  () =>
    Effect.gen(function* () {
      const edge = { color: "#ad3e21", width: 5, opacity: 0.5, style: "dotted" } as const;

      const border = {
        width: 0,
        color: "#663322",
        placement: "outside",
        sides: { right: edge, bottom: edge, left: edge },
      } as const;

      const tile = make("tile", "Rectangle", { fill: "#123456", border });
      const source = sheet([tile]);
      assert.deepEqual(yield* readSheet(yield* writeSheet(source)), source);
      assert.strictEqual(visibleStroke(border), border);
      assert.isUndefined(visibleStroke({ ...border, enabled: false }));
      const side = paintEdits([tile], "left", "#ea321c").get(tile.id)?.border;
      assert.deepEqual(side?.sides?.left, { ...edge, color: "#ea321c" });
      assert.deepEqual(side?.sides?.bottom, edge);
      assert.strictEqual(side?.width, 0);

      // Painting a hidden side shows it again, even with the color it already has.
      for (const channel of ["right", "bottom", "left"] as const) {
        const sides = { ...border.sides, [channel]: { ...edge, visible: false } };
        const hidden = { ...tile, border: { ...border, sides } };
        const painted = paintEdits([hidden], channel, edge.color).get(tile.id)?.border;
        assert.deepEqual(painted?.sides?.[channel], edge, channel);
      }

      const swapped = swapPaints([tile]).get(tile.id)?.border;
      assert.strictEqual(swapped?.placement, "outside");
      assert.deepEqual(swapped?.sides, border.sides);

      for (const bad of [
        { ...border, placement: "far" },
        { ...border, style: "wavy" },
        { ...border, sides: { left: edge } },
        { ...border, sides: { ...border.sides, left: { ...edge, width: -1 } } },
        { ...border, sides: { ...border.sides, bottom: { ...edge, opacity: 2 } } },
        { ...border, sides: { ...border.sides, right: { ...edge, color: "transparent" } } },
      ])
        assert.isTrue(
          yield* Effect.isFailure(
            readSheet(JSON.stringify({ ...source, layers: [{ ...tile, border: bad }] })),
          ),
        );
    }),
);

function swapOnce(layer: Layer): Layer {
  const patch = swapPaints([layer]).get(layer.id);

  return patch === undefined ? layer : patchLayer(layer, patch);
}

it("swaps with the border again after it turned that border off", () => {
  const outline = { color: "#00aa00", width: 1, offset: 0, style: "solid" } as const;

  const tile: Layer = {
    ...newLayer(LayerId.make("both"), "Rectangle", { x: 0, y: 0, width: 40, height: 40 }),
    fill: "#ffffff",
    fillEnabled: false,
    border: { color: "#aa0000", width: 2 },
    outline,
  };

  const once = swapOnce(tile);
  assert.deepInclude(once, { fill: "#aa0000", fillEnabled: true, outline });
  assert.isFalse(once.border?.enabled);
  const twice = swapOnce(once);
  assert.deepInclude(twice, { fillEnabled: false, outline });
  assert.deepInclude(twice.border, { color: "#aa0000", width: 2, enabled: true });
});
