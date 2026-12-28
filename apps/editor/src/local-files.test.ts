import type { DesignFile } from "@draftroom/core";
import { Effect, Exit, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  changeFile,
  directory as oldDirectory,
  FileId,
  type Directory,
  type FileEntry,
} from "./file-directory.ts";
import { FolderId } from "./file-folders.ts";
import { design, entry, layersOf, SharedStorage, Tab, textOf } from "./local-files-fixture.ts";
import { FilesChanged, StorageFailure } from "./local-files.ts";

const homeKey = "draftroom.document.v1";

const listKey = "draftroom.files.v1";

function oldList(contents: {
  readonly directory: Directory;
  readonly switching?: { readonly previous: FileId; readonly target: DesignFile };
}): string {
  return JSON.stringify(contents);
}

/** What earlier versions of the app accept as their list of files. */
const oldVersion = Schema.decodeUnknownExit(
  Schema.fromJsonString(
    Schema.Struct({
      directory: oldDirectory,
      switching: Schema.optionalKey(Schema.Json),
    }),
  ),
  { onExcessProperty: "error" },
);

/** Every file that a new tab finds, with its name, its layers and where it is. */
function stored(storage: Storage): Readonly<Record<string, string>> {
  const tab = new Tab(storage);
  expect(tab.readable).toBe(true);

  const all: readonly FileEntry[] = [
    { ...tab.directory.current, design: tab.design },
    ...tab.directory.files,
  ];

  return Object.fromEntries(
    all.map((file) => [file.id, file.design.name + ":" + layersOf(file.design)]),
  );
}

function twoFiles() {
  const storage = new SharedStorage();
  const tab = new Tab(storage);
  tab.create("first-file", design("First", "f1"));
  tab.create("second-file", design("Second", "s1"));

  return { storage, tab };
}

describe("files from an earlier version", () => {
  const folder = { id: FolderId.make("folder"), name: "Folder", parent: null };

  const directory: Directory = {
    current: { id: FileId.make("mine"), folder: folder.id, updatedAt: 9 },
    files: [
      entry("b", design("B", "b1")),
      { ...entry("c", design("C", "c1")), archived: true, folder: folder.id },
    ],
    folders: [folder],
  };

  function earlier(list = oldList({ directory }), open = design("Mine", "m1")) {
    return new SharedStorage([
      [homeKey, textOf(open)],
      [listKey, list],
    ]);
  }

  it("opens them unchanged and writes nothing before the first change", () => {
    const storage = earlier();
    const before = new Map(storage.items);
    const tab = new Tab(storage);
    expect(tab.design).toEqual(design("Mine", "m1"));
    expect(tab.directory).toEqual(directory);
    expect(storage.items).toEqual(before);
  });

  it("opens a single design from before there was a list", () => {
    const storage = new SharedStorage([[homeKey, textOf(design("Mine", "m1"))]]);
    const tab = new Tab(storage);
    expect(tab.directory.current.id).toBe("first");
    expect(tab.draw("m2")).toBe(true);
    expect(stored(storage)).toEqual({ first: "Mine:m1,m2" });
  });

  it("keeps every file and folder through the first change of each kind", () => {
    const calls: readonly ((tab: Tab) => boolean)[] = [
      (tab) => tab.draw("m2"),
      (tab) => tab.open("b"),
      (tab) => tab.open("b") && tab.draw("b2"),
      (tab) => tab.create("d", design("D", "d1")),
      (tab) =>
        tab.library({ name: "rename_file", arguments: { fileId: FileId.make("c"), name: "X" } }) ||
        tab.library({ name: "restore_file", arguments: { fileId: FileId.make("c") } }),
    ];

    const changes = calls.map((change) => {
      const storage = earlier();
      expect(change(new Tab(storage))).toBe(true);
      const tab = new Tab(storage);
      expect(tab.directory.folders).toEqual([folder]);

      return stored(storage);
    });

    const same = { mine: "Mine:m1", b: "B:b1", c: "C:c1" };
    expect(changes).toEqual([
      { ...same, mine: "Mine:m1,m2" },
      same,
      { ...same, b: "B:b1,b2" },
      { ...same, d: "D:d1" },
      same,
    ]);
  });

  it("makes an earlier version refuse the list but still show the design", () => {
    const storage = earlier();
    expect(Exit.isSuccess(oldVersion(storage.getItem(listKey)))).toBe(true);
    const tab = new Tab(storage);
    expect(tab.open("b")).toBe(true);
    expect(Exit.isFailure(oldVersion(storage.getItem(listKey)))).toBe(true);
    expect(storage.getItem(homeKey)).toBe(textOf(design("Mine", "m1")));
  });

  it("never reads a list back that it just wrote", () => {
    const storage = earlier();
    const tab = new Tab(storage, "b");
    const parse = vi.spyOn(JSON, "parse");
    expect(tab.draw("b2")).toBe(true);
    expect(tab.draw("b3")).toBe(true);
    const texts = parse.mock.calls.map(([text]) => text);
    parse.mockRestore();
    expect(storage.getItem(listKey)).toContain('{"version":2');
    expect(texts.filter((text) => text.startsWith('{"version":2'))).toEqual([]);
    expect(stored(storage)).toEqual({ mine: "Mine:m1", b: "B:b1,b2,b3", c: "C:c1" });
  });

  it("keeps a new name of a file that has no record yet", () => {
    const storage = earlier();
    const tab = new Tab(storage);
    const other = new Tab(storage);
    expect(tab.rename("Renamed")).toBe(true);
    expect(other.draw("m2")).toBe(true);
    expect(stored(storage)).toMatchObject({ mine: "Renamed:m1,m2" });
  });

  it("keeps the order of the files while they leave the old list", () => {
    const files = ["z", "y", "a", "x"].map((id) => entry(id, design(id.toUpperCase(), id)));
    const storage = earlier(oldList({ directory: { ...directory, files } }));

    const order = (open: string) =>
      new Tab(storage, open).directory.files.map((file) => file.id).join(" ");

    expect(order("mine")).toBe("z y a x");

    for (const id of ["a", "z", "x", "y"]) {
      expect(new Tab(storage, id).draw("more")).toBe(true);
      expect(order("mine")).toBe("z y a x");
      expect(order("x")).toBe("mine z y a");
    }
  });

  it("does not need more room for the new list than for the old one", () => {
    const storage = earlier();
    storage.limit = storage.used;
    const tab = new Tab(storage);
    const { pages } = tab.design;
    const shorter = { ...tab.design, pages: [{ ...pages[0], layers: [] }] } as const;
    expect(tab.save({ design: shorter, directory: tab.directory })).toBe(true);
    expect(stored(storage)).toMatchObject({ mine: "Mine:", b: "B:b1", c: "C:c1" });
  });

  it("finishes or undoes a file switch that was interrupted", () => {
    const target = entry("b", design("B", "b1"));

    const switched = oldList({
      directory: changeFile(directory, design("Mine", "m1"), target),
      switching: { previous: FileId.make("mine"), target: target.design },
    });

    const done = earlier(switched, target.design);
    const undone = earlier(switched);
    expect(new Tab(done).id).toBe("b");
    expect(new Tab(undone).id).toBe("mine");
    const all = { mine: "Mine:m1", b: "B:b1", c: "C:c1" };

    for (const storage of [done, undone]) {
      expect(stored(storage)).toEqual(all);
      const tab = new Tab(storage);
      expect(tab.draw("new")).toBe(true);
      expect(stored(storage)).toEqual({
        ...all,
        [tab.id]: all[tab.id === "b" ? "b" : "mine"] + ",new",
      });
    }
  });

  it("pauses when the list cannot be read and leaves storage as it is", () => {
    for (const list of ["{", '{"directory":{},"unknown":1}']) {
      const storage = earlier(list);
      const before = new Map(storage.items);
      const tab = new Tab(storage);
      expect(tab.readable).toBe(false);
      expect(layersOf(tab.design)).toBe("m1");
      expect(tab.draw("lost")).toBe(false);
      expect(storage.items).toEqual(before);
    }
  });
});

describe("files in several tabs", () => {
  it("keeps the first design when another file opens", () => {
    const storage = new SharedStorage();
    const tab = new Tab(storage);
    const first = tab.design;
    expect(tab.create("new", design("New", "n1"))).toBe(true);
    expect(stored(storage)).toEqual({ first: first.name + ":" + layersOf(first), new: "New:n1" });
  });

  it("opens the wanted file, and the last used one without it", () => {
    const { storage, tab } = twoFiles();
    expect(new Tab(storage).id).toBe("second-file");
    expect(new Tab(storage, "first-file").id).toBe("first-file");
    expect(new Tab(storage, "gone").id).toBe("second-file");
    tab.open("first-file");
    expect(new Tab(storage).id).toBe("first-file");
  });

  it("saves in each tab the file that the tab shows", () => {
    const { storage, tab } = twoFiles();
    const other = new Tab(storage, "first-file");
    expect(tab.draw("s2")).toBe(true);
    expect(other.draw("f2")).toBe(true);
    expect(tab.draw("s3")).toBe(true);
    expect(stored(storage)).toMatchObject({
      "first-file": "First:f1,f2",
      "second-file": "Second:s1,s2,s3",
    });
  });

  it("refuses the second version of a file that two tabs change", () => {
    const { storage, tab } = twoFiles();
    const other = new Tab(storage);
    expect(tab.draw("mine")).toBe(true);

    const refused = Effect.runSync(
      Effect.flip(other.files.save(other.shown, { ...other.shown, design: design("Second", "x") })),
    );

    expect(refused).toEqual(new FilesChanged());
    expect(stored(storage)["second-file"]).toBe("Second:s1,mine");
    expect(tab.draw("more")).toBe(true);
  });

  it("tells the tab whose saved version another tab replaced without having seen it", () => {
    const { storage, tab } = twoFiles();
    const key = [...storage.items.keys()].find((item) => item.includes("design:second-file")) ?? "";
    const loaded = storage.getItem(key);
    expect(tab.draw("mine")).toBe(true);
    const saved = storage.getItem(key);
    expect(Effect.runSync(tab.files.replaced(key, loaded))).toBe(false);

    // Both tabs wrote at the same moment, and this one came last.
    storage.setItem(key, textOf(design("Second", "s1", "theirs")));
    expect(Effect.runSync(tab.files.replaced(key, loaded))).toBe(true);
    expect(tab.refresh().replaced).toBe(true);
    expect(tab.draw("again")).toBe(false);

    storage.setItem(key, saved ?? "");
    const next = new Tab(storage);
    const other = new Tab(storage);
    expect(next.draw("one")).toBe(true);
    const read = new Tab(storage);
    const before = storage.getItem(key);
    expect(read.draw("two")).toBe(true);
    // The other tab continued this version, so nothing of it is gone.
    expect(Effect.runSync(next.files.replaced(key, before))).toBe(false);
    expect(next.refresh().replaced).toBe(false);
    expect(Effect.runSync(other.files.replaced(key, before))).toBe(false);
  });

  it("keeps saving after another tab opened a page or renamed the file, and then edited it", () => {
    const { storage, tab } = twoFiles();
    const key = "draftroom.files.v2.design:second-file";
    const text = () => storage.getItem(key);
    expect(tab.draw("mine")).toBe(true);
    const other = new Tab(storage);
    const mine = text();
    expect(other.rename("Renamed")).toBe(true);
    const renamed = text();
    expect(Effect.runSync(tab.files.replaced(key, mine))).toBe(false);
    expect(other.draw("theirs")).toBe(true);
    expect(Effect.runSync(tab.files.replaced(key, renamed))).toBe(false);
    expect(tab.refresh().replaced).toBe(false);
    expect(tab.open("first-file")).toBe(true);
    expect(stored(storage)["second-file"]).toBe("Renamed:s1,mine,theirs");
  });

  it("does not take a change to the home file for one to its own file", () => {
    const { storage, tab } = twoFiles();
    const key = "draftroom.files.v2.design:second-file";
    expect(tab.draw("mine")).toBe(true);
    const mine = storage.getItem(key);
    expect(new Tab(storage).draw("theirs")).toBe(true);
    // The browser can tell about two changes in any order.
    expect(Effect.runSync(tab.files.replaced(homeKey, "earlier text"))).toBe(false);
    expect(Effect.runSync(tab.files.replaced(key, mine))).toBe(false);
    expect(tab.refresh().replaced).toBe(false);
  });

  it("does not count another page or an unchanged first design as a change", () => {
    const storage = new SharedStorage();
    const tab = new Tab(storage);
    const other = new Tab(storage);
    expect(tab.create("a", design("A", "a1"))).toBe(true);
    expect(other.draw("x")).toBe(true);
    expect(tab.draw("a2")).toBe(true);
  });

  it("keeps both of two list changes that were made from the same view", () => {
    const { storage, tab } = twoFiles();
    const other = new Tab(storage, "first-file");
    const seen = other.directory;
    tab.library({
      name: "rename_file",
      arguments: { fileId: FileId.make("first"), name: "Renamed" },
    });
    tab.library({ name: "create_folder", arguments: { name: "Shared" } });

    const files = seen.files.map((file) =>
      file.id === "first" ? { ...file, updatedAt: 77 } : file,
    );

    expect(other.save({ design: other.design, directory: { ...seen, files } })).toBe(true);
    const after = new Tab(storage);
    expect(after.directory.folders.map((folder) => folder.name)).toEqual(["Shared"]);
    const first = after.directory.files.find((file) => file.id === "first");
    expect(first).toMatchObject({ updatedAt: 77, design: { name: "Renamed" } });
  });

  it("takes over a new name of the open file and keeps saving", () => {
    const { storage, tab } = twoFiles();
    const other = new Tab(storage, "first-file");
    other.library({
      name: "rename_file",
      arguments: { fileId: FileId.make("second-file"), name: "New name" },
    });
    expect(tab.draw("before")).toBe(true);
    expect(tab.refresh().name).toBe("New name");
    expect(tab.draw("after")).toBe(true);
    expect(stored(storage)["second-file"]).toBe("New name:s1,before,after");
  });

  it("keeps a new name or refuses it, however little room there is", () => {
    const start: readonly (readonly [string, string])[] = [[homeKey, textOf(design("Mine", "m1"))]];

    for (let room = 0; ; room += 7) {
      const shared = new SharedStorage(start);
      shared.limit = shared.used + room;
      const tab = new Tab(shared);
      const other = new Tab(shared);
      const renamed = tab.rename("Renamed");
      const recorded = shared.items.has("draftroom.files.v2.last");
      shared.limit = Number.POSITIVE_INFINITY;
      expect(other.draw("m2")).toBe(true);
      expect(stored(shared)).toEqual({ first: (renamed ? "Renamed" : "Mine") + ":m1,m2" });

      if (recorded) break;
    }
  });

  it("keeps saving a file that another tab archived, without bringing it back", () => {
    const { storage, tab } = twoFiles();
    const other = new Tab(storage, "first-file");
    other.library({ name: "archive_file", arguments: { fileId: FileId.make("second-file") } });
    expect(tab.refresh().archived).toBe(true);
    expect(tab.draw("late")).toBe(true);
    const reloaded = new Tab(storage, "second-file");
    expect(reloaded.id).not.toBe("second-file");
    expect(reloaded.message).toContain("“Second” is in the archive.");
    const second = reloaded.directory.files.find((file) => file.id === "second-file");
    expect(second?.archived).toBe(true);
    expect(second && layersOf(second.design)).toBe("s1,late");
    expect(tab.open("first-file")).toBe(true);
    expect(tab.directory.files.find((file) => file.id === "second-file")?.archived).toBe(true);
  });

  it("does not bring back a file that is gone from storage", () => {
    const { storage, tab } = twoFiles();
    const other = new Tab(storage, "first-file");

    for (const key of storage.items.keys())
      if (key.endsWith(":second-file")) storage.removeItem(key);
    expect(tab.draw("late")).toBe(false);
    expect(Object.keys(stored(storage)).toSorted()).toEqual(["first", "first-file"]);
    expect(other.draw("f2")).toBe(true);
  });
});

describe("full storage and a browser that stops", () => {
  const changes: readonly (readonly [string, (tab: Tab) => boolean])[] = [
    ["an edit", (tab) => tab.draw("x")],
    ["a new file", (tab) => tab.create("new", design("New", "n1"))],
    ["another file", (tab) => tab.open("first-file")],
    [
      "a change to the list",
      (tab) =>
        tab.library({ name: "create_folder", arguments: { name: "A folder with a long name" } }),
    ],
  ];

  it.each(changes)("writes all or nothing of %s when storage is full", (name, change) => {
    const { storage } = twoFiles();
    const before = new Map(storage.items);
    const from = stored(storage);
    let refused = 0;

    for (let room = 0; ; room += 7) {
      const shared = new SharedStorage(before);
      shared.limit = shared.used + room;
      const tab = new Tab(shared);
      const saved = change(tab);

      if (saved) {
        shared.limit = Number.POSITIVE_INFINITY;
        const after = stored(shared);
        expect(Object.keys(after)).toEqual(expect.arrayContaining(Object.keys(from)));
        break;
      }

      refused += 1;
      expect(shared.items).toEqual(before);
    }

    // Only opening another file needs no more room.
    expect(refused > 0).toBe(name !== "another file");
  });

  it("stores a file later that did not fit when it was first shown", () => {
    const { storage, tab } = twoFiles();
    const before = tab.shown;
    const room = entry("room", design("Room", "r1"));

    const shown = {
      design: room.design,
      directory: changeFile(before.directory, before.design, room),
    };

    storage.limit = storage.used;
    expect(tab.save(shown)).toBe(false);
    const edited = { ...shown, design: design("Room", "r1", "r2") };
    expect(tab.save(edited, shown)).toBe(false);
    storage.limit = Number.POSITIVE_INFINITY;
    expect(tab.save(edited, shown)).toBe(true);
    expect(stored(storage)).toMatchObject({ room: "Room:r1,r2", "second-file": "Second:s1" });
    expect(tab.draw("r3")).toBe(true);
    expect(stored(storage)).toMatchObject({ room: "Room:r1,r2,r3", "second-file": "Second:s1" });
  });

  it("never says that it saved a stored file whose shown content it could not compare", () => {
    const { storage, tab } = twoFiles();
    const before = tab.shown;
    const own = entry("first-file", design("First", "f1", "from the room"));

    const shown = {
      design: own.design,
      directory: changeFile(before.directory, before.design, own),
    };

    storage.limit = storage.used;
    expect(tab.save(shown)).toBe(false);
    storage.limit = Number.POSITIVE_INFINITY;
    const edited = { ...shown, design: design("First", "f1", "from the room", "edit") };
    expect(tab.save(edited, shown)).toBe(false);
    expect(stored(storage)).toMatchObject({ "first-file": "First:f1", "second-file": "Second:s1" });
  });

  it("says that a full storage is the reason", () => {
    const { storage, tab } = twoFiles();
    storage.limit = storage.used;
    const next = { ...tab.shown, design: design("Second", "s1", "s2") };
    expect(Effect.runSync(Effect.flip(tab.files.save(tab.shown, next)))).toEqual(
      new StorageFailure({ reason: "Save failed" }),
    );
  });

  it.each(changes)("leaves every file readable wherever %s stops", (_name, change) => {
    const old: Directory = {
      current: { id: FileId.make("second-file"), folder: null },
      files: [entry("first-file", design("First", "f1")), entry("first", design("Old", "o1"))],
      folders: [],
    };

    const starts = [
      twoFiles().storage,
      new SharedStorage([
        [homeKey, textOf(design("Second", "s1"))],
        [listKey, oldList({ directory: old })],
      ]),
    ];

    for (const start of starts) {
      const from = stored(start);
      const shared = new SharedStorage(start.items);
      const stops: Map<string, string>[] = [];
      shared.afterWrite = () => stops.push(new Map(shared.items));
      expect(change(new Tab(shared))).toBe(true);
      const to = stored(new SharedStorage(shared.items));
      expect(stops.length).toBeGreaterThan(0);

      for (const items of stops) {
        const found = stored(new SharedStorage(items));

        // An older version that is still open must stop before there is a file it does not know.
        if ([...items.keys()].some((key) => key.startsWith("draftroom.files.v2.")))
          expect(Exit.isFailure(oldVersion(items.get(listKey)))).toBe(true);

        for (const [id, file] of Object.entries(from)) expect([file, to[id]]).toContain(found[id]);
      }
    }
  });
});

/** A small generator with a seed, so that a failure can be repeated. */
function random(seed: number) {
  let value = seed;

  return (below: number) => {
    value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;

    return Math.floor((value / 2 ** 32) * below);
  };
}

type Expected = { name: string; layers: string; archived: boolean; version: number };

describe("random orders of actions in two tabs", () => {
  it.each(Array.from({ length: 20 }, (_, seed) => seed))("keeps every file, seed %i", (seed) => {
    const pick = random(seed + 1);
    const storage = new SharedStorage();
    const start = new Tab(storage);
    start.create("start", design("Start", "a0"));
    const model = new Map<string, Expected>();

    for (const [id, file] of Object.entries(stored(storage))) {
      const [name = "", layers = ""] = file.split(":");
      model.set(id, { name, layers, archived: false, version: 0 });
    }

    const tabs = [0, 1].map(() => ({ tab: new Tab(storage), version: 0, refused: false }));

    for (let step = 1; step <= 80; step += 1) {
      const place = tabs[pick(2)];

      if (place === undefined) throw new Error("no tab");
      const { tab } = place;
      const open = model.get(tab.id);

      if (open === undefined) throw new Error("the open file is unknown");
      const ids = [...model.keys()];
      const id = ids[pick(ids.length)] ?? "";
      const file = model.get(id);

      if (file === undefined) throw new Error("no file");
      const now = 100_000 * step;

      const sync = (opened: string) => {
        place.version = model.get(opened)?.version ?? 0;
        place.refused = false;
      };

      switch (pick(8)) {
        case 0:
        case 1: {
          // Only a file that the other tab changed since this one read it is refused.
          const saved = tab.draw("l" + String(step), now);
          expect(saved).toBe(open.version === place.version && !place.refused);

          if (saved) {
            open.layers += ",l" + String(step);
            open.version += 1;
            place.version = open.version;
          } else place.refused = true;

          break;
        }

        case 2: {
          if (place.refused) break;
          const name = "New " + String(step);
          expect(tab.create("n" + String(step), design(name, "n" + String(step)))).toBe(true);
          model.set("n" + String(step), {
            name,
            layers: "n" + String(step),
            archived: false,
            version: 0,
          });
          sync(tab.id);
          break;
        }

        case 3: {
          if (place.refused || id === tab.id || file.archived) break;
          expect(tab.open(id)).toBe(true);
          sync(id);
          break;
        }

        case 4: {
          if (place.refused || id === tab.id || file.archived) break;
          const name = "Name " + String(step);
          expect(
            tab.library({ name: "rename_file", arguments: { fileId: FileId.make(id), name } }),
          ).toBe(true);
          file.name = name;
          break;
        }

        case 5: {
          if (place.refused || id === tab.id) break;
          const name = file.archived ? "restore_file" : "archive_file";
          expect(tab.library({ name, arguments: { fileId: FileId.make(id) } })).toBe(true);
          file.archived = !file.archived;
          break;
        }

        case 6: {
          // A reload opens the file of the address, unless it is in the archive.
          const before = tab.id;
          place.tab = new Tab(storage, before);

          if (!open.archived) expect(place.tab.id).toBe(before);
          sync(place.tab.id);
          break;
        }

        default:
          tab.refresh();
      }

      const all = new Tab(storage);

      const found = [{ ...all.directory.current, design: all.design }, ...all.directory.files].map(
        (item) => [item.id, item.design.name, layersOf(item.design)].join(" "),
      );

      const expected = [...model].map(([key, item]) => [key, item.name, item.layers].join(" "));
      expect(found.toSorted()).toEqual(expected.toSorted());

      const hidden = all.directory.files.filter((item) => item.archived === true);

      const archived = [...model].flatMap(([key, item]) =>
        item.archived && key !== all.id ? [key] : [],
      );

      expect(hidden.map((item) => String(item.id)).toSorted()).toEqual(archived.toSorted());
    }
  });
});
