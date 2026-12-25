import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  LayerId,
  OtherStyles,
  apply,
  fromSheet,
  maxOtherStyleCount,
  maxOtherStyleValueLength,
  newLayer,
  otherStyleReactKey,
  parseOtherStyleDeclaration,
  readDesign,
  writeDesign,
} from "./index.ts";

const isOtherStyles = Schema.is(OtherStyles);

it.effect("round-trips valid otherStyles through saved JSON and omits empty maps on clear", () =>
  Effect.gen(function* () {
    const text = {
      ...newLayer(LayerId.make("headline"), "Text", { x: 10, y: 20, width: 240, height: 60 }),
      otherStyles: {
        "text-shadow": "0px 2px 6px oklch(0.6 0.25 145 / 0.5)",
        "word-spacing": "4px",
        "text-wrap": "balance",
        "font-variant-numeric": "tabular-nums slashed-zero",
        "aspect-ratio": "16 / 9",
        cursor: "pointer",
        "-webkit-font-smoothing": "antialiased",
      },
    };

    const doc = fromSheet({ version: 1, name: "Extra", layers: [text] });
    const json = yield* writeDesign(doc);
    const decoded = yield* readDesign(json);
    assert.deepEqual(decoded.pages[0].layers[0]?.otherStyles, text.otherStyles);

    const cleared = apply(
      { version: 1, name: "Extra", layers: [text] },
      { kind: "change", edits: new Map([[text.id, { otherStyles: {} }]]) },
    );

    assert.isUndefined(cleared.layers[0]?.otherStyles);
    assert.isFalse("otherStyles" in (cleared.layers[0] ?? {}));
  }),
);

it("enforces the security boundary: allowlist, no remote urls, no escape, no custom props, strict limits", () => {
  // Valid declarations normalize camelCase and whitespace cleanly.
  assert.deepEqual(parseOtherStyleDeclaration("textShadow", " 0 2px  4px rgba(0, 0, 0, 0.25) "), {
    property: "text-shadow",
    value: "0 2px 4px rgba(0, 0, 0, 0.25)",
  });
  assert.deepEqual(parseOtherStyleDeclaration("WebkitFontSmoothing", "antialiased"), {
    property: "-webkit-font-smoothing",
    value: "antialiased",
  });
  assert.deepEqual(parseOtherStyleDeclaration("MozOsxFontSmoothing", "grayscale"), {
    property: "-moz-osx-font-smoothing",
    value: "grayscale",
  });
  assert.deepEqual(parseOtherStyleDeclaration("columnCount", 3), {
    property: "column-count",
    value: "3",
  });
  assert.strictEqual(otherStyleReactKey("text-shadow"), "textShadow");
  assert.strictEqual(otherStyleReactKey("-webkit-font-smoothing"), "WebkitFontSmoothing");
  assert.strictEqual(otherStyleReactKey("-moz-osx-font-smoothing"), "MozOsxFontSmoothing");

  // Inspector-supported properties must NEVER enter otherStyles.
  for (const [prop, val] of [
    ["width", "200px"],
    ["height", "100px"],
    ["color", "#ff0000"],
    ["background-color", "#000000"],
    ["border-radius", "8px"],
    ["font-size", "16px"],
    ["font-weight", "700"],
    ["opacity", "0.5"],
    ["outline", "2px solid red"],
    ["filter", "blur(4px)"],
    ["mix-blend-mode", "multiply"],
    ["box-shadow", "0 2px 4px black"],
    ["transform", "rotate(10deg)"],
    ["padding", "12px"],
    ["gap", "8px"],
    ["display", "flex"],
  ] as const) {
    assert.isUndefined(parseOtherStyleDeclaration(prop, val), prop);
  }

  // Hostile, escaping, remote-fetching, or custom-property declarations MUST be rejected.
  for (const [prop, val] of [
    ["position", "fixed"],
    ["position", "sticky"],
    ["z-index", "999999"],
    ["pointer-events", "none"],
    ["visibility", "hidden"],
    ["inset", "0"],
    ["behavior", "url(https://evil.test/x.htc)"],
    ["-moz-binding", "url(https://evil.test/x.xml)"],
    ["--accent", "#ff0000"],
    ["cursor", "url(https://evil.test/c.png), auto"],
    ["text-shadow", "0 1px 2px var(--accent)"],
    ["text-shadow", "0 1px 2px #000; position: fixed"],
    ["text-shadow", "0 1px 2px #000 !important"],
    ["text-shadow", "expression(alert(1))"],
    ["accent-color", "url(https://evil.test/a.png)"],
    ["accent-color", "var(--ink)"],
    ["word-spacing", "4px /* comment */"],
    ["word-spacing", "4px\nposition: fixed"],
    ["column-count", "99"],
    ["aspect-ratio", "0 / 1"],
    ["text-wrap", "javascript:alert(1)"],
  ] as const) {
    assert.isUndefined(parseOtherStyleDeclaration(prop, val), prop + ": " + val);
    assert.isFalse(isOtherStyles({ [prop]: val }), prop + ": " + val);
  }

  // Per-value size limit.
  const tooLong = "0 1px 2px #000000, ".repeat(20) + "0 1px 2px #000000";
  assert.isAbove(tooLong.length, maxOtherStyleValueLength);
  assert.isFalse(isOtherStyles({ "text-shadow": tooLong }));

  // Per-layer declaration count limit (> 32 rejected).
  const manyEntries: Record<string, string> = {};

  for (const [prop, val] of [
    ["cursor", "pointer"],
    ["user-select", "none"],
    ["text-wrap", "balance"],
    ["word-break", "break-word"],
    ["hyphens", "auto"],
    ["line-break", "strict"],
    ["text-align-last", "center"],
    ["text-justify", "inter-word"],
    ["text-rendering", "optimizeLegibility"],
    ["font-kerning", "normal"],
    ["font-variant-caps", "small-caps"],
    ["font-variant-numeric", "tabular-nums"],
    ["font-variant-ligatures", "common-ligatures"],
    ["writing-mode", "horizontal-tb"],
    ["text-orientation", "mixed"],
    ["direction", "ltr"],
    ["isolation", "isolate"],
    ["box-decoration-break", "clone"],
    ["image-rendering", "pixelated"],
    ["shape-rendering", "geometricPrecision"],
    ["object-fit", "cover"],
    ["object-position", "center"],
    ["scroll-behavior", "smooth"],
    ["overscroll-behavior", "contain"],
    ["touch-action", "manipulation"],
    ["backface-visibility", "hidden"],
    ["list-style-type", "disc"],
    ["list-style-position", "inside"],
    ["column-rule-style", "solid"],
    ["column-rule-width", "1px"],
    ["column-rule-color", "#112233"],
    ["column-count", "2"],
    ["text-shadow", "0 1px 2px #000000"],
  ] as const) {
    manyEntries[prop] = val;
  }

  assert.isAbove(Object.keys(manyEntries).length, maxOtherStyleCount);
  assert.isFalse(isOtherStyles(manyEntries));
});
