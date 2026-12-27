import { Option, Schema } from "effect";
import { CommentAction } from "./comments.ts";

/** Which messages one side of a room connection can read. Higher versions read everything lower ones do. */
export const RoomVersion = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("RoomVersion"),
);

export type RoomVersion = typeof RoomVersion.Type;

/** Apps and servers from before the version check never state a version. */
export const UNSTATED_ROOM_VERSION = RoomVersion.make(1);

/**
 * Version of this build. Message schemas are strict, so raise it with every new message, field or
 * operation, and send those only to a side that states at least that version.
 */
export const ROOM_VERSION = RoomVersion.make(3);

/**
 * First version that reads shader colors with a token link and shader values beyond their former
 * ranges, such as a speed above 4 or below 0. See `older-app.ts`.
 */
export const shaderLinkVersion = RoomVersion.make(3);

/** Address parameter in which an app states its version. */
export const roomVersionParameter = "roomVersion";

const decodeVersion = Schema.decodeUnknownOption(
  Schema.FiniteFromString.pipe(Schema.decodeTo(RoomVersion)),
);

/** State this app's version in a room address. Servers from before the version check ignore it. */
export function addRoomVersion(address: string): string {
  const separator = address.includes("?") ? "&" : "?";

  return address + separator + roomVersionParameter + "=" + String(ROOM_VERSION);
}

/** Version from the address an app connected to. An app that stated none is from before the check. */
export function parseRoomVersion(stated: string | null): RoomVersion {
  return Option.getOrElse(decodeVersion(stated), () => UNSTATED_ROOM_VERSION);
}

const threadDeletionVersion = RoomVersion.make(2);

/** First version that reads this comment action. */
function commentActionVersion(action: CommentAction): RoomVersion {
  return CommentAction.match(action, {
    CreateThread: () => UNSTATED_ROOM_VERSION,
    AddReply: () => UNSTATED_ROOM_VERSION,
    EditMessage: () => UNSTATED_ROOM_VERSION,
    DeleteMessage: () => UNSTATED_ROOM_VERSION,
    DeleteThread: () => threadDeletionVersion,
    ToggleReaction: () => UNSTATED_ROOM_VERSION,
    SetThreadStatus: () => UNSTATED_ROOM_VERSION,
    UpdateAnchorFallback: () => UNSTATED_ROOM_VERSION,
  });
}

/** True when a side with this version can read the comment action. */
export function canReadCommentAction(version: RoomVersion, action: CommentAction): boolean {
  return version >= commentActionVersion(action);
}
