import { createHash } from "node:crypto";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import {
  PrincipalId,
  type AccessRole,
  type ClientId,
  type EmailAddress,
  type MemberId,
  type RoomId,
  type ShareLinkId,
  type TeamId,
} from "@draftroom/core";
import type { RoomStore, StorageError } from "./storage.ts";

/** Machine-readable authorization failure code surfaced at WebSocket and HTTP boundaries. */
export const AccessDeniedCode = Schema.Literals([
  "MissingCredentials",
  "InvalidToken",
  "TokenRevoked",
  "TokenExpired",
  "WrongRoom",
  "TeamOnly",
  "MemberRemoved",
  "RateLimited",
]);

export type AccessDeniedCode = typeof AccessDeniedCode.Type;

/** Authorization failure for a room connection or mutation. */
export class AccessDenied extends Schema.TaggedError<
  AccessDenied,
  { readonly brand: unique symbol }
>()("AccessDenied", {
  code: AccessDeniedCode,
  reason: Schema.String,
}) {}

/** How an authenticated room connection proved access (used for targeted live revocation). */
export type AuthSource =
  | { readonly kind: "member"; readonly memberId: MemberId; readonly sessionHash: string }
  | { readonly kind: "shareLink"; readonly linkId: ShareLinkId }
  | { readonly kind: "roomToken"; readonly tokenHash: string };

/**
 * Stable identity carried by every live room connection.
 * Sibling collaboration modules (such as canvas comments) read `principalId`, `displayName`,
 * and `role` from this interface to attribute authorship and enforce permissions.
 */
export interface ConnectionIdentity {
  readonly principalId: PrincipalId;
  readonly displayName: string;
  readonly role: AccessRole;
  readonly isAnonymous: boolean;
  readonly email?: EmailAddress;
}

/** Resolved authorization grant for an authenticated room session. */
export interface AccessGrant extends ConnectionIdentity {
  readonly roomId: RoomId;
  readonly teamId?: TeamId;
  readonly authSource: AuthSource;
  readonly expiresAt?: number | null;
}

/** Input passed to `Access.authorize` at WebSocket `Join` or HTTP route boundaries. */
export interface AuthorizeInput {
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted | undefined;
  readonly shareToken?: Redacted.Redacted;
  readonly clientId?: ClientId;
  readonly fallbackName?: string;
}

/**
 * Authorization seam for room access, identity resolution, and role enforcement.
 *
 * The default collaboration server wires this to the sharing-backed implementation in
 * `sharing.ts`, which supports team member sessions, revocable share links, and legacy
 * room tokens stored hashed in SQLite.
 */
export interface Interface {
  readonly authorize: (
    input: AuthorizeInput,
  ) => Effect.Effect<AccessGrant, AccessDenied | StorageError>;
  readonly issueToken: (input: {
    readonly roomId: RoomId;
    readonly role: AccessRole;
    readonly principalId?: string;
  }) => Effect.Effect<Redacted.Redacted, StorageError>;
  readonly revokeToken: (token: Redacted.Redacted) => Effect.Effect<void, StorageError>;
}

/** Effect Context tag for room authorization. */
export class Service extends Context.Service<Service, Interface>()("@draftroom/server/Access") {}

const safePrincipalPattern = /^[A-Za-z0-9_.:-]+$/;

function toSafePrincipalId(raw: string | undefined, fallback: string): PrincipalId {
  if (raw !== undefined && raw.length > 0 && raw.length <= 128 && safePrincipalPattern.test(raw)) {
    return PrincipalId.make(raw);
  }

  return PrincipalId.make(fallback);
}

/** Hash a secret credential token with SHA-256 hex (never stores or logs raw tokens). */
export function hashSecretToken(token: Redacted.Redacted): string {
  return createHash("sha256").update(Redacted.value(token), "utf8").digest("hex");
}

/** Create the legacy direct room-token `Access` implementation over a `RoomStore`. */
export function makeTokenAccess(store: RoomStore): Interface {
  const authorize = Effect.fn("Access.token.authorize")(function* (input: AuthorizeInput) {
    if (input.token === undefined) {
      return yield* new AccessDenied({
        code: "MissingCredentials",
        reason: "Missing room credentials",
      });
    }

    const record = yield* store.lookupToken(input.token);

    if (record === undefined) {
      return yield* new AccessDenied({
        code: "InvalidToken",
        reason: "Invalid room access link",
      });
    }

    if (record.roomId !== input.roomId) {
      return yield* new AccessDenied({
        code: "WrongRoom",
        reason: "This token does not grant access to this room",
      });
    }

    const tokenHash = hashSecretToken(input.token);

    const principalId = toSafePrincipalId(record.principalId, "token:" + tokenHash.slice(0, 16));

    const displayName =
      input.fallbackName !== undefined && input.fallbackName.trim().length > 0
        ? input.fallbackName.trim().slice(0, 80)
        : record.role === "viewer"
          ? "Viewer"
          : "Collaborator";

    const grant: AccessGrant = {
      roomId: record.roomId,
      role: record.role,
      principalId,
      displayName,
      isAnonymous: false,
      authSource: { kind: "roomToken", tokenHash },
    };

    return grant;
  });

  const issueToken = Effect.fn("Access.token.issueToken")(function* (input: {
    readonly roomId: RoomId;
    readonly role: AccessRole;
    readonly principalId?: string;
  }) {
    return yield* store.storeToken(input);
  });

  const revokeToken = Effect.fn("Access.token.revokeToken")(function* (token: Redacted.Redacted) {
    yield* store.deleteToken(token);
  });

  return Service.of({ authorize, issueToken, revokeToken });
}

/** Layer providing the direct room-token `Access` service from a `RoomStore`. */
export function tokenAccessLayer(store: RoomStore): Layer.Layer<Service> {
  return Layer.succeed(Service, makeTokenAccess(store));
}
