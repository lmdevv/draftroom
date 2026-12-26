import { assert, describe, it } from "vitest";
import { changeInterface, type InterfaceMode } from "./interface-mode.ts";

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
