import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  applyPatch,
  ClientId,
  designToReplica,
  diffReplica,
  fromSheet,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  Replica,
  ROOM_VERSION,
  RoomId,
  ServerSeq,
  type SyncPatch,
} from "@draftroom/core";
import { createMemoryCollabStorage, encodeRoomSnapshot, openTabStorage } from "./collab-storage.ts";
import { createMemoryLockProvider } from "./room-database.ts";

const roomId = RoomId.make("copied-room");

const first = { server: "https://first.example.test", roomId };

const second = { server: "https://second.example.test", roomId };

const oldTab = ClientId.make("old-tab");

const oldLock = "draftroom.collab.tab." + roomId + "." + oldTab;

function patch(clientId: ClientId, seq: number, value: string): SyncPatch {
  return { opId: { clientId, seq: OperationSeq.make(seq) }, ops: [{ op: "doc.name", value }] };
}

const oldEdit = patch(oldTab, 4, "Made before servers were saved");

const confirmed = designToReplica(fromSheet({ version: 1, name: "Old copy", layers: [] }));

function legacyStorage(options?: { readonly failTabSaves?: () => string | null }) {
  return createMemoryCollabStorage({
    ...options,
    legacy: {
      room: { ...first, lastSeq: ServerSeq.make(7), confirmed, copyVersion: null },
      tabs: [{ ...first, clientId: oldTab, nextOpSeq: 5, pending: [oldEdit] }],
    },
  });
}

function saved(replica: Replica) {
  return encodeRoomSnapshot({
    ...first,
    lastSeq: ServerSeq.make(3),
    confirmed: replica,
    copyVersion: ROOM_VERSION,
  });
}

describe("the saved copy of a room", () => {
  const box = { x: 0, y: 0, width: 10, height: 10 };
  const layers = ["1", "b", "10", "2"].map((id) => newLayer(LayerId.make(id), "Frame", box));
  let room = designToReplica(fromSheet({ version: 1, name: "Room", layers }));

  it("is the same after an edit as when all of it is encoded", () => {
    for (const x of [0, 5, 6]) {
      const design = normalizeReplica(room);

      const [page] = design.pages;
      const moved = page.layers.map((layer) => (layer.id === "b" ? { ...layer, x } : layer));
      const opId = { clientId: oldTab, seq: OperationSeq.make(x + 1) };
      const edit = diffReplica(room, { ...design, pages: [{ ...page, layers: moved }] }, opId);
      room = applyPatch(room, edit);

      const whole = {
        ...first,
        lastSeq: 3,
        confirmed: Schema.encodeSync(Replica)(room),
        copyVersion: ROOM_VERSION,
      };

      expect(JSON.stringify(saved(room))).toBe(JSON.stringify(whole));
    }
  });

  it("is refused when one layer record is broken", () => {
    const record = room.layers[LayerId.make("b")];
    expect(record).toBeDefined();

    if (record === undefined) return;
    const broken = { ...record, fields: { ...record.fields, x: Number.NaN } };

    expect(() =>
      saved({ ...room, layers: { ...room.layers, [LayerId.make("b")]: broken } }),
    ).toThrow();
  });
});

describe("offline edits of a room", () => {
  it("stay with the server they were made on", async () => {
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();
    const tab = await openTabStorage(first, { backend, locks });
    const edit = patch(tab.clientId, 1, "For the first server");
    await tab.saveTabQueue(2, [edit]);
    await tab.saveRoomSnapshot(ServerSeq.make(3), confirmed, ROOM_VERSION);
    tab.release();

    const other = await openTabStorage(second, { backend, locks });
    expect(other).toMatchObject({ pending: [], confirmed: null, lastSeq: 0, unclaimed: null });
    expect(other.clientId).not.toBe(tab.clientId);
    other.release();

    const back = await openTabStorage(first, { backend, locks });
    expect(back).toMatchObject({
      clientId: tab.clientId,
      pending: [edit],
      lastSeq: 3,
      copyVersion: ROOM_VERSION,
    });
    back.release();
  });
});

describe("edits saved without their server", () => {
  it("move to the only server this browser is known to have used for the room", async () => {
    const backend = legacyStorage();
    const locks = createMemoryLockProvider();
    const legacyServers = [first.server];

    const wrong = await openTabStorage(second, { backend, locks, legacyServers });
    expect(wrong).toMatchObject({ pending: [], confirmed: null, unclaimed: null });
    wrong.release();

    const right = await openTabStorage(first, { backend, locks, legacyServers });
    expect(right).toMatchObject({
      clientId: oldTab,
      nextOpSeq: 5,
      lastSeq: 7,
      copyVersion: null,
      pending: [oldEdit],
      unclaimed: null,
    });
    expect((await backend.loadLegacy(first)).tabs).toEqual([]);
    right.release();

    const again = await openTabStorage(first, { backend, locks, legacyServers });
    expect(again.pending).toEqual([oldEdit]);
    again.release();
  });

  it.each([{ legacyServers: [] }, { legacyServers: [first.server, second.server] }])(
    "are never sent on their own when their server is unclear: $legacyServers",
    async ({ legacyServers }) => {
      const backend = legacyStorage();
      const locks = createMemoryLockProvider();
      const tab = await openTabStorage(second, { backend, locks, legacyServers });
      expect(tab).toMatchObject({ pending: [], confirmed: null });
      expect(tab.clientId).not.toBe(oldTab);
      expect(tab.unclaimed?.edits).toEqual([oldEdit]);
      expect(tab.unclaimed?.room?.confirmed).toEqual(confirmed);
      tab.release();

      // Nobody decided, so the next tab finds the same edits.
      const next = await openTabStorage(first, { backend, locks, legacyServers });
      expect(next.unclaimed?.edits).toEqual([oldEdit]);
      await next.saveTabQueue(1, next.unclaimed?.edits ?? []);
      await next.unclaimed?.forget();
      next.release();

      const last = await openTabStorage(first, { backend, locks, legacyServers });
      expect(last).toMatchObject({ pending: [oldEdit], unclaimed: null });
      last.release();
    },
  );

  it("stay where they are when their copy cannot be saved", async () => {
    let failure: string | null = "Browser storage quota exceeded";
    const backend = legacyStorage({ failTabSaves: () => failure });
    const locks = createMemoryLockProvider();
    const legacyServers = [first.server];

    const failed = await openTabStorage(first, { backend, locks, legacyServers });
    expect(failed.initialSaveError).toBe("Browser storage quota exceeded");
    expect((await backend.loadLegacy(first)).tabs).toHaveLength(1);
    failed.release();

    failure = null;
    const retried = await openTabStorage(first, { backend, locks, legacyServers });
    expect(retried).toMatchObject({ pending: [oldEdit], initialSaveError: null });
    retried.release();
  });

  it("belong to a tab of the earlier version while that tab is open", async () => {
    const backend = legacyStorage();
    const locks = createMemoryLockProvider();
    const release = await locks.tryAcquire(oldLock);
    const legacyServers = [first.server];

    const tab = await openTabStorage(first, { backend, locks, legacyServers });
    expect(tab.pending).toEqual([]);
    expect(tab.clientId).not.toBe(oldTab);
    expect((await backend.loadLegacy(first)).tabs).toHaveLength(1);
    tab.release();
    release?.();

    const later = await openTabStorage(first, { backend, locks, legacyServers });
    expect(later.pending).toEqual([oldEdit]);
    later.release();
  });
});
