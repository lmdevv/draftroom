import { Predicate, Redacted, Schema, Struct } from "effect";
import { afterEach, assert, beforeEach, describe, it, vi } from "vitest";
import {
  apply,
  applyPatch,
  buildUndoPatch,
  canonicalDesignJson,
  captureUndoEntry,
  ClientId,
  ClientMessage,
  designToReplica,
  diffReplica,
  fromSheet,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  orderedFills,
  PageId,
  rebasePending,
  renameFills,
  ROOM_VERSION,
  RoomId,
  ServerMessage,
  ServerSeq,
  withSheet,
  type DesignFile,
  type FillPaint,
  type Layer,
  type LayerRecord,
  type OpId,
  type Patch,
  type RegisterDelta,
  type Replica,
  type SyncPatch,
} from "@draftroom/core";
import { CollabClient } from "./collab-client.ts";
import { createMemoryCollabStorage } from "./collab-storage.ts";
import { createMemoryLockProvider } from "./room-database.ts";
import { changeStack, paintPatch } from "./fill-stack.ts";

const rect = LayerId.make("rect");

const roomId = RoomId.make("room-updated");

const paint = (fill: string, fillOpacity = 1): FillPaint => ({
  fill,
  fillEnabled: true,
  fillOpacity,
});

const opId = (client: string, seq: number): OpId => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(seq),
});

function fourFills(): DesignFile {
  const layer: Layer = {
    ...newLayer(rect, "Rectangle", { x: 0, y: 0, width: 80, height: 60 }),
    ...paint("#000001"),
    fillStack: { above: [], below: ["#00000a", "#00000b", "#00000c"].map((fill) => paint(fill)) },
  };

  return fromSheet({ version: 1, name: "Fills", layers: [layer] });
}

function layerOf(design: DesignFile): Layer {
  const layer = design.pages[0].layers.find((item) => item.id === rect);
  assert.isDefined(layer);

  return layer;
}

const rowsOf = (replica: Replica) => orderedFills(layerOf(normalizeReplica(replica)));

const colors = (replica: Replica) => rowsOf(replica).map((row) => row.fill);

type Edit = (layer: Layer) => Patch;

const recolor =
  (index: number, fill: string): Edit =>
  (layer) =>
    paintPatch(layer, index, { fill });

const remove =
  (index: number): Edit =>
  (layer) =>
    changeStack(layer, { kind: "remove", index })?.patch ?? {};

const move =
  (from: number, to: number): Edit =>
  (layer) =>
    changeStack(layer, { kind: "move", from, to })?.patch ?? {};

const add: Edit = (layer) => changeStack(layer, { kind: "add" })?.patch ?? {};

function patchFor(replica: Replica, edit: Edit, id: OpId): SyncPatch {
  const design = normalizeReplica(replica);
  const sheet = { version: 1, name: design.name, layers: design.pages[0].layers } as const;
  const edits = new Map([[rect, edit(layerOf(design))]]);

  return diffReplica(replica, withSheet(design, apply(sheet, { kind: "change", edits })), id);
}

/** Writes whole fields, as the app did before fills had names. */
function oldPatch(replica: Replica, edit: Edit, id: OpId): SyncPatch {
  const { fill, fillEnabled, fillOpacity, fillStack } = edit(layerOf(normalizeReplica(replica)));

  return {
    opId: id,
    ops: [
      ...(fill === undefined
        ? []
        : [{ op: "layer.set" as const, id: rect, set: { field: "fill" as const, value: fill } }]),
      ...(fillEnabled === undefined
        ? []
        : [
            {
              op: "layer.set" as const,
              id: rect,
              set: { field: "fillEnabled" as const, value: fillEnabled },
            },
          ]),
      ...(fillOpacity === undefined
        ? []
        : [
            {
              op: "layer.set" as const,
              id: rect,
              set: { field: "fillOpacity" as const, value: fillOpacity },
            },
          ]),
      ...(fillStack === undefined
        ? []
        : [
            {
              op: "layer.set" as const,
              id: rect,
              set: { field: "fillStack" as const, value: fillStack },
            },
          ]),
    ],
  };
}

/** What a server from before fills had names keeps when it folds its patches into the document. */
function withoutNames(replica: Replica): Replica {
  const layers: Record<LayerId, LayerRecord> = {};

  for (const layer of Object.values(replica.layers))
    layers[layer.id] = Struct.omit(layer, ["fills"]);

  return { ...replica, layers };
}

const encodeServer = Schema.encodeSync(Schema.fromJsonString(ServerMessage));

const decodeClient = Schema.decodeUnknownSync(Schema.fromJsonString(ClientMessage));

/** A room server that starts as one from before fills had names. */
class Server {
  updated = false;
  joins: number[] = [];
  private snapshot = designToReplica(fourFills());
  private snapshotSeq = 1;
  private seq = 1;
  private log: { readonly serverSeq: ServerSeq; readonly patch: SyncPatch }[] = [];
  private readonly sockets = new Set<EventTarget>();

  room(): Replica {
    return this.log.reduce(
      (room, { patch, serverSeq }) => applyPatch(room, patch, serverSeq),
      this.snapshot,
    );
  }

  compact(): void {
    this.snapshot = this.updated ? this.room() : withoutNames(this.room());
    this.snapshotSeq = this.seq;
    this.log = [];
  }

  accept(patch: SyncPatch): void {
    this.seq += 1;
    const confirmed = { serverSeq: ServerSeq.make(this.seq), patch };
    this.log.push(confirmed);

    for (const socket of this.sockets)
      this.answer(socket, ServerMessage.cases.PatchAccepted.make({ confirmed }));
  }

  /** Restarts the server as the current version, which closes every connection. */
  update(): void {
    this.updated = true;
    const open = [...this.sockets];
    this.sockets.clear();

    for (const socket of open)
      socket.dispatchEvent(Object.assign(new Event("close"), { code: 1006 }));
  }

  connect(socket: EventTarget): void {
    queueMicrotask(() => socket.dispatchEvent(new Event("open")));
  }

  close(socket: EventTarget): void {
    this.sockets.delete(socket);
  }

  read(socket: EventTarget, raw: string): void {
    const message = decodeClient(raw);

    if (Predicate.isTagged(message, "Join")) {
      this.joins.push(message.lastSeq);
      this.sockets.add(socket);
      const known = message.lastSeq > 0 && message.lastSeq >= this.snapshotSeq;

      this.answer(
        socket,
        ServerMessage.cases.Welcome.make({
          roomId,
          role: "editor",
          seq: ServerSeq.make(this.seq),
          snapshot: known ? null : this.snapshot,
          patches: this.log.filter(({ serverSeq }) => !known || serverSeq > message.lastSeq),
          peers: [],
          ...(this.updated && { roomVersion: ROOM_VERSION }),
        }),
      );
    } else if (Predicate.isTagged(message, "PushPatch")) {
      const { patch } = message;
      const readable = patch.ops.every(({ op }) => !op.startsWith("layer.fill."));

      if (this.updated || readable) {
        this.accept(patch);

        return;
      }

      this.answer(
        socket,
        ServerMessage.cases.ServerError.make({ code: "InvalidMessage", message: "Malformed" }),
      );
      this.close(socket);
      queueMicrotask(() => socket.dispatchEvent(Object.assign(new Event("close"), { code: 4400 })));
    }
  }

  private answer(socket: EventTarget, reply: ServerMessage): void {
    socket.dispatchEvent(new MessageEvent("message", { data: encodeServer(reply) }));
  }
}

const address = { server: "http://127.0.0.1:41999", roomId };

/** The app with its undo history, connected to `Server`. */
function openApp(storageBackend = createMemoryCollabStorage()) {
  const client = new CollabClient(
    {
      roomId,
      token: Redacted.make("secret-token"),
      wsUrl: "ws://127.0.0.1:41999/ws",
      httpUrl: "http://127.0.0.1:41999",
      name: "Alice",
      color: "#6346ed",
    },
    { storageBackend, lockProvider: createMemoryLockProvider() },
  );

  let shown = designToReplica(fourFills());
  let undo: readonly RegisterDelta[] = [];

  const push = (patch: SyncPatch) => {
    undo = captureUndoEntry(shown, patch);
    shown = applyPatch(shown, patch);
    client.enqueueLocalPatch(patch);
  };

  return {
    client,
    shown: () => shown,
    edit: (edit: Edit) => push(patchFor(shown, edit, client.allocateOpId())),
    undo: () => push(buildUndoPatch(shown, undo, client.allocateOpId()).patch),
    start: async () => {
      await client.start({
        onRemoteReplica: (replica) => {
          shown = replica;
        },
        onFillsRenamed: (renames) => {
          undo = renames.deltas(undo);
        },
        onPeersSnapshot: () => undefined,
        onPeerUpdate: () => undefined,
        onPeerLeft: () => undefined,
        getInitialPresence: () => ({
          name: "Alice",
          color: "#6346ed",
          kind: "user",
          pageId: PageId.make("canvas"),
          cursor: null,
          selection: [],
        }),
      });
      await vi.advanceTimersByTimeAsync(10);
    },
  };
}

const settle = () => vi.advanceTimersByTimeAsync(10_000);

describe("a room whose server is updated to one that names fills", () => {
  let server: Server;

  beforeEach(() => {
    vi.useFakeTimers();
    server = new Server();
    const current = server;

    vi.stubGlobal(
      "WebSocket",
      class extends EventTarget {
        static readonly OPEN = 1;
        static readonly CLOSED = 3;
        readonly readyState = 1;

        constructor() {
          super();
          current.connect(this);
        }

        send(raw: string): void {
          current.read(this, raw);
        }

        close(): void {
          current.close(this);
        }
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Someone with the old app removes 0a, and the old server forgets how that happened. */
  const removeFirstExtra = () => {
    server.accept(oldPatch(server.room(), remove(1), opId("old", 1)));
    server.compact();
  };

  it("gives a connected app the server's names", async () => {
    const app = openApp();
    await app.start();
    removeFirstExtra();
    server.update();
    await settle();

    app.edit(recolor(1, "#ff0000"));
    await settle();
    assert.deepEqual(colors(server.room()), ["#000001", "#ff0000", "#00000c"]);
    assert.deepEqual(app.shown(), server.room());

    // It asked for the changes since its copy, then for all of it, and never again after that.
    assert.deepEqual(server.joins, [0, 2, 0]);
    server.update();
    await settle();
    assert.deepEqual(server.joins.slice(3), [3]);
    app.client.stop();
  });

  it("puts waiting edits on the fills they were made for, and undoes them there", async () => {
    const app = openApp();
    await app.start();
    removeFirstExtra();
    app.edit(recolor(1, "#ff0000"));
    app.edit(move(2, 0));
    await settle();
    assert.strictEqual(app.client.getSnapshot().status, "held");
    assert.deepEqual(colors(server.room()), ["#000001", "#00000b", "#00000c"]);

    server.update();
    await settle();
    assert.deepEqual(colors(server.room()), ["#00000c", "#000001", "#ff0000"]);
    assert.deepEqual(app.shown(), server.room());

    app.undo();
    await settle();
    assert.deepEqual(colors(server.room()), ["#000001", "#ff0000", "#00000c"]);
    app.client.stop();
  });

  it("replaces a copy that an older app saved", async () => {
    // The older app saved its copy without a version, before 0a was removed.
    const storage = createMemoryCollabStorage();
    const before = server.room();
    const removal = oldPatch(before, remove(1), opId("old", 1));
    server.accept(removal);
    server.compact();

    await storage.saveRoom({
      ...address,
      lastSeq: ServerSeq.make(2),
      confirmed: applyPatch(before, removal),
      copyVersion: null,
    });

    server.update();
    const app = openApp(storage);
    await app.start();
    await settle();
    assert.deepEqual(server.joins, [2, 0]);
    app.edit(recolor(1, "#ff0000"));
    await settle();
    assert.deepEqual(colors(server.room()), ["#000001", "#ff0000", "#00000c"]);
    assert.deepEqual(app.shown(), server.room());
    app.client.stop();

    const saved = await storage.loadRoom(address);
    assert.strictEqual(saved?.copyVersion, ROOM_VERSION);
  });

  it("puts edits that an older app saved without their server on the right fills", async () => {
    const before = server.room();
    const removal = oldPatch(before, remove(1), opId("old", 1));
    server.accept(removal);
    server.compact();
    server.update();
    const confirmed = applyPatch(before, removal);
    const edit = patchFor(confirmed, recolor(1, "#ff0000"), opId("closed", 1));

    const storage = createMemoryCollabStorage({
      legacy: {
        room: { ...address, lastSeq: ServerSeq.make(2), confirmed, copyVersion: null },
        tabs: [{ ...address, clientId: ClientId.make("closed"), nextOpSeq: 2, pending: [edit] }],
      },
    });

    const app = openApp(storage);
    await app.start();
    await settle();
    assert.deepEqual(colors(server.room()), ["#000001", "#00000b", "#00000c"]);

    await app.client.sendUnclaimedPatches();
    await settle();
    assert.deepEqual(colors(server.room()), ["#000001", "#ff0000", "#00000c"]);
    assert.deepEqual(app.shown(), server.room());
    app.client.stop();
  });
});

/** A small seeded generator, so a failure repeats. */
function numbers(seed: number) {
  let state = seed;

  return (limit: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;

    return (state >>> 8) % limit;
  };
}

function randomEdit(pick: (limit: number) => number, replace: boolean): Edit {
  const kind = pick(replace ? 5 : 4);
  const a = pick(100);
  const b = pick(100);
  const color = "#" + (0x100000 + pick(0xefffff)).toString(16);

  return (layer) => {
    const size = orderedFills(layer).length;

    if (kind === 0 && size > 2) return remove(a % size)(layer);

    if (kind === 1) return move(a % size, b % size)(layer);

    if (kind === 2) return add(layer);

    if (kind === 4)
      return {
        ...paint(color),
        fillBlendMode: "normal",
        fillStack: { above: [], below: [paint("#aaaaaa", 0.5), paint("#bbbbbb", 0.25)] },
      };

    return recolor(a % size, color)(layer);
  };
}

describe("fill names of two copies of one room", () => {
  it.each([1, 2, 3, 4])(
    "translates waiting edits and undo steps, seed %i",
    { timeout: 30_000 },
    (seed) => {
      const pick = numbers(seed);

      for (let trial = 0; trial < 100; trial++) {
        // Our copy saw every change. The server forgot its names at a random moment.
        let ours = designToReplica(fourFills());
        let theirs = ours;
        const forget = pick(5);

        for (let count = 0; count < 5; count++) {
          const patch = oldPatch(ours, randomEdit(pick, false), opId("old", count + 1));
          ours = applyPatch(ours, patch);
          theirs = applyPatch(count === forget ? withoutNames(theirs) : theirs, patch);
        }

        const pending: SyncPatch[] = [];
        const steps: (readonly RegisterDelta[])[] = [];

        for (let count = 0; count < 4; count++) {
          const view = rebasePending(ours, pending);
          const patch = patchFor(view, randomEdit(pick, true), opId("a", count + 1));
          steps.push(captureUndoEntry(view, patch));
          pending.push(patch);
        }

        const renames = renameFills(ours, theirs);
        let mine = rebasePending(ours, pending);
        let room = rebasePending(theirs, renames.patches(pending));

        const check = (moment: string) =>
          assert.strictEqual(
            canonicalDesignJson(normalizeReplica(room)),
            canonicalDesignJson(normalizeReplica(mine)),
            moment + ", trial " + String(trial),
          );

        check("after the waiting edits");

        for (const [index, step] of steps.toReversed().entries()) {
          const id = opId("a", 10 + index);
          mine = applyPatch(mine, buildUndoPatch(mine, step, id).patch);
          room = applyPatch(room, buildUndoPatch(room, renames.deltas(step), id).patch);
          check("after undo " + String(index + 1));
        }
      }
    },
  );

  it("drops an edit of a fill that is gone instead of changing another one", () => {
    const start = designToReplica(fourFills());
    const pending = [patchFor(start, recolor(1, "#ff0000"), opId("a", 1))];
    const removed = applyPatch(start, oldPatch(start, remove(1), opId("old", 1)));

    const theirs = withoutNames(
      applyPatch(removed, oldPatch(removed, recolor(1, "#00ff00"), opId("old", 2))),
    );

    assert.deepEqual(colors(rebasePending(theirs, renameFills(start, theirs).patches(pending))), [
      "#000001",
      "#00ff00",
      "#00000c",
    ]);
  });
});
