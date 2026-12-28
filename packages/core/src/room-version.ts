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
 * First version that understands component content slots (`contentSlot` / `contentSlotCleared`).
 */
export const CONTENT_SLOTS_ROOM_VERSION = RoomVersion.make(6);

/**
 * First version that understands color token links on borders, outlines, shadows, text strokes,
 * underlines, gradient stops, extra fills, text runs, and page fills.
 */
export const colorLinkVersion = RoomVersion.make(7);

/**
 * First version that understands component instance size overrides (`width`, `height`,
 * `widthSizing`, `heightSizing`, `offsetX`, `offsetY`, and size variable/token links in `overrides`).
 */
export const instanceSizeVersion = RoomVersion.make(8);

/**
 * First version that understands Fill, Border, Outline, Shadow, Corners, and token bindings on
 * parent SVG groups (`group: true` frames containing only paths and groups of paths).
 */
export const svgPanelsVersion = RoomVersion.make(9);

/** First version that reads a gap below zero. */
export const negativeGapVersion = RoomVersion.make(10);

/**
 * Version of this build. Message schemas are strict, so raise it with every new message, field or
 * operation, and send those only to a side that states at least that version.
 */
export const ROOM_VERSION = RoomVersion.make(10);

/**
 * First version that reads shader colors with a token link and shader values beyond their former
 * ranges, such as a speed above 4 or below 0. See `older-app.ts`.
 */
export const shaderLinkVersion = RoomVersion.make(4);

/** First version that reads placement styles, such as a margin or `flex-grow`, in the extra CSS. */
export const itemStylesVersion = RoomVersion.make(5);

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

const fillNamesVersion = RoomVersion.make(2);

/**
 * True when servers of this version store the names of fills. With an older one, each app derives
 * them for itself, so they can differ from the names that the server gives them once it is updated.
 */
export function storesFillNames(version: RoomVersion): boolean {
  return version >= fillNamesVersion;
}

/** The version that both this app and a server of the given version can read. */
export function sharedRoomVersion(server: RoomVersion): RoomVersion {
  return RoomVersion.make(Math.min(server, ROOM_VERSION));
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
