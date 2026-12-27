import { assert, describe, it } from "vitest";
import { dropEdgeOf, dropIndex } from "./drag-order.ts";

describe("drag-order", () => {
  it("picks above or below near the edges and takes the target place near the middle", () => {
    assert.strictEqual(dropEdgeOf(2, 0, 0.2), "above");
    assert.strictEqual(dropEdgeOf(2, 0, 0.5), "above");
    assert.strictEqual(dropEdgeOf(2, 0, 0.8), "below");

    assert.strictEqual(dropEdgeOf(0, 2, 0.2), "above");
    assert.strictEqual(dropEdgeOf(0, 2, 0.5), "below");
    assert.strictEqual(dropEdgeOf(0, 2, 0.8), "below");
  });

  it("computes the resulting index after moving up, down, or to the same position", () => {
    assert.strictEqual(dropIndex(2, 0, "above"), 0);
    assert.strictEqual(dropIndex(2, 0, "below"), 1);
    assert.strictEqual(dropIndex(0, 2, "below"), 2);
    assert.strictEqual(dropIndex(0, 2, "above"), 1);

    // Dropping on an adjacent boundary that leaves the row in place returns `from`.
    assert.strictEqual(dropIndex(1, 0, "below"), 1);
    assert.strictEqual(dropIndex(1, 2, "above"), 1);
  });
});
