import { RoomId } from "@draftroom/core";
import { Schema } from "effect";

/** User-facing error shown when a non-loopback collaboration server uses plaintext transport. */
const INSECURE_COLLAB_SERVER_MESSAGE =
  "Use https:// or wss:// for remote collaboration servers. Plain http:// and ws:// are only allowed for localhost or 127.0.0.1.";

const loopbackHostnames = new Set(["localhost", "127.0.0.1", "::1"]);

const cspSafeHttpOriginPattern = /^https?:\/\/[a-z0-9.:[\]-]+$/;

const cspSafeWsOriginPattern = /^wss?:\/\/[a-z0-9.:[\]-]+$/;

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  return loopbackHostnames.has(normalized);
}

type RawOriginResult =
  | { readonly ok: true; readonly httpOrigin: string; readonly wsOrigin: string }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "insecure";
      readonly message: string;
    };

function parseRawCollabOrigin(rawUrl: string): RawOriginResult {
  const trimmed = rawUrl.trim();

  if (trimmed.length === 0) {
    return {
      ok: false,
      reason: "invalid",
      message: "Enter a valid collaboration server URL (for example https://collab.example.test).",
    };
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      reason: "invalid",
      message: "Enter a valid collaboration server URL (for example https://collab.example.test).",
    };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return {
      ok: false,
      reason: "invalid",
      message: "Collaboration server URLs must not include embedded credentials.",
    };
  }

  let secure: boolean;

  if (parsed.protocol === "https:" || parsed.protocol === "wss:") {
    secure = true;
  } else if (parsed.protocol === "http:" || parsed.protocol === "ws:") {
    if (!isLoopbackHostname(parsed.hostname)) {
      return {
        ok: false,
        reason: "insecure",
        message: INSECURE_COLLAB_SERVER_MESSAGE,
      };
    }

    secure = false;
  } else {
    return {
      ok: false,
      reason: "invalid",
      message: "Enter a valid collaboration server URL (for example https://collab.example.test).",
    };
  }

  if (parsed.hostname.length === 0 || parsed.hostname.includes("*")) {
    return {
      ok: false,
      reason: "invalid",
      message: "Collaboration server origins must specify an exact host without wildcards.",
    };
  }

  let canonicalHttp: URL;

  try {
    canonicalHttp = new URL((secure ? "https://" : "http://") + parsed.host);
  } catch {
    return {
      ok: false,
      reason: "invalid",
      message: "Enter a valid collaboration server URL (for example https://collab.example.test).",
    };
  }

  const httpOrigin = canonicalHttp.origin;
  const wsOrigin = (secure ? "wss://" : "ws://") + canonicalHttp.host;

  if (!cspSafeHttpOriginPattern.test(httpOrigin) || !cspSafeWsOriginPattern.test(wsOrigin)) {
    return {
      ok: false,
      reason: "invalid",
      message: "Collaboration server origin contains unsupported characters.",
    };
  }

  return {
    ok: true,
    httpOrigin,
    wsOrigin,
  };
}

/** Validated, canonical HTTP(S) origin of an approved collaboration server. */
export const CollabHttpOrigin = Schema.String.check(
  Schema.makeFilter((value) => {
    const parsed = parseRawCollabOrigin(value);

    return parsed.ok && parsed.httpOrigin === value;
  }),
).pipe(Schema.brand("CollabHttpOrigin"));

export type CollabHttpOrigin = typeof CollabHttpOrigin.Type;

/** Exact canonical HTTP(S) and WS(S) origins derived from a collaboration server URL. */
export type CollabServerOrigin = {
  readonly httpOrigin: CollabHttpOrigin;
  readonly wsOrigin: string;
};

/** Result of host-side collaboration server URL validation and origin normalization. */
export type CollabServerOriginResult =
  | ({ readonly ok: true } & CollabServerOrigin)
  | {
      readonly ok: false;
      readonly reason: "invalid" | "insecure";
      readonly message: string;
    };

/**
 * Validate and normalize a collaboration server URL in the host process using the same
 * transport policy as the editor: encrypted `https:`/`wss:` anywhere, or plaintext
 * `http:`/`ws:` strictly for loopback hosts (`localhost`, `127.0.0.1`, `[::1]`).
 */
export function parseCollabServerOrigin(rawUrl: string): CollabServerOriginResult {
  const parsed = parseRawCollabOrigin(rawUrl);

  if (!parsed.ok) return parsed;

  return {
    ok: true,
    httpOrigin: CollabHttpOrigin.make(parsed.httpOrigin),
    wsOrigin: parsed.wsOrigin,
  };
}

/**
 * Validate that a WebSocket endpoint URL matches `expectedHttpOrigin`, uses the matching
 * `ws:`/`wss:` scheme, and carries no credentials, query string, or fragment.
 */
export function parseCollabWsUrl(
  rawWsUrl: string,
  expectedHttpOrigin: CollabHttpOrigin,
): string | null {
  const trimmed = rawWsUrl.trim();

  if (trimmed.length === 0) return null;

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (
    (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    return null;
  }

  const originCheck = parseCollabServerOrigin(trimmed);

  if (!originCheck.ok || originCheck.httpOrigin !== expectedHttpOrigin) return null;
  const path = parsed.pathname === "/" || parsed.pathname === "" ? "/ws" : parsed.pathname;

  return originCheck.wsOrigin + path;
}

/** Non-sensitive room metadata persisted in `window.json` so quit and reopen restores room tabs. */
export const PersistedRoomTab = Schema.Struct({
  tabId: Schema.NonEmptyString,
  roomId: RoomId,
  httpOrigin: CollabHttpOrigin,
  wsUrl: Schema.NonEmptyString,
  title: Schema.String,
  name: Schema.String,
  color: Schema.String,
}).check(
  Schema.makeFilter((value) => parseCollabWsUrl(value.wsUrl, value.httpOrigin) === value.wsUrl),
);

export type PersistedRoomTab = typeof PersistedRoomTab.Type;

/**
 * Build the desktop Content-Security-Policy header.
 * Tabs without an approved room server receive the exact baseline policy; room-bound tabs
 * append only the exact HTTP and WebSocket origins of their approved server (no wildcards).
 */
export function buildDesktopCsp(desktopHost: string, collabOrigin?: CollabServerOrigin): string {
  const baseConnectSrc =
    "'self' blob: data: https://fonts.googleapis.com https://fonts.gstatic.com ws://" + desktopHost;

  const connectSrc =
    collabOrigin === undefined
      ? baseConnectSrc
      : baseConnectSrc + " " + collabOrigin.httpOrigin + " " + collabOrigin.wsOrigin;

  return (
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; " +
    "connect-src " +
    connectSrc +
    "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  );
}
