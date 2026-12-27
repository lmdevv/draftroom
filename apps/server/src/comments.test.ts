import { describe, expect, it } from "vitest";
import { Effect, Option, Predicate, Redacted, Schema } from "effect";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocket } from "ws";
import {
  addRoomVersion,
  applyCommentAction,
  ClientId,
  ClientMessage,
  CommentAction,
  CommentAttachmentId,
  CommentAuthorId,
  CommentMessageId,
  CommentSeq,
  CommentThreadId,
  EmailAddress,
  fromSheet,
  LayerId,
  newLayer,
  OperationSeq,
  PageId,
  RoomId,
  ServerMessage,
  ServerSeq,
  type AccessRole,
  type CommentMutation,
  type DesignFile,
  type PresencePayload,
  type SyncPatch,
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
  const socket = new WebSocket(addRoomVersion(wsUrl), { headers: { Origin: origin } });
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

async function createTeamMemberRoom(server: CollabServer, design?: DesignFile) {
  const roomId = RoomId.make(
    "team-room-" + String(Date.now()) + "-" + String(Math.random()).slice(2, 8),
  );

  const setup = await Effect.runPromise(
    Effect.gen(function* () {
      yield* server.store.createRoom(roomId, design);

      const owner = yield* server.members.createTeamWithOwner({
        teamName: "Design Team",
        ownerEmail: EmailAddress.make("admin@example.test"),
        ownerName: "Admin Ada",
      });

      const shareLink = yield* server.members.attachRoomToTeam({
        roomId,
        teamId: owner.teamId,
        linkAccess: "anyone",
        createdBy: owner.member.principalId,
      });

      const addMember = (email: string, displayName: string, role: AccessRole) =>
        server.store.exclusive(
          server.members.upsertMemberAndIssueSessionTx({
            teamId: owner.teamId,
            email: EmailAddress.make(email),
            displayName,
            role,
          }),
        );

      const alice = yield* addMember("alice@example.test", "Alice", "editor");
      const bob = yield* addMember("bob@example.test", "Bob", "viewer");

      return {
        roomId,
        teamId: owner.teamId,
        shareToken: Redacted.value(shareLink.shareToken),
        admin: {
          member: owner.member,
          token: Redacted.value(owner.sessionToken),
        },
        alice: {
          member: alice.member,
          token: Redacted.value(alice.sessionToken),
        },
        bob: {
          member: bob.member,
          token: Redacted.value(bob.sessionToken),
        },
      };
    }),
  );

  return setup;
}

describe("Draftroom server comments", () => {
  it("broadcasts live comments, deduplicates retries, catches up on reconnect, and enforces member roles and ownership", async () => {
    const tmp = await createTempDb();
    const server = await startCollabServer({ dbPath: tmp.dbPath, port: 0 });

    try {
      const team = await createTeamMemberRoom(server);

      const { client: alice, sync: aliceSync } = await joinRoom(
        server,
        team.roomId,
        "alice-tab",
        team.alice.token,
        "Alice Presence",
        "#6346ed",
      );

      const { client: bob, sync: bobSync } = await joinRoom(
        server,
        team.roomId,
        "bob-tab",
        team.bob.token,
        "Bob Presence",
        "#e04f5f",
      );

      expect(aliceSync.commentSeq).toBe(0);
      expect(aliceSync.threads).toEqual([]);
      expect(aliceSync.selfAuthorId).toBe(CommentAuthorId.make(team.alice.member.principalId));
      expect(bobSync.selfAuthorId).toBe(CommentAuthorId.make(team.bob.member.principalId));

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
        expect(aliceAccepted.event.author.id).toBe(
          CommentAuthorId.make(team.alice.member.principalId),
        );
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

      // Viewer member Bob CAN reply and edit/delete his own message, CANNOT resolve or edit Alice's message.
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
        team.roomId,
        "bob-tab",
        team.bob.token,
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

  it("enforces verified principal identity across tabs, rejects forged clientId/presence, enforces admin/anonymous/live role changes and removal, and shares legacy room token identity", async () => {
    const tmp = await createTempDb();
    const server = await startCollabServer({ dbPath: tmp.dbPath, port: 0 });

    try {
      const team = await createTeamMemberRoom(server);

      // 1. Alice joins on Tab 1 and creates a thread (even with a spoofed presence name).
      const { client: aliceTab1 } = await joinRoom(
        server,
        team.roomId,
        "alice-tab-1",
        team.alice.token,
        "Spoofed Presence Alice",
        "#6346ed",
      );

      const threadId = CommentThreadId.make("identity-thread");
      const msg1 = CommentMessageId.make("identity-msg-1");
      const msg2 = CommentMessageId.make("identity-msg-2");

      aliceTab1.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-tab-1",
            1,
            CommentAction.cases.CreateThread.make({
              threadId,
              messageId: msg1,
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 20 },
              body: "Original from Alice tab 1",
              attachments: [],
            }),
          ),
        }),
      );

      const created = await aliceTab1.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      if (!Predicate.isTagged(created, "CommentAccepted")) {
        throw new Error("Expected CommentAccepted");
      }

      // Author id comes from verified principalId and name comes from verified member displayName.
      expect(created.event.author.id).toBe(CommentAuthorId.make(team.alice.member.principalId));
      expect(created.event.author.name).toBe("Alice");

      // 2a. Forged live clientId attack while Alice is still connected: server refuses duplicate clientId!
      const bobLiveDup = await connectClient(server.wsUrl);

      bobLiveDup.send(
        ClientMessage.cases.Join.make({
          roomId: team.roomId,
          clientId: ClientId.make("alice-tab-1"),
          token: team.bob.token,
          lastSeq: ServerSeq.make(0),
          lastCommentSeq: CommentSeq.make(0),
          presence: presence("Alice", "#6346ed"),
        }),
      );

      const dupError = await bobLiveDup.nextMessage((m) => Predicate.isTagged(m, "ServerError"));
      expect(Predicate.isTagged(dupError, "ServerError") && dupError.code).toBe("ClientIdInUse");
      await bobLiveDup.close();

      // 2b. Forged clientId after Alice disconnects: Bob joins with Alice's previous clientId and presence name.
      await aliceTab1.close();

      const { client: bobForger, sync: bobForgerSync } = await joinRoom(
        server,
        team.roomId,
        "alice-tab-1",
        team.bob.token,
        "Alice",
        "#6346ed",
      );

      expect(bobForgerSync.selfAuthorId).toBe(CommentAuthorId.make(team.bob.member.principalId));

      // Bob cannot edit or delete Alice's comment despite sending Alice's clientId!
      bobForger.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-tab-1",
            99,
            CommentAction.cases.EditMessage.make({
              threadId,
              messageId: msg1,
              body: "Forged edit",
            }),
          ),
        }),
      );

      const forgeEditReject = await bobForger.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(Predicate.isTagged(forgeEditReject, "CommentRejected") && forgeEditReject.reason).toBe(
        "Unauthorized",
      );

      bobForger.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-tab-1",
            100,
            CommentAction.cases.DeleteMessage.make({
              threadId,
              messageId: msg1,
            }),
          ),
        }),
      );

      const forgeDeleteReject = await bobForger.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(
        Predicate.isTagged(forgeDeleteReject, "CommentRejected") && forgeDeleteReject.reason,
      ).toBe("Unauthorized");

      // Bob updates presence to spoof "Admin Ada" and replies -> still attributed to verified Bob!
      bobForger.send(
        ClientMessage.cases.PresenceUpdate.make({
          presence: presence("Admin Ada", "#111111"),
        }),
      );

      bobForger.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-forger-op",
            1,
            CommentAction.cases.AddReply.make({
              threadId,
              messageId: msg2,
              body: "Reply from Bob",
              attachments: [],
            }),
          ),
        }),
      );

      const bobReply = await bobForger.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      if (!Predicate.isTagged(bobReply, "CommentAccepted")) {
        throw new Error("Expected Bob's reply to be accepted");
      }

      expect(bobReply.event.author.id).toBe(CommentAuthorId.make(team.bob.member.principalId));
      expect(bobReply.event.author.name).toBe("Bob");

      // 3. Two tabs of the same member share the same author id and can edit each other's messages.
      const { client: aliceTab2, sync: aliceTab2Sync } = await joinRoom(
        server,
        team.roomId,
        "alice-tab-2",
        team.alice.token,
        "Different Tab Name",
        "#6346ed",
      );

      expect(aliceTab2Sync.selfAuthorId).toBe(CommentAuthorId.make(team.alice.member.principalId));

      aliceTab2.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-tab-2",
            1,
            CommentAction.cases.EditMessage.make({
              threadId,
              messageId: msg1,
              body: "Edited from Alice tab 2",
            }),
          ),
        }),
      );

      const tab2Edit = await aliceTab2.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));
      expect(Predicate.isTagged(tab2Edit, "CommentAccepted")).toBe(true);

      // 4. Anonymous share-link visitor can read threads, but CANNOT create/reply/react/edit/delete/resolve.
      const { client: anon, sync: anonSync } = await joinRoom(
        server,
        team.roomId,
        "anon-forger-tab",
        team.shareToken,
        "Alice",
        "#123456",
      );

      expect(anonSync.threads).toHaveLength(1);

      const anonMutations: readonly CommentAction[] = [
        CommentAction.cases.CreateThread.make({
          threadId: CommentThreadId.make("anon-thread"),
          messageId: CommentMessageId.make("anon-msg"),
          anchor: { kind: "page", pageId: PageId.make("canvas"), x: 1, y: 1 },
          body: "Anon comment",
          attachments: [],
        }),
        CommentAction.cases.AddReply.make({
          threadId,
          messageId: CommentMessageId.make("anon-reply"),
          body: "Anon reply",
          attachments: [],
        }),
        CommentAction.cases.ToggleReaction.make({
          threadId,
          messageId: msg1,
          emoji: "👍",
        }),
        CommentAction.cases.SetThreadStatus.make({
          threadId,
          status: "resolved",
        }),
      ];

      for (let i = 0; i < anonMutations.length; i += 1) {
        const action = anonMutations[i];

        if (action === undefined) continue;

        anon.send(
          ClientMessage.cases.PushComment.make({
            mutation: makeMutation("anon-client", i + 1, action),
          }),
        );
      }

      const anonRejections = await Promise.all(
        anonMutations.map(() => anon.nextMessage((m) => Predicate.isTagged(m, "CommentRejected"))),
      );

      for (const rejected of anonRejections) {
        expect(Predicate.isTagged(rejected, "CommentRejected") && rejected.reason).toBe(
          "Unauthorized",
        );
      }

      // 4b. Member of ANOTHER team visiting via the public share link (not anonymous, but authSource.kind === "shareLink") is also read-only!
      const externalTeam = await Effect.runPromise(
        server.members.createTeamWithOwner({
          teamName: "External Team",
          ownerEmail: EmailAddress.make("outsider@other.test"),
          ownerName: "External Eve",
        }),
      );

      const outsiderClient = await connectClient(server.wsUrl);

      outsiderClient.send(
        ClientMessage.cases.Join.make({
          roomId: team.roomId,
          clientId: ClientId.make("outsider-tab"),
          token: Redacted.value(externalTeam.sessionToken),
          shareToken: team.shareToken,
          lastSeq: ServerSeq.make(0),
          lastCommentSeq: CommentSeq.make(0),
          presence: presence("External Eve", "#999999"),
        }),
      );

      const outsiderWelcome = await outsiderClient.nextMessage((m) =>
        Predicate.isTagged(m, "Welcome"),
      );

      const outsiderSync = await outsiderClient.nextMessage((m) =>
        Predicate.isTagged(m, "CommentsSync"),
      );

      expect(
        Predicate.isTagged(outsiderWelcome, "Welcome") && outsiderWelcome.isAnonymous === false,
      ).toBe(true);

      expect(
        Predicate.isTagged(outsiderSync, "CommentsSync") && outsiderSync.canComment === false,
      ).toBe(true);

      outsiderClient.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "outsider-tab",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: CommentThreadId.make("outsider-thread"),
              messageId: CommentMessageId.make("outsider-msg"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 1, y: 1 },
              body: "Outsider comment",
              attachments: [],
            }),
          ),
        }),
      );

      const outsiderReject = await outsiderClient.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(Predicate.isTagged(outsiderReject, "CommentRejected") && outsiderReject.reason).toBe(
        "Unauthorized",
      );
      await outsiderClient.close();

      // 5. Admin can resolve, reopen, and delete ANY member's message (but cannot edit others' messages).
      const { client: admin } = await joinRoom(
        server,
        team.roomId,
        "admin-tab",
        team.admin.token,
        "Spoofed Admin",
        "#0f9d7a",
      );

      admin.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "admin-tab",
            1,
            CommentAction.cases.SetThreadStatus.make({ threadId, status: "resolved" }),
          ),
        }),
      );

      const adminResolve = await admin.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));
      expect(Predicate.isTagged(adminResolve, "CommentAccepted")).toBe(true);

      admin.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "admin-tab",
            2,
            CommentAction.cases.EditMessage.make({
              threadId,
              messageId: msg2,
              body: "Admin editing Bob",
            }),
          ),
        }),
      );

      const adminEditReject = await admin.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(Predicate.isTagged(adminEditReject, "CommentRejected") && adminEditReject.reason).toBe(
        "Unauthorized",
      );

      admin.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "admin-tab",
            3,
            CommentAction.cases.DeleteMessage.make({
              threadId,
              messageId: msg2,
            }),
          ),
        }),
      );

      const adminDeleteOther = await admin.nextMessage((m) =>
        Predicate.isTagged(m, "CommentAccepted"),
      );

      expect(Predicate.isTagged(adminDeleteOther, "CommentAccepted")).toBe(true);

      // 6. Live role change: demote Alice from editor -> viewer via HTTP API; Alice can no longer reopen!
      const demoteRes = await fetch(
        server.url +
          "/api/rooms/" +
          encodeURIComponent(team.roomId) +
          "/members/" +
          encodeURIComponent(team.alice.member.memberId),
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + team.admin.token,
          },
          body: JSON.stringify({ role: "viewer" }),
        },
      );

      expect(demoteRes.status).toBe(200);
      await aliceTab2.nextMessage((m) => Predicate.isTagged(m, "RoleChanged"));

      aliceTab2.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-tab-2",
            2,
            CommentAction.cases.SetThreadStatus.make({ threadId, status: "open" }),
          ),
        }),
      );

      const demotedReopenReject = await aliceTab2.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(
        Predicate.isTagged(demotedReopenReject, "CommentRejected") && demotedReopenReject.reason,
      ).toBe("Unauthorized");

      // 7. Member removal while a comment is being sent: remove Bob in DB right as Bob sends a comment!
      const bobRemovedThreadId = CommentThreadId.make("bob-after-removal");

      await Effect.runPromise(
        server.members.removeMember({
          teamId: team.teamId,
          memberId: team.bob.member.memberId,
        }),
      );

      bobForger.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-after-removal-op",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: bobRemovedThreadId,
              messageId: CommentMessageId.make("bob-after-removal-msg"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 5, y: 5 },
              body: "Should be refused after removal",
              attachments: [],
            }),
          ),
        }),
      );

      const removedOutcome = await bobForger.nextMessage(
        (m) => Predicate.isTagged(m, "CommentRejected") || Predicate.isTagged(m, "ServerError"),
      );

      expect(
        Predicate.isTagged(removedOutcome, "CommentRejected") ||
          Predicate.isTagged(removedOutcome, "ServerError"),
      ).toBe(true);

      const finalThreads = await Effect.runPromise(server.commentStore.listThreads(team.roomId));
      expect(finalThreads.some((t) => t.id === bobRemovedThreadId)).toBe(false);

      // 8. Holders of the same legacy room token share one identity (token:<hash>).
      const legacyRoom = await server.createRoom();
      const sharedToken = Redacted.value(legacyRoom.editorToken);

      const { client: legacyTab1, sync: legacySync1 } = await joinRoom(
        server,
        legacyRoom.roomId,
        "legacy-tab-1",
        sharedToken,
        "Tab One",
        "#6346ed",
      );

      const { client: legacyTab2, sync: legacySync2 } = await joinRoom(
        server,
        legacyRoom.roomId,
        "legacy-tab-2",
        sharedToken,
        "Tab Two",
        "#0f9d7a",
      );

      expect(legacySync1.selfAuthorId).toBe(legacySync2.selfAuthorId);
      expect(legacySync1.selfAuthorId.startsWith("token:")).toBe(true);

      await Promise.all([
        aliceTab1.close(),
        aliceTab2.close(),
        bobForger.close(),
        anon.close(),
        admin.close(),
        legacyTab1.close(),
        legacyTab2.close(),
      ]);
    } finally {
      await server.close();
      await tmp.remove();
    }
  });

  it("opens pre-existing room databases cleanly and seeds local comments into a promoted room", async () => {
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

      // 3. Create a room via HTTP POST /api/rooms with admin token, then seed local comments via HTTP.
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

      // A hand-made upload that claims to come from another member.
      const forgedThreads = await Effect.runPromise(
        applyCommentAction(
          [],
          { id: CommentAuthorId.make("member:someone-else"), name: "Bob", color: "#e04f5f" },
          1700000000000,
          CommentAction.cases.CreateThread.make({
            threadId: CommentThreadId.make("forged-t1"),
            messageId: CommentMessageId.make("forged-m1"),
            anchor: { kind: "page", pageId: PageId.make("canvas"), x: 1, y: 2 },
            body: "I approve this",
            attachments: [],
          }),
        ),
      );

      const design = fromSheet({ version: 1, name: "Promoted", layers: [] });
      const adminToken = server.adminToken;

      if (adminToken === null) throw new Error("Expected generated server admin token");

      const response = await fetch(server.url + "/api/rooms", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + Redacted.value(adminToken),
        },
        body: JSON.stringify({ design, ownerName: "Owner", ownerEmail: "owner@example.test" }),
      });

      expect(response.status).toBe(201);

      const CreatedRoomResponse = Schema.Struct({
        roomId: RoomId,
        sessionToken: Schema.NonEmptyString,
      });

      const created = Schema.decodeUnknownSync(CreatedRoomResponse)(await response.json());

      const seedResponse = await fetch(
        server.url + "/api/rooms/" + encodeURIComponent(created.roomId) + "/comments/seed",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + created.sessionToken,
          },
          body: JSON.stringify({ threads: [...localThreads, ...forgedThreads] }),
        },
      );

      expect(seedResponse.status).toBe(200);

      const { client: ownerClient, sync: promotedSync } = await joinRoom(
        server,
        created.roomId,
        "owner-1",
        created.sessionToken,
        "Owner",
        "#2563eb",
      );

      expect(promotedSync.threads).toHaveLength(2);
      const carried = promotedSync.threads?.find((thread) => thread.id === "local-t1");
      expect(carried?.messages[0]?.body).toBe("Carried from local file");

      // The person who shares the file owns their local comments under their verified name.
      expect(carried?.messages[0]?.author).toMatchObject({
        id: promotedSync.selfAuthorId,
        name: "Owner",
      });

      // Anyone else's comments keep their name but are marked, and belong to no member.
      const forged = promotedSync.threads?.find((thread) => thread.id === "forged-t1");
      expect(forged?.messages[0]?.author.name).toBe("Bob (imported)");
      expect(forged?.messages[0]?.author.id).toMatch(/^imported:/);
      await ownerClient.close();
    } finally {
      await server.close();
      await tmp.remove();
    }
  });

  it("purges deleted message text/images and replaced edit text from SQLite, WAL, and catch-up sync", async () => {
    const tmp = await createTempDb();
    const server = await startCollabServer({ dbPath: tmp.dbPath, port: 0 });

    try {
      const team = await createTeamMemberRoom(server);

      const { client: alice } = await joinRoom(
        server,
        team.roomId,
        "alice-purge-tab",
        team.alice.token,
        "Alice",
        "#6346ed",
      );

      const { client: bob } = await joinRoom(
        server,
        team.roomId,
        "bob-purge-tab",
        team.bob.token,
        "Bob",
        "#e04f5f",
      );

      // Build a valid PNG containing a distinctive marker sequence so we can scan raw DB bytes.
      const imageMarker = "UNIQUE_PNG_SECRET_8822_MARKER";
      const pngBytes = Buffer.alloc(128, 0x00);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).copy(pngBytes, 0);
      Buffer.from(imageMarker, "utf8").copy(pngBytes, 32);
      const imageBase64 = pngBytes.toString("base64");
      const secretImageUrl = "data:image/png;base64," + imageBase64;
      const base64MarkerSlice = imageBase64.slice(48, 76);

      const secretDeletedText = "SECRET_DELETED_COMMENT_BODY_9911";
      const secretOldEditText = "SECRET_REPLACED_EDIT_BODY_7733";
      const cleanNewEditText = "CLEAN_FINAL_EDITED_BODY_4455";
      const secretDeletedReplyText = "SECRET_DELETED_REPLY_BODY_6644";

      // Seq 1: Thread 1 with secret text + secret image (will be deleted completely).
      const t1 = CommentThreadId.make("purge-thread-1");
      const m1 = CommentMessageId.make("purge-msg-1");

      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-purge-tab",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: t1,
              messageId: m1,
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 10 },
              body: secretDeletedText,
              attachments: [
                {
                  id: CommentAttachmentId.make("purge-att-1"),
                  name: "secret.png",
                  mimeType: "image/png",
                  dataUrl: secretImageUrl,
                },
              ],
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));
      await bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Bob disconnects at commentSeq = 1 (right before the subsequent thread/edit/delete).
      await bob.close();

      // Seq 2: Thread 2 with secret text that will be replaced via EditMessage.
      const t2 = CommentThreadId.make("purge-thread-2");
      const m2 = CommentMessageId.make("purge-msg-2");
      const m2Reply = CommentMessageId.make("purge-msg-2-reply");

      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-purge-tab",
            2,
            CommentAction.cases.CreateThread.make({
              threadId: t2,
              messageId: m2,
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 30, y: 30 },
              body: secretOldEditText,
              attachments: [],
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Seq 3: Reply on Thread 2 that will be deleted.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-purge-tab",
            3,
            CommentAction.cases.AddReply.make({
              threadId: t2,
              messageId: m2Reply,
              body: secretDeletedReplyText,
              attachments: [],
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Seq 4: Edit Thread 2 root message to replace secretOldEditText with cleanNewEditText.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-purge-tab",
            4,
            CommentAction.cases.EditMessage.make({
              threadId: t2,
              messageId: m2,
              body: cleanNewEditText,
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Seq 5: Delete Thread 1 (solo root -> removes thread + secret text + secret image).
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-purge-tab",
            5,
            CommentAction.cases.DeleteMessage.make({
              threadId: t1,
              messageId: m1,
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Seq 6: Delete Thread 2 reply.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-purge-tab",
            6,
            CommentAction.cases.DeleteMessage.make({
              threadId: t2,
              messageId: m2Reply,
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // 1. Bob reconnects from lastCommentSeq = 1 -> catch-up must NEVER contain deleted/replaced content!
      const { client: bobCatchupClient, sync: bobSync } = await joinRoom(
        server,
        team.roomId,
        "bob-purge-tab",
        team.bob.token,
        "Bob",
        "#e04f5f",
        1,
      );

      const syncSerialized = JSON.stringify(bobSync);
      expect(syncSerialized).toContain(cleanNewEditText);
      expect(syncSerialized).not.toContain(secretDeletedText);
      expect(syncSerialized).not.toContain(secretOldEditText);
      expect(syncSerialized).not.toContain(secretDeletedReplyText);
      expect(syncSerialized).not.toContain(base64MarkerSlice);

      // Retrying the deleted CreateThread opId (seq 1) must still deduplicate cleanly without re-creating or leaking!
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-purge-tab",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: t1,
              messageId: m1,
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 10 },
              body: secretDeletedText,
              attachments: [
                {
                  id: CommentAttachmentId.make("purge-att-1"),
                  name: "secret.png",
                  mimeType: "image/png",
                  dataUrl: secretImageUrl,
                },
              ],
            }),
          ),
        }),
      );

      const dedupResponse = await alice.nextMessage(
        (m) => Predicate.isTagged(m, "CommentsSync") || Predicate.isTagged(m, "CommentAccepted"),
      );

      expect(JSON.stringify(dedupResponse)).not.toContain(secretDeletedText);
      expect(JSON.stringify(dedupResponse)).not.toContain(base64MarkerSlice);

      // 2. Checkpoint the WAL and scan raw bytes of BOTH the SQLite file and WAL file.
      server.store.database.exec("PRAGMA wal_checkpoint(TRUNCATE);");

      const combined = await tmp.readRawBytes();

      expect(combined.indexOf(Buffer.from(cleanNewEditText, "utf8"))).toBeGreaterThanOrEqual(0);
      expect(combined.indexOf(Buffer.from(secretDeletedText, "utf8"))).toBe(-1);
      expect(combined.indexOf(Buffer.from(secretOldEditText, "utf8"))).toBe(-1);
      expect(combined.indexOf(Buffer.from(secretDeletedReplyText, "utf8"))).toBe(-1);
      expect(combined.indexOf(Buffer.from(imageMarker, "utf8"))).toBe(-1);
      expect(combined.indexOf(Buffer.from(base64MarkerSlice, "utf8"))).toBe(-1);

      await Promise.all([alice.close(), bobCatchupClient.close()]);
    } finally {
      await server.close();
      await tmp.remove();
    }
  });

  it("omits image bytes from room sync, serves attachments lazily over authorized HTTP (never URL tokens), bounds the event log, preserves dedup after pruning, and migrates legacy comment_rooms", async () => {
    const tmp = await createTempDb();

    // 1. Pre-populate a legacy comment_rooms.threads_json database BEFORE opening the normalized store.
    const legacyStore = openRoomStore({ dbPath: tmp.dbPath });
    const migratedRoomId = RoomId.make("migrated-legacy-comments");
    await Effect.runPromise(legacyStore.createRoom(migratedRoomId));

    const migratedToken = await Effect.runPromise(
      legacyStore.storeToken({
        roomId: migratedRoomId,
        role: "editor",
        principalId: "migrated-user",
      }),
    );

    const legacyThreads = await Effect.runPromise(
      applyCommentAction(
        [],
        { id: CommentAuthorId.make("migrated-user"), name: "Legacy User", color: "#6346ed" },
        1700000000000,
        CommentAction.cases.CreateThread.make({
          threadId: CommentThreadId.make("legacy-t1"),
          messageId: CommentMessageId.make("legacy-m1"),
          anchor: { kind: "page", pageId: PageId.make("canvas"), x: 15, y: 25 },
          body: "From old threads_json blob",
          attachments: [
            {
              id: CommentAttachmentId.make("legacy-att-1"),
              name: "old.png",
              mimeType: "image/png",
              dataUrl: VALID_PNG_DATA_URL,
            },
          ],
        }),
      ),
    );

    legacyStore.database.exec(`
      CREATE TABLE IF NOT EXISTS comment_rooms (
        room_id TEXT PRIMARY KEY,
        comment_seq INTEGER NOT NULL,
        threads_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    legacyStore.database
      .prepare(
        "INSERT INTO comment_rooms (room_id, comment_seq, threads_json, updated_at) VALUES (?, ?, ?, ?)",
      )
      .run(migratedRoomId, 1, JSON.stringify(legacyThreads), 1700000000000);
    legacyStore.close();

    // 2. Start server with small bounded event log (limit = 4) on the migrated DB.
    const server = await startCollabServer({
      dbPath: tmp.dbPath,
      port: 0,
      commentEventLogLimit: 4,
    });

    try {
      // Verify legacy thread migrated cleanly, omits dataUrl on Join, and serves image over authorized HTTP.
      const { client: migratedClient, sync: migratedSync } = await joinRoom(
        server,
        migratedRoomId,
        "migrated-tab",
        Redacted.value(migratedToken),
        "Legacy User",
        "#6346ed",
      );

      expect(migratedSync.threads).toHaveLength(1);
      const migratedAtt = migratedSync.threads?.[0]?.messages[0]?.attachments[0];
      expect(migratedAtt?.id).toBe(CommentAttachmentId.make("legacy-att-1"));
      expect(migratedAtt?.dataUrl).toBeUndefined();

      const migratedImgRes = await fetch(
        server.url +
          "/api/rooms/" +
          encodeURIComponent(migratedRoomId) +
          "/comments/attachments/legacy-att-1",
        {
          headers: { Authorization: "Bearer " + Redacted.value(migratedToken) },
        },
      );

      expect(migratedImgRes.status).toBe(200);
      expect(migratedImgRes.headers.get("content-type")).toBe("image/png");
      expect(migratedImgRes.headers.get("x-content-type-options")).toBe("nosniff");
      const migratedImgBytes = Buffer.from(await migratedImgRes.arrayBuffer());
      expect(migratedImgBytes.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      await migratedClient.close();

      // 3. Team room: upload attachment, verify stripped from WS sync/broadcast, lazy HTTP auth rules, and bounded log.
      const team = await createTeamMemberRoom(server);

      const { client: alice } = await joinRoom(
        server,
        team.roomId,
        "alice-scale",
        team.alice.token,
        "Alice",
        "#6346ed",
      );

      const firstMutation = makeMutation(
        "alice-scale",
        1,
        CommentAction.cases.CreateThread.make({
          threadId: CommentThreadId.make("scale-t1"),
          messageId: CommentMessageId.make("scale-m1"),
          anchor: { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 20 },
          body: "Thread with lazy attachment",
          attachments: [
            {
              id: CommentAttachmentId.make("scale-att-1"),
              name: "hero.png",
              mimeType: "image/png",
              dataUrl: VALID_PNG_DATA_URL,
            },
          ],
        }),
      );

      alice.send(ClientMessage.cases.PushComment.make({ mutation: firstMutation }));
      const accepted1 = await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      expect(Predicate.isTagged(accepted1, "CommentAccepted")).toBe(true);

      if (
        Predicate.isTagged(accepted1, "CommentAccepted") &&
        Predicate.isTagged(accepted1.event.action, "CreateThread")
      ) {
        expect(accepted1.event.action.attachments[0]?.dataUrl).toBeUndefined();
      }

      const attUrl =
        server.url +
        "/api/rooms/" +
        encodeURIComponent(team.roomId) +
        "/comments/attachments/scale-att-1";

      // Unauthenticated request -> 401.
      const unauthRes = await fetch(attUrl);
      expect(unauthRes.status).toBe(401);

      // Token in URL query string -> rejected (never accepted in URL!).
      const queryTokenRes = await fetch(attUrl + "?token=" + encodeURIComponent(team.alice.token));
      expect(queryTokenRes.status).toBeGreaterThanOrEqual(400);

      // Wrong room token -> rejected.
      const wrongRoomRes = await fetch(attUrl, {
        headers: { Authorization: "Bearer " + Redacted.value(migratedToken) },
      });

      expect(wrongRoomRes.status).toBeGreaterThanOrEqual(400);

      // Authorized member -> 200 with exact binary PNG bytes.
      const authMemberRes = await fetch(attUrl, {
        headers: { Authorization: "Bearer " + team.bob.token },
      });

      expect(authMemberRes.status).toBe(200);
      expect(authMemberRes.headers.get("content-type")).toBe("image/png");
      expect((await authMemberRes.arrayBuffer()).byteLength).toBeGreaterThan(0);

      // Authorized anonymous share-link visitor -> 200 via Authorization header (read-only access).
      const authShareRes = await fetch(attUrl, {
        headers: { Authorization: "Bearer " + team.shareToken },
      });

      expect(authShareRes.status).toBe(200);

      // 4. Commit 6 more events (total 7 > log limit 4) to prune events 1..3.
      for (let i = 2; i <= 7; i += 1) {
        alice.send(
          ClientMessage.cases.PushComment.make({
            mutation: makeMutation(
              "alice-scale",
              i,
              CommentAction.cases.CreateThread.make({
                threadId: CommentThreadId.make("scale-t" + String(i)),
                messageId: CommentMessageId.make("scale-m" + String(i)),
                anchor: { kind: "page", pageId: PageId.make("canvas"), x: i * 10, y: 20 },
                body: "Bounded log note " + String(i),
                attachments: [],
              }),
            ),
          }),
        );
      }

      await Promise.all(
        [2, 3, 4, 5, 6, 7].map(() =>
          alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        ),
      );

      // Client far behind (lastCommentSeq = 1, pruned) -> falls back to full sync without image dataUrls!
      const { client: farBehind, sync: farBehindSync } = await joinRoom(
        server,
        team.roomId,
        "bob-far-behind",
        team.bob.token,
        "Bob",
        "#e04f5f",
        1,
      );

      expect(farBehindSync.commentSeq).toBe(7);
      expect(farBehindSync.threads).toHaveLength(7);
      expect(farBehindSync.events).toEqual([]);

      const syncedT1 = farBehindSync.threads?.find(
        (t) => t.id === CommentThreadId.make("scale-t1"),
      );

      expect(syncedT1?.messages[0]?.attachments[0]?.dataUrl).toBeUndefined();

      // Client within bounded window (lastCommentSeq = 5) -> incremental events [6, 7] only!
      const { client: recentClient, sync: recentSync } = await joinRoom(
        server,
        team.roomId,
        "bob-recent",
        team.bob.token,
        "Bob",
        "#e04f5f",
        5,
      );

      expect(recentSync.commentSeq).toBe(7);
      expect(recentSync.threads).toBeNull();
      expect(recentSync.events.map((e) => e.seq)).toEqual([6, 7]);

      // 5. Deduplication STILL works after event #1 was pruned from comment_events!
      alice.send(ClientMessage.cases.PushComment.make({ mutation: firstMutation }));
      const dedupSync = await alice.nextMessage((m) => Predicate.isTagged(m, "CommentsSync"));
      expect(Predicate.isTagged(dedupSync, "CommentsSync")).toBe(true);

      if (Predicate.isTagged(dedupSync, "CommentsSync")) {
        expect(dedupSync.ackedOpId).toEqual(firstMutation.opId);
        expect(dedupSync.threads).toHaveLength(7);
      }

      // 6. Deleting thread 1 removes its attachment row so lazy HTTP GET returns 404!
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-scale",
            8,
            CommentAction.cases.DeleteMessage.make({
              threadId: CommentThreadId.make("scale-t1"),
              messageId: CommentMessageId.make("scale-m1"),
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      const deletedAttRes = await fetch(attUrl, {
        headers: { Authorization: "Bearer " + team.alice.token },
      });

      expect(deletedAttRes.status).toBe(404);

      await Promise.all([alice.close(), farBehind.close(), recentClient.close()]);
    } finally {
      await server.close();
      await tmp.remove();
    }
  });

  it("enforces per-room thread, message, attachment-byte limits and a stricter dedicated comment rate limit", async () => {
    const tmp = await createTempDb();

    const server = await startCollabServer({
      dbPath: tmp.dbPath,
      port: 0,
      commentLimits: {
        maxThreadsPerRoom: 2,
        maxMessagesPerRoom: 3,
        maxAttachmentBytesPerRoom: 150,
        maxCommentsPerWindow: 20,
        commentWindowMs: 60_000,
      },
    });

    try {
      const team = await createTeamMemberRoom(server);

      const { client: alice } = await joinRoom(
        server,
        team.roomId,
        "alice-limits",
        team.alice.token,
        "Alice",
        "#6346ed",
      );

      // Thread 1 (1 thread, 1 message, ~68 bytes PNG).
      const t1 = CommentThreadId.make("lim-t1");

      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-limits",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: t1,
              messageId: CommentMessageId.make("lim-m1"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 10 },
              body: "First thread",
              attachments: [
                {
                  id: CommentAttachmentId.make("lim-att-1"),
                  name: "small1.png",
                  mimeType: "image/png",
                  dataUrl: VALID_PNG_DATA_URL,
                },
              ],
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Thread 2 (2 threads, 2 messages).
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-limits",
            2,
            CommentAction.cases.CreateThread.make({
              threadId: CommentThreadId.make("lim-t2"),
              messageId: CommentMessageId.make("lim-m2"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 20, y: 20 },
              body: "Second thread",
              attachments: [],
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Thread 3 exceeds maxThreadsPerRoom (2) -> rejected with LimitExceeded and clear message!
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-limits",
            3,
            CommentAction.cases.CreateThread.make({
              threadId: CommentThreadId.make("lim-t3"),
              messageId: CommentMessageId.make("lim-m3"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 30, y: 30 },
              body: "Third thread",
              attachments: [],
            }),
          ),
        }),
      );

      const threadLimitReject = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(
        Predicate.isTagged(threadLimitReject, "CommentRejected") && threadLimitReject.reason,
      ).toBe("LimitExceeded");

      expect(
        Predicate.isTagged(threadLimitReject, "CommentRejected") && threadLimitReject.message,
      ).toContain("thread");

      // Reply with oversized attachment (~128 bytes + existing ~68 > 150 byte room cap) -> rejected with LimitExceeded!
      const bigPng = Buffer.alloc(128, 0x22);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).copy(bigPng, 0);

      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-limits",
            4,
            CommentAction.cases.AddReply.make({
              threadId: t1,
              messageId: CommentMessageId.make("lim-m-att"),
              body: "Too much attachment storage",
              attachments: [
                {
                  id: CommentAttachmentId.make("lim-att-2"),
                  name: "big.png",
                  mimeType: "image/png",
                  dataUrl: "data:image/png;base64," + bigPng.toString("base64"),
                },
              ],
            }),
          ),
        }),
      );

      const attLimitReject = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(Predicate.isTagged(attLimitReject, "CommentRejected") && attLimitReject.reason).toBe(
        "LimitExceeded",
      );

      // Reply #3 succeeds (3 messages total), Reply #4 exceeds maxMessagesPerRoom (3)!
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-limits",
            5,
            CommentAction.cases.AddReply.make({
              threadId: t1,
              messageId: CommentMessageId.make("lim-m-ok"),
              body: "Third message overall",
              attachments: [],
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-limits",
            6,
            CommentAction.cases.AddReply.make({
              threadId: t1,
              messageId: CommentMessageId.make("lim-m-over"),
              body: "Fourth message overall",
              attachments: [],
            }),
          ),
        }),
      );

      const msgLimitReject = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(Predicate.isTagged(msgLimitReject, "CommentRejected") && msgLimitReject.reason).toBe(
        "LimitExceeded",
      );

      await alice.close();
    } finally {
      await server.close();
      await tmp.remove();
    }

    // Separate, stricter comment rate limit (3 comments per window, distinct from 60/s patch limit).
    const tmp2 = await createTempDb();

    const rateServer = await startCollabServer({
      dbPath: tmp2.dbPath,
      port: 0,
      commentLimits: {
        maxCommentsPerWindow: 3,
        commentWindowMs: 60_000,
      },
    });

    try {
      const team2 = await createTeamMemberRoom(rateServer);

      const { client: aliceTab1 } = await joinRoom(
        rateServer,
        team2.roomId,
        "rate-tab-1",
        team2.alice.token,
        "Alice",
        "#6346ed",
      );

      const { client: aliceTab2 } = await joinRoom(
        rateServer,
        team2.roomId,
        "rate-tab-2",
        team2.alice.token,
        "Alice",
        "#6346ed",
      );

      // 3 comments from tab 1 succeed.
      for (let i = 1; i <= 3; i += 1) {
        aliceTab1.send(
          ClientMessage.cases.PushComment.make({
            mutation: makeMutation(
              "rate-tab-1",
              i,
              CommentAction.cases.CreateThread.make({
                threadId: CommentThreadId.make("rate-t" + String(i)),
                messageId: CommentMessageId.make("rate-m" + String(i)),
                anchor: { kind: "page", pageId: PageId.make("canvas"), x: i * 10, y: 10 },
                body: "Note " + String(i),
                attachments: [],
              }),
            ),
          }),
        );
      }

      await Promise.all(
        [1, 2, 3].map(() => aliceTab1.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"))),
      );

      // 4th comment from Alice's SECOND tab is still rate-limited (keyed by room + principalId)!
      aliceTab2.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "rate-tab-2",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: CommentThreadId.make("rate-t4"),
              messageId: CommentMessageId.make("rate-m4"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 40, y: 10 },
              body: "Over rate limit",
              attachments: [],
            }),
          ),
        }),
      );

      const rateReject = await aliceTab2.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(Predicate.isTagged(rateReject, "CommentRejected") && rateReject.reason).toBe(
        "RateLimited",
      );

      expect(Predicate.isTagged(rateReject, "CommentRejected") && rateReject.message).toContain(
        "wait",
      );

      await Promise.all([aliceTab1.close(), aliceTab2.close()]);
    } finally {
      await rateServer.close();
      await tmp2.remove();
    }
  });

  it("rejects client-spoofed UpdateAnchorFallback and computes orphaned pin fallbacks on the server when a layer is deleted", async () => {
    const tmp = await createTempDb();
    const server = await startCollabServer({ dbPath: tmp.dbPath, port: 0 });

    try {
      const pageId = PageId.make("canvas");
      const cardId = LayerId.make("card-target");

      const design: DesignFile = {
        version: 2,
        name: "Fallback Doc",
        activePageId: pageId,
        pages: [
          {
            id: pageId,
            name: "Page 1",
            layers: [
              {
                ...newLayer(cardId, "Rectangle", { x: 100, y: 80, width: 120, height: 60 }),
                name: "Target Card",
              },
            ],
          },
        ],
      };

      const team = await createTeamMemberRoom(server, design);

      const { client: alice } = await joinRoom(
        server,
        team.roomId,
        "alice-fb",
        team.alice.token,
        "Alice",
        "#6346ed",
      );

      const { client: bob } = await joinRoom(
        server,
        team.roomId,
        "bob-fb",
        team.bob.token,
        "Bob",
        "#e04f5f",
      );

      // 1. Alice anchors a comment at the center (offsetX = 0.5, offsetY = 0.5) of Target Card.
      const threadId = CommentThreadId.make("fb-thread-1");

      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-fb",
            1,
            CommentAction.cases.CreateThread.make({
              threadId,
              messageId: CommentMessageId.make("fb-msg-1"),
              anchor: {
                kind: "layer",
                layerId: cardId,
                offsetX: 0.5,
                offsetY: 0.5,
                fallbackPageId: pageId,
                fallbackX: 160,
                fallbackY: 110,
                layerName: "Target Card",
              },
              body: "Pinned to card center",
              attachments: [],
            }),
          ),
        }),
      );

      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));
      await bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // 2. Viewer Bob tries to spoof the pin's fallback position -> rejected with Unauthorized!
      bob.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-fb",
            1,
            CommentAction.cases.UpdateAnchorFallback.make({
              threadId,
              fallbackPageId: pageId,
              fallbackX: 9999,
              fallbackY: 9999,
            }),
          ),
        }),
      );

      const viewerSpoofReject = await bob.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(
        Predicate.isTagged(viewerSpoofReject, "CommentRejected") && viewerSpoofReject.reason,
      ).toBe("Unauthorized");

      // 3. Even Editor Alice cannot push arbitrary client UpdateAnchorFallback (clients can't fight over it!).
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-fb",
            2,
            CommentAction.cases.UpdateAnchorFallback.make({
              threadId,
              fallbackPageId: pageId,
              fallbackX: 7777,
              fallbackY: 7777,
            }),
          ),
        }),
      );

      const editorSpoofReject = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(
        Predicate.isTagged(editorSpoofReject, "CommentRejected") && editorSpoofReject.reason,
      ).toBe("Unauthorized");

      // 4. Alice moves Target Card to (300, 200) and resizes width to 200 (center = 400, 230).
      const movePatch: SyncPatch = {
        opId: { clientId: ClientId.make("alice-fb"), seq: OperationSeq.make(1) },
        ops: [
          { op: "layer.set", id: cardId, set: { field: "x", value: 300 } },
          { op: "layer.set", id: cardId, set: { field: "y", value: 200 } },
          { op: "layer.set", id: cardId, set: { field: "width", value: 200 } },
        ],
      };

      alice.send(ClientMessage.cases.PushPatch.make({ patch: movePatch }));
      await alice.nextMessage((m) => Predicate.isTagged(m, "PatchAccepted"));
      await bob.nextMessage((m) => Predicate.isTagged(m, "PatchAccepted"));

      // 5. Alice deletes Target Card -> server computes exact last center (400, 230) and broadcasts ONE UpdateAnchorFallback!
      const deletePatch: SyncPatch = {
        opId: { clientId: ClientId.make("alice-fb"), seq: OperationSeq.make(2) },
        ops: [{ op: "layer.alive", id: cardId, value: false }],
      };

      alice.send(ClientMessage.cases.PushPatch.make({ patch: deletePatch }));
      await alice.nextMessage((m) => Predicate.isTagged(m, "PatchAccepted"));

      const fallbackOnAlice = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentAccepted"),
      );

      const fallbackOnBob = await bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      expect(Predicate.isTagged(fallbackOnAlice, "CommentAccepted")).toBe(true);
      expect(Predicate.isTagged(fallbackOnBob, "CommentAccepted")).toBe(true);

      if (
        Predicate.isTagged(fallbackOnAlice, "CommentAccepted") &&
        Predicate.isTagged(fallbackOnAlice.event.action, "UpdateAnchorFallback")
      ) {
        expect(fallbackOnAlice.event.action.fallbackPageId).toBe(pageId);
        expect(fallbackOnAlice.event.action.fallbackX).toBeCloseTo(400, 5);
        expect(fallbackOnAlice.event.action.fallbackY).toBeCloseTo(230, 5);
      } else {
        throw new Error("Expected server-computed UpdateAnchorFallback event");
      }

      // Fresh join confirms persisted fallback coordinates in SQLite match (400, 230).
      const threads = await Effect.runPromise(server.commentStore.listThreads(team.roomId));
      const anchor = threads[0]?.anchor;
      expect(anchor?.kind).toBe("layer");

      if (anchor?.kind === "layer") {
        expect(anchor.fallbackX).toBeCloseTo(400, 5);
        expect(anchor.fallbackY).toBeCloseTo(230, 5);
      }

      await Promise.all([alice.close(), bob.close()]);
    } finally {
      await server.close();
      await tmp.remove();
    }
  });

  it("enforces DeleteThread permissions (author, admin, demoted offline, non-author replier, viewer, anonymous) and keeps unrelated data", async () => {
    const tmp = await createTempDb();
    const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });

    try {
      const team = await createTeamMemberRoom(server);

      // Add a second editor (Carol) and a second admin (Dana) who will later be demoted.
      const extras = await Effect.runPromise(
        Effect.gen(function* () {
          const carol = yield* server.store.exclusive(
            server.members.upsertMemberAndIssueSessionTx({
              teamId: team.teamId,
              email: EmailAddress.make("carol@example.test"),
              displayName: "Carol",
              role: "editor",
            }),
          );

          const dana = yield* server.store.exclusive(
            server.members.upsertMemberAndIssueSessionTx({
              teamId: team.teamId,
              email: EmailAddress.make("dana@example.test"),
              displayName: "Dana",
              role: "admin",
            }),
          );

          return {
            carol: { member: carol.member, token: Redacted.value(carol.sessionToken) },
            dana: { member: dana.member, token: Redacted.value(dana.sessionToken) },
          };
        }),
      );

      const { client: alice } = await joinRoom(
        server,
        team.roomId,
        "alice-del",
        team.alice.token,
        "Alice",
        "#6346ed",
      );

      const { client: bob } = await joinRoom(
        server,
        team.roomId,
        "bob-del",
        team.bob.token,
        "Bob",
        "#e04f5f",
      );

      const { client: carol } = await joinRoom(
        server,
        team.roomId,
        "carol-del",
        extras.carol.token,
        "Carol",
        "#0f9d7a",
      );

      const { client: admin } = await joinRoom(
        server,
        team.roomId,
        "admin-del",
        team.admin.token,
        "Ada",
        "#2563eb",
      );

      const { client: anon } = await joinRoom(
        server,
        team.roomId,
        "anon-del",
        team.shareToken,
        "Guest",
        "#d97706",
      );

      const tAlice = CommentThreadId.make("t-alice-owned");
      const tBobViewer = CommentThreadId.make("t-bob-viewer-owned");
      const tKeep = CommentThreadId.make("t-keep-intact");
      const attAlice = CommentAttachmentId.make("att-alice-del");
      const attKeep = CommentAttachmentId.make("att-keep-intact");

      // Alice creates tAlice with an attachment; Carol (editor) and Bob (viewer) reply to it.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-del",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: tAlice,
              messageId: CommentMessageId.make("m-alice-1"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 20 },
              body: "Alice's thread to test delete",
              attachments: [
                {
                  id: attAlice,
                  name: "delete-me.png",
                  mimeType: "image/png",
                  dataUrl: VALID_PNG_DATA_URL,
                },
              ],
            }),
          ),
        }),
      );

      await Promise.all([
        alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        carol.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        admin.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        anon.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
      ]);

      carol.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "carol-del",
            1,
            CommentAction.cases.AddReply.make({
              threadId: tAlice,
              messageId: CommentMessageId.make("m-carol-reply"),
              body: "Carol's reply",
              attachments: [],
            }),
          ),
        }),
      );

      await Promise.all([
        alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        carol.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        admin.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        anon.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
      ]);

      // Bob (viewer) creates his own thread tBobViewer.
      bob.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-del",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: tBobViewer,
              messageId: CommentMessageId.make("m-bob-1"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 30, y: 40 },
              body: "Bob viewer's own thread",
              attachments: [],
            }),
          ),
        }),
      );

      await Promise.all([
        alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        carol.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        admin.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        anon.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
      ]);

      // Carol creates tKeep with an attachment that must survive all deletions.
      carol.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "carol-del",
            2,
            CommentAction.cases.CreateThread.make({
              threadId: tKeep,
              messageId: CommentMessageId.make("m-keep-1"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 60, y: 70 },
              body: "Keep this thread",
              attachments: [
                {
                  id: attKeep,
                  name: "keep-me.png",
                  mimeType: "image/png",
                  dataUrl: VALID_PNG_DATA_URL,
                },
              ],
            }),
          ),
        }),
      );

      await Promise.all([
        alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        carol.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        admin.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        anon.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
      ]);

      // 1. Non-author editor/replier (Carol) cannot delete Alice's thread.
      carol.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "carol-del",
            3,
            CommentAction.cases.DeleteThread.make({ threadId: tAlice }),
          ),
        }),
      );

      const carolReject = await carol.nextMessage((m) => Predicate.isTagged(m, "CommentRejected"));
      expect(Predicate.isTagged(carolReject, "CommentRejected") && carolReject.reason).toBe(
        "Unauthorized",
      );

      // 2. Non-author viewer (Bob) cannot delete Alice's thread.
      bob.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-del",
            2,
            CommentAction.cases.DeleteThread.make({ threadId: tAlice }),
          ),
        }),
      );

      const bobReject = await bob.nextMessage((m) => Predicate.isTagged(m, "CommentRejected"));
      expect(Predicate.isTagged(bobReject, "CommentRejected") && bobReject.reason).toBe(
        "Unauthorized",
      );

      // 3. Anonymous share-link visitor cannot delete any thread.
      anon.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "anon-del",
            1,
            CommentAction.cases.DeleteThread.make({ threadId: tAlice }),
          ),
        }),
      );

      const anonReject = await anon.nextMessage((m) => Predicate.isTagged(m, "CommentRejected"));
      expect(Predicate.isTagged(anonReject, "CommentRejected") && anonReject.reason).toBe(
        "Unauthorized",
      );

      // 4. Demoted former admin (Dana) replaying an offline-queued DeleteThread is rejected!
      await Effect.runPromise(
        server.members.updateMemberRole({
          teamId: team.teamId,
          memberId: extras.dana.member.memberId,
          role: "viewer",
        }),
      );

      const { client: dana } = await joinRoom(
        server,
        team.roomId,
        "dana-offline-del",
        extras.dana.token,
        "Dana",
        "#9333ea",
      );

      dana.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "dana-offline-del",
            1,
            CommentAction.cases.DeleteThread.make({ threadId: tAlice }),
          ),
        }),
      );

      const danaReject = await dana.nextMessage((m) => Predicate.isTagged(m, "CommentRejected"));
      expect(Predicate.isTagged(danaReject, "CommentRejected") && danaReject.reason).toBe(
        "Unauthorized",
      );

      // 5. Viewer Bob CAN delete his own thread (first-message author), broadcast live to everyone!
      bob.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-del",
            3,
            CommentAction.cases.DeleteThread.make({ threadId: tBobViewer }),
          ),
        }),
      );

      const bobDeleteEvents = await Promise.all([
        alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        carol.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        admin.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        anon.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        dana.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
      ]);

      for (const msg of bobDeleteEvents) {
        expect(
          Predicate.isTagged(msg, "CommentAccepted") &&
            Predicate.isTagged(msg.event.action, "DeleteThread") &&
            msg.event.action.threadId,
        ).toBe(tBobViewer);
      }

      // 6. Admin Ada (not author) CAN delete Alice's thread (including Carol's reply & Alice's attachment)!
      admin.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "admin-del",
            1,
            CommentAction.cases.DeleteThread.make({ threadId: tAlice }),
          ),
        }),
      );

      await Promise.all([
        alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        bob.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        carol.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        admin.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        anon.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
        dana.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted")),
      ]);

      // Deleted thread's attachment is erased, while unrelated thread and its attachment stay intact.
      const deletedAtt = await Effect.runPromise(
        server.commentStore.getAttachment(team.roomId, attAlice),
      );

      expect(deletedAtt).toBeUndefined();

      const keptAtt = await Effect.runPromise(
        server.commentStore.getAttachment(team.roomId, attKeep),
      );

      expect(keptAtt?.id).toBe(attKeep);

      const remaining = await Effect.runPromise(server.commentStore.listThreads(team.roomId));
      expect(remaining.map((t) => t.id)).toEqual([tKeep]);

      await Promise.all([
        alice.close(),
        bob.close(),
        carol.close(),
        admin.close(),
        anon.close(),
        dana.close(),
      ]);
    } finally {
      await server.close();
      await tmp.remove();
    }
  });

  it("rejects late replies after DeleteThread, survives reconnect/reopen, keeps old clients/DBs working, and hides deleted threads from remote MCP", async () => {
    const tmp = await createTempDb();

    // Simulate an older database created before comment_deleted_threads existed by dropping it after first open.
    const firstServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    let roomId: RoomId;
    let aliceToken: string;
    let bobToken: string;
    let agentToken: string;
    const tDeleted = CommentThreadId.make("t-late-reply-target");
    const tSurviving = CommentThreadId.make("t-surviving");

    try {
      const team = await createTeamMemberRoom(firstServer);
      roomId = team.roomId;
      aliceToken = team.alice.token;
      bobToken = team.bob.token;

      const createdCred = await Effect.runPromise(
        firstServer.agentCredentials.createCredential({
          roomId,
          teamId: team.teamId,
          name: "Comments MCP Agent",
          role: "editor",
          createdByMemberId: team.admin.member.memberId,
        }),
      );

      agentToken = Redacted.value(createdCred.token);

      const { client: alice } = await joinRoom(
        firstServer,
        roomId,
        "alice-race",
        aliceToken,
        "Alice",
        "#6346ed",
      );

      // Seq 1: Alice creates tDeleted.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-race",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: tDeleted,
              messageId: CommentMessageId.make("m-del-root"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 20, y: 20 },
              body: "Soon deleted",
              attachments: [],
            }),
          ),
        }),
      );
      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Seq 2: Alice creates tSurviving.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-race",
            2,
            CommentAction.cases.CreateThread.make({
              threadId: tSurviving,
              messageId: CommentMessageId.make("m-surv-root"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 80, y: 80 },
              body: "Still here",
              attachments: [],
            }),
          ),
        }),
      );
      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Seq 3: Alice deletes tDeleted.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-race",
            3,
            CommentAction.cases.DeleteThread.make({ threadId: tDeleted }),
          ),
        }),
      );
      await alice.nextMessage((m) => Predicate.isTagged(m, "CommentAccepted"));

      // Retrying the DeleteThread opId deduplicates cleanly with ackedOpId and full sanitized snapshot.
      const retryDeleteOp = makeMutation(
        "alice-race",
        3,
        CommentAction.cases.DeleteThread.make({ threadId: tDeleted }),
      );

      alice.send(ClientMessage.cases.PushComment.make({ mutation: retryDeleteOp }));
      const retrySync = await alice.nextMessage((m) => Predicate.isTagged(m, "CommentsSync"));
      expect(Predicate.isTagged(retrySync, "CommentsSync")).toBe(true);

      if (Predicate.isTagged(retrySync, "CommentsSync")) {
        expect(retrySync.ackedOpId).toEqual(retryDeleteOp.opId);
        expect(retrySync.threads?.map((t) => t.id)).toEqual([tSurviving]);
        expect(retrySync.events).toEqual([]);
      }

      // Bob reconnects from seq 2 (before deletion) -> receives a full snapshot with NO DeleteThread event
      // (so even an older client that does not understand DeleteThread decodes cleanly!).
      const { client: bob, sync: bobSync } = await joinRoom(
        firstServer,
        roomId,
        "bob-race",
        bobToken,
        "Bob",
        "#e04f5f",
        2,
      );

      expect(bobSync.threads?.map((t) => t.id)).toEqual([tSurviving]);
      expect(bobSync.events).toEqual([]);

      // Bob's late/offline reply to tDeleted is rejected with NotFound and clear deleted message.
      bob.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "bob-race",
            1,
            CommentAction.cases.AddReply.make({
              threadId: tDeleted,
              messageId: CommentMessageId.make("m-late-reply"),
              body: "Late reply after delete",
              attachments: [],
            }),
          ),
        }),
      );

      const lateReject = await bob.nextMessage((m) => Predicate.isTagged(m, "CommentRejected"));
      expect(Predicate.isTagged(lateReject, "CommentRejected")).toBe(true);

      if (Predicate.isTagged(lateReject, "CommentRejected")) {
        expect(lateReject.reason).toBe("NotFound");
        expect(lateReject.message).toMatch(/deleted/i);
      }

      // Replaying the original CreateThread opId (seq 1) must NOT resurrect the deleted thread.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-race",
            1,
            CommentAction.cases.CreateThread.make({
              threadId: tDeleted,
              messageId: CommentMessageId.make("m-del-root"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 20, y: 20 },
              body: "Soon deleted",
              attachments: [],
            }),
          ),
        }),
      );

      const createReplaySync = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentsSync"),
      );

      expect(
        Predicate.isTagged(createReplaySync, "CommentsSync") &&
          createReplaySync.threads?.map((t) => t.id),
      ).toEqual([tSurviving]);

      // A brand-new CreateThread attempting to reuse the deleted threadId is also rejected.
      alice.send(
        ClientMessage.cases.PushComment.make({
          mutation: makeMutation(
            "alice-race",
            99,
            CommentAction.cases.CreateThread.make({
              threadId: tDeleted,
              messageId: CommentMessageId.make("m-resurrect"),
              anchor: { kind: "page", pageId: PageId.make("canvas"), x: 20, y: 20 },
              body: "Trying to resurrect",
              attachments: [],
            }),
          ),
        }),
      );

      const resurrectReject = await alice.nextMessage((m) =>
        Predicate.isTagged(m, "CommentRejected"),
      );

      expect(Predicate.isTagged(resurrectReject, "CommentRejected") && resurrectReject.reason).toBe(
        "InvalidComment",
      );

      await Promise.all([alice.close(), bob.close()]);
    } finally {
      await firstServer.close();
    }

    // Reopen server on the same SQLite DB: deletion and tombstone persist across restarts,
    // and remote MCP tools must never list or return the deleted thread.
    const reopened = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });

    try {
      const threadsAfterReopen = await Effect.runPromise(reopened.commentStore.listThreads(roomId));
      expect(threadsAfterReopen.map((t) => t.id)).toEqual([tSurviving]);

      const transport = new StreamableHTTPClientTransport(new URL(reopened.mcpUrl), {
        requestInit: {
          headers: { Authorization: "Bearer " + agentToken },
        },
      });

      const mcpClient = new Client({ name: "comments-delete-test", version: "1.0.0" });
      await mcpClient.connect(transport);

      try {
        const listed = await mcpClient.callTool({ name: "list_comment_threads", arguments: {} });
        expect(listed.isError).not.toBe(true);
        const listText = JSON.stringify(listed.content);
        expect(listText).toContain(tSurviving);
        expect(listText).not.toContain(tDeleted);

        const authorsRes = await mcpClient.callTool({
          name: "list_comment_thread_authors",
          arguments: {},
        });

        expect(authorsRes.isError).not.toBe(true);

        const authorsData = Schema.decodeUnknownSync(
          Schema.Struct({
            total: Schema.Int,
            authors: Schema.Array(Schema.Struct({ threadCount: Schema.Int })),
          }),
        )(authorsRes.structuredContent);

        expect(authorsData.total).toBe(1);
        expect(authorsData.authors[0]?.threadCount).toBe(1);

        const fetched = await mcpClient.callTool({
          name: "get_comment_thread",
          arguments: { threadId: tDeleted },
        });

        expect(fetched.isError).toBe(true);
        expect(JSON.stringify(fetched.content)).toContain("CommentThreadNotFound");

        const statusRes = await mcpClient.callTool({
          name: "set_comment_thread_status",
          arguments: { threadId: tDeleted, status: "resolved" },
        });

        expect(statusRes.isError).toBe(true);
        expect(JSON.stringify(statusRes.content)).toContain("CommentThreadNotFound");
      } finally {
        await mcpClient.close();
      }

      // Legacy DB upgrade: dropping comment_deleted_threads simulates an older room DB; reopening recreates it cleanly.
      reopened.store.database.exec("DROP TABLE comment_deleted_threads");
    } finally {
      await reopened.close();
    }

    const upgraded = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });

    try {
      const threadsAfterUpgrade = await Effect.runPromise(
        upgraded.commentStore.listThreads(roomId),
      );

      expect(threadsAfterUpgrade.map((t) => t.id)).toEqual([tSurviving]);
    } finally {
      await upgraded.close();
      await tmp.remove();
    }
  });
});
