import { writeDesign, type CommentThread, type DesignFile, type RoomId } from "@draftroom/core";
import { Effect, Option, Schema } from "effect";
import type { CollabAccessError } from "./collab-client.ts";
import { wsUrlToHttpUrl } from "./collab-config.ts";
import { commentsText, loadLocalFileComments } from "./comment-storage.ts";
import { FileId, inArchive, type Directory, type FileEntry } from "./file-directory.ts";

/** A room on its server. The same ID on two servers means two rooms. */
export type RoomAddress = { readonly roomId: RoomId; readonly wsUrl: string };

/** The local file that a room started from, and its content when the two were last the same. */
const RoomOrigin = Schema.Struct({ fileId: FileId, content: Schema.NonEmptyString });

type RoomOrigin = typeof RoomOrigin.Type;

const RoomOriginJson = Schema.fromJsonString(RoomOrigin);

const decodeOrigin = Schema.decodeUnknownOption(RoomOriginJson);

const encodeOrigin = Schema.encodeSync(RoomOriginJson);

function originKey({ roomId, wsUrl }: RoomAddress): string {
  return "draftroom.room-origin.v1:" + wsUrlToHttpUrl(wsUrl) + ":" + roomId;
}

/** Two 32-bit hashes (cyrb53) and the length. They tell whether a file changed, not who changed it. */
function fingerprint(text: string): string {
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;

  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2_654_435_761);
    second = Math.imul(second ^ code, 1_597_334_677);
  }

  first =
    Math.imul(first ^ (first >>> 16), 2_246_822_507) ^
    Math.imul(second ^ (second >>> 13), 3_266_489_909);
  second =
    Math.imul(second ^ (second >>> 16), 2_246_822_507) ^
    Math.imul(first ^ (first >>> 13), 3_266_489_909);

  return [first >>> 0, second >>> 0, text.length].map((part) => part.toString(36)).join("-");
}

/** What a file and its comments contain, no matter which page is open. */
function contentOf(design: DesignFile, comments: readonly CommentThread[]): string | undefined {
  const [first] = design.pages;

  const text = Effect.runSync(Effect.option(writeDesign({ ...design, activePageId: first.id })));

  return Option.isSome(text) ? fingerprint(text.value + "\n" + commentsText(comments)) : undefined;
}

/**
 * Remember that a room and a stored local file have the same content. Without this note, leaving the
 * room makes a new file, so a failure to write it loses nothing.
 */
export function rememberRoomOrigin(
  room: RoomAddress,
  fileId: FileId,
  design: DesignFile,
  comments: readonly CommentThread[],
): void {
  const content = contentOf(design, comments);

  try {
    if (content === undefined) localStorage.removeItem(originKey(room));
    else localStorage.setItem(originKey(room), encodeOrigin({ fileId, content }));
  } catch {
    // Leaving the room then makes a new file.
  }
}

function readRoomOrigin(room: RoomAddress): RoomOrigin | undefined {
  try {
    return Option.getOrUndefined(decodeOrigin(localStorage.getItem(originKey(room))));
  } catch {
    return undefined;
  }
}

/**
 * The stored file that the room started from, or undefined when that is not certain. A file that was
 * edited, renamed, commented or archived since then is no longer the room's.
 */
export function roomOriginFile(
  room: RoomAddress,
  design: DesignFile,
  { current, files, folders }: Directory,
): FileEntry | undefined {
  const origin = readRoomOrigin(room);

  if (origin === undefined) return undefined;
  const all: readonly FileEntry[] = [{ ...current, design }, ...files];
  const file = all.find((item) => item.id === origin.fileId);

  return file !== undefined &&
    !inArchive(file, folders) &&
    contentOf(file.design, loadLocalFileComments(file.id)) === origin.content
    ? file
    : undefined;
}

/** What a tab knew about its room when it left. */
export type RoomAtExit = {
  readonly documentLoaded: boolean;
  readonly pendingCount: number;
  readonly unsyncedBackup: { readonly design: DesignFile } | null;
  readonly accessError: Pick<CollabAccessError, "code"> | null;
};

const lostAccess: ReadonlySet<CollabAccessError["code"]> = new Set([
  "invalid",
  "revoked",
  "expired",
  "team_only",
]);

/** Whether the room no longer lets this person read it. */
export function accessEnded({ accessError }: RoomAtExit): boolean {
  return accessError !== null && lostAccess.has(accessError.code);
}

/**
 * The content to keep when a tab leaves a room, or undefined when there is none to keep. Everyone who
 * can read a room can already download it. After losing access, a person keeps their own unsent edits,
 * which the room also offers as a download, and the last content of a file that was theirs.
 */
export function contentToKeep(
  room: RoomAtExit,
  shown: DesignFile,
  ownFile: boolean,
): DesignFile | undefined {
  if (room.unsyncedBackup !== null) return room.unsyncedBackup.design;

  if (accessEnded(room) && !ownFile) return undefined;

  return room.documentLoaded || room.pendingCount > 0 ? shown : undefined;
}

/** A name that no other file has, such as "Harbor 2". */
export function freeFileName(name: string, taken: readonly string[]): string {
  const lower = new Set(taken.map((item) => item.toLowerCase()));
  const base = name.trim() === "" ? "Untitled" : name;
  let next = base;

  for (let count = 2; lower.has(next.toLowerCase()); count += 1) next = base + " " + String(count);

  return next;
}
