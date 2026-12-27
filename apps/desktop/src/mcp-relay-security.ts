import { timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { Effect, Option, Redacted, Schema } from "effect";
import { chmodPath, lstatPath, readText } from "./disk.ts";
import { RELAY_DISCOVERY_FILE, RelayDiscoveryRecord } from "./mcp-relay-wire.ts";

const RelaySecurityReason = Schema.Literals([
  "SymlinkRejected",
  "UnexpectedFileType",
  "WrongOwner",
  "InsecurePermissions",
  "MalformedDiscovery",
  "Unreadable",
]);

class RelaySecurityError extends Schema.TaggedError<
  RelaySecurityError,
  { readonly brand: unique symbol }
>()("RelaySecurityError", {
  reason: RelaySecurityReason,
  message: Schema.String,
}) {}

/** Optional UID provider override for testing wrong-owner checks without root privileges. */
export type OwnershipCheckOptions = {
  readonly getUid?: (() => number | undefined) | undefined;
};

const decodeDiscovery = Schema.decodeUnknownOption(Schema.fromJsonString(RelayDiscoveryRecord), {
  onExcessProperty: "error",
});

function currentPosixUid(options?: OwnershipCheckOptions): number | undefined {
  if (options?.getUid !== undefined) return options.getUid();

  return process.getuid !== undefined ? process.getuid() : undefined;
}

const verifyPrivatePath = Effect.fn("relay.verifyPrivatePath")(function* (
  path: string,
  expectedKind: "dir" | "file",
  options?: OwnershipCheckOptions,
) {
  const stats = yield* Effect.tryPromise({
    try: () => lstatPath(path),
    catch: () =>
      new RelaySecurityError({
        reason: "Unreadable",
        message: "Relay discovery path cannot be inspected.",
      }),
  });

  if (stats === null) {
    return yield* new RelaySecurityError({
      reason: "Unreadable",
      message: "Relay discovery path does not exist.",
    });
  }

  if (stats.isSymbolicLink()) {
    return yield* new RelaySecurityError({
      reason: "SymlinkRejected",
      message: "Relay discovery path must not be a symbolic link.",
    });
  }

  const kindMatches = expectedKind === "dir" ? stats.isDirectory() : stats.isFile();

  if (!kindMatches) {
    return yield* new RelaySecurityError({
      reason: "UnexpectedFileType",
      message: "Relay discovery path does not have the expected file type.",
    });
  }

  const uid = currentPosixUid(options);

  if (uid !== undefined) {
    if (stats.uid !== uid) {
      return yield* new RelaySecurityError({
        reason: "WrongOwner",
        message: "Relay discovery path is owned by a different local user.",
      });
    }

    if ((stats.mode & 0o077) !== 0) {
      return yield* new RelaySecurityError({
        reason: "InsecurePermissions",
        message: "Relay discovery path grants access to other local users.",
      });
    }
  }

  return undefined;
});

/** Tighten a private directory to owner-only permissions (`0o700`) on POSIX systems. */
export const enforcePrivateDirectory = Effect.fn("relay.enforcePrivateDirectory")(function* (
  directory: string,
  options?: OwnershipCheckOptions,
) {
  const uid = currentPosixUid(options);

  if (uid !== undefined) {
    yield* Effect.tryPromise({
      try: () => chmodPath(directory, 0o700),
      catch: () =>
        new RelaySecurityError({
          reason: "Unreadable",
          message: "Could not set owner-only permissions on Draftroom profile directory.",
        }),
    });
  }

  yield* verifyPrivatePath(directory, "dir", options);
});

/** Read and validate `<profile>/mcp-relay.json`, rejecting wrong owners, symlinks, and loose modes. */
export const readVerifiedDiscovery = Effect.fn("relay.readVerifiedDiscovery")(function* (
  profileDirectory: string,
  options?: OwnershipCheckOptions,
) {
  const dirStats = yield* Effect.tryPromise({
    try: () => lstatPath(profileDirectory),
    catch: () =>
      new RelaySecurityError({
        reason: "Unreadable",
        message: "Could not inspect Draftroom profile directory.",
      }),
  });

  if (dirStats === null) return Option.none<RelayDiscoveryRecord>();
  yield* verifyPrivatePath(profileDirectory, "dir", options);

  const discoveryPath = join(profileDirectory, RELAY_DISCOVERY_FILE);

  const fileStats = yield* Effect.tryPromise({
    try: () => lstatPath(discoveryPath),
    catch: () =>
      new RelaySecurityError({
        reason: "Unreadable",
        message: "Could not inspect Draftroom relay discovery file.",
      }),
  });

  if (fileStats === null) return Option.none<RelayDiscoveryRecord>();
  yield* verifyPrivatePath(discoveryPath, "file", options);

  const raw = yield* Effect.tryPromise({
    try: () => readText(discoveryPath),
    catch: () =>
      new RelaySecurityError({
        reason: "Unreadable",
        message: "Could not read Draftroom relay discovery file.",
      }),
  });

  if (raw === null) return Option.none<RelayDiscoveryRecord>();
  const parsed = decodeDiscovery(raw);

  if (Option.isNone(parsed)) {
    return yield* new RelaySecurityError({
      reason: "MalformedDiscovery",
      message: "Draftroom relay discovery file is malformed.",
    });
  }

  return Option.some(parsed.value);
});

/** Constant-time bearer comparison for `/mcp/relay` upgrades and desktop artwork requests. */
export function verifyBearerToken(
  authorizationHeader: string | undefined,
  expectedSecret: Redacted.Redacted,
): boolean {
  if (authorizationHeader === undefined || !authorizationHeader.startsWith("Bearer ")) return false;
  const presented = Buffer.from(authorizationHeader.slice(7), "utf8");
  const expected = Buffer.from(Redacted.value(expectedSecret), "utf8");

  if (presented.length !== expected.length || presented.length === 0) return false;

  return timingSafeEqual(presented, expected);
}
