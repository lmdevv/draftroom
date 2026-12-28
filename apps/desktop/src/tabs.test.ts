import { describe, expect, it } from "vitest";
import {
  adjacentTabId,
  ipcShortcutToAction,
  matchShellShortcut,
  nextActiveTabAfterClose,
  pushClosedTab,
  reorderTabIds,
  tabIdForDigit,
  targetTabIdsForClose,
} from "./tabs.ts";

describe("tab ordering and closing logic", () => {
  const ids = ["a", "b", "c", "d"];

  it("reorders tabs forward, backward, and clamps out-of-range targets", () => {
    expect(reorderTabIds(ids, "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(reorderTabIds(ids, "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(reorderTabIds(ids, "b", 99)).toEqual(["a", "c", "d", "b"]);
    expect(reorderTabIds(ids, "b", -5)).toEqual(["b", "a", "c", "d"]);
    expect(reorderTabIds(ids, "missing", 1)).toEqual(ids);
  });

  it("navigates adjacent tabs with wrap-around and selects digits with 9 always targeting the last tab", () => {
    expect(adjacentTabId(ids, "a", 1)).toBe("b");
    expect(adjacentTabId(ids, "d", 1)).toBe("a");
    expect(adjacentTabId(ids, "a", -1)).toBe("d");
    expect(adjacentTabId(ids, "c", -1)).toBe("b");
    expect(adjacentTabId([], "a", 1)).toBeUndefined();

    expect(tabIdForDigit(ids, 1)).toBe("a");
    expect(tabIdForDigit(ids, 2)).toBe("b");
    expect(tabIdForDigit(ids, 8)).toBeUndefined();
    expect(tabIdForDigit(ids, 9)).toBe("d");
    expect(tabIdForDigit([], 9)).toBeUndefined();
  });

  it("selects exact close targets for single, others, and right scopes", () => {
    expect(targetTabIdsForClose(ids, "b", "single")).toEqual(["b"]);
    expect(targetTabIdsForClose(ids, "b", "others")).toEqual(["a", "c", "d"]);
    expect(targetTabIdsForClose(ids, "b", "right")).toEqual(["c", "d"]);
    expect(targetTabIdsForClose(ids, "d", "right")).toEqual([]);
  });

  it("picks the nearest surviving tab when closing active or background tabs", () => {
    expect(nextActiveTabAfterClose(ids, new Set(["b"]), "b")).toBe("c");
    expect(nextActiveTabAfterClose(ids, new Set(["d"]), "d")).toBe("c");
    expect(nextActiveTabAfterClose(ids, new Set(["b"]), "a")).toBe("a");
    expect(nextActiveTabAfterClose(ids, new Set(ids), "a")).toBeUndefined();
  });

  it("caps the closed-tab stack at its limit", () => {
    let stack: readonly { readonly title: string; readonly path: string }[] = [];

    for (let index = 0; index < 25; index++) {
      stack = pushClosedTab(stack, { title: "Tab " + String(index), path: "" }, 20);
    }

    expect(stack).toHaveLength(20);
    expect(stack[0]?.title).toBe("Tab 5");
    expect(stack.at(-1)?.title).toBe("Tab 24");
  });
});

describe("matchShellShortcut", () => {
  const base = {
    type: "keyDown",
    key: "",
    code: "",
    control: false,
    meta: false,
    shift: false,
    alt: false,
  };

  it("matches all required shortcuts on Linux and macOS", () => {
    expect(matchShellShortcut({ ...base, control: true, key: "n", code: "KeyN" }, "linux")).toEqual(
      { kind: "new-file" },
    );
    expect(matchShellShortcut({ ...base, meta: true, key: "n", code: "KeyN" }, "darwin")).toEqual({
      kind: "new-file",
    });
    expect(matchShellShortcut({ ...base, control: true, key: "t", code: "KeyT" }, "linux")).toEqual(
      { kind: "new-tab" },
    );
    expect(matchShellShortcut({ ...base, control: true, key: "w", code: "KeyW" }, "linux")).toEqual(
      { kind: "close-tab" },
    );
    expect(
      matchShellShortcut({ ...base, control: true, shift: true, key: "T", code: "KeyT" }, "linux"),
    ).toEqual({ kind: "reopen-closed-tab" });
    expect(
      matchShellShortcut({ ...base, control: true, key: "Tab", code: "Tab" }, "darwin"),
    ).toEqual({ kind: "next-tab" });
    expect(
      matchShellShortcut(
        { ...base, control: true, shift: true, key: "Tab", code: "Tab" },
        "darwin",
      ),
    ).toEqual({ kind: "previous-tab" });
    expect(
      matchShellShortcut(
        { ...base, meta: true, alt: true, key: "ArrowRight", code: "ArrowRight" },
        "darwin",
      ),
    ).toEqual({ kind: "next-tab" });
    expect(
      matchShellShortcut(
        { ...base, control: true, alt: true, key: "ArrowLeft", code: "ArrowLeft" },
        "linux",
      ),
    ).toEqual({ kind: "previous-tab" });
    expect(
      matchShellShortcut({ ...base, control: true, key: "9", code: "Digit9" }, "linux"),
    ).toEqual({ kind: "select-tab-digit", digit: 9 });
    expect(
      matchShellShortcut({ ...base, control: true, shift: true, key: "N", code: "KeyN" }, "linux"),
    ).toEqual({ kind: "new-window" });
    expect(
      matchShellShortcut({ ...base, control: true, shift: true, key: "W", code: "KeyW" }, "linux"),
    ).toEqual({ kind: "close-window" });
    expect(
      matchShellShortcut({ ...base, control: true, shift: true, key: "D", code: "KeyD" }, "linux"),
    ).toEqual({ kind: "dashboard" });
    expect(matchShellShortcut({ ...base, control: true, key: "l", code: "KeyL" }, "linux")).toEqual(
      { kind: "copy-link" },
    );
    expect(matchShellShortcut({ ...base, meta: true, key: "l", code: "KeyL" }, "darwin")).toEqual({
      kind: "copy-link",
    });
    expect(
      matchShellShortcut({ ...base, control: true, shift: true, key: "L", code: "KeyL" }, "linux"),
    ).toBeUndefined();
    expect(
      matchShellShortcut({ ...base, control: true, alt: true, key: "l", code: "KeyL" }, "linux"),
    ).toBeUndefined();
    expect(matchShellShortcut({ ...base, control: true, key: "r", code: "KeyR" }, "linux")).toEqual(
      { kind: "reload-or-rename" },
    );
    expect(
      matchShellShortcut({ ...base, control: true, shift: true, key: "R", code: "KeyR" }, "linux"),
    ).toEqual({ kind: "force-reload-or-paste-replace" });
    expect(
      matchShellShortcut(
        { ...base, type: "keyUp", control: true, key: "t", code: "KeyT" },
        "linux",
      ),
    ).toBeUndefined();
  });

  it("normalizes every IPC shortcut into the shared ShellShortcutAction union", () => {
    expect(ipcShortcutToAction("new-window")).toEqual({ kind: "new-window" });
    expect(ipcShortcutToAction("reload")).toEqual({ kind: "reload-or-rename" });
    expect(ipcShortcutToAction("force-reload")).toEqual({
      kind: "force-reload-or-paste-replace",
    });
    expect(ipcShortcutToAction("tab-9")).toEqual({ kind: "select-tab-digit", digit: 9 });
    expect(ipcShortcutToAction("reopen-closed-tab")).toEqual({ kind: "reopen-closed-tab" });
    expect(ipcShortcutToAction("copy-link")).toEqual({ kind: "copy-link" });
  });
});
