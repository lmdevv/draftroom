import { SafeUrl } from "@draftroom/core";
import { Schema } from "effect";
import { isScriptUrl } from "./clean-css.ts";
import type { RepeatedText } from "./repeated-text.ts";

const trackingNames = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "yclid",
  "igshid",
  "ref_src",
  "ref_url",
  "_ga",
  "_gl",
  "_hsenc",
  "_hsmi",
]);

const secretNames =
  /auth|bearer|code$|cred|hash|hmac|invite|jwt|key$|login|magic|mail|nonce|^otp|^pass$|passw|phone|^pin$|pwd|reset|secret|session|^sid$|^sig$|signature|^state$|ticket|token|user|verif/i;

const identifier = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Whether one word mixes letters and digits the way generated keys do. */
function isRandomWord(word: string): boolean {
  if (word.length < 16) return false;
  const digits = word.replace(/\D/g, "").length;
  const letters = word.replace(/[^a-z]/gi, "").length;

  return digits >= 2 && letters >= 2;
}

/** Words of an address that a secret follows. */
const beforeSecret =
  /^(?:reset|reset-?password|password|recover|invite|invites|invitation|token|tokens|verify|verification|confirm|confirmation|activate|activation|magic|magic-?link|session|sessions|otp|auth|login|signin|sso|secret|unsubscribe|hooks|webhook|webhooks)$/i;

/** Words that a secret can follow, but often a usual word does. */
const maybeBeforeSecret = /^(?:key|keys|code|codes|join|share|shared|s|t|i|p|link|access)$/i;

/** Parameters that hold what a person looked for. */
const searchNames = /^(?:q|query|search|searchterm|keyword|keywords|term|text|find)$/i;

/** Letters, capitals and digits that change all the time, as in a short generated key. */
function isShortKey(word: string): boolean {
  if (word.length < 6 || !/\d/.test(word) || !/[a-z]/i.test(word)) return false;
  const changes = word.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g)?.length ?? 0;

  return changes / word.length >= 0.6;
}

/** A word after `code/` or `key/` that no one would write by hand. */
const isUnusualWord = (word: string) =>
  /\d/.test(word) || /[a-z][A-Z]/.test(word) || (word.length > 4 && !/[aeiouy]/i.test(word));

/** Whether a value looks like a key, a session or an address of a person instead of a word. */
function looksSecret(value: string): boolean {
  if (value.includes("@") || identifier.test(value)) return true;

  if (value.length >= 24 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value))
    return true;

  return value.split(/[^a-z0-9]+/i).some((word) => isRandomWord(word) || isShortKey(word));
}

/** Whether an id or a label is safe to use as the name of a layer. */
export function isPrivateName(name: string): boolean {
  return looksSecret(name) || name.replace(/\D/g, "").length >= 6;
}

/** Whether a path or a fragment holds a secret in one of its parts. */
function holdsSecret(path: string): boolean {
  const parts = path.split("/").filter((part) => part !== "");

  return parts.some((part, index) => {
    const before = parts[index - 1] ?? "";

    return (
      looksSecret(part) ||
      beforeSecret.test(before) ||
      (maybeBeforeSecret.test(before) && isUnusualWord(part))
    );
  });
}

function cleanParameters(parameters: URLSearchParams, isTyped: (text: string) => boolean): void {
  for (const name of new Set(parameters.keys())) {
    const lower = name.toLowerCase();

    if (
      lower.startsWith("utm_") ||
      trackingNames.has(lower) ||
      secretNames.test(lower) ||
      searchNames.test(lower) ||
      isTyped(name) ||
      parameters
        .getAll(name)
        // A name of one letter says nothing about its value. Only a page number is safe.
        .some(
          (value) =>
            looksSecret(value) ||
            isTyped(value) ||
            (lower.length === 1 && !/^\d{0,3}$/.test(value)),
        )
    )
      parameters.delete(name);
  }
}

function decoded(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Whether a site drew a picture from what a person typed, such as the initials of a name. A word in
 * the name of a file is no sign of that, because a photo of shoes can stand below a search for them.
 */
export function isDrawnFrom(address: string, { isIn, isWholeIn }: RepeatedText): boolean {
  const url = URL.canParse(address) ? new URL(address) : undefined;

  if (url === undefined || !/^https?:$/.test(url.protocol)) return false;

  return (
    isWholeIn(decoded(url.pathname)) ||
    isIn(decoded(url.hash)) ||
    [...url.searchParams.values()].some(isIn)
  );
}

const asSafeUrl = Schema.is(SafeUrl);

/**
 * Address without credentials, tracking and values that look like secrets. Nothing is left of an
 * address whose path holds a secret, because it leads nowhere without it.
 *
 * @param isTyped - Whether a part of an address repeats what a person typed into a field.
 */
export function cleanLink(
  raw: string | null | undefined,
  base: string,
  isTyped: (text: string) => boolean = () => false,
): SafeUrl | undefined {
  const value = raw?.trim() ?? "";

  if (value === "" || isScriptUrl(value)) return undefined;

  if (value.startsWith("#"))
    return !holdsSecret(decoded(value.slice(1))) && !isTyped(decoded(value)) && asSafeUrl(value)
      ? value
      : undefined;

  if (!URL.canParse(value, base)) return undefined;
  const url = new URL(value, base);

  if (url.protocol === "mailto:" || url.protocol === "tel:") {
    url.search = "";
    const address = url.toString();

    return asSafeUrl(address) && !isTyped(decoded(address)) ? address : undefined;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;

  // An address such as `https://hooks.example/T02/B7/x9` is a key as a whole.
  if (/^(?:hooks?|webhooks?)\./.test(url.hostname) && url.pathname !== "/") return undefined;
  const path = decoded(url.pathname);

  if (holdsSecret(path) || isTyped(path) || isTyped(url.hostname)) return undefined;
  url.username = "";
  url.password = "";
  cleanParameters(url.searchParams, isTyped);
  const fragment = url.hash.slice(1);

  if (fragment.includes("=")) url.hash = "";
  else if (holdsSecret(decoded(fragment)) || isTyped(decoded(fragment))) url.hash = "";
  const address = url.toString();

  return asSafeUrl(address) ? address : undefined;
}
