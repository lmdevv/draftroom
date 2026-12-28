import { Result, Schema } from "effect";
import { assert, describe, it } from "vitest";
import {
  Folder,
  FolderId,
  Folders,
  addFolder,
  archivedFolders,
  changeFolder,
  folderPath,
  repairFolders,
} from "./file-folders.ts";

const decodeFolder = Schema.decodeUnknownResult(Folder);

const decodeFolders = Schema.decodeUnknownResult(Folders);

const foldersJson = Schema.fromJsonString(Folders);

function folder(id: string, name: string, parent: FolderId | null = null, archived?: true): Folder {
  return archived === true
    ? { id: FolderId.make(id), name, parent, archived: true }
    : { id: FolderId.make(id), name, parent };
}

describe("Folder and FolderId", () => {
  it("accepts non-empty IDs, trimmed names, nullable parents, legacy omission and archived: true", () => {
    const root = folder("work", "Brand Assets");
    const child = folder("specs", "2026 Specs", root.id, true);
    const decodedLegacy = decodeFolder({ id: "work", name: "Brand Assets", parent: null });

    assert.deepEqual(decodedLegacy, Result.succeed(root));
    assert.isTrue(Result.isSuccess(decodedLegacy) && !("archived" in decodedLegacy.success));
    assert.deepEqual(
      decodeFolder({ id: "specs", name: "2026 Specs", parent: "work", archived: true }),
      Result.succeed(child),
    );
  });

  it("rejects empty IDs, blank or untrimmed names, empty parents and invalid archived values", () => {
    const invalid = [
      { id: "", name: "Work", parent: null },
      { id: "work", name: "", parent: null },
      { id: "work", name: "   ", parent: null },
      { id: "work", name: " Work", parent: null },
      { id: "work", name: "Work ", parent: null },
      { id: "work", name: "\tWork\n", parent: null },
      { id: "work", name: "Work", parent: "" },
      { id: "work", name: "Work" },
      { id: "work", name: "Work", parent: null, archived: false },
      { id: "work", name: "Work", parent: null, archived: undefined },
      { id: "work", name: "Work", parent: null, archived: null },
      { id: "work", name: "Work", parent: null, archived: "true" },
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
      { id: "b", name: "SPECS", parent: "root", archived: true },
    ];

    assert.isTrue(Result.isFailure(decodeFolders(rootDuplicate)));
    assert.isTrue(Result.isFailure(decodeFolders(nestedDuplicate)));

    const mixed = [
      folder("legacy", "Legacy"),
      folder("old", "Old", null, true),
      folder("child", "Child", FolderId.make("old")),
    ];

    const encoded = Schema.encodeSync(foldersJson)(mixed);
    assert.deepEqual(Schema.decodeSync(foldersJson)(encoded), mixed);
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

describe("archivedFolders", () => {
  it("collects directly archived folders and every descendant iteratively across out-of-order and deep trees", () => {
    const work = folder("work", "Work");
    const archive = folder("archive", "Archive", work.id, true);
    const child = folder("child", "Child", archive.id);
    const nested = folder("nested", "Nested", child.id, true);
    const leaf = folder("leaf", "Leaf", nested.id);
    const sibling = folder("sibling", "Sibling", work.id);

    assert.deepEqual(archivedFolders([]), new Set());
    assert.deepEqual(archivedFolders([work, sibling]), new Set());
    assert.deepEqual(
      archivedFolders([leaf, sibling, child, nested, archive, work]),
      new Set([archive.id, child.id, nested.id, leaf.id]),
    );

    const deep: Folder[] = [folder("f-0", "Folder 0", null, true)];

    for (let index = 1; index < 2000; index += 1) {
      deep.push(
        folder(
          `f-${String(index)}`,
          `Folder ${String(index)}`,
          FolderId.make(`f-${String(index - 1)}`),
        ),
      );
    }

    const result = archivedFolders(deep);
    assert.strictEqual(result.size, 2000);
    assert.isTrue(result.has(FolderId.make("f-0")));
    assert.isTrue(result.has(FolderId.make("f-1999")));
  });

  it("returns an empty set when the input collection fails Folders validation", () => {
    const aId = FolderId.make("a");
    const bId = FolderId.make("b");

    const invalidInputs: readonly (readonly Folder[])[] = [
      [
        { id: aId, name: "A", parent: bId, archived: true },
        { id: bId, name: "B", parent: aId },
      ],
      [folder("orphan", "Orphan", FolderId.make("missing"), true)],
      [folder("dup", "First", null, true), folder("dup", "Second")],
      [folder("a", "Same", null, true), folder("b", "same")],
    ];

    for (const candidate of invalidInputs) {
      assert.deepEqual(archivedFolders(candidate), new Set());
    }
  });
});

describe("changeFolder", () => {
  it("renames active folders preserving IDs, order and unrelated folders while rejecting conflicts and archived targets", () => {
    const work = folder("work", "Work");
    const archivedSibling = folder("old", "Old", null, true);
    const archivedChild = folder("child", "Child", archivedSibling.id);
    const initial = [work, archivedSibling, archivedChild];

    const renamed = changeFolder(initial, work.id, { kind: "rename", name: "Projects" });
    assert.deepEqual(renamed, [folder("work", "Projects"), archivedSibling, archivedChild]);
    assert.strictEqual(renamed?.[1], archivedSibling);
    assert.strictEqual(renamed?.[2], archivedChild);
    assert.strictEqual(initial[0]?.name, "Work");

    const recased = changeFolder(initial, work.id, { kind: "rename", name: "WORK" });
    assert.deepEqual(recased, [folder("work", "WORK"), archivedSibling, archivedChild]);

    assert.isUndefined(
      changeFolder(initial, FolderId.make("missing"), { kind: "rename", name: "X" }),
    );
    assert.isUndefined(changeFolder(initial, work.id, { kind: "rename", name: "" }));
    assert.isUndefined(changeFolder(initial, work.id, { kind: "rename", name: " Projects " }));
    assert.isUndefined(changeFolder(initial, work.id, { kind: "rename", name: "old" }));
    assert.isUndefined(
      changeFolder(initial, archivedSibling.id, { kind: "rename", name: "Fresh" }),
    );
    assert.isUndefined(changeFolder(initial, archivedChild.id, { kind: "rename", name: "Fresh" }));
  });

  it("moves active folders preserving order and rejecting cycles, conflicts and archived sources or destinations", () => {
    const work = folder("work", "Work");
    const specs = folder("specs", "Specs", work.id);
    const leaf = folder("leaf", "Leaf", specs.id);
    const inbox = folder("inbox", "Inbox");
    const archived = folder("archived", "Archived", null, true);
    const archivedSub = folder("archived-sub", "Sub", archived.id);
    const archivedDup = folder("archived-dup", "specs", inbox.id, true);
    const initial = [work, specs, leaf, inbox, archived, archivedSub, archivedDup];

    const toRoot = changeFolder(initial, leaf.id, { kind: "move", parent: null });
    assert.deepEqual(toRoot?.[2], folder("leaf", "Leaf", null));
    assert.deepEqual(
      toRoot?.map((item) => item.id),
      initial.map((item) => item.id),
    );
    assert.strictEqual(toRoot?.[0], work);

    const activeWithArchivedChild = changeFolder(initial, inbox.id, {
      kind: "move",
      parent: work.id,
    });

    assert.deepEqual(activeWithArchivedChild?.[3], folder("inbox", "Inbox", work.id));
    assert.strictEqual(activeWithArchivedChild?.[6], archivedDup);

    assert.isUndefined(
      changeFolder(initial, FolderId.make("missing"), { kind: "move", parent: null }),
    );
    assert.isUndefined(
      changeFolder(initial, work.id, { kind: "move", parent: FolderId.make("missing") }),
    );
    assert.isUndefined(changeFolder(initial, work.id, { kind: "move", parent: work.id }));
    assert.isUndefined(changeFolder(initial, work.id, { kind: "move", parent: specs.id }));
    assert.isUndefined(changeFolder(initial, work.id, { kind: "move", parent: leaf.id }));
    assert.isUndefined(changeFolder(initial, specs.id, { kind: "move", parent: inbox.id }));
    assert.isUndefined(changeFolder(initial, archived.id, { kind: "move", parent: work.id }));
    assert.isUndefined(changeFolder(initial, archivedSub.id, { kind: "move", parent: work.id }));
    assert.isUndefined(changeFolder(initial, work.id, { kind: "move", parent: archived.id }));
    assert.isUndefined(changeFolder(initial, work.id, { kind: "move", parent: archivedSub.id }));
  });

  it("supports reversible archiving, nested independent restores and rejects invalid transitions or hierarchies", () => {
    const root = folder("root", "Root");
    const branch = folder("branch", "Branch", root.id);
    const leaf = folder("leaf", "Leaf", branch.id);
    const other = folder("other", "Other");
    const initial = [root, branch, leaf, other];

    const branchArchived = changeFolder(initial, branch.id, { kind: "archive" });
    assert.deepEqual(branchArchived, [
      root,
      folder("branch", "Branch", root.id, true),
      leaf,
      other,
    ]);
    assert.strictEqual(branchArchived?.[0], root);
    assert.strictEqual(branchArchived?.[3], other);
    assert.isUndefined(changeFolder(branchArchived ?? [], branch.id, { kind: "archive" }));
    assert.isUndefined(changeFolder(branchArchived ?? [], leaf.id, { kind: "archive" }));
    assert.isUndefined(changeFolder(branchArchived ?? [], leaf.id, { kind: "restore" }));
    assert.isUndefined(changeFolder(branchArchived ?? [], root.id, { kind: "restore" }));

    const bothArchived = changeFolder(branchArchived ?? [], root.id, { kind: "archive" });
    assert.deepEqual(bothArchived, [
      folder("root", "Root", null, true),
      folder("branch", "Branch", root.id, true),
      leaf,
      other,
    ]);

    assert.isUndefined(changeFolder(bothArchived ?? [], branch.id, { kind: "restore" }));
    assert.isUndefined(changeFolder(bothArchived ?? [], leaf.id, { kind: "restore" }));

    const rootRestored = changeFolder(bothArchived ?? [], root.id, { kind: "restore" });
    assert.deepEqual(rootRestored, [root, folder("branch", "Branch", root.id, true), leaf, other]);
    assert.isFalse("archived" in (rootRestored?.[0] ?? {}));
    assert.deepEqual(archivedFolders(rootRestored ?? []), new Set([branch.id, leaf.id]));

    const allRestored = changeFolder(rootRestored ?? [], branch.id, { kind: "restore" });
    assert.deepEqual(allRestored, initial);
    assert.isFalse("archived" in (allRestored?.[1] ?? {}));
    assert.deepEqual(archivedFolders(allRestored ?? []), new Set());

    const aId = FolderId.make("a");
    const bId = FolderId.make("b");

    const cyclic: readonly Folder[] = [
      { id: aId, name: "A", parent: bId },
      { id: bId, name: "B", parent: aId },
    ];

    assert.isUndefined(changeFolder(cyclic, aId, { kind: "rename", name: "X" }));
    assert.isUndefined(changeFolder(cyclic, aId, { kind: "move", parent: null }));
    assert.isUndefined(changeFolder(cyclic, aId, { kind: "archive" }));
    assert.isUndefined(changeFolder(cyclic, aId, { kind: "restore" }));
  });
});

describe("repairFolders", () => {
  it("leaves a valid collection as it is", () => {
    const valid = [folder("work", "Work"), folder("specs", "Specs", FolderId.make("work"))];

    assert.strictEqual(repairFolders(valid), valid);
  });

  it("numbers the later of two equal names in one folder", () => {
    const repaired = repairFolders([
      folder("a", "Work"),
      folder("b", "work"),
      folder("c", "Work 2"),
      folder("d", "Work", FolderId.make("a")),
    ]);

    assert.deepEqual(
      repaired.map(({ name }) => name),
      ["Work", "work 2", "Work 2 2", "Work"],
    );

    assert.isTrue(Result.isSuccess(decodeFolders(repaired)));
  });

  it("moves folders without a reachable parent to the top and keeps the rest in place", () => {
    const repaired = repairFolders([
      folder("lost", "Lost", FolderId.make("gone")),
      folder("a", "A", FolderId.make("b"), true),
      folder("b", "B", FolderId.make("a")),
      folder("c", "C", FolderId.make("b")),
    ]);

    assert.deepEqual(repaired, [
      folder("lost", "Lost"),
      folder("a", "A", null, true),
      folder("b", "B", FolderId.make("a")),
      folder("c", "C", FolderId.make("b")),
    ]);

    assert.isTrue(Result.isSuccess(decodeFolders(repaired)));
  });
});
