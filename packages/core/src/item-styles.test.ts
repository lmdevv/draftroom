import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import {
  ClientId,
  ComponentId,
  LayerId,
  OperationSeq,
  OtherStyles,
  apply,
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  clearAxisItemStyles,
  designToReplica,
  diffReplica,
  encodeStyles,
  expandOtherStyleShorthand,
  fromSheet,
  layerStyle,
  mergeLayerTransformCss,
  newLayer,
  normalizeReplica,
  parseAspectRatioValue,
  parseItemPlacementStyles,
  parseOtherStyleDeclaration,
  pasteStyles,
  placementShift,
  propagateComponents,
  readDesign,
  placeFree,
  splitTransformCss,
  stylePatch,
  writeDesign,
  type Layer,
} from "./index.ts";
import { parseCssColor } from "./color-input.ts";

const isOtherStyles = Schema.is(OtherStyles);

const noopShader = () => ({
  backgroundImage: "",
  backgroundSize: "auto",
  backgroundPosition: "center" as const,
  backgroundRepeat: "no-repeat" as const,
  backgroundOrigin: "border-box" as const,
});

describe("item and placement otherStyles validation", () => {
  it("accepts margins, flex item props, order, z-index, min/max, aspect-ratio, translate, transform translate, clip-path, perspective, isolation and CSS math", () => {
    const valid: readonly (readonly [string, string | number, string, string])[] = [
      ["marginTop", "10px", "margin-top", "10px"],
      ["margin-right", "auto", "margin-right", "auto"],
      ["margin-left", "-12px", "margin-left", "-12px"],
      ["margin-bottom", "12.5%", "margin-bottom", "12.5%"],
      ["marginInlineStart", "1.5rem", "margin-inline-start", "1.5rem"],
      ["margin-inline-end", "calc(10% + 8px)", "margin-inline-end", "calc(10% + 8px)"],
      [
        "marginBlockStart",
        "clamp(4px, 1rem, 20px)",
        "margin-block-start",
        "clamp(4px, 1rem, 20px)",
      ],
      ["margin-block-end", "min(2vw, 1lh)", "margin-block-end", "min(2vw, 1lh)"],
      ["alignSelf", "center", "align-self", "center"],
      ["align-self", "last baseline", "align-self", "last baseline"],
      ["justifySelf", "end", "justify-self", "end"],
      ["flexGrow", 2, "flex-grow", "2"],
      ["flex-shrink", "0.5", "flex-shrink", "0.5"],
      ["flexBasis", "120px", "flex-basis", "120px"],
      ["flex-basis", "calc(50% - 8px)", "flex-basis", "calc(50% - 8px)"],
      ["order", -2, "order", "-2"],
      ["zIndex", 10, "z-index", "10"],
      ["z-index", -1, "z-index", "-1"],
      ["z-index", "auto", "z-index", "auto"],
      ["min-width", "0px", "min-width", "0px"],
      ["max-width", "50%", "max-width", "50%"],
      ["min-height", "10rem", "min-height", "10rem"],
      ["max-height", "clamp(40px, 50%, 160px)", "max-height", "clamp(40px, 50%, 160px)"],
      ["aspect-ratio", "16 / 9", "aspect-ratio", "16 / 9"],
      ["aspect-ratio", "auto 4 / 3", "aspect-ratio", "auto 4 / 3"],
      ["translate", "12px -6px", "translate", "12px -6px"],
      ["translate", "50% calc(1rem - 2px)", "translate", "50% calc(1rem - 2px)"],
      ["transform", "translate(12px, -6px)", "transform", "translate(12px, -6px)"],
      [
        "transform",
        "translateX(10px) translateY(-20%)",
        "transform",
        "translateX(10px) translateY(-20%)",
      ],
      [
        "clip-path",
        "inset(calc(4px + 2px) round 8px)",
        "clip-path",
        "inset(calc(4px + 2px) round 8px)",
      ],
      ["perspective", "40rem", "perspective", "40rem"],
      ["isolation", "isolate", "isolation", "isolate"],
    ];

    for (const [rawProp, rawVal, prop, val] of valid) {
      assert.deepEqual(parseOtherStyleDeclaration(rawProp, rawVal), { property: prop, value: val });
      assert.isTrue(isOtherStyles({ [prop]: val }), prop + ": " + val);
    }
  });

  it("rejects out-of-range z-index/order, non-translate transforms, scale/skew, and unsafe syntax", () => {
    const invalid: readonly (readonly [string, string | number])[] = [
      ["z-index", "999999"],
      ["z-index", "-999999"],
      ["z-index", "1.5"],
      ["order", "999999"],
      ["order", "1.5"],
      ["flex-grow", "-1"],
      ["flex-shrink", "-0.5"],
      ["transform", "rotate(10deg)"],
      ["transform", "scale(1.5)"],
      ["transform", "skewX(15deg)"],
      ["transform", "matrix(1, 0, 0, 1, 10, 20)"],
      ["transform", "none"],
      ["translate", "10px 20px 30%"],
      ["margin-left", "calc(10px + var(--x))"],
      ["margin-top", "10px /* comment */"],
      ["margin-top", "10px !important"],
      ["clip-path", "url(#x)"],
      ["min-width", "-10px"],
      ["max-width", "-5%"],
    ];

    for (const [prop, val] of invalid) {
      assert.isUndefined(parseOtherStyleDeclaration(prop, val), prop + ": " + String(val));
      assert.isFalse(isOtherStyles({ [prop]: String(val) }), prop + ": " + String(val));
    }
  });

  it("expands margin, margin-inline, margin-block, and flex shorthands into canonical longhands", () => {
    assert.deepEqual(
      expandOtherStyleShorthand("margin", "10px 0 0 15px", { omitZeroMargins: true }),
      [
        ["margin-top", "10px"],
        ["margin-left", "15px"],
      ],
    );
    assert.deepEqual(expandOtherStyleShorthand("marginInline", "12px auto"), [
      ["margin-inline-start", "12px"],
      ["margin-inline-end", "auto"],
    ]);
    assert.deepEqual(expandOtherStyleShorthand("margin-block", "8px"), [
      ["margin-block-start", "8px"],
      ["margin-block-end", "8px"],
    ]);
    assert.deepEqual(expandOtherStyleShorthand("flex", 2), [
      ["flex-grow", "2"],
      ["flex-shrink", "1"],
      ["flex-basis", "0%"],
    ]);
    assert.deepEqual(expandOtherStyleShorthand("flex", "1 0 120px"), [
      ["flex-grow", "1"],
      ["flex-shrink", "0"],
      ["flex-basis", "120px"],
    ]);
    assert.isUndefined(expandOtherStyleShorthand("margin", "10px 20px 30px 40px 50px"));
    assert.isUndefined(expandOtherStyleShorthand("flex", "1 2 3 4"));
  });

  it("splits orthogonal transforms from translation functions and rejects scale/skew", () => {
    assert.deepEqual(splitTransformCss("translate(12px, -6px)"), {
      before: undefined,
      orthogonal: { rotation: 0, flipX: false, flipY: false },
      translate: "translate(12px, -6px)",
    });
    assert.deepEqual(splitTransformCss("rotate(15deg) translateX(10px)"), {
      before: undefined,
      orthogonal: { rotation: 15, flipX: false, flipY: false },
      translate: "translateX(10px)",
    });
    assert.isUndefined(splitTransformCss("scale(1.5)"));
    assert.isUndefined(splitTransformCss("skewX(20deg)"));
    assert.strictEqual(
      mergeLayerTransformCss({ rotation: 0 }, "translate(10px, 5px)"),
      "translate(10px, 5px)",
    );
    assert.strictEqual(
      mergeLayerTransformCss({ rotation: 15, flipX: true }, "translate(10px, 5px)"),
      "rotate(15deg) scale(-1, 1) translate(10px, 5px)",
    );
    assert.strictEqual(parseAspectRatioValue("16 / 9"), 16 / 9);
    assert.strictEqual(parseAspectRatioValue("auto 2 / 1"), 2);
  });
});

describe("CSS transforms keep the order of their functions", () => {
  it("moves a translation in front of a turn out of the transform", () => {
    const cases: readonly (readonly [string, string | undefined, string | undefined])[] = [
      ["translate(30px,0) rotate(90deg)", "30px 0", undefined],
      ["translate(-50%,-50%) rotate(45deg)", "-50% -50%", undefined],
      ["translateX(30px) scaleX(-1) translateY(4px)", "30px 0px", "translateY(4px)"],
      // Seen from the parent, the turned layer moves down instead of right.
      ["rotate(90deg) translate(20px, 0) rotate(-90deg)", "0px 20px", undefined],
      ["scaleX(-1) translate(25%, 10px) rotate(20deg)", "-25% 10px", undefined],
    ];

    for (const [raw, before, translate] of cases) {
      const split = splitTransformCss(raw);
      assert.strictEqual(split?.before, before, raw);
      assert.strictEqual(split?.translate, translate, raw);
    }
  });

  it("refuses a percentage between two turns, which nothing on a layer can hold", () => {
    assert.isUndefined(splitTransformCss("rotate(30deg) translate(50%, 0) rotate(15deg)"));
  });

  it("stores both orders apart when an agent updates a layer", () => {
    const layer = newLayer(LayerId.make("a"), "Rectangle", { x: 0, y: 0, width: 100, height: 50 });

    const update = (styles: Readonly<Record<string, string>>) =>
      Effect.runSync(stylePatch(layer, styles, parseCssColor));

    assert.deepInclude(update({ transform: "translate(30px,0) rotate(90deg)" }), {
      rotation: 90,
      otherStyles: { translate: "30px 0" },
    });
    assert.deepInclude(update({ transform: "rotate(90deg) translate(30px,0)" }), {
      rotation: 90,
      otherStyles: { transform: "translate(30px,0)" },
    });
    assert.deepInclude(
      update({ transform: "translate(30px, 5%) rotate(90deg)", translate: "4px 1em" }),
      { otherStyles: { translate: "34px calc(16px + 5%)" } },
    );
  });

  it("knows how far margins and translations draw a free layer from its CSS place", () => {
    const parent = newLayer(LayerId.make("p"), "Frame", { x: 0, y: 0, width: 200, height: 100 });

    const layer: Layer = {
      ...newLayer(
        LayerId.make("a"),
        "Rectangle",
        { x: 10, y: 20, width: 40, height: 20 },
        parent.id,
      ),
      rotation: 90,
      otherStyles: {
        "margin-left": "10%",
        "margin-top": "auto",
        translate: "50% 3px",
        transform: "translateX(5px)",
      },
    };

    assert.deepEqual(placementShift(layer, parent), { x: 40, y: 8 });
    const placed = placeFree(layer, parent);
    assert.deepEqual([placed.x, placed.y], [50, 28]);
  });
});

describe("CSS math in extra styles", () => {
  it("accepts only calculations that give a length", () => {
    const valid = [
      "calc(100% - 10px)",
      "calc(2 * (10px + 1em))",
      "calc((3 - 1) * 4px)",
      "calc(10px / 2)",
      "min(10%, 4px, 1rem)",
      "clamp(1px, 50%, calc(3px * 2))",
    ];

    const invalid = [
      "calc(100)",
      "calc(10 + 5px)",
      "calc(10px * 2px)",
      "calc(10 / 2px)",
      "calc(10px / 0)",
      "calc(10px+5px)",
      "calc(10px -5px)",
      "min(1, 2px)",
      "clamp(1px, 2px)",
      "calc(1px, 2px)",
      "calc(10px",
      "calc(1s + 2px)",
    ];

    for (const value of valid) assert.isTrue(isOtherStyles({ "min-width": value }), value);

    for (const value of invalid) assert.isFalse(isOtherStyles({ "min-width": value }), value);
  });
});

describe("layerStyle integration with typed item styles", () => {
  const rowParent: Layer = {
    ...newLayer(LayerId.make("row"), "Frame", { x: 0, y: 0, width: 400, height: 120 }),
    layout: { direction: "row", padding: 0, gap: 0, align: "start", justify: "start" },
  };

  it("applies flex-grow/shrink/basis, align-self, margins, order, z-index, min/max, aspect-ratio, translate and transform without clobbering them", () => {
    const child: Layer = {
      ...newLayer(
        LayerId.make("child"),
        "Rectangle",
        { x: 0, y: 0, width: 80, height: 40 },
        rowParent.id,
      ),
      rotation: 10,
      otherStyles: {
        "margin-top": "10px",
        "margin-right": "auto",
        "margin-left": "15px",
        "align-self": "center",
        "flex-grow": "2",
        "flex-shrink": "0",
        "flex-basis": "100px",
        order: "-1",
        "z-index": "5",
        "min-width": "0px",
        "max-width": "60%",
        translate: "6px -4px",
        transform: "translateX(4px)",
        "clip-path": "inset(2px round 4px)",
        perspective: "400px",
        isolation: "isolate",
      },
    };

    const parsed = parseItemPlacementStyles(child.otherStyles);
    assert.strictEqual(parsed.flexGrow, 2);
    assert.strictEqual(parsed.flexShrink, 0);
    assert.strictEqual(parsed.order, -1);
    assert.strictEqual(parsed.zIndex, 5);

    const css = layerStyle(child, rowParent, noopShader, { canvas: true });
    assert.strictEqual(css.flex, "2 0 100px");
    assert.strictEqual(css.alignSelf, "center");
    assert.strictEqual(css.marginTop, "10px");
    assert.strictEqual(css.marginRight, "auto");
    assert.strictEqual(css.marginLeft, "15px");
    assert.strictEqual(css.order, -1);
    assert.strictEqual(css.zIndex, 5);
    assert.strictEqual(css.minWidth, "0px");
    assert.strictEqual(css.maxWidth, "60%");
    assert.strictEqual(css.translate, "6px -4px");
    assert.strictEqual(css.transform, "rotate(10deg) translateX(4px)");
    assert.strictEqual(css.clipPath, "inset(2px round 4px)");
    assert.strictEqual(css.perspective, "400px");
    assert.strictEqual(css.isolation, "isolate");
  });

  it("uses auto on the hug axis when aspect-ratio is active and respects otherStylesDisabled", () => {
    const ratioBox: Layer = {
      ...newLayer(
        LayerId.make("ratio"),
        "Rectangle",
        { x: 0, y: 0, width: 120, height: 60 },
        rowParent.id,
      ),
      widthSizing: { mode: "fixed", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      otherStyles: { "aspect-ratio": "2 / 1", "margin-left": "20px" },
      otherStylesDisabled: ["margin-left"],
    };

    const css = layerStyle(ratioBox, rowParent, noopShader);
    assert.strictEqual(css.width, 120);
    assert.strictEqual(css.height, "auto");
    assert.strictEqual(css.aspectRatio, "2 / 1");
    assert.isUndefined(css.marginLeft);
  });

  it("clears the styles that overrule a size on one axis", () => {
    const styled: Layer = {
      ...newLayer(
        LayerId.make("s"),
        "Rectangle",
        { x: 0, y: 0, width: 80, height: 40 },
        rowParent.id,
      ),
      otherStyles: {
        "margin-left": "16px",
        "flex-grow": "2",
        "align-self": "center",
        order: "1",
        "z-index": "3",
        "clip-path": "circle(40%)",
        translate: "8px 4px",
      },
    };

    const clearedMain = clearAxisItemStyles(styled, "row", "width", "fixed");
    assert.isUndefined(clearedMain?.otherStyles?.["flex-grow"]);
    assert.strictEqual(clearedMain?.otherStyles?.["align-self"], "center");

    const clearedCross = clearAxisItemStyles(styled, "row", "height", "fill");
    assert.isUndefined(clearedCross?.otherStyles?.["align-self"]);
    assert.strictEqual(clearedCross?.otherStyles?.["flex-grow"], "2");
  });
});

describe("stylePatch, transfer, component overrides, and shared rooms for item styles", () => {
  const rect = newLayer(LayerId.make("r1"), "Rectangle", { x: 10, y: 20, width: 100, height: 60 });

  it("updates margins, flex, min/max, order, z-index, translate and transform via stylePatch", () => {
    const patch = Effect.runSync(
      stylePatch(
        rect,
        {
          margin: "10px 0 0 15px",
          marginRight: "auto",
          flex: "2 0 80px",
          alignSelf: "center",
          order: -1,
          zIndex: 4,
          minWidth: "60px",
          maxWidth: "50%",
          minHeight: "0px",
          translate: "8px -4px",
          transform: "rotate(15deg) translate(4px, 2px)",
        },
        parseCssColor,
      ),
    );

    assert.deepEqual(patch.widthSizing, { mode: "fixed", min: 60, max: null });
    assert.strictEqual(patch.rotation, 15);
    assert.deepEqual(patch.otherStyles, {
      "margin-top": "10px",
      "margin-left": "15px",
      "margin-right": "auto",
      "flex-grow": "2",
      "flex-shrink": "0",
      "flex-basis": "80px",
      "align-self": "center",
      order: "-1",
      "z-index": "4",
      "max-width": "50%",
      "min-height": "0px",
      translate: "8px -4px",
      transform: "translate(4px, 2px)",
    });

    // Rejects minWidth > maxWidth and non-translate scale/skew.
    const badRange = Effect.runSyncExit(
      stylePatch(rect, { minWidth: "200px", maxWidth: "100px" }, parseCssColor),
    );

    assert.isTrue(Exit.isFailure(badRange));

    const badSkew = Effect.runSyncExit(
      stylePatch(rect, { transform: "skewX(15deg)" }, parseCssColor),
    );

    assert.isTrue(Exit.isFailure(badSkew));
  });

  it.effect(
    "round-trips item styles through save/load, copy/paste styles, and component overrides",
    () =>
      Effect.gen(function* () {
        const styled: Layer = {
          ...rect,
          otherStyles: {
            "margin-left": "15px",
            "margin-right": "auto",
            "align-self": "flex-end",
            "flex-grow": "2",
            order: "1",
            "z-index": "3",
          },
          otherStylesDisabled: ["order"],
        };

        const target = newLayer(LayerId.make("r2"), "Rectangle", {
          x: 200,
          y: 20,
          width: 80,
          height: 50,
        });

        const doc = fromSheet({ version: 1, name: "ItemStyles", layers: [styled, target] });
        const decoded = yield* readDesign(yield* writeDesign(doc));
        assert.deepEqual(decoded.pages[0].layers[0]?.otherStyles, styled.otherStyles);
        assert.deepEqual(decoded.pages[0].layers[0]?.otherStylesDisabled, ["order"]);

        // A copied look leaves out where the layer stands, and the target keeps its own place.
        const copied = yield* encodeStyles({
          ...styled,
          otherStyles: { ...styled.otherStyles, "clip-path": "circle(40%)", cursor: "pointer" },
          otherStylesDisabled: ["cursor", "order"],
        });

        const pasted = yield* pasteStyles(
          {
            version: 1,
            name: "ItemStyles",
            layers: [
              styled,
              {
                ...target,
                otherStyles: { "margin-top": "4px", quotes: "none" },
                otherStylesDisabled: ["margin-top"],
              },
            ],
          },
          new Set([target.id]),
          copied,
        );

        assert.deepEqual(pasted.layers[1]?.otherStyles, {
          "margin-top": "4px",
          "clip-path": "circle(40%)",
          cursor: "pointer",
        });
        assert.deepEqual(pasted.layers[1]?.otherStylesDisabled, ["cursor", "margin-top"]);

        // Component instance overrides preserve per-slot item styles.
        const compId = ComponentId.make("comp-1");

        const rowLayout = {
          direction: "row",
          padding: 0,
          gap: 8,
          align: "start",
          justify: "start",
        } as const;

        const mainFrame: Layer = {
          ...newLayer(LayerId.make("main"), "Frame", { x: 0, y: 0, width: 200, height: 80 }),
          componentId: compId,
          layout: rowLayout,
        };

        const slotChild: Layer = {
          ...newLayer(
            LayerId.make("slot"),
            "Rectangle",
            { x: 0, y: 0, width: 50, height: 40 },
            mainFrame.id,
          ),
          otherStyles: { "margin-left": "8px" },
        };

        const instFrame: Layer = {
          ...newLayer(LayerId.make("inst"), "Frame", { x: 240, y: 0, width: 200, height: 80 }),
          instanceOf: compId,
          layout: rowLayout,
        };

        const instChild: Layer = {
          ...newLayer(
            LayerId.make("inst-slot"),
            "Rectangle",
            { x: 0, y: 0, width: 50, height: 40 },
            instFrame.id,
          ),
          sourceNodeId: slotChild.id,
          otherStyles: { "margin-left": "8px" },
        };

        const before = fromSheet({
          version: 1,
          name: "Comp",
          layers: [mainFrame, slotChild, instFrame, instChild],
        });

        const editedSheet = apply(
          { version: 1, name: before.pages[0].name, layers: before.pages[0].layers },
          {
            kind: "change",
            edits: new Map([
              [instChild.id, { otherStyles: { "margin-left": "24px", "align-self": "center" } }],
            ]),
          },
        );

        const edited = {
          ...before,
          pages: [{ ...before.pages[0], layers: editedSheet.layers }] as const,
        };

        const propagated = propagateComponents(edited, before);
        const resolvedChild = propagated.pages[0].layers.find((layer) => layer.id === instChild.id);
        assert.deepEqual(resolvedChild?.otherStyles, {
          "margin-left": "24px",
          "align-self": "center",
        });
      }),
  );

  it("syncs, merges, toggles, and undoes item styles per property in shared rooms", () => {
    const base = fromSheet({ version: 1, name: "Room", layers: [rect] });
    const clientA = ClientId.make("peer-a");
    const clientB = ClientId.make("peer-b");
    let repA = designToReplica(base);
    let repB = designToReplica(base);

    const docA = {
      ...base,
      pages: [
        {
          ...base.pages[0],
          layers: [{ ...rect, otherStyles: { "margin-left": "16px", order: "2" } }],
        },
      ] as const,
    };

    const docB = {
      ...base,
      pages: [
        {
          ...base.pages[0],
          layers: [{ ...rect, otherStyles: { "align-self": "center", "z-index": "5" } }],
        },
      ] as const,
    };

    const patchA = diffReplica(repA, docA, { clientId: clientA, seq: OperationSeq.make(1) });
    const patchB = diffReplica(repB, docB, { clientId: clientB, seq: OperationSeq.make(1) });

    repA = applyPatch(applyPatch(repA, patchA), patchB);
    repB = applyPatch(applyPatch(repB, patchB), patchA);

    const mergedA = normalizeReplica(repA).pages[0].layers[0];
    const mergedB = normalizeReplica(repB).pages[0].layers[0];
    assert.deepEqual(mergedA?.otherStyles, {
      "margin-left": "16px",
      order: "2",
      "align-self": "center",
      "z-index": "5",
    });
    assert.deepEqual(mergedB?.otherStyles, mergedA?.otherStyles);

    if (mergedA === undefined) throw new Error("expected mergedA");

    // Toggle one style off and undo via room undo entry.
    const toggledDoc = {
      ...normalizeReplica(repA),
      pages: [
        {
          ...normalizeReplica(repA).pages[0],
          layers: [{ ...mergedA, otherStylesDisabled: ["margin-left"] }],
        },
      ] as const,
    };

    const offPatch = diffReplica(repA, toggledDoc, {
      clientId: clientA,
      seq: OperationSeq.make(2),
    });

    assert.isTrue(
      offPatch.ops.some(
        (op) => op.op === "layer.style.off" && op.property === "margin-left" && op.value,
      ),
    );
    const afterOff = applyPatch(repA, offPatch);
    assert.deepEqual(normalizeReplica(afterOff).pages[0].layers[0]?.otherStylesDisabled, [
      "margin-left",
    ]);

    const undoResult = buildUndoPatch(afterOff, captureUndoEntry(repA, offPatch), {
      clientId: clientA,
      seq: OperationSeq.make(3),
    });

    const afterUndo = applyPatch(afterOff, undoResult.patch);
    assert.isUndefined(normalizeReplica(afterUndo).pages[0].layers[0]?.otherStylesDisabled);
  });
});
