import { Predicate, Redacted, Schema } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClientId,
  ClientMessage,
  ColorTokenId,
  CommentAction,
  CommentAuthorId,
  CommentMessageId,
  CommentSeq,
  CommentThreadId,
  defaultShaderFill,
  designToReplica,
  FillId,
  fromSheet,
  LayerId,
  OperationSeq,
  PageId,
  ROOM_VERSION,
  RoomId,
  ServerMessage,
  ServerSeq,
  withShaderColorToken,
  type CommentAnchor,
  type CommentThread,
  type PatchOp,
} from "@draftroom/core";
import { CollabClient } from "./collab-client.ts";
import { createMemoryCollabStorage } from "./collab-storage.ts";
import { createMemoryCommentStorage } from "./comment-storage.ts";
import { CommentStore } from "./comment-store.ts";
import { createMemoryLockProvider } from "./room-database.ts";
import { commentActionKind } from "./older-server.ts";

const encodeServer = Schema.encodeSync(Schema.fromJsonString(ServerMessage));

const decodeClient = Schema.decodeUnknownSync(Schema.fromJsonString(ClientMessage));

const roomId = RoomId.make("room-older-server");

const alice = { id: CommentAuthorId.make("alice-id"), name: "Alice", color: "#6346ed" };

const anchor: CommentAnchor = { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 20 };

const savedThread: CommentThread = {
  id: CommentThreadId.make("t-saved"),
  anchor,
  status: "open",
  createdAt: 1000,
  updatedAt: 1000,
  messages: [
    {
      id: CommentMessageId.make("m-saved"),
      threadId: CommentThreadId.make("t-saved"),
      author: alice,
      body: "Saved on the server",
      attachments: [],
      reactions: [],
      createdAt: 1000,
    },
  ],
};

/**
 * A room server that answers like one from before the version check: it never states a version, and
 * it closes the connection at the first message that it cannot read.
 */
class OlderServer {
  readonly addresses: string[] = [];
  readonly received: ClientMessage[] = [];
  readonly sockets: EventTarget[] = [];
  /** Answers with this version when the app states its own, as a newer server does. */
  roomVersion: number | null = null;
  canRead: (message: ClientMessage) => boolean = (message) =>
    !Predicate.isTagged(message, "PushComment") ||
    !Predicate.isTagged(message.mutation.action, "DeleteThread");
  private seq = 0;
  private commentSeq = 1;

  readonly connect = (address: string, socket: EventTarget): void => {
    this.addresses.push(address);
    this.sockets.push(socket);
    queueMicrotask(() => socket.dispatchEvent(new Event("open")));
  };

  readonly read = (socket: EventTarget, raw: string): void => {
    const message = decodeClient(raw);
    this.received.push(message);

    const answer = (reply: ServerMessage) =>
      socket.dispatchEvent(new MessageEvent("message", { data: encodeServer(reply) }));

    if (!this.canRead(message)) {
      answer(
        ServerMessage.cases.ServerError.make({
          code: "InvalidMessage",
          message: "Malformed collaboration message",
        }),
      );
      queueMicrotask(() => socket.dispatchEvent(Object.assign(new Event("close"), { code: 4400 })));

      return;
    }

    if (Predicate.isTagged(message, "Join")) {
      socket.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            _tag: "Welcome",
            roomId,
            role: "editor",
            principalId: alice.id,
            displayName: alice.name,
            isAnonymous: false,
            seq: this.seq,
            snapshot: this.seq === 0 ? designToReplica(emptyDesign()) : null,
            patches: [],
            peers: [],
            ...(this.roomVersion !== null && { roomVersion: this.roomVersion }),
          }),
        }),
      );
      answer(
        ServerMessage.cases.CommentsSync.make({
          selfAuthorId: alice.id,
          canComment: true,
          commentSeq: CommentSeq.make(this.commentSeq),
          threads: this.commentSeq === 1 ? [savedThread] : null,
          events: [],
        }),
      );
    } else if (Predicate.isTagged(message, "PushComment")) {
      this.commentSeq += 1;
      answer(
        ServerMessage.cases.CommentAccepted.make({
          event: {
            seq: CommentSeq.make(this.commentSeq),
            opId: message.mutation.opId,
            author: alice,
            timestamp: 2000,
            action: message.mutation.action,
          },
        }),
      );
    } else if (Predicate.isTagged(message, "PushPatch")) {
      this.seq += 1;
      answer(
        ServerMessage.cases.PatchAccepted.make({
          confirmed: { serverSeq: ServerSeq.make(this.seq), patch: message.patch },
        }),
      );
    }
  };

  comments(): string[] {
    return this.received.flatMap((message) =>
      Predicate.isTagged(message, "PushComment")
        ? [commentActionKind(message.mutation.action)]
        : [],
    );
  }

  patches(): number[] {
    return this.received.flatMap((message) =>
      Predicate.isTagged(message, "PushPatch") ? [message.patch.opId.seq] : [],
    );
  }
}

function emptyDesign() {
  return fromSheet({ version: 1, name: "Room", layers: [] });
}

function openSession(comments = createMemoryCommentStorage()) {
  const locks = createMemoryLockProvider();

  const client = new CollabClient(
    {
      roomId,
      token: Redacted.make("secret-token"),
      wsUrl: "ws://127.0.0.1:41999/ws",
      httpUrl: "http://127.0.0.1:41999",
      name: "Alice",
      color: "#6346ed",
    },
    { storageBackend: createMemoryCollabStorage(), lockProvider: locks },
  );

  const notices: string[] = [];
  const store = new CommentStore({ storageBackend: comments, lockProvider: locks });

  const start = async () => {
    await store.startCollab(client);
    await client.start({
      onRemoteReplica: () => undefined,
      onPeersSnapshot: () => undefined,
      onPeerUpdate: () => undefined,
      onPeerLeft: () => undefined,
      onNotice: (notice) => notices.push(notice),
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
  };

  const edit = (op: PatchOp) => {
    const opId = client.allocateOpId();
    client.enqueueLocalPatch({ opId, ops: [op] });

    return opId;
  };

  return { client, store, notices, start, edit };
}

describe("a room on an older server", () => {
  let server: OlderServer;

  beforeEach(() => {
    vi.useFakeTimers();
    server = new OlderServer();
    const { connect, read } = server;

    vi.stubGlobal(
      "WebSocket",
      class extends EventTarget {
        static readonly OPEN = 1;
        static readonly CLOSED = 3;
        readonly readyState = 1;

        constructor(address: string) {
          super();
          connect(address, this);
        }

        send(raw: string): void {
          read(this, raw);
        }

        close(): void {}
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("states its version in the address and learns the server's from the first message", async () => {
    const old = openSession();
    await old.start();
    expect(new URL(server.addresses[0] ?? "").pathname).toBe("/ws");
    expect(new URL(server.addresses[0] ?? "").searchParams.get("roomVersion")).toBe(
      String(ROOM_VERSION),
    );
    expect(old.client.getSnapshot().serverVersion).toBe(1);
    old.client.stop();

    server.roomVersion = ROOM_VERSION;
    const current = openSession();
    await current.start();
    expect(current.client.getSnapshot().serverVersion).toBe(ROOM_VERSION);
    current.client.stop();
  });

  it("refuses to delete a thread there and lets later comments through", async () => {
    const { client, store, start } = openSession();
    await start();

    const refused = store.deleteThread(savedThread.id);
    expect(refused.ok).toBe(false);
    expect(store.getSnapshot().notice).toMatch(/older version.*deleted comment threads/i);
    expect(store.getSnapshot().threads.map((thread) => thread.id)).toEqual([savedThread.id]);

    store.addReply(savedThread.id, "Still works", []);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(server.comments()).toEqual(["replies"]);
    expect(server.addresses).toHaveLength(1);
    expect(store.getSnapshot().pendingCount).toBe(0);
    client.stop();
  });

  it("drops a deletion queued offline with a notice and sends the comments after it", async () => {
    const backend = createMemoryCommentStorage();

    await backend.saveRoom({
      server: "http://127.0.0.1:41999",
      roomId,
      lastCommentSeq: CommentSeq.make(1),
      selfAuthorId: alice.id,
      confirmed: [savedThread],
    });

    await backend.saveTab({
      server: "http://127.0.0.1:41999",
      roomId,
      clientId: ClientId.make("offline-tab"),
      nextOpSeq: 3,
      pending: [
        {
          opId: { clientId: ClientId.make("offline-tab"), seq: OperationSeq.make(1) },
          action: CommentAction.cases.DeleteThread.make({ threadId: savedThread.id }),
        },
        {
          opId: { clientId: ClientId.make("offline-tab"), seq: OperationSeq.make(2) },
          action: CommentAction.cases.CreateThread.make({
            threadId: CommentThreadId.make("t-later"),
            messageId: CommentMessageId.make("m-later"),
            anchor,
            body: "Written after the deletion",
            attachments: [],
          }),
        },
      ],
    });

    const { client, store, start } = openSession(backend);
    await start();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(server.comments()).toEqual(["new comments"]);
    expect(server.addresses).toHaveLength(1);
    expect(store.getSnapshot().pendingCount).toBe(0);
    expect(store.getSnapshot().notice).toMatch(/older version.*deleted comment threads/i);
    expect(store.getSnapshot().threads.map((thread) => thread.id)).toEqual([
      savedThread.id,
      CommentThreadId.make("t-later"),
    ]);
    client.stop();
  });

  it("holds back a design edit the server cannot read, says which kind, and stays connected", async () => {
    server.canRead = (message) =>
      !Predicate.isTagged(message, "PushPatch") ||
      message.patch.ops.every((op) => op.op !== "layer.override.unset");

    const { client, store, start, edit } = openSession();
    await start();

    edit({ op: "doc.name", value: "Readable" });
    edit({
      op: "layer.override.unset",
      id: LayerId.make("instance"),
      slot: LayerId.make("slot"),
      field: "fill",
    });
    edit({ op: "doc.name", value: "Written after it" });
    await vi.advanceTimersByTimeAsync(20_000);

    // One refusal, one new connection, and nothing is sent over and over.
    expect(server.addresses).toHaveLength(2);
    expect(server.patches()).toEqual([1, 2]);

    const snapshot = client.getSnapshot();
    expect(snapshot.status).toBe("held");
    expect(snapshot.pendingCount).toBe(2);
    expect(snapshot.role).toBe("editor");
    expect(snapshot.heldWarning).toMatch(/older version.*component overrides/i);

    // Comments still go through while design edits wait.
    store.addReply(savedThread.id, "Still talking", []);
    edit({ op: "doc.name", value: "Even later" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.comments()).toEqual(["replies"]);
    expect(server.patches()).toEqual([1, 2]);
    expect(client.getSnapshot().pendingCount).toBe(3);

    // Once the server is updated, the kept edits go out in order.
    server.canRead = () => true;
    server.roomVersion = ROOM_VERSION;
    server.sockets.at(-1)?.dispatchEvent(Object.assign(new Event("close"), { code: 1012 }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.patches()).toEqual([1, 2, 2, 3, 4]);
    expect(client.getSnapshot().pendingCount).toBe(0);
    expect(client.getSnapshot().heldWarning).toBeNull();
    expect(client.getSnapshot().status).toBe("synced");
    client.stop();
  });

  const linked = withShaderColorToken(
    defaultShaderFill("mesh-gradient"),
    "colors.0",
    ColorTokenId.make("ink"),
  );

  it.each<{ name: string; set: Extract<PatchOp, { op: "layer.set" }>["set"]; warning: RegExp }>([
    {
      name: "a linked shader color",
      set: { field: "fill", value: linked },
      warning: /older version.*linked shader colors/i,
    },
    {
      name: "a component slot",
      set: { field: "contentSlot", value: "children" },
      warning: /older version.*component slots/i,
    },
    {
      name: "a margin",
      set: { field: "otherStyles", value: { "margin-left": "12px" } },
      warning: /older version.*placement styles/i,
    },
    {
      name: "an instance size override",
      set: { field: "overrides", value: { [LayerId.make("main")]: { width: 280 } } },
      warning: /older version.*instance size overrides/i,
    },
  ])("holds back $name without sending it, and says so", async ({ set, warning }) => {
    const { client, start, edit } = openSession();
    await start();

    edit({ op: "doc.name", value: "Readable" });
    edit({ op: "layer.set", id: LayerId.make("card"), set });
    edit({ op: "doc.name", value: "Written after it" });
    await vi.advanceTimersByTimeAsync(5_000);

    expect(server.patches()).toEqual([1]);
    expect(server.addresses).toHaveLength(1);
    expect(client.getSnapshot().status).toBe("held");
    expect(client.getSnapshot().pendingCount).toBe(2);
    expect(client.getSnapshot().heldWarning).toMatch(warning);

    // A new connection to the same server waits as well.
    server.sockets.at(-1)?.dispatchEvent(Object.assign(new Event("close"), { code: 1012 }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.patches()).toEqual([1]);
    expect(client.getSnapshot().status).toBe("held");

    server.roomVersion = ROOM_VERSION;
    server.sockets.at(-1)?.dispatchEvent(Object.assign(new Event("close"), { code: 1012 }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.patches()).toEqual([1, 2, 3]);
    expect(client.getSnapshot().status).toBe("synced");
    client.stop();
  });

  const box = LayerId.make("box");
  const ownFill = FillId.make("own");

  it.each<{ name: string; op: PatchOp }>([
    {
      name: "a replaced list of fills",
      op: {
        op: "layer.fill.replace",
        id: box,
        list: null,
        primary: ownFill,
        rows: [],
      },
    },
    { name: "a restored fill", op: { op: "layer.fill.restore", id: box, fill: ownFill } },
    {
      name: "an unlinked opacity token of a fill",
      op: {
        op: "layer.fill.set",
        id: box,
        fill: ownFill,
        write: { field: "fillOpacityToken", value: null },
      },
    },
    {
      name: "a link of one property",
      op: {
        op: "layer.link",
        id: box,
        link: { field: "tokenBindings", property: "radius", value: null },
      },
    },
  ])("holds back $name for a server that cannot read it", async ({ op }) => {
    server.canRead = (message) =>
      !Predicate.isTagged(message, "PushPatch") ||
      message.patch.ops.every((sent) => sent.op !== op.op);

    const { client, start, edit } = openSession();
    await start();
    edit(op);
    await vi.advanceTimersByTimeAsync(20_000);

    expect(server.addresses).toHaveLength(2);
    expect(client.getSnapshot().status).toBe("held");
    expect(client.getSnapshot().pendingCount).toBe(1);
    expect(client.getSnapshot().heldWarning).toMatch(/older version.*layer changes/i);
    client.stop();
  });

  it("drops a comment the server cannot read instead of resending it", async () => {
    server.canRead = (message) =>
      !Predicate.isTagged(message, "PushComment") ||
      !Predicate.isTagged(message.mutation.action, "ToggleReaction");

    const { client, store, start } = openSession();
    await start();
    store.toggleReaction(savedThread.id, savedThread.messages[0].id, "👍");
    expect(store.getSnapshot().notice).toMatch(/older version.*reactions/i);
    store.addReply(savedThread.id, "After the reaction", []);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(server.addresses).toHaveLength(2);
    expect(server.comments()).toEqual(["reactions", "replies"]);
    expect(store.getSnapshot().pendingCount).toBe(0);
    client.stop();
  });

  it("stops with a plain message when the server cannot read the app at all", async () => {
    server.canRead = (message) => !Predicate.isTagged(message, "Join");
    const { client, start, edit } = openSession();
    edit({ op: "doc.name", value: "Kept" });
    await start();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(server.addresses).toHaveLength(1);
    expect(client.getSnapshot().status).toBe("access-denied");
    expect(client.getSnapshot().accessError?.code).toBe("server_outdated");
    expect(client.getSnapshot().pendingCount).toBe(1);
    client.stop();
  });
});

describe("a deleted thread", () => {
  it("offers back a reply that could not be sent because the thread is gone", async () => {
    vi.useFakeTimers();
    const { client, store } = openSession();
    await store.startCollab(client);

    client.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.CommentsSync.make({
          selfAuthorId: alice.id,
          canComment: true,
          commentSeq: CommentSeq.make(1),
          threads: [savedThread],
          events: [],
        }),
      ),
    );

    const send = vi.spyOn(client, "sendCommentMutation");
    store.addReply(savedThread.id, "Typed for ten minutes", []);
    const opId = send.mock.calls[0]?.[0].opId;

    if (opId === undefined) throw new Error("Expected the reply to be sent");
    client.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.CommentRejected.make({
          opId,
          reason: "NotFound",
          message: "This comment thread was deleted.",
        }),
      ),
    );

    expect(store.getSnapshot().notice).toBe("This comment thread was deleted.");
    expect(store.getSnapshot().unsentText).toBe("Typed for ten minutes");
    store.clearNotice();
    expect(store.getSnapshot().unsentText).toBeNull();
    vi.useRealTimers();
  });
});
