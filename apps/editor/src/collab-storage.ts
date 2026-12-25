import { Option, Schema } from "effect";
import { ClientId, Replica, ServerSeq, SyncPatch, type RoomId } from "@draftroom/core";

const PersistedRoomState = Schema.Struct({
  version: Schema.Literal(1),
  clientId: ClientId,
  nextOpSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  lastSeq: ServerSeq,
  confirmed: Schema.NullOr(Replica),
  pending: Schema.Array(SyncPatch),
});

/** Locally persisted offline queue and last confirmed replica for one room (never stores tokens). */
export type PersistedRoomState = typeof PersistedRoomState.Type;

const RoomStateJson = Schema.fromJsonString(PersistedRoomState);

const decodeRoomState = Schema.decodeUnknownOption(RoomStateJson, { onExcessProperty: "error" });

const encodeRoomState = Schema.encodeSync(RoomStateJson);

function storageKey(roomId: RoomId): string {
  return "draftroom.collab.v1." + roomId;
}

/** Load any locally cached replica and pending offline patches for `roomId`. */
export function loadCollabState(roomId: RoomId): PersistedRoomState | null {
  try {
    const raw = localStorage.getItem(storageKey(roomId));

    if (raw === null) return null;
    const parsed = decodeRoomState(raw);

    return Option.isSome(parsed) ? parsed.value : null;
  } catch {
    return null;
  }
}

/** Persist the latest confirmed replica and unacknowledged pending patches for offline recovery. */
export function saveCollabState(roomId: RoomId, state: PersistedRoomState): boolean {
  try {
    localStorage.setItem(storageKey(roomId), encodeRoomState(state));

    return true;
  } catch {
    return false;
  }
}
