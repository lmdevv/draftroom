import { Context, Effect, Layer, Schema, type Redacted } from "effect";
import type { AccessRole, RoomId } from "@draftroom/core";
import type { RoomStore, StorageError } from "./storage.ts";

/** Authorization failure for a room connection or mutation. */
export class AccessDenied extends Schema.TaggedError<
  AccessDenied,
  { readonly brand: unique symbol }
>()("AccessDenied", {
  reason: Schema.String,
}) {}

/** Resolved authorization grant for an authenticated room session. */
export interface AccessGrant {
  readonly roomId: RoomId;
  readonly role: AccessRole;
  readonly principalId?: string;
}

/**
 * Authorization seam for room access and role enforcement.
 *
 * The default implementation backs onto unguessable room tokens stored hashed in SQLite.
 * Future workers can swap this service layer to supply accounts, share links, and revocable roles.
 */
export interface Interface {
  readonly authorize: (input: {
    readonly roomId: RoomId;
    readonly token: Redacted.Redacted | undefined;
  }) => Effect.Effect<AccessGrant, AccessDenied | StorageError>;
  readonly issueToken: (input: {
    readonly roomId: RoomId;
    readonly role: AccessRole;
    readonly principalId?: string;
  }) => Effect.Effect<Redacted.Redacted, StorageError>;
  readonly revokeToken: (token: Redacted.Redacted) => Effect.Effect<void, StorageError>;
}

/** Effect Context tag for room authorization. */
export class Service extends Context.Service<Service, Interface>()("@draftroom/server/Access") {}

/** Create the token-backed `Access` implementation over a `RoomStore`. */
export function makeTokenAccess(store: RoomStore): Interface {
  const authorize = Effect.fn("Access.authorize")(function* (input: {
    readonly roomId: RoomId;
    readonly token: Redacted.Redacted | undefined;
  }) {
    if (input.token === undefined) {
      return yield* new AccessDenied({ reason: "Missing room token" });
    }

    const record = yield* store.lookupToken(input.token);

    if (record === undefined || record.roomId !== input.roomId) {
      return yield* new AccessDenied({ reason: "Invalid room token" });
    }

    const grant: AccessGrant =
      record.principalId === undefined
        ? { roomId: record.roomId, role: record.role }
        : { roomId: record.roomId, role: record.role, principalId: record.principalId };

    return grant;
  });

  const issueToken = Effect.fn("Access.issueToken")(function* (input: {
    readonly roomId: RoomId;
    readonly role: AccessRole;
    readonly principalId?: string;
  }) {
    return yield* store.storeToken(input);
  });

  const revokeToken = Effect.fn("Access.revokeToken")(function* (token: Redacted.Redacted) {
    yield* store.deleteToken(token);
  });

  return Service.of({ authorize, issueToken, revokeToken });
}

/** Layer providing the token-backed `Access` service from a `RoomStore`. */
export function tokenAccessLayer(store: RoomStore): Layer.Layer<Service> {
  return Layer.succeed(Service, makeTokenAccess(store));
}
