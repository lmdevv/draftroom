import { designToReplica, LayerId } from "@draftroom/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileId } from "./file-directory.ts";
import { design, layersOf, SharedStorage, Tab } from "./local-files-fixture.ts";

/** Start the editor on `storage`, as a page load does. */
async function openEditor(storage: Storage) {
  vi.resetModules();
  vi.stubGlobal("localStorage", storage);
  const { session } = await import("./session.ts");

  return session;
}

function firstAndSecond() {
  const storage = new SharedStorage();
  const other = new Tab(storage);
  other.create("second-file", design("Second", "s1"));
  other.create("first-file", design("First", "f1"));

  return { storage, other };
}

function storedLayers(storage: Storage, id: string) {
  return layersOf(new Tab(storage, id).design);
}

const moveTo = (id: string, x: number) => ({
  kind: "change" as const,
  edits: new Map([[LayerId.make(id), { x }]]),
});

afterEach(() => vi.unstubAllGlobals());

describe("the files of the open editor", () => {
  it("never saves a design into a file that it does not belong to", async () => {
    const { storage } = firstAndSecond();
    const session = await openEditor(storage);
    const before = new Map(storage.items);
    // What the canvas shows when a room ends without a file for its content.
    session.applyRemoteReplica(designToReplica(design("Room", "r1")));
    session.dispatch(moveTo("r1", 5));
    expect(session.get().message).toBe("This design is not saved in My files. Download a copy.");
    expect(session.get().autosave).toBe("failed");
    expect(storage.items).toEqual(before);
  });

  it("drops the undo steps of a file that another tab changed in the meantime", async () => {
    const { storage } = firstAndSecond();
    const session = await openEditor(storage);
    session.dispatch(moveTo("f1", 5));
    session.empty();
    expect(new Tab(storage, "first-file").draw("f2")).toBe(true);
    session.undo();
    expect(session.get().design.name).toBe("First");
    expect(layersOf(session.get().design)).toBe("f1,f2");
    session.undo();
    expect(layersOf(session.get().design)).toBe("f1,f2");
    expect(session.get().sheet.layers[0]?.x).toBe(5);
    expect(storedLayers(storage, "first-file")).toBe("f1,f2");
  });

  it("keeps the name that another tab gave the file when an earlier edit is undone", async () => {
    const { storage } = firstAndSecond();
    const session = await openEditor(storage);
    session.dispatch(moveTo("f1", 5));

    const renamed = new Tab(storage, "second-file").library({
      name: "rename_file",
      arguments: { fileId: FileId.make("first-file"), name: "Renamed" },
    });

    expect(renamed).toBe(true);
    session.followOtherTabs();
    expect(session.get().design.name).toBe("Renamed");
    session.undo();
    expect(session.get().sheet.layers[0]?.x).toBe(0);
    expect(session.get().design.name).toBe("Renamed");
    expect(new Tab(storage, "first-file").design.name).toBe("Renamed");
  });
});
