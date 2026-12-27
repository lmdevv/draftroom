import { describe, expect, it } from "vitest";
import { Redacted, Schema } from "effect";
import {
  ClientId,
  CommentAction,
  CommentAttachmentId,
  CommentAuthorId,
  CommentMessageId,
  CommentSeq,
  CommentThreadId,
  isCommentThreadUnread,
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
import { createMemoryCollabStorage } from "./collab-storage.ts";
import {
  createMemoryCommentStorage,
  loadCommentReadState,
  saveCommentReadState,
} from "./comment-storage.ts";
import { CommentStore } from "./comment-store.ts";
import { FileId } from "./file-directory.ts";
import { createMemoryLockProvider } from "./room-database.ts";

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
  it("has nothing unsaved before a file is loaded", () => {
    expect(new CommentStore().getSnapshot().unsaved).toBe(false);
  });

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
    const savedTabs = await backend.listTabs({ server: "http://127.0.0.1:1", roomId });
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

    const savedTabs = await backend.listTabs({ server: "http://127.0.0.1:1", roomId });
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

  it("does not show one room's comments in another room", async () => {
    const store = new CommentStore({
      storageBackend: createMemoryCommentStorage(),
      lockProvider: createMemoryLockProvider(),
    });

    const first = makeCollabClient(RoomId.make("room-first"), "Alice", "#6346ed");
    await store.startCollab(first);
    store.createThread({ anchor: pageAnchor, body: "Only for the first room", attachments: [] });
    expect(store.getSnapshot().threads).toHaveLength(1);
    store.stopCollab();

    const second = makeCollabClient(RoomId.make("room-second"), "Alice", "#6346ed");
    await store.startCollab(second);
    expect(store.getSnapshot().threads).toEqual([]);
    expect(store.getSnapshot().pendingCount).toBe(0);
    store.stopCollab();
  });

  it("keeps the room's comments with the local copy after leaving", async () => {
    const store = new CommentStore({
      storageBackend: createMemoryCommentStorage(),
      lockProvider: createMemoryLockProvider(),
    });

    const fileId = FileId.make("left-room-file");
    store.setActiveLocalFile(fileId);
    await store.startCollab(makeCollabClient(RoomId.make("room-left"), "Alice", "#6346ed"));
    store.createThread({ anchor: pageAnchor, body: "Written in the room", attachments: [] });
    store.stopCollab();
    store.setActiveLocalFile(fileId);

    const snapshot = store.getSnapshot();
    expect(snapshot.threads[0]?.messages[0]?.body).toBe("Written in the room");
    expect(snapshot.isCollaborative).toBe(false);
    expect(snapshot.role).toBe("editor");
    expect(snapshot.canComment).toBe(true);
    expect(snapshot.unsaved).toBe(true);
  });

  it("leaves it to a desktop tab whether the copy from a room is saved", async () => {
    const store = new CommentStore({
      filesOnDisk: true,
      storageBackend: createMemoryCommentStorage(),
      lockProvider: createMemoryLockProvider(),
    });

    const fileId = FileId.make("left-room-on-disk");
    store.setActiveLocalFile(fileId);
    await store.startCollab(makeCollabClient(RoomId.make("room-left-disk"), "Alice", "#6346ed"));
    store.createThread({ anchor: pageAnchor, body: "Written in the room", attachments: [] });
    store.stopCollab();
    store.setActiveLocalFile(fileId);

    expect(store.getSnapshot().threads).toHaveLength(1);
    expect(store.getSnapshot().unsaved).toBe(false);
  });

  it("knows when a local file has comments that are not in its saved copy", () => {
    const store = new CommentStore();
    const fileId = FileId.make("unsaved-comments");
    store.loadOpenedFileComments(fileId, []);
    expect(store.getSnapshot().unsaved).toBe(false);

    store.createThread({ anchor: pageAnchor, body: "First", attachments: [] });
    expect(store.getSnapshot().unsaved).toBe(true);

    const written = store.getThreadsForExport();
    store.createThread({ anchor: pageAnchor, body: "Added while saving", attachments: [] });
    store.markSaved(fileId, written);
    expect(store.getSnapshot().unsaved).toBe(true);
    store.markSaved(fileId, store.getThreadsForExport());
    expect(store.getSnapshot().unsaved).toBe(false);
  });

  it("keeps the comments of files on disk apart without browser storage", () => {
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const used: string[] = [];

    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => {
          used.push("read " + key);

          return null;
        },
        setItem: (key: string) => {
          used.push("write " + key);
        },
      },
    });

    try {
      const store = new CommentStore({ filesOnDisk: true });
      const mill = FileId.make("disk-mill");
      const copy = FileId.make("disk-copy");
      store.loadOpenedFileComments(mill, []);

      const created = store.createThread({
        anchor: pageAnchor,
        body: "On the mill",
        attachments: [],
      });

      if (!created.ok) throw new Error(created.reason);
      store.markThreadUnread(created.threadId);

      store.setActiveLocalFile(copy);
      expect(store.getSnapshot().threads).toEqual([]);
      expect(store.getSnapshot().readState.size).toBe(0);
      expect(store.getSnapshot().unsaved).toBe(false);
      expect(store.isUnsaved(mill)).toBe(true);

      // A save can finish after another file was opened.
      store.setActiveLocalFile(mill);
      const written = store.getThreadsForExport();
      expect(written[0]?.messages[0]?.body).toBe("On the mill");
      expect(store.getSnapshot().readState.get(created.threadId)?.markedUnread).toBe(true);
      store.setActiveLocalFile(copy);
      store.markSaved(mill, written);
      expect(store.isUnsaved(mill)).toBe(false);
      store.setActiveLocalFile(mill);
      expect(store.getSnapshot().unsaved).toBe(false);
      expect(store.getThreadsForExport()).toBe(written);
      expect(store.deleteThread(created.threadId).ok).toBe(true);
      expect(used).toEqual([]);
    } finally {
      if (prevStorage !== undefined) Object.defineProperty(globalThis, "localStorage", prevStorage);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("persists manual unread marks alongside legacy numeric read timestamps and clears on reopen", () => {
    const storageMap = new Map<string, string>();
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storageMap.set(key, value);
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
      },
    });

    try {
      // Seed legacy numeric-only read state for two scopes to prove old stored values stay readable.
      storageMap.set(
        "draftroom.comment-reads.v1",
        JSON.stringify({
          "file:legacy-file": { "t-old": 1234 },
          "file:other-file": { "t-keep": 5678 },
        }),
      );

      const legacyLoaded = loadCommentReadState("file:legacy-file");
      expect(legacyLoaded.get(CommentThreadId.make("t-old"))).toEqual({
        lastReadAt: 1234,
        markedUnread: false,
      });

      const store = new CommentStore();
      const fileId = FileId.make("legacy-file");
      store.loadOpenedFileComments(fileId, []);

      const created = store.createThread({
        anchor: pageAnchor,
        body: "Own comment marked unread",
        attachments: [],
      });

      expect(created.ok).toBe(true);

      if (!created.ok) return;

      const thread = store.getSnapshot().threads[0];
      expect(thread).toBeDefined();

      if (thread === undefined) return;

      // Initially read (own message).
      expect(
        isCommentThreadUnread(
          thread,
          store.getSnapshot().readState.get(created.threadId),
          store.getSnapshot().selfAuthorId,
        ),
      ).toBe(false);

      // Mark as unread -> unread even though all messages belong to self, and survives reload.
      store.markThreadUnread(created.threadId);
      expect(
        isCommentThreadUnread(
          thread,
          store.getSnapshot().readState.get(created.threadId),
          store.getSnapshot().selfAuthorId,
        ),
      ).toBe(true);

      // Reload into a fresh CommentStore instance for the same file.
      const reloaded = new CommentStore();
      reloaded.setActiveLocalFile(fileId);
      const reloadedThread = reloaded.getSnapshot().threads[0];
      expect(reloadedThread).toBeDefined();

      if (reloadedThread === undefined) return;

      expect(
        isCommentThreadUnread(
          reloadedThread,
          reloaded.getSnapshot().readState.get(created.threadId),
          reloaded.getSnapshot().selfAuthorId,
        ),
      ).toBe(true);

      // Opening the thread clears the manual unread mark even if updatedAt <= lastReadAt.
      reloaded.markThreadRead(created.threadId, reloadedThread.updatedAt);
      expect(
        isCommentThreadUnread(
          reloadedThread,
          reloaded.getSnapshot().readState.get(created.threadId),
          reloaded.getSnapshot().selfAuthorId,
        ),
      ).toBe(false);

      // Unrelated scope in storage is untouched.
      expect(loadCommentReadState("file:other-file").get(CommentThreadId.make("t-keep"))).toEqual({
        lastReadAt: 5678,
        markedUnread: false,
      });

      // Deleting the thread removes only that thread's read state entry, preserving t-old.
      saveCommentReadState("file:legacy-file", created.threadId, {
        lastReadAt: 9999,
        markedUnread: true,
      });
      reloaded.loadOpenedFileComments(fileId, [reloadedThread]);
      expect(reloaded.deleteThread(created.threadId).ok).toBe(true);
      expect(reloaded.getSnapshot().threads).toHaveLength(0);
      expect(loadCommentReadState("file:legacy-file").has(created.threadId)).toBe(false);
      expect(loadCommentReadState("file:legacy-file").get(CommentThreadId.make("t-old"))).toEqual({
        lastReadAt: 1234,
        markedUnread: false,
      });
    } finally {
      if (prevStorage !== undefined) Object.defineProperty(globalThis, "localStorage", prevStorage);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("handles DeleteThread live confirmation and drops late replies to a deleted thread with notice", async () => {
    const roomId = RoomId.make("room-delete-thread");
    const backend = createMemoryCommentStorage();
    const locks = createMemoryLockProvider();

    const collab = makeCollabClient(roomId, "Bob", "#e04f5f");
    const store = new CommentStore({ storageBackend: backend, lockProvider: locks });
    await store.startCollab(collab);

    const t1 = CommentThreadId.make("t-remote-del");
    const t2 = CommentThreadId.make("t-remote-keep");

    collab.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.CommentsSync.make({
          selfAuthorId: CommentAuthorId.make("bob-id"),
          canComment: true,
          commentSeq: CommentSeq.make(2),
          threads: [
            {
              id: t1,
              anchor: pageAnchor,
              status: "open",
              createdAt: 1000,
              updatedAt: 1000,
              messages: [
                {
                  id: CommentMessageId.make("m1"),
                  threadId: t1,
                  author: { id: CommentAuthorId.make("alice-id"), name: "Alice", color: "#6346ed" },
                  body: "Alice thread",
                  attachments: [],
                  reactions: [],
                  createdAt: 1000,
                },
              ],
            },
            {
              id: t2,
              anchor: pageAnchor,
              status: "open",
              createdAt: 1100,
              updatedAt: 1100,
              messages: [
                {
                  id: CommentMessageId.make("m2"),
                  threadId: t2,
                  author: { id: CommentAuthorId.make("bob-id"), name: "Bob", color: "#e04f5f" },
                  body: "Bob thread",
                  attachments: [],
                  reactions: [],
                  createdAt: 1100,
                },
              ],
            },
          ],
          events: [],
        }),
      ),
    );

    expect(store.getSnapshot().loaded).toBe(true);
    expect(store.getSnapshot().threads).toHaveLength(2);

    // Non-author Bob cannot delete Alice's thread locally.
    expect(store.deleteThread(t1).ok).toBe(false);

    // Bob queues a reply to t1, then Alice's DeleteThread arrives before server processes Bob's reply.
    expect(store.addReply(t1, "Late reply from Bob", []).ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const savedTabs = await backend.listTabs({ server: "http://127.0.0.1:1", roomId });
    const replyOp = savedTabs[0]?.pending[0];
    expect(replyOp).toBeDefined();

    if (replyOp === undefined) return;

    collab.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.CommentAccepted.make({
          event: {
            seq: CommentSeq.make(3),
            opId: { clientId: ClientId.make("alice-tab"), seq: OperationSeq.make(1) },
            author: { id: CommentAuthorId.make("alice-id"), name: "Alice", color: "#6346ed" },
            timestamp: 2000,
            action: CommentAction.cases.DeleteThread.make({ threadId: t1 }),
          },
        }),
      ),
    );

    // t1 is removed immediately while t2 stays intact.
    expect(store.getSnapshot().threads.map((t) => t.id)).toEqual([t2]);

    // Server rejects Bob's late reply with NotFound + message -> dropped with notice.
    collab.receiveServerMessage(
      encodeServer(
        ServerMessage.cases.CommentRejected.make({
          opId: replyOp.opId,
          reason: "NotFound",
          message: "This comment thread was deleted.",
        }),
      ),
    );

    expect(store.getSnapshot().pendingCount).toBe(0);
    expect(store.getSnapshot().notice).toBe("This comment thread was deleted.");
    expect(store.getSnapshot().threads.map((t) => t.id)).toEqual([t2]);

    store.stopCollab();
    collab.stop();
  });
});
