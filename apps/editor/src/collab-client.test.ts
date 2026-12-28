import { Redacted, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apply,
  applyPatch,
  canonicalDesignJson,
  ClientId,
  ColorTokenId,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  OperationSeq,
  orderedFills,
  replicaToDesign,
  ROOM_VERSION,
  RoomId,
  RoomVersion,
  ServerMessage,
  ServerSeq,
  withSheet,
  type DesignFile,
  type Layer,
  type SyncPatch,
} from "@draftroom/core";
import {
  buildShareLink,
  isAllowedServerTransport,
  parseInviteFragment,
  parseRoomFragment,
  parseRoomLink,
  resolveInitialRoomConfig,
  validateServerUrl,
  type RoomConfig,
} from "./collab-config.ts";
import { collab, CollabClient } from "./collab-client.ts";
import { formatPeerLabel } from "./presence-ui.tsx";
import { createSharedRoom, inspectInvitation } from "./share-client.ts";
import {
  createMemoryCollabStorage,
  openTabStorage,
  type CollabStorageBackend,
} from "./collab-storage.ts";
import { createMemoryLockProvider, type ServerRoom } from "./room-database.ts";
import { sample } from "./sample.ts";
import { session } from "./session.ts";

const encodeServerMessage = Schema.encodeSync(Schema.fromJsonString(ServerMessage));

function testRoomConfig(roomId = "room_test_1"): RoomConfig {
  return {
    roomId: RoomId.make(roomId),
    token: Redacted.make("test-token-secret"),
    wsUrl: "ws://127.0.0.1:41999/ws",
    httpUrl: "http://127.0.0.1:41999",
    name: "Alice",
    color: "#6346ed",
  };
}

function testRoom(roomId: RoomId): ServerRoom {
  return { server: "http://127.0.0.1:41999", roomId };
}

const paint = (fill: string) => ({ fill, fillEnabled: true, fillOpacity: 1 });

function twoFrameDesign(): DesignFile {
  const frameA = newLayer(LayerId.make("f1"), "Frame", { x: 0, y: 0, width: 300, height: 300 });
  const frameB = newLayer(LayerId.make("f2"), "Frame", { x: 350, y: 0, width: 300, height: 300 });

  const rectA = newLayer(
    LayerId.make("r1"),
    "Rectangle",
    { x: 10, y: 20, width: 80, height: 60 },
    frameA.id,
  );

  const rectB = newLayer(
    LayerId.make("r2"),
    "Rectangle",
    { x: 15, y: 25, width: 70, height: 50 },
    frameB.id,
  );

  // Valid BFS parent-before-child order (f1, f2, r1, r2), which differs from DFS order (f1, r1, f2, r2).
  return fromSheet({ version: 1, name: "BFS Valid", layers: [frameA, frameB, rectA, rectB] });
}

function quietHandlers(): Parameters<CollabClient["start"]>[0] {
  return {
    onRemoteReplica: () => undefined,
    onPeersSnapshot: () => undefined,
    onPeerUpdate: () => undefined,
    onPeerLeft: () => undefined,
    getInitialPresence: () => ({
      name: "Alice",
      color: "#6346ed",
      kind: "user",
      pageId: session.get().design.activePageId,
      cursor: null,
      selection: [],
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  collab.reconfigure(null);
});

/** Answer the question which rights a token gives, as the server does. */
function stubRights(rights: Readonly<Record<string, "viewer" | "editor">>) {
  const asked: string[] = [];

  vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
    const token = new Headers(init?.headers).get("Authorization")?.replace("Bearer ", "") ?? "";
    const role = rights[token];
    asked.push(token);

    return Promise.resolve(
      role === undefined
        ? Response.json({ error: "Unauthorized", message: "No access" }, { status: 401 })
        : Response.json({
            roomId: "room_offer",
            teamId: null,
            teamName: null,
            linkAccess: "team",
            activeShareLink: null,
            currentUser: {
              principalId: "guest:1",
              displayName: "Guest",
              role,
              isAnonymous: true,
            },
            members: [],
            invitations: [],
          }),
    );
  });

  return asked;
}

/** What the Share dialog passes on once the open file is on the server. */
const uploadedTo = (roomId: string) =>
  [testRoomConfig(roomId), { state: session.get(), comments: [] }] as const;

describe("parseRoomFragment", () => {
  it("parses room, token, server, name, and color from URL fragment", () => {
    const config = parseRoomFragment(
      "#room=room_123&token=secret-token&server=ws://127.0.0.1:4199/ws&name=Alice&color=%232563eb",
    );

    expect(config).not.toBeNull();
    expect(config?.roomId).toBe("room_123");
    expect(config?.token !== undefined ? Redacted.value(config.token) : "").toBe("secret-token");
    expect(config?.wsUrl).toBe("ws://127.0.0.1:4199/ws");
    expect(config?.name).toBe("Alice");
    expect(config?.color).toBe("#2563eb");
  });

  it("returns null when no room or token/server is in the fragment, and parses team-only links with server", () => {
    expect(parseRoomFragment("")).toBeNull();
    expect(parseRoomFragment("#room=abc")).toBeNull();
    expect(parseRoomFragment("#token=xyz")).toBeNull();

    const teamLink = parseRoomFragment("#room=abc&server=ws://127.0.0.1:4176/ws");
    expect(teamLink?.roomId).toBe("abc");
    expect(teamLink?.token).toBeUndefined();
    expect(teamLink?.httpUrl).toBe("http://127.0.0.1:4176");
  });
});

describe("sample.ts replica round-trip", () => {
  it("preserves fromSheet(sample) identically across designToReplica and replicaToDesign", () => {
    const doc = fromSheet(sample);
    expect(isDesign(doc)).toBe(true);
    const roundTripped = replicaToDesign(designToReplica(doc), doc.activePageId);
    expect(isDesign(roundTripped)).toBe(true);
    expect(canonicalDesignJson(roundTripped)).toBe(canonicalDesignJson(doc));
    expect(roundTripped).toEqual(doc);
  });
});

describe("per-tab Web Lock identity and IndexedDB offline storage", () => {
  it("gives two live tabs distinct identities and lets a reopened tab adopt a closed tab's offline queue", async () => {
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();
    const roomId = RoomId.make("room_multi_tab");

    const tab1 = await openTabStorage(testRoom(roomId), { backend, locks });
    const tab2 = await openTabStorage(testRoom(roomId), { backend, locks });

    // Two concurrent live tabs MUST have distinct clientIds.
    expect(tab1.clientId).not.toBe(tab2.clientId);

    // Tab 1 queues an offline edit while Tab 2 queues a different edit.
    const patch1: SyncPatch = {
      opId: { clientId: tab1.clientId, seq: OperationSeq.make(1) },
      ops: [{ op: "doc.name", value: "Tab 1 Edit" }],
    };

    const patch2: SyncPatch = {
      opId: { clientId: tab2.clientId, seq: OperationSeq.make(1) },
      ops: [{ op: "doc.name", value: "Tab 2 Edit" }],
    };

    await tab1.saveTabQueue(2, [patch1]);
    await tab2.saveTabQueue(2, [patch2]);

    // Neither tab overwrote the other; Tab 1 closes (releasing its lock).
    tab1.release();

    // A newly opened Tab 3 adopts Tab 1's unlocked identity and pending queue without touching live Tab 2!
    const tab3 = await openTabStorage(testRoom(roomId), { backend, locks });
    expect(tab3.clientId).toBe(tab1.clientId);
    expect(tab3.nextOpSeq).toBe(2);
    expect(tab3.pending).toEqual([patch1]);

    tab2.release();
    tab3.release();
  });

  it("keeps live tabs apart when the browser has no Web Locks", async () => {
    vi.stubGlobal("navigator", {});
    const backend = createMemoryCollabStorage();
    const roomId = RoomId.make("room_without_locks");
    const first = await openTabStorage(testRoom(roomId), { backend });
    const second = await openTabStorage(testRoom(roomId), { backend });

    expect(second.clientId).not.toBe(first.clientId);
    first.release();
    second.release();
  });

  it("never serializes the room replica on allocateOpId or enqueueLocalPatch and surfaces storage failures visibly", async () => {
    let failTabs: string | null = null;

    const backend = createMemoryCollabStorage({
      failTabSaves: () => failTabs,
    });

    const locks = createMemoryLockProvider();
    const notices: string[] = [];

    const client = new CollabClient(testRoomConfig("room_quota"), {
      storageBackend: backend,
      lockProvider: locks,
    });

    await client.start({
      onRemoteReplica: () => undefined,
      onPeersSnapshot: () => undefined,
      onPeerUpdate: () => undefined,
      onPeerLeft: () => undefined,
      getInitialPresence: () => ({
        name: "Alice",
        color: "#6346ed",
        kind: "user",
        pageId: session.get().design.activePageId,
        cursor: null,
        selection: [],
      }),
      onNotice: (msg) => notices.push(msg),
    });

    const roomSavesBefore = backend.roomSaveCount();

    // Allocating opIds must NEVER write the room snapshot.
    const op1 = client.allocateOpId();
    const op2 = client.allocateOpId();
    expect(op2.seq).toBe(op1.seq + 1);
    expect(backend.roomSaveCount()).toBe(roomSavesBefore);

    // Enqueueing a local patch writes ONLY the tab queue, never the confirmed room snapshot.
    const ok = client.enqueueLocalPatch({
      opId: op1,
      ops: [{ op: "doc.name", value: "Offline Edit" }],
    });

    expect(ok).toBe(true);
    await Promise.resolve();
    expect(backend.roomSaveCount()).toBe(roomSavesBefore);

    // Inject quota error on tab persistence -> visible storageWarning & notice!
    failTabs = "Browser storage quota exceeded";

    client.enqueueLocalPatch({
      opId: op2,
      ops: [{ op: "doc.name", value: "Quota Exceeded Edit" }],
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.getSnapshot().storageWarning).toContain("Browser storage quota exceeded");
    expect(notices.some((msg) => msg.includes("Browser storage quota exceeded"))).toBe(true);

    client.stop();
  });

  it("never reuses an adopted tab's operation numbers after an edit made during hydration", async () => {
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();
    const config = testRoomConfig("room_early_edit");
    const closed = await openTabStorage(testRoom(config.roomId), { backend, locks });
    await closed.saveTabQueue(5, []);
    closed.release();

    const client = new CollabClient(config, { storageBackend: backend, lockProvider: locks });
    const starting = client.start(quietHandlers());

    const early: SyncPatch = {
      opId: client.allocateOpId(),
      ops: [{ op: "doc.name", value: "Early edit" }],
    };

    expect(client.enqueueLocalPatch(early)).toBe(true);
    await starting;

    const later: SyncPatch = {
      opId: client.allocateOpId(),
      ops: [{ op: "doc.name", value: "Later edit" }],
    };

    expect(client.enqueueLocalPatch(later)).toBe(true);
    expect(later.opId).toEqual({ clientId: closed.clientId, seq: OperationSeq.make(5) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    client.stop();

    const reopened = await openTabStorage(testRoom(config.roomId), { backend, locks });
    expect(reopened.clientId).toBe(closed.clientId);
    expect(reopened.nextOpSeq).toBe(6);
    expect(reopened.pending).toEqual([early, later]);
    reopened.release();
  });

  it("saves an edit made during hydration without waiting for a second edit", async () => {
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();
    const config = testRoomConfig("room_only_early_edit");
    const client = new CollabClient(config, { storageBackend: backend, lockProvider: locks });
    const starting = client.start(quietHandlers());

    const early: SyncPatch = {
      opId: client.allocateOpId(),
      ops: [{ op: "doc.name", value: "Early edit" }],
    };

    client.enqueueLocalPatch(early);
    await starting;
    await new Promise((resolve) => setTimeout(resolve, 10));
    client.stop();

    const reopened = await openTabStorage(testRoom(config.roomId), { backend, locks });
    expect(reopened.pending).toEqual([early]);
    reopened.release();
  });

  it("does not apply a patch that arrives after a missed one", async () => {
    const client = new CollabClient(testRoomConfig("room_gap"), {
      storageBackend: createMemoryCollabStorage(),
      lockProvider: createMemoryLockProvider(),
    });

    const names: string[] = [];

    await client.start({
      ...quietHandlers(),
      onRemoteReplica: (replica) => names.push(replicaToDesign(replica).name),
    });
    client.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.Welcome.make({
          roomId: RoomId.make("room_gap"),
          role: "editor",
          seq: ServerSeq.make(1),
          snapshot: designToReplica(twoFrameDesign()),
          patches: [],
          peers: [],
        }),
      ),
    );
    client.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.PatchAccepted.make({
          confirmed: {
            serverSeq: ServerSeq.make(3),
            patch: {
              opId: { clientId: ClientId.make("other"), seq: OperationSeq.make(1) },
              ops: [{ op: "doc.name", value: "After a gap" }],
            },
          },
        }),
      ),
    );

    expect(client.getSnapshot().lastSeq).toBe(1);
    expect(names).not.toContain("After a gap");
    client.stop();
  });

  it("handles a burst of confirmed edits without redoing all work for each one", async () => {
    const backend = createMemoryCollabStorage();
    const config = testRoomConfig("room_burst");
    const names: string[] = [];

    const client = new CollabClient(config, {
      storageBackend: backend,
      lockProvider: createMemoryLockProvider(),
    });

    await client.start({
      ...quietHandlers(),
      onRemoteReplica: (replica) => names.push(replicaToDesign(replica).name),
    });
    client.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.Welcome.make({
          roomId: config.roomId,
          role: "editor",
          seq: ServerSeq.make(0),
          snapshot: designToReplica(twoFrameDesign()),
          patches: [],
          peers: [],
        }),
      ),
    );

    const patches = Array.from({ length: 200 }, (_, index): SyncPatch => ({
      opId: client.allocateOpId(),
      ops: [{ op: "doc.name", value: "Edit " + String(index + 1) }],
    }));

    for (const patch of patches) client.enqueueLocalPatch(patch);
    const savesBefore = backend.tabSaveCount() + backend.roomSaveCount();
    names.length = 0;

    for (const [index, patch] of patches.entries()) {
      client.receiveServerMessage(
        encodeServerMessage(
          ServerMessage.cases.PatchAccepted.make({
            confirmed: { serverSeq: ServerSeq.make(index + 1), patch },
          }),
        ),
      );
    }

    await vi.waitFor(() => expect(client.getSnapshot().pendingCount).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(client.getSnapshot()).toMatchObject({ pendingCount: 0, lastSeq: 200 });
    expect(names.at(-1)).toBe("Edit 200");
    expect(names.length).toBeLessThan(20);
    expect(backend.tabSaveCount() + backend.roomSaveCount() - savesBefore).toBeLessThan(40);
    client.stop();

    const saved = await backend.loadRoom(testRoom(config.roomId));
    expect(saved?.lastSeq).toBe(200);
  });

  it("keeps every unsynced edit in the backup when several are rejected", async () => {
    const client = new CollabClient(testRoomConfig("room_rejections"), {
      storageBackend: createMemoryCollabStorage(),
      lockProvider: createMemoryLockProvider(),
    });

    await client.start(quietHandlers());
    client.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.Welcome.make({
          roomId: RoomId.make("room_rejections"),
          role: "editor",
          seq: ServerSeq.make(0),
          snapshot: designToReplica(twoFrameDesign()),
          patches: [],
          peers: [],
        }),
      ),
    );

    const patches: SyncPatch[] = [
      { opId: client.allocateOpId(), ops: [{ op: "doc.name", value: "Kept name" }] },
      {
        opId: client.allocateOpId(),
        ops: [{ op: "layer.set", id: LayerId.make("r1"), set: { field: "x", value: 77 } }],
      },
    ];

    for (const patch of patches) client.enqueueLocalPatch(patch);

    for (const { opId } of patches) {
      client.receiveServerMessage(
        encodeServerMessage(
          ServerMessage.cases.PatchRejected.make({ opId, reason: "Unauthorized" }),
        ),
      );
    }

    const backup = client.getSnapshot().unsyncedBackup?.design;
    expect(backup?.name).toBe("Kept name");
    expect(backup?.pages[0]?.layers.find((layer) => layer.id === "r1")?.x).toBe(77);
    client.stop();
  });

  it("keeps refused edits on this computer after the tab closes", async () => {
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();
    const config = testRoomConfig("room_refused");
    const client = new CollabClient(config, { storageBackend: backend, lockProvider: locks });
    await client.start(quietHandlers());
    client.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.Welcome.make({
          roomId: config.roomId,
          role: "editor",
          seq: ServerSeq.make(0),
          snapshot: designToReplica(twoFrameDesign()),
          patches: [],
          peers: [],
        }),
      ),
    );

    const patches = ["One", "Two"].map((value): SyncPatch => ({
      opId: client.allocateOpId(),
      ops: [{ op: "doc.name", value }],
    }));

    for (const patch of patches) client.enqueueLocalPatch(patch);

    for (const { opId } of patches) {
      client.receiveServerMessage(
        encodeServerMessage(
          ServerMessage.cases.PatchRejected.make({ opId, reason: "Unauthorized" }),
        ),
      );
    }

    await client.flushStorage();
    client.stop();

    const reopened = await openTabStorage(testRoom(config.roomId), { backend, locks });
    expect(reopened.pending).toEqual(patches);
    reopened.release();
  });

  it("refuses oversized patches before enqueueing and preserves unsynced edits for download on viewer downgrade", async () => {
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();
    const notices: string[] = [];
    const baseDoc = twoFrameDesign();
    const baseReplica = designToReplica(baseDoc);

    const client = new CollabClient(testRoomConfig("room_limits"), {
      maxPatchBytes: 256,
      storageBackend: backend,
      lockProvider: locks,
    });

    await client.start({
      onRemoteReplica: (_replica, notice) => {
        if (notice !== undefined) notices.push(notice);
      },
      onPeersSnapshot: () => undefined,
      onPeerUpdate: () => undefined,
      onPeerLeft: () => undefined,
      getInitialPresence: () => ({
        name: "Alice",
        color: "#6346ed",
        kind: "user",
        pageId: baseDoc.activePageId,
        cursor: null,
        selection: [],
      }),
      onNotice: (msg) => notices.push(msg),
    });

    // Oversized patch is refused cleanly without entering pending.
    const hugePatch: SyncPatch = {
      opId: client.allocateOpId(),
      ops: [{ op: "doc.name", value: "X".repeat(500) }],
    };

    expect(client.enqueueLocalPatch(hugePatch)).toBe(false);
    expect(client.getSnapshot().pendingCount).toBe(0);
    expect(notices.some((msg) => msg.includes("sync limit"))).toBe(true);

    // Normal-sized offline patch is accepted into pending.
    const smallPatch: SyncPatch = {
      opId: client.allocateOpId(),
      ops: [{ op: "doc.name", value: "My Offline Work" }],
    };

    expect(client.enqueueLocalPatch(smallPatch)).toBe(true);
    expect(client.getSnapshot().pendingCount).toBe(1);

    // Server welcomes this client with role="viewer" -> pending cleared, unsynced backup offered!
    client.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.Welcome.make({
          roomId: RoomId.make("room_limits"),
          role: "viewer",
          seq: ServerSeq.make(0),
          snapshot: baseReplica,
          patches: [],
          peers: [],
        }),
      ),
    );

    const snap = client.getSnapshot();
    expect(snap.role).toBe("viewer");
    expect(snap.pendingCount).toBe(0);
    expect(snap.unsyncedBackup).not.toBeNull();
    expect(snap.unsyncedBackup?.design.name).toBe("My Offline Work");
    expect(snap.unsyncedBackup?.reason).toContain("Download a copy");

    client.stop();
  });
});

describe("standalone snapshot undo vs collaborative register undo and room file-switch guards", () => {
  it("keeps exact document snapshots on standalone undo without normalizing layer order", () => {
    collab.reconfigure(null);
    const bfsDoc = twoFrameDesign();
    session.loadDesktop(bfsDoc);

    const beforeEdit = session.get().design;
    expect(beforeEdit.pages[0].layers.map((l) => l.id)).toEqual(["f1", "f2", "r1", "r2"]);

    session.dispatch({ kind: "change", edits: new Map([[LayerId.make("r1"), { x: 180 }]]) });
    expect(session.get().sheet.layers.find((l) => l.id === "r1")?.x).toBe(180);

    session.undo();
    const afterUndo = session.get().design;
    // Exact snapshot preserved (same object identity and exact BFS layer ordering, no normalizeReplica!).
    expect(afterUndo).toBe(beforeEdit);
    expect(afterUndo.pages[0].layers.map((l) => l.id)).toEqual(["f1", "f2", "r1", "r2"]);

    session.redo();
    expect(session.get().sheet.layers.find((l) => l.id === "r1")?.x).toBe(180);
  });

  it("refuses New, Open, and library file switches inside a collaborative room without discarding room state", async () => {
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();

    collab.reconfigure(testRoomConfig("room_guard"), {
      storageBackend: backend,
      lockProvider: locks,
    });

    const doc = twoFrameDesign();
    session.loadDesktop(doc);

    session.empty();
    expect(session.get().design.name).toBe("BFS Valid");
    expect(session.get().message).toContain("Leave the collaborative room");

    const file = new File([JSON.stringify(doc)], "other.draftroom.json", {
      type: "application/json",
    });

    await session.open(file, () => LayerId.make("fresh"));
    expect(session.get().design.name).toBe("BFS Valid");
    expect(session.get().message).toContain("Leave the collaborative room");

    const problem = session.manageFiles(session.get().directory, session.get().directory);
    expect(problem).toContain("Leave the collaborative room");
    expect(session.get().design.name).toBe("BFS Valid");
  });

  it("reverts only local edits in a collaborative room without undoing a remote collaborator's concurrent changes", () => {
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();

    collab.reconfigure(testRoomConfig("room_undo"), {
      storageBackend: backend,
      lockProvider: locks,
    });

    const frame = newLayer(LayerId.make("f1"), "Frame", { x: 0, y: 0, width: 300, height: 300 });

    const rect = newLayer(
      LayerId.make("r1"),
      "Rectangle",
      { x: 10, y: 20, width: 80, height: 60 },
      frame.id,
    );

    session.loadDesktop({
      version: 2,
      name: "Shared",
      activePageId: session.get().design.activePageId,
      pages: [{ id: session.get().design.activePageId, name: "Canvas", layers: [frame, rect] }],
    });

    // Local user moves r1.x from 10 -> 120
    session.dispatch({ kind: "change", edits: new Map([[rect.id, { x: 120 }]]) });
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.x).toBe(120);

    // Remote collaborator changes r1.fill and adds r2
    const currentDesign = session.get().design;
    const currentReplica = session.get().replica ?? designToReplica(currentDesign);

    const remoteRect = newLayer(
      LayerId.make("r2"),
      "Rectangle",
      { x: 50, y: 50, width: 40, height: 40 },
      frame.id,
    );

    const remoteDesign = withSheet(
      currentDesign,
      apply(
        apply(session.get().sheet, {
          kind: "change",
          edits: new Map([[rect.id, { fill: "#e04f5f" }]]),
        }),
        { kind: "add", layers: [remoteRect] },
      ),
    );

    const remotePatch = diffReplica(currentReplica, remoteDesign, {
      clientId: ClientId.make("remote"),
      seq: OperationSeq.make(1),
    });

    const nextRemoteReplica = applyPatch(currentReplica, remotePatch, ServerSeq.make(1));
    session.applyRemoteReplica(nextRemoteReplica);

    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.fill).toBe("#e04f5f");
    expect(session.get().sheet.layers.find((l) => l.id === remoteRect.id)).toBeDefined();

    // Local user hits Undo: r1.x reverts to 10, while remote's fill and r2 survive!
    session.undo();
    const afterUndo = session.get().sheet.layers;
    expect(afterUndo.find((l) => l.id === rect.id)?.x).toBe(10);
    expect(afterUndo.find((l) => l.id === rect.id)?.fill).toBe("#e04f5f");
    expect(afterUndo.find((l) => l.id === remoteRect.id)).toBeDefined();

    // Local user hits Redo: r1.x returns to 120, remote's edits still survive!
    session.redo();
    const afterRedo = session.get().sheet.layers;
    expect(afterRedo.find((l) => l.id === rect.id)?.x).toBe(120);
    expect(afterRedo.find((l) => l.id === rect.id)?.fill).toBe("#e04f5f");
    expect(afterRedo.find((l) => l.id === remoteRect.id)).toBeDefined();
  });

  it("moves a local document into a room via enterRoom without losing content or undo/redo safety", () => {
    collab.reconfigure(null);

    const frame = newLayer(LayerId.make("f1"), "Frame", { x: 0, y: 0, width: 300, height: 300 });

    const rect = newLayer(
      LayerId.make("r1"),
      "Rectangle",
      { x: 10, y: 20, width: 80, height: 60 },
      frame.id,
    );

    session.loadDesktop(fromSheet({ version: 1, name: "Local Draft", layers: [frame, rect] }));

    // Perform two local edits and undo the second so both `past` and `future` hold local snapshots.
    session.dispatch({ kind: "change", edits: new Map([[rect.id, { x: 110 }]]) });
    session.dispatch({ kind: "change", edits: new Map([[rect.id, { y: 120 }]]) });
    session.undo();
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.x).toBe(110);
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.y).toBe(20);

    // Move tab into collaborative room.
    const backend = createMemoryCollabStorage();
    const locks = createMemoryLockProvider();

    collab.reconfigure(testRoomConfig("room_promoted"), {
      storageBackend: backend,
      lockProvider: locks,
    });

    const initialReplica = session.enterRoom(...uploadedTo("room_promoted"));
    expect(initialReplica.name).toBe("Local Draft");

    // Remote collaborator changes fill concurrently.
    const remoteDesign = withSheet(
      session.get().design,
      apply(session.get().sheet, {
        kind: "change",
        edits: new Map([[rect.id, { fill: "#0f9d7a" }]]),
      }),
    );

    const remotePatch = diffReplica(initialReplica, remoteDesign, {
      clientId: ClientId.make("remote-2"),
      seq: OperationSeq.make(1),
    });

    session.applyRemoteReplica(applyPatch(initialReplica, remotePatch, ServerSeq.make(1)));

    // Redo pre-share edit (y -> 120) preserves remote's fill!
    session.redo();
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.y).toBe(120);
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.fill).toBe("#0f9d7a");

    // Undo twice reverts y -> 20 and x -> 10 while STILL preserving remote's fill!
    session.undo();
    session.undo();
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.x).toBe(10);
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.y).toBe(20);
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.fill).toBe("#0f9d7a");
  });

  it("undoes and redoes fill edits from before the document was shared", () => {
    collab.reconfigure(null);

    const rect = newLayer(LayerId.make("r1"), "Rectangle", { x: 0, y: 0, width: 80, height: 60 });
    const red = { ...rect, fill: "#ff0000" };
    const fills = () => orderedFills(session.get().sheet.layers[0] ?? rect).map((row) => row.fill);

    const change = (patch: Partial<Layer>) =>
      session.dispatch({ kind: "change", edits: new Map([[rect.id, patch]]) });

    session.loadDesktop(fromSheet({ version: 1, name: "Fills", layers: [red] }));

    // Add two fills, move the front one down, recolor it, and take the last edit back.
    change({ fillStack: { above: [paint("#00ff00")], below: [] } });
    change({ fillStack: { above: [paint("#0000ff"), paint("#00ff00")], below: [] } });
    change({ fillStack: { above: [paint("#00ff00"), paint("#0000ff")], below: [] } });
    change({ fillStack: { above: [paint("#00ff00"), paint("#abcdef")], below: [] } });
    session.undo();
    expect(fills()).toEqual(["#00ff00", "#0000ff", "#ff0000"]);

    collab.reconfigure(testRoomConfig("room_fills"), {
      storageBackend: createMemoryCollabStorage(),
      lockProvider: createMemoryLockProvider(),
    });

    const shared = session.enterRoom(...uploadedTo("room_fills"));

    const theirs = diffReplica(
      shared,
      withSheet(
        session.get().design,
        apply(session.get().sheet, {
          kind: "change",
          edits: new Map([
            [rect.id, { fillStack: { above: [paint("#123456"), paint("#0000ff")], below: [] } }],
          ]),
        }),
      ),
      { clientId: ClientId.make("remote-fills"), seq: OperationSeq.make(1) },
    );

    session.applyRemoteReplica(applyPatch(shared, theirs, ServerSeq.make(1)));
    expect(fills()).toEqual(["#123456", "#0000ff", "#ff0000"]);

    session.redo();
    expect(fills()).toEqual(["#123456", "#abcdef", "#ff0000"]);
    session.undo();
    session.undo();
    expect(fills()).toEqual(["#0000ff", "#123456", "#ff0000"]);
    session.undo();
    expect(fills()).toEqual(["#123456", "#ff0000"]);
    session.undo();
    expect(fills()).toEqual(["#ff0000"]);

    for (let count = 0; count < 4; count += 1) session.redo();

    expect(fills()).toEqual(["#123456", "#abcdef", "#ff0000"]);
  });

  describe("when the server closes the connection", () => {
    class FakeSocket extends EventTarget {
      static readonly OPEN = 1;
      static opened: FakeSocket[] = [];
      readonly readyState = 1;

      constructor() {
        super();
        FakeSocket.opened.push(this);
      }

      readonly sent: string[] = [];

      send(message: string): void {
        this.sent.push(message);
      }

      close(): void {}

      closeFromServer(code: number): void {
        const event = Object.assign(new Event("close"), { code });
        this.dispatchEvent(event);
      }

      receive(message: ServerMessage): void {
        this.receiveText(encodeServerMessage(message));
      }

      receiveText(data: string): void {
        this.dispatchEvent(new MessageEvent("message", { data }));
      }
    }

    async function connectClient(
      roomId: string,
      storageBackend: CollabStorageBackend = createMemoryCollabStorage(),
    ) {
      FakeSocket.opened = [];
      vi.stubGlobal("WebSocket", FakeSocket);

      const client = new CollabClient(testRoomConfig(roomId), {
        storageBackend,
        lockProvider: createMemoryLockProvider(),
      });

      await client.start(quietHandlers());
      const socket = FakeSocket.opened[0];

      if (socket === undefined) throw new Error("The client did not connect");
      vi.useFakeTimers();

      return { client, socket };
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    function letIn(socket: FakeSocket, roomId: string, role: "viewer" | "editor") {
      socket.receive(
        ServerMessage.cases.Welcome.make({
          roomId: RoomId.make(roomId),
          role,
          seq: ServerSeq.make(0),
          snapshot: designToReplica(twoFrameDesign()),
          patches: [],
          peers: [],
        }),
      );
    }

    it("asks for the room in full when it does not know the version of its saved copy", async () => {
      const backend = createMemoryCollabStorage();
      const room = testRoom(RoomId.make("room_old_copy"));
      const confirmed = designToReplica(twoFrameDesign());
      await backend.saveRoom({
        ...room,
        lastSeq: ServerSeq.make(1),
        confirmed,
        copyVersion: null,
      });
      const { client, socket } = await connectClient(room.roomId, backend);

      const welcome = {
        roomId: room.roomId,
        role: "editor",
        seq: ServerSeq.make(2),
        patches: [],
        peers: [],
        roomVersion: ROOM_VERSION,
      } as const;

      socket.receive(ServerMessage.cases.Welcome.make({ ...welcome, snapshot: null }));
      await client.flushStorage();
      expect(await backend.loadRoom(room)).toMatchObject({ lastSeq: 1, copyVersion: null });

      expect(FakeSocket.opened).toHaveLength(2);
      const second = FakeSocket.opened[1];
      second?.receive(ServerMessage.cases.Welcome.make({ ...welcome, snapshot: confirmed }));
      await client.flushStorage();
      expect(await backend.loadRoom(room)).toMatchObject({ lastSeq: 2, copyVersion: ROOM_VERSION });
      client.stop();
    });

    for (const [name, roomVersion] of [
      ["of version 6", 6],
      ["that states no version", undefined],
      ["of this version", ROOM_VERSION],
    ] as const)
      it(`tells a server ${name} what a deleted color token leaves`, async () => {
        const roomId = "room_token_" + String(roomVersion);
        const { client, socket } = await connectClient(roomId);
        const ink = ColorTokenId.make("ink");
        const frame = newLayer(LayerId.make("f1"), "Frame", { x: 0, y: 0, width: 30, height: 30 });
        const empty = fromSheet({ version: 1, name: "Links", layers: [] });

        const design: DesignFile = {
          ...empty,
          pages: [{ ...empty.pages[0], layers: [{ ...frame, fill: "#112233", fillToken: ink }] }],
          colorTokens: [{ id: ink, name: "Ink", value: "#ff0000" }],
        };

        socket.receive(
          ServerMessage.cases.Welcome.make({
            roomId: RoomId.make(roomId),
            role: "editor",
            seq: ServerSeq.make(0),
            snapshot: designToReplica(design),
            patches: [],
            peers: [],
            ...(roomVersion !== undefined && { roomVersion: RoomVersion.make(roomVersion) }),
          }),
        );
        await client.flushStorage();

        const opId = client.allocateOpId();
        client.enqueueLocalPatch({
          opId,
          ops: [{ op: "colorToken.alive", id: ink, value: false }],
        });
        await client.flushStorage();
        const pushed = socket.sent.findLast((text) => text.includes("PushPatch")) ?? "";
        expect(pushed).toContain("colorToken.alive");
        expect(pushed.includes('"#ff0000"')).toBe(roomVersion !== ROOM_VERSION);

        // The undo asks this server for the links. An older one is told each of them.
        client.enqueueLocalPatch({
          opId: client.allocateOpId(),
          ops: [{ op: "colorToken.alive", id: ink, value: true, links: true }],
        });
        await client.flushStorage();
        const undone = socket.sent.findLast((text) => text.includes("PushPatch")) ?? "";
        expect(undone).toContain('"value":true');
        expect(undone.includes('"links":true')).toBe(roomVersion === ROOM_VERSION);
        expect(undone.includes('"field":"fillToken"')).toBe(roomVersion !== ROOM_VERSION);
        client.stop();
      });

    it("sends edits that were refused once a link with more rights arrives", async () => {
      const { client, socket } = await connectClient("room_offer");
      letIn(socket, "room_offer", "editor");

      const patches = ["First", "Second"].map((value): SyncPatch => ({
        opId: client.allocateOpId(),
        ops: [{ op: "doc.name", value }],
      }));

      for (const patch of patches) client.enqueueLocalPatch(patch);
      socket.receive(
        ServerMessage.cases.ServerError.make({ code: "LinkRevoked", message: "Revoked." }),
      );
      socket.closeFromServer(4403);
      expect(client.getSnapshot().unsyncedBackup?.design.name).toBe("Second");

      stubRights({ better: "editor" });
      const changed = await client.offerLink({ token: Redacted.make("better") });
      expect(changed?.token === undefined ? null : Redacted.value(changed.token)).toBe("better");
      expect(client.getSnapshot()).toMatchObject({ accessError: null, unsyncedBackup: null });

      const next = FakeSocket.opened[1];

      if (next === undefined) throw new Error("The client did not reconnect");
      next.dispatchEvent(new Event("open"));
      expect(next.sent[0]).toContain('"token":"better"');
      letIn(next, "room_offer", "editor");
      const pushed = next.sent.filter((message) => message.includes("PushPatch"));
      expect(pushed).toHaveLength(2);
      expect(pushed[0]).toContain("First");
      expect(pushed[1]).toContain("Second");
      client.stop();
    });

    it("keeps its access when a link gives no more rights", async () => {
      const { client, socket } = await connectClient("room_offer");
      letIn(socket, "room_offer", "editor");
      const asked = stubRights({ weaker: "viewer", same: "editor" });

      expect(await client.offerLink({ token: Redacted.make("weaker") })).toBeNull();
      expect(await client.offerLink({ token: Redacted.make("same") })).toBeNull();
      expect(await client.offerLink({ token: Redacted.make("made-up") })).toBeNull();
      expect(asked).toEqual(["weaker", "same", "made-up"]);
      expect(await client.offerLink({ token: Redacted.make("test-token-secret") })).toBeNull();
      expect(asked).toHaveLength(3);
      expect(FakeSocket.opened).toHaveLength(1);
      expect(client.getSnapshot().role).toBe("editor");
      client.stop();
    });

    it("asks for a sign-in only when the link's sender is signed in and this app is not", async () => {
      const { client, socket } = await connectClient("room_offer");
      letIn(socket, "room_offer", "viewer");
      expect(client.getSnapshot().needsSignIn).toBe(false);
      await client.offerLink({ fromMember: true });
      expect(client.getSnapshot().needsSignIn).toBe(true);
      socket.receive(ServerMessage.cases.RoleChanged.make({ role: "editor", reason: "Promoted" }));
      expect(client.getSnapshot().needsSignIn).toBe(false);
      client.stop();
    });

    it("stops instead of taking the connection back from a newer tab", async () => {
      const { client, socket } = await connectClient("room_superseded");
      socket.closeFromServer(4000);
      vi.advanceTimersByTime(60_000);

      expect(FakeSocket.opened).toHaveLength(1);
      expect(client.getSnapshot().status).toBe("access-denied");
      expect(client.getSnapshot().accessError?.code).toBe("superseded");
      client.stop();
    });

    it("stops at a message from a newer version instead of missing part of the document", async () => {
      const { client, socket } = await connectClient("room_outdated");
      socket.receiveText('{"_tag":"FromTheFuture"}');
      socket.closeFromServer(1006);
      vi.advanceTimersByTime(60_000);

      expect(FakeSocket.opened).toHaveLength(1);
      expect(client.getSnapshot().status).toBe("access-denied");
      expect(client.getSnapshot().accessError?.code).toBe("outdated");
      client.stop();
    });

    it("keeps trying while the server still holds its dropped connection", async () => {
      const { client, socket } = await connectClient("room_in_use");
      socket.receive(
        ServerMessage.cases.ServerError.make({
          code: "ClientIdInUse",
          message: "Client ID is already in use by another collaborator.",
        }),
      );
      socket.closeFromServer(4409);

      expect(client.getSnapshot().status).toBe("offline");
      expect(client.getSnapshot().accessError).toBeNull();
      vi.advanceTimersByTime(1_000);
      expect(FakeSocket.opened).toHaveLength(2);
      client.stop();
    });
  });

  it("surfaces distinct access errors for invalid, revoked, expired, team-only, and not-found links and preserves unsynced edits", () => {
    const doc = fromSheet(sample);
    const replica = designToReplica(doc);
    const client = new CollabClient(testRoomConfig("room_revoked"));

    // Receive Welcome as editor, queue a local edit, then receive AccessRevoked.
    client.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.Welcome.make({
          roomId: RoomId.make("room_revoked"),
          role: "editor",
          seq: ServerSeq.make(1),
          snapshot: replica,
          patches: [],
          peers: [],
        }),
      ),
    );

    const localPatch: SyncPatch = {
      opId: client.allocateOpId(),
      ops: [{ op: "doc.name", value: "Unsynced Before Revoke" }],
    };

    client.enqueueLocalPatch(localPatch);

    client.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.ServerError.make({
          code: "LinkRevoked",
          message: "This share link has been revoked.",
        }),
      ),
    );

    const snap = client.getSnapshot();
    expect(snap.status).toBe("access-denied");
    expect(snap.accessError?.code).toBe("revoked");
    expect(snap.accessError?.title).toBe("Access revoked");
    expect(snap.unsyncedBackup?.design.name).toBe("Unsynced Before Revoke");

    // Expired link
    const expiredClient = new CollabClient(testRoomConfig("room_expired"));

    expiredClient.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.ServerError.make({
          code: "LinkExpired",
          message: "This share link has expired.",
        }),
      ),
    );

    expect(expiredClient.getSnapshot().accessError?.code).toBe("expired");
    expect(expiredClient.getSnapshot().accessError?.title).toBe("Link expired");

    // Not found room
    const missingClient = new CollabClient(testRoomConfig("room_missing"));

    missingClient.receiveServerMessage(
      encodeServerMessage(
        ServerMessage.cases.ServerError.make({
          code: "RoomNotFound",
          message: "This document room was not found.",
        }),
      ),
    );

    expect(missingClient.getSnapshot().accessError?.code).toBe("not_found");
    expect(missingClient.getSnapshot().accessError?.title).toBe("Document not found");
  });

  it("builds clean web share links without desktop keys and parses links without location.hash", () => {
    const fakeDesktopKey = "11111111-2222-4333-8444-555555555555";
    expect(parseRoomFragment("#" + fakeDesktopKey)).toBeNull();

    const shareUrl = buildShareLink({
      webBaseUrl: "http://127.0.0.1:4175/#" + fakeDesktopKey,
      roomId: RoomId.make("room_clean"),
      wsUrl: "ws://127.0.0.1:4176/ws",
      shareToken: Redacted.make("pub-share-token"),
    });

    expect(shareUrl).not.toContain(fakeDesktopKey);
    expect(shareUrl).not.toContain("?token=");

    const parsed = parseRoomLink(shareUrl);
    expect(parsed?.roomId).toBe("room_clean");
    expect(parsed?.httpUrl).toBe("http://127.0.0.1:4176");
    expect(parsed?.token !== undefined ? Redacted.value(parsed.token) : null).toBe(
      "pub-share-token",
    );

    const inviteHash = "#invite=one-time-tok&server=ws://127.0.0.1:4176/ws&room=room_clean";
    expect(parseRoomFragment(inviteHash)).toBeNull();
    const invite = parseInviteFragment(inviteHash);

    expect(invite?.roomId).toBe("room_clean");
    expect(invite !== null ? Redacted.value(invite.inviteToken) : null).toBe("one-time-tok");
  });

  it("marks guests as guests in presence labels regardless of chosen name", () => {
    expect(formatPeerLabel({ name: "Alice Admin", isGuest: true })).toBe("Alice Admin (Guest)");
    expect(formatPeerLabel({ name: "Guest", isGuest: true })).toBe("Guest");
    expect(formatPeerLabel({ name: "Visitor (Guest)", isGuest: true })).toBe("Visitor (Guest)");
    expect(formatPeerLabel({ name: "Alice Admin" })).toBe("Alice Admin");
    expect(formatPeerLabel({ name: "Bob Editor", isGuest: false })).toBe("Bob Editor");
  });

  it("refuses sending credentials over non-loopback http: or ws: servers", async () => {
    expect(isAllowedServerTransport("https://collab.example.test")).toBe(true);
    expect(isAllowedServerTransport("wss://collab.example.test/ws")).toBe(true);
    expect(isAllowedServerTransport("http://127.0.0.1:4176")).toBe(true);
    expect(isAllowedServerTransport("http://localhost:4176")).toBe(true);
    expect(isAllowedServerTransport("ws://[::1]:4176/ws")).toBe(true);
    expect(isAllowedServerTransport("http://collab.example.test")).toBe(false);
    expect(isAllowedServerTransport("ws://collab.example.test/ws")).toBe(false);

    const validated = validateServerUrl("http://collab.example.test");
    expect(validated.ok).toBe(false);

    if (!validated.ok) {
      expect(validated.reason).toBe("insecure");
      expect(validated.message).toContain("https://");
    }

    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchSpy);

    try {
      const createResult = await createSharedRoom({
        httpUrl: "http://collab.example.test",
        design: twoFrameDesign(),
        teamName: "Team",
        ownerName: "Alice",
        ownerEmail: "alice@example.test",
        linkAccess: "team",
        authToken: Redacted.make("secret-admin-token"),
      });

      expect(createResult.ok).toBe(false);

      if (!createResult.ok) {
        expect(createResult.error.code).toBe("InsecureTransport");
        expect(createResult.error.message).toContain("https://");
      }

      const inspectResult = await inspectInvitation({
        httpUrl: "http://192.168.1.50:4176",
        inviteToken: Redacted.make("secret-invite-token"),
      });

      expect(inspectResult.ok).toBe(false);

      if (!inspectResult.ok) {
        expect(inspectResult.error.code).toBe("InsecureTransport");
      }

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }

    const wsCtorSpy = vi.fn();

    function MockWebSocket(url: string): void {
      wsCtorSpy(url);
    }

    vi.stubGlobal("WebSocket", MockWebSocket);

    try {
      const client = new CollabClient(
        {
          ...testRoomConfig("room_insecure_ws"),
          wsUrl: "ws://collab.example.test/ws",
          httpUrl: "http://collab.example.test",
        },
        {
          storageBackend: createMemoryCollabStorage(),
          lockProvider: createMemoryLockProvider(),
        },
      );

      await client.start(quietHandlers());
      expect(wsCtorSpy).not.toHaveBeenCalled();
      expect(client.getSnapshot().status).toBe("access-denied");
      expect(client.getSnapshot().accessError?.message).toContain("wss://");
      client.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ignores room fragments when running inside a desktop tab so collaboration and desktop storage stay isolated", () => {
    const hash = "#room=room_iso_1&token=secret-token&server=ws://127.0.0.1:41999/ws";
    const browserConfig = resolveInitialRoomConfig(hash, false);
    expect(browserConfig?.roomId).toBe("room_iso_1");

    expect(resolveInitialRoomConfig(hash, true)).toBeNull();
  });

  it("keeps each tab's explicit member session token isolated when another tab signs in on the same origin", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    });

    try {
      const origin = "http://127.0.0.1:41999";

      // Simulate Bob signing in later and overwriting the origin-wide session in localStorage.
      storage.set(
        "draftroom.collab.sessions.v1",
        JSON.stringify({
          [origin]: {
            sessionToken: "bob-session-token",
            memberId: "mem_bob",
            principalId: "member:mem_bob",
            email: "bob@example.test",
            displayName: "Bob",
            role: "editor",
            teamId: "team_1",
          },
        }),
      );

      const aliceClient = new CollabClient({
        ...testRoomConfig("room_multi_identity"),
        token: Redacted.make("alice-session-token"),
        tokenKind: "member",
      });

      const resolvedAlice = aliceClient.resolveAuthTokens();

      if (resolvedAlice.token === undefined) throw new Error("Expected Alice token");
      expect(Redacted.value(resolvedAlice.token)).toBe("alice-session-token");

      // A tab without an explicit member token still uses the stored origin-wide member session.
      const teamLinkClient = new CollabClient({
        ...testRoomConfig("room_multi_identity"),
        token: Redacted.make("public-share-token"),
        tokenKind: "share",
      });

      const resolvedTeamLink = teamLinkClient.resolveAuthTokens();

      if (resolvedTeamLink.token === undefined || resolvedTeamLink.shareToken === undefined) {
        throw new Error("Expected both session and share tokens");
      }

      expect(Redacted.value(resolvedTeamLink.token)).toBe("bob-session-token");
      expect(Redacted.value(resolvedTeamLink.shareToken)).toBe("public-share-token");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
