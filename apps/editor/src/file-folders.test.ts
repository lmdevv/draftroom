import { Result, Schema } from "effect";
import { assert, describe, it } from "vitest";
import { Folder, FolderId, Folders, addFolder, folderPath } from "./file-folders.ts";

const decodeFolder = Schema.decodeUnknownResult(Folder);

const decodeFolders = Schema.decodeUnknownResult(Folders);

const foldersJson = Schema.fromJsonString(Folders);

function folder(id: string, name: string, parent: FolderId | null = null): Folder {
  return { id: FolderId.make(id), name, parent };
}

describe("Folder and FolderId", () => {
  it("accepts non-empty IDs, trimmed names and nullable parents", () => {
    const root = folder("work", "Brand Assets");
    const child = folder("specs", "2026 Specs", root.id);

    assert.deepEqual(
      decodeFolder({ id: "work", name: "Brand Assets", parent: null }),
      Result.succeed(root),
    );
    assert.deepEqual(
      decodeFolder({ id: "specs", name: "2026 Specs", parent: "work" }),
      Result.succeed(child),
    );
  });

  it("rejects empty IDs, blank or untrimmed names and empty parents", () => {
    const invalid = [
      { id: "", name: "Work", parent: null },
      { id: "work", name: "", parent: null },
      { id: "work", name: "   ", parent: null },
      { id: "work", name: " Work", parent: null },
      { id: "work", name: "Work ", parent: null },
      { id: "work", name: "\tWork\n", parent: null },
      { id: "work", name: "Work", parent: "" },
      { id: "work", name: "Work" },
    ];

    for (const candidate of invalid) {
      assert.isTrue(Result.isFailure(decodeFolder(candidate)));
    }
  });
});

describe("Folders", () => {
  it("accepts empty lists, nested hierarchies, out-of-order parents and same names under different parents", () => {
    const work = folder("work", "Work");
    const client = folder("client", "Client", work.id);
    const sameAsParent = folder("work-sub", "work", work.id);
    const personal = folder("personal", "Personal");
    const personalClient = folder("personal-client", "client", personal.id);

    assert.deepEqual(decodeFolders([]), Result.succeed([]));

    const nested = [client, sameAsParent, personalClient, work, personal];
    assert.deepEqual(decodeFolders(nested), Result.succeed(nested));

    const encoded = Schema.encodeSync(foldersJson)(nested);
    assert.deepEqual(Schema.decodeSync(foldersJson)(encoded), nested);
  });

  it("rejects duplicate folder IDs", () => {
    const result = decodeFolders([
      { id: "a", name: "First", parent: null },
      { id: "a", name: "Second", parent: null },
    ]);

    assert.isTrue(Result.isFailure(result));
  });

  it("rejects missing parent references", () => {
    const result = decodeFolders([{ id: "child", name: "Child", parent: "missing" }]);

    assert.isTrue(Result.isFailure(result));
  });

  it("rejects self-cycles, multi-node cycles and nodes pointing into a cycle", () => {
    const selfCycle = [{ id: "a", name: "Self", parent: "a" }];

    const twoCycle = [
      { id: "a", name: "A", parent: "b" },
      { id: "b", name: "B", parent: "a" },
    ];

    const threeCycle = [
      { id: "a", name: "A", parent: "c" },
      { id: "b", name: "B", parent: "a" },
      { id: "c", name: "C", parent: "b" },
    ];

    const tailIntoCycle = [
      { id: "d", name: "Tail", parent: "a" },
      { id: "a", name: "A", parent: "b" },
      { id: "b", name: "B", parent: "a" },
    ];

    for (const candidate of [selfCycle, twoCycle, threeCycle, tailIntoCycle]) {
      assert.isTrue(Result.isFailure(decodeFolders(candidate)));
    }
  });

  it("rejects case-insensitive duplicate sibling names at root and within a parent", () => {
    const rootDuplicate = [
      { id: "a", name: "Archive", parent: null },
      { id: "b", name: "archive", parent: null },
    ];

    const nestedDuplicate = [
      { id: "root", name: "Work", parent: null },
      { id: "a", name: "Specs", parent: "root" },
      { id: "b", name: "SPECS", parent: "root" },
    ];

    assert.isTrue(Result.isFailure(decodeFolders(rootDuplicate)));
    assert.isTrue(Result.isFailure(decodeFolders(nestedDuplicate)));
  });
});

describe("folderPath", () => {
  it("returns [] for root and unknown IDs, and outermost-to-target breadcrumbs for nested folders", () => {
    const work = folder("work", "Work");
    const year = folder("year", "2026", work.id);
    const drafts = folder("drafts", "Drafts", year.id);
    const folders = [drafts, work, year];

    assert.deepEqual(folderPath(folders, null), []);
    assert.deepEqual(folderPath([], null), []);
    assert.deepEqual(folderPath(folders, FolderId.make("missing")), []);
    assert.deepEqual(folderPath(folders, work.id), [work]);
    assert.deepEqual(folderPath(folders, year.id), [work, year]);
    assert.deepEqual(folderPath(folders, drafts.id), [work, year, drafts]);
  });

  it("terminates safely without unbounded recursion on malformed cycles, missing ancestors and deep trees", () => {
    const selfId = FolderId.make("self");
    const selfLoop: Folder = { id: selfId, name: "Self", parent: selfId };
    assert.deepEqual(folderPath([selfLoop], selfId), [selfLoop]);

    const aId = FolderId.make("a");
    const bId = FolderId.make("b");
    const cId = FolderId.make("c");
    const a: Folder = { id: aId, name: "A", parent: bId };
    const b: Folder = { id: bId, name: "B", parent: aId };
    const c: Folder = { id: cId, name: "C", parent: aId };

    assert.deepEqual(folderPath([a, b], bId), [a, b]);
    assert.deepEqual(folderPath([c, a, b], cId), [b, a, c]);

    const orphan = folder("orphan", "Orphan", FolderId.make("gone"));
    assert.deepEqual(folderPath([orphan], orphan.id), [orphan]);

    const duplicateFirst = folder("dup", "First");
    const duplicateSecond = folder("dup", "Second", FolderId.make("dup"));
    assert.deepEqual(folderPath([duplicateFirst, duplicateSecond], duplicateFirst.id), [
      duplicateFirst,
    ]);

    const deep: Folder[] = [];
    let parent: FolderId | null = null;

    for (let index = 0; index < 2000; index += 1) {
      const current = folder(`f-${String(index)}`, `Folder ${String(index)}`, parent);
      deep.push(current);
      parent = current.id;
    }

    const trail = folderPath(deep, parent);
    assert.strictEqual(trail.length, 2000);
    assert.strictEqual(trail[0]?.id, FolderId.make("f-0"));
    assert.strictEqual(trail[1999]?.id, FolderId.make("f-1999"));
  });
});

describe("addFolder", () => {
  it("appends valid root and nested folders without mutating the original list", () => {
    const initial: readonly Folder[] = [];
    const work = folder("work", "Work");
    const afterRoot = addFolder(initial, work);

    assert.deepEqual(afterRoot, [work]);
    assert.deepEqual(initial, []);

    const specs = folder("specs", "Specs", work.id);
    const sameNameNested = folder("work-nested", "Work", work.id);
    const afterChild = addFolder(afterRoot ?? [], specs);
    const afterSameName = addFolder(afterChild ?? [], sameNameNested);

    assert.deepEqual(afterChild, [work, specs]);
    assert.deepEqual(afterSameName, [work, specs, sameNameNested]);
    assert.deepEqual(afterRoot, [work]);
  });

  it("returns undefined for invalid names, duplicate IDs, missing or self parents and case-insensitive sibling duplicates", () => {
    const work = folder("work", "Work");
    const specs = folder("specs", "Specs", work.id);
    const existing = [work, specs];

    assert.isUndefined(addFolder(existing, folder("blank", "")));
    assert.isUndefined(addFolder(existing, folder("spaces", "   ")));
    assert.isUndefined(addFolder(existing, folder("leading", " Ideas")));
    assert.isUndefined(addFolder(existing, folder("trailing", "Ideas ")));
    assert.isUndefined(addFolder(existing, folder("work", "Other")));
    assert.isUndefined(addFolder(existing, folder("orphan", "Orphan", FolderId.make("missing"))));

    const selfId = FolderId.make("loop");
    assert.isUndefined(addFolder(existing, { id: selfId, name: "Loop", parent: selfId }));
    assert.isUndefined(addFolder(existing, folder("work-2", "work")));
    assert.isUndefined(addFolder(existing, folder("specs-2", "SPECS", work.id)));

    const aId = FolderId.make("a");
    const bId = FolderId.make("b");

    const cyclic: readonly Folder[] = [
      { id: aId, name: "A", parent: bId },
      { id: bId, name: "B", parent: aId },
    ];

    assert.isUndefined(addFolder(cyclic, folder("clean", "Clean")));
  });
});
