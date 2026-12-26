import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Effect, Redacted, Schema } from "effect";
import { AccessRole, AgentCredentialId, MemberId, RoomId, TeamId } from "@draftroom/core";
import { hashSecretToken } from "./access.ts";
import { AgentCredentialRole, roleRank, type AgentCredentialsStore } from "./agent-credentials.ts";
import { StorageError, type RoomStore } from "./storage.ts";

const DEFAULT_CODE_TTL_MS = 60_000;

const DEFAULT_MAX_CLIENTS = 256;

/** Leaves time to finish a sign-in before an unused registration can be removed. */
const CLIENT_IDLE_MS = 60 * 60 * 1000;

const loopbackRedirectHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

const pkceChallengePattern = /^[A-Za-z0-9_-]{43}$/;

const pkceVerifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;

/** Registered OAuth 2.1 public client metadata. */
export interface OAuthClientRecord {
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly createdAt: number;
}

/** Returned when OAuth client registration payload or redirect URIs are invalid. */
export class OAuthInvalidClient extends Schema.TaggedError<
  OAuthInvalidClient,
  { readonly brand: unique symbol }
>()("OAuthInvalidClient", {
  reason: Schema.String,
}) {}

/** Returned when client registration limit is reached. */
export class OAuthClientLimitReached extends Schema.TaggedError<
  OAuthClientLimitReached,
  { readonly brand: unique symbol }
>()("OAuthClientLimitReached", {}) {}

/** Returned when an authorization code redemption fails (expired, invalid, PKCE mismatch, etc.). */
export class OAuthInvalidGrant extends Schema.TaggedError<
  OAuthInvalidGrant,
  { readonly brand: unique symbol }
>()("OAuthInvalidGrant", {
  reason: Schema.String,
}) {}

/** Returned when an already-used authorization code is replayed (triggers credential revocation). */
export class OAuthCodeReplayed extends Schema.TaggedError<
  OAuthCodeReplayed,
  { readonly brand: unique symbol }
>()("OAuthCodeReplayed", {
  revokedCredentialIds: Schema.Array(AgentCredentialId),
}) {}

const ClientRow = Schema.Struct({
  client_id: Schema.String,
  client_name: Schema.String,
  redirect_uris_json: Schema.String,
  created_at: Schema.Int,
});

const RedirectUrisSchema = Schema.fromJsonString(Schema.NonEmptyArray(Schema.NonEmptyString));

const CountRow = Schema.Struct({ count: Schema.Int });

const CodeRow = Schema.Struct({
  code_hash: Schema.String,
  client_id: Schema.String,
  client_name: Schema.String,
  redirect_uri: Schema.String,
  code_challenge: Schema.String,
  room_id: RoomId,
  team_id: TeamId,
  member_id: MemberId,
  role: AgentCredentialRole,
  scope: Schema.String,
  resource: Schema.NullOr(Schema.String),
  expires_at: Schema.Int,
  used_at: Schema.NullOr(Schema.Int),
  member_role: AccessRole,
  member_removed_at: Schema.NullOr(Schema.Int),
});

const decodeClientRow = Schema.decodeUnknownEffect(ClientRow);

const decodeRedirectUris = Schema.decodeUnknownEffect(RedirectUrisSchema);

const decodeCountRow = Schema.decodeUnknownEffect(CountRow);

const decodeCodeRow = Schema.decodeUnknownEffect(CodeRow);

function sqlEffect<A>(operation: string, fn: () => A): Effect.Effect<A, StorageError> {
  return Effect.try({
    try: fn,
    catch: (error) =>
      new StorageError({
        operation,
        reason: error instanceof Error ? error.message : "SQLite error",
      }),
  });
}

function decodeStorage<A>(
  operation: string,
  effect: Effect.Effect<A, Schema.SchemaError>,
): Effect.Effect<A, StorageError> {
  return effect.pipe(
    Effect.mapError((error) => new StorageError({ operation, reason: error.message })),
  );
}

/**
 * Validate an OAuth 2.1 redirect URI:
 * - Must be a valid absolute URL without fragment (`#`).
 * - Must use `https:` OR loopback `http:` (`127.0.0.1`, `localhost`, `[::1]`).
 * - Never allows wildcards, `javascript:`, `data:`, or non-loopback plaintext `http:`.
 */
export function isSafeOAuthRedirectUri(raw: string): boolean {
  const trimmed = raw.trim();

  if (trimmed.length === 0 || trimmed.length > 2048 || trimmed !== raw) return false;

  if (trimmed.includes("#") || trimmed.includes("*")) return false;

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.hash !== "") return false;

  if (parsed.username !== "" || parsed.password !== "") return false;

  if (parsed.protocol === "https:") return parsed.hostname.length > 0;

  if (parsed.protocol === "http:") {
    return loopbackRedirectHosts.has(parsed.hostname.toLowerCase());
  }

  return false;
}

/** Validate a PKCE `S256` code challenge (43-character base64url SHA-256 digest). */
export function isValidPkceChallenge(challenge: string): boolean {
  return pkceChallengePattern.test(challenge);
}

/** Verify a PKCE `S256` code verifier against a stored challenge using constant-time comparison. */
function verifyPkceS256(verifier: Redacted.Redacted, expectedChallenge: string): boolean {
  const raw = Redacted.value(verifier);

  if (!pkceVerifierPattern.test(raw)) return false;

  const computed = createHash("sha256").update(raw, "ascii").digest("base64url");
  const a = Buffer.from(computed, "ascii");
  const b = Buffer.from(expectedChallenge, "ascii");

  return a.length === b.length && timingSafeEqual(a, b);
}

/** SQLite persistence store for OAuth 2.1 public clients and single-use PKCE authorization codes. */
export interface OAuthStore {
  readonly registerClient: (input: {
    readonly clientName: string;
    readonly redirectUris: readonly string[];
  }) => Effect.Effect<
    OAuthClientRecord,
    OAuthInvalidClient | OAuthClientLimitReached | StorageError
  >;
  readonly getClient: (
    clientId: string,
  ) => Effect.Effect<OAuthClientRecord | undefined, StorageError>;
  readonly issueCode: (input: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly codeChallenge: string;
    readonly roomId: RoomId;
    readonly teamId: TeamId;
    readonly memberId: MemberId;
    readonly role: AgentCredentialRole;
    readonly scope: string;
    readonly resource: string | null;
    readonly ttlMs?: number;
  }) => Effect.Effect<Redacted.Redacted, StorageError>;
  readonly redeemCode: (input: {
    readonly code: Redacted.Redacted;
    readonly clientId: string;
    readonly redirectUri: string;
    readonly codeVerifier: Redacted.Redacted;
    readonly resource?: string | null;
  }) => Effect.Effect<
    {
      readonly accessToken: Redacted.Redacted;
      readonly credentialId: AgentCredentialId;
      readonly scope: string;
    },
    OAuthInvalidGrant | OAuthCodeReplayed | StorageError
  >;
}

/** Initialize additive `oauth_clients` and `oauth_codes` tables on the shared SQLite handle. */
export function openOAuthStore(
  store: RoomStore,
  agentCredentials: AgentCredentialsStore,
  options?: {
    readonly now?: () => number;
    readonly maxClients?: number;
    readonly codeTtlMs?: number;
  },
): OAuthStore {
  const db = store.database;
  const now = options?.now ?? (() => Date.now());
  const maxClients = options?.maxClients ?? DEFAULT_MAX_CLIENTS;
  const defaultCodeTtlMs = options?.codeTtlMs ?? DEFAULT_CODE_TTL_MS;

  db.exec(`
    CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      redirect_uris_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      room_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
      scope TEXT NOT NULL,
      resource TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES teams(team_id) ON DELETE CASCADE,
      FOREIGN KEY (member_id) REFERENCES team_members(member_id) ON DELETE CASCADE
    );
  `);

  const stmtCountClients = db.prepare("SELECT COUNT(*) AS count FROM oauth_clients");

  // Anyone can register a client, so registrations without live access must not fill the table.
  const stmtDeleteIdleClients = db.prepare(
    `DELETE FROM oauth_clients
     WHERE created_at < ?
       AND NOT EXISTS (
         SELECT 1
         FROM oauth_codes o
         LEFT JOIN agent_credentials a ON a.oauth_code_hash = o.code_hash
         WHERE o.client_id = oauth_clients.client_id
           AND ((o.used_at IS NULL AND o.expires_at > ?)
             OR (a.credential_id IS NOT NULL AND a.revoked_at IS NULL
               AND (a.expires_at IS NULL OR a.expires_at > ?)))
       )`,
  );

  const stmtInsertClient = db.prepare(
    "INSERT INTO oauth_clients (client_id, client_name, redirect_uris_json, created_at) VALUES (?, ?, ?, ?)",
  );

  const stmtSelectClient = db.prepare(
    "SELECT client_id, client_name, redirect_uris_json, created_at FROM oauth_clients WHERE client_id = ?",
  );

  const stmtInsertCode = db.prepare(
    `INSERT INTO oauth_codes (
      code_hash, client_id, redirect_uri, code_challenge, room_id, team_id, member_id,
      role, scope, resource, created_at, expires_at, used_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  );

  const stmtSelectCode = db.prepare(
    `SELECT
       o.code_hash,
       o.client_id,
       c.client_name,
       o.redirect_uri,
       o.code_challenge,
       o.room_id,
       o.team_id,
       o.member_id,
       o.role,
       o.scope,
       o.resource,
       o.expires_at,
       o.used_at,
       m.role AS member_role,
       m.removed_at AS member_removed_at
     FROM oauth_codes o
     JOIN oauth_clients c ON c.client_id = o.client_id
     JOIN team_members m ON m.member_id = o.member_id
     WHERE o.code_hash = ?`,
  );

  const stmtMarkCodeUsed = db.prepare(
    "UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL",
  );

  const stmtPruneExpiredCodes = db.prepare(
    "DELETE FROM oauth_codes WHERE expires_at < ? AND used_at IS NULL",
  );

  const registerClient = Effect.fn("oauth.registerClient")(function* (input: {
    readonly clientName: string;
    readonly redirectUris: readonly string[];
  }) {
    const cleanName = input.clientName.trim().slice(0, 80);

    if (cleanName.length === 0) {
      return yield* new OAuthInvalidClient({ reason: "client_name must be non-empty" });
    }

    if (input.redirectUris.length === 0 || input.redirectUris.length > 10) {
      return yield* new OAuthInvalidClient({
        reason: "Provide between 1 and 10 redirect_uris",
      });
    }

    const deduped: string[] = [];
    const seen = new Set<string>();

    for (const uri of input.redirectUris) {
      if (!isSafeOAuthRedirectUri(uri)) {
        return yield* new OAuthInvalidClient({
          reason: "Redirect URIs must use https:// or loopback http:// without fragments",
        });
      }

      if (!seen.has(uri)) {
        seen.add(uri);
        deduped.push(uri);
      }
    }

    const ts = now();

    const countRaw = yield* sqlEffect("countOAuthClients", () => {
      stmtDeleteIdleClients.run(ts - CLIENT_IDLE_MS, ts, ts);

      return stmtCountClients.get();
    });

    const countRow = yield* decodeStorage("decodeOAuthClientCount", decodeCountRow(countRaw));

    if (countRow.count >= maxClients) {
      return yield* new OAuthClientLimitReached();
    }

    const clientId = "cl_" + randomBytes(12).toString("base64url");

    yield* sqlEffect("insertOAuthClient", () => {
      stmtInsertClient.run(clientId, cleanName, JSON.stringify(deduped), ts);
    });

    return {
      clientId,
      clientName: cleanName,
      redirectUris: deduped,
      createdAt: ts,
    } satisfies OAuthClientRecord;
  });

  const getClient = Effect.fn("oauth.getClient")(function* (clientId: string) {
    const raw = yield* sqlEffect("selectOAuthClient", () => stmtSelectClient.get(clientId));

    if (raw === undefined) return undefined;
    const row = yield* decodeStorage("decodeOAuthClient", decodeClientRow(raw));

    const redirectUris = yield* decodeStorage(
      "decodeOAuthRedirectUris",
      decodeRedirectUris(row.redirect_uris_json),
    );

    return {
      clientId: row.client_id,
      clientName: row.client_name,
      redirectUris,
      createdAt: row.created_at,
    } satisfies OAuthClientRecord;
  });

  const issueCode = Effect.fn("oauth.issueCode")(function* (input: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly codeChallenge: string;
    readonly roomId: RoomId;
    readonly teamId: TeamId;
    readonly memberId: MemberId;
    readonly role: AgentCredentialRole;
    readonly scope: string;
    readonly resource: string | null;
    readonly ttlMs?: number;
  }) {
    const code = Redacted.make(randomBytes(32).toString("base64url"));
    const codeHash = hashSecretToken(code);
    const ts = now();
    const expiresAt = ts + Math.max(1_000, input.ttlMs ?? defaultCodeTtlMs);

    yield* sqlEffect("insertOAuthCode", () => {
      stmtPruneExpiredCodes.run(ts - 60_000);
      stmtInsertCode.run(
        codeHash,
        input.clientId,
        input.redirectUri,
        input.codeChallenge,
        input.roomId,
        input.teamId,
        input.memberId,
        input.role,
        input.scope,
        input.resource,
        ts,
        expiresAt,
      );
    });

    return code;
  });

  const redeemCode = Effect.fn("oauth.redeemCode")(function* (input: {
    readonly code: Redacted.Redacted;
    readonly clientId: string;
    readonly redirectUri: string;
    readonly codeVerifier: Redacted.Redacted;
    readonly resource?: string | null;
  }) {
    const codeHash = hashSecretToken(input.code);
    const ts = now();

    const raw = yield* sqlEffect("selectOAuthCode", () => stmtSelectCode.get(codeHash));

    if (raw === undefined) {
      return yield* new OAuthInvalidGrant({ reason: "Invalid or unknown authorization code" });
    }

    const row = yield* decodeStorage("decodeOAuthCode", decodeCodeRow(raw));

    if (row.used_at !== null) {
      const revokedIds = yield* agentCredentials.held.revokeByOAuthCodeHash(codeHash);

      return yield* new OAuthCodeReplayed({ revokedCredentialIds: [...revokedIds] });
    }

    if (row.expires_at <= ts) {
      yield* sqlEffect("markExpiredCodeUsed", () => {
        stmtMarkCodeUsed.run(ts, codeHash);
      });

      return yield* new OAuthInvalidGrant({ reason: "Authorization code has expired" });
    }

    if (row.client_id !== input.clientId || row.redirect_uri !== input.redirectUri) {
      return yield* new OAuthInvalidGrant({
        reason: "Client ID or redirect URI does not match the authorization request",
      });
    }

    if (
      row.resource !== null &&
      input.resource !== undefined &&
      input.resource !== null &&
      row.resource !== input.resource
    ) {
      return yield* new OAuthInvalidGrant({ reason: "Resource mismatch" });
    }

    if (!verifyPkceS256(input.codeVerifier, row.code_challenge)) {
      return yield* new OAuthInvalidGrant({ reason: "PKCE code_verifier verification failed" });
    }

    if (row.member_removed_at !== null || roleRank(row.member_role) < roleRank(row.role)) {
      yield* sqlEffect("markInvalidMemberCodeUsed", () => {
        stmtMarkCodeUsed.run(ts, codeHash);
      });

      return yield* new OAuthInvalidGrant({
        reason: "Authorizing member no longer holds the requested role",
      });
    }

    const marked = yield* sqlEffect("markCodeUsed", () => {
      const res = stmtMarkCodeUsed.run(ts, codeHash);

      return Number(res.changes);
    });

    if (marked !== 1) {
      const revokedIds = yield* agentCredentials.held.revokeByOAuthCodeHash(codeHash);

      return yield* new OAuthCodeReplayed({ revokedCredentialIds: [...revokedIds] });
    }

    const created = yield* agentCredentials.held.createCredential({
      roomId: row.room_id,
      teamId: row.team_id,
      name: row.client_name,
      role: row.role,
      createdByMemberId: row.member_id,
      oauthCodeHash: codeHash,
    });

    return {
      accessToken: created.token,
      credentialId: created.credential.credentialId,
      scope: row.scope,
    };
  });

  return {
    registerClient: (input) => store.exclusive(registerClient(input)),
    getClient: (clientId) => store.exclusive(getClient(clientId)),
    issueCode: (input) => store.exclusive(issueCode(input)),
    redeemCode: (input) => store.exclusive(redeemCode(input)),
  };
}
