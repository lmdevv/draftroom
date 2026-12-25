import { afterEach, assert, describe, it } from "vitest";
import { Effect, Option, Predicate, Redacted, Schema } from "effect";
import { WebSocket } from "ws";
import {
  apply,
  applyPatch,
  canonicalDesignJson,
  ClientId,
  ClientMessage,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  RoomId,
  ServerMessage,
  ServerSeq,
  withSheet,
  type ConfirmedPatch,
  type DesignFile,
  type OpId,
  type PageId,
  type PresencePayload,
  type Replica,
  type SyncPatch,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "./server.ts";
import { createTempDb } from "./temp-db.ts";

const encodeClientMessage = Schema.encodeSync(Schema.fromJsonString(ClientMessage));

const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const CreatedRoomResponse = Schema.Struct({
  roomId: RoomId,
  editorToken: Schema.NonEmptyString,
  viewerToken: Schema.NonEmptyString,
});

const decodeCreatedRoom = Schema.decodeUnknownSync(CreatedRoomResponse);

function starterDesign(): DesignFile {
  const frame = newLayer(LayerId.make("frame-1"), "Frame", { x: 0, y: 0, width: 400, height: 300 });

  const rect = newLayer(
    LayerId.make("rect-1"),
    "Rectangle",
    { x: 20, y: 30, width: 100, height: 80 },
    frame.id,
  );

  return fromSheet({ version: 1, name: "Collab Doc", layers: [frame, rect] });
}

function makePresence(name: string, pageId: PageId, cursor = { x: 10, y: 20 }): PresencePayload {
  return {
    name,
    color: "#6346ed",
    kind: "user",
    pageId,
    cursor,
    selection: [],
  };
}

class TestSocket {
  readonly ws: WebSocket;
  private readonly inbox: ServerMessage[] = [];
  private readonly waiters: ((msg: ServerMessage) => void)[] = [];

  constructor(url: string, headers: Readonly<Record<string, string>> = {}) {
    this.ws = new WebSocket(url, { headers: { ...headers } });

    this.ws.on("message", (raw) => {
      if (!Buffer.isBuffer(raw)) return;
      const parsed = decodeServerMessage(raw.toString("utf8"));

      if (Option.isNone(parsed)) return;
      const waiter = this.waiters.shift();

      if (waiter !== undefined) waiter(parsed.value);
      else this.inbox.push(parsed.value);
    });
  }

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) {
        resolve();

        return;
      }

      this.ws.once("open", () => resolve());
      this.ws.once("error", (err) => reject(err));
    });
  }

  send(msg: ClientMessage): void {
    this.ws.send(encodeClientMessage(msg));
  }

  next(timeoutMs = 3000): Promise<ServerMessage> {
    const queued = this.inbox.shift();

    if (queued !== undefined) return Promise.resolve(queued);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(onMessage);

        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error("Timed out waiting for server message"));
      }, timeoutMs);

      const onMessage = (msg: ServerMessage) => {
        clearTimeout(timer);
        resolve(msg);
      };

      this.waiters.push(onMessage);
    });
  }

  nextWhere<T extends ServerMessage>(
    predicate: (msg: ServerMessage) => msg is T,
    label: string,
    deadline: number = Date.now() + 3000,
  ): Promise<T> {
    const remaining = deadline - Date.now();

    if (remaining <= 0) return Promise.reject(new Error("Timed out waiting for " + label));

    return this.next(remaining).then((msg) =>
      predicate(msg) ? msg : this.nextWhere(predicate, label, deadline),
    );
  }

  nextWelcome() {
    return this.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Welcome",
    );
  }

  nextAccepted() {
    return this.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PatchAccepted" }> =>
        Predicate.isTagged(msg, "PatchAccepted"),
      "PatchAccepted",
    );
  }

  nextRejected() {
    return this.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PatchRejected" }> =>
        Predicate.isTagged(msg, "PatchRejected"),
      "PatchRejected",
    );
  }

  nextPresence() {
    return this.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PresenceBroadcast" }> =>
        Predicate.isTagged(msg, "PresenceBroadcast"),
      "PresenceBroadcast",
    );
  }

  nextPeerLeft() {
    return this.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PeerLeft" }> =>
        Predicate.isTagged(msg, "PeerLeft"),
      "PeerLeft",
    );
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.ws.readyState === WebSocket.CLOSED) {
        resolve();

        return;
      }

      this.ws.once("close", () => resolve());
      this.ws.close();
    });
  }
}

function makeOpId(client: string, seq: number): OpId {
  return { clientId: ClientId.make(client), seq: OperationSeq.make(seq) };
}

function applyConfirmed(base: Replica, patches: readonly ConfirmedPatch[]): Replica {
  let state = base;

  for (const item of patches) state = applyPatch(state, item.patch, item.serverSeq);

  return state;
}

describe("Draftroom collaboration server", () => {
  const cleanups: (() => Promise<void>)[] = [];
  const servers: CollabServer[] = [];
  const sockets: TestSocket[] = [];

  async function tempDb(): Promise<string> {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);

    return tmp.dbPath;
  }

  async function spawn(options: Parameters<typeof startCollabServer>[0]): Promise<CollabServer> {
    const srv = await startCollabServer({ host: "127.0.0.1", port: 0, ...options });
    servers.push(srv);

    return srv;
  }

  function connect(url: string, headers: Readonly<Record<string, string>> = {}): TestSocket {
    const client = new TestSocket(url, { Origin: "http://127.0.0.1:4175", ...headers });
    sockets.push(client);

    return client;
  }

  afterEach(async () => {
    await Promise.all(sockets.splice(0).map((sock) => sock.close()));
    await Promise.all(servers.splice(0).map((srv) => srv.close()));
    await Promise.all(cleanups.splice(0).map((fn) => fn()));
  });

  it("converges concurrent edits over real sockets and enforces viewer read-only access", async () => {
    const dbPath = await tempDb();
    const server = await spawn({ dbPath });
    const initial = starterDesign();
    const room = await server.createRoom({ design: initial });
    const pageId = initial.pages[0].id;

    const alice = connect(server.wsUrl);
    const bob = connect(server.wsUrl);

    const viewer = connect(server.wsUrl, {
      Authorization: "Bearer " + Redacted.value(room.viewerToken),
    });

    await Promise.all([alice.open(), bob.open(), viewer.open()]);

    alice.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("alice"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice", pageId),
      }),
    );

    const welcomeA = await alice.nextWelcome();
    assert.strictEqual(welcomeA.role, "editor");
    assert.isNotNull(welcomeA.snapshot);

    bob.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("bob"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Bob", pageId),
      }),
    );

    const welcomeB = await bob.nextWelcome();
    assert.strictEqual(welcomeB.peers.length, 1);

    // Viewer joins using Authorization header without a Join.token field.
    viewer.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("viewer"),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Viewer", pageId),
      }),
    );

    const welcomeV = await viewer.nextWelcome();
    assert.strictEqual(welcomeV.role, "viewer");

    const baseReplica = welcomeA.snapshot;
    const rectId = LayerId.make("rect-1");

    // Alice changes rect-1 x; Bob concurrently changes rect-1 fill.
    const patchAlice = diffReplica(
      baseReplica,
      withSheet(
        initial,
        apply(
          { version: 1, name: initial.name, layers: initial.pages[0].layers },
          { kind: "change", edits: new Map([[rectId, { x: 180 }]]) },
        ),
      ),
      makeOpId("alice", 1),
    );

    const patchBob = diffReplica(
      baseReplica,
      withSheet(
        initial,
        apply(
          { version: 1, name: initial.name, layers: initial.pages[0].layers },
          { kind: "change", edits: new Map([[rectId, { fill: "#2a9d8f" }]]) },
        ),
      ),
      makeOpId("bob", 1),
    );

    alice.send(ClientMessage.cases.PushPatch.make({ patch: patchAlice }));
    bob.send(ClientMessage.cases.PushPatch.make({ patch: patchBob }));

    const a1 = await alice.nextAccepted();
    const a2 = await alice.nextAccepted();
    const b1 = await bob.nextAccepted();
    const b2 = await bob.nextAccepted();
    const v1 = await viewer.nextAccepted();
    const v2 = await viewer.nextAccepted();

    const aliceFinal = normalizeReplica(applyConfirmed(baseReplica, [a1.confirmed, a2.confirmed]));

    const bobFinal = normalizeReplica(applyConfirmed(baseReplica, [b1.confirmed, b2.confirmed]));

    const viewerFinal = normalizeReplica(applyConfirmed(baseReplica, [v1.confirmed, v2.confirmed]));

    assert.isTrue(isDesign(aliceFinal));
    assert.strictEqual(canonicalDesignJson(aliceFinal), canonicalDesignJson(bobFinal));
    assert.strictEqual(canonicalDesignJson(aliceFinal), canonicalDesignJson(viewerFinal));

    const rect = aliceFinal.pages[0].layers.find((l) => l.id === rectId);
    assert.strictEqual(rect?.x, 180);
    assert.strictEqual(rect?.fill, "#2a9d8f");

    // Viewer attempts a mutation -> rejected with Unauthorized.
    const viewerPatch: SyncPatch = {
      opId: makeOpId("viewer", 1),
      ops: [{ op: "doc.name", value: "Hacked" }],
    };

    viewer.send(ClientMessage.cases.PushPatch.make({ patch: viewerPatch }));
    const rejected = await viewer.nextRejected();
    assert.strictEqual(rejected.reason, "Unauthorized");
    assert.deepEqual(rejected.opId, viewerPatch.opId);

    // Invalid patch targeting unknown layer -> rejected with InvalidPatch.
    const badPatch: SyncPatch = {
      opId: makeOpId("alice", 2),
      ops: [{ op: "layer.set", id: LayerId.make("missing-layer"), set: { field: "x", value: 10 } }],
    };

    alice.send(ClientMessage.cases.PushPatch.make({ patch: badPatch }));
    const badRejected = await alice.nextRejected();
    assert.strictEqual(badRejected.reason, "InvalidPatch");
  });

  it("persists compacted snapshots and op deduplication across real SQLite server restarts", async () => {
    const dbPath = await tempDb();
    let server = await spawn({ dbPath, compactionThreshold: 3 });
    const initial = starterDesign();
    const room = await server.createRoom({ design: initial });
    const pageId = initial.pages[0].id;

    const alice = connect(server.wsUrl);
    await alice.open();

    alice.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("alice"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice", pageId),
      }),
    );

    const welcome = await alice.nextWelcome();
    assert.isNotNull(welcome.snapshot);

    // Send 5 patches so compaction runs at seq 3 and leaves 2 uncompacted patches (4, 5).
    const firstPatch: SyncPatch = {
      opId: makeOpId("alice", 1),
      ops: [{ op: "doc.name", value: "Rev 1" }],
    };

    const batch: SyncPatch[] = [
      firstPatch,
      { opId: makeOpId("alice", 2), ops: [{ op: "doc.name", value: "Rev 2" }] },
      { opId: makeOpId("alice", 3), ops: [{ op: "doc.name", value: "Rev 3" }] },
      { opId: makeOpId("alice", 4), ops: [{ op: "doc.name", value: "Rev 4" }] },
      { opId: makeOpId("alice", 5), ops: [{ op: "doc.name", value: "Rev 5" }] },
    ];

    for (const patch of batch) alice.send(ClientMessage.cases.PushPatch.make({ patch }));

    const acks = await Promise.all([
      alice.nextAccepted(),
      alice.nextAccepted(),
      alice.nextAccepted(),
      alice.nextAccepted(),
      alice.nextAccepted(),
    ]);

    assert.deepEqual(
      acks.map((a) => a.confirmed.serverSeq),
      [1, 2, 3, 4, 5],
    );

    // Resend opId (alice, 1) AFTER compaction -> must be a no-op returning original seq 1!
    alice.send(ClientMessage.cases.PushPatch.make({ patch: firstPatch }));
    const dedup = await alice.nextAccepted();
    assert.strictEqual(dedup.confirmed.serverSeq, 1);

    // Close server completely and restart against the same SQLite file on disk.
    await alice.close();
    await server.close();
    servers.pop();

    server = await spawn({ dbPath, compactionThreshold: 3 });

    const bob = connect(server.wsUrl);
    await bob.open();

    bob.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("bob"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Bob", pageId),
      }),
    );

    const bobWelcome = await bob.nextWelcome();
    assert.strictEqual(bobWelcome.seq, 5);
    assert.isNotNull(bobWelcome.snapshot);
    assert.strictEqual(bobWelcome.patches.length, 2);

    const rebuilt = normalizeReplica(applyConfirmed(bobWelcome.snapshot, bobWelcome.patches));
    assert.strictEqual(rebuilt.name, "Rev 5");

    // Joining from seq 5 needs neither snapshot nor patches.
    const carol = connect(server.wsUrl);
    await carol.open();

    carol.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("carol"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(5),
        presence: makePresence("Carol", pageId),
      }),
    );

    const carolWelcome = await carol.nextWelcome();
    assert.strictEqual(carolWelcome.seq, 5);
    assert.isNull(carolWelcome.snapshot);
    assert.strictEqual(carolWelcome.patches.length, 0);
  });

  it("survives a crash between SQLite commit and broadcast without losing or duplicating ops", async () => {
    const dbPath = await tempDb();
    let droppedSocket: TestSocket | null = null;

    let server = await spawn({
      dbPath,
      onAfterCommitBeforeBroadcast: () => {
        // Simulate server process crash after SQLite COMMIT but before WS broadcast!
        droppedSocket?.ws.terminate();
      },
    });

    const initial = starterDesign();
    const room = await server.createRoom({ design: initial });
    const pageId = initial.pages[0].id;

    const alice = connect(server.wsUrl);
    droppedSocket = alice;
    await alice.open();

    alice.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("alice"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice", pageId),
      }),
    );

    await alice.nextWelcome();

    const crashPatch: SyncPatch = {
      opId: makeOpId("alice", 1),
      ops: [{ op: "doc.name", value: "Committed Before Crash" }],
    };

    const closed = new Promise<void>((resolve) => alice.ws.once("close", () => resolve()));
    alice.send(ClientMessage.cases.PushPatch.make({ patch: crashPatch }));
    await closed;

    await server.close();
    servers.pop();

    // Restart clean server on the same SQLite file.
    server = await spawn({ dbPath });
    const aliceReconnected = connect(server.wsUrl);
    await aliceReconnected.open();

    aliceReconnected.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("alice"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice", pageId),
      }),
    );

    const welcome = await aliceReconnected.nextWelcome();
    assert.strictEqual(welcome.seq, 1);
    assert.isNotNull(welcome.snapshot);
    const recovered = normalizeReplica(applyConfirmed(welcome.snapshot, welcome.patches));
    assert.strictEqual(recovered.name, "Committed Before Crash");

    // Client resends the same opId it never saw acknowledged -> deduplicated at seq 1!
    aliceReconnected.send(ClientMessage.cases.PushPatch.make({ patch: crashPatch }));
    const dedup = await aliceReconnected.nextAccepted();
    assert.strictEqual(dedup.confirmed.serverSeq, 1);

    const finalReplica = await Effect.runPromise(server.store.currentReplica(room.roomId));
    assert.strictEqual(normalizeReplica(finalReplica).name, "Committed Before Crash");
  });

  it("enforces Origin checks, rate limits, and prompt disconnect / agent presence cleanup", async () => {
    const dbPath = await tempDb();

    const server = await spawn({
      dbPath,
      maxPatchesPerSecond: 2,
      heartbeatIntervalMs: 50,
      peerTimeoutMs: 150,
    });

    const initial = starterDesign();
    const room = await server.createRoom({ design: initial });
    const pageId = initial.pages[0].id;

    // Disallowed Origin must be rejected on HTTP upgrade.
    const badOrigin = new WebSocket(server.wsUrl, {
      headers: { Origin: "https://evil.example" },
    });

    const upgradeFailed = await new Promise<boolean>((resolve) => {
      badOrigin.once("unexpected-response", (_req, res) => resolve(res.statusCode === 403));
      badOrigin.once("error", () => resolve(true));
      badOrigin.once("open", () => resolve(false));
    });

    assert.isTrue(upgradeFailed);
    badOrigin.terminate();

    // Presence + MCP agent presence + immediate disconnect cleanup.
    const alice = connect(server.wsUrl);
    const bob = connect(server.wsUrl);
    await Promise.all([alice.open(), bob.open()]);

    alice.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("alice"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice", pageId),
      }),
    );

    await alice.nextWelcome();

    bob.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("bob"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Bob", pageId),
      }),
    );

    await bob.nextWelcome();
    const bobJoined = await alice.nextPresence();
    assert.strictEqual(bobJoined.peer.clientId, "bob");

    // Bob attaches an MCP agent to presence.
    const agentId = ClientId.make("bob-mcp");

    bob.send(
      ClientMessage.cases.AgentPresence.make({
        agentId,
        presence: {
          name: "Claude Code",
          color: "#10b981",
          kind: "mcp",
          pageId,
          cursor: null,
          selection: [LayerId.make("frame-1")],
        },
      }),
    );

    const agentSeen = await alice.nextPresence();
    assert.strictEqual(agentSeen.peer.clientId, agentId);
    assert.strictEqual(agentSeen.peer.kind, "mcp");

    // Closing Bob promptly removes BOTH Bob and Bob's attached MCP agent!
    await bob.close();
    const left1 = await alice.nextPeerLeft();
    const left2 = await alice.nextPeerLeft();
    assert.deepEqual(new Set([left1.clientId, left2.clientId]), new Set(["bob", "bob-mcp"]));

    // Rate limit test: 3 patches immediately when limit is 2/sec -> 3rd gets RateLimited.
    for (let i = 1; i <= 3; i++) {
      alice.send(
        ClientMessage.cases.PushPatch.make({
          patch: {
            opId: makeOpId("alice", i),
            ops: [{ op: "doc.name", value: "Burst " + String(i) }],
          },
        }),
      );
    }

    const r1 = await alice.nextAccepted();
    const r2 = await alice.nextAccepted();
    const r3 = await alice.nextRejected();
    assert.strictEqual(r1.confirmed.serverSeq, 1);
    assert.strictEqual(r2.confirmed.serverSeq, 2);
    assert.strictEqual(r3.reason, "RateLimited");

    // HTTP POST /api/rooms creates a new room with editor & viewer tokens.
    const resp = await fetch(server.url + "/api/rooms", {
      method: "POST",
      headers: { Origin: "http://127.0.0.1:4175", "Content-Type": "application/json" },
      body: JSON.stringify({ design: initial }),
    });

    assert.strictEqual(resp.status, 201);

    const created = decodeCreatedRoom(await resp.json());
    assert.isTrue(created.editorToken.length >= 32);
    assert.isTrue(created.viewerToken.length >= 32);

    assert.isNotNull(designToReplica(initial));
  });
});
