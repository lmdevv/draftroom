import { describe, expect, it } from "vitest";
import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { combinedPdfErrorMessage, planCombinedPdf, selectedRootLayers } from "./combined-pdf.ts";

function makeFrame(id: string, name: string, x: number, hidden = false): Layer {
  return {
    ...newLayer(LayerId.make(id), "Frame", { x, y: 0, width: 240, height: 160 }),
    name,
    fill: "#ffffff",
    ...(hidden && { hidden: true }),
  };
}

function makeChild(id: string, parent: LayerId, hidden = false): Layer {
  return {
    ...newLayer(LayerId.make(id), "Rectangle", { x: 16, y: 16, width: 80, height: 60 }, parent),
    name: id,
    fill: "#183653",
    ...(hidden && { hidden: true }),
  };
}

describe("combined PDF planning", () => {
  it("selects top-level roots including hidden frames and skips selected descendants", () => {
    const a = makeFrame("a", "Cover", 0);
    const child = makeChild("child", a.id);
    const b = makeFrame("b", "Hidden", 300, true);
    const layers = [a, child, b];
    const selected = new Set<LayerId>([a.id, child.id, b.id]);

    expect(selectedRootLayers(layers, selected).map((layer) => layer.name)).toEqual([
      "Cover",
      "Hidden",
    ]);
  });

  it("reports hidden, empty, and non-frame selections while keeping visible artboards", () => {
    const cover = makeFrame("cover", "Cover", 0);
    const body = makeChild("body", cover.id);
    const blank = makeFrame("blank", "Blank", 300);
    const ghost = makeFrame("ghost", "Ghost", 600, true);

    const stray = {
      ...newLayer(LayerId.make("stray"), "Rectangle", { x: 0, y: 240, width: 80, height: 80 }),
      name: "Stray",
    };

    const sheet: Sheet = { version: 1, name: "Deck", layers: [cover, body, blank, ghost, stray] };
    const scene = indexScene(sheet);
    const plan = planCombinedPdf(scene, [cover, blank, ghost, stray]);

    expect(plan.ok).toBe(true);

    if (plan.ok) {
      expect(plan.artboards.map((layer) => layer.name)).toEqual(["Cover", "Blank"]);
      expect(plan.warnings).toEqual([
        "Skipped hidden frame: Ghost.",
        "Skipped non-frame layer: Stray.",
        "Empty frame: Blank.",
      ]);
    }
  });

  it("rejects selections with no exportable top-level frames", () => {
    const hidden = makeFrame("hidden", "Hidden", 0, true);

    const rect = {
      ...newLayer(LayerId.make("rect"), "Rectangle", { x: 0, y: 0, width: 100, height: 100 }),
      name: "Rect",
    };

    const scene = indexScene({ version: 1, name: "Deck", layers: [hidden, rect] });

    expect(planCombinedPdf(scene, [hidden])).toEqual({
      ok: false,
      reason: "Cannot export combined PDF: selected frame is hidden (Hidden).",
    });
    expect(planCombinedPdf(scene, [rect])).toEqual({
      ok: false,
      reason: "Combined PDF requires top-level frames (Rect).",
    });
    expect(combinedPdfErrorMessage("PdfTooLarge")).toContain("too large");
  });
});
