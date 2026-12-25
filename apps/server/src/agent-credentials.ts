import { randomBytes } from "node:crypto";
import { Effect, Redacted, Schema } from "effect";
import {
  AccessRole,
  AgentCredentialId,
  ClientId,
  MemberId,
  OperationSeq,
  RoomId,
  ServerSeq,
  TeamId,
} from "@draftroom/core";
import { hashSecretToken } from "./access.ts";
import { StorageError, type RoomStore } from "./storage.ts";

/** Role granted to an agent credential (agents never receive team Admin privileges). */
export const AgentCredentialRole = Schema.Literals(["viewer", "editor"]);

export type AgentCredentialRole = typeof AgentCredentialRole.Type;

/** Status of a stored agent credential. */
export type AgentCredentialStatus = "active" | "revoked" | "expired";

/** Public metadata for one document-scoped agent credential (never contains raw tokens or hashes). */
export interface AgentCredentialSummary {
  readonly credentialId: AgentCredentialId;
  readonly roomId: RoomId;
  readonly teamId: TeamId;
  readonly name: string;
  /** Live effective role after capping by the creator member's current team role. */
  readonly role: AgentCredentialRole;
  /** Original role requested when the credential was created. */
  readonly grantedRole: AgentCredentialRole;
  readonly createdByMemberId: MemberId;
  readonly createdByName: string;
  readonly createdAt: number;
  readonly expiresAt: number | null;
  readonly lastUsedAt: number | null;
  readonly revokedAt: number | null;
  readonly status: AgentCredentialStatus;
}

/** Resolved active agent authorization returned on every `/mcp` request. */
export interface AgentAuthGrant {
  readonly credentialId: AgentCredentialId;
  readonly roomId: RoomId;
  readonly teamId: TeamId;
  readonly name: string;
  readonly role: AgentCredentialRole;
  readonly grantedRole: AgentCredentialRole;
  readonly createdByMemberId: MemberId;
  readonly expiresAt: number | null;
}

/** Typed failure when an agent credential does not exist or cannot be revoked by the caller. */
export class AgentCredentialNotFound extends Schema.TaggedError<
  AgentCredentialNotFound,
  { readonly brand: unique symbol }
>()("AgentCredentialNotFound", {
  credentialId: AgentCredentialId,
}) {}

/** Typed failure when an agent token is missing, invalid, revoked, expired, or its creator was removed. */
export class AgentAuthDenied extends Schema.TaggedError<
  AgentAuthDenied,
  { readonly brand: unique symbol }
>()("AgentAuthDenied", {
  reason: Schema.Literals([
    "InvalidToken",
    "TokenRevoked",
    "TokenExpired",
    "MemberRemoved",
    "RoomMissing",
  ]),
}) {}

/** Stored idempotent tool response for a previously committed MCP edit call. */
export interface McpIdempotencyRecord {
  readonly requestDigest: string;
  readonly opClientId: ClientId;
  readonly opSeq: OperationSeq;
  readonly serverSeq: ServerSeq;
  readonly responseJson: string;
}

const CredentialListRow = Schema.Struct({
  credential_id: AgentCredentialId,
  room_id: RoomId,
  team_id: TeamId,
  name: Schema.String,
  role: AgentCredentialRole,
  created_by_member_id: MemberId,
  created_by_name: Schema.String,
  creator_role: AccessRole,
  creator_removed_at: Schema.NullOr(Schema.Int),
  created_at: Schema.Int,
  expires_at: Schema.NullOr(Schema.Int),
  last_used_at: Schema.NullOr(Schema.Int),
  revoked_at: Schema.NullOr(Schema.Int),
});

const CredentialAuthRow = Schema.Struct({
  credential_id: AgentCredentialId,
  room_id: RoomId,
  team_id: TeamId,
  name: Schema.String,
  role: AgentCredentialRole,
  created_by_member_id: MemberId,
  creator_role: AccessRole,
  creator_removed_at: Schema.NullOr(Schema.Int),
  expires_at: Schema.NullOr(Schema.Int),
  revoked_at: Schema.NullOr(Schema.Int),
  room_exists: Schema.Int,
});

const CredentialIdRow = Schema.Struct({
  credential_id: AgentCredentialId,
  created_by_member_id: MemberId,
});

const NextOpSeqRow = Schema.Struct({
  next_op_seq: Schema.Int,
});

const IdempotencyRow = Schema.Struct({
  request_digest: Schema.String,
  op_client_id: ClientId,
  op_seq: OperationSeq,
  server_seq: ServerSeq,
  response_json: Schema.String,
});

const decodeCredentialListRow = Schema.decodeUnknownEffect(CredentialListRow);

const decodeCredentialAuthRow = Schema.decodeUnknownEffect(CredentialAuthRow);

const decodeCredentialIdRow = Schema.decodeUnknownEffect(CredentialIdRow);

const decodeNextOpSeqRow = Schema.decodeUnknownEffect(NextOpSeqRow);

const decodeIdempotencyRow = Schema.decodeUnknownEffect(IdempotencyRow);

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

/** Return numeric precedence for access roles (`viewer < editor < admin`). */
export function roleRank(role: AccessRole): number {
  switch (role) {
    case "viewer":
      return 0;
    case "editor":
      return 1;
    case "admin":
      return 2;
  }

  return role satisfies never;
}

/** Cap a credential's role so it never exceeds its creator member's current team role. */
export function effectiveAgentRole(
  grantedRole: AgentCredentialRole,
  creatorRole: AccessRole,
): AgentCredentialRole {
  return roleRank(creatorRole) < roleRank(grantedRole) ? "viewer" : grantedRole;
}

/** Generate a 256-bit prefixed secret token for remote MCP authentication. */
function generateAgentToken(): Redacted.Redacted {
  return Redacted.make("drmcp_" + randomBytes(32).toString("base64url"));
}

/** SQLite persistence store for document-scoped MCP agent credentials and edit idempotency. */
export interface AgentCredentialsStore {
  readonly createCredential: (input: {
    readonly roomId: RoomId;
    readonly teamId: TeamId;
    readonly name: string;
    readonly role: AgentCredentialRole;
    readonly createdByMemberId: MemberId;
    readonly expiresInMs?: number | null;
    readonly oauthCodeHash?: string | null;
  }) => Effect.Effect<
    { readonly credential: AgentCredentialSummary; readonly token: Redacted.Redacted },
    StorageError
  >;
  readonly listRoomCredentials: (
    roomId: RoomId,
  ) => Effect.Effect<readonly AgentCredentialSummary[], StorageError>;
  readonly getCredentialMeta: (
    roomId: RoomId,
    credentialId: AgentCredentialId,
  ) => Effect.Effect<
    { readonly credentialId: AgentCredentialId; readonly createdByMemberId: MemberId } | undefined,
    StorageError
  >;
  readonly revokeCredential: (
    roomId: RoomId,
    credentialId: AgentCredentialId,
  ) => Effect.Effect<void, AgentCredentialNotFound | StorageError>;
  readonly revokeMemberCredentials: (
    memberId: MemberId,
  ) => Effect.Effect<readonly AgentCredentialId[], StorageError>;
  readonly revokeByOAuthCodeHash: (
    oauthCodeHash: string,
  ) => Effect.Effect<readonly AgentCredentialId[], StorageError>;
  readonly authorizeToken: (
    token: Redacted.Redacted,
    options?: { readonly touchLastUsed?: boolean },
  ) => Effect.Effect<AgentAuthGrant, AgentAuthDenied | StorageError>;
  readonly allocateOpSeq: (
    credentialId: AgentCredentialId,
  ) => Effect.Effect<OperationSeq, StorageError>;
  readonly lookupIdempotency: (
    roomId: RoomId,
    credentialId: AgentCredentialId,
    idempotencyKey: string,
  ) => Effect.Effect<McpIdempotencyRecord | undefined, StorageError>;
  readonly recordIdempotency: (input: {
    readonly roomId: RoomId;
    readonly credentialId: AgentCredentialId;
    readonly idempotencyKey: string;
    readonly requestDigest: string;
    readonly opClientId: ClientId;
    readonly opSeq: OperationSeq;
    readonly serverSeq: ServerSeq;
    readonly responseJson: string;
  }) => Effect.Effect<void, StorageError>;
}

/** Initialize additive `agent_credentials` and `mcp_idempotency` tables on the shared SQLite handle. */
export function openAgentCredentialsStore(
  store: RoomStore,
  now: () => number = () => Date.now(),
): AgentCredentialsStore {
  const db = store.database;

  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_credentials (
      credential_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
      token_hash TEXT NOT NULL UNIQUE,
      created_by_member_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      last_used_at INTEGER,
      revoked_at INTEGER,
      oauth_code_hash TEXT,
      next_op_seq INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES teams(team_id) ON DELETE CASCADE,
      FOREIGN KEY (created_by_member_id) REFERENCES team_members(member_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_agent_credentials_room
      ON agent_credentials (room_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_agent_credentials_creator
      ON agent_credentials (created_by_member_id);

    CREATE INDEX IF NOT EXISTS idx_agent_credentials_oauth_code
      ON agent_credentials (oauth_code_hash);

    CREATE TABLE IF NOT EXISTS mcp_idempotency (
      room_id TEXT NOT NULL,
      credential_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      request_digest TEXT NOT NULL,
      op_client_id TEXT NOT NULL,
      op_seq INTEGER NOT NULL,
      server_seq INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, credential_id, idempotency_key),
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE,
      FOREIGN KEY (credential_id) REFERENCES agent_credentials(credential_id) ON DELETE CASCADE
    );
  `);

  const stmtInsertCredential = db.prepare(
    `INSERT INTO agent_credentials (
      credential_id, room_id, team_id, name, role, token_hash,
      created_by_member_id, created_at, expires_at, last_used_at, revoked_at, oauth_code_hash, next_op_seq
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 1)`,
  );

  const stmtSelectCreatorName = db.prepare(
    "SELECT display_name, role FROM team_members WHERE member_id = ?",
  );

  const stmtListRoomCredentials = db.prepare(
    `SELECT
       c.credential_id,
       c.room_id,
       c.team_id,
       c.name,
       c.role,
       c.created_by_member_id,
       m.display_name AS created_by_name,
       m.role AS creator_role,
       m.removed_at AS creator_removed_at,
       c.created_at,
       c.expires_at,
       c.last_used_at,
       c.revoked_at
     FROM agent_credentials c
     JOIN team_members m ON m.member_id = c.created_by_member_id
     WHERE c.room_id = ?
     ORDER BY c.created_at DESC`,
  );

  const stmtSelectCredentialMeta = db.prepare(
    "SELECT credential_id, created_by_member_id FROM agent_credentials WHERE room_id = ? AND credential_id = ?",
  );

  const stmtRevokeCredential = db.prepare(
    "UPDATE agent_credentials SET revoked_at = ? WHERE room_id = ? AND credential_id = ? AND revoked_at IS NULL",
  );

  const stmtSelectActiveMemberCredentials = db.prepare(
    "SELECT credential_id, created_by_member_id FROM agent_credentials WHERE created_by_member_id = ? AND revoked_at IS NULL",
  );

  const stmtRevokeMemberCredentials = db.prepare(
    "UPDATE agent_credentials SET revoked_at = ? WHERE created_by_member_id = ? AND revoked_at IS NULL",
  );

  const stmtSelectByOAuthCode = db.prepare(
    "SELECT credential_id, created_by_member_id FROM agent_credentials WHERE oauth_code_hash = ? AND revoked_at IS NULL",
  );

  const stmtRevokeByOAuthCode = db.prepare(
    "UPDATE agent_credentials SET revoked_at = ? WHERE oauth_code_hash = ? AND revoked_at IS NULL",
  );

  const stmtLookupAuth = db.prepare(
    `SELECT
       c.credential_id,
       c.room_id,
       c.team_id,
       c.name,
       c.role,
       c.created_by_member_id,
       m.role AS creator_role,
       m.removed_at AS creator_removed_at,
       c.expires_at,
       c.revoked_at,
       CASE WHEN r.room_id IS NOT NULL THEN 1 ELSE 0 END AS room_exists
     FROM agent_credentials c
     JOIN team_members m ON m.member_id = c.created_by_member_id
     LEFT JOIN rooms r ON r.room_id = c.room_id
     WHERE c.token_hash = ?`,
  );

  const stmtTouchLastUsed = db.prepare(
    "UPDATE agent_credentials SET last_used_at = ? WHERE credential_id = ?",
  );

  const stmtSelectNextOpSeq = db.prepare(
    "SELECT next_op_seq FROM agent_credentials WHERE credential_id = ?",
  );

  const stmtBumpNextOpSeq = db.prepare(
    "UPDATE agent_credentials SET next_op_seq = next_op_seq + 1 WHERE credential_id = ?",
  );

  const stmtLookupIdempotency = db.prepare(
    `SELECT request_digest, op_client_id, op_seq, server_seq, response_json
     FROM mcp_idempotency
     WHERE room_id = ? AND credential_id = ? AND idempotency_key = ?`,
  );

  const stmtInsertIdempotency = db.prepare(
    `INSERT OR IGNORE INTO mcp_idempotency (
      room_id, credential_id, idempotency_key, request_digest, op_client_id, op_seq, server_seq, response_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const CreatorLookupRow = Schema.Struct({
    display_name: Schema.String,
    role: AccessRole,
  });

  const decodeCreatorLookup = Schema.decodeUnknownEffect(CreatorLookupRow);

  const createCredential = Effect.fn("agentCredentials.createCredential")(function* (input: {
    readonly roomId: RoomId;
    readonly teamId: TeamId;
    readonly name: string;
    readonly role: AgentCredentialRole;
    readonly createdByMemberId: MemberId;
    readonly expiresInMs?: number | null;
    readonly oauthCodeHash?: string | null;
  }) {
    const ts = now();
    const credentialId = AgentCredentialId.make("ag_" + randomBytes(10).toString("base64url"));
    const token = generateAgentToken();
    const tokenHash = hashSecretToken(token);
    const cleanName = input.name.trim().slice(0, 80) || "MCP Agent";

    const expiresAt =
      input.expiresInMs !== undefined && input.expiresInMs !== null
        ? ts + Math.max(1, input.expiresInMs)
        : null;

    yield* sqlEffect("insertAgentCredential", () => {
      stmtInsertCredential.run(
        credentialId,
        input.roomId,
        input.teamId,
        cleanName,
        input.role,
        tokenHash,
        input.createdByMemberId,
        ts,
        expiresAt,
        input.oauthCodeHash ?? null,
      );
    });

    const creatorRaw = yield* sqlEffect("selectCredentialCreator", () =>
      stmtSelectCreatorName.get(input.createdByMemberId),
    );

    const creator: { readonly display_name: string; readonly role: AccessRole } =
      creatorRaw !== undefined
        ? yield* decodeStorage("decodeCredentialCreator", decodeCreatorLookup(creatorRaw))
        : { display_name: "Member", role: input.role };

    const summary: AgentCredentialSummary = {
      credentialId,
      roomId: input.roomId,
      teamId: input.teamId,
      name: cleanName,
      role: effectiveAgentRole(input.role, creator.role),
      grantedRole: input.role,
      createdByMemberId: input.createdByMemberId,
      createdByName: creator.display_name,
      createdAt: ts,
      expiresAt,
      lastUsedAt: null,
      revokedAt: null,
      status: "active",
    };

    return { credential: summary, token };
  });

  const listRoomCredentials = Effect.fn("agentCredentials.listRoomCredentials")(function* (
    roomId: RoomId,
  ) {
    const ts = now();

    const rows = yield* sqlEffect("listRoomCredentials", () => stmtListRoomCredentials.all(roomId));

    const result: AgentCredentialSummary[] = [];

    for (const raw of rows) {
      const row = yield* decodeStorage("decodeCredentialListRow", decodeCredentialListRow(raw));

      const status: AgentCredentialStatus =
        row.revoked_at !== null || row.creator_removed_at !== null
          ? "revoked"
          : row.expires_at !== null && row.expires_at <= ts
            ? "expired"
            : "active";

      result.push({
        credentialId: row.credential_id,
        roomId: row.room_id,
        teamId: row.team_id,
        name: row.name,
        role: effectiveAgentRole(row.role, row.creator_role),
        grantedRole: row.role,
        createdByMemberId: row.created_by_member_id,
        createdByName: row.created_by_name,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        lastUsedAt: row.last_used_at,
        revokedAt: row.revoked_at,
        status,
      });
    }

    return result;
  });

  const getCredentialMeta = Effect.fn("agentCredentials.getCredentialMeta")(function* (
    roomId: RoomId,
    credentialId: AgentCredentialId,
  ) {
    const raw = yield* sqlEffect("selectCredentialMeta", () =>
      stmtSelectCredentialMeta.get(roomId, credentialId),
    );

    if (raw === undefined) return undefined;
    const row = yield* decodeStorage("decodeCredentialMeta", decodeCredentialIdRow(raw));

    return {
      credentialId: row.credential_id,
      createdByMemberId: row.created_by_member_id,
    };
  });

  const revokeCredential = Effect.fn("agentCredentials.revokeCredential")(function* (
    roomId: RoomId,
    credentialId: AgentCredentialId,
  ) {
    const ts = now();

    const changes = yield* sqlEffect("revokeCredential", () => {
      const result = stmtRevokeCredential.run(ts, roomId, credentialId);

      return Number(result.changes);
    });

    if (changes === 0) {
      const existing = yield* sqlEffect("checkExistingCredential", () =>
        stmtSelectCredentialMeta.get(roomId, credentialId),
      );

      if (existing === undefined) {
        return yield* new AgentCredentialNotFound({ credentialId });
      }
    }

    return undefined;
  });

  const revokeMemberCredentials = Effect.fn("agentCredentials.revokeMemberCredentials")(function* (
    memberId: MemberId,
  ) {
    const ts = now();

    const rows = yield* sqlEffect("selectActiveMemberCredentials", () =>
      stmtSelectActiveMemberCredentials.all(memberId),
    );

    const ids: AgentCredentialId[] = [];

    for (const raw of rows) {
      const parsed = yield* decodeStorage("decodeMemberCredId", decodeCredentialIdRow(raw));
      ids.push(parsed.credential_id);
    }

    if (ids.length > 0) {
      yield* sqlEffect("revokeMemberCredentials", () => {
        stmtRevokeMemberCredentials.run(ts, memberId);
      });
    }

    return ids;
  });

  const revokeByOAuthCodeHash = Effect.fn("agentCredentials.revokeByOAuthCodeHash")(function* (
    oauthCodeHash: string,
  ) {
    const ts = now();

    const rows = yield* sqlEffect("selectOAuthCodeCredentials", () =>
      stmtSelectByOAuthCode.all(oauthCodeHash),
    );

    const ids: AgentCredentialId[] = [];

    for (const raw of rows) {
      const parsed = yield* decodeStorage("decodeOAuthCredId", decodeCredentialIdRow(raw));
      ids.push(parsed.credential_id);
    }

    if (ids.length > 0) {
      yield* sqlEffect("revokeByOAuthCode", () => {
        stmtRevokeByOAuthCode.run(ts, oauthCodeHash);
      });
    }

    return ids;
  });

  const authorizeToken = Effect.fn("agentCredentials.authorizeToken")(function* (
    token: Redacted.Redacted,
    options?: { readonly touchLastUsed?: boolean },
  ) {
    const hash = hashSecretToken(token);
    const raw = yield* sqlEffect("lookupAgentAuth", () => stmtLookupAuth.get(hash));

    if (raw === undefined) return yield* new AgentAuthDenied({ reason: "InvalidToken" });
    const row = yield* decodeStorage("decodeAgentAuth", decodeCredentialAuthRow(raw));

    if (row.revoked_at !== null) return yield* new AgentAuthDenied({ reason: "TokenRevoked" });

    if (row.creator_removed_at !== null)
      return yield* new AgentAuthDenied({ reason: "MemberRemoved" });

    const ts = now();

    if (row.expires_at !== null && row.expires_at <= ts) {
      return yield* new AgentAuthDenied({ reason: "TokenExpired" });
    }

    if (row.room_exists !== 1) return yield* new AgentAuthDenied({ reason: "RoomMissing" });

    if (options?.touchLastUsed !== false) {
      yield* sqlEffect("touchLastUsed", () => {
        stmtTouchLastUsed.run(ts, row.credential_id);
      });
    }

    return {
      credentialId: row.credential_id,
      roomId: row.room_id,
      teamId: row.team_id,
      name: row.name,
      role: effectiveAgentRole(row.role, row.creator_role),
      grantedRole: row.role,
      createdByMemberId: row.created_by_member_id,
      expiresAt: row.expires_at,
    } satisfies AgentAuthGrant;
  });

  const allocateOpSeq = Effect.fn("agentCredentials.allocateOpSeq")(function* (
    credentialId: AgentCredentialId,
  ) {
    yield* sqlEffect("beginOpSeqTx", () => {
      db.exec("BEGIN IMMEDIATE");
    });

    return yield* Effect.gen(function* () {
      const raw = yield* sqlEffect("selectNextOpSeq", () => stmtSelectNextOpSeq.get(credentialId));
      const row = yield* decodeStorage("decodeNextOpSeq", decodeNextOpSeqRow(raw));

      yield* sqlEffect("bumpNextOpSeq", () => {
        stmtBumpNextOpSeq.run(credentialId);
      });

      return OperationSeq.make(row.next_op_seq);
    }).pipe(
      Effect.tap(() =>
        sqlEffect("commitOpSeqTx", () => {
          db.exec("COMMIT");
        }),
      ),
      Effect.onError(() =>
        Effect.sync(() => {
          if (db.isTransaction) db.exec("ROLLBACK");
        }),
      ),
    );
  });

  const lookupIdempotency = Effect.fn("agentCredentials.lookupIdempotency")(function* (
    roomId: RoomId,
    credentialId: AgentCredentialId,
    idempotencyKey: string,
  ) {
    const raw = yield* sqlEffect("lookupIdempotency", () =>
      stmtLookupIdempotency.get(roomId, credentialId, idempotencyKey),
    );

    if (raw === undefined) return undefined;
    const row = yield* decodeStorage("decodeIdempotency", decodeIdempotencyRow(raw));

    return {
      requestDigest: row.request_digest,
      opClientId: row.op_client_id,
      opSeq: row.op_seq,
      serverSeq: row.server_seq,
      responseJson: row.response_json,
    } satisfies McpIdempotencyRecord;
  });

  const recordIdempotency = Effect.fn("agentCredentials.recordIdempotency")(function* (input: {
    readonly roomId: RoomId;
    readonly credentialId: AgentCredentialId;
    readonly idempotencyKey: string;
    readonly requestDigest: string;
    readonly opClientId: ClientId;
    readonly opSeq: OperationSeq;
    readonly serverSeq: ServerSeq;
    readonly responseJson: string;
  }) {
    const ts = now();

    yield* sqlEffect("insertIdempotency", () => {
      stmtInsertIdempotency.run(
        input.roomId,
        input.credentialId,
        input.idempotencyKey,
        input.requestDigest,
        input.opClientId,
        input.opSeq,
        input.serverSeq,
        input.responseJson,
        ts,
      );
    });
  });

  return {
    createCredential: (input) => store.exclusive(createCredential(input)),
    listRoomCredentials: (roomId) => store.exclusive(listRoomCredentials(roomId)),
    getCredentialMeta: (roomId, credentialId) =>
      store.exclusive(getCredentialMeta(roomId, credentialId)),
    revokeCredential: (roomId, credentialId) =>
      store.exclusive(revokeCredential(roomId, credentialId)),
    revokeMemberCredentials: (memberId) => store.exclusive(revokeMemberCredentials(memberId)),
    revokeByOAuthCodeHash: (oauthCodeHash) => store.exclusive(revokeByOAuthCodeHash(oauthCodeHash)),
    authorizeToken: (token, options) => store.exclusive(authorizeToken(token, options)),
    allocateOpSeq: (credentialId) => store.exclusive(allocateOpSeq(credentialId)),
    lookupIdempotency: (roomId, credentialId, key) =>
      store.exclusive(lookupIdempotency(roomId, credentialId, key)),
    recordIdempotency: (input) => store.exclusive(recordIdempotency(input)),
  };
}
