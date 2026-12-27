import { assert, describe, it } from "vitest";
import { LayerId, PageId, RoomId } from "@draftroom/core";
import {
  ADDRESS_SYNC_HISTORY_STATE,
  ADDRESS_SYNC_INTERVAL_MS,
  ADDRESS_SYNC_RETRY_MS,
  buildSyncedHash,
  createAddressSync,
  encodeLeftAddress,
  isAddressSyncHistoryState,
  startedFromOwnAddress,
  startupTarget,
  type AddressState,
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

const file2 = FileId.make("file-2");

const inFile = (fileId: FileId, pageId = page1, layerId?: LayerId): AddressState => ({
  context: { kind: "local", fileId },
  pageId,
  ...(layerId !== undefined && { layerId }),
});

const roomLink = (room: RoomId, token: string, server = wsUrl) =>
  "#" + new URLSearchParams({ room, token, server }).toString();

/** An address bar and a clock that a test moves by hand. */
function browserTab(startHash = "", ownAddress = false) {
  const tab = { hash: startHash, refuses: false, writes: 0, calls: 0 };
  let now = 0;
  let timers: { readonly at: number; readonly callback: () => void }[] = [];

  const controller = createAddressSync({
    ownAddress,
    history: {
      currentHash: () => tab.hash,
      replaceHash: (hash) => {
        tab.calls += 1;

        if (tab.refuses) return false;
        tab.hash = hash;
        tab.writes += 1;

        return true;
      },
    },
    clock: {
      now: () => now,
      schedule: (callback, delayMs) => {
        const timer = { at: now + delayMs, callback };
        timers.push(timer);

        return () => {
          timers = timers.filter((item) => item !== timer);
        };
      },
    },
  });

  return Object.assign(tab, {
    controller,
    advance(ms: number) {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);

      for (const timer of due) timer.callback();
    },
  });
}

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

  it("keeps the token only for the same room on the same server", () => {
    const elsewhere = roomLink(room1, "their-secret", "wss://other.example.test/ws");

    const state: AddressState = {
      context: { kind: "room", roomId: room1, wsUrl },
      pageId: page1,
    };

    assert.notInclude(buildSyncedHash(elsewhere, state) ?? "missing", "their-secret");
    assert.include(buildSyncedHash(roomLink(room1, "mine"), state) ?? "missing", "token=mine");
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
  it("groups rapid selection changes under the browser replaceState limit and writes the rest when the page is left", () => {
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

          return true;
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

    // Exhaust the burst bucket, then verify leaving writes a queued update immediately.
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
    controller.leave("gone");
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

          return true;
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

  it("leaves a pasted address of another document alone until a document is really opened", () => {
    const pasted = [
      roomLink(room2, "tok-2"),
      "#file=file-2&page=page-1",
      "#room=room_2&page=page-1",
    ];

    for (const link of pasted) {
      const tab = browserTab();
      tab.controller.sync(inFile(file1));
      tab.hash = link;
      tab.advance(5_000);
      tab.controller.sync(inFile(file1, page1, layerA));
      tab.controller.sync(inFile(file1, page2, layerB));
      tab.advance(5_000);
      assert.isNull(tab.controller.leave("asked"));
      assert.equal(tab.hash, link);
      tab.controller.sync(inFile(FileId.make("file-3")));
      assert.equal(tab.hash, "#file=file-3&page=page-1");
    }
  });

  it("does not take an earlier address of another file for its own", () => {
    const tab = browserTab();
    tab.controller.sync(inFile(file1));
    const first = tab.hash;
    tab.advance(5_000);
    tab.controller.sync(inFile(file2));
    assert.equal(tab.hash, "#file=file-2&page=page-1");
    tab.advance(5_000);
    tab.hash = first;
    tab.controller.sync(inFile(file2, page1, layerA));
    assert.equal(tab.hash, first);
  });

  it("holds a link over the document it was pasted on, and no longer over another one", () => {
    const link = roomLink(room1, "token-1");
    const tab = browserTab();
    tab.controller.sync(inFile(file1));
    tab.advance(5_000);
    tab.hash = link;
    tab.controller.followed();
    tab.controller.sync(inFile(file2));
    assert.equal(tab.hash, "#file=file-2&page=page-1");
  });

  it("holds its own earlier address when someone pastes it after leaving the room", () => {
    const room = { kind: "room", roomId: room1, wsUrl } as const;
    const tab = browserTab(roomLink(room1, "token-1"));
    tab.controller.sync({ context: room, pageId: page1 });
    const joined = tab.hash;
    tab.advance(5_000);
    tab.controller.pause({ kind: "local", fileId: file1 });
    tab.hash = "";
    tab.hash = joined;
    tab.controller.followed();
    tab.controller.sync(inFile(file1));
    assert.equal(tab.hash, joined);
    tab.controller.sync(inFile(file2));
    assert.equal(tab.hash, "#file=file-2&page=page-1");
  });

  it("replaces the address it wrote before a reload, but not a link", () => {
    const own = browserTab("#file=file-1&page=page-1", true);
    own.controller.sync(inFile(file2));
    assert.equal(own.hash, "#file=file-2&page=page-1");
    const link = browserTab("#file=file-1&page=page-1");
    link.controller.sync(inFile(file2));
    assert.equal(link.hash, "#file=file-1&page=page-1");
  });

  it("counts page and file changes toward the browser limit", () => {
    const tab = browserTab();

    for (let step = 0; step < 100; step += 1) {
      tab.controller.sync(inFile(step % 2 === 0 ? file1 : file2, step % 3 === 0 ? page1 : page2));
      tab.advance(50);
    }

    tab.advance(ADDRESS_SYNC_INTERVAL_MS);
    assert.isAtMost(tab.writes, Math.ceil(5_320 / ADDRESS_SYNC_INTERVAL_MS) + 2);
    assert.equal(tab.hash, "#file=file-2&page=page-1");
  });

  it("waits after a refusal and then writes the newest place", () => {
    const tab = browserTab();
    tab.controller.sync(inFile(file1));
    tab.advance(5_000);
    tab.refuses = true;
    tab.controller.sync(inFile(file1, page1, layerA));

    for (let step = 0; step < 10; step += 1) {
      tab.advance(100);
      tab.controller.sync(inFile(file1, page1, step % 2 === 0 ? layerA : layerB));
    }

    assert.equal(tab.calls, 2);
    tab.refuses = false;
    tab.advance(ADDRESS_SYNC_RETRY_MS);
    assert.equal(tab.hash, "#file=file-1&page=page-1&node=layer-b");
  });

  it("recognizes only address-sync history state markers", () => {
    assert.isTrue(isAddressSyncHistoryState(ADDRESS_SYNC_HISTORY_STATE));
    assert.isFalse(isAddressSyncHistoryState(null));
    assert.isFalse(isAddressSyncHistoryState({}));
    assert.isFalse(isAddressSyncHistoryState({ draftroomAddressSync: false }));
  });
});

describe("startupTarget", () => {
  const context = { kind: "local", fileId: file2 } as const;
  const target = { fileId: file1, pageId: page1, layerId: layerA };
  const hash = "#file=file-1&page=page-1&node=layer-a";
  const link = { hash, marked: false, reload: false, left: null };
  const own = { ...link, marked: true, reload: true };

  it("opens a link as it says", () => {
    assert.equal(startupTarget({ start: link, target, context }), target);
    assert.equal(startupTarget({ start: { ...link, reload: true }, target, context }), target);
  });

  it("opens the stored file on a reload, and its page only when the address is of that file", () => {
    assert.isNull(startupTarget({ start: own, target, context }));
    const stored = { kind: "local", fileId: file1 } as const;
    assert.equal(startupTarget({ start: own, target, context: stored }), target);
  });

  it("leaves the notice about unreadable storage alone", () => {
    assert.isNull(startupTarget({ start: own, target, context: null }));
    assert.equal(startupTarget({ start: link, target, context: null }), target);
  });

  it("goes on where the tab was left, also when the address was behind", () => {
    const tab = browserTab(hash, true);
    tab.refuses = true;
    tab.controller.sync(inFile(file2, page2, layerB));
    const left = tab.controller.leave("asked");
    assert.isNotNull(left);
    const start = { ...own, left: encodeLeftAddress(left) };
    const expected = { fileId: file2, pageId: page2, layerId: layerB };
    assert.deepEqual(startupTarget({ start, target, context }), expected);

    // It belongs to that address and that file only, and a damaged entry is no entry.
    const elsewhere = { ...start, hash: "#file=file-1&page=page-2" };
    assert.isNull(startupTarget({ start: elsewhere, target, context }));
    assert.isNull(startupTarget({ start: { ...start, left: "{" }, target, context }));
    const other = { kind: "local", fileId: file1 } as const;
    assert.equal(startupTarget({ start, target, context: other }), target);
  });

  it("knows its address when a file opened after the browser had read it for a reload", () => {
    const tab = browserTab(hash, true);
    tab.controller.sync({
      context: { kind: "local", fileId: file1 },
      pageId: page1,
      layerId: layerA,
    });
    assert.isNotNull(tab.controller.leave("asked"));
    tab.controller.sync(inFile(file2, page2));
    assert.equal(tab.hash, "#file=file-2&page=page-2");
    const left = tab.controller.leave("gone");
    assert.isNotNull(left);
    // The browser drops the history state then.
    const start = { ...link, reload: true, left: encodeLeftAddress(left) };
    assert.isTrue(startedFromOwnAddress(start));
    assert.deepEqual(startupTarget({ start, target, context }), { fileId: file2, pageId: page2 });

    // The same address as a link in this tab is still a link.
    const pasted = { ...start, reload: false };
    assert.isFalse(startedFromOwnAddress(pasted));
    assert.equal(startupTarget({ start: pasted, target, context }), target);
  });

  it("keeps nothing for the next load while the address is a link", () => {
    const tab = browserTab();
    tab.controller.sync(inFile(file1));
    tab.hash = hash.replace("file-1", "file-3");
    assert.isNull(tab.controller.leave("asked"));
    tab.hash = "#file=file-1&page=page-1&comment=thread-1";
    assert.isNull(tab.controller.leave("asked"));
  });

  it("keeps no token for the next load", () => {
    const tab = browserTab(roomLink(room1, "secret-token"));
    const room = { kind: "room", roomId: room1, wsUrl } as const;

    for (const layerId of [layerA, layerB, layerA])
      tab.controller.sync({ context: room, pageId: page1, layerId });
    const left = tab.controller.leave("asked");
    assert.isNotNull(left);
    assert.notInclude(encodeLeftAddress(left), "secret-token");
  });
});
