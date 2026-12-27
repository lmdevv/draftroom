import { Option, Redacted, Schema } from "effect";
import { RoomId } from "@draftroom/core";

const decodeRoomId = Schema.decodeUnknownOption(RoomId);

const hexColorPattern = /^#[0-9a-fA-F]{6}$/;

const peerPalette = [
  "#6346ed",
  "#e04f5f",
  "#0f9d7a",
  "#d97706",
  "#2563eb",
  "#c026d3",
  "#0891b2",
  "#ea580c",
] as const;

/** Default self-hosted collaboration HTTP server URL for local development. */
export const DEFAULT_COLLAB_HTTP_URL = "http://127.0.0.1:4176";

/** User-facing error shown when a non-loopback server uses unencrypted `http:` or `ws:`. */
export const INSECURE_SERVER_MESSAGE =
  "Use https:// or wss:// for remote collaboration servers. Plain http:// and ws:// are only allowed for localhost or 127.0.0.1.";

const loopbackHostnames = new Set(["localhost", "127.0.0.1", "::1"]);

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  return loopbackHostnames.has(normalized);
}

/**
 * Returns `true` only when `rawUrl` uses encrypted transport (`https:`/`wss:`) or targets a
 * local loopback host (`localhost`, `127.0.0.1`, `[::1]`). Prevents leaking credentials over
 * remote plaintext HTTP or WebSocket connections.
 */
export function isAllowedServerTransport(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);

    if (parsed.protocol === "https:" || parsed.protocol === "wss:") return true;

    if (parsed.protocol === "http:" || parsed.protocol === "ws:") {
      return isLoopbackHostname(parsed.hostname);
    }

    return false;
  } catch {
    return false;
  }
}

/** Result of validating and normalizing a user-entered collaboration server URL. */
type ServerUrlValidation =
  | { readonly ok: true; readonly httpUrl: string; readonly wsUrl: string }
  | { readonly ok: false; readonly reason: "invalid" | "insecure"; readonly message: string };

/**
 * Room connection parameters accepted by the single `collab.openRoom(config)` entry point.
 * Used uniformly by URL fragments, the Share dialog, invitation acceptance, and the Electron
 * desktop shell without relying on `location.hash`.
 */
export interface RoomConfig {
  readonly roomId: RoomId;
  readonly token?: Redacted.Redacted;
  /** `link` uses `token` alone, even when this browser is signed in to the server. */
  readonly tokenKind?: "member" | "share" | "link";
  readonly shareToken?: Redacted.Redacted;
  /** The link came from a browser that is signed in to the server. It never carries that session. */
  readonly fromMember?: true;
  readonly wsUrl: string;
  readonly httpUrl: string;
  readonly name: string;
  readonly color: string;
}

/** Parsed one-time invitation link extracted from `#invite=...` (never a query string). */
export interface InviteLinkConfig {
  readonly inviteToken: Redacted.Redacted;
  readonly wsUrl: string;
  readonly httpUrl: string;
  readonly roomId: RoomId | null;
}

/** Deterministic accessible collaborator colour derived from a seed string. */
export function peerColorFor(seed: string): string {
  let hash = 0;

  for (const char of seed) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }

  return peerPalette[hash % peerPalette.length] ?? "#6346ed";
}

function defaultWsUrl(): string {
  if (!("location" in globalThis)) return "ws://127.0.0.1:4176/ws";
  const protocol = location.protocol === "https:" ? "wss://" : "ws://";

  return protocol + location.host + "/ws";
}

/** Convert a collaboration WebSocket URL (`ws://.../ws` or `wss://.../ws`) to its HTTP origin URL. */
export function wsUrlToHttpUrl(wsUrl: string): string {
  try {
    const parsed = new URL(wsUrl);
    const protocol = parsed.protocol === "wss:" ? "https:" : "http:";

    return protocol + "//" + parsed.host;
  } catch {
    return DEFAULT_COLLAB_HTTP_URL;
  }
}

/** Convert a user-entered collaboration server HTTP(S) or WS(S) URL to canonical `{ httpUrl, wsUrl }`. */
function normalizeServerUrls(
  rawUrl: string,
): { readonly httpUrl: string; readonly wsUrl: string } | null {
  const trimmed = rawUrl.trim();

  if (trimmed.length === 0) return null;

  try {
    const parsed = new URL(trimmed);

    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      const httpUrl = parsed.origin;
      const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";

      return { httpUrl, wsUrl: wsProtocol + "//" + parsed.host + "/ws" };
    }

    if (parsed.protocol === "ws:" || parsed.protocol === "wss:") {
      const httpProtocol = parsed.protocol === "wss:" ? "https:" : "http:";
      const path = parsed.pathname === "/" || parsed.pathname === "" ? "/ws" : parsed.pathname;

      return {
        httpUrl: httpProtocol + "//" + parsed.host,
        wsUrl: parsed.protocol + "//" + parsed.host + path,
      };
    }

    return null;
  } catch {
    return null;
  }
}

/** Validate a user-entered server URL, refusing remote plaintext `http:` and `ws:` transports. */
export function validateServerUrl(rawUrl: string): ServerUrlValidation {
  const normalized = normalizeServerUrls(rawUrl);

  if (normalized === null) {
    return {
      ok: false,
      reason: "invalid",
      message: "Enter a valid collaboration server URL (for example https://collab.example.test).",
    };
  }

  if (
    !isAllowedServerTransport(normalized.httpUrl) ||
    !isAllowedServerTransport(normalized.wsUrl)
  ) {
    return {
      ok: false,
      reason: "insecure",
      message: INSECURE_SERVER_MESSAGE,
    };
  }

  return { ok: true, httpUrl: normalized.httpUrl, wsUrl: normalized.wsUrl };
}

/**
 * Parse a multiplayer room link from a URL fragment (`#room=<id>&server=<ws>[&token=<tok>]`).
 * Safely ignores bare UUID hashes (such as Electron's `#<desktopKey>`) and returns `null`.
 */
export function parseRoomFragment(hash: string, fallbackWsUrl?: string): RoomConfig | null {
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;

  if (trimmed.length === 0 || !trimmed.includes("=")) return null;
  const params = new URLSearchParams(trimmed);

  // Invitation links (`#invite=...&room=...`) must be accepted before opening the room.
  if (params.has("invite")) return null;

  const rawRoom = params.get("room");

  if (rawRoom === null || rawRoom.trim().length === 0) return null;
  const roomId = decodeRoomId(rawRoom.trim());

  if (Option.isNone(roomId)) return null;

  const rawServer = params.get("server")?.trim();
  const rawToken = params.get("token")?.trim();

  // Require either an explicit token or a collaboration server URL (for signed-in team links).
  if (
    (rawToken === undefined || rawToken.length === 0) &&
    (rawServer === undefined || rawServer.length === 0)
  ) {
    return null;
  }

  const wsUrl =
    rawServer !== undefined && rawServer.length > 0 ? rawServer : (fallbackWsUrl ?? defaultWsUrl());

  const httpUrl = wsUrlToHttpUrl(wsUrl);
  const rawName = params.get("name")?.trim();
  const name = rawName !== undefined && rawName.length > 0 ? rawName.slice(0, 80) : "Editor";
  const rawColor = params.get("color")?.trim();

  const color =
    rawColor !== undefined && hexColorPattern.test(rawColor) ? rawColor : peerColorFor(name);

  return {
    roomId: roomId.value,
    ...(rawToken !== undefined && rawToken.length > 0 && { token: Redacted.make(rawToken) }),
    ...(params.get("member") === "1" && { fromMember: true as const }),
    wsUrl,
    httpUrl,
    name,
    color,
  };
}

/**
 * Parse a full web room URL (`https://.../#room=...`) or a bare `#room=...` fragment into a
 * `RoomConfig` suitable for `collab.openRoom(config)`.
 */
export function parseRoomLink(urlOrHash: string, fallbackWsUrl?: string): RoomConfig | null {
  const trimmed = urlOrHash.trim();

  if (trimmed.length === 0) return null;
  const hashIndex = trimmed.indexOf("#");
  const fragment = hashIndex >= 0 ? trimmed.slice(hashIndex) : trimmed;

  return parseRoomFragment(fragment, fallbackWsUrl);
}

/** Parse a one-time invitation link from a URL fragment (`#invite=<tok>&server=<ws>[&room=<id>]`). */
export function parseInviteFragment(hash: string, fallbackWsUrl?: string): InviteLinkConfig | null {
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;

  if (trimmed.length === 0 || !trimmed.includes("=")) return null;
  const params = new URLSearchParams(trimmed);
  const rawInvite = params.get("invite")?.trim();

  if (rawInvite === undefined || rawInvite.length === 0) return null;

  const rawServer = params.get("server")?.trim();

  const wsUrl =
    rawServer !== undefined && rawServer.length > 0 ? rawServer : (fallbackWsUrl ?? defaultWsUrl());

  const rawRoom = params.get("room")?.trim();

  const decodedRoom =
    rawRoom !== undefined && rawRoom.length > 0 ? decodeRoomId(rawRoom) : Option.none();

  return {
    inviteToken: Redacted.make(rawInvite),
    wsUrl,
    httpUrl: wsUrlToHttpUrl(wsUrl),
    roomId: Option.isSome(decodedRoom) ? decodedRoom.value : null,
  };
}

/**
 * Build an ordinary web share URL (`<origin><pathname>#room=...&server=...[&token=...]`).
 * Always strips any existing fragment or query from `webBaseUrl` so desktop keys or unrelated
 * parameters can never leak into a shared link.
 */
export function buildShareLink(input: {
  readonly webBaseUrl: string;
  readonly roomId: RoomId;
  readonly wsUrl: string;
  readonly shareToken?: Redacted.Redacted;
}): string {
  const parsed = new URL(input.webBaseUrl);
  const cleanBase = parsed.origin + parsed.pathname;
  const params = new URLSearchParams();
  params.set("room", input.roomId);

  if (input.shareToken !== undefined) {
    params.set("token", Redacted.value(input.shareToken));
  }

  params.set("server", input.wsUrl);

  return cleanBase + "#" + params.toString();
}

/**
 * Resolve the initial multiplayer room config for this browsing context.
 * Desktop tabs (`isDesktop === true`) stay strictly isolated from browser collaboration rooms and storage.
 */
export function resolveInitialRoomConfig(
  hash: string,
  isDesktop: boolean,
  fallbackWsUrl?: string,
): RoomConfig | null {
  if (isDesktop) return null;

  return parseRoomFragment(hash, fallbackWsUrl);
}
