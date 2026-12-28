import { assert, describe, it } from "@effect/vitest";
import { CommentAction, CommentThreadId } from "./comments.ts";
import {
  addRoomVersion,
  canReadCommentAction,
  colorLinkVersion,
  negativeGapVersion,
  CONTENT_SLOTS_ROOM_VERSION,
  instanceSizeVersion,
  parseRoomVersion,
  ROOM_VERSION,
  RoomVersion,
  svgPanelsVersion,
  UNSTATED_ROOM_VERSION,
} from "./room-version.ts";

describe("room version", () => {
  it("adds its version to a room address and keeps the rest of it", () => {
    assert.strictEqual(
      addRoomVersion("wss://rooms.example.test/base/ws"),
      "wss://rooms.example.test/base/ws?roomVersion=10",
    );
    assert.strictEqual(
      addRoomVersion("wss://rooms.example.test/ws?region=eu"),
      "wss://rooms.example.test/ws?region=eu&roomVersion=10",
    );
    assert.strictEqual(parseRoomVersion("10"), ROOM_VERSION);
    assert.strictEqual(CONTENT_SLOTS_ROOM_VERSION, RoomVersion.make(6));
    assert.strictEqual(colorLinkVersion, RoomVersion.make(7));
    assert.strictEqual(instanceSizeVersion, RoomVersion.make(8));
    assert.strictEqual(svgPanelsVersion, RoomVersion.make(9));
    assert.strictEqual(negativeGapVersion, RoomVersion.make(10));
    assert.strictEqual(parseRoomVersion("99"), RoomVersion.make(99));
  });

  it("treats a missing or unreadable version as the oldest one", () => {
    for (const stated of [null, "", "two", "0", "-2", "1.5", "2e999"]) {
      assert.strictEqual(parseRoomVersion(stated), UNSTATED_ROOM_VERSION, String(stated));
    }
  });

  it("knows which side can read a deleted thread", () => {
    const deletion = CommentAction.cases.DeleteThread.make({ threadId: CommentThreadId.make("t") });
    assert.isFalse(canReadCommentAction(UNSTATED_ROOM_VERSION, deletion));
    assert.isTrue(canReadCommentAction(ROOM_VERSION, deletion));
    assert.isTrue(canReadCommentAction(RoomVersion.make(99), deletion));
  });
});
