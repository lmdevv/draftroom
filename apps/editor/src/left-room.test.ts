import { fromSheet, LayerId, newLayer, RoomId } from "@draftroom/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileId, type Directory } from "./file-directory.ts";
import { FolderId } from "./file-folders.ts";
import {
  contentToKeep,
  freeFileName,
  rememberRoomOrigin,
  roomOriginFile,
  type RoomAtExit,
} from "./left-room.ts";
import { SharedStorage } from "./local-files-fixture.ts";

const shown = fromSheet({
  version: 1,
  name: "Harbor",
  layers: [newLayer(LayerId.make("bay"), "Frame", { x: 0, y: 0, width: 10, height: 10 })],
});

const edited = { ...shown, name: "Harbor with my edits" };

const open: RoomAtExit = {
  documentLoaded: true,
  pendingCount: 0,
  unsyncedBackup: null,
  accessError: null,
};

describe("contentToKeep", () => {
  it("keeps what the room shows while the person can read it", () => {
    expect(contentToKeep(open, shown, false)).toBe(shown);
    expect(contentToKeep(open, shown, true)).toBe(shown);
  });

  it("keeps the last copy of a room that is gone from its server or busy", () => {
    for (const code of ["not_found", "rate_limited", "superseded", "outdated"] as const)
      expect(contentToKeep({ ...open, accessError: { code } }, shown, false)).toBe(shown);
  });

  it("keeps nothing of someone else's room after losing access, except unsent edits", () => {
    for (const code of ["invalid", "revoked", "expired", "team_only"] as const) {
      const ended = { ...open, accessError: { code } };
      expect(contentToKeep(ended, shown, false)).toBe(undefined);
      expect(contentToKeep(ended, shown, true)).toBe(shown);
      expect(contentToKeep({ ...ended, unsyncedBackup: { design: edited } }, shown, false)).toBe(
        edited,
      );
    }
  });

  it("keeps the edits that the room refused from someone who can only view it now", () => {
    expect(contentToKeep({ ...open, unsyncedBackup: { design: edited } }, shown, false)).toBe(
      edited,
    );
  });

  it("keeps nothing of a room that never opened, unless the person drew in it", () => {
    const blank = { ...open, documentLoaded: false };
    expect(contentToKeep(blank, shown, false)).toBe(undefined);
    expect(contentToKeep({ ...blank, pendingCount: 1 }, shown, false)).toBe(shown);
  });
});

describe("freeFileName", () => {
  it("counts up until no file has the name, whatever its case", () => {
    expect(freeFileName("Harbor", ["Pier"])).toBe("Harbor");
    expect(freeFileName("Harbor", ["HARBOR", "harbor 2"])).toBe("Harbor 3");
    expect(freeFileName("  ", ["Pier"])).toBe("Untitled");
  });
});

describe("roomOriginFile", () => {
  const room = { roomId: RoomId.make("room"), wsUrl: "wss://one.example/ws" };
  const work = { id: FolderId.make("work"), name: "Work", parent: null };
  const inner = { id: FolderId.make("inner"), name: "Inner", parent: work.id };
  const current = { id: FileId.make("mine"), folder: inner.id };
  const directory: Directory = { current, files: [], folders: [work, inner] };

  afterEach(() => vi.unstubAllGlobals());

  function shareMine() {
    vi.stubGlobal("localStorage", new SharedStorage());
    rememberRoomOrigin(room, current.id, shown, []);
  }

  it("finds the file only for the room on the same server", () => {
    shareMine();
    expect(roomOriginFile(room, shown, directory)?.id).toBe("mine");
    const copy = { ...room, wsUrl: "wss://two.example/ws" };
    expect(roomOriginFile(copy, shown, directory)).toBe(undefined);
  });

  it("does not count a file whose folder is in the archive", () => {
    shareMine();
    const folders = [{ ...work, archived: true as const }, inner];
    expect(roomOriginFile(room, shown, { ...directory, folders })).toBe(undefined);
  });
});
