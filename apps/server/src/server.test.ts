import { createConnection } from "node:net";
import { afterEach, assert, describe, it } from "vitest";
import { Effect, Option, Predicate, Redacted, Scheduler, Schema } from "effect";
import { WebSocket } from "ws";
import {
  apply,
  applyPatch,
  canonicalDesignJson,
  changeComponent,
  ClientId,
  ClientMessage,
  designToReplica,
  diffReplica,
  FillId,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  OrderKey,
  RoomId,
  ServerMessage,
  ServerSeq,
  withSheet,
  type ConfirmedPatch,
  type DesignFile,
  type OpId,
  type PageId,
  type PatchOp,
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
  teamId: Schema.NonEmptyString,
  linkAccess: Schema.Literals(["team", "anyone"]),
  shareLink: Schema.Struct({
    linkId: Schema.NonEmptyString,
    token: Schema.NonEmptyString,
    createdAt: Schema.Int,
    expiresAt: Schema.NullOr(Schema.Int),
  }),
  sessionToken: Schema.optionalKey(Schema.NonEmptyString),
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

  it("answers malformed request targets without stopping", async () => {
    const server = await spawn({ dbPath: await tempDb() });

    const statusLine = (extraHeaders: string) =>
      new Promise<string>((resolve, reject) => {
        const socket = createConnection(server.port, "127.0.0.1", () => {
          socket.write("GET // HTTP/1.1\r\nHost: 127.0.0.1\r\n" + extraHeaders + "\r\n");
        });

        socket.once("data", (chunk) => {
          resolve(chunk.toString("utf8").split("\r\n")[0] ?? "");
          socket.destroy();
        });
        socket.once("error", reject);
      });

    assert.strictEqual(await statusLine("Connection: close\r\n"), "HTTP/1.1 400 Bad Request");
    assert.strictEqual(
      await statusLine(
        "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n" +
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n",
      ),
      "HTTP/1.1 404 Not Found",
    );
    assert.strictEqual((await fetch(server.url + "/health")).status, 200);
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

    // Invalid patches targeting an unknown layer -> rejected with InvalidPatch.
    const id = LayerId.make("missing-layer");
    const fill = FillId.make("base");
    const order = OrderKey.make("V");

    const badOps: readonly PatchOp[] = [
      { op: "layer.set", id, set: { field: "x", value: 10 } },
      { op: "layer.link", id, link: { field: "tokenBindings", property: "radius", value: null } },
      { op: "layer.fill.add", id, fill, order, paint: { fill: "#ff0000" } },
      { op: "layer.fill.remove", id, fill },
      { op: "layer.fill.restore", id, fill },
      { op: "layer.fill.order", id, fill, value: order },
      { op: "layer.fill.set", id, fill, write: { field: "fill", value: "#ff0000" } },
      {
        op: "layer.fill.replace",
        id,
        list: null,
        primary: fill,
        rows: [{ id: fill, order, paint: { fill: "#ff0000" } }],
      },
      { op: "layer.style.set", id, property: "cursor", value: "pointer" },
      { op: "layer.style.off", id, property: "cursor", value: true },
    ];

    const badPatches = badOps.map((op, index): SyncPatch => {
      return { opId: makeOpId("alice", index + 2), ops: [op] };
    });

    for (const patch of badPatches) alice.send(ClientMessage.cases.PushPatch.make({ patch }));
    const badRejected = await Promise.all(badPatches.map(() => alice.nextRejected()));

    assert.deepEqual(
      badRejected.map(({ reason, opId }) => ({ reason, opId })),
      badPatches.map(({ opId }) => ({ reason: "InvalidPatch", opId })),
    );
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

    // Back-pressure test: 3 patches immediately when limit is 2/sec -> all 3 accepted in order without dropping!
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
    const r3 = await alice.nextAccepted();
    assert.strictEqual(r1.confirmed.serverSeq, 1);
    assert.strictEqual(r2.confirmed.serverSeq, 2);
    assert.strictEqual(r3.confirmed.serverSeq, 3);

    // HTTP POST /api/rooms requires server admin credentials and creates a shared room.
    const unauthResp = await fetch(server.url + "/api/rooms", {
      method: "POST",
      headers: { Origin: "http://127.0.0.1:4175", "Content-Type": "application/json" },
      body: JSON.stringify({ design: initial }),
    });

    assert.strictEqual(unauthResp.status, 401);
    assert.isNotNull(server.adminToken);

    const resp = await fetch(server.url + "/api/rooms", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + Redacted.value(server.adminToken),
      },
      body: JSON.stringify({ design: initial }),
    });

    assert.strictEqual(resp.status, 201);

    const created = decodeCreatedRoom(await resp.json());
    assert.isTrue(created.shareLink.token.length >= 32);
    assert.isTrue((created.sessionToken ?? "").length >= 32);

    assert.isNotNull(designToReplica(initial));
  });

  it("rejects a different patch submitted under an already-committed OpId", async () => {
    const dbPath = await tempDb();
    const server = await spawn({ dbPath });
    const initial = starterDesign();
    const room = await server.createRoom({ design: initial });
    const pageId = initial.pages[0].id;

    const alice = connect(server.wsUrl);
    await alice.open();

    alice.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("shared-client"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice", pageId),
      }),
    );

    await alice.nextWelcome();

    const opId = makeOpId("shared-client", 1);

    const firstPatch: SyncPatch = {
      opId,
      ops: [{ op: "layer.set", id: LayerId.make("rect-1"), set: { field: "x", value: 111 } }],
    };

    const conflictingPatch: SyncPatch = {
      opId,
      ops: [{ op: "layer.set", id: LayerId.make("rect-1"), set: { field: "x", value: 222 } }],
    };

    alice.send(ClientMessage.cases.PushPatch.make({ patch: firstPatch }));
    const ack1 = await alice.nextAccepted();
    assert.strictEqual(ack1.confirmed.serverSeq, 1);

    // Exact retry of firstPatch is still idempotent.
    alice.send(ClientMessage.cases.PushPatch.make({ patch: firstPatch }));
    const retryAck = await alice.nextAccepted();
    assert.strictEqual(retryAck.confirmed.serverSeq, 1);

    // Different patch under the same OpId must be REJECTED, never accepted as deduplicated!
    alice.send(ClientMessage.cases.PushPatch.make({ patch: conflictingPatch }));
    const rejected = await alice.nextRejected();
    assert.strictEqual(rejected.reason, "InvalidPatch");
    assert.deepEqual(rejected.opId, opId);

    const finalReplica = await Effect.runPromise(server.store.currentReplica(room.roomId));
    const rect = normalizeReplica(finalReplica).pages[0].layers.find((l) => l.id === "rect-1");
    assert.strictEqual(rect?.x, 111);
  });

  it("sends a full snapshot to a client that is ahead of a restored server", async () => {
    const server = await spawn({ dbPath: await tempDb() });
    const initial = starterDesign();
    const room = await server.createRoom({ design: initial });
    const alice = connect(server.wsUrl);
    await alice.open();

    alice.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("ahead"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(100),
        presence: makePresence("Alice", initial.pages[0].id),
      }),
    );

    const welcome = await alice.nextWelcome();
    assert.strictEqual(welcome.seq, 0);
    assert.isNotNull(welcome.snapshot);
  });

  it("does not keep a second copy of each patch for deduplication", async () => {
    const server = await spawn({ dbPath: await tempDb(), compactionThreshold: 1 });
    const room = await server.createRoom({ design: starterDesign() });

    const patch: SyncPatch = {
      opId: makeOpId("image-client", 1),
      ops: [{ op: "doc.name", value: "N".repeat(100_000) }],
    };

    await Effect.runPromise(server.store.commitPatch(room.roomId, patch));
    const retry = await Effect.runPromise(server.store.commitPatch(room.roomId, patch));
    assert.isTrue(retry.deduplicated);
    const row = server.store.database.prepare("SELECT * FROM op_dedup").get();
    assert.isBelow(JSON.stringify(row).length, 1000);
  });

  it("commits to two rooms at once when the runtime yields inside a transaction", async () => {
    const server = await spawn({ dbPath: await tempDb() });
    const first = await server.createRoom({ design: starterDesign() });
    const second = await server.createRoom({ design: starterDesign() });

    const commits = [first, second].flatMap(({ roomId }) =>
      [1, 2, 3].map((seq) =>
        server.store.commitPatch(roomId, {
          opId: makeOpId("busy-client", seq),
          ops: [{ op: "doc.name", value: "Edit " + String(seq) }],
        }),
      ),
    );

    const results = await Effect.runPromise(
      Effect.all([...commits, server.store.loadRoom(first.roomId, ServerSeq.make(0))], {
        concurrency: "unbounded",
      }).pipe(
        Effect.provideService(Scheduler.MaxOpsBeforeYield, 10),
        Effect.match({ onFailure: () => "failed", onSuccess: () => "committed" }),
      ),
    );

    assert.strictEqual(results, "committed");
    const loaded = await Effect.runPromise(server.store.loadRoom(first.roomId, ServerSeq.make(0)));
    assert.strictEqual(loaded.seq, 3);
  });

  it("applies back-pressure and accepts all 200 burst offline edits in order without dropping any", async () => {
    const dbPath = await tempDb();
    const server = await spawn({ dbPath, maxPatchesPerSecond: 60 });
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

    await alice.nextWelcome();

    for (let i = 1; i <= 200; i++) {
      alice.send(
        ClientMessage.cases.PushPatch.make({
          patch: {
            opId: makeOpId("alice", i),
            ops: [{ op: "layer.set", id: LayerId.make("rect-1"), set: { field: "x", value: i } }],
          },
        }),
      );
    }

    const messages = await Promise.all(Array.from({ length: 200 }, () => alice.next(10_000)));
    let lastSeq = 0;

    for (const [idx, msg] of messages.entries()) {
      const expected = idx + 1;
      assert.isTrue(Predicate.isTagged(msg, "PatchAccepted"));

      if (Predicate.isTagged(msg, "PatchAccepted")) {
        assert.strictEqual(msg.confirmed.serverSeq, expected);
        assert.strictEqual(msg.confirmed.patch.opId.seq, expected);
        lastSeq = msg.confirmed.serverSeq;
      }
    }

    assert.strictEqual(lastSeq, 200);
    const finalReplica = await Effect.runPromise(server.store.currentReplica(room.roomId));
    const rect = normalizeReplica(finalReplica).pages[0].layers.find((l) => l.id === "rect-1");
    assert.strictEqual(rect?.x, 200);
  }, 15_000);

  it("caps pre-Join messages to a small size while syncing multi-MiB image patches after Join", async () => {
    const dbPath = await tempDb();
    const server = await spawn({ dbPath });
    const initial = starterDesign();
    const room = await server.createRoom({ design: initial });
    const pageId = initial.pages[0].id;

    // Pre-Join frame > 64 KiB must be rejected and closed.
    const unauth = connect(server.wsUrl);
    await unauth.open();

    const unauthClosed = new Promise<number>((resolve) =>
      unauth.ws.once("close", (code) => resolve(code)),
    );

    unauth.ws.send("x".repeat(128 * 1024));
    const closeCode = await unauthClosed;
    assert.notStrictEqual(closeCode, 1000);

    // Post-Join multi-MiB image patch (~3 MiB base64 PNG) syncs cleanly between two clients.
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

    bob.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("bob"),
        token: Redacted.value(room.editorToken),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Bob", pageId),
      }),
    );

    await Promise.all([alice.nextWelcome(), bob.nextWelcome()]);

    const bigBase64 = "iVBORw0KGgo" + "A".repeat(3 * 1024 * 1024 + 1);
    const bigSrc = "data:image/png;base64," + bigBase64;

    const imagePatch: SyncPatch = {
      opId: makeOpId("alice", 1),
      ops: [
        {
          op: "layer.set",
          id: LayerId.make("rect-1"),
          set: {
            field: "fill",
            value: { kind: "image", src: bigSrc, width: 1024, height: 1024, fit: "cover" },
          },
        },
      ],
    };

    alice.send(ClientMessage.cases.PushPatch.make({ patch: imagePatch }));
    const aliceAck = await alice.nextAccepted();
    const bobAck = await bob.nextAccepted();
    assert.strictEqual(aliceAck.confirmed.serverSeq, 1);
    assert.strictEqual(bobAck.confirmed.serverSeq, 1);
  });

  it("closes the socket on storage failure so later patches cannot overtake the failed one", async () => {
    const dbPath = await tempDb();
    const server = await spawn({ dbPath });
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

    await alice.nextWelcome();

    // Inject a transient SQLite failure on op_seq = 1.
    server.store.database.exec(`
      CREATE TRIGGER fail_op_1 BEFORE INSERT ON patches
      WHEN NEW.op_seq = 1
      BEGIN
        SELECT RAISE(ABORT, 'simulated disk error');
      END;
    `);

    const closed = new Promise<number>((resolve) =>
      alice.ws.once("close", (code) => resolve(code)),
    );

    const patch1: SyncPatch = {
      opId: makeOpId("alice", 1),
      ops: [{ op: "doc.name", value: "First" }],
    };

    const patch2: SyncPatch = {
      opId: makeOpId("alice", 2),
      ops: [{ op: "doc.name", value: "Second" }],
    };

    alice.send(ClientMessage.cases.PushPatch.make({ patch: patch1 }));
    alice.send(ClientMessage.cases.PushPatch.make({ patch: patch2 }));

    const errMsg = await alice.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "ServerError" }> =>
        Predicate.isTagged(msg, "ServerError"),
      "ServerError",
    );

    assert.strictEqual(errMsg.code, "InternalError");
    const closeCode = await closed;
    assert.strictEqual(closeCode, 1011);

    // Patch 2 MUST NOT have overtaken patch 1!
    const midReplica = await Effect.runPromise(server.store.currentReplica(room.roomId));
    assert.strictEqual(normalizeReplica(midReplica).name, "Collab Doc");

    // Clear transient storage failure; client reconnects and replays patch 1 then patch 2 in order.
    server.store.database.exec("DROP TRIGGER fail_op_1;");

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

    await aliceReconnected.nextWelcome();
    aliceReconnected.send(ClientMessage.cases.PushPatch.make({ patch: patch1 }));
    aliceReconnected.send(ClientMessage.cases.PushPatch.make({ patch: patch2 }));

    const ack1 = await aliceReconnected.nextAccepted();
    const ack2 = await aliceReconnected.nextAccepted();
    assert.strictEqual(ack1.confirmed.serverSeq, 1);
    assert.strictEqual(ack1.confirmed.patch.opId.seq, 1);
    assert.strictEqual(ack2.confirmed.serverSeq, 2);
    assert.strictEqual(ack2.confirmed.patch.opId.seq, 2);

    const afterReplica = await Effect.runPromise(server.store.currentReplica(room.roomId));
    assert.strictEqual(normalizeReplica(afterReplica).name, "Second");
  });

  it("caches active room replicas in memory for fast commits and evicts on empty or failure", async () => {
    const dbPath = await tempDb();
    const server = await spawn({ dbPath, compactionThreshold: 500 });

    const layers = Array.from({ length: 2000 }, (_, i) =>
      newLayer(LayerId.make("layer-" + String(i)), "Rectangle", {
        x: (i % 50) * 20,
        y: Math.floor(i / 50) * 20,
        width: 16,
        height: 16,
      }),
    );

    const bigDoc = fromSheet({ version: 1, name: "2000 Layers", layers });
    const room = await server.createRoom({ design: bigDoc });
    const pageId = bigDoc.pages[0].id;

    // Join room so it becomes active in memory.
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

    await alice.nextWelcome();

    // Measure uncached commitPatch (evicted -> reloads and decodes all 2,000 layers from SQLite).
    server.store.evictRoom(room.roomId);
    assert.isFalse(server.store.isRoomCached(room.roomId));
    const uncachedStart = performance.now();

    await Effect.runPromise(
      server.store.commitPatch(room.roomId, {
        opId: makeOpId("bench", 1),
        ops: [{ op: "layer.set", id: LayerId.make("layer-0"), set: { field: "x", value: 1 } }],
      }),
    );

    const uncachedMs = performance.now() - uncachedStart;
    assert.isTrue(server.store.isRoomCached(room.roomId));

    // Measure 10 consecutive cached commits on the 2,000-layer room.
    const start = performance.now();

    await Effect.runPromise(
      Effect.forEach(
        Array.from({ length: 10 }, (_, idx) => idx + 2),
        (i) =>
          server.store.commitPatch(room.roomId, {
            opId: makeOpId("bench", i),
            ops: [{ op: "layer.set", id: LayerId.make("layer-0"), set: { field: "x", value: i } }],
          }),
      ),
    );

    const cachedAvgMs = (performance.now() - start) / 10;
    assert.isTrue(server.store.isRoomCached(room.roomId));
    assert.isTrue(
      cachedAvgMs < uncachedMs,
      "Expected cached 2,000-layer commitPatch (" +
        String(cachedAvgMs) +
        "ms) to be faster than uncached (" +
        String(uncachedMs) +
        "ms)",
    );

    // A failed commitPatch drops the cache cleanly without corrupting state.
    const commitSucceeded = await Effect.runPromise(
      Effect.isSuccess(
        server.store.commitPatch(room.roomId, {
          opId: makeOpId("bench", 12),
          ops: [
            { op: "layer.set", id: LayerId.make("does-not-exist"), set: { field: "x", value: 1 } },
          ],
        }),
      ),
    );

    assert.isFalse(commitSucceeded);
    assert.isFalse(server.store.isRoomCached(room.roomId));

    // Re-populate cache via another commit, then verify closing the last client evicts it!
    await Effect.runPromise(
      server.store.commitPatch(room.roomId, {
        opId: makeOpId("bench", 13),
        ops: [{ op: "layer.set", id: LayerId.make("layer-0"), set: { field: "x", value: 99 } }],
      }),
    );
    assert.isTrue(server.store.isRoomCached(room.roomId));

    await alice.close();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.isFalse(server.store.isRoomCached(room.roomId));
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
    assert.strictEqual(bobWelcome.seq, 12);
  });

  it("closes promptly even with an open active HTTP socket and is idempotent", async () => {
    const server = await spawn({ dbPath: await tempDb() });

    // Hold an open active TCP socket with an incomplete HTTP request (cannot be closed as idle).
    const sock = createConnection({ host: server.host, port: server.port });

    await new Promise<void>((resolve, reject) => {
      sock.once("error", reject);
      sock.once("connect", () => {
        sock.write(`GET /health HTTP/1.1\r\nHost: ${server.host}:${String(server.port)}\r\n`);
        resolve();
      });
    });

    // Give the server a tick to receive the partial request and mark the socket active.
    await new Promise((resolve) => setTimeout(resolve, 30));

    try {
      const outcome = await Promise.race([
        server.close().then(() => "closed" as const),
        new Promise<"timed-out">((resolve) => setTimeout(() => resolve("timed-out"), 1_000)),
      ]);

      assert.strictEqual(outcome, "closed");
      // Calling close() a second time is safe and resolves immediately.
      await server.close();
    } finally {
      sock.destroy();
    }
  });

  it("keeps concurrent different overrides on the same component instance in a shared room", async () => {
    const server = await spawn({ dbPath: await tempDb() });
    const box = { x: 0, y: 0, width: 220, height: 80 };
    const cardId = LayerId.make("card");
    const labelId = LayerId.make("label");
    const instId = LayerId.make("inst");

    const card = {
      ...newLayer(cardId, "Frame", box),
      border: { width: 2, color: "#1f2937" },
      radius: 12,
      outline: { width: 1, color: "#475569", enabled: true },
      layout: {
        direction: "row" as const,
        gap: 8,
        padding: 10,
        align: "start" as const,
        justify: "start" as const,
      },
    };

    const label = { ...newLayer(labelId, "Text", box, cardId), text: "Badge" };

    const initial = await Effect.runPromise(
      Effect.gen(function* () {
        const promoted = yield* changeComponent(
          fromSheet({ version: 1, name: "Shared Instance", layers: [card, label] }),
          { kind: "promote", id: cardId },
        );

        return yield* changeComponent(promoted, {
          kind: "instantiate",
          id: instId,
          source: cardId,
          parent: null,
          x: 320,
          y: 0,
        });
      }),
    );

    const room = await server.createRoom({ design: initial });
    const pageId = initial.activePageId;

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

    const welcomeA = await alice.nextWelcome();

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
    assert.isNotNull(welcomeA.snapshot);
    const baseReplica = welcomeA.snapshot;

    // Alice removes the border and overrides padding on the instance.
    const aliceDesign = await Effect.runPromise(
      changeComponent(initial, {
        kind: "override",
        id: instId,
        slot: cardId,
        value: { border: null, layout: { padding: { padding: 20 } } },
      }),
    );

    // Bob concurrently overrides radius, outline, filters, and gap on the exact same instance.
    const bobDesign = await Effect.runPromise(
      changeComponent(initial, {
        kind: "override",
        id: instId,
        slot: cardId,
        value: {
          radius: 24,
          outline: { width: 2, style: "solid", color: "#2563eb", enabled: true },
          filters: [{ kind: "blur", target: "layer", visible: true, value: 2, unit: "px" }],
          layout: { gap: 24 },
        },
      }),
    );

    const patchAlice = diffReplica(baseReplica, aliceDesign, makeOpId("alice", 1));
    const patchBob = diffReplica(baseReplica, bobDesign, makeOpId("bob", 1));

    alice.send(ClientMessage.cases.PushPatch.make({ patch: patchAlice }));
    bob.send(ClientMessage.cases.PushPatch.make({ patch: patchBob }));

    const a1 = await alice.nextAccepted();
    const a2 = await alice.nextAccepted();
    const b1 = await bob.nextAccepted();
    const b2 = await bob.nextAccepted();

    const aliceFinal = normalizeReplica(applyConfirmed(baseReplica, [a1.confirmed, a2.confirmed]));
    const bobFinal = normalizeReplica(applyConfirmed(baseReplica, [b1.confirmed, b2.confirmed]));

    assert.isTrue(isDesign(aliceFinal));
    assert.strictEqual(canonicalDesignJson(aliceFinal), canonicalDesignJson(bobFinal));

    const inst = aliceFinal.pages[0].layers.find((layer) => layer.id === instId);
    assert.isDefined(inst);
    assert.isUndefined(inst.border);
    assert.strictEqual(inst.overrides?.[cardId]?.border, null);
    assert.strictEqual(inst.radius, 24);
    assert.deepEqual(inst.outline, { width: 2, style: "solid", color: "#2563eb", enabled: true });
    assert.deepEqual(inst.filters, [
      { kind: "blur", target: "layer", visible: true, value: 2, unit: "px" },
    ]);
    assert.strictEqual(inst.layout?.padding, 20);
    assert.strictEqual(inst.layout?.gap, 24);
  });
});
