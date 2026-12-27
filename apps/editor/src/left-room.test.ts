import { fromSheet, LayerId, newLayer } from "@draftroom/core";
import { describe, expect, it } from "vitest";
import { contentToKeep, freeFileName, type RoomAtExit } from "./left-room.ts";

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
