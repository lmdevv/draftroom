import { LayerId } from "@draftroom/core";
import { Effect, Schema } from "effect";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { atomicWrite, readText, removeFile } from "./disk.ts";
import { fixture, makeDir, moveTree } from "./host-fixture.ts";
import { thumbnailStore } from "./thumbnails.ts";
import { DocumentPath } from "./window-state.ts";

const pier = LayerId.make("pier");

const quay = LayerId.make("quay");

const { runPromise } = Effect;

const open = (root: string) => runPromise(thumbnailStore(root));

const inside = (root: string, name: string) => DocumentPath.make(join(root, name));

const storedFiles = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ version: Schema.Finite, files: Schema.Array(Schema.Json) }),
  ),
);

describe("thumbnailStore", () => {
  it("finds a choice after a restart, a save and a move, and leaves a copy alone", async () => {
    const temp = await fixture();
    const harbor = inside(temp.root, "Harbor.draftroom");
    const moved = inside(temp.root, "Moved.draftroom");
    const again = inside(temp.root, "Again.draftroom");
    const copy = inside(temp.root, "Copy.draftroom");

    try {
      await atomicWrite(harbor, "one");
      const first = await open(temp.root);
      expect(await runPromise(first.find(harbor))).toBeUndefined();
      await runPromise(first.choose(harbor, pier));

      const second = await open(temp.root);
      expect(second.problem).toBeUndefined();
      expect(second.peek(harbor)).toBe(pier);

      // Every save replaces the file, and the move happens after it.
      await atomicWrite(harbor, "two");
      expect(await runPromise(second.find(harbor))).toBe(pier);
      await atomicWrite(copy, "two");
      expect(await runPromise(second.find(copy))).toBeUndefined();
      await moveTree(harbor, moved);

      const third = await open(temp.root);
      expect(await runPromise(third.find(moved))).toBe(pier);
      expect(third.peek(harbor)).toBeUndefined();
      await moveTree(moved, again);
      expect(await runPromise((await open(temp.root)).find(again))).toBe(pier);
    } finally {
      await temp.remove();
    }
  });

  it("forgets nothing when a file is deleted and gives its choice to no other file", async () => {
    const temp = await fixture();
    const harbor = inside(temp.root, "Harbor.draftroom");
    const other = inside(temp.root, "Other.draftroom");

    try {
      await atomicWrite(harbor, "one");
      const store = await open(temp.root);
      await runPromise(store.choose(harbor, pier));
      await removeFile(harbor);
      await atomicWrite(other, "other");
      expect(await runPromise(store.find(other))).toBeUndefined();
      // The file can come back from the trash.
      await atomicWrite(harbor, "one");
      expect(await runPromise(store.find(harbor))).toBe(pier);
      await runPromise(store.choose(harbor, null));
      expect((await open(temp.root)).peek(harbor)).toBeUndefined();
    } finally {
      await temp.remove();
    }
  });

  it("writes choices of several tabs one after the other and keeps the newest 1000", async () => {
    const temp = await fixture();
    const name = (index: number) => inside(temp.root, String(index) + ".draftroom");

    try {
      const files = Array.from({ length: 1003 }, (_, index) => ({
        path: name(index),
        cover: pier,
      }));

      await atomicWrite(
        join(temp.root, "thumbnails.json"),
        JSON.stringify({ version: 1, files: files.slice(3) }),
      );
      const store = await open(temp.root);
      await runPromise(
        Effect.forEach([0, 1, 2], (index) => store.choose(name(index), quay), {
          concurrency: "unbounded",
          discard: true,
        }),
      );
      const next = await open(temp.root);
      expect([0, 1, 2].map((index) => next.peek(name(index)))).toEqual([quay, quay, quay]);
      expect(next.peek(name(999))).toBe(pier);
      expect(next.peek(name(1000))).toBeUndefined();
      const text = await readText(join(temp.root, "thumbnails.json"));
      expect(storedFiles(text).files).toHaveLength(1000);
    } finally {
      await temp.remove();
    }
  });

  it("puts a damaged file aside, and never writes over one it cannot read", async () => {
    const temp = await fixture();
    const harbor = inside(temp.root, "Harbor.draftroom");
    const path = join(temp.root, "thumbnails.json");

    try {
      await atomicWrite(path, "{half");
      const store = await open(temp.root);
      expect(store.problem).toContain("were damaged");
      await runPromise(store.choose(harbor, pier));
      const kept = (await temp.entries()).filter((name) => name.includes("damaged"));
      expect(kept).toHaveLength(1);
      expect(await readText(join(temp.root, kept[0] ?? ""))).toBe("{half");
      expect((await open(temp.root)).peek(harbor)).toBe(pier);

      await removeFile(path);
      await makeDir(path);
      const blocked = await open(temp.root);
      expect(blocked.problem).toBe("Cannot read the thumbnail choices.");
      const failed = await runPromise(Effect.flip(blocked.choose(harbor, quay)));
      expect(failed.message).toContain("Could not save the thumbnail choice");
      // It still counts until the app closes.
      expect(blocked.peek(harbor)).toBe(quay);
    } finally {
      await temp.remove();
    }
  });

  it("leaves a list from a newer version alone and does not call it damaged", async () => {
    const temp = await fixture();
    const harbor = inside(temp.root, "Harbor.draftroom");
    const path = join(temp.root, "thumbnails.json");
    const newer = JSON.stringify({ version: 2, files: [{ path: harbor, cover: "pier", zoom: 2 }] });

    try {
      await atomicWrite(path, newer);
      const store = await open(temp.root);
      expect(store.problem).toContain("newer version of Draftroom");
      expect(store.problem).not.toContain("damaged");
      const failed = await runPromise(Effect.flip(store.choose(harbor, quay)));
      expect(failed.message).toContain("newer version of Draftroom");
      expect(store.peek(harbor)).toBe(quay);
      expect(await readText(path)).toBe(newer);
      expect((await temp.entries()).filter((name) => name.includes("damaged"))).toEqual([]);
    } finally {
      await temp.remove();
    }
  });
});
