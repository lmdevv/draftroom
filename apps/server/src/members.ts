import { randomBytes } from "node:crypto";
import { Effect, Redacted, Schema } from "effect";
import {
  AccessRole,
  EmailAddress,
  LinkAccess,
  MemberId,
  PrincipalId,
  RoomId,
  ShareLinkId,
  TeamId,
} from "@draftroom/core";
import { hashSecretToken } from "./access.ts";
import { StorageError, type RoomStore } from "./storage.ts";

const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Returned when a target team member does not exist or has already been removed. */
export class MemberNotFound extends Schema.TaggedError<
  MemberNotFound,
  { readonly brand: unique symbol }
>()("MemberNotFound", {
  memberId: MemberId,
}) {}

/** Returned when attempting to remove or demote the last active Admin on a team. */
export class LastAdminRequired extends Schema.TaggedError<
  LastAdminRequired,
  { readonly brand: unique symbol }
>()("LastAdminRequired", {
  teamId: TeamId,
}) {}

/** Returned when a room does not yet have a team/sharing configuration attached. */
export class RoomSharingNotFound extends Schema.TaggedError<
  RoomSharingNotFound,
  { readonly brand: unique symbol }
>()("RoomSharingNotFound", {
  roomId: RoomId,
}) {}

/** Public summary of an active team member (never contains tokens or hashes). */
export interface TeamMemberRecord {
  readonly memberId: MemberId;
  readonly teamId: TeamId;
  readonly principalId: PrincipalId;
  readonly email: EmailAddress;
  readonly displayName: string;
  readonly role: AccessRole;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Public metadata for an active share link (view-only token is kept readable for team members). */
export interface ActiveShareLinkInfo {
  readonly linkId: ShareLinkId;
  readonly token?: Redacted.Redacted;
  readonly createdAt: number;
  readonly expiresAt: number | null;
}

/** Room sharing configuration with team metadata and optional active share link info. */
export interface RoomSharingInfo {
  readonly roomId: RoomId;
  readonly teamId: TeamId;
  readonly teamName: string;
  readonly linkAccess: LinkAccess;
  readonly activeShareLink: ActiveShareLinkInfo | null;
}

/** Result of resolving a member session token. */
export type SessionLookupResult =
  | {
      readonly status: "active";
      readonly sessionHash: string;
      readonly expiresAt: number;
      readonly member: TeamMemberRecord;
    }
  | { readonly status: "revoked" | "expired" | "removed" };

/** Result of resolving a room share link token. */
export type ShareLinkLookupResult =
  | {
      readonly status: "active";
      readonly linkId: ShareLinkId;
      readonly roomId: RoomId;
      readonly teamId: TeamId;
      readonly linkAccess: LinkAccess;
      readonly expiresAt: number | null;
    }
  | {
      readonly status: "revoked" | "expired";
      readonly linkId: ShareLinkId;
      readonly roomId: RoomId;
    };

const CredentialCountRow = Schema.Struct({ count: Schema.Int });

const CredentialFoundRow = Schema.Struct({ credential_id: Schema.String });

const MemberRow = Schema.Struct({
  member_id: MemberId,
  team_id: TeamId,
  email: EmailAddress,
  display_name: Schema.String,
  role: AccessRole,
  removed_at: Schema.NullOr(Schema.Int),
  created_at: Schema.Int,
  updated_at: Schema.Int,
});

const SessionRow = Schema.Struct({
  token_hash: Schema.String,
  member_id: MemberId,
  team_id: TeamId,
  expires_at: Schema.Int,
  revoked_at: Schema.NullOr(Schema.Int),
});

const RoomSharingRow = Schema.Struct({
  room_id: RoomId,
  team_id: TeamId,
  team_name: Schema.String,
  link_access: LinkAccess,
});

const ShareLinkRow = Schema.Struct({
  link_id: ShareLinkId,
  room_id: RoomId,
  share_token: Schema.NullOr(Schema.String),
  created_at: Schema.Int,
  revoked_at: Schema.NullOr(Schema.Int),
  expires_at: Schema.NullOr(Schema.Int),
});

const TableColumnRow = Schema.Struct({ name: Schema.String });

const ShareLinkLookupRow = Schema.Struct({
  link_id: ShareLinkId,
  room_id: RoomId,
  team_id: TeamId,
  link_access: LinkAccess,
  revoked_at: Schema.NullOr(Schema.Int),
  expires_at: Schema.NullOr(Schema.Int),
});

const ActiveLinkIdRow = Schema.Struct({ link_id: ShareLinkId });

const TeamRoomsRow = Schema.Struct({ room_id: RoomId });

const decodeCredentialCount = Schema.decodeUnknownEffect(CredentialCountRow);

const decodeCredentialFound = Schema.decodeUnknownEffect(CredentialFoundRow);

const decodeMemberRow = Schema.decodeUnknownEffect(MemberRow);

const decodeSessionRow = Schema.decodeUnknownEffect(SessionRow);

const decodeRoomSharingRow = Schema.decodeUnknownEffect(RoomSharingRow);

const decodeShareLinkRow = Schema.decodeUnknownEffect(ShareLinkRow);

const decodeTableColumnRows = Schema.decodeUnknownSync(Schema.Array(TableColumnRow));

const decodeShareLinkLookupRow = Schema.decodeUnknownEffect(ShareLinkLookupRow);

const decodeActiveLinkIdRow = Schema.decodeUnknownEffect(ActiveLinkIdRow);

const decodeTeamRoomsRow = Schema.decodeUnknownEffect(TeamRoomsRow);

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

/** Generate a 256-bit cryptographically random URL-safe secret token wrapped in `Redacted`. */
export function generateSecretToken(): Redacted.Redacted {
  return Redacted.make(randomBytes(32).toString("base64url"));
}

/** Construct the canonical stable `PrincipalId` for a team member. */
function memberPrincipalId(memberId: MemberId): PrincipalId {
  return PrincipalId.make("member:" + memberId);
}

function toMemberRecord(row: typeof MemberRow.Type): TeamMemberRecord {
  return {
    memberId: row.member_id,
    teamId: row.team_id,
    principalId: memberPrincipalId(row.member_id),
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Cohesive SQLite persistence store for teams, members, sessions, share links, room sharing
 * policies, and hashed server admin credentials.
 */
export interface MembersStore {
  readonly ensureServerAdminCredential: (
    configured?: Redacted.Redacted,
  ) => Effect.Effect<{ readonly createdToken: Redacted.Redacted | null }, StorageError>;
  readonly verifyServerAdminCredential: (
    token: Redacted.Redacted,
  ) => Effect.Effect<boolean, StorageError>;
  readonly createTeamWithOwner: (input: {
    readonly teamName: string;
    readonly ownerEmail: EmailAddress;
    readonly ownerName: string;
    readonly sessionTtlMs?: number;
  }) => Effect.Effect<
    {
      readonly teamId: TeamId;
      readonly member: TeamMemberRecord;
      readonly sessionToken: Redacted.Redacted;
    },
    StorageError
  >;
  readonly attachRoomToTeam: (input: {
    readonly roomId: RoomId;
    readonly teamId: TeamId;
    readonly linkAccess: LinkAccess;
    readonly createdBy: PrincipalId;
    readonly shareLinkExpiresInMs?: number | null;
  }) => Effect.Effect<
    {
      readonly linkId: ShareLinkId;
      readonly shareToken: Redacted.Redacted;
      readonly createdAt: number;
      readonly expiresAt: number | null;
    },
    StorageError
  >;
  readonly getRoomSharing: (
    roomId: RoomId,
  ) => Effect.Effect<RoomSharingInfo | undefined, StorageError>;
  readonly listTeamRooms: (teamId: TeamId) => Effect.Effect<readonly RoomId[], StorageError>;
  readonly listTeamMembers: (
    teamId: TeamId,
  ) => Effect.Effect<readonly TeamMemberRecord[], StorageError>;
  readonly updateRoomLinkAccess: (input: {
    readonly roomId: RoomId;
    readonly linkAccess: LinkAccess;
    readonly actor: PrincipalId;
  }) => Effect.Effect<
    {
      readonly linkAccess: LinkAccess;
      readonly createdShareLink: {
        readonly linkId: ShareLinkId;
        readonly token: Redacted.Redacted;
        readonly createdAt: number;
        readonly expiresAt: number | null;
      } | null;
    },
    RoomSharingNotFound | StorageError
  >;
  readonly rotateShareLink: (input: {
    readonly roomId: RoomId;
    readonly actor: PrincipalId;
    readonly expiresInMs?: number | null;
  }) => Effect.Effect<
    {
      readonly revokedLinkIds: readonly ShareLinkId[];
      readonly linkId: ShareLinkId;
      readonly token: Redacted.Redacted;
      readonly createdAt: number;
      readonly expiresAt: number | null;
    },
    RoomSharingNotFound | StorageError
  >;
  readonly revokeShareLinks: (
    roomId: RoomId,
  ) => Effect.Effect<readonly ShareLinkId[], RoomSharingNotFound | StorageError>;
  readonly updateMemberRole: (input: {
    readonly teamId: TeamId;
    readonly memberId: MemberId;
    readonly role: AccessRole;
  }) => Effect.Effect<TeamMemberRecord, MemberNotFound | LastAdminRequired | StorageError>;
  readonly removeMember: (input: {
    readonly teamId: TeamId;
    readonly memberId: MemberId;
  }) => Effect.Effect<
    { readonly memberId: MemberId; readonly teamId: TeamId; readonly principalId: PrincipalId },
    MemberNotFound | LastAdminRequired | StorageError
  >;
  readonly lookupSession: (
    token: Redacted.Redacted,
  ) => Effect.Effect<SessionLookupResult | undefined, StorageError>;
  readonly revokeSession: (
    token: Redacted.Redacted,
  ) => Effect.Effect<{ readonly sessionHash: string; readonly revoked: boolean }, StorageError>;
  readonly lookupShareLink: (
    token: Redacted.Redacted,
  ) => Effect.Effect<ShareLinkLookupResult | undefined, StorageError>;
  readonly upsertMemberAndIssueSessionTx: (input: {
    readonly teamId: TeamId;
    readonly email: EmailAddress;
    readonly displayName: string;
    readonly role: AccessRole;
    readonly sessionTtlMs?: number;
  }) => Effect.Effect<
    { readonly member: TeamMemberRecord; readonly sessionToken: Redacted.Redacted },
    StorageError
  >;
}

/** Initialize additive sharing/member SQLite tables on an existing `RoomStore`. */
export function openMembersStore(
  store: RoomStore,
  now: () => number = () => Date.now(),
): MembersStore {
  const db = store.database;

  db.exec(`
    CREATE TABLE IF NOT EXISTS server_credentials (
      credential_id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teams (
      team_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_members (
      member_id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      email TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
      removed_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (team_id, email),
      FOREIGN KEY (team_id) REFERENCES teams(team_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS member_sessions (
      token_hash TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      FOREIGN KEY (member_id) REFERENCES team_members(member_id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES teams(team_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS room_sharing (
      room_id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      link_access TEXT NOT NULL CHECK (link_access IN ('anyone', 'team')),
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES teams(team_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS share_links (
      link_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      share_token TEXT,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER,
      expires_at INTEGER,
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );
  `);

  const shareLinkColumns = decodeTableColumnRows(
    db.prepare("PRAGMA table_info(share_links)").all(),
  );

  if (!shareLinkColumns.some((col) => col.name === "share_token")) {
    db.exec("ALTER TABLE share_links ADD COLUMN share_token TEXT");
  }

  const stmtCountCreds = db.prepare("SELECT COUNT(*) AS count FROM server_credentials");

  const stmtFindCred = db.prepare(
    "SELECT credential_id FROM server_credentials WHERE token_hash = ?",
  );

  const stmtInsertCred = db.prepare(
    "INSERT OR IGNORE INTO server_credentials (credential_id, token_hash, created_at) VALUES (?, ?, ?)",
  );

  const stmtInsertTeam = db.prepare(
    "INSERT INTO teams (team_id, name, created_at) VALUES (?, ?, ?)",
  );

  const stmtInsertMember = db.prepare(
    "INSERT INTO team_members (member_id, team_id, email, display_name, role, removed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)",
  );

  const stmtSelectMemberById = db.prepare(
    "SELECT member_id, team_id, email, display_name, role, removed_at, created_at, updated_at FROM team_members WHERE member_id = ?",
  );

  const stmtSelectMemberByEmail = db.prepare(
    "SELECT member_id, team_id, email, display_name, role, removed_at, created_at, updated_at FROM team_members WHERE team_id = ? AND email = ?",
  );

  const stmtListActiveMembers = db.prepare(
    "SELECT member_id, team_id, email, display_name, role, removed_at, created_at, updated_at FROM team_members WHERE team_id = ? AND removed_at IS NULL ORDER BY created_at ASC",
  );

  const stmtCountActiveAdmins = db.prepare(
    "SELECT COUNT(*) AS count FROM team_members WHERE team_id = ? AND role = 'admin' AND removed_at IS NULL",
  );

  const stmtUpdateMemberRole = db.prepare(
    "UPDATE team_members SET role = ?, updated_at = ? WHERE member_id = ? AND team_id = ? AND removed_at IS NULL",
  );

  const stmtRestoreMember = db.prepare(
    "UPDATE team_members SET display_name = ?, role = ?, removed_at = NULL, updated_at = ? WHERE member_id = ?",
  );

  const stmtRemoveMember = db.prepare(
    "UPDATE team_members SET removed_at = ?, updated_at = ? WHERE member_id = ? AND team_id = ? AND removed_at IS NULL",
  );

  const stmtInsertSession = db.prepare(
    "INSERT INTO member_sessions (token_hash, member_id, team_id, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)",
  );

  const stmtSelectSession = db.prepare(
    "SELECT token_hash, member_id, team_id, expires_at, revoked_at FROM member_sessions WHERE token_hash = ?",
  );

  const stmtRevokeMemberSessions = db.prepare(
    "UPDATE member_sessions SET revoked_at = ? WHERE member_id = ? AND revoked_at IS NULL",
  );

  const stmtRevokeOneSession = db.prepare(
    "UPDATE member_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
  );

  const stmtInsertRoomSharing = db.prepare(
    "INSERT INTO room_sharing (room_id, team_id, link_access, updated_at) VALUES (?, ?, ?, ?)",
  );

  const stmtSelectRoomSharing = db.prepare(
    `SELECT rs.room_id, rs.team_id, t.name AS team_name, rs.link_access
     FROM room_sharing rs
     JOIN teams t ON t.team_id = rs.team_id
     WHERE rs.room_id = ?`,
  );

  const stmtUpdateLinkAccess = db.prepare(
    "UPDATE room_sharing SET link_access = ?, updated_at = ? WHERE room_id = ?",
  );

  const stmtListTeamRooms = db.prepare("SELECT room_id FROM room_sharing WHERE team_id = ?");

  const stmtInsertShareLink = db.prepare(
    "INSERT INTO share_links (link_id, room_id, token_hash, share_token, created_by, created_at, revoked_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)",
  );

  const stmtSelectActiveShareLink = db.prepare(
    "SELECT link_id, room_id, share_token, created_at, revoked_at, expires_at FROM share_links WHERE room_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1",
  );

  const stmtSelectAllActiveShareLinks = db.prepare(
    "SELECT link_id FROM share_links WHERE room_id = ? AND revoked_at IS NULL",
  );

  const stmtRevokeActiveShareLinks = db.prepare(
    "UPDATE share_links SET revoked_at = ?, share_token = NULL WHERE room_id = ? AND revoked_at IS NULL",
  );

  const stmtLookupShareLink = db.prepare(
    `SELECT sl.link_id, sl.room_id, rs.team_id, rs.link_access, sl.revoked_at, sl.expires_at
     FROM share_links sl
     JOIN room_sharing rs ON rs.room_id = sl.room_id
     WHERE sl.token_hash = ?`,
  );

  function inTx<A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E | StorageError> {
    return Effect.gen(function* () {
      yield* sqlEffect("beginTransaction", () => {
        db.exec("BEGIN IMMEDIATE");
      });

      return yield* work.pipe(
        Effect.tap(() =>
          sqlEffect("commitTransaction", () => {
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
  }

  const ensureServerAdminCredential = Effect.fn("members.ensureServerAdminCredential")(function* (
    configured?: Redacted.Redacted,
  ) {
    return yield* inTx(
      Effect.gen(function* () {
        const ts = now();

        if (configured !== undefined) {
          const hash = hashSecretToken(configured);
          const existing = yield* sqlEffect("findServerCred", () => stmtFindCred.get(hash));

          if (existing === undefined) {
            const credId = "cred_" + randomBytes(8).toString("base64url");

            yield* sqlEffect("insertConfiguredCred", () => {
              stmtInsertCred.run(credId, hash, ts);
            });
          }

          return { createdToken: configured };
        }

        const countRaw = yield* sqlEffect("countServerCreds", () => stmtCountCreds.get());
        const countRow = yield* decodeStorage("decodeCredCount", decodeCredentialCount(countRaw));

        if (countRow.count > 0) return { createdToken: null };

        const generated = generateSecretToken();
        const credId = "cred_" + randomBytes(8).toString("base64url");

        yield* sqlEffect("insertGeneratedCred", () => {
          stmtInsertCred.run(credId, hashSecretToken(generated), ts);
        });

        return { createdToken: generated };
      }),
    );
  });

  const verifyServerAdminCredential = Effect.fn("members.verifyServerAdminCredential")(function* (
    token: Redacted.Redacted,
  ) {
    const raw = yield* sqlEffect("verifyServerCred", () =>
      stmtFindCred.get(hashSecretToken(token)),
    );

    if (raw === undefined) return false;
    yield* decodeStorage("decodeCredFound", decodeCredentialFound(raw));

    return true;
  });

  const createTeamWithOwner = Effect.fn("members.createTeamWithOwner")(function* (input: {
    readonly teamName: string;
    readonly ownerEmail: EmailAddress;
    readonly ownerName: string;
    readonly sessionTtlMs?: number;
  }) {
    return yield* inTx(
      Effect.gen(function* () {
        const ts = now();
        const teamId = TeamId.make("team_" + randomBytes(10).toString("base64url"));
        const memberId = MemberId.make("mem_" + randomBytes(10).toString("base64url"));
        const cleanTeam = input.teamName.trim().slice(0, 120) || "Draftroom Team";
        const cleanOwner = input.ownerName.trim().slice(0, 80) || "Owner";
        const sessionToken = generateSecretToken();
        const expiresAt = ts + (input.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS);

        yield* sqlEffect("insertTeamAndOwner", () => {
          stmtInsertTeam.run(teamId, cleanTeam, ts);
          stmtInsertMember.run(memberId, teamId, input.ownerEmail, cleanOwner, "admin", ts, ts);
          stmtInsertSession.run(hashSecretToken(sessionToken), memberId, teamId, ts, expiresAt);
        });

        const member: TeamMemberRecord = {
          memberId,
          teamId,
          principalId: memberPrincipalId(memberId),
          email: input.ownerEmail,
          displayName: cleanOwner,
          role: "admin",
          createdAt: ts,
          updatedAt: ts,
        };

        return { teamId, member, sessionToken };
      }),
    );
  });

  const attachRoomToTeam = Effect.fn("members.attachRoomToTeam")(function* (input: {
    readonly roomId: RoomId;
    readonly teamId: TeamId;
    readonly linkAccess: LinkAccess;
    readonly createdBy: PrincipalId;
    readonly shareLinkExpiresInMs?: number | null;
  }) {
    return yield* inTx(
      Effect.gen(function* () {
        const ts = now();
        const linkId = ShareLinkId.make("lnk_" + randomBytes(10).toString("base64url"));
        const shareToken = generateSecretToken();

        const expiresAt =
          input.shareLinkExpiresInMs !== undefined && input.shareLinkExpiresInMs !== null
            ? ts + Math.max(1, input.shareLinkExpiresInMs)
            : null;

        yield* sqlEffect("attachRoomToTeam", () => {
          stmtInsertRoomSharing.run(input.roomId, input.teamId, input.linkAccess, ts);
          stmtInsertShareLink.run(
            linkId,
            input.roomId,
            hashSecretToken(shareToken),
            Redacted.value(shareToken),
            input.createdBy,
            ts,
            expiresAt,
          );
        });

        return { linkId, shareToken, createdAt: ts, expiresAt };
      }),
    );
  });

  const getRoomSharing = Effect.fn("members.getRoomSharing")(function* (roomId: RoomId) {
    const raw = yield* sqlEffect("selectRoomSharing", () => stmtSelectRoomSharing.get(roomId));

    if (raw === undefined) return undefined;
    const row = yield* decodeStorage("decodeRoomSharing", decodeRoomSharingRow(raw));

    const linkRaw = yield* sqlEffect("selectActiveShareLink", () =>
      stmtSelectActiveShareLink.get(roomId),
    );

    let activeShareLink: ActiveShareLinkInfo | null = null;

    if (linkRaw !== undefined) {
      const linkRow = yield* decodeStorage("decodeShareLink", decodeShareLinkRow(linkRaw));

      if (linkRow.expires_at === null || linkRow.expires_at > now()) {
        activeShareLink = {
          linkId: linkRow.link_id,
          ...(linkRow.share_token !== null &&
            linkRow.share_token.length > 0 && {
              token: Redacted.make(linkRow.share_token),
            }),
          createdAt: linkRow.created_at,
          expiresAt: linkRow.expires_at,
        };
      }
    }

    return {
      roomId: row.room_id,
      teamId: row.team_id,
      teamName: row.team_name,
      linkAccess: row.link_access,
      activeShareLink,
    } satisfies RoomSharingInfo;
  });

  const listTeamRooms = Effect.fn("members.listTeamRooms")(function* (teamId: TeamId) {
    const rows = yield* sqlEffect("listTeamRooms", () => stmtListTeamRooms.all(teamId));
    const roomIds: RoomId[] = [];

    for (const raw of rows) {
      const parsed = yield* decodeStorage("decodeTeamRoom", decodeTeamRoomsRow(raw));
      roomIds.push(parsed.room_id);
    }

    return roomIds;
  });

  const listTeamMembers = Effect.fn("members.listTeamMembers")(function* (teamId: TeamId) {
    const rows = yield* sqlEffect("listTeamMembers", () => stmtListActiveMembers.all(teamId));
    const members: TeamMemberRecord[] = [];

    for (const raw of rows) {
      const parsed = yield* decodeStorage("decodeMember", decodeMemberRow(raw));
      members.push(toMemberRecord(parsed));
    }

    return members;
  });

  const updateRoomLinkAccess = Effect.fn("members.updateRoomLinkAccess")(function* (input: {
    readonly roomId: RoomId;
    readonly linkAccess: LinkAccess;
    readonly actor: PrincipalId;
  }) {
    return yield* inTx(
      Effect.gen(function* () {
        const raw = yield* sqlEffect("selectRoomSharingForUpdate", () =>
          stmtSelectRoomSharing.get(input.roomId),
        );

        if (raw === undefined) return yield* new RoomSharingNotFound({ roomId: input.roomId });

        const ts = now();

        yield* sqlEffect("updateLinkAccess", () => {
          stmtUpdateLinkAccess.run(input.linkAccess, ts, input.roomId);
        });

        let createdShareLink: {
          readonly linkId: ShareLinkId;
          readonly token: Redacted.Redacted;
          readonly createdAt: number;
          readonly expiresAt: number | null;
        } | null = null;

        if (input.linkAccess === "anyone") {
          const existingRaw = yield* sqlEffect("selectActiveLinkForAnyone", () =>
            stmtSelectActiveShareLink.get(input.roomId),
          );

          let hasValidActive = false;

          if (existingRaw !== undefined) {
            const parsed = yield* decodeStorage(
              "decodeActiveLink",
              decodeShareLinkRow(existingRaw),
            );

            hasValidActive = parsed.expires_at === null || parsed.expires_at > ts;
          }

          if (!hasValidActive) {
            const linkId = ShareLinkId.make("lnk_" + randomBytes(10).toString("base64url"));
            const token = generateSecretToken();

            yield* sqlEffect("insertShareLinkForAnyone", () => {
              stmtInsertShareLink.run(
                linkId,
                input.roomId,
                hashSecretToken(token),
                Redacted.value(token),
                input.actor,
                ts,
                null,
              );
            });

            createdShareLink = { linkId, token, createdAt: ts, expiresAt: null };
          }
        }

        return { linkAccess: input.linkAccess, createdShareLink };
      }),
    );
  });

  const rotateShareLink = Effect.fn("members.rotateShareLink")(function* (input: {
    readonly roomId: RoomId;
    readonly actor: PrincipalId;
    readonly expiresInMs?: number | null;
  }) {
    return yield* inTx(
      Effect.gen(function* () {
        const raw = yield* sqlEffect("selectRoomSharingForRotate", () =>
          stmtSelectRoomSharing.get(input.roomId),
        );

        if (raw === undefined) return yield* new RoomSharingNotFound({ roomId: input.roomId });

        const ts = now();

        const activeRows = yield* sqlEffect("listActiveLinksBeforeRotate", () =>
          stmtSelectAllActiveShareLinks.all(input.roomId),
        );

        const revokedLinkIds: ShareLinkId[] = [];

        for (const row of activeRows) {
          const parsed = yield* decodeStorage("decodeActiveLinkId", decodeActiveLinkIdRow(row));
          revokedLinkIds.push(parsed.link_id);
        }

        const linkId = ShareLinkId.make("lnk_" + randomBytes(10).toString("base64url"));
        const token = generateSecretToken();

        const expiresAt =
          input.expiresInMs !== undefined && input.expiresInMs !== null
            ? ts + Math.max(1, input.expiresInMs)
            : null;

        yield* sqlEffect("rotateShareLinkTx", () => {
          stmtRevokeActiveShareLinks.run(ts, input.roomId);
          stmtInsertShareLink.run(
            linkId,
            input.roomId,
            hashSecretToken(token),
            Redacted.value(token),
            input.actor,
            ts,
            expiresAt,
          );
        });

        return { revokedLinkIds, linkId, token, createdAt: ts, expiresAt };
      }),
    );
  });

  const revokeShareLinks = Effect.fn("members.revokeShareLinks")(function* (roomId: RoomId) {
    return yield* inTx(
      Effect.gen(function* () {
        const raw = yield* sqlEffect("selectRoomSharingForRevoke", () =>
          stmtSelectRoomSharing.get(roomId),
        );

        if (raw === undefined) return yield* new RoomSharingNotFound({ roomId });

        const ts = now();

        const activeRows = yield* sqlEffect("listActiveLinksBeforeRevoke", () =>
          stmtSelectAllActiveShareLinks.all(roomId),
        );

        const revokedLinkIds: ShareLinkId[] = [];

        for (const row of activeRows) {
          const parsed = yield* decodeStorage("decodeActiveLinkId", decodeActiveLinkIdRow(row));
          revokedLinkIds.push(parsed.link_id);
        }

        yield* sqlEffect("revokeShareLinksTx", () => {
          stmtRevokeActiveShareLinks.run(ts, roomId);
        });

        return revokedLinkIds;
      }),
    );
  });

  const updateMemberRole = Effect.fn("members.updateMemberRole")(function* (input: {
    readonly teamId: TeamId;
    readonly memberId: MemberId;
    readonly role: AccessRole;
  }) {
    return yield* inTx(
      Effect.gen(function* () {
        const raw = yield* sqlEffect("selectMemberForRole", () =>
          stmtSelectMemberById.get(input.memberId),
        );

        if (raw === undefined) return yield* new MemberNotFound({ memberId: input.memberId });
        const row = yield* decodeStorage("decodeMemberForRole", decodeMemberRow(raw));

        if (row.team_id !== input.teamId || row.removed_at !== null) {
          return yield* new MemberNotFound({ memberId: input.memberId });
        }

        if (row.role === "admin" && input.role !== "admin") {
          const countRaw = yield* sqlEffect("countAdminsBeforeDemote", () =>
            stmtCountActiveAdmins.get(input.teamId),
          );

          const countRow = yield* decodeStorage(
            "decodeAdminCount",
            decodeCredentialCount(countRaw),
          );

          if (countRow.count <= 1) {
            return yield* new LastAdminRequired({ teamId: input.teamId });
          }
        }

        const ts = now();

        yield* sqlEffect("updateMemberRoleTx", () => {
          stmtUpdateMemberRole.run(input.role, ts, input.memberId, input.teamId);
        });

        return toMemberRecord({ ...row, role: input.role, updated_at: ts });
      }),
    );
  });

  const removeMember = Effect.fn("members.removeMember")(function* (input: {
    readonly teamId: TeamId;
    readonly memberId: MemberId;
  }) {
    return yield* inTx(
      Effect.gen(function* () {
        const raw = yield* sqlEffect("selectMemberForRemove", () =>
          stmtSelectMemberById.get(input.memberId),
        );

        if (raw === undefined) return yield* new MemberNotFound({ memberId: input.memberId });
        const row = yield* decodeStorage("decodeMemberForRemove", decodeMemberRow(raw));

        if (row.team_id !== input.teamId || row.removed_at !== null) {
          return yield* new MemberNotFound({ memberId: input.memberId });
        }

        if (row.role === "admin") {
          const countRaw = yield* sqlEffect("countAdminsBeforeRemove", () =>
            stmtCountActiveAdmins.get(input.teamId),
          );

          const countRow = yield* decodeStorage(
            "decodeAdminCount",
            decodeCredentialCount(countRaw),
          );

          if (countRow.count <= 1) {
            return yield* new LastAdminRequired({ teamId: input.teamId });
          }
        }

        const ts = now();

        yield* sqlEffect("removeMemberTx", () => {
          stmtRemoveMember.run(ts, ts, input.memberId, input.teamId);
          stmtRevokeMemberSessions.run(ts, input.memberId);
        });

        return {
          memberId: input.memberId,
          teamId: input.teamId,
          principalId: memberPrincipalId(input.memberId),
        };
      }),
    );
  });

  const lookupSession = Effect.fn("members.lookupSession")(function* (token: Redacted.Redacted) {
    const hash = hashSecretToken(token);
    const raw = yield* sqlEffect("selectSession", () => stmtSelectSession.get(hash));

    if (raw === undefined) return undefined;
    const session = yield* decodeStorage("decodeSession", decodeSessionRow(raw));

    if (session.revoked_at !== null) return { status: "revoked" } as const;

    if (session.expires_at <= now()) return { status: "expired" } as const;

    const memberRaw = yield* sqlEffect("selectSessionMember", () =>
      stmtSelectMemberById.get(session.member_id),
    );

    if (memberRaw === undefined) return { status: "removed" } as const;
    const memberRow = yield* decodeStorage("decodeSessionMember", decodeMemberRow(memberRaw));

    if (memberRow.removed_at !== null) return { status: "removed" } as const;

    return {
      status: "active",
      sessionHash: session.token_hash,
      expiresAt: session.expires_at,
      member: toMemberRecord(memberRow),
    } as const;
  });

  const revokeSession = Effect.fn("members.revokeSession")(function* (token: Redacted.Redacted) {
    const sessionHash = hashSecretToken(token);
    const ts = now();

    const changes = yield* sqlEffect("revokeOneSession", () => {
      const result = stmtRevokeOneSession.run(ts, sessionHash);

      return Number(result.changes);
    });

    return { sessionHash, revoked: changes > 0 };
  });

  const lookupShareLink = Effect.fn("members.lookupShareLink")(function* (
    token: Redacted.Redacted,
  ) {
    const hash = hashSecretToken(token);
    const raw = yield* sqlEffect("lookupShareLink", () => stmtLookupShareLink.get(hash));

    if (raw === undefined) return undefined;
    const row = yield* decodeStorage("decodeShareLinkLookup", decodeShareLinkLookupRow(raw));

    if (row.revoked_at !== null) {
      return { status: "revoked", linkId: row.link_id, roomId: row.room_id } as const;
    }

    if (row.expires_at !== null && row.expires_at <= now()) {
      return { status: "expired", linkId: row.link_id, roomId: row.room_id } as const;
    }

    return {
      status: "active",
      linkId: row.link_id,
      roomId: row.room_id,
      teamId: row.team_id,
      linkAccess: row.link_access,
      expiresAt: row.expires_at,
    } as const;
  });

  // Runs inside an active caller transaction (such as invitation acceptance).
  const upsertMemberAndIssueSessionTx = Effect.fn("members.upsertMemberAndIssueSessionTx")(
    function* (input: {
      readonly teamId: TeamId;
      readonly email: EmailAddress;
      readonly displayName: string;
      readonly role: AccessRole;
      readonly sessionTtlMs?: number;
    }) {
      const ts = now();
      const cleanName = input.displayName.trim().slice(0, 80) || "Collaborator";
      const sessionToken = generateSecretToken();
      const expiresAt = ts + (input.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS);

      const existingRaw = yield* sqlEffect("selectMemberByEmailTx", () =>
        stmtSelectMemberByEmail.get(input.teamId, input.email),
      );

      let member: TeamMemberRecord;

      if (existingRaw !== undefined) {
        const existing = yield* decodeStorage(
          "decodeExistingMemberTx",
          decodeMemberRow(existingRaw),
        );

        yield* sqlEffect("restoreMemberTx", () => {
          stmtRestoreMember.run(cleanName, input.role, ts, existing.member_id);
          stmtInsertSession.run(
            hashSecretToken(sessionToken),
            existing.member_id,
            input.teamId,
            ts,
            expiresAt,
          );
        });

        member = toMemberRecord({
          ...existing,
          display_name: cleanName,
          role: input.role,
          removed_at: null,
          updated_at: ts,
        });
      } else {
        const memberId = MemberId.make("mem_" + randomBytes(10).toString("base64url"));

        yield* sqlEffect("insertInvitedMemberTx", () => {
          stmtInsertMember.run(memberId, input.teamId, input.email, cleanName, input.role, ts, ts);
          stmtInsertSession.run(
            hashSecretToken(sessionToken),
            memberId,
            input.teamId,
            ts,
            expiresAt,
          );
        });

        member = {
          memberId,
          teamId: input.teamId,
          principalId: memberPrincipalId(memberId),
          email: input.email,
          displayName: cleanName,
          role: input.role,
          createdAt: ts,
          updatedAt: ts,
        };
      }

      return { member, sessionToken };
    },
  );

  return {
    ensureServerAdminCredential: (configured) =>
      store.exclusive(ensureServerAdminCredential(configured)),
    verifyServerAdminCredential: (token) => store.exclusive(verifyServerAdminCredential(token)),
    createTeamWithOwner: (input) => store.exclusive(createTeamWithOwner(input)),
    attachRoomToTeam: (input) => store.exclusive(attachRoomToTeam(input)),
    getRoomSharing: (roomId) => store.exclusive(getRoomSharing(roomId)),
    listTeamRooms: (teamId) => store.exclusive(listTeamRooms(teamId)),
    listTeamMembers: (teamId) => store.exclusive(listTeamMembers(teamId)),
    updateRoomLinkAccess: (input) => store.exclusive(updateRoomLinkAccess(input)),
    rotateShareLink: (input) => store.exclusive(rotateShareLink(input)),
    revokeShareLinks: (roomId) => store.exclusive(revokeShareLinks(roomId)),
    updateMemberRole: (input) => store.exclusive(updateMemberRole(input)),
    removeMember: (input) => store.exclusive(removeMember(input)),
    lookupSession: (token) => store.exclusive(lookupSession(token)),
    revokeSession: (token) => store.exclusive(revokeSession(token)),
    lookupShareLink: (token) => store.exclusive(lookupShareLink(token)),
    upsertMemberAndIssueSessionTx,
  };
}
