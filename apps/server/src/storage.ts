import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Effect, Redacted, Schema, Semaphore } from "effect";
import {
  AccessRole,
  applyPatch,
  canonicalJson,
  colorLinkVersion,
  deletingColorsLast,
  designToReplica,
  fromSheet,
  isDesign,
  isDesignIncremental,
  normalizeReplica,
  Replica,
  RoomId,
  ServerSeq,
  settleSavedLinks,
  SyncPatch,
  type ConfirmedPatch,
  type DesignFile,
  type Layer,
  type LayerId,
  type NormalizationCache,
  type ThemeModeId,
  patchFromOlderApp,
  ROOM_VERSION,
  shaderLinkVersion,
  type RoomChange,
  type RoomVersion,
} from "@draftroom/core";

/** Recoverable SQLite persistence failure in the collaboration server. */
export class StorageError extends Schema.TaggedError<
  StorageError,
  { readonly brand: unique symbol }
>()("StorageError", {
  operation: Schema.String,
  reason: Schema.String,
}) {}

/** Returned when a client joins or mutates a room that does not exist. */
export class RoomNotFound extends Schema.TaggedError<
  RoomNotFound,
  { readonly brand: unique symbol }
>()("RoomNotFound", {
  roomId: RoomId,
}) {}

/** Returned when a client submits a semantically or structurally invalid patch. */
export class InvalidPatchError extends Schema.TaggedError<
  InvalidPatchError,
  { readonly brand: unique symbol }
>()("InvalidPatchError", {
  reason: Schema.String,
}) {}

const ReplicaJson = Schema.fromJsonString(Replica);

const SyncPatchJson = Schema.fromJsonString(SyncPatch);

const encodeReplica = Schema.encodeEffect(ReplicaJson);

const decodeReplica = Schema.decodeEffect(ReplicaJson, { onExcessProperty: "error" });

const encodePatch = Schema.encodeEffect(SyncPatchJson);

const decodePatch = Schema.decodeEffect(SyncPatchJson, { onExcessProperty: "error" });

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Json));

/** Digest of a patch that does not depend on key order, so exact retries always match. */
const patchDigest = Effect.fn("roomStore.patchDigest")(function* (encodedPatch: string) {
  const value = yield* decodeJson(encodedPatch);

  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
});

const RoomRow = Schema.Struct({
  room_id: Schema.String,
  snapshot_seq: Schema.Int,
  snapshot_json: Schema.String,
});

const PatchRow = Schema.Struct({
  server_seq: Schema.Int,
  patch_json: Schema.String,
});

const DedupRow = Schema.Struct({
  server_seq: Schema.Int,
  patch_digest: Schema.String,
});

const TokenRow = Schema.Struct({
  room_id: Schema.String,
  role: AccessRole,
  principal_id: Schema.NullOr(Schema.String),
});

const CountRow = Schema.Struct({
  count: Schema.Int,
});

const decodeRoomRow = Schema.decodeUnknownEffect(RoomRow);

const decodePatchRow = Schema.decodeUnknownEffect(PatchRow);

const decodeDedupRow = Schema.decodeUnknownEffect(DedupRow);

const decodeTokenRow = Schema.decodeUnknownEffect(TokenRow);

const decodeCountRow = Schema.decodeUnknownEffect(CountRow);

export type TokenRecord = {
  readonly roomId: RoomId;
  readonly role: AccessRole;
  readonly principalId?: string;
};

export type LoadedRoom = {
  readonly roomId: RoomId;
  readonly seq: ServerSeq;
  readonly snapshot: Replica | null;
  readonly patches: readonly ConfirmedPatch[];
};

export type CommitResult = {
  readonly confirmed: ConfirmedPatch;
  readonly compacted: boolean;
} & (
  | { readonly deduplicated: true }
  /** `change` is what the patch did to the room. */
  | { readonly deduplicated: false; readonly change: RoomChange }
);

/** A patch that is new to the room, so everybody in it needs it. */
export type NewCommit = Extract<CommitResult, { readonly deduplicated: false }>;

/** What a commit needs besides the patch. */
type CommitOptions = {
  /** Runs inside the patch's transaction, so its writes commit or roll back with the patch. */
  readonly alongside?: (confirmed: ConfirmedPatch) => void;
  /** Version of the app that sent the patch. Without one, this server made it. */
  readonly sender?: RoomVersion;
};

export type RoomStoreOptions = {
  readonly dbPath: string;
  readonly compactionThreshold?: number;
};

function hashToken(token: Redacted.Redacted): string {
  return createHash("sha256").update(Redacted.value(token), "utf8").digest("hex");
}

function defaultDesign(): DesignFile {
  return fromSheet({ version: 1, name: "Untitled", layers: [] });
}

function validatePatchTargets(replica: Replica, patch: SyncPatch): string | undefined {
  const knownLayers = new Set<string>(Object.keys(replica.layers));

  for (const op of patch.ops) {
    if (op.op === "layer.create") {
      knownLayers.add(op.id);
      continue;
    }

    if (
      (op.op === "layer.set" ||
        op.op === "layer.unset" ||
        op.op === "layer.link" ||
        op.op === "layer.override.set" ||
        op.op === "layer.override.unset" ||
        op.op === "layer.fill.add" ||
        op.op === "layer.fill.remove" ||
        op.op === "layer.fill.restore" ||
        op.op === "layer.fill.order" ||
        op.op === "layer.fill.set" ||
        op.op === "layer.fill.replace" ||
        op.op === "layer.style.set" ||
        op.op === "layer.style.off" ||
        op.op === "layer.parent" ||
        op.op === "layer.order" ||
        op.op === "layer.pageId") &&
      !knownLayers.has(op.id)
    ) {
      return "Unknown layer target: " + op.id;
    }
  }

  return undefined;
}

/**
 * Cohesive SQLite persistence capability for rooms, patch logs, idempotent op deduplication,
 * and hashed room access tokens.
 */
export interface RoomStore {
  /** Direct SQLite handle exposed only as an extension seam for sibling server modules. */
  readonly database: DatabaseSync;
  /** Serialize SQLite work against the shared single connection semaphore. */
  readonly exclusive: <A, E>(work: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  readonly createRoom: (
    roomId: RoomId,
    initialDesign?: DesignFile,
  ) => Effect.Effect<void, StorageError>;
  readonly loadRoom: (
    roomId: RoomId,
    sinceSeq: ServerSeq,
  ) => Effect.Effect<LoadedRoom, RoomNotFound | StorageError>;
  readonly currentReplica: (roomId: RoomId) => Effect.Effect<Replica, RoomNotFound | StorageError>;
  readonly commitPatch: (
    roomId: RoomId,
    patch: SyncPatch,
    options?: CommitOptions,
  ) => Effect.Effect<CommitResult, RoomNotFound | InvalidPatchError | StorageError>;
  readonly evictRoom: (roomId: RoomId) => void;
  readonly isRoomCached: (roomId: RoomId) => boolean;
  readonly storeToken: (input: {
    readonly roomId: RoomId;
    readonly role: AccessRole;
    readonly principalId?: string;
  }) => Effect.Effect<Redacted.Redacted, StorageError>;
  readonly lookupToken: (
    token: Redacted.Redacted,
  ) => Effect.Effect<TokenRecord | undefined, StorageError>;
  readonly deleteToken: (token: Redacted.Redacted) => Effect.Effect<void, StorageError>;
  readonly close: () => void;
}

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

function decodeStorageSchema<A>(
  operation: string,
  effect: Effect.Effect<A, Schema.SchemaError>,
): Effect.Effect<A, StorageError> {
  return effect.pipe(
    Effect.mapError((error) => new StorageError({ operation, reason: error.message })),
  );
}

type CachedRoom = {
  readonly snapshotSeq: ServerSeq;
  readonly replica: Replica;
  readonly currentSeq: ServerSeq;
  readonly normalization?: NormalizationCache;
  readonly trustedLayers?: ReadonlySet<Layer>;
};

type CommitTxOutcome = {
  readonly result: CommitResult;
  readonly nextCache?: CachedRoom;
};

function buildValidationCache(replica: Replica, design: DesignFile) {
  const layers = new Map<LayerId, Layer>();
  const trustedLayers = new Set<Layer>();

  for (const page of design.pages) {
    for (const layer of page.layers) {
      layers.set(layer.id, layer);
      trustedLayers.add(layer);
    }
  }

  const validModeIds = new Set<ThemeModeId>((design.themeModes ?? []).map((mode) => mode.id));

  return {
    normalization: { replica, validModeIds, layers },
    trustedLayers,
  };
}

/** Open or initialize a durable WAL-mode SQLite store for collaboration rooms. */
export function openRoomStore(options: RoomStoreOptions): RoomStore {
  const compactionThreshold = Math.max(1, options.compactionThreshold ?? 50);
  const db = new DatabaseSync(options.dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS rooms (
      room_id TEXT PRIMARY KEY,
      snapshot_seq INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patches (
      room_id TEXT NOT NULL,
      server_seq INTEGER NOT NULL,
      client_id TEXT NOT NULL,
      op_seq INTEGER NOT NULL,
      patch_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, server_seq),
      UNIQUE (room_id, client_id, op_seq),
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS op_dedup (
      room_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      op_seq INTEGER NOT NULL,
      server_seq INTEGER NOT NULL,
      patch_digest TEXT NOT NULL,
      PRIMARY KEY (room_id, client_id, op_seq),
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS room_tokens (
      token_hash TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
      principal_id TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
    );
  `);

  const stmtInsertRoom = db.prepare(
    "INSERT INTO rooms (room_id, snapshot_seq, snapshot_json, created_at, updated_at) VALUES (?, 0, ?, ?, ?)",
  );

  const stmtSelectRoom = db.prepare(
    "SELECT room_id, snapshot_seq, snapshot_json FROM rooms WHERE room_id = ?",
  );

  const stmtSelectPatchesAfter = db.prepare(
    "SELECT server_seq, patch_json FROM patches WHERE room_id = ? AND server_seq > ? ORDER BY server_seq ASC",
  );

  const stmtSelectDedup = db.prepare(
    "SELECT server_seq, patch_digest FROM op_dedup WHERE room_id = ? AND client_id = ? AND op_seq = ?",
  );

  const stmtInsertPatch = db.prepare(
    "INSERT INTO patches (room_id, server_seq, client_id, op_seq, patch_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );

  const stmtInsertDedup = db.prepare(
    "INSERT INTO op_dedup (room_id, client_id, op_seq, server_seq, patch_digest) VALUES (?, ?, ?, ?, ?)",
  );

  const stmtCountPatches = db.prepare("SELECT COUNT(*) AS count FROM patches WHERE room_id = ?");

  const stmtUpdateSnapshot = db.prepare(
    "UPDATE rooms SET snapshot_seq = ?, snapshot_json = ?, updated_at = ? WHERE room_id = ?",
  );

  const stmtDeleteCompactedPatches = db.prepare(
    "DELETE FROM patches WHERE room_id = ? AND server_seq <= ?",
  );

  const stmtInsertToken = db.prepare(
    "INSERT INTO room_tokens (token_hash, room_id, role, principal_id, created_at) VALUES (?, ?, ?, ?, ?)",
  );

  const stmtSelectToken = db.prepare(
    "SELECT room_id, role, principal_id FROM room_tokens WHERE token_hash = ?",
  );

  const stmtDeleteToken = db.prepare("DELETE FROM room_tokens WHERE token_hash = ?");

  const activeCache = new Map<RoomId, CachedRoom>();

  // All rooms share one connection, so another fiber must never run inside an open transaction.
  const connection = Semaphore.makeUnsafe(1);

  function exclusive<A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return connection.withPermit(work);
  }

  const loadFullState = Effect.fn("roomStore.loadFullState")(function* (roomId: RoomId) {
    const rawRoom = yield* sqlEffect("selectRoom", () => stmtSelectRoom.get(roomId));

    if (rawRoom === undefined) return yield* new RoomNotFound({ roomId });
    const room = yield* decodeStorageSchema("decodeRoom", decodeRoomRow(rawRoom));
    const saved = yield* decodeStorageSchema("decodeReplica", decodeReplica(room.snapshot_json));
    const snapshot = settleSavedLinks(saved);

    const rawPatches = yield* sqlEffect("selectPatches", () =>
      stmtSelectPatchesAfter.all(roomId, room.snapshot_seq),
    );

    let replica = snapshot;
    let currentSeq = ServerSeq.make(room.snapshot_seq);
    const patches: ConfirmedPatch[] = [];

    for (const rawRow of rawPatches) {
      const row = yield* decodeStorageSchema("decodePatchRow", decodePatchRow(rawRow));
      const patch = yield* decodeStorageSchema("decodePatch", decodePatch(row.patch_json));
      const seq = ServerSeq.make(row.server_seq);
      replica = applyPatch(replica, patch, seq);
      currentSeq = seq;
      patches.push({ serverSeq: seq, patch });
    }

    return {
      snapshotSeq: ServerSeq.make(room.snapshot_seq),
      snapshot,
      replica,
      currentSeq,
      patches,
    };
  });

  const createRoom = Effect.fn("roomStore.createRoom")(function* (
    roomId: RoomId,
    initialDesign?: DesignFile,
  ) {
    const replica = designToReplica(initialDesign ?? defaultDesign());
    const encoded = yield* decodeStorageSchema("encodeReplica", encodeReplica(replica));
    const now = Date.now();
    yield* sqlEffect("createRoom", () => {
      stmtInsertRoom.run(roomId, encoded, now, now);
    });
  });

  const loadRoom = Effect.fn("roomStore.loadRoom")(function* (roomId: RoomId, sinceSeq: ServerSeq) {
    const state = yield* loadFullState(roomId);

    activeCache.set(roomId, {
      snapshotSeq: state.snapshotSeq,
      replica: state.replica,
      currentSeq: state.currentSeq,
    });

    // A client ahead of this room saw a history that a restore removed, so it needs a full copy.
    if (sinceSeq > 0 && sinceSeq >= state.snapshotSeq && sinceSeq <= state.currentSeq) {
      const missed = state.patches.filter((entry) => entry.serverSeq > sinceSeq);

      return {
        roomId,
        seq: state.currentSeq,
        snapshot: null,
        patches: missed,
      };
    }

    return {
      roomId,
      seq: state.currentSeq,
      snapshot: state.snapshot,
      patches: state.patches,
    };
  });

  const currentReplica = Effect.fn("roomStore.currentReplica")(function* (roomId: RoomId) {
    const cached = activeCache.get(roomId);

    if (cached !== undefined) return cached.replica;
    const state = yield* loadFullState(roomId);

    return state.replica;
  });

  const commitPatch = Effect.fn("roomStore.commitPatch")(function* (
    roomId: RoomId,
    sent: SyncPatch,
    { alongside, sender = ROOM_VERSION }: CommitOptions = {},
  ) {
    yield* sqlEffect("beginTransaction", () => {
      db.exec("BEGIN IMMEDIATE");
    });

    const body = Effect.gen(function* () {
      // A repeated patch is compared with what the app sent, not with what the room made of it.
      const encodedSent = yield* decodeStorageSchema("encodePatch", encodePatch(sent));
      const digest = yield* decodeStorageSchema("digestPatch", patchDigest(encodedSent));

      const existingRaw = yield* sqlEffect("selectDedup", () =>
        stmtSelectDedup.get(roomId, sent.opId.clientId, sent.opId.seq),
      );

      if (existingRaw !== undefined) {
        const dedup = yield* decodeStorageSchema("decodeDedup", decodeDedupRow(existingRaw));

        if (dedup.patch_digest !== digest) {
          return yield* new InvalidPatchError({
            reason: "Conflicting patch submitted under an already-committed operation ID",
          });
        }

        const confirmed: ConfirmedPatch = {
          serverSeq: ServerSeq.make(dedup.server_seq),
          patch: sent,
        };

        const outcome: CommitTxOutcome = {
          result: { deduplicated: true, confirmed, compacted: false },
        };

        return outcome;
      }

      const cached = activeCache.get(roomId);
      const base = cached ?? (yield* loadFullState(roomId));
      const known = sender < shaderLinkVersion ? patchFromOlderApp(sent, base.replica) : sent;
      // Apps from before that version write the color of every link that they end.
      const patch = sender < colorLinkVersion ? deletingColorsLast(known) : known;

      const encodedPatch =
        patch === sent
          ? encodedSent
          : yield* decodeStorageSchema("encodePatch", encodePatch(patch));

      const targetError = validatePatchTargets(base.replica, patch);

      if (targetError !== undefined) {
        return yield* new InvalidPatchError({ reason: targetError });
      }

      const nextSeq = ServerSeq.make(base.currentSeq + 1);
      const nextReplica = applyPatch(base.replica, patch, nextSeq);

      const normalized = normalizeReplica(nextReplica, undefined, cached?.normalization);

      const valid =
        cached?.trustedLayers !== undefined
          ? isDesignIncremental(normalized, cached.trustedLayers)
          : isDesign(normalized);

      if (!valid) {
        return yield* new InvalidPatchError({
          reason: "Normalized document failed schema validation",
        });
      }

      const now = Date.now();

      yield* sqlEffect("insertPatch", () => {
        stmtInsertPatch.run(
          roomId,
          nextSeq,
          patch.opId.clientId,
          patch.opId.seq,
          encodedPatch,
          now,
        );
        stmtInsertDedup.run(roomId, patch.opId.clientId, patch.opId.seq, nextSeq, digest);
      });

      const countRaw = yield* sqlEffect("countPatches", () => stmtCountPatches.get(roomId));
      const countRow = yield* decodeStorageSchema("decodeCount", decodeCountRow(countRaw));
      let compacted = false;
      let nextSnapshotSeq = base.snapshotSeq;

      if (countRow.count >= compactionThreshold) {
        const encodedSnapshot = yield* decodeStorageSchema(
          "encodeCompactedReplica",
          encodeReplica(nextReplica),
        );

        yield* sqlEffect("compactRoom", () => {
          stmtUpdateSnapshot.run(nextSeq, encodedSnapshot, now, roomId);
          stmtDeleteCompactedPatches.run(roomId, nextSeq);
        });
        compacted = true;
        nextSnapshotSeq = nextSeq;
      }

      const confirmed: ConfirmedPatch = { serverSeq: nextSeq, patch };

      if (alongside !== undefined) {
        yield* sqlEffect("writeAlongsidePatch", () => alongside(confirmed));
      }

      const validationCache = buildValidationCache(nextReplica, normalized);

      return {
        result: {
          deduplicated: false,
          confirmed,
          compacted,
          change: { before: base.replica, after: nextReplica },
        } satisfies CommitResult,
        nextCache: {
          snapshotSeq: nextSnapshotSeq,
          replica: nextReplica,
          currentSeq: nextSeq,
          normalization: validationCache.normalization,
          trustedLayers: validationCache.trustedLayers,
        } satisfies CachedRoom,
      };
    });

    return yield* body.pipe(
      Effect.tap(({ nextCache }) =>
        sqlEffect("commitTransaction", () => {
          db.exec("COMMIT");
        }).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              if (nextCache !== undefined) activeCache.set(roomId, nextCache);
            }),
          ),
        ),
      ),
      Effect.map(({ result }) => result),
      Effect.onError(() =>
        Effect.sync(() => {
          activeCache.delete(roomId);

          if (db.isTransaction) db.exec("ROLLBACK");
        }),
      ),
    );
  });

  const storeToken = Effect.fn("roomStore.storeToken")(function* (input: {
    readonly roomId: RoomId;
    readonly role: AccessRole;
    readonly principalId?: string;
  }) {
    const raw = Redacted.make(randomBytes(32).toString("base64url"));
    const digest = hashToken(raw);
    const now = Date.now();

    yield* sqlEffect("insertToken", () => {
      stmtInsertToken.run(digest, input.roomId, input.role, input.principalId ?? null, now);
    });

    return raw;
  });

  const lookupToken = Effect.fn("roomStore.lookupToken")(function* (token: Redacted.Redacted) {
    const digest = hashToken(token);
    const raw = yield* sqlEffect("selectToken", () => stmtSelectToken.get(digest));

    if (raw === undefined) return undefined;
    const row = yield* decodeStorageSchema("decodeToken", decodeTokenRow(raw));

    const roomId = yield* decodeStorageSchema(
      "decodeTokenRoomId",
      Schema.decodeEffect(RoomId)(row.room_id),
    );

    const record: TokenRecord =
      row.principal_id === null
        ? { roomId, role: row.role }
        : { roomId, role: row.role, principalId: row.principal_id };

    return record;
  });

  const deleteToken = Effect.fn("roomStore.deleteToken")(function* (token: Redacted.Redacted) {
    const digest = hashToken(token);

    yield* sqlEffect("deleteToken", () => {
      stmtDeleteToken.run(digest);
    });
  });

  return {
    database: db,
    exclusive,
    createRoom: (roomId, initialDesign) => exclusive(createRoom(roomId, initialDesign)),
    loadRoom: (roomId, sinceSeq) => exclusive(loadRoom(roomId, sinceSeq)),
    currentReplica: (roomId) => exclusive(currentReplica(roomId)),
    commitPatch: (roomId, patch, commit) => exclusive(commitPatch(roomId, patch, commit)),
    evictRoom: (roomId: RoomId) => {
      activeCache.delete(roomId);
    },
    isRoomCached: (roomId: RoomId) => activeCache.has(roomId),
    storeToken: (input) => exclusive(storeToken(input)),
    lookupToken: (token) => exclusive(lookupToken(token)),
    deleteToken: (token) => exclusive(deleteToken(token)),
    close: () => {
      activeCache.clear();
      db.close();
    },
  };
}
