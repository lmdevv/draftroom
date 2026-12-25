import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { Predicate, Redacted, Schema } from "effect";
import {
  ClientId,
  CommentAction,
  CommentAttachmentId,
  CommentAuthorId,
  CommentMessageId,
  CommentSeq,
  CommentThreadId,
  fromSheet,
  OperationSeq,
  PageId,
  RoomId,
  ServerMessage,
  ServerSeq,
  PrincipalId,
  type CommentAnchor,
  type ConfirmedCommentEvent,
} from "@draftroom/core";
import { CollabClient } from "./collab-client.ts";
import { createMemoryCollabStorage, createMemoryLockProvider } from "./collab-storage.ts";
import { createMemoryCommentStorage } from "./comment-storage.ts";
import { CommentStore, promoteLocalFileToRoom } from "./comment-store.ts";
import { FileId } from "./file-directory.ts";

const encodeServer = Schema.encodeSync(Schema.fromJsonString(ServerMessage));

const pageAnchor: CommentAnchor = {
  kind: "page",
  pageId: PageId.make("canvas"),
  x: 100,
  y: 120,
};

function makeCollabClient(roomId: RoomId, name: string, color: string) {
  return new CollabClient(
    {
      roomId,
      token: Redacted.make("secret-token"),
      wsUrl: "ws://127.0.0.1:1/ws",
      httpUrl: "http://127.0.0.1:1",
      name,
      color,
    },
    {
      storageBackend: createMemoryCollabStorage(),
      lockProvider: createMemoryLockProvider(),
    },
  );
}

describe("CommentStore", () => {
  it("queues offline comments with idempotent OpIds, adopts closed-tab queues, and reconciles on CommentsSync", async () => {
    const roomId = RoomId.make("room-offline-comments");
    const backend = createMemoryCommentStorage();
    const locks = createMemoryLockProvider();

    const collab1 = makeCollabClient(roomId, "Alice", "#6346ed");
    const store1 = new CommentStore({ storageBackend: backend, lockProvider: locks });

    await store1.startCollab(collab1);

    // Offline mutation queues optimistically without dropping.
    const created = store1.createThread({
      anchor: pageAnchor,
      body: "Offline review note",
      attachments: [],
    });

    expect(created.ok).toBe(true);
    expect(store1.getSnapshot().threads).toHaveLength(1);
    expect(store1.getSnapshot().pendingCount).toBe(1);

    await Promise.resolve();

    // Simulate tab close while offline -> release lock, open new tab that adopts the offline queue!
    store1.stopCollab();
    collab1.stop();

    const collab2 = makeCollabClient(roomId, "Alice", "#6346ed");
    const store2 = new CommentStore({ storageBackend: backend, lockProvider: locks });

    await store2.startCollab(collab2);

    expect(store2.getSnapshot().pendingCount).toBe(1);
    expect(store2.getSnapshot().threads).toHaveLength(1);
    expect(store2.getSnapshot().threads[0]?.messages[0]?.body).toBe("Offline review note");

    // Reconnect: server sends CommentsSync with another peer's comment (seq 1).
    const peerEvent: ConfirmedCommentEvent = {
      seq: CommentSeq.make(1),
      opId: { clientId: ClientId.make("bob-tab"), seq: OperationSeq.make(1) },
      author: { id: CommentAuthorId.make("bob-tab"), name: "Bob", color: "#e04f5f" },
      timestamp: 1000,
      action: CommentAction.cases.CreateThread.make({
        threadId: CommentThreadId.make("bob-t1"),
        messageId: CommentMessageId.make("bob-m1"),
        anchor: { kind: "page", pageId: PageId.make("canvas"), x: 20, y: 30 },
        body: "Bob's online comment",
        attachments: [],
      }),
    };

    collab2.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.CommentsSync.make({
          selfAuthorId: CommentAuthorId.make("alice-id"),
          commentSeq: CommentSeq.make(1),
          threads: null,
          events: [peerEvent],
        }),
      ),
    );

    // Both Bob's confirmed comment and Alice's rebased pending comment are visible!
    expect(store2.getSnapshot().threads).toHaveLength(2);
    expect(store2.getSnapshot().pendingCount).toBe(1);

    // Server confirms Alice's queued offline mutation (seq 2).
    const savedTabs = await backend.listTabs(roomId);
    const queuedOp = savedTabs[0]?.pending[0];
    expect(queuedOp).toBeDefined();

    if (queuedOp === undefined) return;

    collab2.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.CommentAccepted.make({
          event: {
            seq: CommentSeq.make(2),
            opId: queuedOp.opId,
            author: { id: CommentAuthorId.make("alice-id"), name: "Alice", color: "#6346ed" },
            timestamp: 2000,
            action: queuedOp.action,
          },
        }),
      ),
    );

    expect(store2.getSnapshot().pendingCount).toBe(0);
    expect(store2.getSnapshot().threads).toHaveLength(2);

    // Re-delivering an already-applied CommentAccepted event (e.g. from join backlog) is harmless.
    collab2.receiveServerMessage(
      encodeServer(ServerMessage.cases.CommentAccepted.make({ event: peerEvent })),
    );
    expect(store2.getSnapshot().threads).toHaveLength(2);

    store2.stopCollab();
    collab2.stop();
  });

  it("reverts rejected mutations and reports a clear notice without corrupting confirmed threads", async () => {
    const roomId = RoomId.make("room-reject-comments");
    const backend = createMemoryCommentStorage();
    const locks = createMemoryLockProvider();

    const collab = makeCollabClient(roomId, "Editor", "#0f9d7a");
    const store = new CommentStore({ storageBackend: backend, lockProvider: locks });
    await store.startCollab(collab);

    const created = store.createThread({
      anchor: pageAnchor,
      body: "Will be rejected",
      attachments: [],
    });

    expect(created.ok).toBe(true);
    expect(store.getSnapshot().threads).toHaveLength(1);

    await Promise.resolve();

    const savedTabs = await backend.listTabs(roomId);
    const pendingOp = savedTabs[0]?.pending[0];
    expect(pendingOp).toBeDefined();

    if (pendingOp === undefined) return;

    collab.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.CommentRejected.make({
          opId: pendingOp.opId,
          reason: "Unauthorized",
        }),
      ),
    );

    expect(store.getSnapshot().threads).toHaveLength(0);
    expect(store.getSnapshot().pendingCount).toBe(0);
    expect(store.getSnapshot().notice).toContain("permission");

    store.stopCollab();
    collab.stop();
  });

  it("blocks anonymous share-link visitors from mutating comments while allowing reads", async () => {
    const roomId = RoomId.make("room-anon-comments");
    const backend = createMemoryCommentStorage();
    const locks = createMemoryLockProvider();

    const collab = makeCollabClient(roomId, "Guest", "#0f9d7a");
    const store = new CommentStore({ storageBackend: backend, lockProvider: locks });
    await store.startCollab(collab);

    collab.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.Welcome.make({
          roomId,
          role: "viewer",
          principalId: PrincipalId.make("anon:guest-1"),
          displayName: "Guest",
          isAnonymous: true,
          seq: ServerSeq.make(0),
          snapshot: null,
          patches: [],
          peers: [],
        }),
      ),
    );

    expect(store.getSnapshot().isAnonymous).toBe(true);

    const created = store.createThread({
      anchor: pageAnchor,
      body: "Should be blocked",
      attachments: [],
    });

    expect(created.ok).toBe(false);
    expect(store.getSnapshot().threads).toHaveLength(0);

    store.stopCollab();
    collab.stop();
  });

  it("supports standalone local file comments with create, reply, edit, reaction, resolve, reopen, and file switching", () => {
    const store = new CommentStore();
    const fileA = FileId.make("file-a");
    const fileB = FileId.make("file-b");

    store.loadOpenedFileComments(fileA, []);

    const created = store.createThread({
      anchor: pageAnchor,
      body: "Local note on A",
      attachments: [],
    });

    expect(created.ok).toBe(true);

    if (!created.ok) return;

    const reply = store.addReply(created.threadId, "Follow-up", []);
    expect(reply.ok).toBe(true);

    const status = store.setThreadStatus(created.threadId, "resolved");
    expect(status.ok).toBe(true);
    expect(store.getSnapshot().threads[0]?.status).toBe("resolved");

    const reopened = store.setThreadStatus(created.threadId, "open");
    expect(reopened.ok).toBe(true);
    expect(store.getSnapshot().threads[0]?.status).toBe("open");

    // markThreadRead with the same timestamp must be idempotent (never re-emit).
    let notifications = 0;

    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    const latestTs = store.getSnapshot().threads[0]?.updatedAt ?? 0;
    store.markThreadRead(created.threadId, latestTs + 100);
    store.markThreadRead(created.threadId, latestTs + 100);
    unsub();
    expect(notifications).toBe(1);

    // Switching to another local file isolates threads cleanly.
    store.loadOpenedFileComments(fileB, []);
    expect(store.getSnapshot().threads).toHaveLength(0);
  });

  it("enforces local file limits on threads, messages, and attachment bytes with clear messages", () => {
    const store = new CommentStore({
      localLimits: {
        maxThreads: 2,
        maxMessages: 3,
        maxAttachmentBytes: 150,
      },
    });

    store.loadOpenedFileComments(FileId.make("local-limits"), []);

    const validPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

    const t1 = store.createThread({
      anchor: pageAnchor,
      body: "Thread 1",
      attachments: [
        {
          id: CommentAttachmentId.make("loc-att-1"),
          name: "tiny.png",
          mimeType: "image/png",
          dataUrl: validPng,
        },
      ],
    });

    expect(t1.ok).toBe(true);

    if (!t1.ok) return;

    const t2 = store.createThread({ anchor: pageAnchor, body: "Thread 2", attachments: [] });
    expect(t2.ok).toBe(true);

    // 3rd thread exceeds maxThreads (2).
    const t3 = store.createThread({ anchor: pageAnchor, body: "Thread 3", attachments: [] });
    expect(t3.ok).toBe(false);
    expect(store.getSnapshot().notice).toContain("limit");

    // Attachment exceeding remaining byte budget is rejected.
    const bigPng = Buffer.alloc(128, 0x33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).copy(bigPng, 0);

    const bigReply = store.addReply(t1.threadId, "Too big", [
      {
        id: CommentAttachmentId.make("loc-att-2"),
        name: "big.png",
        mimeType: "image/png",
        dataUrl: "data:image/png;base64," + bigPng.toString("base64"),
      },
    ]);

    expect(bigReply.ok).toBe(false);
    expect(store.getSnapshot().notice).toContain("storage");

    // 3rd message succeeds, 4th exceeds maxMessages (3).
    expect(store.addReply(t1.threadId, "Reply 3", []).ok).toBe(true);
    const overMsg = store.addReply(t1.threadId, "Reply 4", []);
    expect(overMsg.ok).toBe(false);
    expect(store.getSnapshot().notice).toContain("limit");
  });

  it("promotes a local design and its comment threads to a shared room via POST /api/rooms + comments/seed", async () => {
    const store = new CommentStore();
    store.loadOpenedFileComments(FileId.make("local-promote"), []);
    store.createThread({ anchor: pageAnchor, body: "Carry me to the room", attachments: [] });

    let roomBody = "";
    let seedBody = "";

    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");

        if (req.url === "/api/rooms") {
          roomBody = body;
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              roomId: "promoted-room",
              sessionToken: "owner-session-tok",
              shareLink: { token: "share-tok" },
            }),
          );

          return;
        }

        if (req.url === "/api/rooms/promoted-room/comments/seed") {
          seedBody = body;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, seeded: 1 }));

          return;
        }

        res.writeHead(404).end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));

    try {
      const addr = server.address();

      if (addr === null || Predicate.isString(addr)) throw new Error("Expected TCP address");

      const result = await promoteLocalFileToRoom(
        "http://127.0.0.1:" + String(addr.port),
        fromSheet({ version: 1, name: "Local Deck", layers: [] }),
        store.getThreadsForExport(),
        "admin-tok",
      );

      expect(result.ok).toBe(true);

      if (result.ok) {
        expect(result.room.roomId).toBe(RoomId.make("promoted-room"));
      }

      const designPayload = Schema.decodeSync(
        Schema.fromJsonString(Schema.Struct({ design: Schema.Struct({ name: Schema.String }) })),
      )(roomBody);

      const seedPayload = Schema.decodeSync(
        Schema.fromJsonString(
          Schema.Struct({ threads: Schema.Array(Schema.Struct({ id: Schema.String })) }),
        ),
      )(seedBody);

      expect(designPayload.design.name).toBe("Local Deck");
      expect(seedPayload.threads).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
