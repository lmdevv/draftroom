import { Effect } from "effect";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { atomicWrite, readText } from "./disk.ts";
import { fixture } from "./host-fixture.ts";
import { createRecoveryStore } from "./recovery.ts";

describe("createRecoveryStore", () => {
  it("persists per-tab recovery snapshots outside user files, ignores corrupt files and cleans up", async () => {
    const temp = await fixture();
    const userFile = join(temp.root, "Poster.draftroom");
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

      // Corrupt recovery file must be skipped without breaking valid snapshots.
      await atomicWrite(join(temp.root, "recovery", "corrupt.json"), "{bad");

      const loaded = await Effect.runPromise(store.list());
      expect(loaded).toHaveLength(1);
      expect(loaded[0]).toMatchObject({
        tabId: "tab-a",
        title: "Poster Unsaved",
        path: userFile,
        dirty: true,
        diskBaseline: original,
      });

      // User's original file on disk must never be overwritten by recovery writes.
      expect(await readText(userFile)).toBe(original);

      await Effect.runPromise(store.remove("tab-a"));
      expect(await Effect.runPromise(store.list())).toHaveLength(0);
    } finally {
      await temp.remove();
    }
  });
});
