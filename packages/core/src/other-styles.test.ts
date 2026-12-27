import { assert, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import {
  ClientId,
  LayerId,
  OtherStyles,
  activeOtherStyles,
  apply,
  applyPatch,
  canvasExcludedOtherStyles,
  changeComponent,
  designToReplica,
  diffDesigns,
  encodeStyles,
  fromSheet,
  layerStyle,
  maxOtherStyleCount,
  maxOtherStyleValueLength,
  newLayer,
  otherStyleReactKey,
  parseOtherStyleDeclaration,
  pasteStyles,
  readDesign,
  replicaToDesign,
  OperationSeq,
  withSheet,
  writeDesign,
  type Layer,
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

const validPngMask =
  'url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")';

it.effect(
  "accepts masks, clip-path basic shapes, and harmless listed styles while rejecting unsafe URLs and disallowed properties",
  () =>
    Effect.gen(function* () {
      // Masks (gradients + embedded raster data URI) and clip-path basic shapes.
      assert.deepEqual(
        parseOtherStyleDeclaration("maskImage", "linear-gradient(to bottom, black, transparent)"),
        {
          property: "mask-image",
          value: "linear-gradient(to bottom, black, transparent)",
        },
      );
      assert.deepEqual(parseOtherStyleDeclaration("-webkit-mask-image", validPngMask), {
        property: "mask-image",
        value: validPngMask,
      });
      assert.deepEqual(parseOtherStyleDeclaration("WebkitMaskComposite", "source-in, xor"), {
        property: "mask-composite",
        value: "intersect, exclude",
      });
      assert.deepEqual(parseOtherStyleDeclaration("maskSize", "cover, 24px 24px"), {
        property: "mask-size",
        value: "cover, 24px 24px",
      });
      assert.deepEqual(parseOtherStyleDeclaration("maskPosition", "center, 10px 20%"), {
        property: "mask-position",
        value: "center, 10px 20%",
      });
      assert.deepEqual(parseOtherStyleDeclaration("maskRepeat", "no-repeat, repeat space"), {
        property: "mask-repeat",
        value: "no-repeat, repeat space",
      });
      assert.deepEqual(parseOtherStyleDeclaration("maskMode", "alpha, luminance"), {
        property: "mask-mode",
        value: "alpha, luminance",
      });

      for (const clipValue of [
        "none",
        "inset(10px 20px round 8px)",
        "circle(50% at 50% 50%)",
        "ellipse(40% 50% at left center)",
        "polygon(50% 0%, 100% 100%, 0% 100%)",
        "polygon(evenodd, 0px 0px, 100px 0px, 50px 100px)",
        "rect(10px 90px 90px 10px round 4px)",
        "xywh(10px 10px 80px 80px round 8px)",
        'path("M 0 0 L 100 0 L 50 100 Z")',
        "border-box",
      ]) {
        assert.isDefined(parseOtherStyleDeclaration("clip-path", clipValue), clipValue);
      }

      // Harmless listed styles.
      for (const [prop, val] of [
        ["break-inside", "avoid"],
        ["clear", "both"],
        ["container-type", "inline-size"],
        ["corner-shape", "squircle"],
        ["counter-reset", "section 0"],
        ["float", "left"],
        ["initial-letter", "2 drop"],
        ["orphans", "3"],
        ["quotes", "none"],
        ["resize", "both"],
        ["scroll-snap-type", "x mandatory"],
        ["shape-outside", "circle(50%)"],
        ["text-emphasis-style", "filled dot"],
        ["transform-style", "preserve-3d"],
      ] as const) {
        assert.deepEqual(
          parseOtherStyleDeclaration(prop, val),
          { property: prop, value: val },
          prop,
        );
      }

      assert.isTrue(canvasExcludedOtherStyles.has("resize"));

      // Remote mask URLs, SVG data URIs, clip-path url(), and refused styles stay rejected.
      for (const [prop, val] of [
        ["mask-image", "url(https://evil.test/mask.png)"],
        ["mask-image", 'url("http://evil.test/mask.png")'],
        ["mask-image", "url(//evil.test/mask.png)"],
        ["mask-image", "url(/local/mask.png)"],
        ["mask-image", "url(data:image/svg+xml;base64,PHN2Zy8+)"],
        ["mask-image", "url(#local-mask)"],
        ["mask-image", "linear-gradient(black, var(--fade))"],
        ["clip-path", "url(#clip)"],
        ["clip-path", "url(https://evil.test/clip.svg#c)"],
        ["shape-outside", "url(https://evil.test/s.png)"],
        ["visibility", "hidden"],
        ["zoom", "2"],
        ["offset-path", "path('M 0 0 L 100 100')"],
        ["animation-range", "entry 0% cover 100%"],
        ["animation-timeline", "scroll()"],
      ] as const) {
        assert.isUndefined(parseOtherStyleDeclaration(prop, val), prop + ": " + val);
        assert.isFalse(isOtherStyles({ [prop]: val }), prop + ": " + val);
      }

      // Round-trip masks, clip-path, and otherStylesDisabled through JSON, collab, components, and copy/paste styles.
      const masked: Layer = {
        ...newLayer(LayerId.make("masked"), "Rectangle", { x: 0, y: 0, width: 120, height: 120 }),
        otherStyles: {
          "clip-path": "polygon(50% 0%, 100% 100%, 0% 100%)",
          "mask-image": validPngMask,
          "mask-size": "cover",
        },
        otherStylesDisabled: ["mask-size"],
      };

      const doc = fromSheet({ version: 1, name: "Masked", layers: [masked] });
      const json = yield* writeDesign(doc);
      const decoded = yield* readDesign(json);
      assert.deepEqual(decoded.pages[0].layers[0]?.otherStyles, masked.otherStyles);
      assert.deepEqual(decoded.pages[0].layers[0]?.otherStylesDisabled, ["mask-size"]);

      // Active styles and layerStyle omit disabled properties.
      assert.deepEqual(activeOtherStyles(masked.otherStyles, masked.otherStylesDisabled), {
        "clip-path": "polygon(50% 0%, 100% 100%, 0% 100%)",
        "mask-image": validPngMask,
      });

      const rendered = layerStyle(
        masked,
        undefined,
        () => ({ backgroundImage: "", backgroundSize: "", backgroundOrigin: "border-box" }),
        { canvas: true },
      );

      assert.strictEqual(rendered.clipPath, "polygon(50% 0%, 100% 100%, 0% 100%)");
      assert.strictEqual(rendered.maskImage, validPngMask);
      assert.isUndefined(rendered.maskSize);

      // Removing the disabled key prunes otherStylesDisabled automatically.
      const pruned = apply(
        { version: 1, name: "Masked", layers: [masked] },
        {
          kind: "change",
          edits: new Map([[masked.id, { otherStyles: { "clip-path": "circle(50%)" } }]]),
        },
      );

      assert.isUndefined(pruned.layers[0]?.otherStylesDisabled);

      // Orphaned otherStylesDisabled entry is rejected by strict file decode.
      const orphanExit = yield* Effect.exit(
        readDesign(
          JSON.stringify({
            ...doc,
            pages: [
              {
                ...doc.pages[0],
                layers: [{ ...masked, otherStylesDisabled: ["cursor"] }],
              },
            ],
          }),
        ),
      );

      assert.isTrue(Exit.isFailure(orphanExit));

      // Collab sync transmits otherStylesDisabled as its own field register.
      const replica = designToReplica(doc);

      const toggled = apply(
        { version: 1, name: "Masked", layers: [masked] },
        { kind: "change", edits: new Map([[masked.id, { otherStylesDisabled: [] }]]) },
      );

      const syncPatch = diffDesigns(doc, withSheet(doc, toggled), {
        clientId: ClientId.make("c1"),
        seq: OperationSeq.make(1),
      });

      assert.isTrue(
        syncPatch.ops.some((op) => op.op === "layer.unset" && op.field === "otherStylesDisabled"),
      );
      const synced = applyPatch(replica, syncPatch);

      assert.isUndefined(replicaToDesign(synced).pages[0].layers[0]?.otherStylesDisabled);

      // Style copy/paste carries otherStyles and otherStylesDisabled.
      const target = newLayer(LayerId.make("target"), "Rectangle", {
        x: 200,
        y: 0,
        width: 120,
        height: 120,
      });

      const copied = yield* encodeStyles(masked);

      const pasted = yield* pasteStyles(
        { version: 1, name: "Paste", layers: [masked, target] },
        new Set([target.id]),
        copied,
      );

      assert.deepEqual(pasted.layers[1]?.otherStyles, masked.otherStyles);
      assert.deepEqual(pasted.layers[1]?.otherStylesDisabled, ["mask-size"]);

      // Component instances inherit and override otherStyles + otherStylesDisabled.
      const mainFrame: Layer = {
        ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 160, height: 120 }),
        otherStyles: { "clip-path": "inset(4px)" },
      };

      const baseFile = fromSheet({ version: 1, name: "Comp", layers: [mainFrame] });

      const withMain = yield* changeComponent(baseFile, {
        kind: "promote",
        id: mainFrame.id,
      });

      const withInst = yield* changeComponent(withMain, {
        kind: "instantiate",
        id: LayerId.make("inst-card"),
        source: mainFrame.id,
        parent: null,
        x: 220,
        y: 0,
      });

      const instLayer = withInst.pages[0].layers.find(
        (layer) => layer.id === LayerId.make("inst-card"),
      );

      assert.deepEqual(instLayer?.otherStyles, { "clip-path": "inset(4px)" });

      const editedSheet = apply(
        { version: 1, name: "Comp", layers: withInst.pages[0].layers },
        {
          kind: "change",
          edits: new Map([[LayerId.make("inst-card"), { otherStylesDisabled: ["clip-path"] }]]),
        },
      );

      const updatedFile = withSheet(withInst, editedSheet);

      const updatedInst = updatedFile.pages[0].layers.find(
        (layer) => layer.id === LayerId.make("inst-card"),
      );

      assert.deepEqual(updatedInst?.otherStylesDisabled, ["clip-path"]);
      assert.deepEqual(updatedInst?.overrides?.[mainFrame.id]?.otherStyles, {
        otherStyles: { "clip-path": "inset(4px)" },
        otherStylesDisabled: ["clip-path"],
      });
    }),
);
