import { assert, describe, it } from "vitest";
import { numericShortcut, opacityValue } from "./numeric-shortcuts.ts";

type Modifiers = {
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
};

function shortcut(code: string, key: string, mods: Modifiers = {}) {
  return numericShortcut({
    code,
    key,
    altKey: mods.altKey ?? false,
    shiftKey: mods.shiftKey ?? false,
    ctrlKey: mods.ctrlKey ?? false,
    metaKey: mods.metaKey ?? false,
  });
}

/** A plain digit while number keys are set to zoom. */
const read = (code: string) =>
  numericShortcut(
    { code, key: "", altKey: false, shiftKey: false, ctrlKey: false, metaKey: false },
    true,
  );

describe("numericShortcut", () => {
  it("lets plain digits zoom when they are set to, and then never sets an opacity", () => {
    assert.deepEqual(read("Digit0"), { kind: "zoom", target: "actual" });
    assert.deepEqual(read("Digit1"), { kind: "zoom", target: "page" });
    assert.deepEqual(read("Digit2"), { kind: "zoom", target: "selection" });
    assert.isUndefined(read("Digit3"));
    assert.isUndefined(read("Digit9"));
  });

  it("matches plain top-row digits for opacity on QWERTY and AZERTY layouts", () => {
    const azerty: ReadonlyArray<readonly [string, string, number]> = [
      ["Digit0", "à", 0],
      ["Digit1", "&", 1],
      ["Digit2", "é", 2],
      ["Digit3", '"', 3],
      ["Digit4", "'", 4],
      ["Digit5", "(", 5],
      ["Digit6", "-", 6],
      ["Digit7", "è", 7],
      ["Digit8", "_", 8],
      ["Digit9", "ç", 9],
    ];

    for (const [code, symbol, digit] of azerty) {
      assert.deepEqual(shortcut(code, String(digit)), { kind: "opacity", digit });
      assert.deepEqual(shortcut(code, symbol), { kind: "opacity", digit });
    }
  });

  it("matches Ctrl or Meta + 0 for actual zoom across layouts and numpads", () => {
    assert.deepEqual(shortcut("Digit0", "0", { ctrlKey: true }), {
      kind: "zoom",
      target: "actual",
    });
    assert.deepEqual(shortcut("Digit0", "0", { metaKey: true }), {
      kind: "zoom",
      target: "actual",
    });
    assert.deepEqual(shortcut("Digit0", "0", { ctrlKey: true, metaKey: true }), {
      kind: "zoom",
      target: "actual",
    });
    assert.deepEqual(shortcut("Digit0", "à", { ctrlKey: true }), {
      kind: "zoom",
      target: "actual",
    });
    assert.deepEqual(shortcut("Digit0", "à", { metaKey: true }), {
      kind: "zoom",
      target: "actual",
    });
    assert.deepEqual(shortcut("Numpad0", "0", { ctrlKey: true }), {
      kind: "zoom",
      target: "actual",
    });
    assert.deepEqual(shortcut("Numpad0", "0", { metaKey: true }), {
      kind: "zoom",
      target: "actual",
    });
  });

  it("matches Shift + 1 and Shift + 2 for page and selection zoom across layouts and numpads", () => {
    assert.deepEqual(shortcut("Digit1", "!", { shiftKey: true }), { kind: "zoom", target: "page" });
    assert.deepEqual(shortcut("Digit1", "1", { shiftKey: true }), { kind: "zoom", target: "page" });
    assert.deepEqual(shortcut("Numpad1", "1", { shiftKey: true }), {
      kind: "zoom",
      target: "page",
    });
    assert.deepEqual(shortcut("Numpad1", "End", { shiftKey: true }), {
      kind: "zoom",
      target: "page",
    });

    assert.deepEqual(shortcut("Digit2", "@", { shiftKey: true }), {
      kind: "zoom",
      target: "selection",
    });
    assert.deepEqual(shortcut("Digit2", "2", { shiftKey: true }), {
      kind: "zoom",
      target: "selection",
    });
    assert.deepEqual(shortcut("Numpad2", "2", { shiftKey: true }), {
      kind: "zoom",
      target: "selection",
    });
    assert.deepEqual(shortcut("Numpad2", "ArrowDown", { shiftKey: true }), {
      kind: "zoom",
      target: "selection",
    });
  });

  it("matches numpad digits when NumLock is on and ignores unshifted NumLock-off navigation", () => {
    for (let digit = 0; digit <= 9; digit++) {
      assert.deepEqual(shortcut(`Numpad${digit}`, String(digit)), { kind: "opacity", digit });
    }

    const navigation: ReadonlyArray<readonly [string, string]> = [
      ["Numpad0", "Insert"],
      ["Numpad1", "End"],
      ["Numpad2", "ArrowDown"],
      ["Numpad3", "PageDown"],
      ["Numpad4", "ArrowLeft"],
      ["Numpad5", "Clear"],
      ["Numpad5", "Unidentified"],
      ["Numpad6", "ArrowRight"],
      ["Numpad7", "Home"],
      ["Numpad8", "ArrowUp"],
      ["Numpad9", "PageUp"],
    ];

    for (const [code, key] of navigation) {
      assert.isUndefined(shortcut(code, key));
    }

    assert.isUndefined(shortcut("Numpad0", "Insert", { ctrlKey: true }));
    assert.isUndefined(shortcut("Numpad0", "Insert", { metaKey: true }));
    assert.isUndefined(shortcut("NumpadAdd", "+"));
    assert.isUndefined(shortcut("NumpadDecimal", "."));
  });

  it("falls back to ASCII digit event.key only when code is empty or Unidentified", () => {
    for (const code of ["", "Unidentified"]) {
      assert.deepEqual(shortcut(code, "5"), { kind: "opacity", digit: 5 });
      assert.deepEqual(shortcut(code, "0"), { kind: "opacity", digit: 0 });
      assert.deepEqual(shortcut(code, "0", { ctrlKey: true }), { kind: "zoom", target: "actual" });
      assert.deepEqual(shortcut(code, "0", { metaKey: true }), { kind: "zoom", target: "actual" });
      assert.deepEqual(shortcut(code, "1", { shiftKey: true }), { kind: "zoom", target: "page" });
      assert.deepEqual(shortcut(code, "2", { shiftKey: true }), {
        kind: "zoom",
        target: "selection",
      });

      assert.isUndefined(shortcut(code, "٥"));
      assert.isUndefined(shortcut(code, "５"));
      assert.isUndefined(shortcut(code, "!"));
      assert.isUndefined(shortcut(code, "10"));
      assert.isUndefined(shortcut(code, ""));
    }

    assert.isUndefined(shortcut("KeyA", "5"));
    assert.isUndefined(shortcut("BracketLeft", "0", { ctrlKey: true }));
  });

  it("matches Shift + 0 for actual size", () => {
    assert.deepEqual(shortcut("Digit0", ")", { shiftKey: true }), {
      kind: "zoom",
      target: "actual",
    });
  });

  it("rejects Alt and unsupported modified digit combinations", () => {
    assert.isUndefined(shortcut("Digit5", "5", { altKey: true }));
    assert.isUndefined(shortcut("Digit0", "0", { altKey: true, ctrlKey: true }));
    assert.isUndefined(shortcut("Digit0", "0", { altKey: true, metaKey: true }));
    assert.isUndefined(shortcut("Digit1", "1", { altKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Numpad1", "1", { altKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("", "5", { altKey: true }));

    assert.isUndefined(shortcut("Digit0", "0", { ctrlKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Digit0", "0", { metaKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Digit1", "1", { ctrlKey: true }));
    assert.isUndefined(shortcut("Digit2", "2", { metaKey: true }));
    assert.isUndefined(shortcut("Digit1", "1", { ctrlKey: true, shiftKey: true }));
    assert.isUndefined(shortcut("Digit2", "2", { metaKey: true, shiftKey: true }));

    assert.isUndefined(shortcut("Digit5", "%", { shiftKey: true }));
    assert.isUndefined(shortcut("Digit5", "5", { shiftKey: true }));
    assert.isUndefined(shortcut("Numpad3", "PageDown", { shiftKey: true }));
    assert.isUndefined(shortcut("Digit10", "1"));
    assert.isUndefined(shortcut("Numpad10", "1"));
  });
});

describe("opacityValue", () => {
  it("maps single digits to tens percentages with 0 as 100%", () => {
    assert.strictEqual(opacityValue(0, undefined), 1);
    assert.strictEqual(opacityValue(1, undefined), 0.1);
    assert.strictEqual(opacityValue(5, undefined), 0.5);
    assert.strictEqual(opacityValue(9, undefined), 0.9);
  });

  it("maps tens-and-ones pairs to exact two-digit percentages including 00 and 05", () => {
    assert.strictEqual(opacityValue(0, 0), 0);
    assert.strictEqual(opacityValue(5, 0), 0.05);
    assert.strictEqual(opacityValue(0, 1), 0.1);
    assert.strictEqual(opacityValue(2, 7), 0.72);
    assert.strictEqual(opacityValue(9, 9), 0.99);

    for (let tens = 0; tens <= 9; tens++) {
      for (let digit = 0; digit <= 9; digit++) {
        assert.strictEqual(opacityValue(digit, tens), (tens * 10 + digit) / 100);
      }
    }
  });
});
