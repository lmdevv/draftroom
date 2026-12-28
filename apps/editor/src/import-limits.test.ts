import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { describe, expect, it } from "vitest";
import { importProblem, maxImportedLayers, tooManyLayers } from "./import-limits.ts";

const box = { x: 0, y: 0, width: 10, height: 10 };

const layersWith = (count: number, fields: Partial<Layer>) =>
  Array.from({ length: count }, (_, index) => ({
    ...newLayer(LayerId.make("layer-" + String(index)), "Text", box),
    ...fields,
  }));

describe("importProblem", () => {
  it("accepts as many layers as one import may add, and no more", () => {
    expect(importProblem(layersWith(maxImportedLayers, {}))).toBeUndefined();
    expect(importProblem(layersWith(maxImportedLayers + 1, {}))).toBe(tooManyLayers);
  });

  it("refuses few layers that hold a lot", () => {
    const text = "x".repeat(1_000_000);

    expect(importProblem(layersWith(20, { text }))).toBeUndefined();
    expect(importProblem(layersWith(40, { text }))).toContain("too large to save");
  });
});
