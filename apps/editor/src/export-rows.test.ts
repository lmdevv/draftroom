import { expect, test } from "vitest";
import type { LayerExport } from "@draftroom/core";
import { trackRows } from "./export-rows.ts";

const png: LayerExport = { format: "png", size: { kind: "scale", value: 1 } };

const pdf: LayerExport = { format: "pdf" };

const svg: LayerExport = { format: "svg" };

test("export rows keep their key when others change around them", () => {
  const first = trackRows(undefined, "hero", [png, pdf, svg]);
  expect(first.keys).toEqual([0, 1, 2]);

  // Someone removes the first row.
  const removed = trackRows(first, "hero", [pdf, svg]);
  expect(removed.keys).toEqual([1, 2]);

  // A new row at the top gets a key that was never used.
  const added = trackRows(removed, "hero", [png, pdf, svg]);
  expect(added.keys).toEqual([3, 1, 2]);

  // Moving rows moves their keys, and editing one leaves its key.
  expect(trackRows(added, "hero", [svg, png, pdf]).keys).toEqual([2, 3, 1]);
  expect(trackRows(added, "hero", [png, { ...pdf, suffix: "-print" }, svg]).keys).toEqual([
    3, 1, 2,
  ]);

  // Another layer never shares keys, even with equal rows.
  expect(trackRows(added, "icon", [png, pdf, svg]).keys).toEqual([4, 5, 6]);
});

test("equal export rows stay apart", () => {
  const twins = trackRows(undefined, "hero", [png, png, pdf]);
  const [a, b] = trackRows(twins, "hero", [png, pdf]).keys;
  expect(new Set([a, b]).size).toBe(2);
  expect(b).toBe(2);
});
