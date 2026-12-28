import { describe, expect, it } from "vitest";
import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { formatSelectionDimension } from "./selection-size.tsx";

const hug = { mode: "hug", min: null, max: null } as const;

const fill = { mode: "fill", min: null, max: null } as const;

describe("formatSelectionDimension", () => {
  it("rounds Fit and Fill dimensions to readable whole pixels while keeping fixed sizes exact", () => {
    const parent: Layer = {
      ...newLayer(LayerId.make("frame"), "Frame", { x: 0, y: 0, width: 320, height: 180 }),
      layout: { direction: "row", gap: 8, padding: 12, align: "center", justify: "start" },
      widthSizing: hug,
      heightSizing: hug,
    };

    const text: Layer = {
      ...newLayer(
        LayerId.make("label"),
        "Text",
        { x: 0, y: 0, width: 127.43, height: 29.62 },
        parent.id,
      ),
      widthSizing: hug,
      heightSizing: hug,
    };

    const stretched: Layer = {
      ...newLayer(
        LayerId.make("bar"),
        "Rectangle",
        { x: 0, y: 0, width: 167.6, height: 82.25 },
        parent.id,
      ),
      widthSizing: fill,
      heightSizing: fill,
    };

    expect(formatSelectionDimension(127.43, "width", text.widthSizing, text, parent)).toBe(
      "Fit 127",
    );
    expect(formatSelectionDimension(29.62, "height", text.heightSizing, text, parent)).toBe(
      "Fit 30",
    );
    expect(formatSelectionDimension(84.49, "width", parent.widthSizing, parent)).toBe("Fit 84");
    expect(formatSelectionDimension(41.51, "height", parent.heightSizing, parent)).toBe("Fit 42");
    expect(formatSelectionDimension(167.6, "width", stretched.widthSizing, stretched, parent)).toBe(
      "Fill 168",
    );
    expect(
      formatSelectionDimension(82.25, "height", stretched.heightSizing, stretched, parent),
    ).toBe("Fill 82");
    expect(formatSelectionDimension(127.43, "width", undefined, stretched, parent)).toBe("127.43");
  });
});
