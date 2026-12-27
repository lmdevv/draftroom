import { assert, describe, it } from "vitest";
import { LayerId, PageId, RoomId } from "@draftroom/core";
import {
  ADDRESS_SYNC_HISTORY_STATE,
  ADDRESS_SYNC_INTERVAL_MS,
  buildSyncedHash,
  createAddressSync,
  isAddressSyncHistoryState,
} from "./address-sync.ts";
import { FileId } from "./file-directory.ts";

const file1 = FileId.make("file-1");

const page1 = PageId.make("page-1");

const page2 = PageId.make("page-2");

const layerA = LayerId.make("layer-a");

const layerB = LayerId.make("layer-b");

const room1 = RoomId.make("room_1");

const room2 = RoomId.make("room_2");

const wsUrl = "ws://127.0.0.1:4176/ws";

describe("buildSyncedHash", () => {
  it("formats local file page and single-layer links and omits node when none or multiple are selected", () => {
    assert.equal(
      buildSyncedHash("", { context: { kind: "local", fileId: file1 }, pageId: page1 }),
      "#file=file-1&page=page-1",
    );

    assert.equal(
      buildSyncedHash("#file=file-1&page=page-1", {
        context: { kind: "local", fileId: file1 },
        pageId: page1,
        layerId: layerA,
      }),
      "#file=file-1&page=page-1&node=layer-a",
    );

    assert.equal(
      buildSyncedHash("#file=file-1&page=page-1&node=layer-a", {
        context: { kind: "local", fileId: file1 },
        pageId: page2,
      }),
      "#file=file-1&page=page-2",
    );
  });

  it("never modifies the desktop app hash", () => {
    assert.isNull(
      buildSyncedHash("#550e8400-e29b-41d4-a716-446655440000", {
        context: { kind: "desktop" },
        pageId: page1,
        layerId: layerA,
      }),
    );
  });

  it("never adds secrets in a shared room and never restores stripped tokens or invites", () => {
    // Member room hash without token stays token-free.
    const memberHash = buildSyncedHash("#room=room_1&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws", {
      context: { kind: "room", roomId: room1, wsUrl },
      pageId: page2,
      layerId: layerA,
    });

    assert.isNotNull(memberHash);
    assert.notInclude(memberHash, "token=");
    assert.notInclude(memberHash, "invite=");
    const memberParams = new URLSearchParams(memberHash.slice(1));
    assert.equal(memberParams.get("room"), room1);
    assert.equal(memberParams.get("server"), wsUrl);
    assert.equal(memberParams.get("page"), page2);
    assert.equal(memberParams.get("node"), layerA);

    // Guest share link keeps only the token already present for this exact room.
    const guestHash = buildSyncedHash(
      "#room=room_1&token=guest-tok&name=Alice&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws",
      {
        context: { kind: "room", roomId: room1, wsUrl },
        pageId: page2,
        layerId: layerB,
      },
    );

    assert.isNotNull(guestHash);
    const guestParams = new URLSearchParams(guestHash.slice(1));
    assert.equal(guestParams.get("token"), "guest-tok");
    assert.equal(guestParams.get("name"), "Alice");
    assert.equal(guestParams.get("page"), page2);
    assert.equal(guestParams.get("node"), layerB);

    // Switching to another room never carries over the previous room's token.
    const switchedRoom = buildSyncedHash(
      "#room=room_1&token=guest-tok&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws",
      {
        context: { kind: "room", roomId: room2, wsUrl },
        pageId: page1,
      },
    );

    assert.isNotNull(switchedRoom);
    assert.notInclude(switchedRoom, "guest-tok");
    assert.notInclude(switchedRoom, "token=");

    // Leaving a room strips room and token parameters completely.
    const leftRoom = buildSyncedHash(
      "#room=room_1&token=guest-tok&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws&page=page-1&node=layer-a",
      {
        context: { kind: "local", fileId: file1 },
        pageId: page1,
      },
    );

    assert.equal(leftRoom, "#file=file-1&page=page-1");

    // Unconsumed invite hash is left untouched.
    assert.isNull(
      buildSyncedHash(
        "#invite=one-time-secret&room=room_1&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws",
        {
          context: { kind: "local", fileId: file1 },
          pageId: page1,
        },
      ),
    );

    // After the app clears the invite hash, selecting a layer never brings the invite back.
    const afterInviteCleared = buildSyncedHash("", {
      context: { kind: "room", roomId: room1, wsUrl },
      pageId: page1,
      layerId: layerA,
    });

    assert.isNotNull(afterInviteCleared);
    assert.notInclude(afterInviteCleared, "invite=");
    assert.notInclude(afterInviteCleared, "token=");
  });

  it("keeps a comment link until the user selects a layer or changes page", () => {
    const commentHash = "#file=file-1&page=page-1&comment=thread-1";

    assert.isNull(
      buildSyncedHash(commentHash, {
        context: { kind: "local", fileId: file1 },
        pageId: page1,
      }),
    );

    assert.equal(
      buildSyncedHash(commentHash, {
        context: { kind: "local", fileId: file1 },
        pageId: page1,
        layerId: layerA,
      }),
      "#file=file-1&page=page-1&node=layer-a",
    );

    assert.equal(
      buildSyncedHash(commentHash, {
        context: { kind: "local", fileId: file1 },
        pageId: page2,
      }),
      "#file=file-1&page=page-2",
    );
  });
});

describe("createAddressSync", () => {
  it("groups rapid selection changes under the browser replaceState limit and flushes on demand", () => {
    let now = 0;
    let currentHash = "";
    const writes: string[] = [];
    let scheduled: { readonly at: number; readonly callback: () => void } | null = null;

    const controller = createAddressSync({
      intervalMs: ADDRESS_SYNC_INTERVAL_MS,
      history: {
        currentHash: () => currentHash,
        replaceHash: (hash) => {
          currentHash = hash;
          writes.push(hash);
        },
      },
      clock: {
        now: () => now,
        schedule: (callback, delayMs) => {
          const entry = { at: now + delayMs, callback };
          scheduled = entry;

          return () => {
            if (scheduled === entry) scheduled = null;
          };
        },
      },
    });

    const advance = (ms: number) => {
      now += ms;

      if (scheduled !== null && now >= scheduled.at) {
        const cb = scheduled.callback;
        scheduled = null;
        cb();
      }
    };

    // Rapidly select 25 different layers over 1000 ms.
    for (let i = 0; i < 25; i += 1) {
      controller.sync({
        context: { kind: "local", fileId: file1 },
        pageId: page1,
        layerId: LayerId.make("layer-" + String(i)),
      });
      advance(40);
    }

    advance(ADDRESS_SYNC_INTERVAL_MS);

    // Initial location write + 2 burst tokens + 3 refills across 1.32 s -> <= 6 calls for 25 selections.
    assert.isAtMost(writes.length, 6);
    assert.equal(currentHash, "#file=file-1&page=page-1&node=layer-24");

    // Duplicate sync with the same state does not call replaceState again.
    const countBefore = writes.length;
    controller.sync({
      context: { kind: "local", fileId: file1 },
      pageId: page1,
      layerId: LayerId.make("layer-24"),
    });
    assert.equal(writes.length, countBefore);

    // Exhaust the burst bucket, then verify flush writes a queued update immediately.
    advance(ADDRESS_SYNC_INTERVAL_MS * 2);
    controller.sync({
      context: { kind: "local", fileId: file1 },
      pageId: page1,
      layerId: layerA,
    });
    advance(20);
    controller.sync({
      context: { kind: "local", fileId: file1 },
      pageId: page1,
      layerId: LayerId.make("layer-mid"),
    });
    advance(20);
    controller.sync({
      context: { kind: "local", fileId: file1 },
      pageId: page1,
      layerId: layerB,
    });
    assert.equal(currentHash, "#file=file-1&page=page-1&node=layer-mid");
    controller.flush();
    assert.equal(currentHash, "#file=file-1&page=page-1&node=layer-b");
  });

  it("never restores a token stripped while a throttled update is waiting to flush", () => {
    let now = 0;
    let currentHash = "#room=room_1&token=secret-tok&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws";
    const callbacks: Array<() => void> = [];

    const controller = createAddressSync({
      intervalMs: ADDRESS_SYNC_INTERVAL_MS,
      history: {
        currentHash: () => currentHash,
        replaceHash: (hash) => {
          currentHash = hash;
        },
      },
      clock: {
        now: () => now,
        schedule: (callback) => {
          callbacks.push(callback);

          return () => {
            const index = callbacks.indexOf(callback);

            if (index >= 0) callbacks.splice(index, 1);
          };
        },
      },
    });

    controller.sync({
      context: { kind: "room", roomId: room1, wsUrl },
      pageId: page1,
      layerId: layerA,
    });
    now += 20;
    controller.sync({
      context: { kind: "room", roomId: room1, wsUrl },
      pageId: page1,
      layerId: LayerId.make("layer-mid"),
    });
    now += 20;
    controller.sync({
      context: { kind: "room", roomId: room1, wsUrl },
      pageId: page1,
      layerId: layerB,
    });
    now += 20;
    controller.sync({
      context: { kind: "room", roomId: room1, wsUrl },
      pageId: page1,
      layerId: layerA,
    });

    // App removes the token from the browser hash before the throttled timer fires.
    currentHash = "#room=room_1&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws";
    now += ADDRESS_SYNC_INTERVAL_MS;
    const pending = callbacks.shift();
    pending?.();

    assert.notInclude(currentHash, "secret-tok");
    assert.notInclude(currentHash, "token=");
    assert.include(currentHash, "node=layer-a");
  });

  it("recognizes only address-sync history state markers", () => {
    assert.isTrue(isAddressSyncHistoryState(ADDRESS_SYNC_HISTORY_STATE));
    assert.isFalse(isAddressSyncHistoryState(null));
    assert.isFalse(isAddressSyncHistoryState({}));
    assert.isFalse(isAddressSyncHistoryState({ draftroomAddressSync: false }));
  });
});
