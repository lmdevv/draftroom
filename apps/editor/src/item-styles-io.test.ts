import { describe, expect, it } from "vitest";
import {
  apply,
  LayerId,
  newLayer,
  resolveCssPixels,
  translateShift,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { formatCopiedCode } from "./code-export.ts";
import { readTailwindClasses } from "./code-tailwind.ts";
import { drawnBefore, drawnPlace, flowInsertion } from "./flow-insertion.ts";
import { indexScene } from "./geometry.ts";
import { removeAutoLayout } from "./hierarchy.ts";
import { layerCss } from "./layer-css.ts";

describe("CSS length resolution at import", () => {
  it("resolves rem, em, vw, vh, lh, calc(), min(), max(), and clamp() into pixels", () => {
    const ctx = {
      fontSize: 20,
      rootFontSize: 16,
      lineHeight: 28,
      viewportWidth: 1000,
      viewportHeight: 800,
      percentBasis: 400,
    };

    expect(resolveCssPixels("20rem", ctx)).toBe(320);
    expect(resolveCssPixels("1.5em", ctx)).toBe(30);
    expect(resolveCssPixels("2lh", ctx)).toBe(56);
    expect(resolveCssPixels("10vw", ctx)).toBe(100);
    expect(resolveCssPixels("25vh", ctx)).toBe(200);
    expect(resolveCssPixels("calc(10rem + 20px)", ctx)).toBe(180);
    expect(resolveCssPixels("calc(50% - 12px)", ctx)).toBe(188);
    expect(resolveCssPixels("min(200px, 20rem)", ctx)).toBe(200);
    expect(resolveCssPixels("max(120px, 10rem)", ctx)).toBe(160);
    expect(resolveCssPixels("clamp(80px, 10vw, 200px)", ctx)).toBe(100);
    expect(resolveCssPixels("clamp(150px, 10vw, 200px)", ctx)).toBe(150);
    expect(resolveCssPixels("50%")).toBeUndefined();
  });

  it("computes visual translate offset from translate and transform functions", () => {
    const box: Layer = {
      ...newLayer(LayerId.make("t"), "Rectangle", { x: 0, y: 0, width: 100, height: 50 }),
      otherStyles: {
        translate: "10px -20%",
        transform: "translateX(1rem) translateY(4px)",
      },
    };

    expect(translateShift(box)).toEqual({ x: 26, y: -6 });
  });
});

describe("Tailwind reverse decoding for placement and item styles", () => {
  it("decodes margin, flex, align-self, order, z-index, aspect-ratio, isolation, translate and min/max utilities", () => {
    const decoded = readTailwindClasses(
      "mt-2 mr-auto -ml-3 ms-4 me-2 grow shrink-0 basis-1/2 self-center justify-self-end -order-1 -z-2 aspect-video isolate translate-x-4 -translate-y-2 perspective-[500px] min-w-0 max-w-full",
    );

    expect(decoded.ignored).toEqual([]);
    expect(Object.fromEntries(decoded.css)).toEqual({
      "margin-top": "8px",
      "margin-right": "auto",
      "margin-left": "-12px",
      "margin-inline-start": "16px",
      "margin-inline-end": "8px",
      "flex-grow": "1",
      "flex-shrink": "0",
      "flex-basis": "50%",
      "align-self": "center",
      "justify-self": "end",
      order: "-1",
      "z-index": "-2",
      "aspect-ratio": "16 / 9",
      isolation: "isolate",
      translate: "16px -8px",
      perspective: "500px",
      "min-width": "0px",
      "max-width": "100%",
    });
  });
});

describe("CSS, React, and Tailwind exports for item styles", () => {
  const row: Layer = {
    ...newLayer(LayerId.make("row"), "Frame", { x: 0, y: 0, width: 400, height: 120 }),
    layout: { direction: "row", padding: 0, gap: 0, align: "start", justify: "start" },
  };

  it("emits placement styles cleanly in React inline, Tailwind, and CSS without overwriting Text margins", () => {
    const item: Layer = {
      ...newLayer(LayerId.make("item"), "Rectangle", { x: 0, y: 0, width: 80, height: 40 }, row.id),
      rotation: 12,
      otherStyles: {
        "margin-top": "10px",
        "margin-right": "auto",
        "margin-left": "15px",
        "align-self": "center",
        "flex-grow": "2",
        "flex-shrink": "0",
        "flex-basis": "80px",
        order: "-1",
        "z-index": "4",
        translate: "6px -4px",
        transform: "translateX(8px)",
        "clip-path": "inset(4px round 6px)",
        perspective: "500px",
        isolation: "isolate",
      },
    };

    const note: Layer = {
      ...newLayer(LayerId.make("note"), "Text", { x: 0, y: 0, width: 120, height: 30 }, row.id),
      text: "Caption",
      fontSize: 16,
      otherStyles: { "margin-top": "12px", "margin-left": "8px" },
    };

    const scene = indexScene({ version: 1, name: "Export", layers: [row, item, note] });
    const react = formatCopiedCode(scene, row, "inline").code;
    const tw = formatCopiedCode(scene, row, "tailwind").code;
    const noteCss = layerCss(scene, note);

    expect(react).toContain("alignSelf: 'center'");
    expect(react).toContain("flexBasis: '80px'");
    expect(react).toContain("flexGrow: 2");
    expect(react).toContain("flexShrink: 0");
    expect(react).toContain("marginLeft: '15px'");
    expect(react).toContain("marginRight: 'auto'");
    expect(react).toContain("marginTop: '10px'");
    expect(react).toContain("order: '-1'");
    expect(react).toContain("zIndex: 4");
    expect(react).toContain("transform: 'rotate(12deg) translateX(8px)'");
    expect(react).toContain("translate: '6px -4px'");
    expect(react).toContain("clipPath: 'inset(4px round 6px)'");
    expect(react).toContain("perspective: '500px'");
    expect(react).toContain("isolation: 'isolate'");

    expect(tw).toContain("z-4");
    expect(tw).toContain("[flex-grow:2]");
    expect(tw).toContain("[flex-shrink:0]");
    expect(tw).toContain("[flex-basis:80px]");
    expect(tw).toContain("[align-self:center]");
    expect(tw).toContain("[margin-left:15px]");
    expect(tw).toContain("[margin-right:auto]");
    expect(tw).toContain("[order:-1]");

    // Text CSS puts `margin: 0` before `margin-top` and `margin-left` so authored margins win.
    const marginZeroIdx = noteCss.indexOf("margin: 0px;");
    const marginTopIdx = noteCss.indexOf("margin-top: 12px;");
    expect(marginZeroIdx).toBeGreaterThan(-1);
    expect(marginTopIdx).toBeGreaterThan(marginZeroIdx);
  });
});

function rowItem(name: string, x: number, order?: string): Layer {
  const parent = LayerId.make("row");

  return {
    ...newLayer(LayerId.make(name), "Rectangle", { x, y: 0, width: 80, height: 40 }, parent),
    ...(order !== undefined && { otherStyles: { order } }),
  };
}

/** The list says A, B, C, D and the canvas draws B, C, D, A. */
const orderedRow = [
  rowItem("a", 300, "1"),
  rowItem("b", 0),
  rowItem("c", 100),
  rowItem("d", 200),
] as const;

describe("editing actions with item styles", () => {
  it("drops a layer where the marker shows it when a sibling has an order", () => {
    const [a, b, , d] = orderedRow;
    const drag = flowInsertion(orderedRow, "row", b.id);

    expect(drag({ x: 270, y: 20 }, false)).toEqual({ kind: "insert", id: b.id, before: null });
    expect(drag({ x: 170, y: 20 }, false)).toEqual({ kind: "insert", id: b.id, before: d.id });
    // Nothing goes behind A, which has a higher order.
    expect(drag({ x: 390, y: 20 }, false)).toBeNull();
    expect(flowInsertion(orderedRow, "row", a.id)({ x: 10, y: 20 }, false)).toBeNull();
  });

  it("puts a new layer beside the drop point, or at the nearest place that its order allows", () => {
    const [a, , c] = orderedRow;

    expect(drawnBefore(orderedRow, "row", { x: 110, y: 20 })).toBe(c.id);
    expect(drawnBefore(orderedRow, "row", { x: 390, y: 20 })).toBeNull();
    expect(drawnPlace(orderedRow, null)).toEqual({ id: a.id, side: "before" });
    expect(drawnPlace(orderedRow, c.id)).toEqual({ id: c.id, side: "before" });
  });

  it("steps a layer only among the siblings with the same order", () => {
    const parent = newLayer(LayerId.make("row"), "Frame", { x: 0, y: 0, width: 400, height: 40 });
    const sheet: Sheet = { version: 1, name: "Steps", layers: [parent, ...orderedRow] };

    const step = (id: LayerId, direction: "forward" | "backward") =>
      apply(sheet, { kind: "order", ids: new Set([id]), direction, flow: true })
        .layers.slice(1)
        .map((layer) => layer.id)
        .join("");

    expect(step(LayerId.make("b"), "forward")).toBe("acbd");
    expect(step(LayerId.make("a"), "forward")).toBe("abcd");
    expect(step(LayerId.make("b"), "backward")).toBe("abcd");
  });

  it("keeps the drawn place of a child when Remove flex takes its margins", () => {
    const stack: Layer = {
      ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 300, height: 100 }),
      layout: { direction: "row", padding: 0, gap: 0, align: "start", justify: "start" },
    };

    const child: Layer = {
      ...newLayer(
        LayerId.make("child"),
        "Rectangle",
        { x: 46, y: 18, width: 80, height: 40 },
        stack.id,
      ),
      otherStyles: {
        "margin-left": "20px",
        "flex-grow": "1",
        "align-self": "center",
        order: "2",
        translate: "6px -2px",
        "clip-path": "circle(50%)",
      },
    };

    const sheet: Sheet = { version: 1, name: "RemoveFlex", layers: [stack, child] };
    const scene = indexScene(sheet);
    const command = removeAutoLayout(scene, stack);

    if (command === null) throw new Error("Expected a command");
    const shown = new Map(scene.byId).set(child.id, { ...child, width: 254 });
    const [, free] = apply(sheet, command, () => shown).layers;

    expect(free).toMatchObject({ x: 46, y: 18, width: 254 });
    expect(free?.otherStyles).toEqual({ "clip-path": "circle(50%)" });
  });
});
