import { assert, it } from "vitest";
import { neighbor } from "./neighbor.ts";

it("steps through items and wraps at both ends", () => {
  const items = ["a", "b", "c"];
  assert.strictEqual(neighbor(items, "a", 1), "b");
  assert.strictEqual(neighbor(items, "c", 1), "a");
  assert.strictEqual(neighbor(items, "a", -1), "c");
  assert.strictEqual(neighbor(items, undefined, 1), "a");
  assert.strictEqual(neighbor(items, undefined, -1), "c");
  assert.isUndefined(neighbor([], undefined, 1));
});
