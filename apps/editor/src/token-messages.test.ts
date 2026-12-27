import { describe, expect, it } from "vitest";
import { pasteMessage, pasteOverMessage } from "./token-messages.ts";

describe("token paste messages", () => {
  it("counts what a paste added, renamed and skipped", () => {
    expect(pasteMessage({ added: 1, renamed: 0, skipped: 0 })).toBe("Pasted 1 token");
    expect(pasteMessage({ added: 3, renamed: 2, skipped: 1 })).toBe(
      "Pasted 3 tokens · 2 renamed · 1 skipped: unknown font",
    );
  });

  it("says why pasting over skipped tokens", () => {
    const none = { alias: 0, type: 0, value: 0 };
    expect(pasteOverMessage({ updated: 0, skipped: 0, reasons: none })).toBe(
      "Selected tokens already match.",
    );
    expect(pasteOverMessage({ updated: 2, skipped: 0, reasons: none })).toBe("Updated 2 tokens");
    expect(pasteOverMessage({ updated: 0, skipped: 1, reasons: { ...none, alias: 1 } })).toBe(
      "Nothing changed · 1 skipped: 1 linked to another token",
    );
    expect(
      pasteOverMessage({ updated: 1, skipped: 6, reasons: { alias: 1, type: 2, value: 3 } }),
    ).toBe(
      "Updated 1 token · 6 skipped: 1 linked to another token, 2 of another type, 3 without a pasted value",
    );
  });
});
