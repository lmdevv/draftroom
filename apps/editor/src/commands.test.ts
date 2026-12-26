import { describe, expect, test } from "vitest";
import {
  ariaShortcuts,
  commands,
  listedShortcuts,
  matchCommand,
  searchShortcuts,
  shortcutLabel,
  type CommandId,
} from "./commands.ts";

type Press = Parameters<typeof matchCommand>[0];

function press(code: string, held: Partial<Press> = {}): Press {
  return {
    code,
    key: held.key ?? (code.startsWith("Key") ? code.slice(3).toLowerCase() : code),
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    ...held,
  };
}

function command(event: Press, unavailable: readonly CommandId[] = []) {
  return matchCommand(event, ({ id }) => !unavailable.includes(id))?.command.id;
}

const ctrlKey = { ctrlKey: true };

const metaKey = { metaKey: true };

const altKey = { altKey: true };

const shiftKey = { shiftKey: true };

describe("matchCommand", () => {
  test("matches the exact modifiers", () => {
    expect(command(press("KeyN"))).toBe("next-artboard");
    expect(command(press("KeyN", shiftKey))).toBe("previous-artboard");
    expect(command(press("KeyN", ctrlKey))).toBeUndefined();
    expect(command(press("KeyC"))).toBe("tool-comment");
    expect(command(press("KeyC", shiftKey))).toBe("show-comments");
    expect(command(press("KeyP", altKey))).toBe("toggle-absolute");
    expect(command(press("KeyP"))).toBe("tool-pen");
  });

  test("accepts Control and Command", () => {
    for (const held of [ctrlKey, metaKey]) {
      expect(command(press("KeyI", { ...held, ...shiftKey }))).toBe("create-image");
      expect(command(press("KeyJ", { ...held, ...shiftKey }))).toBe("create-vector");
      expect(command(press("KeyG", { ...held, ...altKey }))).toBe("frame-selection");
      expect(command(press("KeyK", { ...held, ...altKey }))).toBe("create-component");
      expect(command(press("KeyB", { ...held, ...altKey }))).toBe("detach-instance");
      expect(command(press("KeyE", { ...held, ...shiftKey }))).toBe("export");
      expect(command(press("KeyR", { ...held, ...altKey }))).toBe("export-video");
    }
  });

  test("finds physical keys when Option types another character", () => {
    expect(command(press("KeyP", { ...altKey, key: "π" }))).toBe("toggle-absolute");
    expect(command(press("KeyC", { ...altKey, key: "ç" }))).toBe("clip-content");
    expect(command(press("Digit2", { ...altKey, key: "™" }))).toBe("tab-components");
  });

  test("hides and minimizes without taking text shortcuts", () => {
    for (const held of [{}, ctrlKey, metaKey, { ...ctrlKey, ...metaKey }])
      expect(command(press("Period", { ...held, key: "." }))).toBe("hide-interface");

    expect(command(press("Period", { ...shiftKey, key: ">" }))).toBe("minimize-interface");
    expect(command(press("Backslash", { ...shiftKey, key: "|" }))).toBe("minimize-interface");

    for (const held of [
      { ...ctrlKey, ...shiftKey },
      { ...metaKey, ...shiftKey },
      { ...ctrlKey, ...altKey },
      { ...metaKey, ...altKey },
      altKey,
      { ...altKey, ...shiftKey },
      { ...metaKey, ...altKey, ...shiftKey },
    ])
      expect(command(press("Period", held))).toBeUndefined();

    for (const held of [
      { ...altKey, ...shiftKey },
      { ...ctrlKey, ...shiftKey },
      { ...metaKey, ...shiftKey },
    ])
      expect(command(press("Backslash", held))).toBeUndefined();

    for (const held of [{}, ctrlKey, altKey, { ...ctrlKey, ...shiftKey }])
      expect(command(press("Comma", { ...held, key: "," }))).toBeUndefined();

    expect(command(press("KeyB", metaKey))).toBeUndefined();
  });

  test("tells Control from Command where they differ", () => {
    expect(command(press("KeyV", { ...ctrlKey, ...altKey }))).toBe("distribute-vertical");
    expect(command(press("KeyV", { ...metaKey, ...altKey }))).toBe("paste-styles");
    expect(command(press("KeyV", { ...metaKey, ...ctrlKey, ...altKey }))).toBeUndefined();
  });

  test("reads only the character that AltGr types", () => {
    const altGraph = { getModifierState: (key: string) => key === "AltGraph" };

    for (const held of [{}, { ...ctrlKey, ...altKey }]) {
      expect(command(press("KeyC", { ...held, ...altGraph, key: "©" }))).toBeUndefined();
      expect(command(press("KeyV", { ...held, ...altGraph, key: "“" }))).toBeUndefined();
      expect(command(press("Digit8", { ...held, ...altGraph, key: "[" }))).toBe("send-back");
    }
  });

  test("keeps the browser away from chords that say so", () => {
    const save = press("KeyD", ctrlKey);
    expect(matchCommand(save, () => false)).toMatchObject({ available: false });

    const reload = press("KeyR", ctrlKey);
    expect(matchCommand(reload, () => false)).toBeUndefined();
    expect(matchCommand(reload, () => false, true)).toMatchObject({
      command: { id: "rename" },
      available: false,
    });
  });
});

test("every command has one id, and no two compete for a chord", () => {
  const ids = listedShortcuts.map((item) => item.id);
  expect(new Set(ids).size).toBe(ids.length);

  const chords = commands.flatMap((item): readonly string[] => item.keys);
  expect(chords.filter((chord, index) => chords.indexOf(chord) !== index)).toEqual([]);
});

test("writes shortcuts the way each platform does", () => {
  const exporting = { keys: ["Mod+Shift+KeyE"] };
  expect(shortcutLabel(exporting, true)).toBe("⇧⌘E");
  expect(shortcutLabel(exporting, false)).toBe("Ctrl+Shift+E");
  expect(ariaShortcuts(exporting)).toBe("Control+Shift+E Meta+Shift+E");
  expect(shortcutLabel({ keys: ["Shift+Quote"] }, false)).toBe("Shift+'");
  expect(shortcutLabel({ keys: [] }, false)).toBeUndefined();
});

function find(query: string, mac = false) {
  return searchShortcuts(listedShortcuts, query, mac).map((item) => item.id);
}

test("search looks at names, groups and spoken keys", () => {
  expect(find("  ")).toHaveLength(listedShortcuts.length);
  expect(find("clip content")).toEqual(["clip-content"]);
  expect(find("command shift e", true)).toContain("export");
  expect(find("alignment left")).toEqual(["align-left"]);
  expect(find("nonsense")).toEqual([]);
});
