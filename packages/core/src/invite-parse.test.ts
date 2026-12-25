import { describe, expect, it } from "vitest";
import {
  defaultDisplayNameFromEmail,
  isMultipleInviteInput,
  parseBulkInviteText,
  parseEmailAddress,
} from "./invite-parse.ts";

describe("invite-parse", () => {
  it("parses commas, semicolons, newlines, and Name <address> forms including quoted names", () => {
    const input = [
      "Alice Example <alice@example.test>, bob@example.com; Carol <CAROL@example.test>",
      '"Doe, Jane" <jane.doe@example.test>',
      "<dave@example.com>",
    ].join("\n");

    const result = parseBulkInviteText(input);

    expect(result.malformed).toEqual([]);
    expect(result.duplicates).toEqual([]);
    expect(result.valid).toEqual([
      {
        email: "alice@example.test",
        displayName: "Alice Example",
        raw: "Alice Example <alice@example.test>",
      },
      {
        email: "bob@example.com",
        raw: "bob@example.com",
      },
      {
        email: "carol@example.test",
        displayName: "Carol",
        raw: "Carol <CAROL@example.test>",
      },
      {
        email: "jane.doe@example.test",
        displayName: "Doe, Jane",
        raw: '"Doe, Jane" <jane.doe@example.test>',
      },
      {
        email: "dave@example.com",
        raw: "<dave@example.com>",
      },
    ]);
  });

  it("classifies in-batch duplicates, existing members, pending invites, and malformed entries", () => {
    const input = [
      "alice@example.test",
      "ALICE@example.test",
      "Existing Member <member@example.test>",
      "pending@example.com",
      "not-an-email",
      "Broken <missing-close@example.test",
      "Trailing <ok@example.test> junk",
      "bad@localhost",
      "valid.new@example.com",
    ].join(", ");

    const result = parseBulkInviteText(input, {
      memberEmails: new Set(["MEMBER@example.test"]),
      pendingInviteEmails: new Set(["pending@example.com"]),
    });

    expect(result.valid.map((entry) => entry.email)).toEqual([
      "alice@example.test",
      "valid.new@example.com",
    ]);

    expect(result.duplicates).toEqual([
      { email: "alice@example.test", raw: "ALICE@example.test", reason: "duplicate_in_batch" },
      {
        email: "member@example.test",
        raw: "Existing Member <member@example.test>",
        reason: "already_member",
      },
      { email: "pending@example.com", raw: "pending@example.com", reason: "already_invited" },
    ]);

    expect(result.malformed.map((entry) => entry.raw)).toEqual([
      "not-an-email",
      "Broken <missing-close@example.test",
      "Trailing <ok@example.test> junk",
      "bad@localhost",
    ]);
  });

  it("splits whitespace-separated bare addresses while keeping multi-word garbage intact", () => {
    const result = parseBulkInviteText("one@example.test two@example.com\njust some words");

    expect(result.valid.map((entry) => entry.email)).toEqual([
      "one@example.test",
      "two@example.com",
    ]);
    expect(result.malformed).toEqual([
      { raw: "just some words", reason: "Not a valid email address" },
    ]);
  });

  it("derives readable fallback display names and detects multi-recipient pastes", () => {
    const email = parseEmailAddress("  Jane.Doe+design@Example.TEST  ");

    expect(email).toBe("jane.doe+design@example.test");

    if (email !== null) {
      expect(defaultDisplayNameFromEmail(email)).toBe("Jane Doe Design");
    }

    expect(isMultipleInviteInput("solo@example.test")).toBe(false);
    expect(isMultipleInviteInput('"Doe, Jane" <jane@example.test>')).toBe(false);
    expect(isMultipleInviteInput("a@example.test, b@example.test")).toBe(true);
    expect(isMultipleInviteInput("a@example.test\nb@example.test")).toBe(true);
  });
});
