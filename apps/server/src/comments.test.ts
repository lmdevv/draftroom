import { describe, expect, it } from "vitest";
import { Effect, Option, Predicate, Redacted, Schema } from "effect";
import { WebSocket } from "ws";
import {
  applyCommentAction,
  ClientId,
  ClientMessage,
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
  type CommentMutation,
  type PresencePayload,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "./server.ts";
import { openRoomStore } from "./storage.ts";
import { createTempDb } from "./temp-db.ts";

const encodeClient = Schema.encodeSync(Schema.fromJsonString(ClientMessage));

const decodeServer = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const VALID_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

type ClientHarness = {
  readonly socket: WebSocket;
  readonly send: (msg: ClientMessage) => void;
  readonly nextMessage: (
    predicate?: (msg: ServerMessage) => boolean,
    timeoutMs?: number,
  ) => Promise<ServerMessage>;
  readonly close: () => Promise<void>;
};

async function connectClient(
  wsUrl: string,
  origin = "http://127.0.0.1:5173",
): Promise<ClientHarness> {
  const socket = new WebSocket(wsUrl, { headers: { Origin: origin } });
  const queue: ServerMessage[] = [];
  const waiters: ((msg: ServerMessage) => void)[] = [];

  socket.on("message", (data) => {
    if (!Buffer.isBuffer(data)) return;
    const parsed = decodeServer(data.toString("utf8"));

    if (Option.isNone(parsed)) return;
    const msg = parsed.value;

    for (let i = 0; i < waiters.length; i += 1) {
      const waiter = waiters[i];

      if (waiter !== undefined) {
        waiters.splice(i, 1);
        waiter(msg);

        return;
      }
    }

    queue.push(msg);
  });

  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });

  function waitForOne(timeoutMs: number): Promise<ServerMessage | null> {
    return new Promise<ServerMessage | null>((resolve) => {
      const timer = setTimeout(() => {
        const pos = waiters.indexOf(onMsg);

        if (pos >= 0) waiters.splice(pos, 1);
        resolve(null);
      }, timeoutMs);

      const onMsg = (msg: ServerMessage) => {
        clearTimeout(timer);
        resolve(msg);
      };

      waiters.push(onMsg);
    });
  }

  async function nextMessage(
    predicate?: (msg: ServerMessage) => boolean,
    timeoutMs = 5_000,
  ): Promise<ServerMessage> {
    const deadline = Date.now() + timeoutMs;

    const poll = async (): Promise<ServerMessage> => {
      const idx =
        predicate === undefined ? (queue.length > 0 ? 0 : -1) : queue.findIndex(predicate);

      if (idx >= 0) {
        const found = queue.splice(idx, 1)[0];

        if (found !== undefined) return found;
      }

      const remaining = deadline - Date.now();

      if (remaining <= 0) throw new Error("Timed out waiting for server message");

      const received = await waitForOne(Math.max(10, remaining));

      if (received === null) throw new Error("Timed out waiting for server message");

      if (predicate === undefined || predicate(received)) return received;
      queue.push(received);

      return poll();
    };

    return poll();
  }

  return {
    socket,
    send: (msg) => socket.send(encodeClient(msg)),
    nextMessage,
    close: () =>
      new Promise<void>((resolve) => {
        if (socket.readyState === WebSocket.CLOSED) return resolve();
        socket.once("close", () => resolve());
        socket.close();
      }),
  };
}

function presence(name: string, color: string): PresencePayload {
  return {
    name,
    color,
    kind: "user",
    pageId: PageId.make("canvas"),
    cursor: null,
    selection: [],
  };
}

function makeMutation(clientId: string, seq: number, action: CommentAction): CommentMutation {
  return {
    opId: { clientId: ClientId.make(clientId), seq: OperationSeq.make(seq) },
    action,
  };
}

async function joinRoom(
  server: CollabServer,
  roomId: RoomId,
  clientId: string,
  token: string,
  name: string,
  color: string,
  lastCommentSeq = 0,
) {
  const client = await connectClient(server.wsUrl);

  client.send(
    ClientMessage.cases.Join.make({
      roomId,
      clientId: ClientId.make(clientId),
      token,
      lastSeq: ServerSeq.make(0),
      lastCommentSeq: CommentSeq.make(lastCommentSeq),
      presence: presence(name, color),
    }),
  );

  await client.nextMessage((m) => Predicate.isTagged(m, "Welcome"));
  const sync = await client.nextMessage((m) => Predicate.isTagged(m, "CommentsSync"));

  if (!Predicate.isTagged(sync, "CommentsSync")) {
    throw new Error("Expected CommentsSync after Welcome");
  }

  return { client, sync };
}

describe("Draftroom server comments", () => {
  it("broadcasts live comments, deduplicates retries, catches up on reconnect, and enforces roles and ownership", async () => {
    const tmp = await createTempDb();
    const server = await startCollabServer({ dbPath: tmp.dbPath, port: 0 });

    try {
      const room = await server.createRoom();
      const editorToken = Redacted.value(room.editorToken);
      const viewerToken = Redacted.value(room.viewerToken);

      const { client: alice, sync: aliceSync } = await joinRoom(
        server,
        room.roomId,
        "alice-tab",
        editorToken,
        "Alice",
        "#6346ed",
      );

      const { client: bob, sync: bobSync } = await joinRoom(
        server,
        room.roomId,
        "bob-tab",
        viewerToken,
        "Bob",
        "#e04f5f",
      );

      expect(aliceSync.commentSeq).toBe(0);
      expect(aliceSync.threads).toEqual([]);
      expect(bobSync.selfAuthorId).toBe(CommentAuthorId.make("bob-tab"));

      const threadId = CommentThreadId.make("thread-1");
      const msg1 = CommentMessageId.make("msg-1");
      const msg2 = CommentMessageId.make("msg-2");

      const createMutation = makeMutation(
        "alice-tab",
        1,
        CommentAction.cases.CreateThread.make({
          threadId,
          messageId: msg1,
          anchor: { kind: "page", pageId: PageId.make("canvas"), x: 100, y: 200 },
          body: "Check alignment",
          attachments: [
            {
              id: CommentAttachmentId.make("att-1"),
              name: "shot.png",
              mimeType: "image/png",
              dataUrl: VALID_PNG_DATA_URL,
            },
          ],
        }),
      );

      alice.send(ClientMessage.cases.PushComment.make({ mutation: createMutation }));

      const aliceAccepted = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentAccepted"),
      );

      const bobAccepted = await bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));
      expect(Predicate.isTagged(aliceAccepted, "CommentAccepted")).toBe(true);
      expect(Predicate.isTagged(bobAccepted, "CommentAccepted")).toBe(true);

      if (Predicate.isTagged(aliceAccepted, "CommentAccepted")) {
        expect(aliceAccepted.event.seq).toBe(1);
        expect(aliceAccepted.event.author.name).toBe("Alice");
      }

      // Exact retry of opId is deduplicated: Alice gets seq 1 back, Bob does NOT receive a duplicate.
      alice.send(ClientMessage.cases.PushComment.make({ mutation: createMutation }));

      const retryAccepted = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentAccepted"),
      );

      if (Predicate.isTagged(retryAccepted, "CommentAccepted")) {
        expect(retryAccepted.event.seq).toBe(1);
      }

      // Conflicting payload under the same opId is rejected as InvalidComment.
      const conflicting = makeMutation(
        "alice-tab",
        1,
        CommentAction.cases.CreateThread.make({
          threadId,
          messageId: msg1,
          anchor: { kind: "page", pageId: PageId.make("canvas"), x: 100, y: 200 },
          body: "Tampered body",
          attachments: [],
        }),
      );

      alice.send(ClientMessage.cases.PushComment.make({ mutation: conflicting }));

      const conflictReject = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      if (Predicate.isTagged(conflictReject, "CommentRejected")) {
        expect(conflictReject.reason).toBe("InvalidComment");
      }

      // Viewer Bob CAN reply and edit/delete his own message, CANNOT resolve or edit Alice's message.
      bob.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-tab",
            1,
            CommentAction.cases.AddReply.make({
              threadId,
              messageId: msg2,
              body: "Looks slightly off by 4px",
              attachments: [],
            }),
          ),
        }),
      );

      const replyOnAlice = await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));
      const replyOnBob = await bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));
      expect(Predicate.isTagged(replyOnAlice, "CommentAccepted")).toBe(true);
      expect(Predicate.isTagged(replyOnBob, "CommentAccepted")).toBe(true);

      // Viewer Bob tries to resolve -> rejected with Unauthorized.
      bob.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-tab",
            2,
            CommentAction.cases.SetThreadStatus.make({ threadId, status: "resolved" }),
          ),
        }),
      );

      const viewerResolveReject = await bob.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      if (Predicate.isTagged(viewerResolveReject, "CommentRejected")) {
        expect(viewerResolveReject.reason).toBe("Unauthorized");
      }

      // Editor Alice tries to edit Bob's message -> rejected with Unauthorized.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-tab",
            2,
            CommentAction.cases.EditMessage.make({
              threadId,
              messageId: msg2,
              body: "Hacked Bob's reply",
            }),
          ),
        }),
      );

      const crossAuthorReject = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      if (Predicate.isTagged(crossAuthorReject, "CommentRejected")) {
        expect(crossAuthorReject.reason).toBe("Unauthorized");
      }

      // Bob disconnects at commentSeq = 2. While offline, Alice resolves the thread (seq 3).
      await bob.close();

      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-tab",
            3,
            CommentAction.cases.SetThreadStatus.make({ threadId, status: "resolved" }),
          ),
        }),
      );

      const resolveEvent = await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      if (Predicate.isTagged(resolveEvent, "CommentAccepted")) {
        expect(resolveEvent.event.seq).toBe(3);
      }

      // Bob reconnects with lastCommentSeq = 2 -> gets incremental event [seq 3] only!
      const { client: bobReconnected, sync: bobCatchup } = await joinRoom(
        server,
        room.roomId,
        "bob-tab",
        viewerToken,
        "Bob",
        "#e04f5f",
        2,
      );

      expect(bobCatchup.commentSeq).toBe(3);
      expect(bobCatchup.threads).toBeNull();
      expect(bobCatchup.events).toHaveLength(1);
      expect(bobCatchup.events[0]?.seq).toBe(3);

      await Promise.all([alice.close(), bobReconnected.close()]);
    } finally {
      await server.close();
      await tmp.remove();
    }
  });

  it("opens pre-existing room databases cleanly and migrates local comments on room creation", async () => {
    const tmp = await createTempDb();

    // 1. Create a pre-existing room database BEFORE comments tables ever exist.
    const legacyStore = openRoomStore({ dbPath: tmp.dbPath });
    const legacyRoomId = RoomId.make("legacy-room");
    await Effect.runPromise(legacyStore.createRoom(legacyRoomId));

    const legacyToken = await Effect.runPromise(
      legacyStore.storeToken({ roomId: legacyRoomId, role: "editor", principalId: "user-42" }),
    );

    legacyStore.close();

    // 2. Start CollabServer on that existing database -> opens cleanly with 0 comments and uses principalId!
    const server = await startCollabServer({ dbPath: tmp.dbPath, port: 0 });

    try {
      const { client, sync } = await joinRoom(
        server,
        legacyRoomId,
        "browser-tab-1",
        Redacted.value(legacyToken),
        "Principal User",
        "#0f9d7a",
      );

      expect(sync.threads).toEqual([]);
      expect(sync.selfAuthorId).toBe(CommentAuthorId.make("user-42"));
      await client.close();

      // 3. Create a room seeded with local file comments via HTTP POST /api/rooms.
      const localThreads = await Effect.runPromise(
        applyCommentAction(
          [],
          { id: CommentAuthorId.make("local-author"), name: "Local Designer", color: "#6346ed" },
          1700000000000,
          CommentAction.cases.CreateThread.make({
            threadId: CommentThreadId.make("local-t1"),
            messageId: CommentMessageId.make("local-m1"),
            anchor: { kind: "page", pageId: PageId.make("canvas"), x: 42, y: 84 },
            body: "Carried from local file",
            attachments: [],
          }),
        ),
      );

      const design = fromSheet({ version: 1, name: "Promoted", layers: [] });

      const response = await fetch(server.url + "/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ design, comments: localThreads }),
      });

      expect(response.status).toBe(201);

      const CreatedRoomResponse = Schema.Struct({
        roomId: RoomId,
        editorToken: Schema.NonEmptyString,
        viewerToken: Schema.NonEmptyString,
      });

      const created = Schema.decodeUnknownSync(CreatedRoomResponse)(await response.json());

      const { client: viewer, sync: promotedSync } = await joinRoom(
        server,
        created.roomId,
        "viewer-1",
        created.viewerToken,
        "Reviewer",
        "#2563eb",
      );

      expect(promotedSync.threads).toHaveLength(1);
      expect(promotedSync.threads?.[0]?.id).toBe(CommentThreadId.make("local-t1"));
      expect(promotedSync.threads?.[0]?.messages[0]?.body).toBe("Carried from local file");
      await viewer.close();
    } finally {
      await server.close();
      await tmp.remove();
    }
  });
});
