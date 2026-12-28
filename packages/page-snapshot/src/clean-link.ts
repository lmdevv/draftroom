import { SafeUrl } from "@draftroom/core";
import { Schema } from "effect";
import { isScriptUrl } from "./clean-css.ts";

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

/** Whether a value looks like a key, a session or an address of a person instead of a word. */
function looksSecret(value: string): boolean {
  if (value.includes("@") || identifier.test(value)) return true;

  if (value.length >= 24 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value))
    return true;

  return value.split(/[^a-z0-9]+/i).some(isRandomWord);
}

/** Whether an id or a label is safe to use as the name of a layer. */
export function isPrivateName(name: string): boolean {
  return looksSecret(name) || name.replace(/\D/g, "").length >= 6;
}

function cleanParameters(parameters: URLSearchParams): void {
  for (const name of new Set(parameters.keys())) {
    const lower = name.toLowerCase();

    if (
      lower.startsWith("utm_") ||
      trackingNames.has(lower) ||
      secretNames.test(lower) ||
      parameters.getAll(name).some(looksSecret)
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

const asSafeUrl = Schema.is(SafeUrl);

/**
 * Address without credentials, tracking and values that look like secrets. Nothing is left of an
 * address whose path holds a secret, because it leads nowhere without it.
 */
export function cleanLink(raw: string | null | undefined, base: string): SafeUrl | undefined {
  const value = raw?.trim() ?? "";

  if (value === "" || isScriptUrl(value)) return undefined;

  if (value.startsWith("#"))
    return !looksSecret(decoded(value)) && asSafeUrl(value) ? value : undefined;

  if (!URL.canParse(value, base)) return undefined;
  const url = new URL(value, base);

  if (url.protocol === "mailto:" || url.protocol === "tel:") {
    url.search = "";
    const address = url.toString();

    return asSafeUrl(address) ? address : undefined;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;

  if (url.pathname.split("/").some((part) => looksSecret(decoded(part)))) return undefined;
  url.username = "";
  url.password = "";
  cleanParameters(url.searchParams);
  const fragment = url.hash.slice(1);

  if (fragment.includes("=")) url.hash = "";
  else if (looksSecret(decoded(fragment))) url.hash = "";
  const address = url.toString();

  return asSafeUrl(address) ? address : undefined;
}
