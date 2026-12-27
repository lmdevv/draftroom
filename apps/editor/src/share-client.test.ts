import { Redacted } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomId } from "@draftroom/core";
import { getTabRoomAuth, legacyRoomServers, saveTabRoomAuth } from "./share-client.ts";

const roomId = RoomId.make("copied-room");

function stubStorage(initial: Readonly<Record<string, string>>) {
  const values = new Map(Object.entries(initial));

  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  });

  return values;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("servers known from before edits were saved with their server", () => {
  it("come from the rooms of saved tabs, and a room opened later does not count", () => {
    stubStorage({
      "draftroom.collab.tabAuth.v1": JSON.stringify({
        "tab-1": { httpOrigin: "https://first.example.test", roomId, token: "secret" },
      }),
    });

    saveTabRoomAuth("tab-2", { httpUrl: "https://second.example.test", roomId });
    expect(legacyRoomServers(roomId)).toEqual(["https://first.example.test"]);
    expect(legacyRoomServers(RoomId.make("another-room"))).toEqual([]);
  });

  it("are unknown when nothing names one", () => {
    stubStorage({});
    saveTabRoomAuth("tab-1", { httpUrl: "https://second.example.test", roomId });
    expect(legacyRoomServers(roomId)).toEqual([]);
  });
});

describe("saved access of a desktop tab", () => {
  it("keeps that the link's sender was signed in", () => {
    stubStorage({});
    const httpUrl = "https://first.example.test";
    saveTabRoomAuth("tab-1", {
      httpUrl,
      roomId,
      token: Redacted.make("link-token"),
      tokenKind: "link",
      fromMember: true,
    });

    const saved = getTabRoomAuth("tab-1", httpUrl, roomId);
    expect(saved).toMatchObject({ tokenKind: "link", fromMember: true });
    expect(saved?.token === undefined ? null : Redacted.value(saved.token)).toBe("link-token");
  });
});
