import { randomBytes } from "node:crypto";
import { Effect, Redacted, Schema } from "effect";
import {
  AccessRole,
  defaultDisplayNameFromEmail,
  EmailAddress,
  InvitationId,
  PrincipalId,
  RoomId,
  TeamId,
} from "@draftroom/core";
import { hashSecretToken } from "./access.ts";
import { type InviteMailMessage, type MailSenderInterface } from "./mail-sink.ts";
import { generateSecretToken, type MembersStore, type TeamMemberRecord } from "./members.ts";
import { StorageError, type RoomStore } from "./storage.ts";

const DEFAULT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Returned when an invitation token does not match any known invitation. */
export class InvalidInvitation extends Schema.TaggedError<
  InvalidInvitation,
  { readonly brand: unique symbol }
>()("InvalidInvitation", {
  reason: Schema.String,
}) {}

/** Returned when a one-time invitation token has already been accepted. */
export class InvitationAlreadyUsed extends Schema.TaggedError<
  InvitationAlreadyUsed,
  { readonly brand: unique symbol }
>()("InvitationAlreadyUsed", {
  invitationId: InvitationId,
}) {}

/** Returned when an invitation was revoked by a team admin. */
export class InvitationRevoked extends Schema.TaggedError<
  InvitationRevoked,
  { readonly brand: unique symbol }
>()("InvitationRevoked", {
  invitationId: InvitationId,
}) {}

/** Returned when an invitation's expiration timestamp has passed. */
export class InvitationExpired extends Schema.TaggedError<
  InvitationExpired,
  { readonly brand: unique symbol }
>()("InvitationExpired", {
  invitationId: InvitationId,
}) {}

/** Returned when revoking an invitation ID that does not exist in the team. */
export class InvitationNotFound extends Schema.TaggedError<
  InvitationNotFound,
  { readonly brand: unique symbol }
>()("InvitationNotFound", {
  invitationId: InvitationId,
}) {}

/** One recipient submitted to bulk or single invitation creation. */
export interface InviteRecipientInput {
  readonly email: EmailAddress;
  readonly displayName?: string;
  readonly role: AccessRole;
}

/** Public summary of a pending invitation (never contains token or hash). */
export interface InvitationSummary {
  readonly invitationId: InvitationId;
  readonly teamId: TeamId;
  readonly roomId: RoomId | null;
  readonly email: EmailAddress;
  readonly displayName: string | null;
  readonly role: AccessRole;
  readonly status: "pending" | "accepted" | "revoked" | "expired";
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** Recipient skipped during batch invitation creation to guarantee zero duplicate mail. */
export interface SkippedInvitation {
  readonly email: EmailAddress;
  readonly reason: "duplicate_in_batch" | "already_member" | "already_invited";
}

/** Delivery error captured if the mail sender fails after DB commit. */
export interface InviteDeliveryFailure {
  readonly email: EmailAddress;
  readonly reason: string;
}

/** Public preview returned by `inspectInvitation` without consuming the one-time token. */
export interface InvitationPreview {
  readonly invitationId: InvitationId;
  readonly teamId: TeamId;
  readonly teamName: string;
  readonly roomId: RoomId | null;
  readonly email: EmailAddress;
  readonly displayName: string | null;
  readonly role: AccessRole;
  readonly expiresAt: number;
}

/** Result of atomically accepting a one-time invitation. */
export interface AcceptedInvitation {
  readonly invitationId: InvitationId;
  readonly teamId: TeamId;
  readonly teamName: string;
  readonly roomId: RoomId | null;
  readonly member: TeamMemberRecord;
  readonly sessionToken: Redacted.Redacted;
}

const InvitationStatus = Schema.Literals(["pending", "accepted", "revoked", "expired"]);

const InvitationRow = Schema.Struct({
  invitation_id: InvitationId,
  team_id: TeamId,
  room_id: Schema.NullOr(RoomId),
  email: EmailAddress,
  display_name: Schema.NullOr(Schema.String),
  role: AccessRole,
  invited_by: PrincipalId,
  status: InvitationStatus,
  created_at: Schema.Int,
  expires_at: Schema.Int,
});

const InvitationInspectRow = Schema.Struct({
  invitation_id: InvitationId,
  team_id: TeamId,
  team_name: Schema.String,
  room_id: Schema.NullOr(RoomId),
  email: EmailAddress,
  display_name: Schema.NullOr(Schema.String),
  role: AccessRole,
  status: InvitationStatus,
  expires_at: Schema.Int,
});

const EmailOnlyRow = Schema.Struct({ email: EmailAddress });

const TeamNameRow = Schema.Struct({ name: Schema.String });

const decodeInvitationRow = Schema.decodeUnknownEffect(InvitationRow);

const decodeInvitationInspectRow = Schema.decodeUnknownEffect(InvitationInspectRow);

const decodeEmailOnlyRow = Schema.decodeUnknownEffect(EmailOnlyRow);

const decodeTeamNameRow = Schema.decodeUnknownEffect(TeamNameRow);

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

function buildInviteUrl(input: {
  readonly editorBaseUrl: string;
  readonly wsUrl: string;
  readonly inviteToken: Redacted.Redacted;
  readonly roomId: RoomId | null;
}): string {
  const fragment = new URLSearchParams();
  fragment.set("invite", Redacted.value(input.inviteToken));
  fragment.set("server", input.wsUrl);

  if (input.roomId !== null) fragment.set("room", input.roomId);

  const base = input.editorBaseUrl.replace(/#.*$/, "");

  return base + "#" + fragment.toString();
}

function toSummary(row: typeof InvitationRow.Type): InvitationSummary {
  return {
    invitationId: row.invitation_id,
    teamId: row.team_id,
    roomId: row.room_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

/**
 * Cohesive SQLite persistence and delivery store for one-time team invitations.
 * Deduplicates recipients atomically and dispatches outgoing invitations via `MailSender`.
 */
export interface InvitationStore {
  readonly createInvitations: (input: {
    readonly teamId: TeamId;
    readonly roomId: RoomId | null;
    readonly invitedBy: PrincipalId;
    readonly recipients: readonly InviteRecipientInput[];
    readonly expiresInMs?: number;
    readonly editorBaseUrl: string;
    readonly wsUrl: string;
    readonly mailSender: MailSenderInterface;
  }) => Effect.Effect<
    {
      readonly created: readonly InvitationSummary[];
      readonly skipped: readonly SkippedInvitation[];
      readonly deliveryFailures: readonly InviteDeliveryFailure[];
    },
    StorageError
  >;
  readonly listPendingInvitations: (
    teamId: TeamId,
  ) => Effect.Effect<readonly InvitationSummary[], StorageError>;
  readonly revokeInvitation: (input: {
    readonly teamId: TeamId;
    readonly invitationId: InvitationId;
  }) => Effect.Effect<void, InvitationNotFound | StorageError>;
  readonly revokePendingInvitationsByActor: (input: {
    readonly teamId: TeamId;
    readonly invitedBy: PrincipalId;
  }) => Effect.Effect<number, StorageError>;
  readonly inspectInvitation: (
    token: Redacted.Redacted,
  ) => Effect.Effect<
    InvitationPreview,
    InvalidInvitation | InvitationAlreadyUsed | InvitationRevoked | InvitationExpired | StorageError
  >;
  readonly acceptInvitation: (
    token: Redacted.Redacted,
    input?: { readonly displayName?: string; readonly sessionTtlMs?: number },
  ) => Effect.Effect<
    AcceptedInvitation,
    InvalidInvitation | InvitationAlreadyUsed | InvitationRevoked | InvitationExpired | StorageError
  >;
}

/** Initialize the additive `invitations` SQLite table on an existing `RoomStore`. */
export function openInvitationStore(
  store: RoomStore,
  members: MembersStore,
  now: () => number = () => Date.now(),
): InvitationStore {
  const db = store.database;

  db.exec(`
    CREATE TABLE IF NOT EXISTS invitations (
      invitation_id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      room_id TEXT,
      email TEXT NOT NULL,
      display_name TEXT,
      role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
      token_hash TEXT NOT NULL UNIQUE,
      invited_by TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      accepted_at INTEGER,
      revoked_at INTEGER,
      FOREIGN KEY (team_id) REFERENCES teams(team_id) ON DELETE CASCADE,
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE SET NULL
    );
  `);

  const stmtTeamName = db.prepare("SELECT name FROM teams WHERE team_id = ?");

  const stmtActiveMemberEmails = db.prepare(
    "SELECT email FROM team_members WHERE team_id = ? AND removed_at IS NULL",
  );

  const stmtPendingInviteEmails = db.prepare(
    "SELECT email FROM invitations WHERE team_id = ? AND status = 'pending' AND expires_at > ?",
  );

  const stmtInsertInvitation = db.prepare(
    `INSERT INTO invitations
      (invitation_id, team_id, room_id, email, display_name, role, token_hash, invited_by, status, created_at, expires_at, accepted_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL, NULL)`,
  );

  const stmtListPending = db.prepare(
    `SELECT invitation_id, team_id, room_id, email, display_name, role, invited_by, status, created_at, expires_at
     FROM invitations
     WHERE team_id = ? AND status = 'pending' AND expires_at > ?
     ORDER BY created_at DESC`,
  );

  const stmtRevokeInvitation = db.prepare(
    "UPDATE invitations SET status = 'revoked', revoked_at = ? WHERE invitation_id = ? AND team_id = ? AND status = 'pending'",
  );

  const stmtRevokeInvitationsByActor = db.prepare(
    "UPDATE invitations SET status = 'revoked', revoked_at = ? WHERE team_id = ? AND invited_by = ? AND status = 'pending'",
  );

  const stmtInspectByHash = db.prepare(
    `SELECT i.invitation_id, i.team_id, t.name AS team_name, i.room_id, i.email, i.display_name, i.role, i.status, i.expires_at
     FROM invitations i
     JOIN teams t ON t.team_id = i.team_id
     WHERE i.token_hash = ?`,
  );

  const stmtMarkAccepted = db.prepare(
    "UPDATE invitations SET status = 'accepted', accepted_at = ? WHERE invitation_id = ? AND status = 'pending'",
  );

  function inTx<A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E | StorageError> {
    return Effect.gen(function* () {
      yield* sqlEffect("beginInviteTx", () => {
        db.exec("BEGIN IMMEDIATE");
      });

      return yield* work.pipe(
        Effect.tap(() =>
          sqlEffect("commitInviteTx", () => {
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

  const createInvitations = Effect.fn("invitations.createInvitations")(function* (input: {
    readonly teamId: TeamId;
    readonly roomId: RoomId | null;
    readonly invitedBy: PrincipalId;
    readonly recipients: readonly InviteRecipientInput[];
    readonly expiresInMs?: number;
    readonly editorBaseUrl: string;
    readonly wsUrl: string;
    readonly mailSender: MailSenderInterface;
  }) {
    const prepared = yield* store.exclusive(
      inTx(
        Effect.gen(function* () {
          const ts = now();
          const ttlMs = Math.max(1_000, input.expiresInMs ?? DEFAULT_INVITE_TTL_MS);
          const expiresAt = ts + ttlMs;

          const teamRaw = yield* sqlEffect("selectTeamNameForInvite", () =>
            stmtTeamName.get(input.teamId),
          );

          const teamName =
            teamRaw === undefined
              ? "Draftroom Team"
              : (yield* decodeStorage("decodeTeamName", decodeTeamNameRow(teamRaw))).name;

          const memberRows = yield* sqlEffect("selectMemberEmails", () =>
            stmtActiveMemberEmails.all(input.teamId),
          );

          const memberEmails = new Set<string>();

          for (const raw of memberRows) {
            const parsed = yield* decodeStorage("decodeMemberEmail", decodeEmailOnlyRow(raw));
            memberEmails.add(parsed.email);
          }

          const pendingRows = yield* sqlEffect("selectPendingEmails", () =>
            stmtPendingInviteEmails.all(input.teamId, ts),
          );

          const pendingEmails = new Set<string>();

          for (const raw of pendingRows) {
            const parsed = yield* decodeStorage("decodePendingEmail", decodeEmailOnlyRow(raw));
            pendingEmails.add(parsed.email);
          }

          const seen = new Set<string>();
          const created: InvitationSummary[] = [];
          const skipped: SkippedInvitation[] = [];
          const outbound: InviteMailMessage[] = [];

          for (const recipient of input.recipients) {
            const email = recipient.email;

            if (seen.has(email)) {
              skipped.push({ email, reason: "duplicate_in_batch" });
              continue;
            }

            seen.add(email);

            if (memberEmails.has(email)) {
              skipped.push({ email, reason: "already_member" });
              continue;
            }

            if (pendingEmails.has(email)) {
              skipped.push({ email, reason: "already_invited" });
              continue;
            }

            const invitationId = InvitationId.make("inv_" + randomBytes(10).toString("base64url"));
            const token = generateSecretToken();
            const cleanName = recipient.displayName?.trim().slice(0, 80) ?? null;

            yield* sqlEffect("insertInvitation", () => {
              stmtInsertInvitation.run(
                invitationId,
                input.teamId,
                input.roomId,
                email,
                cleanName !== null && cleanName.length > 0 ? cleanName : null,
                recipient.role,
                hashSecretToken(token),
                input.invitedBy,
                ts,
                expiresAt,
              );
            });

            created.push({
              invitationId,
              teamId: input.teamId,
              roomId: input.roomId,
              email,
              displayName: cleanName !== null && cleanName.length > 0 ? cleanName : null,
              role: recipient.role,
              status: "pending",
              createdAt: ts,
              expiresAt,
            });

            const inviteUrl = buildInviteUrl({
              editorBaseUrl: input.editorBaseUrl,
              wsUrl: input.wsUrl,
              inviteToken: token,
              roomId: input.roomId,
            });

            const message: InviteMailMessage = {
              id: invitationId,
              to: email,
              ...(cleanName !== null && cleanName.length > 0 && { recipientName: cleanName }),
              subject: "You're invited to join " + teamName + " on Draftroom",
              text:
                "You have been invited to join " +
                teamName +
                " as " +
                recipient.role +
                ". Open this one-time link to accept:\n" +
                inviteUrl,
              inviteUrl,
              ...(input.roomId !== null && { roomId: input.roomId }),
              teamId: input.teamId,
              role: recipient.role,
              invitedBy: input.invitedBy,
              createdAt: ts,
            };

            outbound.push(message);
          }

          return { created, skipped, outbound };
        }),
      ),
    );

    const delivered: InvitationSummary[] = [];
    const failedIds: InvitationId[] = [];
    const deliveryFailures: InviteDeliveryFailure[] = [];

    for (let idx = 0; idx < prepared.outbound.length; idx += 1) {
      const message = prepared.outbound[idx];
      const summary = prepared.created[idx];

      if (message === undefined || summary === undefined) continue;

      const outcome = yield* input.mailSender.send(message).pipe(
        Effect.match({
          onFailure: (error) => ({ ok: false as const, reason: error.reason }),
          onSuccess: () => ({ ok: true as const }),
        }),
      );

      if (outcome.ok) {
        delivered.push(summary);
      } else {
        failedIds.push(summary.invitationId);
        deliveryFailures.push({ email: message.to, reason: outcome.reason });
      }
    }

    // Revoke undelivered rows so failed mail never blocks a subsequent retry and undelivered
    // tokens cannot be redeemed, while delivered rows stay pending so retries never double-send.
    if (failedIds.length > 0) {
      yield* store.exclusive(
        inTx(
          Effect.gen(function* () {
            const ts = now();

            for (const failedId of failedIds) {
              yield* sqlEffect("revokeFailedDeliveryInvitation", () => {
                stmtRevokeInvitation.run(ts, failedId, input.teamId);
              });
            }
          }),
        ),
      );
    }

    return {
      created: delivered,
      skipped: prepared.skipped,
      deliveryFailures,
    };
  });

  const listPendingInvitations = Effect.fn("invitations.listPendingInvitations")(function* (
    teamId: TeamId,
  ) {
    const rows = yield* sqlEffect("listPendingInvitations", () =>
      stmtListPending.all(teamId, now()),
    );

    const result: InvitationSummary[] = [];

    for (const raw of rows) {
      const parsed = yield* decodeStorage("decodePendingInvitation", decodeInvitationRow(raw));
      result.push(toSummary(parsed));
    }

    return result;
  });

  const revokeInvitation = Effect.fn("invitations.revokeInvitation")(function* (input: {
    readonly teamId: TeamId;
    readonly invitationId: InvitationId;
  }) {
    const changes = yield* sqlEffect("revokeInvitation", () => {
      const result = stmtRevokeInvitation.run(now(), input.invitationId, input.teamId);

      return Number(result.changes);
    });

    if (changes === 0) {
      return yield* new InvitationNotFound({ invitationId: input.invitationId });
    }

    return undefined;
  });

  const revokePendingInvitationsByActor = Effect.fn("invitations.revokePendingInvitationsByActor")(
    function* (input: { readonly teamId: TeamId; readonly invitedBy: PrincipalId }) {
      return yield* sqlEffect("revokeInvitationsByActor", () => {
        const result = stmtRevokeInvitationsByActor.run(now(), input.teamId, input.invitedBy);

        return Number(result.changes);
      });
    },
  );

  const inspectInvitation = Effect.fn("invitations.inspectInvitation")(function* (
    token: Redacted.Redacted,
  ) {
    const raw = yield* sqlEffect("inspectInvitation", () =>
      stmtInspectByHash.get(hashSecretToken(token)),
    );

    if (raw === undefined) {
      return yield* new InvalidInvitation({ reason: "This invitation link is invalid." });
    }

    const row = yield* decodeStorage("decodeInspectInvitation", decodeInvitationInspectRow(raw));

    if (row.status === "accepted") {
      return yield* new InvitationAlreadyUsed({ invitationId: row.invitation_id });
    }

    if (row.status === "revoked") {
      return yield* new InvitationRevoked({ invitationId: row.invitation_id });
    }

    if (row.status === "expired" || row.expires_at <= now()) {
      return yield* new InvitationExpired({ invitationId: row.invitation_id });
    }

    return {
      invitationId: row.invitation_id,
      teamId: row.team_id,
      teamName: row.team_name,
      roomId: row.room_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      expiresAt: row.expires_at,
    } satisfies InvitationPreview;
  });

  const acceptInvitation = Effect.fn("invitations.acceptInvitation")(function* (
    token: Redacted.Redacted,
    input?: { readonly displayName?: string; readonly sessionTtlMs?: number },
  ) {
    return yield* inTx(
      Effect.gen(function* () {
        const raw = yield* sqlEffect("selectInvitationForAccept", () =>
          stmtInspectByHash.get(hashSecretToken(token)),
        );

        if (raw === undefined) {
          return yield* new InvalidInvitation({ reason: "This invitation link is invalid." });
        }

        const row = yield* decodeStorage("decodeAcceptInvitation", decodeInvitationInspectRow(raw));

        if (row.status === "accepted") {
          return yield* new InvitationAlreadyUsed({ invitationId: row.invitation_id });
        }

        if (row.status === "revoked") {
          return yield* new InvitationRevoked({ invitationId: row.invitation_id });
        }

        const ts = now();

        if (row.status === "expired" || row.expires_at <= ts) {
          return yield* new InvitationExpired({ invitationId: row.invitation_id });
        }

        const updated = yield* sqlEffect("markInvitationAccepted", () => {
          const result = stmtMarkAccepted.run(ts, row.invitation_id);

          return Number(result.changes);
        });

        if (updated === 0) {
          return yield* new InvitationAlreadyUsed({ invitationId: row.invitation_id });
        }

        const chosenName =
          input?.displayName !== undefined && input.displayName.trim().length > 0
            ? input.displayName.trim()
            : (row.display_name ?? defaultDisplayNameFromEmail(row.email));

        const { member, sessionToken } = yield* members.upsertMemberAndIssueSessionTx({
          teamId: row.team_id,
          email: row.email,
          displayName: chosenName,
          role: row.role,
          ...(input?.sessionTtlMs !== undefined && { sessionTtlMs: input.sessionTtlMs }),
        });

        return {
          invitationId: row.invitation_id,
          teamId: row.team_id,
          teamName: row.team_name,
          roomId: row.room_id,
          member,
          sessionToken,
        } satisfies AcceptedInvitation;
      }),
    );
  });

  return {
    createInvitations,
    listPendingInvitations: (teamId) => store.exclusive(listPendingInvitations(teamId)),
    revokeInvitation: (input) => store.exclusive(revokeInvitation(input)),
    revokePendingInvitationsByActor: (input) =>
      store.exclusive(revokePendingInvitationsByActor(input)),
    inspectInvitation: (token) => store.exclusive(inspectInvitation(token)),
    acceptInvitation: (token, input) => store.exclusive(acceptInvitation(token, input)),
  };
}
