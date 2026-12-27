import { fromSheet } from "@draftroom/core";
import { expect, it } from "vitest";
import {
  changeDiskCopy,
  changeDiskPath,
  diskCopy,
  otherFilesUnsaved,
  type DiskCopies,
} from "./disk-copies.ts";
import { FileId } from "./file-directory.ts";

const mill = FileId.make("mill");

const copy = FileId.make("copy");

const design = fromSheet({ version: 1, name: "Mill", layers: [] });

const opened: DiskCopies = new Map([
  [mill, { path: "/work/Mill.draftroom", saved: design, conflict: false }],
]);

it("gives a file no path until it has its own", () => {
  expect(diskCopy(opened, copy)).toEqual({ path: "", saved: null, conflict: false });
  expect(diskCopy(opened, mill).path).toBe("/work/Mill.draftroom");
});

it("takes a path away from the file that had it before", () => {
  const next = changeDiskCopy(opened, copy, { path: "/work/Mill.draftroom", saved: design });
  expect(diskCopy(next, copy).path).toBe("/work/Mill.draftroom");
  expect(diskCopy(next, mill)).toEqual({ path: "", saved: null, conflict: false });

  // Files without a path do not take anything from each other.
  const cleared = changeDiskCopy(changeDiskCopy(opened, copy, { saved: design }), mill, {
    path: "",
  });

  expect(diskCopy(cleared, copy).saved).toBe(design);
  expect(diskCopy(cleared, mill).saved).toBe(design);
});

it("marks a conflict on the file with that path only", () => {
  const next = changeDiskPath(changeDiskCopy(opened, copy, {}), "/work/Mill.draftroom", {
    conflict: true,
  });

  expect(diskCopy(next, mill)).toMatchObject({ path: "/work/Mill.draftroom", conflict: true });
  expect(diskCopy(next, copy).conflict).toBe(false);
  expect(changeDiskPath(opened, "", { conflict: true })).toBe(opened);
  expect(changeDiskPath(opened, "/work/Other.draftroom", { conflict: true })).toBe(opened);
});

it("finds unsaved work in files that are not open", () => {
  const directory = {
    current: { id: copy, folder: null },
    folders: [],
    files: [{ id: mill, folder: null, design }],
  };

  expect(otherFilesUnsaved(opened, directory, () => false)).toBe(false);
  expect(otherFilesUnsaved(opened, directory, (id) => id === mill)).toBe(true);
  expect(
    otherFilesUnsaved(
      opened,
      { ...directory, files: [{ id: mill, folder: null, design: { ...design, name: "New" } }] },
      () => false,
    ),
  ).toBe(true);
  expect(otherFilesUnsaved(new Map(), directory, () => false)).toBe(true);
});
