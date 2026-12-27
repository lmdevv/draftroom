import { FileId } from "@draftroom/core";
import { Effect } from "effect";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { atomicWrite, prepareDirectory, readText, removeFile } from "./disk.ts";
import { fixture } from "./host-fixture.ts";
import { createRecoveryStore, holdsUnsavedWork, type RecoveryRecord } from "./recovery.ts";

describe("createRecoveryStore", () => {
  it("clears the unfinished file that a killed save leaves behind, and nothing else", async () => {
    const temp = await fixture();
    const unfinished = join(temp.root, "recovery", ".71d496ce-dae6-46b2-b7cd-e10589a97476.tmp");
    const other = join(temp.root, "recovery", "notes.tmp");

    try {
      await prepareDirectory(join(temp.root, "recovery"));
      await atomicWrite(unfinished, "{half");
      await atomicWrite(other, "keep");
      await Effect.runPromise(createRecoveryStore(temp.root).scan());

      expect(await readText(unfinished)).toBeNull();
      expect(await readText(other)).toBe("keep");
    } finally {
      await temp.remove();
    }
  });

  it("persists per-tab recovery snapshots outside user files, preserves unreadable files and removes only decided records", async () => {
    const temp = await fixture();
    const userFile = join(temp.root, "Poster.draftroom");
    const corruptFile = join(temp.root, "recovery", "corrupt.json");
    const original = JSON.stringify({ version: 1, name: "Poster", layers: [] });
    const unsaved = JSON.stringify({ version: 1, name: "Poster Unsaved", layers: [] });

    try {
      await atomicWrite(userFile, original);
      const store = createRecoveryStore(temp.root);

      await Effect.runPromise(
        store.save({
          tabId: "tab-a",
          title: "Poster Unsaved",
          path: userFile,
          source: unsaved,
          dirty: true,
          conflict: false,
          diskBaseline: original,
          savedAt: 1000,
        }),
      );

      // Unreadable/corrupt recovery file must be reported, never silently discarded.
      await atomicWrite(corruptFile, "{bad");

      const scanned = await Effect.runPromise(store.scan());
      expect(scanned.records).toHaveLength(1);
      expect(scanned.records[0]).toMatchObject({
        tabId: "tab-a",
        title: "Poster Unsaved",
        path: userFile,
        dirty: true,
        diskBaseline: original,
      });
      expect(scanned.unreadable).toEqual([corruptFile]);

      // User's original file on disk must never be overwritten by recovery writes.
      expect(await readText(userFile)).toBe(original);

      // Removing decided records removes tab-a but keeps the unreadable file intact on disk.
      await Effect.runPromise(store.removeMany(["tab-a"]));
      const after = await Effect.runPromise(store.scan());
      expect(after.records).toHaveLength(0);
      expect(after.unreadable).toEqual([corruptFile]);
      expect(await readText(corruptFile)).toBe("{bad");
    } finally {
      await temp.remove();
    }
  });

  it("reads the other files of a tab, and keeps a copy with an unreadable one untouched", async () => {
    const temp = await fixture();
    const open = JSON.stringify({ version: 1, name: "Open", layers: [] });

    const tab = (tabId: string, source: string): RecoveryRecord => ({
      tabId,
      title: "Open",
      path: "",
      source: open,
      dirty: false,
      conflict: false,
      diskBaseline: null,
      savedAt: 1,
      files: {
        current: { id: FileId.make("open"), folder: null },
        files: [
          {
            id: FileId.make("mill"),
            folder: null,
            source,
            path: "/work/Mill.draftroom",
            dirty: true,
            conflict: false,
          },
        ],
        folders: [],
      },
      baselines: { "/work/Mill.draftroom": open },
    });

    try {
      const store = createRecoveryStore(temp.root);
      const good = tab("tab-good", open);
      await Effect.runPromise(store.save(good));
      await Effect.runPromise(store.save(tab("tab-bad", "{bad")));

      const { records, unreadable } = await Effect.runPromise(store.scan());
      expect(records).toEqual([good]);
      // The open file has no changes, but the other one does.
      expect(records.map(holdsUnsavedWork)).toEqual([true]);
      expect(unreadable).toEqual([join(temp.root, "recovery", "tab-bad.json")]);
    } finally {
      await temp.remove();
    }
  });

  it("writes only the newest of the copies that wait", async () => {
    const temp = await fixture();
    const written: string[] = [];

    try {
      const store = createRecoveryStore(temp.root, {
        writeFile: (path, source) => {
          written.push(source);

          return atomicWrite(path, source);
        },
      });

      const saves = ["First", "Second", "Third"].map((title, index) =>
        Effect.runPromise(
          store.save({
            tabId: "tab-busy",
            title,
            path: "",
            source: JSON.stringify({ version: 1, name: title, layers: [] }),
            dirty: true,
            conflict: false,
            diskBaseline: null,
            savedAt: index,
          }),
        ),
      );

      await Promise.all(saves);
      const { records } = await Effect.runPromise(store.scan());
      expect(records.map((record) => record.title)).toEqual(["Third"]);
      expect(written).toHaveLength(1);
    } finally {
      await temp.remove();
    }
  });

  it("serializes save and remove in FIFO order so a slow save never resurrects a deleted recovery file", async () => {
    const temp = await fixture();
    const unsaved = JSON.stringify({ version: 1, name: "Slow Save", layers: [] });

    try {
      const store = createRecoveryStore(temp.root, {
        writeFile: async (path, source) => {
          await new Promise((done) => setTimeout(done, 60));
          await atomicWrite(path, source);
        },
        removeFile,
      });

      const savePromise = Effect.runPromise(
        store.save({
          tabId: "tab-race",
          title: "Slow Save",
          path: "",
          source: unsaved,
          dirty: true,
          conflict: false,
          diskBaseline: null,
          savedAt: 2000,
        }),
      );

      const removePromise = Effect.runPromise(store.remove("tab-race"));

      await Promise.all([savePromise, removePromise]);
      await Effect.runPromise(store.flush());

      const after = await Effect.runPromise(store.scan());
      expect(after.records).toHaveLength(0);
    } finally {
      await temp.remove();
    }
  });
});
