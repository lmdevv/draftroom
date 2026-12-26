import { assert, it } from "vitest";
import { editShortcut, neighbor, travelShortcut } from "./command-shortcuts.ts";

const none = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };

it("matches physical keys only with their exact modifiers", () => {
  assert.strictEqual(travelShortcut({ ...none, code: "KeyN" }), "next-artboard");
  assert.strictEqual(
    travelShortcut({ ...none, code: "KeyN", shiftKey: true }),
    "previous-artboard",
  );
  assert.isUndefined(travelShortcut({ ...none, code: "KeyN", ctrlKey: true }));
  assert.isUndefined(travelShortcut({ ...none, code: "KeyC" }));
  assert.strictEqual(editShortcut({ ...none, code: "KeyP", altKey: true }), "toggle-absolute");
  assert.isUndefined(editShortcut({ ...none, code: "KeyP" }));

  for (const command of [{ ctrlKey: true }, { metaKey: true }])
    assert.strictEqual(
      editShortcut({ ...none, ...command, altKey: true, code: "KeyK" }),
      "create-component",
    );
});

it("steps through items and wraps at both ends", () => {
  const items = ["a", "b", "c"];
  assert.strictEqual(neighbor(items, "a", 1), "b");
  assert.strictEqual(neighbor(items, "c", 1), "a");
  assert.strictEqual(neighbor(items, "a", -1), "c");
  assert.strictEqual(neighbor(items, undefined, 1), "a");
  assert.strictEqual(neighbor(items, undefined, -1), "c");
  assert.isUndefined(neighbor([], undefined, 1));
});
