import { assert, it } from "@effect/vitest";
import { frameStyle, layerStyle, LayerId, newLayer, type Layer } from "./index.ts";
import {
  leadsOverlap,
  overlapPadding,
  relativeLength,
  showsOverlap,
  type ReadGap,
} from "./stack-gap.ts";

const stackId = LayerId.make("stack");

type Direction = "row" | "column" | "grid" | "free";

function makeStack(direction: Direction, gap: number, lineGap?: number): Layer {
  const common = { gap, padding: 10, justify: "start", align: "start" } as const;
  const wrap = { enabled: true, gap: lineGap ?? 0, align: "start" } as const;
  const lines = lineGap === undefined ? {} : { wrap };

  return {
    ...newLayer(stackId, "Frame", { x: 0, y: 0, width: 300, height: 120 }),
    layout:
      direction === "grid"
        ? {
            ...common,
            direction,
            grid: { columns: "1fr 1fr", rows: "none", rowGap: lineGap ?? 0, autoFlow: "row" },
          }
        : { ...common, ...lines, direction },
  };
}

function makeChild(id: string, extra: Partial<Layer> = {}): Layer {
  const box = { x: 0, y: 0, width: 100, height: 40 };

  return { ...newLayer(LayerId.make(id), "Rectangle", box, stackId), ...extra };
}

const noShader = () => ({
  backgroundImage: "none",
  backgroundSize: "auto",
  backgroundOrigin: "border-box",
});

/** The drawn margins of every child, as in `margin: top right _ left`. */
function margins(stack: Layer, children: readonly Layer[]) {
  return children.map((child) => {
    const style = layerStyle(child, stack, noShader, {
      overlap: { leads: leadsOverlap(stack, child, children) },
    });

    return Object.fromEntries(
      Object.entries(style).filter(([key, value]) => key.startsWith("margin") && value != null),
    );
  });
}

it("moves every child in the flow but the first over the one before it", () => {
  const a = makeChild("a");
  const hidden = makeChild("hidden", { hidden: true });
  const pinned = makeChild("pinned", { pins: { horizontal: "start", vertical: "start" } });
  const b = makeChild("b", { locked: true });
  const c = makeChild("c");
  const row = makeStack("row", -12);

  assert.deepEqual(margins(row, [hidden, pinned, a, b, c]), [
    { marginLeft: -12 },
    {},
    {},
    { marginLeft: -12 },
    { marginLeft: -12 },
  ]);

  assert.deepEqual(margins(makeStack("column", -8), [a, b]), [{}, { marginTop: -8 }]);
  assert.strictEqual(frameStyle(row).gap, 0);
  assert.strictEqual(frameStyle(row).padding, 10);
});

it("starts with the child that CSS order puts first", () => {
  const children = [makeChild("a"), makeChild("b", { otherStyles: { order: "-1" } })];

  assert.deepEqual(margins(makeStack("row", -12), children), [{ marginLeft: -12 }, {}]);
});

it("adds the margin of a child, and leaves an automatic one alone", () => {
  const children = [
    makeChild("a", { otherStyles: { "margin-left": "4px" } }),
    makeChild("b", { otherStyles: { "margin-left": "5px" } }),
    makeChild("c", { otherStyles: { "margin-inline-start": "6px" } }),
    makeChild("d", { otherStyles: { "margin-left": "auto" } }),
    makeChild("e", { otherStyles: { "margin-left": "0" } }),
  ];

  assert.deepEqual(margins(makeStack("row", -12), children), [
    { marginLeft: "4px" },
    { marginLeft: "calc(5px + var(--draftroom-gap, -12px))" },
    { marginInlineStart: "calc(6px + var(--draftroom-gap, -12px))" },
    { marginLeft: "auto" },
    { marginLeft: -12 },
  ]);
});

it("gives a wrapping stack the room that its lines need", () => {
  const stack = makeStack("row", -12, -6);
  const children = [makeChild("a"), makeChild("b")];
  const both = { marginTop: -6, marginLeft: -12 };

  assert.deepEqual(margins(stack, children), [both, both]);
  assert.strictEqual(frameStyle(stack).gap, "0px 0px");
  assert.strictEqual(frameStyle(stack).padding, "16px 10px 10px 22px");
  assert.strictEqual(frameStyle(makeStack("column", -12, 8)).padding, "22px 10px 10px 10px");
  assert.strictEqual(frameStyle(makeStack("column", -12, 8)).gap, "0px 8px");

  // Half of the frame stays half of the frame.
  assert.strictEqual(relativeLength(stack, "width", 50), "calc(50% + 6px)");
  assert.strictEqual(relativeLength(stack, "height", 50), "calc(50% + 3px)");
  assert.strictEqual(relativeLength(makeStack("row", -12), "width", 50), "50%");
});

it("starts at the right where the stack reads from right to left", () => {
  const rtl = { otherStyles: { direction: "rtl" } } as const;
  const children = [makeChild("a"), makeChild("b")];
  const both = { marginRight: -12, marginTop: -6 };

  assert.deepEqual(margins({ ...makeStack("row", -12), ...rtl }, children), [
    {},
    { marginRight: -12 },
  ]);
  assert.deepEqual(margins({ ...makeStack("row", -12, -6), ...rtl }, children), [both, both]);
  assert.strictEqual(
    frameStyle({ ...makeStack("row", -12, -6), ...rtl }).padding,
    "16px 22px 10px 10px",
  );
});

it("keeps a negative gap in a grid and a free frame without drawing it", () => {
  const children = [makeChild("a"), makeChild("b")];

  assert.deepEqual(margins(makeStack("grid", -12, -6), children), [{}, {}]);
  assert.strictEqual(frameStyle(makeStack("grid", -12, -6)).gap, "0px 0px");
  assert.deepEqual(margins(makeStack("free", -12), children), [{}, {}]);
});

const read: ReadGap = (property) => (property === "gap" ? "var(--number-g, -12px)" : undefined);

it("writes a variable in place of the number", () => {
  assert.deepEqual(overlapPadding(makeStack("row", -12, -6), read, "var(--p, 10px)"), {
    top: "calc(var(--p, 10px) - -6px)",
    right: "var(--p, 10px)",
    bottom: "var(--p, 10px)",
    left: "calc(var(--p, 10px) - var(--number-g, -12px))",
  });
  assert.strictEqual(
    relativeLength(makeStack("row", -12, -6), "width", 25, read),
    "calc(25% - 0.25 * var(--number-g, -12px))",
  );
});

it("knows when the children do not show the gap", () => {
  const auto = makeChild("auto", { otherStyles: { "margin-left": "auto" } });
  const [a, b] = [makeChild("a"), makeChild("b")];

  assert.isTrue(showsOverlap(makeStack("row", 8), []));
  assert.isTrue(showsOverlap(makeStack("row", -8), [a, b]));
  assert.isTrue(showsOverlap(makeStack("row", -8, 0), [a]));
  assert.isFalse(showsOverlap(makeStack("row", -8), [a]));
  assert.isFalse(showsOverlap(makeStack("row", -8), [a, auto]));
  assert.isFalse(showsOverlap(makeStack("row", -8), [a, { ...b, hidden: true }]));
});
