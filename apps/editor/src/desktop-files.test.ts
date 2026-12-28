import {
  CommentAuthorId,
  CommentMessageId,
  CommentThreadId,
  FolderId,
  fromSheet,
  LayerId,
  type CommentThread,
} from "@draftroom/core";
import { Option } from "effect";
import { expect, it } from "vitest";
import { packTabFiles, unpackTabFiles } from "./desktop-files.ts";
import { diskCopy, type DiskCopies } from "./disk-copies.ts";
import { FileId, type Directory } from "./file-directory.ts";

const design = (name: string) => fromSheet({ version: 1, name, layers: [] });

const mill = FileId.make("mill");

const copy = FileId.make("copy");

const folder = FolderId.make("work");

const directory: Directory = {
  current: { id: FileId.make("open"), folder: null, updatedAt: 5 },
  files: [
    { id: mill, folder, createdAt: 1, updatedAt: 2, design: design("Mill") },
    { id: copy, folder: null, archived: true, design: design("Mill copy") },
  ],
  folders: [{ id: folder, name: "Work", parent: null }],
};

const threadId = CommentThreadId.make("t1");

const thread: CommentThread = {
  id: threadId,
  anchor: { kind: "page", pageId: design("Mill").activePageId, x: 1, y: 2 },
  status: "open",
  createdAt: 1,
  updatedAt: 1,
  messages: [
    {
      id: CommentMessageId.make("m1"),
      threadId,
      author: { id: CommentAuthorId.make("local"), name: "You", color: "#6346ed" },
      body: "Check the mill",
      attachments: [],
      reactions: [],
      createdAt: 1,
    },
  ],
};

it("brings back the other files with their places on disk, unsaved work and comments", () => {
  const [first] = directory.files;

  if (first === undefined) throw new Error("Expected a file");

  const copies: DiskCopies = new Map([
    [mill, { path: "/work/Mill.draftroom", saved: first.design, conflict: true }],
  ]);

  const packed = packTabFiles(directory, copies, {
    threads: (id) => (id === copy ? [thread] : []),
    unsaved: () => false,
  });

  const opened = Option.getOrThrow(unpackTabFiles(Option.getOrThrow(packed)));

  expect(opened.directory).toEqual(directory);
  expect(diskCopy(opened.copies, mill)).toEqual({
    path: "/work/Mill.draftroom",
    saved: opened.directory.files[0]?.design,
    conflict: true,
  });
  // It was never saved, so it still counts as unsaved work.
  expect(diskCopy(opened.copies, copy)).toEqual({ path: "", saved: null, conflict: false });
  expect(opened.comments.get(mill)).toEqual([]);
  expect(opened.comments.get(copy)).toEqual([thread]);
});

it("keeps a file unsaved when only its comments changed", () => {
  const copies: DiskCopies = new Map(
    directory.files.map((file) => [file.id, { path: "", saved: file.design, conflict: false }]),
  );

  const packed = packTabFiles(directory, copies, {
    threads: () => [],
    unsaved: (id) => id === mill,
  });

  expect(Option.getOrThrow(packed).files.map((file) => file.dirty)).toEqual([true, false]);
});

it("returns nothing when a file cannot be read", () => {
  const packed = Option.getOrThrow(
    packTabFiles(directory, new Map(), { threads: () => [], unsaved: () => false }),
  );

  const broken = packed.files.map((file) => ({ ...file, source: "{bad" }));
  expect(Option.isNone(unpackTabFiles({ ...packed, files: broken }))).toBe(true);
});

it("preserves chosen cover thumbnails on the open file and other files", () => {
  const coverId = LayerId.make("pier");

  const withCovers: Directory = {
    current: { id: FileId.make("open"), folder: null, cover: coverId },
    files: [{ id: mill, folder: null, cover: LayerId.make("bay"), design: design("Mill") }],
    folders: [],
  };

  const packed = Option.getOrThrow(
    packTabFiles(withCovers, new Map(), { threads: () => [], unsaved: () => false }),
  );

  const restored = Option.getOrThrow(unpackTabFiles(packed));
  expect(restored.directory.current.cover).toBe(coverId);
  expect(restored.directory.files[0]?.cover).toBe(LayerId.make("bay"));
});
