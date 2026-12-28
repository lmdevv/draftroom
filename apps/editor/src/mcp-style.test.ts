import { assert, describe, it } from "vitest";
import { Effect, Predicate, Schema } from "effect";
import {
  ColorTokenId,
  commit,
  edgeVisible,
  FontAxisTag,
  FontFeatureTag,
  fromSheet,
  LayerId,
  newLayer,
  ThemeModeId,
  type DesignFile,
  type Layer,
  type Patch,
  type Sheet,
} from "@draftroom/core";
import { InvalidStyle, stylePatch } from "./mcp-style.ts";

const rect = newLayer(LayerId.make("rect"), "Rectangle", { x: 10, y: 20, width: 120, height: 80 });

const frame = newLayer(LayerId.make("frame"), "Frame", { x: 0, y: 0, width: 400, height: 300 });

const ellipse = newLayer(LayerId.make("ellipse"), "Ellipse", {
  x: 4,
  y: 8,
  width: 64,
  height: 64,
});

const text = newLayer(LayerId.make("label"), "Text", { x: 12, y: 16, width: 160, height: 32 });

const group: Layer = { ...frame, id: LayerId.make("group"), group: true };

function succeedPatch(layer: Layer, styles: Readonly<Record<string, string | number>>): Patch {
  return Effect.runSync(stylePatch(layer, styles));
}

function failStyle(layer: Layer, styles: Readonly<Record<string, string | number>>): InvalidStyle {
  return Effect.runSync(Effect.flip(stylePatch(layer, styles)));
}

const shown = (layer: Layer) => [
  layer.border !== undefined && edgeVisible(layer.border),
  ...(["right", "bottom", "left"] as const).map((side) => {
    const edge = layer.border?.sides?.[side];

    return edge !== undefined && edgeVisible(edge);
  }),
];

describe("stylePatch grammar and camelCase/kebab-case mapping", () => {
  it("parses pixel strings, numbers, opacity, and hex colors on non-Text layers", () => {
    const patch = succeedPatch(rect, {
      width: "240.5px",
      height: 96,
      left: "-12.25px",
      top: -0,
      borderRadius: "12PX",
      opacity: " 0.75 ",
      backgroundColor: " #A1b2C3 ",
    });

    assert.deepEqual(patch, {
      width: 240.5,
      height: 96,
      x: -12.25,
      y: 0,
      radius: 12,
      opacity: 0.75,
      fill: "#a1b2c3",
    });

    const doc: Sheet = { version: 1, name: "Sheet", layers: [rect] };

    const next = Effect.runSync(
      commit(doc, { kind: "change", edits: new Map([[rect.id, patch]]) }),
    );

    assert.equal(next.layers[0]?.fill, "#a1b2c3");
    assert.equal(next.layers[0]?.radius, 12);
  });

  it("preserves opaque Display P3 and OKLCH/LCH/Lab paints and rejects invalid channels", () => {
    const fill = "color(display-p3 1 0.15 0)";
    assert.equal(succeedPatch(rect, { backgroundColor: fill }).fill, fill);
    assert.equal(succeedPatch(text, { color: fill }).fill, fill);
    assert.equal(failStyle(text, { color: "color(display-p3 0 2 0)" }).property, "color");

    const wideOklch = "oklch(0.7 0.25 145)";
    assert.equal(succeedPatch(rect, { backgroundColor: wideOklch }).fill, wideOklch);
    assert.equal(succeedPatch(text, { color: "oklch(70% 0.25 145deg)" }).fill, wideOklch);
    const lchFill = succeedPatch(rect, { backgroundColor: "lch(68 110 140)" }).fill;
    assert.isTrue(Predicate.isString(lchFill));

    if (Predicate.isString(lchFill)) assert.match(lchFill, /^oklch\(/);

    const labFill = succeedPatch(text, { color: "lab(55 95 75)" }).fill;
    assert.isTrue(Predicate.isString(labFill));

    if (Predicate.isString(labFill)) assert.match(labFill, /^oklch\(/);
    assert.equal(
      failStyle(rect, { backgroundColor: "oklch(1.5 0.2 145)" }).property,
      "backgroundColor",
    );
    assert.equal(failStyle(text, { color: "oklch(0.7 0.2 145 / 0.5)" }).property, "color");
  });

  it("supports kebab-case property names, zero border radius, and decimal shorthands", () => {
    const patch = succeedPatch(frame, {
      "border-radius": "0px",
      "background-color": "#000000",
      opacity: ".5",
      left: "+8px",
      top: ".25px",
    });

    assert.deepEqual(patch, {
      radius: 0,
      fill: "#000000",
      opacity: 0.5,
      x: 8,
      y: 0.25,
    });
  });

  it("supports Text color, fontSize, and fontWeight while preserving existing typography", () => {
    const styledText: Layer = {
      ...text,
      typography: {
        family: "monospace",
        weight: 400,
        italic: true,
        lineHeight: "1.4",
        letterSpacing: "2px",
        align: "center",
        transform: "uppercase",
        decoration: "underline",
        overflow: "ellipsis",
        lines: 3,
      },
    };

    const patch = succeedPatch(styledText, {
      color: "#112233",
      "font-size": "18.5px",
      "font-weight": "bold",
    });

    assert.deepEqual(patch, {
      fill: "#112233",
      fontSize: 18.5,
      bold: true,
      typography: {
        family: "monospace",
        weight: 700,
        italic: true,
        lineHeight: "1.4",
        letterSpacing: "2px",
        align: "center",
        transform: "uppercase",
        decoration: "underline",
        overflow: "ellipsis",
        lines: 3,
      },
    });

    const doc: Sheet = { version: 1, name: "Sheet", layers: [styledText] };

    const next = Effect.runSync(
      commit(doc, { kind: "change", edits: new Map([[styledText.id, patch]]) }),
    );

    assert.equal(next.layers[0]?.fontSize, 18.5);
    assert.equal(next.layers[0]?.bold, true);
    assert.equal(next.layers[0]?.typography?.weight, 700);
  });

  it("handles numeric, string, and keyword fontWeight values and initializes default typography", () => {
    const normalPatch = succeedPatch(text, { fontWeight: "NORMAL" });
    assert.equal(normalPatch.bold, false);
    assert.equal(normalPatch.typography?.weight, 400);
    assert.equal(normalPatch.typography?.family, "Inter Variable");

    const numericPatch = succeedPatch(text, { fontWeight: 699 });
    assert.equal(numericPatch.bold, false);
    assert.equal(numericPatch.typography?.weight, 699);

    const minPatch = succeedPatch(text, { fontWeight: 1 });
    assert.equal(minPatch.bold, false);
    assert.equal(minPatch.typography?.weight, 1);

    const maxPatch = succeedPatch(text, { fontWeight: 1000 });
    assert.equal(maxPatch.bold, true);
    assert.equal(maxPatch.typography?.weight, 1000);

    const stringPatch = succeedPatch(text, { "font-weight": " 800 " });
    assert.equal(stringPatch.bold, true);
    assert.equal(stringPatch.typography?.weight, 800);
  });

  it("re-enables fill on transparent frames without adding fillEnabled to non-frames", () => {
    const transparentFrame: Layer = { ...frame, fillEnabled: false };
    const framePatch = succeedPatch(transparentFrame, { backgroundColor: "#ff00aa" });
    assert.deepEqual(framePatch, { fill: "#ff00aa", fillEnabled: true });

    const ellipsePatch = succeedPatch(ellipse, { backgroundColor: "#00ffaa" });
    assert.deepEqual(ellipsePatch, { fill: "#00ffaa" });

    const doc: Sheet = { version: 1, name: "Sheet", layers: [transparentFrame, ellipse] };

    const next = Effect.runSync(
      commit(doc, {
        kind: "change",
        edits: new Map([
          [transparentFrame.id, framePatch],
          [ellipse.id, ellipsePatch],
        ]),
      }),
    );

    assert.equal(next.layers[0]?.fillEnabled, true);
    assert.equal(next.layers[1]?.fillEnabled, undefined);
  });

  it("rejects malformed pixel values, non-finite numbers, and domain violations", () => {
    const invalidWidths: readonly (string | number)[] = [
      0,
      -10,
      "0px",
      "-5px",
      "100",
      "100%",
      "2rem",
      "10 px",
      "10px 20px",
      "10.px",
      "auto",
      "",
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "1e309px",
    ];

    for (const width of invalidWidths) {
      assert.equal(failStyle(rect, { width }).property, "width");
    }

    assert.equal(failStyle(rect, { height: 0 }).property, "height");
    assert.equal(failStyle(rect, { left: "10" }).property, "left");
    assert.equal(failStyle(rect, { top: Number.NaN }).property, "top");
    assert.equal(failStyle(rect, { "border-radius": "-1px" }).property, "border-radius");
    assert.equal(failStyle(rect, { borderRadius: -0.5 }).property, "borderRadius");
    assert.equal(failStyle(text, { fontSize: "0px" }).property, "fontSize");
    assert.equal(failStyle(text, { "font-size": -12 }).property, "font-size");
  });

  it("rejects invalid opacity, color, and fontWeight values", () => {
    for (const opacity of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY, "", "0.5px", "50%"]) {
      assert.equal(failStyle(rect, { opacity }).property, "opacity");
    }

    for (const color of [
      0xff0000,
      "",
      "#fff",
      "#ffffffff",
      "ff0000",
      "#gggggg",
      "rgb(255, 0, 0)",
      "red",
      "transparent",
    ]) {
      assert.equal(failStyle(rect, { backgroundColor: color }).property, "backgroundColor");
      assert.equal(failStyle(text, { color }).property, "color");
    }

    for (const fontWeight of [
      0,
      -400,
      1001,
      400.5,
      Number.NaN,
      "",
      "0",
      "0400",
      "400px",
      "400.5",
      "1001",
      "bolder",
      "semibold",
    ]) {
      assert.equal(failStyle(text, { fontWeight }).property, "fontWeight");
    }
  });
});

describe("stylePatch layer-kind constraints and atomic failures", () => {
  it("enforces layer-kind rules for color, backgroundColor, typography, and borderRadius", () => {
    assert.equal(failStyle(text, { backgroundColor: "#112233" }).property, "backgroundColor");
    assert.equal(failStyle(group, { backgroundColor: "#112233" }).property, "backgroundColor");
    assert.equal(failStyle(rect, { color: "#112233" }).property, "color");
    assert.equal(failStyle(frame, { color: "#112233" }).property, "color");
    assert.equal(failStyle(rect, { fontSize: 16 }).property, "fontSize");
    assert.equal(failStyle(rect, { fontWeight: 700 }).property, "fontWeight");
    assert.equal(failStyle(ellipse, { borderRadius: 8 }).property, "borderRadius");
    assert.equal(failStyle(text, { borderRadius: 8 }).property, "borderRadius");
    assert.equal(failStyle(group, { borderRadius: 8 }).property, "borderRadius");
  });

  it("rejects empty style maps, empty keys, unknown properties, and duplicate aliases", () => {
    assert.equal(failStyle(rect, {}).property, "styles");
    assert.equal(failStyle(rect, { "": 10 }).property, "");
    assert.equal(failStyle(rect, { display: "flex" }).property, "display");
    assert.equal(failStyle(rect, { background: "#ffffff" }).property, "background");
    assert.equal(failStyle(rect, { WIDTH: 100 }).property, "WIDTH");
    assert.equal(
      failStyle(rect, { borderRadius: 4, "border-radius": 8 }).property,
      "border-radius",
    );
    assert.equal(failStyle(text, { fontSize: 16, "font-size": 16 }).property, "font-size");
  });

  it("fails atomically when any property in a multi-property payload is invalid", () => {
    const before = structuredClone(rect);

    const error = failStyle(rect, {
      width: "200px",
      opacity: 0.8,
      backgroundColor: "#224466",
      pointerEvents: "none",
    });

    assert.isTrue(Schema.is(InvalidStyle)(error));
    assert.isTrue(Predicate.isTagged("InvalidStyle")(error));
    assert.equal(error.property, "pointerEvents");
    assert.deepEqual(rect, before);

    const caught = Effect.runSync(
      stylePatch(text, { fontSize: "20px", backgroundColor: "#111111" }).pipe(
        Effect.catchTag("InvalidStyle", ({ property }) => Effect.succeed(property)),
      ),
    );

    assert.equal(caught, "backgroundColor");
  });
});

describe("stylePatch sizing behavior", () => {
  it("switches only the changed axis sizing mode to fixed while preserving limits", () => {
    const responsive: Layer = {
      ...frame,
      widthSizing: { mode: "hug", min: 40, max: 320 },
      heightSizing: { mode: "fill", min: 24, max: null },
    };

    const widthOnly = succeedPatch(responsive, { width: "180px" });
    assert.deepEqual(widthOnly, {
      width: 180,
      widthSizing: { mode: "fixed", min: 40, max: 320 },
    });

    const heightOnly = succeedPatch(responsive, { height: 90 });
    assert.deepEqual(heightOnly, {
      height: 90,
      heightSizing: { mode: "fixed", min: 24, max: null },
    });

    const both = succeedPatch(responsive, { width: 220, height: "110px" });
    assert.deepEqual(both, {
      width: 220,
      widthSizing: { mode: "fixed", min: 40, max: 320 },
      height: 110,
      heightSizing: { mode: "fixed", min: 24, max: null },
    });

    const nonSize = succeedPatch(responsive, { opacity: 0.5, left: 20 });
    assert.deepEqual(nonSize, { opacity: 0.5, x: 20 });

    const doc: Sheet = { version: 1, name: "Sheet", layers: [responsive] };

    const committed = Effect.runSync(
      commit(doc, { kind: "change", edits: new Map([[responsive.id, widthOnly]]) }),
    );

    assert.deepEqual(committed.layers[0]?.widthSizing, { mode: "fixed", min: 40, max: 320 });
    assert.deepEqual(committed.layers[0]?.heightSizing, { mode: "fill", min: 24, max: null });
  });

  it("omits sizing objects when the layer has no stored sizing config", () => {
    const patch = succeedPatch(rect, { width: 150, height: "90px" });
    assert.deepEqual(patch, { width: 150, height: 90 });
    assert.isFalse("widthSizing" in patch);
    assert.isFalse("heightSizing" in patch);
  });
});

describe("corner edits", () => {
  it("expands CSS shorthand clockwise and preserves untouched corners across edits", () => {
    const two = succeedPatch(rect, { borderRadius: "10px 4px" });
    assert.deepEqual(two.radius, { topLeft: 10, topRight: 4, bottomRight: 10, bottomLeft: 4 });
    assert.deepEqual(succeedPatch(frame, { "border-radius": "8px 0 2.5px" }).radius, {
      topLeft: 8,
      topRight: 0,
      bottomRight: 2.5,
      bottomLeft: 0,
    });
    const four = succeedPatch(rect, { borderRadius: "72px 12px 54px 0" });
    assert.deepEqual(four.radius, { topLeft: 72, topRight: 12, bottomRight: 54, bottomLeft: 0 });
    assert.deepEqual(
      succeedPatch(
        { ...rect, ...four },
        { borderTopRightRadius: 17, "border-bottom-left-radius": "9px" },
      ).radius,
      { topLeft: 72, topRight: 17, bottomRight: 54, bottomLeft: 9 },
    );
    assert.deepEqual(
      succeedPatch({ ...frame, radius: 7 }, { "border-top-left-radius": 0 }).radius,
      { topLeft: 0, topRight: 7, bottomRight: 7, bottomLeft: 7 },
    );
  });

  it("rejects conflicting or invalid corner declarations atomically", () => {
    for (const value of ["1px 2px 3px 4px 5px", "1px -1px", "3px / 8px", "40%", "1 2px", ""]) {
      assert.equal(failStyle(rect, { width: 200, borderRadius: value }).property, "borderRadius");
    }

    assert.equal(
      failStyle(rect, { borderTopRightRadius: 2, "border-radius": "4px" }).property,
      "border-radius",
    );
    assert.equal(
      failStyle(frame, { borderRadius: 2, borderBottomRightRadius: 6 }).property,
      "borderBottomRightRadius",
    );
    assert.equal(
      failStyle(rect, { borderTopLeftRadius: 2, "border-top-left-radius": 3 }).property,
      "border-top-left-radius",
    );
    assert.equal(
      failStyle(frame, { borderTopLeftRadius: "2px 2px" }).property,
      "borderTopLeftRadius",
    );
    assert.equal(failStyle(ellipse, { borderTopRightRadius: 4 }).property, "borderTopRightRadius");
  });
});

describe("Google Fonts, variable axes, OpenType features and underline styles", () => {
  it("merges multiple typography properties in one update_styles payload", () => {
    const patch = succeedPatch(text, {
      fontFamily: "Playfair Display",
      fontWeight: 600,
      fontStyle: "italic",
      fontOpticalSizing: "none",
      fontVariationSettings: '"opsz" 32, "wdth" 110',
      fontFeatureSettings: '"smcp" 1, "tnum" on, "liga" off',
      textDecoration: "underline",
      textDecorationColor: "#e11d48",
      textDecorationThickness: "2.5px",
      textUnderlineOffset: "4px",
      textDecorationStyle: "wavy",
    });

    assert.equal(patch.bold, false);
    assert.equal(patch.typography?.family, "google:Playfair Display");
    assert.equal(patch.typography?.weight, 600);
    assert.equal(patch.typography?.italic, true);
    assert.equal(patch.typography?.opticalSizing, "none");
    assert.deepEqual(patch.typography?.axes, {
      [FontAxisTag.make("opsz")]: 32,
      [FontAxisTag.make("wdth")]: 110,
    });
    assert.deepEqual(patch.typography?.features, {
      [FontFeatureTag.make("smcp")]: 1,
      [FontFeatureTag.make("tnum")]: 1,
      [FontFeatureTag.make("liga")]: 0,
    });
    assert.equal(patch.typography?.decoration, "underline");
    assert.deepEqual(patch.typography?.underline, {
      color: "#e11d48",
      thickness: 2.5,
      offset: 4,
      style: "wavy",
    });

    const cleared = succeedPatch(
      { ...text, ...patch },
      {
        "font-variation-settings": "normal",
        "font-feature-settings": "normal",
        "text-decoration-color": "auto",
        "text-decoration-thickness": "auto",
        "text-underline-offset": "auto",
      },
    );

    assert.equal(cleared.typography?.axes, undefined);
    assert.equal(cleared.typography?.features, undefined);
    assert.deepEqual(cleared.typography?.underline, { style: "wavy" });
  });

  it("rejects URL font families, malformed axis/feature tags and out-of-range underline bounds", () => {
    assert.equal(
      failStyle(text, { fontFamily: "https://fonts.googleapis.com/css2?family=Inter" }).property,
      "fontFamily",
    );
    assert.equal(
      failStyle(text, { fontVariationSettings: '"bad" 10' }).property,
      "fontVariationSettings",
    );
    assert.equal(
      failStyle(text, { fontFeatureSettings: '"smcp" 120' }).property,
      "fontFeatureSettings",
    );
    assert.equal(
      failStyle(text, { textDecorationThickness: "0.1px" }).property,
      "textDecorationThickness",
    );
    assert.equal(failStyle(text, { textUnderlineOffset: "200px" }).property, "textUnderlineOffset");
    assert.equal(
      failStyle(text, { textDecorationStyle: "groove" }).property,
      "textDecorationStyle",
    );
    assert.equal(failStyle(rect, { fontFamily: "Inter" }).property, "fontFamily");
    assert.equal(
      failStyle(text, { textDecoration: "underline", "text-decoration-line": "none" }).property,
      "text-decoration-line",
    );
  });
});

describe("stylePatch filter and backdropFilter updates", () => {
  it("parses ordered CSS filter chains, preserves the other target, and accepts legacy blur inputs", () => {
    const patch = succeedPatch(rect, {
      filter: "invert(100%) brightness(50%) blur(4px)",
      "backdrop-filter": "blur(12px) saturate(160%)",
    });

    assert.deepEqual(patch.filters, [
      { kind: "invert", target: "layer", visible: true, value: 100, unit: "%" },
      { kind: "brightness", target: "layer", visible: true, value: 50, unit: "%" },
      { kind: "blur", target: "layer", visible: true, value: 4, unit: "px" },
      { kind: "blur", target: "backdrop", visible: true, value: 12, unit: "px" },
      { kind: "saturate", target: "backdrop", visible: true, value: 160, unit: "%" },
    ]);

    const styled: Layer = { ...rect, filters: patch.filters ?? [] };
    const layerOnly = succeedPatch(styled, { filter: "grayscale(50%) hue-rotate(-45deg)" });

    assert.deepEqual(layerOnly.filters, [
      { kind: "blur", target: "backdrop", visible: true, value: 12, unit: "px" },
      { kind: "saturate", target: "backdrop", visible: true, value: 160, unit: "%" },
      { kind: "grayscale", target: "layer", visible: true, value: 50, unit: "%" },
      { kind: "hue-rotate", target: "layer", visible: true, value: -45, unit: "deg" },
    ]);

    const cleared = succeedPatch(styled, { filter: "none" });
    assert.deepEqual(cleared.filters, [
      { kind: "blur", target: "backdrop", visible: true, value: 12, unit: "px" },
      { kind: "saturate", target: "backdrop", visible: true, value: 160, unit: "%" },
    ]);

    const legacy = succeedPatch(text, { blur: "6px", backdropBlur: 10 });
    assert.deepEqual(legacy.filters, [
      { kind: "blur", target: "layer", visible: true, value: 6, unit: "px" },
      { kind: "blur", target: "backdrop", visible: true, value: 10, unit: "px" },
    ]);

    const webkit = succeedPatch(frame, { "-webkit-backdrop-filter": "sepia(40%) blur(3px)" });
    assert.deepEqual(webkit.filters, [
      { kind: "sepia", target: "backdrop", visible: true, value: 40, unit: "%" },
      { kind: "blur", target: "backdrop", visible: true, value: 3, unit: "px" },
    ]);
  });

  it("rejects invalid filter values, unsupported functions, duplicate aliases and group targets", () => {
    assert.equal(failStyle(group, { filter: "blur(4px)" }).property, "filter");
    assert.equal(failStyle(rect, { filter: "blur(-2px)" }).property, "filter");
    assert.equal(failStyle(rect, { filter: "grayscale(120%)" }).property, "filter");
    assert.equal(
      failStyle(rect, { filter: "blur(2px) drop-shadow(0 2px 4px black)" }).property,
      "filter",
    );
    assert.equal(failStyle(rect, { filter: 4 }).property, "filter");
    assert.equal(failStyle(rect, { blur: -1 }).property, "blur");
    assert.equal(failStyle(rect, { filter: "blur(4px)", blur: 4 }).property, "blur");
    assert.equal(
      failStyle(rect, { backdropFilter: "blur(4px)", "-webkit-backdrop-filter": "blur(4px)" })
        .property,
      "-webkit-backdrop-filter",
    );
  });
});

describe("stylePatch outline and transform updates", () => {
  it("parses outline shorthand and longhand properties separately from borders", () => {
    const shorthand = succeedPatch(rect, {
      outline: "3px dashed #e11d48",
      "outline-offset": "5px",
    });

    assert.deepEqual(shorthand.outline, {
      width: 3,
      style: "dashed",
      color: "#e11d48",
      offset: 5,
      enabled: true,
    });

    assert.isDefined(shorthand.outline);
    const cleared = succeedPatch({ ...rect, outline: shorthand.outline }, { outline: "none" });
    assert.equal(cleared.outline?.enabled, false);
    assert.equal(cleared.outline?.width, 0);

    const longhand = succeedPatch(rect, {
      outlineWidth: 2,
      outlineStyle: "dotted",
      outlineColor: "rgba(15, 118, 110, 0.5)",
      outlineOffset: -4,
    });

    assert.deepEqual(longhand.outline, {
      width: 2,
      style: "dotted",
      color: "#0f766e",
      opacity: 0.5,
      offset: -4,
      enabled: true,
    });

    assert.equal(failStyle(group, { outline: "2px solid #000000" }).property, "outline");
    assert.equal(failStyle(rect, { outlineStyle: "wavy" }).property, "outlineStyle");
  });

  it("parses transform rotation and flips", () => {
    const flipped = succeedPatch(rect, { transform: "rotate(90deg) scale(-1, 1)" });
    assert.deepEqual(flipped, { rotation: 90, flipX: true, flipY: false });

    const reset = succeedPatch(rect, { transform: "none" });
    assert.deepEqual(reset, { rotation: 0, flipX: false, flipY: false });
    assert.equal(failStyle(rect, { transform: "skewX(20deg)" }).property, "transform");
  });

  it("stores safe unsupported CSS in otherStyles, routes supported CSS to real fields, and rejects unsafe CSS", () => {
    const patch = succeedPatch(text, {
      color: "#112233",
      textShadow: "0px 2px 6px rgba(0, 0, 0, 0.35)",
      "word-spacing": "4px",
      fontVariantNumeric: "tabular-nums",
      cursor: "pointer",
    });

    assert.equal(patch.fill, "#112233");
    assert.deepEqual(patch.otherStyles, {
      "text-shadow": "0px 2px 6px rgba(0, 0, 0, 0.35)",
      "word-spacing": "4px",
      "font-variant-numeric": "tabular-nums",
      cursor: "pointer",
    });

    // Clearing one extra declaration preserves remaining entries.
    const withExtra: Layer = { ...text, otherStyles: patch.otherStyles ?? {} };
    const removed = succeedPatch(withExtra, { wordSpacing: "" });
    assert.deepEqual(removed.otherStyles, {
      "text-shadow": "0px 2px 6px rgba(0, 0, 0, 0.35)",
      "font-variant-numeric": "tabular-nums",
      cursor: "pointer",
    });

    // Unsafe or escaping CSS declarations fail atomically.
    assert.equal(failStyle(rect, { position: "fixed" }).property, "position");
    assert.equal(failStyle(rect, { pointerEvents: "none" }).property, "pointerEvents");
    assert.equal(failStyle(rect, { "--accent": "#ff0000" }).property, "--accent");
    assert.equal(
      failStyle(rect, { behavior: "url(https://evil.test/x.htc)" }).property,
      "behavior",
    );
    assert.equal(
      failStyle(rect, { cursor: "url(https://evil.test/c.png), auto" }).property,
      "cursor",
    );
    assert.equal(failStyle(text, { textShadow: "0 1px 2px var(--accent)" }).property, "textShadow");
    assert.equal(failStyle(group, { cursor: "pointer" }).property, "cursor");
    assert.equal(
      failStyle(text, { wordSpacing: "2px", "word-spacing": "4px" }).property,
      "word-spacing",
    );
  });
});

describe("stylePatch text layout and shadow updates", () => {
  it("sets line height, wrapping, whole words and vertical position on text", () => {
    const patch = succeedPatch(text, {
      lineHeight: "normal",
      textWrap: "balance",
      "word-break": "keep-all",
      alignContent: "center",
    });

    assert.equal(patch.typography?.lineHeight, "auto");
    assert.equal(patch.textWrap, "balance");
    assert.equal(patch.keepWords, true);
    assert.equal(patch.verticalAlign, "middle");
    assert.isUndefined(patch.otherStyles);
    assert.equal(succeedPatch(text, { "line-height": 1.5 }).typography?.lineHeight, "1.5");
    assert.equal(succeedPatch(text, { verticalAlign: "bottom" }).verticalAlign, "bottom");
    assert.equal(succeedPatch(text, { textWrap: "nowrap" }).textWrap, "none");
  });

  it("replaces repeated extra CSS and keeps values without a field there", () => {
    const imported: Layer = {
      ...text,
      textWrap: "pretty",
      otherStyles: { "text-wrap": "balance", "word-spacing": "2px" },
    };

    assert.deepEqual(succeedPatch(imported, { textWrap: "wrap" }), {
      textWrap: "normal",
      otherStyles: { "word-spacing": "2px" },
    });

    assert.deepEqual(succeedPatch(imported, { textWrap: "stable" }), {
      textWrap: "normal",
      otherStyles: { "text-wrap": "stable", "word-spacing": "2px" },
    });
  });

  it("rejects text settings on shapes and invalid values", () => {
    assert.equal(failStyle(rect, { lineHeight: 2 }).property, "lineHeight");
    assert.equal(failStyle(rect, { alignContent: "center" }).property, "alignContent");
    assert.equal(failStyle(text, { lineHeight: "-4px" }).property, "lineHeight");
    assert.equal(failStyle(text, { alignContent: "space-between" }).property, "alignContent");
  });

  it("reads box and drop shadows and keeps the other kind as CSS would", () => {
    const boxed = succeedPatch(rect, { boxShadow: "0 2px 4px 1px #00000033, inset 0 0 2px #000" });
    assert.equal(boxed.shadowType, "box");
    assert.deepEqual(
      boxed.shadows?.map(({ y, blur, spread, inset }) => ({ y, blur, spread, inset })),
      [
        { y: 2, blur: 4, spread: 1, inset: false },
        { y: 0, blur: 2, spread: 0, inset: true },
      ],
    );

    const dropped = succeedPatch(
      { ...rect, ...boxed },
      {
        filter: "drop-shadow(0 6px 8px #ff0000) blur(2px)",
      },
    );

    assert.equal(dropped.shadowType, "drop");
    assert.deepEqual(
      dropped.shadows?.map(({ y, inset }) => ({ y, inset })),
      [
        { y: 6, inset: false },
        { y: 0, inset: true },
      ],
    );
    assert.equal(dropped.filters?.length, 1);

    const cleared = succeedPatch({ ...rect, ...dropped }, { filter: "none" });
    assert.deepEqual(cleared.filters, []);
    assert.deepEqual(
      cleared.shadows?.map((shadow) => shadow.inset),
      [true],
    );
    assert.isUndefined(succeedPatch({ ...rect, ...boxed }, { filter: "blur(2px)" }).shadows);
  });

  it("rejects shadows that a layer cannot paint", () => {
    const both = { boxShadow: "0 1px #000", filter: "drop-shadow(0 1px #000)" };
    assert.equal(failStyle(rect, both).property, "filter");
    assert.equal(failStyle(group, { boxShadow: "0 1px #000" }).property, "boxShadow");
    assert.equal(failStyle(rect, { boxShadow: "0 1em #000" }).property, "boxShadow");
    assert.equal(failStyle(rect, { filter: "drop-shadow(0 1px 2px 3px #000)" }).property, "filter");
  });

  it("writes and validates CSS gradient fills including mixing, hints, and radial radii", () => {
    const linearPatch = succeedPatch(rect, {
      backgroundImage: "linear-gradient(180deg in oklab, #112233 0%, 28.91%, #445566 100%)",
    });

    assert.deepEqual(linearPatch.fill, {
      kind: "linear",
      angle: 180,
      mix: "oklab",
      stops: [
        { position: 0, color: "#112233", opacity: 1, hint: 28.91 },
        { position: 100, color: "#445566", opacity: 1 },
      ],
    });

    // Pixel radial radii resolve against the updated width and height from the same payload.
    const radialPatch = succeedPatch(rect, {
      "background-image":
        "radial-gradient(40px 40px at 60px 20px in oklch, #ff0000 0%, #0000ff 100%)",
      width: "120px",
      height: "80px",
    });

    assert.equal(radialPatch.width, 120);
    assert.equal(radialPatch.height, 80);
    assert.deepEqual(radialPatch.fill, {
      kind: "radial",
      radius: { x: (40 / 120) * 100, y: 50 },
      x: 50,
      y: 25,
      mix: "oklch",
      stops: [
        { position: 0, color: "#ff0000", opacity: 1 },
        { position: 100, color: "#0000ff", opacity: 1 },
      ],
    });

    assert.equal(
      failStyle(rect, { backgroundImage: "linear-gradient(in lab, #ff0000, #0000ff)" }).property,
      "backgroundImage",
    );
    assert.equal(
      failStyle(group, { backgroundImage: "linear-gradient(in oklab, #ff0000, #0000ff)" }).property,
      "backgroundImage",
    );
    assert.equal(
      failStyle(rect, {
        backgroundColor: "#112233",
        backgroundImage: "linear-gradient(in oklab, #ff0000, #0000ff)",
      }).property,
      "backgroundImage",
    );
  });

  it("updates alignItems with first and last baseline on rows and rejects columns or shapes", () => {
    const row: Layer = {
      ...newLayer(LayerId.make("row"), "Frame", { x: 0, y: 0, width: 200, height: 80 }),
      layout: { direction: "row", gap: 8, padding: 8, align: "start", justify: "start" },
    };

    const col: Layer = {
      ...row,
      id: LayerId.make("col"),
      layout: {
        direction: "column",
        gap: 8,
        padding: 8,
        align: "start",
        baseline: "baseline",
        justify: "start",
      },
    };

    assert.equal(succeedPatch(row, { alignItems: "baseline" }).layout?.align, "baseline");
    assert.equal(
      succeedPatch(row, { "align-items": "last baseline" }).layout?.align,
      "last baseline",
    );
    assert.equal(succeedPatch(row, { alignItems: "first baseline" }).layout?.align, "baseline");
    const colPatch = succeedPatch(col, { alignItems: "center" });
    assert.equal(colPatch.layout?.align, "center");
    assert.isFalse("baseline" in (colPatch.layout ?? {}));

    assert.equal(failStyle(col, { alignItems: "baseline" }).property, "alignItems");
    assert.equal(failStyle(col, { alignItems: "last baseline" }).property, "alignItems");
    assert.equal(failStyle(rect, { alignItems: "baseline" }).property, "alignItems");
    assert.equal(failStyle(group, { alignItems: "baseline" }).property, "alignItems");
  });

  it("parses percentage width and height as relative sizing on child layers and rejects on roots", () => {
    const child: Layer = {
      ...newLayer(
        LayerId.make("child"),
        "Rectangle",
        { x: 0, y: 0, width: 120, height: 80 },
        frame.id,
      ),
      widthSizing: { mode: "fixed", min: 30, max: 300 },
    };

    assert.deepEqual(succeedPatch(child, { width: "50%", height: "33.5%" }), {
      widthSizing: { mode: "relative", percent: 50, min: 30, max: 300 },
      heightSizing: { mode: "relative", percent: 33.5, min: null, max: null },
    });

    assert.deepEqual(succeedPatch(child, { width: "0%", height: "150%" }), {
      widthSizing: { mode: "relative", percent: 0, min: 30, max: 300 },
      heightSizing: { mode: "relative", percent: 150, min: null, max: null },
    });

    assert.equal(failStyle(child, { width: "-5%" }).property, "width");
    assert.equal(failStyle(frame, { width: "50%" }).property, "width");
    assert.equal(failStyle(rect, { height: "50%" }).property, "height");
  });

  it("updates multi-layer backgroundImage, backgroundBlendMode, and per-side border visibility", () => {
    const stacked = succeedPatch(rect, {
      backgroundImage: "linear-gradient(#ff8080, #ff8080), linear-gradient(#80c0ff, #80c0ff)",
      backgroundBlendMode: "multiply, normal",
    });

    assert.equal(stacked.fill, "#ff8080");
    assert.equal(stacked.fillBlendMode, "multiply");
    assert.deepEqual(stacked.fillStack, {
      above: [],
      below: [{ fill: "#80c0ff", fillEnabled: true, fillOpacity: 1 }],
    });

    const withStack: Layer = { ...rect, ...stacked };
    const updatedMode = succeedPatch(withStack, { "background-blend-mode": "screen, normal" });
    assert.equal(updatedMode.fillBlendMode, "screen");

    const resetMode = succeedPatch(withStack, { backgroundBlendMode: "normal, normal" });
    assert.equal(resetMode.fillBlendMode, "normal");

    assert.equal(
      failStyle(withStack, { backgroundBlendMode: "bogus, normal" }).property,
      "backgroundBlendMode",
    );

    const bordered = succeedPatch(rect, {
      borderTop: "6px solid #112233",
      borderBottom: "4px dashed #445566",
      borderLeft: "2px dotted #778899",
    });

    assert.equal(bordered.border?.width, 6);
    assert.equal(bordered.border?.sides?.bottom.width, 4);
    assert.equal(bordered.border?.sides?.bottom.style, "dashed");
    assert.equal(bordered.border?.sides?.left.width, 2);

    const withBorder: Layer = { ...rect, ...bordered };
    const hiddenTop = succeedPatch(withBorder, { "border-top": "none" });
    assert.equal(hiddenTop.border?.visible, false);
    assert.equal(hiddenTop.border?.width, 6);
    assert.equal(hiddenTop.border?.color, "#112233");
    assert.equal(hiddenTop.border?.sides?.bottom.width, 4);

    const restoredTop = succeedPatch(
      { ...withBorder, ...hiddenTop },
      { borderTop: "6px solid #112233" },
    );

    assert.equal(restoredTop.border?.visible, undefined);
    assert.equal(restoredTop.border?.width, 6);

    // A side adjusts the border before it. The other order would drop the side again.
    const threeSides = succeedPatch(withBorder, { border: "2px solid #000000", borderTop: "none" });
    assert.equal(threeSides.border?.visible, false);
    assert.equal(threeSides.border?.sides?.left.width, 2);
    assert.equal(
      failStyle(withBorder, { borderTop: "none", border: "2px solid #000000" }).property,
      "border",
    );
  });

  it("shows only the side that is set on a border that is off", () => {
    const boxed: Layer = { ...rect, border: { width: 4, color: "#123456" } };
    const off = { ...boxed, ...succeedPatch(boxed, { border: "none" }) };
    const top = { ...off, ...succeedPatch(off, { borderTop: "2px solid #ff0000" }) };
    assert.deepEqual(shown(top), [true, false, false, false]);
    assert.equal(top.border?.enabled, true);
    assert.equal(top.border?.width, 2);
    assert.equal(top.border?.sides?.left.width, 4);

    const left = { ...off, ...succeedPatch(off, { "border-left": "2px solid #ff0000" }) };
    assert.deepEqual(shown(left), [false, false, false, true]);

    const together = succeedPatch(boxed, { border: "none", borderTop: "2px solid #ff0000" });
    assert.deepEqual(together.border, top.border);

    // Hiding one more side of a border that is off leaves the others for later.
    const stillOff = { ...off, ...succeedPatch(off, { borderTop: "none" }) };
    assert.equal(stillOff.border?.enabled, false);
    assert.equal(stillOff.border?.sides?.left.visible, undefined);
  });

  it("handles masks, clip-path, text stroke order, translucent underline color, and disabled other styles", () => {
    const pngData =
      'url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")';

    const maskPatch = succeedPatch(rect, {
      maskImage: pngData,
      maskSize: "contain",
      maskPosition: "center",
      maskRepeat: "no-repeat",
      maskComposite: "intersect",
      maskMode: "luminance",
      clipPath: "circle(50% at 50% 50%)",
    });

    assert.deepEqual(maskPatch.otherStyles, {
      "mask-image": pngData,
      "mask-size": "contain",
      "mask-position": "center",
      "mask-repeat": "no-repeat",
      "mask-composite": "intersect",
      "mask-mode": "luminance",
      "clip-path": "circle(50% at 50% 50%)",
    });

    assert.equal(
      failStyle(rect, { maskImage: "url(https://evil.test/mask.png)" }).property,
      "maskImage",
    );
    assert.equal(failStyle(rect, { clipPath: "url(#clip)" }).property, "clipPath");

    // Re-enables a disabled other style when MCP writes it, and prunes when cleared.
    const withDisabled: Layer = {
      ...rect,
      otherStyles: { "clip-path": "circle(50%)", "mask-size": "cover" },
      otherStylesDisabled: ["clip-path", "mask-size"],
    };

    const reenabled = succeedPatch(withDisabled, { clipPath: "inset(4px)" });
    assert.deepEqual(reenabled.otherStylesDisabled, ["mask-size"]);

    const cleared = succeedPatch(withDisabled, { maskSize: "" });
    assert.deepEqual(cleared.otherStylesDisabled, ["clip-path"]);

    // Text stroke and paint-order on text layers.
    const stroked = succeedPatch(text, {
      WebkitTextStroke: "2px rgba(10, 20, 30, 0.5)",
      paintOrder: "normal",
    });

    assert.deepEqual(stroked.textStroke, {
      width: 2,
      color: "#0a141e",
      opacity: 0.5,
      enabled: true,
      order: "above",
    });

    const below = succeedPatch(
      { ...text, ...(stroked.textStroke !== undefined && { textStroke: stroked.textStroke }) },
      { paintOrder: "stroke" },
    );

    assert.isUndefined(below.textStroke?.order);
    assert.equal(failStyle(rect, { paintOrder: "stroke" }).property, "paintOrder");

    // Translucent underline color preserves opacity.
    const underlined = succeedPatch(text, {
      textDecoration: "underline",
      textDecorationColor: "rgba(225, 29, 72, 0.5)",
    });

    assert.deepEqual(underlined.typography?.underline, {
      color: "#e11d48",
      opacity: 0.5,
    });
  });

  it("binds and detaches color tokens via var(--color-*) across every color style", () => {
    const brand = ColorTokenId.make("brand");
    const accent = ColorTokenId.make("accent");
    const night = ThemeModeId.make("night");

    const file: DesignFile = {
      ...fromSheet({ version: 1, name: "Tokens", layers: [rect, text] }),
      themeModes: [{ id: night, name: "Night" }],
      colorTokens: [
        {
          id: brand,
          name: "Brand",
          value: "#112233",
          overrides: [{ modeId: night, value: "#ddeeff" }],
        },
        { id: accent, name: "Accent", value: "#cc4422" },
      ],
    };

    const rectPatch = Effect.runSync(
      stylePatch(
        rect,
        {
          backgroundColor: "var(--color-brand)",
          border: "2px solid var(--color-accent)",
          outline: "1px dashed color-mix(in srgb, var(--color-brand) 50%, transparent)",
          boxShadow: "0px 4px 8px color-mix(in srgb, var(--color-accent) 40%, transparent)",
        },
        undefined,
        file,
        night,
      ),
    );

    assert.strictEqual(rectPatch.fill, "#ddeeff");
    assert.strictEqual(rectPatch.fillToken, brand);
    assert.strictEqual(rectPatch.border?.color, "#cc4422");
    assert.strictEqual(rectPatch.border?.colorToken, accent);
    assert.strictEqual(rectPatch.outline?.color, "#ddeeff");
    assert.strictEqual(rectPatch.outline?.colorToken, brand);
    assert.strictEqual(rectPatch.outline?.opacity, 0.5);
    assert.strictEqual(rectPatch.shadows?.[0]?.color, "#cc4422");
    assert.strictEqual(rectPatch.shadows?.[0]?.colorToken, accent);
    assert.strictEqual(rectPatch.shadows?.[0]?.opacity, 0.4);

    // Extra fills and gradient stops via backgroundImage
    const bgPatch = Effect.runSync(
      stylePatch(
        rect,
        {
          backgroundImage:
            "linear-gradient(var(--color-brand), var(--color-brand)), linear-gradient(90deg, var(--color-brand) 0%, var(--color-accent) 100%)",
        },
        undefined,
        file,
        null,
      ),
    );

    assert.strictEqual(bgPatch.fill, "#112233");
    assert.strictEqual(bgPatch.fillToken, brand);
    const secondFill = bgPatch.fillStack?.below[0]?.fill;
    assert.isTrue(secondFill !== undefined && !Predicate.isString(secondFill));

    if (
      secondFill !== undefined &&
      !Predicate.isString(secondFill) &&
      secondFill.kind === "linear"
    ) {
      assert.strictEqual(secondFill.stops[0]?.colorToken, brand);
      assert.strictEqual(secondFill.stops[1]?.colorToken, accent);
    }

    // Text stroke and underline
    const textPatch = Effect.runSync(
      stylePatch(
        text,
        {
          color: "var(--color-brand)",
          WebkitTextStroke: "2px var(--color-accent)",
          textDecoration: "underline",
          textDecorationColor: "var(--color-accent)",
        },
        undefined,
        file,
        null,
      ),
    );

    assert.strictEqual(textPatch.fillToken, brand);
    assert.strictEqual(textPatch.textStroke?.colorToken, accent);
    assert.strictEqual(textPatch.typography?.underline?.colorToken, accent);

    // Setting a literal color detaches border/outline/underline/textStroke colorToken
    const detached = Effect.runSync(
      stylePatch(
        { ...rect, ...rectPatch },
        { borderColor: "#000000", outlineColor: "#000000" },
        undefined,
        file,
        night,
      ),
    );

    assert.isUndefined(detached.border?.colorToken);
    assert.isUndefined(detached.outline?.colorToken);

    // The CSS that Draftroom exports has a fallback, which can be a function of its own.
    const exported = Effect.runSync(
      stylePatch(
        rect,
        {
          backgroundColor: "var(--color-brand, color(display-p3 1 0 0))",
          border: "2px solid var(--color-accent, rgb(204, 68, 34))",
          boxShadow:
            "0px 4px 8px color-mix(in display-p3, var(--color-accent, color(display-p3 1 0 0)) 40%, transparent)",
        },
        undefined,
        file,
        null,
      ),
    );

    assert.strictEqual(exported.fillToken, brand);
    assert.strictEqual(exported.border?.colorToken, accent);
    assert.strictEqual(exported.shadows?.[0]?.colorToken, accent);
    assert.strictEqual(exported.shadows?.[0]?.opacity, 0.4);

    // Unknown token ID rejects cleanly
    const failed = Effect.runSync(
      Effect.flip(stylePatch(rect, { borderColor: "var(--color-missing)" }, undefined, file, null)),
    );

    assert.strictEqual(failed.property, "borderColor");
  });
});
