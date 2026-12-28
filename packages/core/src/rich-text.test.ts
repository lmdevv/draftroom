import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  applyTextEdit,
  ColorTokenId,
  commit,
  decodeLayers,
  encodeLayers,
  Layer,
  LayerId,
  newLayer,
  readRangePaint,
  readSheet,
  replaceTextRange,
  SafeUrl,
  segmentText,
  sliceTextRuns,
  styleRange,
  styleRangePaint,
  TextRun,
  validTextRuns,
  writeSheet,
  type Sheet,
} from "./index.ts";

const text = "abcdefgh";

const bold = { start: 2, end: 6, bold: true };

const runs = [bold];

const layer = {
  ...newLayer(LayerId.make("label"), "Text", { x: 0, y: 0, width: 220, height: 50 }),
  text,
};

const href = SafeUrl.make("https://example.org/guide?a=1&b=2");

it("rejects invalid offsets, weights, colors, decorations and link protocols", () => {
  for (const patch of [
    { start: -1 },
    { start: 1.5 },
    { end: 2 },
    { end: 1 },
    { weight: 0 },
    { weight: 1001 },
    { weight: 466.5 },
    { color: "blue" },
    { decoration: "overline" },
    { href: "JavaScript:alert(1)" },
    { href: " java\nscript:alert(1)" },
    { href: "data:text/html,hello" },
    { href: "file:///tmp" },
  ])
    assert.isFalse(Schema.is(TextRun)({ ...bold, ...patch }));

  for (const link of [
    href,
    "http://example.org",
    "tel:+123",
    "mailto:info@example.org",
    "#details",
  ])
    assert.isTrue(Schema.is(SafeUrl)(link));
});

it("checks bounds, order, overlap and canonical neighbors against the owning layer", () => {
  const valid = Schema.is(Layer);
  const left = { start: 0, end: 2, italic: true };

  assert.isTrue(valid({ ...layer, runs: [left, bold] }));
  assert.isFalse(valid({ ...layer, runs, kind: "Frame" }));

  for (const invalid of [
    [{ ...bold, end: 9 }],
    [bold, left],
    [{ ...left, end: 3 }, bold],
    [{ ...bold, start: 0, end: 2 }, bold],
  ])
    assert.isFalse(valid({ ...layer, runs: invalid }));
});

it("splits partially selected styles, preserves independent fields and coalesces on removal", () => {
  const linked = styleRange(text, runs, 4, 8, { href, color: "#007755" });

  assert.deepEqual(linked, [
    { ...bold, end: 4 },
    { ...bold, start: 4, href, color: "#007755" },
    { start: 6, end: 8, href, color: "#007755" },
  ]);
  const middle = styleRange(text, runs, 3, 5, { italic: true, decoration: "line-through" });
  assert.deepEqual(middle, [
    { ...bold, end: 3 },
    { ...bold, start: 3, end: 5, italic: true, decoration: "line-through" },
    { ...bold, start: 5 },
  ]);
  assert.deepEqual(styleRange(text, middle, 3, 5, { italic: null, decoration: null }), runs);
  assert.deepEqual(styleRange(text, linked, 4, 8, { href: null, color: null }), runs);
  assert.deepEqual(styleRange(text, runs, 0, 8, { weight: -1 }), runs);
  assert.deepEqual(styleRange(text, runs, 2, 2, { bold: false }), runs);
  assert.deepEqual(styleRange(text, runs, -1, 9, { bold: false }), runs);
});

it("preserves plain gaps, newlines and UTF-16 selection offsets", () => {
  assert.deepEqual(segmentText("a🌊\nb", [{ start: 1, end: 3, href }]), [
    { start: 0, end: 1, text: "a" },
    { start: 1, end: 3, text: "🌊", href },
    { start: 3, end: 5, text: "\nb" },
  ]);
  assert.deepEqual(segmentText(""), []);
  assert.deepEqual(segmentText(text), [{ start: 0, end: 8, text }]);
});

it("shifts or extends only the run containing an insertion and disambiguates repeated letters", () => {
  for (const next of ["Xabcdefgh", "abXcdefgh"])
    assert.deepEqual(applyTextEdit(text, next, runs), [{ ...bold, start: 3, end: 7 }]);

  assert.deepEqual(applyTextEdit(text, "abc🌊defgh", runs), [{ ...bold, end: 8 }]);

  for (const next of ["abcdefXgh", "abcdefghX", text])
    assert.deepEqual(applyTextEdit(text, next, runs), runs);

  assert.deepEqual(applyTextEdit("aaaaaaaa", "aaaaaaaaa", runs, 3), [
    { ...bold, start: 3, end: 7 },
  ]);
  assert.deepEqual(applyTextEdit("aaaaaaaa", "aaaaaaa", runs, 3), [{ ...bold, end: 5 }]);
});

it("shrinks, removes and joins runs across deletion and replacement boundaries", () => {
  assert.deepEqual(applyTextEdit(text, "acdefgh", runs), [{ ...bold, start: 1, end: 5 }]);
  assert.deepEqual(applyTextEdit(text, "abcefgh", runs), [{ ...bold, end: 5 }]);
  assert.deepEqual(applyTextEdit(text, "abcdefh", runs), runs);
  assert.deepEqual(applyTextEdit(text, "aefgh", runs), [{ ...bold, start: 1, end: 3 }]);
  assert.deepEqual(applyTextEdit(text, "abcdh", runs), [{ ...bold, end: 4 }]);
  assert.deepEqual(applyTextEdit(text, "abXgh", runs), [{ ...bold, end: 3 }]);
  assert.deepEqual(applyTextEdit(text, "abgh", runs), []);
  assert.deepEqual(applyTextEdit(text, "", runs), []);

  const two = [
    { ...bold, start: 0, end: 3 },
    { ...bold, start: 5, end: 8 },
  ];

  assert.deepEqual(applyTextEdit(text, "abgh", two), [{ ...bold, start: 0, end: 4 }]);
  assert.deepEqual(applyTextEdit(text, "abXgh", two), [
    { ...bold, start: 0, end: 2 },
    { ...bold, start: 3, end: 5 },
  ]);
});

it("clips a rich selection and splits the destination around pasted content", () => {
  const copied = sliceTextRuns([{ start: 0, end: 4, href }], 2, 5);
  assert.deepEqual(copied, [{ start: 0, end: 2, href }]);
  assert.deepEqual(replaceTextRange(runs, 3, 4, 3, copied), [
    { ...bold, end: 3 },
    { start: 3, end: 5, href },
    { ...bold, start: 6, end: 8 },
  ]);
});

const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 }));

it.prop(
  "all edits retain canonical offsets and losslessly segment the resulting text",
  [index, index, Schema.String],
  ([a, b, insert]) => {
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    const source = styleRange(text, runs, 1, 5, { href });
    const next = text.slice(0, start) + insert + text.slice(end);
    const updated = applyTextEdit(text, next, source, start + insert.length);
    assert.isTrue(Schema.is(Layer)({ ...layer, text: next, runs: updated }));
    assert.strictEqual(
      segmentText(next, updated)
        .map((part) => part.text)
        .join(""),
      next,
    );
  },
);

it.effect(
  "round trips legacy and mixed layers through files and clipboard, including inspector changes",
  () =>
    Effect.gen(function* () {
      const mixed = {
        ...layer,
        runs: styleRange(text, runs, 4, 8, { href, weight: 622, color: "#127c53" }),
      };

      for (const item of [layer, mixed]) {
        const sheet: Sheet = { version: 1, name: "Letter", layers: [item] };
        assert.deepEqual(yield* readSheet(yield* writeSheet(sheet)), sheet);
        assert.deepEqual(yield* decodeLayers(yield* encodeLayers([item])), [item]);
      }

      const sheet: Sheet = { version: 1, name: "Letter", layers: [mixed] };

      const updated = yield* commit(sheet, {
        kind: "change",
        edits: new Map([[layer.id, { text: "abcd" }]]),
      });

      assert.deepEqual(updated.layers[0]?.runs, [{ ...bold, end: 4 }]);
      const invalid = JSON.stringify({ ...sheet, layers: [{ ...mixed, text: "a" }] });
      assert.isTrue(Schema.isSchemaError(yield* Effect.flip(readSheet(invalid))));
    }),
);

it("keeps the opacity of a colored range until its color is cleared", () => {
  const faded = [{ start: 0, end: 5, color: "#ff0000", colorOpacity: 0.4 }];
  assert.isTrue(validTextRuns("Hello", faded));
  assert.deepEqual(styleRange("Hello", faded, 0, 2, { bold: true }), [
    { start: 0, end: 2, color: "#ff0000", colorOpacity: 0.4, bold: true },
    { start: 2, end: 5, color: "#ff0000", colorOpacity: 0.4 },
  ]);
  assert.deepEqual(styleRange("Hello", faded, 0, 5, { color: null }), []);
  assert.isFalse(
    validTextRuns("Hello", [
      { start: 0, end: 2, color: "#ff0000" },
      { start: 2, end: 5, color: "#ff0000", colorOpacity: 1 },
    ]),
  );
});

it("changes range opacity while preserving mixed colors and detects mixed opacity", () => {
  const phrase = "Red plain Blue";

  const styled = [
    { start: 0, end: 3, color: "#ff0000" },
    { start: 10, end: 14, color: "#0000ff", colorOpacity: 0.5 },
  ];

  const all = segmentText(phrase, styled);
  assert.deepEqual(readRangePaint(all, "#22222a"), {
    color: "#ff0000",
    colorMixed: true,
    colorTokenMixed: false,
    opacity: 1,
    opacityMixed: true,
  });

  // Changing only opacity keeps each segment's own color and materializes the layer ink on plain text.
  const faded = styleRangePaint(phrase, styled, 0, phrase.length, { opacity: 0.4 }, "#22222a");
  assert.isTrue(validTextRuns(phrase, faded));
  assert.deepEqual(faded, [
    { start: 0, end: 3, color: "#ff0000", colorOpacity: 0.4 },
    { start: 3, end: 10, color: "#22222a", colorOpacity: 0.4 },
    { start: 10, end: 14, color: "#0000ff", colorOpacity: 0.4 },
  ]);

  assert.deepEqual(readRangePaint(segmentText(phrase, faded), "#22222a"), {
    color: "#ff0000",
    colorMixed: true,
    colorTokenMixed: false,
    opacity: 0.4,
    opacityMixed: false,
  });

  // Changing only color preserves each segment's existing opacity.
  const green = styleRangePaint(phrase, styled, 0, phrase.length, { color: "#00aa00" }, "#22222a");
  assert.deepEqual(green, [
    { start: 0, end: 10, color: "#00aa00" },
    { start: 10, end: 14, color: "#00aa00", colorOpacity: 0.5 },
  ]);

  // Setting opacity back to 1 omits colorOpacity cleanly and coalesces neighbors.
  const restored = styleRangePaint(phrase, green, 0, phrase.length, { opacity: 1 }, "#22222a");
  assert.deepEqual(restored, [{ start: 0, end: 14, color: "#00aa00" }]);

  // Setting both color and opacity updates everything in one pass.
  const both = styleRangePaint(
    phrase,
    styled,
    4,
    14,
    { color: "#cc5500", opacity: 0.25 },
    "#22222a",
  );

  assert.deepEqual(both, [
    { start: 0, end: 3, color: "#ff0000" },
    { start: 4, end: 14, color: "#cc5500", colorOpacity: 0.25 },
  ]);
});

it("omits range opacity for non-solid text until every selected character has its own color", () => {
  const phrase = "Glow ink";

  // Uncolored gradient text: no opacity offered, and opacity-only edit leaves characters uncolored.
  assert.deepEqual(readRangePaint(segmentText(phrase, []), undefined), {
    color: "#000000",
    colorMixed: false,
    colorTokenMixed: false,
    opacityMixed: false,
  });
  assert.deepEqual(styleRangePaint(phrase, [], 0, 4, { opacity: 0.5 }, undefined), []);

  // Partly colored selection on gradient text: mixed color, still no opacity offered.
  const partial = [{ start: 0, end: 4, color: "#ff0000" }];
  assert.deepEqual(readRangePaint(segmentText(phrase, partial), undefined), {
    color: "#ff0000",
    colorMixed: true,
    colorTokenMixed: false,
    opacityMixed: false,
  });

  // Only already-colored characters take an opacity-only edit; uncolored ones stay gradient.
  assert.deepEqual(
    styleRangePaint(phrase, partial, 0, phrase.length, { opacity: 0.4 }, undefined),
    [{ start: 0, end: 4, color: "#ff0000", colorOpacity: 0.4 }],
  );

  // Once every selected character has its own color, opacity is offered and editable.
  const colored = styleRangePaint(phrase, partial, 0, 4, { color: "#00aa88" }, undefined);

  const selectedColored = segmentText(phrase, colored).filter(
    (run) => run.start < 4 && run.end > 0,
  );

  assert.deepEqual(readRangePaint(selectedColored, undefined), {
    color: "#00aa88",
    colorMixed: false,
    colorTokenMixed: false,
    opacity: 1,
    opacityMixed: false,
  });

  const fadedColored = styleRangePaint(phrase, colored, 0, 4, { opacity: 0.6 }, undefined);
  assert.deepEqual(fadedColored, [{ start: 0, end: 4, color: "#00aa88", colorOpacity: 0.6 }]);
});

it("links, inherits, and detaches color tokens on selected text ranges", () => {
  const brand = ColorTokenId.make("brand");
  const accent = ColorTokenId.make("accent");
  const phrase = "Hello world";

  // Linking a range stores both resolved color and colorToken.
  const linked = styleRangePaint(
    phrase,
    [],
    0,
    5,
    { color: "#e11d48", colorToken: accent },
    "#2563eb",
    1,
    brand,
  );

  assert.deepEqual(linked, [{ start: 0, end: 5, color: "#e11d48", colorToken: accent }]);
  assert.deepEqual(readRangePaint(segmentText(phrase, linked).slice(0, 1), "#2563eb", 1, brand), {
    color: "#e11d48",
    colorMixed: false,
    colorToken: accent,
    colorTokenMixed: false,
    opacity: 1,
    opacityMixed: false,
  });

  // Spanning linked and inherited-token ranges reports colorTokenMixed.
  assert.isTrue(readRangePaint(segmentText(phrase, linked), "#2563eb", 1, brand).colorTokenMixed);

  // Detaching the linked word drops colorToken while keeping its resolved color.
  const detached = styleRangePaint(phrase, linked, 0, 5, { colorToken: null }, "#2563eb", 1, brand);
  assert.deepEqual(detached, [{ start: 0, end: 5, color: "#e11d48" }]);

  // Detaching an uncolored word that inherited layer.fillToken bakes the resolved ink color.
  const baked = styleRangePaint(phrase, [], 6, 11, { colorToken: null }, "#2563eb", 1, brand);
  assert.deepEqual(baked, [{ start: 6, end: 11, color: "#2563eb" }]);
});
