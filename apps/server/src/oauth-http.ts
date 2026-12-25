import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Match, Option, Predicate, Redacted, Schema } from "effect";
import {
  canEditRole,
  normalizeReplica,
  RoomId,
  type AgentCredentialId,
  type RoomId as RoomIdType,
} from "@draftroom/core";
import { AgentCredentialRole, roleRank } from "./agent-credentials.ts";
import type { MembersStore } from "./members.ts";
import { isValidPkceChallenge, type OAuthClientRecord, type OAuthStore } from "./oauth.ts";
import { clientAddress, type SlidingWindowLimiter } from "./rate-limit.ts";
import type { RoomStore } from "./storage.ts";

const OAUTH_COOKIE_NAME = "draftroom_oauth_session";

const PENDING_AUTH_TTL_MS = 10 * 60 * 1000;

const MAX_PENDING_AUTH = 512;

const MAX_OAUTH_BODY_BYTES = 16 * 1024;

const RegisterBodySchema = Schema.Struct({
  client_name: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(80))),
  redirect_uris: Schema.NonEmptyArray(Schema.NonEmptyString).check(Schema.isMaxLength(10)),
  grant_types: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  response_types: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  token_endpoint_auth_method: Schema.optionalKey(Schema.NonEmptyString),
});

const decodeRegisterBody = Schema.decodeUnknownOption(Schema.fromJsonString(RegisterBodySchema));

const TokenJsonBodySchema = Schema.Struct({
  grant_type: Schema.optionalKey(Schema.String),
  code: Schema.optionalKey(Schema.String),
  redirect_uri: Schema.optionalKey(Schema.String),
  client_id: Schema.optionalKey(Schema.String),
  code_verifier: Schema.optionalKey(Schema.String),
  resource: Schema.optionalKey(Schema.String),
});

const decodeTokenJsonBody = Schema.decodeUnknownOption(Schema.fromJsonString(TokenJsonBodySchema));

const decodeRoomId = Schema.decodeUnknownOption(RoomId);

const decodeAgentRole = Schema.decodeUnknownOption(AgentCredentialRole);

type PendingAuthRequest = {
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly scope: string;
  readonly state: string | null;
  readonly resource: string | null;
  readonly requestedRoomId: RoomIdType | null;
  readonly expiresAt: number;
};

/** Dependencies supplied by `server.ts` for OAuth 2.1 + PKCE and protected-resource metadata. */
export interface OAuthHttpContext {
  readonly store: RoomStore;
  readonly members: MembersStore;
  readonly oauth: OAuthStore;
  readonly authLimiter: SlidingWindowLimiter;
  readonly publicUrl: string;
  readonly trustProxy: boolean;
  readonly now: () => number;
  readonly parseBearer: (header: string | undefined) => Redacted.Redacted | undefined;
  readonly readBody: (req: IncomingMessage, maxBytes: number) => Promise<string | null>;
  readonly disconnectAgentCredentials: (credentialIds: readonly AgentCredentialId[]) => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sendJson(res: ServerResponse, status: number, body: Schema.Json): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
  );
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
}

function sendRateLimitedJson(res: ServerResponse, retryAfterMs: number): void {
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  sendJson(res, 429, {
    error: "temporarily_unavailable",
    error_description: "Too many attempts. Please wait and try again.",
  });
}

function readCookie(req: IncomingMessage, name: string): Redacted.Redacted | undefined {
  const header = req.headers.cookie;

  if (header === undefined) return undefined;

  for (const part of header.split(";")) {
    const eq = part.indexOf("=");

    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();

    if (key !== name) continue;
    const value = part.slice(eq + 1).trim();

    return value.length > 0 ? Redacted.make(value) : undefined;
  }

  return undefined;
}

function buildRedirectUrl(
  baseUri: string,
  params: Readonly<Record<string, string | null | undefined>>,
): string {
  const url = new URL(baseUri);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value.length > 0) {
      url.searchParams.set(key, value);
    }
  }

  return url.toString();
}

function renderHtmlShell(title: string, body: string): string {
  return (
    "<!doctype html><html lang='en'><head><meta charset='utf-8'/>" +
    "<meta name='viewport' content='width=device-width,initial-scale=1'/>" +
    "<title>" +
    escapeHtml(title) +
    "</title>" +
    "<style>" +
    "body{font-family:system-ui,-apple-system,sans-serif;background:#111216;color:#f2f3f7;margin:0;padding:32px 16px;display:flex;justify-content:center;}" +
    "main{max-width:460px;width:100%;background:#1a1c22;border:1px solid #2b2e39;border-radius:12px;padding:24px;box-sizing:border-box;}" +
    "h1{font-size:18px;margin:0 0 8px;}p{font-size:14px;line-height:1.5;color:#b8bcc8;margin:0 0 16px;}" +
    "label{display:block;font-size:13px;font-weight:600;margin:12px 0 6px;color:#e5e7ef;}" +
    "input,select{width:100%;box-sizing:border-box;padding:9px 10px;border-radius:8px;border:1px solid #353946;background:#111216;color:#f2f3f7;font-size:14px;}" +
    ".card{background:#12141a;border:1px solid #2a2d38;border-radius:8px;padding:12px;margin:12px 0;font-size:13px;}" +
    ".row{display:flex;gap:10px;margin-top:18px;}" +
    "button{flex:1;padding:10px 14px;border-radius:8px;border:none;font-size:14px;font-weight:600;cursor:pointer;}" +
    ".primary{background:#6346ed;color:#fff;}.secondary{background:#2a2d38;color:#f2f3f7;}" +
    ".error{background:#3a1820;border:1px solid #7f293c;color:#ffd0d9;padding:10px 12px;border-radius:8px;font-size:13px;margin:0 0 14px;}" +
    "</style></head><body><main>" +
    body +
    "</main></body></html>"
  );
}

function renderSignInPage(input: {
  readonly csrf: string;
  readonly clientName: string;
  readonly error?: string;
}): string {
  const errorHtml =
    input.error !== undefined ? "<div class='error'>" + escapeHtml(input.error) + "</div>" : "";

  return renderHtmlShell(
    "Sign in to Draftroom MCP",
    "<h1>Sign in to authorize " +
      escapeHtml(input.clientName) +
      "</h1>" +
      "<p>Enter your Draftroom team member session token to choose a shared document and role for this MCP client.</p>" +
      errorHtml +
      "<form method='post' action='/oauth/authorize'>" +
      "<input type='hidden' name='csrf' value='" +
      escapeHtml(input.csrf) +
      "'/>" +
      "<input type='hidden' name='step' value='signin'/>" +
      "<label for='session_token'>Member session token</label>" +
      "<input id='session_token' name='session_token' type='password' autocomplete='off' required/>" +
      "<div class='row'>" +
      "<button class='secondary' type='submit' name='decision' value='deny' formnovalidate>Deny</button>" +
      "<button class='primary' type='submit' name='decision' value='signin'>Continue</button>" +
      "</div></form>",
  );
}

function renderConsentPage(input: {
  readonly csrf: string;
  readonly clientName: string;
  readonly memberName: string;
  readonly memberRole: "editor" | "admin";
  readonly rooms: readonly { readonly roomId: RoomIdType; readonly name: string }[];
  readonly selectedRoomId: RoomIdType | null;
  readonly defaultRole: AgentCredentialRole;
  readonly error?: string;
}): string {
  const errorHtml =
    input.error !== undefined ? "<div class='error'>" + escapeHtml(input.error) + "</div>" : "";

  const roomOptions = input.rooms
    .map((room) => {
      const selected = room.roomId === input.selectedRoomId ? " selected" : "";

      return (
        "<option value='" +
        escapeHtml(room.roomId) +
        "'" +
        selected +
        ">" +
        escapeHtml(room.name) +
        " (" +
        escapeHtml(room.roomId) +
        ")</option>"
      );
    })
    .join("");

  const roleOptions =
    "<option value='viewer'" +
    (input.defaultRole === "viewer" ? " selected" : "") +
    ">Viewer (read-only)</option>" +
    "<option value='editor'" +
    (input.defaultRole === "editor" ? " selected" : "") +
    ">Editor (read &amp; edit)</option>";

  const docSummary =
    input.rooms.length === 1 && input.rooms[0] !== undefined
      ? "<div class='card'><strong>Client:</strong> " +
        escapeHtml(input.clientName) +
        "<br/><strong>Document:</strong> " +
        escapeHtml(input.rooms[0].name) +
        " (" +
        escapeHtml(input.rooms[0].roomId) +
        ")<br/><strong>Signed in as:</strong> " +
        escapeHtml(input.memberName) +
        " (" +
        escapeHtml(input.memberRole) +
        ")</div>"
      : "<div class='card'><strong>Client:</strong> " +
        escapeHtml(input.clientName) +
        "<br/><strong>Signed in as:</strong> " +
        escapeHtml(input.memberName) +
        " (" +
        escapeHtml(input.memberRole) +
        ")</div>";

  return renderHtmlShell(
    "Authorize " + input.clientName,
    "<h1>Authorize " +
      escapeHtml(input.clientName) +
      "</h1>" +
      "<p>Grant this MCP client access to one Draftroom document. You can revoke access at any time from the Share dialog.</p>" +
      errorHtml +
      docSummary +
      "<form method='post' action='/oauth/authorize'>" +
      "<input type='hidden' name='csrf' value='" +
      escapeHtml(input.csrf) +
      "'/>" +
      "<input type='hidden' name='step' value='consent'/>" +
      "<label for='room_id'>Document</label>" +
      "<select id='room_id' name='room_id' required>" +
      roomOptions +
      "</select>" +
      "<label for='role'>Role</label>" +
      "<select id='role' name='role' required>" +
      roleOptions +
      "</select>" +
      "<div class='row'>" +
      "<button class='secondary' type='submit' name='decision' value='deny'>Deny</button>" +
      "<button class='primary' type='submit' name='decision' value='approve'>Approve access</button>" +
      "</div></form>",
  );
}

/** Create the OAuth 2.1 + PKCE HTTP route handler bound to one collaboration server. */
export function createOAuthHttpHandler(ctx: OAuthHttpContext) {
  const pending = new Map<string, PendingAuthRequest>();

  function prunePending(): void {
    const ts = ctx.now();

    for (const [key, entry] of pending) {
      if (entry.expiresAt <= ts) pending.delete(key);
    }

    while (pending.size >= MAX_PENDING_AUTH) {
      const oldest = pending.keys().next().value;

      if (oldest === undefined) break;
      pending.delete(oldest);
    }
  }

  function createPending(entry: Omit<PendingAuthRequest, "expiresAt">): string {
    prunePending();
    const csrf = randomBytes(24).toString("base64url");
    pending.set(csrf, { ...entry, expiresAt: ctx.now() + PENDING_AUTH_TTL_MS });

    return csrf;
  }

  function lookupPending(csrf: string): PendingAuthRequest | undefined {
    const entry = pending.get(csrf);

    if (entry === undefined) return undefined;

    if (entry.expiresAt <= ctx.now()) {
      pending.delete(csrf);

      return undefined;
    }

    return entry;
  }

  async function loadTeamRoomSummaries(
    teamId: Parameters<MembersStore["listTeamRooms"]>[0],
  ): Promise<{ readonly roomId: RoomIdType; readonly name: string }[]> {
    const roomIds = await Effect.runPromise(ctx.members.listTeamRooms(teamId));

    return await Promise.all(
      roomIds.map(async (roomId) => {
        const name = await Effect.runPromise(
          ctx.store.currentReplica(roomId).pipe(
            Effect.map((replica) => normalizeReplica(replica).name || "Untitled"),
            Effect.orElseSucceed(() => "Untitled"),
          ),
        );

        return { roomId, name };
      }),
    );
  }

  function mcpResourceUrl(): string {
    return ctx.publicUrl.replace(/\/+$/, "") + "/mcp";
  }

  function isHttpsPublic(): boolean {
    return ctx.publicUrl.startsWith("https://");
  }

  function cookieHeader(sessionToken: Redacted.Redacted): string {
    return (
      OAUTH_COOKIE_NAME +
      "=" +
      Redacted.value(sessionToken) +
      "; HttpOnly; SameSite=Lax; Path=/oauth" +
      (isHttpsPublic() ? "; Secure" : "")
    );
  }

  async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
  ): Promise<boolean> {
    const issuer = ctx.publicUrl.replace(/\/+$/, "");
    const resource = mcpResourceUrl();

    // RFC 9728 Protected Resource Metadata
    if (
      req.method === "GET" &&
      (pathname === "/.well-known/oauth-protected-resource" ||
        pathname === "/.well-known/oauth-protected-resource/mcp")
    ) {
      sendJson(res, 200, {
        resource,
        authorization_servers: [issuer],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp:read", "mcp:edit"],
      });

      return true;
    }

    // RFC 8414 Authorization Server Metadata
    if (req.method === "GET" && pathname === "/.well-known/oauth-authorization-server") {
      sendJson(res, 200, {
        issuer,
        authorization_endpoint: issuer + "/oauth/authorize",
        token_endpoint: issuer + "/oauth/token",
        registration_endpoint: issuer + "/oauth/register",
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        scopes_supported: ["mcp:read", "mcp:edit"],
      });

      return true;
    }

    // RFC 7591 Dynamic Client Registration (public PKCE clients only)
    if (req.method === "POST" && pathname === "/oauth/register") {
      const rateKey = clientAddress(req, ctx.trustProxy);
      const decision = ctx.authLimiter.consume("oauth-reg:" + rateKey);

      if (!decision.allowed) {
        sendRateLimitedJson(res, decision.retryAfterMs);

        return true;
      }

      const raw = await ctx.readBody(req, MAX_OAUTH_BODY_BYTES);

      if (raw === null) {
        sendJson(res, 413, {
          error: "invalid_client_metadata",
          error_description: "Body too large",
        });

        return true;
      }

      const parsed = decodeRegisterBody(raw);

      if (Option.isNone(parsed)) {
        sendJson(res, 400, {
          error: "invalid_client_metadata",
          error_description: "Provide redirect_uris and optional client_name",
        });

        return true;
      }

      const body = parsed.value;

      if (
        body.token_endpoint_auth_method !== undefined &&
        body.token_endpoint_auth_method !== "none"
      ) {
        sendJson(res, 400, {
          error: "invalid_client_metadata",
          error_description:
            "Only public PKCE clients (token_endpoint_auth_method=none) are supported",
        });

        return true;
      }

      const result = await Effect.runPromise(
        ctx.oauth
          .registerClient({
            clientName: body.client_name ?? "MCP Client",
            redirectUris: body.redirect_uris,
          })
          .pipe(
            Effect.match({
              onFailure: (error) => ({ ok: false as const, error }),
              onSuccess: (client) => ({ ok: true as const, client }),
            }),
          ),
      );

      if (!result.ok) {
        const mapped = Match.value(result.error).pipe(
          Match.tagsExhaustive({
            OAuthInvalidClient: (err) => ({
              status: 400,
              error: "invalid_redirect_uri",
              description: err.reason,
            }),
            OAuthClientLimitReached: () => ({
              status: 429,
              error: "temporarily_unavailable",
              description: "Client registration limit reached",
            }),
            StorageError: () => ({
              status: 500,
              error: "server_error",
              description: "Could not register client",
            }),
          }),
        );

        sendJson(res, mapped.status, {
          error: mapped.error,
          error_description: mapped.description,
        });

        return true;
      }

      sendJson(res, 201, {
        client_id: result.client.clientId,
        client_name: result.client.clientName,
        redirect_uris: [...result.client.redirectUris],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code"],
        response_types: ["code"],
        client_id_issued_at: Math.floor(result.client.createdAt / 1000),
      });

      return true;
    }

    // OAuth 2.1 Authorization Endpoint (GET: render sign-in or consent page)
    if (req.method === "GET" && pathname === "/oauth/authorize") {
      const url = new URL(req.url ?? "/oauth/authorize", "http://127.0.0.1");
      const clientId = url.searchParams.get("client_id") ?? "";
      const redirectUri = url.searchParams.get("redirect_uri") ?? "";
      const responseType = url.searchParams.get("response_type") ?? "";
      const codeChallenge = url.searchParams.get("code_challenge") ?? "";
      const codeChallengeMethod = url.searchParams.get("code_challenge_method") ?? "";
      const state = url.searchParams.get("state");
      const scope = (url.searchParams.get("scope") ?? "mcp:read").trim() || "mcp:read";
      const requestedResource = url.searchParams.get("resource");
      const rawRoomParam = url.searchParams.get("room_id");

      // Never redirect before client_id and exact redirect_uri are verified (prevents open redirects).
      const client: OAuthClientRecord | undefined =
        clientId.length > 0
          ? await Effect.runPromise(
              ctx.oauth.getClient(clientId).pipe(Effect.orElseSucceed(() => undefined)),
            )
          : undefined;

      if (client === undefined || !client.redirectUris.includes(redirectUri)) {
        sendHtml(
          res,
          400,
          renderHtmlShell(
            "Invalid authorization request",
            "<h1>Invalid authorization request</h1><p>Unknown client_id or unregistered redirect_uri. Redirection has been blocked.</p>",
          ),
        );

        return true;
      }

      if (responseType !== "code") {
        res.writeHead(302, {
          Location: buildRedirectUrl(redirectUri, { error: "unsupported_response_type", state }),
        });
        res.end();

        return true;
      }

      if (codeChallengeMethod !== "S256" || !isValidPkceChallenge(codeChallenge)) {
        res.writeHead(302, {
          Location: buildRedirectUrl(redirectUri, {
            error: "invalid_request",
            error_description: "PKCE S256 code_challenge is required",
            state,
          }),
        });
        res.end();

        return true;
      }

      if (requestedResource !== null && requestedResource !== resource) {
        res.writeHead(302, {
          Location: buildRedirectUrl(redirectUri, {
            error: "invalid_target",
            error_description: "Requested resource does not match this MCP server",
            state,
          }),
        });
        res.end();

        return true;
      }

      const parsedRoom = rawRoomParam !== null ? decodeRoomId(rawRoomParam) : Option.none();
      const requestedRoomId = Option.isSome(parsedRoom) ? parsedRoom.value : null;

      const csrf = createPending({
        clientId: client.clientId,
        clientName: client.clientName,
        redirectUri,
        codeChallenge,
        scope,
        state,
        resource: requestedResource ?? resource,
        requestedRoomId,
      });

      const sessionToken =
        ctx.parseBearer(req.headers.authorization) ?? readCookie(req, OAUTH_COOKIE_NAME);

      if (sessionToken !== undefined) {
        const session = await Effect.runPromise(
          ctx.members.lookupSession(sessionToken).pipe(Effect.orElseSucceed(() => undefined)),
        );

        if (session !== undefined && session.status === "active") {
          if (!canEditRole(session.member.role)) {
            sendHtml(
              res,
              403,
              renderHtmlShell(
                "Permission required",
                "<h1>Permission required</h1><p>Only Editors and Admins can authorize MCP agents for shared documents.</p>",
              ),
            );

            return true;
          }

          const rooms = await loadTeamRoomSummaries(session.member.teamId);

          if (rooms.length === 0) {
            sendHtml(
              res,
              400,
              renderHtmlShell(
                "No shared documents",
                "<h1>No shared documents</h1><p>Your team does not have any shared documents available to authorize.</p>",
              ),
            );

            return true;
          }

          const selectedRoomId =
            requestedRoomId !== null && rooms.some((r) => r.roomId === requestedRoomId)
              ? requestedRoomId
              : (rooms[0]?.roomId ?? null);

          const defaultRole: AgentCredentialRole = scope.includes("mcp:edit") ? "editor" : "viewer";

          sendHtml(
            res,
            200,
            renderConsentPage({
              csrf,
              clientName: client.clientName,
              memberName: session.member.displayName,
              memberRole: session.member.role === "admin" ? "admin" : "editor",
              rooms,
              selectedRoomId,
              defaultRole,
            }),
          );

          return true;
        }
      }

      sendHtml(res, 200, renderSignInPage({ csrf, clientName: client.clientName }));

      return true;
    }

    // OAuth 2.1 Authorization Endpoint (POST: sign-in step or Approve/Deny consent)
    if (req.method === "POST" && pathname === "/oauth/authorize") {
      const raw = await ctx.readBody(req, MAX_OAUTH_BODY_BYTES);

      if (raw === null) {
        sendHtml(
          res,
          413,
          renderHtmlShell(
            "Payload too large",
            "<h1>Payload too large</h1><p>Request body exceeds limit.</p>",
          ),
        );

        return true;
      }

      const form = new URLSearchParams(raw);
      const csrf = form.get("csrf") ?? "";
      const decision = form.get("decision") ?? "";
      const step = form.get("step") ?? "";
      const authReq = lookupPending(csrf);

      if (authReq === undefined) {
        sendHtml(
          res,
          400,
          renderHtmlShell(
            "Expired authorization session",
            "<h1>Authorization session expired</h1><p>Please restart sign-in from your MCP client.</p>",
          ),
        );

        return true;
      }

      if (decision === "deny") {
        pending.delete(csrf);
        res.writeHead(302, {
          Location: buildRedirectUrl(authReq.redirectUri, {
            error: "access_denied",
            state: authReq.state,
          }),
        });
        res.end();

        return true;
      }

      if (step === "signin") {
        const rateKey = clientAddress(req, ctx.trustProxy);
        const rawSessionToken = (form.get("session_token") ?? "").trim();

        const session =
          rawSessionToken.length > 0
            ? await Effect.runPromise(
                ctx.members
                  .lookupSession(Redacted.make(rawSessionToken))
                  .pipe(Effect.orElseSucceed(() => undefined)),
              )
            : undefined;

        if (session === undefined || session.status !== "active") {
          const limit = ctx.authLimiter.consume(rateKey);

          if (!limit.allowed) {
            sendHtml(
              res,
              429,
              renderHtmlShell(
                "Too many attempts",
                "<h1>Too many attempts</h1><p>Please wait and try again.</p>",
              ),
            );

            return true;
          }

          sendHtml(
            res,
            401,
            renderSignInPage({
              csrf,
              clientName: authReq.clientName,
              error: "Invalid or expired member session token.",
            }),
          );

          return true;
        }

        if (!canEditRole(session.member.role)) {
          sendHtml(
            res,
            403,
            renderSignInPage({
              csrf,
              clientName: authReq.clientName,
              error: "Only Editors and Admins can authorize MCP agents.",
            }),
          );

          return true;
        }

        const rooms = await loadTeamRoomSummaries(session.member.teamId);

        if (rooms.length === 0) {
          sendHtml(
            res,
            400,
            renderSignInPage({
              csrf,
              clientName: authReq.clientName,
              error: "No shared documents found for your team.",
            }),
          );

          return true;
        }

        const selectedRoomId =
          authReq.requestedRoomId !== null &&
          rooms.some((room) => room.roomId === authReq.requestedRoomId)
            ? authReq.requestedRoomId
            : (rooms[0]?.roomId ?? null);

        const defaultRole: AgentCredentialRole = authReq.scope.includes("mcp:edit")
          ? "editor"
          : "viewer";

        res.setHeader("Set-Cookie", cookieHeader(Redacted.make(rawSessionToken)));

        sendHtml(
          res,
          200,
          renderConsentPage({
            csrf,
            clientName: authReq.clientName,
            memberName: session.member.displayName,
            memberRole: session.member.role === "admin" ? "admin" : "editor",
            rooms,
            selectedRoomId,
            defaultRole,
          }),
        );

        return true;
      }

      if (decision !== "approve") {
        sendHtml(
          res,
          400,
          renderHtmlShell(
            "Invalid decision",
            "<h1>Invalid request</h1><p>Missing approval decision.</p>",
          ),
        );

        return true;
      }

      const sessionToken =
        ctx.parseBearer(req.headers.authorization) ?? readCookie(req, OAUTH_COOKIE_NAME);

      if (sessionToken === undefined) {
        sendHtml(
          res,
          401,
          renderSignInPage({
            csrf,
            clientName: authReq.clientName,
            error: "Sign in with a valid member session token first.",
          }),
        );

        return true;
      }

      const session = await Effect.runPromise(
        ctx.members.lookupSession(sessionToken).pipe(Effect.orElseSucceed(() => undefined)),
      );

      if (
        session === undefined ||
        session.status !== "active" ||
        !canEditRole(session.member.role)
      ) {
        sendHtml(
          res,
          403,
          renderHtmlShell(
            "Unauthorized",
            "<h1>Unauthorized</h1><p>Active Editor or Admin membership is required.</p>",
          ),
        );

        return true;
      }

      const rawRoomId = form.get("room_id") ?? "";
      const rawRole = form.get("role") ?? "";
      const parsedRoomId = decodeRoomId(rawRoomId);
      const parsedRole = decodeAgentRole(rawRole);

      if (Option.isNone(parsedRoomId) || Option.isNone(parsedRole)) {
        sendHtml(
          res,
          400,
          renderHtmlShell(
            "Invalid selection",
            "<h1>Invalid selection</h1><p>Select a valid document and role.</p>",
          ),
        );

        return true;
      }

      if (roleRank(parsedRole.value) > roleRank(session.member.role)) {
        sendHtml(
          res,
          403,
          renderHtmlShell(
            "Role exceeds permissions",
            "<h1>Role not allowed</h1><p>Selected role exceeds your own role.</p>",
          ),
        );

        return true;
      }

      const roomSharing = await Effect.runPromise(ctx.members.getRoomSharing(parsedRoomId.value));

      if (roomSharing === undefined || roomSharing.teamId !== session.member.teamId) {
        sendHtml(
          res,
          403,
          renderHtmlShell(
            "Document not accessible",
            "<h1>Document not accessible</h1><p>The chosen document does not belong to your team.</p>",
          ),
        );

        return true;
      }

      pending.delete(csrf);
      const grantedScope = parsedRole.value === "editor" ? "mcp:read mcp:edit" : "mcp:read";

      const code = await Effect.runPromise(
        ctx.oauth.issueCode({
          clientId: authReq.clientId,
          redirectUri: authReq.redirectUri,
          codeChallenge: authReq.codeChallenge,
          roomId: parsedRoomId.value,
          teamId: session.member.teamId,
          memberId: session.member.memberId,
          role: parsedRole.value,
          scope: grantedScope,
          resource: authReq.resource,
        }),
      );

      res.writeHead(302, {
        Location: buildRedirectUrl(authReq.redirectUri, {
          code: Redacted.value(code),
          state: authReq.state,
        }),
      });
      res.end();

      return true;
    }

    // OAuth 2.1 Token Endpoint (authorization_code + PKCE S256)
    if (req.method === "POST" && pathname === "/oauth/token") {
      const rateKey = clientAddress(req, ctx.trustProxy);
      const raw = await ctx.readBody(req, MAX_OAUTH_BODY_BYTES);

      if (raw === null) {
        sendJson(res, 413, { error: "invalid_request", error_description: "Body too large" });

        return true;
      }

      let grantType = "";
      let code = "";
      let redirectUri = "";
      let clientId = "";
      let codeVerifier = "";
      let requestedResource: string | undefined;

      const contentType = req.headers["content-type"] ?? "";

      if (contentType.includes("application/json")) {
        const parsed = decodeTokenJsonBody(raw);

        if (Option.isNone(parsed)) {
          sendJson(res, 400, {
            error: "invalid_request",
            error_description: "Malformed JSON body",
          });

          return true;
        }

        grantType = parsed.value.grant_type ?? "";
        code = parsed.value.code ?? "";
        redirectUri = parsed.value.redirect_uri ?? "";
        clientId = parsed.value.client_id ?? "";
        codeVerifier = parsed.value.code_verifier ?? "";
        requestedResource = parsed.value.resource;
      } else {
        const params = new URLSearchParams(raw);
        grantType = params.get("grant_type") ?? "";
        code = params.get("code") ?? "";
        redirectUri = params.get("redirect_uri") ?? "";
        clientId = params.get("client_id") ?? "";
        codeVerifier = params.get("code_verifier") ?? "";
        const rawRes = params.get("resource");

        if (rawRes !== null) requestedResource = rawRes;
      }

      if (grantType !== "authorization_code") {
        sendJson(res, 400, {
          error: "unsupported_grant_type",
          error_description: "Only authorization_code grant is supported",
        });

        return true;
      }

      if (
        code.length === 0 ||
        redirectUri.length === 0 ||
        clientId.length === 0 ||
        codeVerifier.length === 0
      ) {
        const limit = ctx.authLimiter.consume(rateKey);

        if (!limit.allowed) {
          sendRateLimitedJson(res, limit.retryAfterMs);

          return true;
        }

        sendJson(res, 400, {
          error: "invalid_request",
          error_description: "code, redirect_uri, client_id, and code_verifier are required",
        });

        return true;
      }

      const redeemed = await Effect.runPromise(
        ctx.oauth
          .redeemCode({
            code: Redacted.make(code),
            clientId,
            redirectUri,
            codeVerifier: Redacted.make(codeVerifier),
            ...(requestedResource !== undefined && { resource: requestedResource }),
          })
          .pipe(
            Effect.match({
              onFailure: (error) => ({ ok: false as const, error }),
              onSuccess: (value) => ({ ok: true as const, value }),
            }),
          ),
      );

      if (!redeemed.ok) {
        if (Predicate.isTagged(redeemed.error, "OAuthCodeReplayed")) {
          if (redeemed.error.revokedCredentialIds.length > 0) {
            ctx.disconnectAgentCredentials(redeemed.error.revokedCredentialIds);
          }

          sendJson(res, 400, {
            error: "invalid_grant",
            error_description: "Authorization code has already been used",
          });

          return true;
        }

        const limit = ctx.authLimiter.consume(rateKey);

        if (!limit.allowed) {
          sendRateLimitedJson(res, limit.retryAfterMs);

          return true;
        }

        const status = Predicate.isTagged(redeemed.error, "StorageError") ? 500 : 400;

        sendJson(res, status, {
          error: status === 500 ? "server_error" : "invalid_grant",
          error_description: Predicate.isTagged(redeemed.error, "OAuthInvalidGrant")
            ? redeemed.error.reason
            : "Could not exchange authorization code",
        });

        return true;
      }

      sendJson(res, 200, {
        access_token: Redacted.value(redeemed.value.accessToken),
        token_type: "Bearer",
        scope: redeemed.value.scope,
      });

      return true;
    }

    return false;
  }

  return { handleRequest };
}
