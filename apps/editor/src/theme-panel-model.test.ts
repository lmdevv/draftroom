import { describe, expect, it } from "vitest";
import {
  ColorTokenId,
  fromSheet,
  ThemeTokenId,
  type ColorToken,
  type DesignFile,
  type ThemeToken,
} from "@draftroom/core";
import {
  buildTokenEntries,
  buildVisibleRows,
  canMoveSelection,
  formatTokenCountLabel,
  selectRange,
  visibleRowWindow,
} from "./theme-panel-model.ts";

function makeThousandTokensDoc(): DesignFile {
  const colors: ColorToken[] = [];
  const typed: ThemeToken[] = [];

  for (let i = 0; i < 500; i += 1) {
    const hex = "#" + i.toString(16).padStart(6, "0");
    colors.push({
      id: ColorTokenId.make("c-" + String(i)),
      name: "color-" + String(i),
      value: hex,
    });
  }

  for (let i = 0; i < 500; i += 1) {
    typed.push({
      id: ThemeTokenId.make("s-" + String(i)),
      kind: "spacing",
      name: "space-" + String(i),
      value: i * 2,
    });
  }

  return {
    ...fromSheet({ version: 1, name: "Large", layers: [] }),
    colorTokens: colors,
    themeTokens: typed,
  };
}

describe("theme panel model", () => {
  it("formats token counts like Paper", () => {
    expect(formatTokenCountLabel(0)).toBe("No tokens");
    expect(formatTokenCountLabel(1)).toBe("1 token");
    expect(formatTokenCountLabel(84)).toBe("84 tokens");
  });

  it("folds groups when idle, auto-expands matches when searching, and hides values on color rows", () => {
    const doc: DesignFile = {
      ...fromSheet({ version: 1, name: "Fold", layers: [] }),
      colorTokens: [{ id: ColorTokenId.make("blue"), name: "blue-500", value: "#3b82f6" }],
      themeTokens: [{ id: ThemeTokenId.make("rad"), kind: "radius", name: "md", value: 8 }],
    };

    const entries = buildTokenEntries(doc, undefined);
    expect(entries[0]?.displayValue).toBe("");
    expect(entries[1]?.displayValue).toBe("8 px");

    const folded = buildVisibleRows(entries, "", new Set(["color"]));
    expect(folded.rows.map((r) => r.key)).toEqual(["group:color", "group:radius", "theme:rad"]);
    expect(folded.visibleTokenKeys).toEqual(["theme:rad"]);

    // Searching auto-expands folded groups containing matches
    const searched = buildVisibleRows(entries, "blue", new Set(["color"]));
    expect(searched.matchCount).toBe(1);
    expect(searched.rows.map((r) => r.key)).toEqual(["group:color", "color:blue"]);
  });

  it("computes range selections and move availability accurately", () => {
    const doc: DesignFile = {
      ...fromSheet({ version: 1, name: "Move", layers: [] }),
      colorTokens: [
        { id: ColorTokenId.make("a"), name: "a", value: "#111111" },
        { id: ColorTokenId.make("b"), name: "b", value: "#222222" },
        { id: ColorTokenId.make("c"), name: "c", value: "#333333" },
      ],
    };

    const entries = buildTokenEntries(doc, undefined);
    const keys = entries.map((e) => e.key);
    expect([...selectRange(keys, "color:c", "color:a")]).toEqual(["color:a", "color:b", "color:c"]);

    expect(canMoveSelection(entries, new Set(["color:a"]), "up")).toBe(false);
    expect(canMoveSelection(entries, new Set(["color:a"]), "first")).toBe(false);
    expect(canMoveSelection(entries, new Set(["color:a"]), "down")).toBe(true);
    expect(canMoveSelection(entries, new Set(["color:c"]), "down")).toBe(false);
    expect(canMoveSelection(entries, new Set(["color:c"]), "last")).toBe(false);
    expect(canMoveSelection(entries, new Set(["color:c"]), "up")).toBe(true);
    expect(canMoveSelection(entries, new Set(["color:a", "color:b"]), "first")).toBe(false);
    expect(canMoveSelection(entries, new Set(["color:a", "color:c"]), "first")).toBe(true);
  });

  it("handles 1,000 tokens with fast search and bounded virtualized window", () => {
    const doc = makeThousandTokensDoc();
    const entries = buildTokenEntries(doc, undefined);
    expect(entries.length).toBe(1000);

    const start = performance.now();
    const all = buildVisibleRows(entries, "", new Set());
    const hit = buildVisibleRows(entries, "space-499", new Set());
    const elapsed = performance.now() - start;

    expect(all.rows.length).toBe(1002);
    expect(hit.matchCount).toBe(1);
    expect(elapsed).toBeLessThan(100);

    const window = visibleRowWindow(all.rows.length, 5600, 420);
    expect(window.end - window.start).toBeLessThan(50);
  });
});
