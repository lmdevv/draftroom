import { assert, describe, it } from "vitest";
import { changeInterface, interfaceShortcut, type InterfaceMode } from "./interface-mode.ts";

type Modifiers = {
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
};

function shortcut(code: string, mods: Modifiers = {}) {
  return interfaceShortcut({
    code,
    ctrlKey: mods.ctrlKey ?? false,
    metaKey: mods.metaKey ?? false,
    altKey: mods.altKey ?? false,
    shiftKey: mods.shiftKey ?? false,
  });
}

describe("interfaceShortcut", () => {
  it("matches hide for Ctrl or Meta + Period without Shift or Alt", () => {
    assert.strictEqual(shortcut("Period", { ctrlKey: true }), "hide");
    assert.strictEqual(shortcut("Period", { metaKey: true }), "hide");
    assert.strictEqual(shortcut("Period", { ctrlKey: true, metaKey: true }), "hide");
  });

  it("matches minimize for Shift + Period or Shift + Backslash without command modifiers", () => {
    assert.strictEqual(shortcut("Period", { shiftKey: true }), "minimize");
    assert.strictEqual(shortcut("Backslash", { shiftKey: true }), "minimize");
  });

  it("ignores typography modifier collisions on Period", () => {
    assert.isUndefined(shortcut("Period", { ctrlKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Period", { metaKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Period", { ctrlKey: true, altKey: true }));
    assert.isUndefined(shortcut("Period", { metaKey: true, altKey: true }));
    assert.isUndefined(shortcut("Period", { altKey: true }));
    assert.isUndefined(shortcut("Period", { altKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Period", { metaKey: true, altKey: true, shiftKey: true }));
  });

  it("ignores Alt combos, command Backslash combos, bare keys and unrelated codes", () => {
    assert.isUndefined(shortcut("Backslash", { altKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Backslash", { ctrlKey: true }));
    assert.isUndefined(shortcut("Backslash", { metaKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Period"));
    assert.isUndefined(shortcut("Backslash"));
    assert.isUndefined(shortcut("Comma", { metaKey: true }));
    assert.isUndefined(shortcut("Comma", { shiftKey: true }));
    assert.isUndefined(shortcut("KeyB", { metaKey: true }));
  });
});

describe("changeInterface", () => {
  it("hides and restores the previous visible mode", () => {
    const hiddenFromFull: InterfaceMode = changeInterface("full", "hide");
    assert.deepEqual(hiddenFromFull, { hiddenFrom: "full" });
    assert.strictEqual(changeInterface(hiddenFromFull, "hide"), "full");

    const hiddenFromMinimal: InterfaceMode = changeInterface("minimal", "hide");
    assert.deepEqual(hiddenFromMinimal, { hiddenFrom: "minimal" });
    assert.strictEqual(changeInterface(hiddenFromMinimal, "hide"), "minimal");
  });

  it("toggles between full and minimal and always enters minimal from hidden", () => {
    assert.strictEqual(changeInterface("full", "minimize"), "minimal");
    assert.strictEqual(changeInterface("minimal", "minimize"), "full");
    assert.strictEqual(changeInterface({ hiddenFrom: "full" }, "minimize"), "minimal");
    assert.strictEqual(changeInterface({ hiddenFrom: "minimal" }, "minimize"), "minimal");
  });
});
