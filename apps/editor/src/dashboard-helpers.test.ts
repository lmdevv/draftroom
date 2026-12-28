import { fromSheet, LayerId } from "@draftroom/core";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  buildDashboardFileLink,
  canDropOnFolder,
  duplicateFileEntries,
  focusAfterRemoval,
  folderContains,
  formatRelativeTime,
  libraryFailureMessage,
  recentFiles,
  resolveMenuTargets,
  storedDate,
} from "./dashboard-helpers.ts";
import { changeFile, directory, FileId, type Directory, type FileEntry } from "./file-directory.ts";
import { FolderId, type Folder } from "./file-folders.ts";
import { LibraryFailure } from "./mcp-files.ts";

describe("formatRelativeTime", () => {
  const now = 1_750_000_000_000;

  it("formats seconds, minutes, hours, days, months and years cleanly", () => {
    expect(formatRelativeTime(now + 5_000, now)).toBe("just now");
    expect(formatRelativeTime(now, now)).toBe("just now");
    expect(formatRelativeTime(now - 59_000, now)).toBe("just now");
    expect(formatRelativeTime(now - 60_000, now)).toBe("1 minute ago");
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe("5 minutes ago");
    expect(formatRelativeTime(now - 3_600_000, now)).toBe("1 hour ago");
    expect(formatRelativeTime(now - 4 * 3_600_000, now)).toBe("4 hours ago");
    expect(formatRelativeTime(now - 86_400_000, now)).toBe("1 day ago");
    expect(formatRelativeTime(now - 20 * 86_400_000, now)).toBe("20 days ago");
    expect(formatRelativeTime(now - 30 * 86_400_000, now)).toBe("1 month ago");
    expect(formatRelativeTime(now - 95 * 86_400_000, now)).toBe("3 months ago");
    expect(formatRelativeTime(now - 365 * 86_400_000, now)).toBe("1 year ago");
    expect(formatRelativeTime(now - 800 * 86_400_000, now)).toBe("2 years ago");
  });
});

describe("storedDate", () => {
  it("has no date for a missing time or one that no date can hold", () => {
    expect(storedDate(0)?.toISOString()).toBe("1970-01-01T00:00:00.000Z");
    expect(storedDate(8_640_000_000_000_000)).toBeDefined();
    expect(storedDate(9_000_000_000_000_000)).toBeUndefined();
    expect(storedDate(undefined)).toBeUndefined();
  });
});

describe("focusAfterRemoval", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => FileId.make(id));

  if (a === undefined || b === undefined || c === undefined || d === undefined)
    throw new Error("Expected four files");

  it("prefers the next file, then the closest one before", () => {
    expect(focusAfterRemoval([a, b, c, d], new Set([b]))).toEqual([c, d, a]);
    expect(focusAfterRemoval([a, b, c, d], new Set([b, d]))).toEqual([c, a]);
    expect(focusAfterRemoval([a, b], new Set([a, b]))).toEqual([]);
    expect(focusAfterRemoval([a, b], new Set([c]))).toEqual([a, b]);
  });
});

describe("resolveMenuTargets", () => {
  const a = FileId.make("a");
  const b = FileId.make("b");
  const c = FileId.make("c");

  it("applies to the whole selection only when the right-clicked file is in a multi-selection", () => {
    expect([...resolveMenuTargets(a, new Set())]).toEqual([a]);
    expect([...resolveMenuTargets(a, new Set([a]))]).toEqual([a]);
    expect([...resolveMenuTargets(a, new Set([b, c]))]).toEqual([a]);
    expect([...resolveMenuTargets(b, new Set([b, c]))]).toEqual([b, c]);
  });
});

describe("duplicateFileEntries", () => {
  it("duplicates targeted files in order with fresh IDs, copy names and timestamps", () => {
    const folder = FolderId.make("folder-1");
    const cover = LayerId.make("artboard-1");

    const entries: readonly FileEntry[] = [
      {
        id: FileId.make("one"),
        folder,
        cover,
        design: fromSheet({ version: 1, name: "Harbor Book", layers: [] }),
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: FileId.make("two"),
        folder: null,
        design: fromSheet({ version: 1, name: "Signal", layers: [] }),
      },
    ];

    let count = 0;

    const copies = duplicateFileEntries(
      entries,
      new Set([FileId.make("one"), FileId.make("two")]),
      5000,
      () => FileId.make("copy-" + String(++count)),
    );

    expect(copies).toHaveLength(2);
    expect(copies[0]).toMatchObject({
      id: FileId.make("copy-1"),
      folder,
      cover,
      createdAt: 5000,
      updatedAt: 5000,
    });
    expect(copies[0]?.design.name).toBe("Harbor Book copy");
    expect(copies[1]).toMatchObject({
      id: FileId.make("copy-2"),
      folder: null,
      createdAt: 5000,
      updatedAt: 5000,
    });
    expect(copies[1]?.design.name).toBe("Signal copy");
  });
});

describe("buildDashboardFileLink and libraryFailureMessage", () => {
  it("builds a local browser deep link targeting the file's active page", () => {
    const design = fromSheet({ version: 1, name: "Pier", layers: [] });

    const built = buildDashboardFileLink(
      { id: FileId.make("pier-1"), folder: null, design },
      "http://127.0.0.1:4821",
      "/",
    );

    expect(built.url).toBe("http://127.0.0.1:4821/#file=pier-1&page=" + design.activePageId);
    expect(built.notice).toMatch(/this browser only/i);
  });

  it("maps library failures to clear dashboard messages", () => {
    expect(
      libraryFailureMessage(new LibraryFailure({ code: "SaveFailed" }), "Fallback", null),
    ).toContain("Save failed");
    expect(
      libraryFailureMessage(new LibraryFailure({ code: "FilesChanged" }), "Fallback", null),
    ).toContain("another tab");
    expect(
      libraryFailureMessage(new LibraryFailure({ code: "CurrentFile" }), "Fallback", null),
    ).toContain("open file");
    expect(
      libraryFailureMessage(
        new LibraryFailure({ code: "LibraryUnavailable" }),
        "Fallback",
        "Autosave paused.",
      ),
    ).toBe("Autosave paused.");
    expect(
      libraryFailureMessage(new LibraryFailure({ code: "FileNotFound" }), "Fallback", null),
    ).toBe("Fallback");
  });
});

describe("directory timestamps", () => {
  const decode = Schema.decodeUnknownSync(directory, { onExcessProperty: "error" });

  it("loads legacy directories without timestamps and preserves timestamps across file switches", () => {
    const designA = fromSheet({ version: 1, name: "Legacy", layers: [] });
    const designB = fromSheet({ version: 1, name: "Timed", layers: [] });

    const legacy = decode({
      current: { id: "a", folder: null },
      files: [{ id: "b", folder: null, design: designB }],
      folders: [],
    });

    expect(legacy.current.createdAt).toBeUndefined();
    expect(legacy.files[0]?.updatedAt).toBeUndefined();

    const timed: Directory = decode({
      current: { id: "a", folder: null, createdAt: 100, updatedAt: 200 },
      files: [{ id: "b", folder: null, design: designB, createdAt: 300, updatedAt: 400 }],
      folders: [],
    });

    const target = timed.files[0];

    if (target === undefined) throw new Error("Expected file b");
    const switched = changeFile(timed, designA, target);

    expect(switched.current).toEqual({
      id: FileId.make("b"),
      folder: null,
      createdAt: 300,
      updatedAt: 400,
    });
    expect(switched.files[0]).toMatchObject({
      id: FileId.make("a"),
      createdAt: 100,
      updatedAt: 200,
    });

    expect(() =>
      decode({
        current: { id: "a", folder: null, createdAt: -1 },
        files: [],
        folders: [],
      }),
    ).toThrow();
  });
});

describe("recentFiles, folderContains, and canDropOnFolder", () => {
  const f1 = FileId.make("file-1");
  const f2 = FileId.make("file-2");
  const f3 = FileId.make("file-3");
  const parent = FolderId.make("parent");
  const child = FolderId.make("child");
  const sibling = FolderId.make("sibling");

  const folders: readonly Folder[] = [
    { id: parent, name: "Parent", parent: null },
    { id: child, name: "Child", parent },
    { id: sibling, name: "Sibling", parent: null },
  ];

  const entries: readonly FileEntry[] = [
    {
      id: f1,
      folder: null,
      design: fromSheet({ version: 1, name: "Old", layers: [] }),
      createdAt: 100,
      updatedAt: 100,
    },
    {
      id: f2,
      folder: parent,
      design: fromSheet({ version: 1, name: "Newer", layers: [] }),
      createdAt: 200,
      updatedAt: 500,
    },
    {
      id: f3,
      folder: child,
      design: fromSheet({ version: 1, name: "Newest", layers: [] }),
      createdAt: 300,
      updatedAt: 900,
    },
  ];

  it("orders files by last edit, creation, or recorded last-used timestamp", () => {
    expect(recentFiles(entries, f1).map((item) => item.id)).toEqual([f3, f2, f1]);
    expect(recentFiles(entries, f1, { [f1]: 1200 }).map((item) => item.id)).toEqual([f1, f3, f2]);
  });

  it("detects nested folder containment and blocks invalid folder drops", () => {
    expect(folderContains(folders, parent, parent)).toBe(true);
    expect(folderContains(folders, parent, child)).toBe(true);
    expect(folderContains(folders, child, parent)).toBe(false);
    expect(folderContains(folders, parent, sibling)).toBe(false);
    expect(folderContains(folders, parent, null)).toBe(false);

    expect(
      canDropOnFolder({
        drag: { kind: "file", ids: new Set([f1]) },
        targetFolder: parent,
        folders,
        files: entries,
      }),
    ).toBe(true);
    expect(
      canDropOnFolder({
        drag: { kind: "file", ids: new Set([f1]) },
        targetFolder: null,
        folders,
        files: entries,
      }),
    ).toBe(false);
    expect(
      canDropOnFolder({
        drag: { kind: "folder", id: parent },
        targetFolder: child,
        folders,
        files: entries,
      }),
    ).toBe(false);
    expect(
      canDropOnFolder({
        drag: { kind: "folder", id: parent },
        targetFolder: sibling,
        folders,
        files: entries,
      }),
    ).toBe(true);
    expect(
      canDropOnFolder({
        drag: { kind: "folder", id: child },
        targetFolder: null,
        folders,
        files: entries,
      }),
    ).toBe(true);
    expect(
      canDropOnFolder({
        drag: { kind: "folder", id: child },
        targetFolder: parent,
        folders,
        files: entries,
      }),
    ).toBe(false);
  });
});
