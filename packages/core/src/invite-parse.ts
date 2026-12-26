import { Option, Schema } from "effect";
import { EmailAddress } from "./collab-schema.ts";

const decodeEmailAddress = Schema.decodeUnknownOption(EmailAddress);

/** Validated recipient parsed from single or bulk invitation text. */
export interface ParsedInviteRecipient {
  readonly email: EmailAddress;
  readonly displayName?: string;
  readonly raw: string;
}

/** Reason a valid email address was flagged as a duplicate before sending. */
export type InviteDuplicateReason = "duplicate_in_batch" | "already_member" | "already_invited";

/** Duplicate address detected in pasted invite text or against existing team state. */
export interface DuplicateInviteEntry {
  readonly email: EmailAddress;
  readonly raw: string;
  readonly reason: InviteDuplicateReason;
}

/** Malformed entry detected in pasted invite text. */
export interface MalformedInviteEntry {
  readonly raw: string;
  readonly reason: string;
}

/** Structured preview produced by parsing pasted single or bulk invitation text. */
export interface BulkInviteParseResult {
  readonly valid: readonly ParsedInviteRecipient[];
  readonly duplicates: readonly DuplicateInviteEntry[];
  readonly malformed: readonly MalformedInviteEntry[];
}

/** Existing team emails and pending invitation emails used to classify duplicates before sending. */
export interface ExistingInviteContext {
  readonly memberEmails?: ReadonlySet<string>;
  readonly pendingInviteEmails?: ReadonlySet<string>;
}

/** Parse and normalize an email address to lowercase, or return `null` when invalid. */
export function parseEmailAddress(raw: string): EmailAddress | null {
  const trimmed = raw.trim().toLowerCase();

  if (trimmed.length === 0 || trimmed.length > 254) return null;

  const atIndex = trimmed.indexOf("@");

  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf("@")) return null;

  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);

  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return null;
  }

  if (
    domain.length > 253 ||
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    domain.includes("..")
  ) {
    return null;
  }

  const labels = domain.split(".");

  if (labels.length < 2) return null;

  for (const label of labels) {
    if (label.length === 0 || label.length > 63 || label.startsWith("-") || label.endsWith("-")) {
      return null;
    }
  }

  const tld = labels.at(-1) ?? "";

  if (tld.length < 2 || !/^[a-z]{2,}$/.test(tld)) return null;

  const decoded = decodeEmailAddress(trimmed);

  return Option.isSome(decoded) ? decoded.value : null;
}

/** Derive a friendly fallback display name from a normalized email address. */
export function defaultDisplayNameFromEmail(email: EmailAddress): string {
  const local = email.slice(0, email.indexOf("@"));

  const words = local
    .split(/[._+-]+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0)
    .map((word) => (word[0]?.toUpperCase() ?? "") + word.slice(1));

  const joined = words.join(" ").slice(0, 80);

  return joined.length > 0 ? joined : "Teammate";
}

function splitTokens(input: string): string[] {
  const rawTokens: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? "";

    if (ch === "\n" || ch === "\r") {
      inQuotes = false;
      const trimmed = current.trim();

      if (trimmed.length > 0) rawTokens.push(trimmed);
      current = "";
      continue;
    }

    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }

    if (!inQuotes && (ch === "," || ch === ";")) {
      const trimmed = current.trim();

      if (trimmed.length > 0) rawTokens.push(trimmed);
      current = "";
      continue;
    }

    current += ch;
  }

  const tail = current.trim();

  if (tail.length > 0) rawTokens.push(tail);

  // If a token has no angle brackets or quotes and consists purely of multiple whitespace-separated
  // email-like parts (each containing "@"), split them into separate entries.
  const expanded: string[] = [];

  for (const token of rawTokens) {
    if (!token.includes("<") && !token.includes(">") && !token.includes('"')) {
      const parts = token.split(/\s+/).filter((part) => part.length > 0);

      if (parts.length > 1 && parts.every((part) => part.includes("@"))) {
        for (const part of parts) expanded.push(part);
        continue;
      }
    }

    expanded.push(token);
  }

  return expanded;
}

function unquoteDisplayName(raw: string): string | undefined {
  let trimmed = raw.trim();

  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    trimmed = trimmed.slice(1, -1).replace(/\\"/g, '"').trim();
  }

  if (trimmed.length === 0) return undefined;

  return trimmed.slice(0, 80);
}

type SingleEntryOutcome =
  | { readonly ok: true; readonly email: EmailAddress; readonly displayName?: string }
  | { readonly ok: false; readonly reason: string };

function parseSingleEntry(raw: string): SingleEntryOutcome {
  const ltIndex = raw.indexOf("<");
  const gtIndex = raw.indexOf(">");

  if (ltIndex !== -1 || gtIndex !== -1) {
    if (ltIndex === -1 || gtIndex === -1 || gtIndex < ltIndex) {
      return { ok: false, reason: "Unmatched angle brackets" };
    }

    if (raw.indexOf("<", ltIndex + 1) !== -1 || raw.indexOf(">", gtIndex + 1) !== -1) {
      return { ok: false, reason: "Multiple angle-bracket sections" };
    }

    const trailing = raw.slice(gtIndex + 1).trim();

    if (trailing.length > 0) {
      return { ok: false, reason: "Unexpected text after closing '>'" };
    }

    const inside = raw.slice(ltIndex + 1, gtIndex).trim();
    const email = parseEmailAddress(inside);

    if (email === null) {
      return { ok: false, reason: "Invalid email address inside brackets" };
    }

    const displayName = unquoteDisplayName(raw.slice(0, ltIndex));

    return displayName === undefined ? { ok: true, email } : { ok: true, email, displayName };
  }

  const email = parseEmailAddress(raw);

  if (email === null) {
    return { ok: false, reason: "Not a valid email address" };
  }

  return { ok: true, email };
}

/**
 * Parse pasted invitation text supporting commas, semicolons, newlines, and `Name <address>`
 * forms. Classifies unique valid recipients, duplicates (within the batch or against existing
 * team members/invitations), and malformed entries without throwing.
 */
export function parseBulkInviteText(
  input: string,
  existing?: ExistingInviteContext,
): BulkInviteParseResult {
  const tokens = splitTokens(input);
  const valid: ParsedInviteRecipient[] = [];
  const duplicates: DuplicateInviteEntry[] = [];
  const malformed: MalformedInviteEntry[] = [];
  const seen = new Set<string>();

  const normalizedMembers = new Set<string>();

  if (existing?.memberEmails !== undefined) {
    for (const email of existing.memberEmails) normalizedMembers.add(email.trim().toLowerCase());
  }

  const normalizedPending = new Set<string>();

  if (existing?.pendingInviteEmails !== undefined) {
    for (const email of existing.pendingInviteEmails) {
      normalizedPending.add(email.trim().toLowerCase());
    }
  }

  for (const raw of tokens) {
    const parsed = parseSingleEntry(raw);

    if (!parsed.ok) {
      malformed.push({ raw, reason: parsed.reason });
      continue;
    }

    if (seen.has(parsed.email)) {
      duplicates.push({ email: parsed.email, raw, reason: "duplicate_in_batch" });
      continue;
    }

    seen.add(parsed.email);

    if (normalizedMembers.has(parsed.email)) {
      duplicates.push({ email: parsed.email, raw, reason: "already_member" });
      continue;
    }

    if (normalizedPending.has(parsed.email)) {
      duplicates.push({ email: parsed.email, raw, reason: "already_invited" });
      continue;
    }

    valid.push(
      parsed.displayName === undefined
        ? { email: parsed.email, raw }
        : { email: parsed.email, displayName: parsed.displayName, raw },
    );
  }

  return { valid, duplicates, malformed };
}

/** True when pasted invite text contains delimiters indicating multiple recipients. */
export function isMultipleInviteInput(input: string): boolean {
  return splitTokens(input).length > 1;
}
