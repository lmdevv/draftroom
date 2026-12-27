import { Option, Redacted, Result, Schema } from "effect";
import { LayerId, PageId, RoomId } from "@draftroom/core";

/** Registered custom URI scheme for opening shared Draftroom links in the desktop app. */
export const DESKTOP_LINK_SCHEME = "draftroom";

/** Hard upper bound on accepted `draftroom://` URI length to reject oversized hostile input. */
export const MAX_DESKTOP_LINK_LENGTH = 4096;

const MAX_SERVER_URL_LENGTH = 512;

const MAX_TOKEN_LENGTH = 512;

const MAX_TARGET_ID_LENGTH = 128;

const INSECURE_DESKTOP_SERVER_MESSAGE =
  "Use https:// or wss:// for remote collaboration servers. Plain http:// and ws:// are only allowed for localhost or 127.0.0.1.";

const loopbackHostnames = new Set(["localhost", "127.0.0.1", "::1"]);

const cspSafeHttpOriginPattern = /^https?:\/\/[a-z0-9.:[\]-]+$/;

const cspSafeWsOriginPattern = /^wss?:\/\/[a-z0-9.:[\]-]+$/;

const safeWsPathPattern = /^\/[A-Za-z0-9/._-]*$/;

function hasRawForbiddenChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);

    if (code <= 0x20 || code === 0x7f) return true;
  }

  return false;
}

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);

    if (code <= 0x1f || code === 0x7f) return true;
  }

  return false;
}

const invalidPercentEncoding = /%(?![0-9A-Fa-f]{2})/;

const SafeToken = Schema.NonEmptyString.check(
  Schema.isMaxLength(MAX_TOKEN_LENGTH),
  Schema.isPattern(/^[\x21-\x7e]+$/),
);

const SafeServerUrl = Schema.NonEmptyString.check(Schema.isMaxLength(MAX_SERVER_URL_LENGTH));

const SafePageId = PageId.check(
  Schema.isMaxLength(MAX_TARGET_ID_LENGTH),
  Schema.makeFilter((value) => !hasControlChars(value)),
);

const SafeLayerId = LayerId.check(
  Schema.isMaxLength(MAX_TARGET_ID_LENGTH),
  Schema.makeFilter((value) => !hasControlChars(value)),
);

const DesktopRoomFragmentSchema = Schema.Struct({
  room: RoomId,
  server: SafeServerUrl,
  token: Schema.optionalKey(SafeToken),
  page: Schema.optionalKey(SafePageId),
  node: Schema.optionalKey(SafeLayerId),
  member: Schema.optionalKey(Schema.Literal("1")),
});

const DesktopInviteFragmentSchema = Schema.Struct({
  invite: SafeToken,
  server: SafeServerUrl,
  room: Schema.optionalKey(RoomId),
});

const decodeRoomFragment = Schema.decodeUnknownOption(DesktopRoomFragmentSchema, {
  onExcessProperty: "error",
});

const decodeInviteFragment = Schema.decodeUnknownOption(DesktopInviteFragmentSchema, {
  onExcessProperty: "error",
});

/** Safe, token-free error returned when an untrusted `draftroom://` link is rejected. */
export class DesktopLinkError extends Schema.TaggedError<
  DesktopLinkError,
  { readonly brand: unique symbol }
>()("DesktopLinkError", {
  code: Schema.Literals([
    "TooLong",
    "InvalidScheme",
    "InvalidFormat",
    "MissingParameters",
    "InvalidServer",
    "InsecureServer",
  ]),
  message: Schema.String,
}) {}

/** Parsed, validated room link received through `draftroom://open#...`. */
export type DesktopRoomLink = {
  readonly kind: "room";
  readonly roomId: RoomId;
  readonly httpOrigin: string;
  readonly wsUrl: string;
  readonly token?: Redacted.Redacted;
  readonly pageId?: PageId;
  readonly layerId?: LayerId;
  /** The link came from a browser that is signed in to the server. It never carries that session. */
  readonly fromMember?: true;
};

/** Parsed, validated one-time invitation link received through `draftroom://open#...`. */
export type DesktopInviteLink = {
  readonly kind: "invite";
  readonly inviteToken: Redacted.Redacted;
  readonly httpOrigin: string;
  readonly wsUrl: string;
  readonly roomId?: RoomId;
};

/** Untrusted external `draftroom://` URI decoded into a strictly validated target. */
export type DesktopLink = DesktopRoomLink | DesktopInviteLink;

type ParsedServerAddress =
  | { readonly ok: true; readonly httpOrigin: string; readonly wsUrl: string }
  | {
      readonly ok: false;
      readonly code: "InvalidServer" | "InsecureServer";
      readonly message: string;
    };

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  return loopbackHostnames.has(normalized);
}

function parseDesktopServerWsUrl(rawServer: string): ParsedServerAddress {
  if (
    rawServer.length === 0 ||
    rawServer.length > MAX_SERVER_URL_LENGTH ||
    rawServer.includes("..")
  ) {
    return {
      ok: false,
      code: "InvalidServer",
      message: "The collaboration server address in this Draftroom link is not valid.",
    };
  }

  let parsed: URL;

  try {
    parsed = new URL(rawServer);
  } catch {
    return {
      ok: false,
      code: "InvalidServer",
      message: "The collaboration server address in this Draftroom link is not valid.",
    };
  }

  if (
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    rawServer.includes("@")
  ) {
    return {
      ok: false,
      code: "InvalidServer",
      message: "The collaboration server address in this Draftroom link is not valid.",
    };
  }

  let secure: boolean;

  if (parsed.protocol === "wss:") {
    secure = true;
  } else if (parsed.protocol === "ws:") {
    if (!isLoopbackHostname(parsed.hostname)) {
      return {
        ok: false,
        code: "InsecureServer",
        message: INSECURE_DESKTOP_SERVER_MESSAGE,
      };
    }

    secure = false;
  } else {
    return {
      ok: false,
      code: "InvalidServer",
      message: "The collaboration server address in this Draftroom link is not valid.",
    };
  }

  if (parsed.hostname.length === 0 || parsed.hostname.includes("*")) {
    return {
      ok: false,
      code: "InvalidServer",
      message: "The collaboration server address in this Draftroom link is not valid.",
    };
  }

  let canonicalHttp: URL;

  try {
    canonicalHttp = new URL((secure ? "https://" : "http://") + parsed.host);
  } catch {
    return {
      ok: false,
      code: "InvalidServer",
      message: "The collaboration server address in this Draftroom link is not valid.",
    };
  }

  const httpOrigin = canonicalHttp.origin;
  const wsOrigin = (secure ? "wss://" : "ws://") + canonicalHttp.host;

  if (!cspSafeHttpOriginPattern.test(httpOrigin) || !cspSafeWsOriginPattern.test(wsOrigin)) {
    return {
      ok: false,
      code: "InvalidServer",
      message: "The collaboration server address in this Draftroom link is not valid.",
    };
  }

  const pathname = parsed.pathname === "/" || parsed.pathname === "" ? "/ws" : parsed.pathname;

  if (pathname.includes("..") || !safeWsPathPattern.test(pathname)) {
    return {
      ok: false,
      code: "InvalidServer",
      message: "The collaboration server address in this Draftroom link is not valid.",
    };
  }

  return {
    ok: true,
    httpOrigin,
    wsUrl: wsOrigin + pathname,
  };
}

function decodeFragmentComponent(raw: string): string | null {
  if (invalidPercentEncoding.test(raw)) return null;

  try {
    const decoded = decodeURIComponent(raw.replaceAll("+", " "));

    return hasControlChars(decoded) ? null : decoded;
  } catch {
    return null;
  }
}

function parseStrictFragmentRecord(fragment: string): Record<string, string> | null {
  if (fragment.length === 0) return null;

  const entries = new Map<string, string>();
  const parts = fragment.split("&");

  for (const part of parts) {
    if (part.length === 0) return null;
    const eq = part.indexOf("=");

    if (eq <= 0 || eq === part.length - 1) return null;
    const key = decodeFragmentComponent(part.slice(0, eq));
    const value = decodeFragmentComponent(part.slice(eq + 1));

    if (
      key === null ||
      value === null ||
      key.length === 0 ||
      value.length === 0 ||
      key === "__proto__" ||
      key === "constructor" ||
      key === "prototype" ||
      entries.has(key)
    ) {
      return null;
    }

    entries.set(key, value);
  }

  return Object.fromEntries(entries);
}

/**
 * Parse and validate an untrusted `draftroom://` URI with Effect Schema.
 * Never echoes raw input or tokens in error messages.
 */
export function parseDesktopLink(raw: string): Result.Result<DesktopLink, DesktopLinkError> {
  if (raw.length === 0) {
    return Result.fail(
      new DesktopLinkError({
        code: "InvalidFormat",
        message: "This Draftroom link is not valid and was ignored.",
      }),
    );
  }

  if (raw.length > MAX_DESKTOP_LINK_LENGTH) {
    return Result.fail(
      new DesktopLinkError({
        code: "TooLong",
        message: "This Draftroom link is too long and was ignored.",
      }),
    );
  }

  if (hasRawForbiddenChars(raw)) {
    return Result.fail(
      new DesktopLinkError({
        code: "InvalidFormat",
        message: "This Draftroom link is not valid and was ignored.",
      }),
    );
  }

  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    return Result.fail(
      new DesktopLinkError({
        code: "InvalidFormat",
        message: "This Draftroom link is not valid and was ignored.",
      }),
    );
  }

  if (parsed.protocol !== DESKTOP_LINK_SCHEME + ":") {
    return Result.fail(
      new DesktopLinkError({
        code: "InvalidScheme",
        message: "Draftroom only opens draftroom:// room links.",
      }),
    );
  }

  const hashIndex = raw.indexOf("#");
  const beforeHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;

  if (
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    beforeHash.includes("@") ||
    beforeHash.includes("..") ||
    parsed.port.length > 0 ||
    parsed.hostname !== "open" ||
    (parsed.pathname !== "" && parsed.pathname !== "/") ||
    parsed.search.length > 0 ||
    beforeHash.includes("?")
  ) {
    return Result.fail(
      new DesktopLinkError({
        code: "InvalidFormat",
        message: "This Draftroom link is not valid and was ignored.",
      }),
    );
  }

  if (!parsed.hash.startsWith("#") || parsed.hash.length <= 1) {
    return Result.fail(
      new DesktopLinkError({
        code: "MissingParameters",
        message: "This Draftroom link is missing the room or server address.",
      }),
    );
  }

  const record = parseStrictFragmentRecord(parsed.hash.slice(1));

  if (record === null) {
    return Result.fail(
      new DesktopLinkError({
        code: "InvalidFormat",
        message: "This Draftroom link is not valid and was ignored.",
      }),
    );
  }

  if ("invite" in record) {
    if (!("server" in record)) {
      return Result.fail(
        new DesktopLinkError({
          code: "MissingParameters",
          message: "This Draftroom invitation link is missing its server address.",
        }),
      );
    }

    const decoded = decodeInviteFragment(record);

    if (Option.isNone(decoded)) {
      return Result.fail(
        new DesktopLinkError({
          code: "InvalidFormat",
          message: "This Draftroom link is not valid and was ignored.",
        }),
      );
    }

    const server = parseDesktopServerWsUrl(decoded.value.server);

    if (!server.ok) {
      return Result.fail(
        new DesktopLinkError({
          code: server.code,
          message: server.message,
        }),
      );
    }

    return Result.succeed({
      kind: "invite",
      inviteToken: Redacted.make(decoded.value.invite),
      httpOrigin: server.httpOrigin,
      wsUrl: server.wsUrl,
      ...(decoded.value.room !== undefined && { roomId: decoded.value.room }),
    });
  }

  if (!("room" in record) || !("server" in record)) {
    return Result.fail(
      new DesktopLinkError({
        code: "MissingParameters",
        message: "This Draftroom link is missing the room or server address.",
      }),
    );
  }

  const decoded = decodeRoomFragment(record);

  if (Option.isNone(decoded)) {
    return Result.fail(
      new DesktopLinkError({
        code: "InvalidFormat",
        message: "This Draftroom link is not valid and was ignored.",
      }),
    );
  }

  const server = parseDesktopServerWsUrl(decoded.value.server);

  if (!server.ok) {
    return Result.fail(
      new DesktopLinkError({
        code: server.code,
        message: server.message,
      }),
    );
  }

  return Result.succeed({
    kind: "room",
    roomId: decoded.value.room,
    httpOrigin: server.httpOrigin,
    wsUrl: server.wsUrl,
    ...(decoded.value.token !== undefined && { token: Redacted.make(decoded.value.token) }),
    ...(decoded.value.page !== undefined && { pageId: decoded.value.page }),
    ...(decoded.value.node !== undefined && { layerId: decoded.value.node }),
    ...(decoded.value.member !== undefined && { fromMember: true as const }),
  });
}

/** Input parameters for building a `draftroom://open#...` shared room link. */
export type BuildDesktopRoomLinkInput = {
  readonly roomId: RoomId;
  readonly wsUrl: string;
  readonly token?: Redacted.Redacted;
  readonly pageId?: PageId;
  readonly layerId?: LayerId;
  /** Tell the desktop app that the sender is signed in, so it can explain why it is not. */
  readonly fromMember?: boolean;
};

/** Build a `draftroom://open#...` URI carrying the room parameters plus optional page and layer. */
export function buildDesktopRoomLink(input: BuildDesktopRoomLinkInput): string {
  const params = new URLSearchParams();
  params.set("room", input.roomId);
  params.set("server", input.wsUrl);

  if (input.token !== undefined) params.set("token", Redacted.value(input.token));

  if (input.pageId !== undefined) params.set("page", input.pageId);

  if (input.layerId !== undefined) params.set("node", input.layerId);

  if (input.fromMember === true) params.set("member", "1");

  return DESKTOP_LINK_SCHEME + "://open#" + params.toString();
}

/** Input parameters for building a `draftroom://open#...` invitation link. */
export type BuildDesktopInviteLinkInput = {
  readonly inviteToken: Redacted.Redacted;
  readonly wsUrl: string;
  readonly roomId?: RoomId;
};

/** Build a `draftroom://open#...` URI for a one-time team invitation. */
export function buildDesktopInviteLink(input: BuildDesktopInviteLinkInput): string {
  const params = new URLSearchParams();
  params.set("invite", Redacted.value(input.inviteToken));
  params.set("server", input.wsUrl);

  if (input.roomId !== undefined) params.set("room", input.roomId);

  return DESKTOP_LINK_SCHEME + "://open#" + params.toString();
}

/** Encode a parsed room link into an internal redacted `#room=...` fragment for IPC continuation. */
export function toRoomFragment(link: DesktopRoomLink): Redacted.Redacted {
  const params = new URLSearchParams();
  params.set("room", link.roomId);
  params.set("server", link.wsUrl);

  if (link.token !== undefined) params.set("token", Redacted.value(link.token));

  if (link.pageId !== undefined) params.set("page", link.pageId);

  if (link.layerId !== undefined) params.set("node", link.layerId);

  if (link.fromMember === true) params.set("member", "1");

  return Redacted.make("#" + params.toString());
}

/** Encode a parsed invite link into an internal redacted `#invite=...` fragment for IPC continuation. */
export function toInviteFragment(link: DesktopInviteLink): Redacted.Redacted {
  const params = new URLSearchParams();
  params.set("invite", Redacted.value(link.inviteToken));
  params.set("server", link.wsUrl);

  if (link.roomId !== undefined) params.set("room", link.roomId);

  return Redacted.make("#" + params.toString());
}
