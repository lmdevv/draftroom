import { DatabaseSync } from "node:sqlite";
import { afterEach, assert, describe, it } from "vitest";
import { Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { WebSocket } from "ws";
import {
  ClientId,
  ClientMessage,
  designToReplica,
  fromSheet,
  LayerId,
  newLayer,
  OperationSeq,
  PrincipalId,
  RoomId,
  ServerMessage,
  ServerSeq,
  type DesignFile,
  type OpId,
  type PageId,
  type PresencePayload,
  type SyncPatch,
} from "@draftroom/core";
import { Service as AccessService, type Interface as AccessInterface } from "./access.ts";
import {
  MailDeliveryError,
  type InviteMailMessage,
  type MailSenderInterface,
} from "./mail-sink.ts";
import { startCollabServer, type CollabServer } from "./server.ts";
import { createTempDb } from "./temp-db.ts";

const encodeClientMessage = Schema.encodeSync(Schema.fromJsonString(ClientMessage));

const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const CreateRoomJson = Schema.Struct({
  roomId: RoomId,
  teamId: Schema.NonEmptyString,
  linkAccess: Schema.Literals(["team", "anyone"]),
  shareLink: Schema.Struct({
    linkId: Schema.NonEmptyString,
    token: Schema.NonEmptyString,
  }),
  sessionToken: Schema.NonEmptyString,
  member: Schema.Struct({
    memberId: Schema.NonEmptyString,
    principalId: Schema.NonEmptyString,
    email: Schema.NonEmptyString,
    displayName: Schema.NonEmptyString,
    role: Schema.Literals(["admin", "editor", "viewer"]),
  }),
});

const AcceptInviteJson = Schema.Struct({
  invitationId: Schema.NonEmptyString,
  teamId: Schema.NonEmptyString,
  teamName: Schema.NonEmptyString,
  roomId: Schema.NullOr(RoomId),
  sessionToken: Schema.NonEmptyString,
  member: Schema.Struct({
    memberId: Schema.NonEmptyString,
    principalId: Schema.NonEmptyString,
    email: Schema.NonEmptyString,
    displayName: Schema.NonEmptyString,
    role: Schema.Literals(["admin", "editor", "viewer"]),
  }),
});

const InviteCreateJson = Schema.Struct({
  created: Schema.Array(
    Schema.Struct({
      invitationId: Schema.NonEmptyString,
      email: Schema.NonEmptyString,
      role: Schema.Literals(["admin", "editor", "viewer"]),
    }),
  ),
  skipped: Schema.Array(
    Schema.Struct({
      email: Schema.NonEmptyString,
      reason: Schema.Literals(["duplicate_in_batch", "already_member", "already_invited"]),
    }),
  ),
  deliveryFailures: Schema.Array(
    Schema.Struct({
      email: Schema.NonEmptyString,
      reason: Schema.String,
    }),
  ),
});

const PatchSharingJson = Schema.Struct({
  roomId: RoomId,
  linkAccess: Schema.Literals(["team", "anyone"]),
  shareLink: Schema.optionalKey(
    Schema.Struct({
      linkId: Schema.NonEmptyString,
      token: Schema.NonEmptyString,
    }),
  ),
});

const decodeCreateRoom = Schema.decodeUnknownSync(CreateRoomJson);

const decodeAcceptInvite = Schema.decodeUnknownSync(AcceptInviteJson);

const decodeInviteCreate = Schema.decodeUnknownSync(InviteCreateJson);

const decodePatchSharing = Schema.decodeUnknownSync(PatchSharingJson);

function starterDesign(): DesignFile {
  const frame = newLayer(LayerId.make("frame-1"), "Frame", { x: 0, y: 0, width: 400, height: 300 });

  const rect = newLayer(
    LayerId.make("rect-1"),
    "Rectangle",
    { x: 20, y: 30, width: 100, height: 80 },
    frame.id,
  );

  return fromSheet({ version: 1, name: "Shared Doc", layers: [frame, rect] });
}

function makePresence(name: string, pageId: PageId): PresencePayload {
  return {
    name,
    color: "#6346ed",
    kind: "user",
    pageId,
    cursor: { x: 10, y: 20 },
    selection: [],
  };
}

function makeOpId(clientId: string, seq: number): OpId {
  return { clientId: ClientId.make(clientId), seq: OperationSeq.make(seq) };
}

function extractInviteTokenFromUrl(inviteUrl: string): string {
  const hashIndex = inviteUrl.indexOf("#");
  assert.isAbove(hashIndex, 0, "Invite link must place token in URL fragment, never query string");
  assert.isFalse(inviteUrl.includes("?token="), "Invite link must never put token in query string");
  const params = new URLSearchParams(inviteUrl.slice(hashIndex + 1));
  const token = params.get("invite");
  assert.isNotNull(token);

  return token;
}

class SocketHelper {
  readonly ws: WebSocket;
  private readonly inbox: ServerMessage[] = [];
  private readonly waiters: ((msg: ServerMessage) => void)[] = [];
  private closedResult: { readonly code: number; readonly reason: string } | null = null;
  private readonly closeWaiters: ((result: {
    readonly code: number;
    readonly reason: string;
  }) => void)[] = [];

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

    this.ws.on("close", (code, reasonBuf) => {
      const result = { code, reason: reasonBuf.toString("utf8") };
      this.closedResult = result;

      for (const waiter of this.closeWaiters) waiter(result);
      this.closeWaiters.length = 0;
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

  waitClose(timeoutMs = 3000): Promise<{ readonly code: number; readonly reason: string }> {
    if (this.closedResult !== null) return Promise.resolve(this.closedResult);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for WS close")),
        timeoutMs,
      );

      this.closeWaiters.push((result) => {
        clearTimeout(timer);
        resolve(result);
      });
    });
  }

  close(): void {
    this.ws.close();
  }
}

async function createSharedRoom(
  server: CollabServer,
  design: DesignFile,
  linkAccess: "team" | "anyone" = "anyone",
) {
  assert.isNotNull(server.adminToken);

  const resp = await fetch(server.url + "/api/rooms", {
    method: "POST",
    headers: {
      Origin: "http://127.0.0.1:4175",
      "Content-Type": "application/json",
      Authorization: "Bearer " + Redacted.value(server.adminToken),
    },
    body: JSON.stringify({
      design,
      teamName: "Design Team",
      ownerName: "Alice Admin",
      ownerEmail: "alice@example.test",
      linkAccess,
    }),
  });

  assert.strictEqual(resp.status, 201);

  return decodeCreateRoom(await resp.json());
}

describe("sharing, roles, invitations, and security enforcement", () => {
  const cleanups: (() => Promise<void>)[] = [];
  const sockets: SocketHelper[] = [];

  afterEach(async () => {
    for (const sock of sockets) sock.close();
    sockets.length = 0;

    const toRun = cleanups.splice(0, cleanups.length).toReversed();
    await toRun.reduce<Promise<void>>((chain, fn) => chain.then(() => fn()), Promise.resolve());
  });

  async function spawn(
    options: Partial<Parameters<typeof startCollabServer>[0]> = {},
  ): Promise<{ readonly server: CollabServer; readonly dbPath: string }> {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);

    const server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      ...options,
    });

    cleanups.push(() => server.close());

    return { server, dbPath: tmp.dbPath };
  }

  function connect(wsUrl: string, origin = "http://127.0.0.1:4175"): SocketHelper {
    const sock = new SocketHelper(wsUrl, { Origin: origin });
    sockets.push(sock);

    return sock;
  }

  it("blocks viewer patches sent directly over the socket, enforces room isolation, and rejects disallowed origins", async () => {
    const { server } = await spawn();
    const doc = starterDesign();
    const pageId = doc.pages[0].id;
    const roomA = await createSharedRoom(server, doc, "anyone");
    const roomB = await createSharedRoom(server, doc, "anyone");

    // 1. Disallowed origin rejected on HTTP and WebSocket.
    const badHttp = await fetch(server.url + "/api/rooms/" + roomA.roomId + "/sharing", {
      headers: {
        Origin: "https://evil.example",
        Authorization: "Bearer " + roomA.sessionToken,
      },
    });

    assert.strictEqual(badHttp.status, 403);

    const badWs = new WebSocket(server.wsUrl, { headers: { Origin: "https://evil.example" } });

    const wsRejected = await new Promise<boolean>((resolve) => {
      badWs.once("unexpected-response", (_req, res) => {
        resolve(res.statusCode === 403);
      });
      badWs.once("open", () => {
        badWs.close();
        resolve(false);
      });
      badWs.once("error", () => resolve(true));
    });

    assert.isTrue(wsRejected);

    // 2. Anonymous visitor joins Room A with share link -> role is strictly "viewer" & direct PushPatch is rejected!
    const guest = connect(server.wsUrl);
    await guest.open();

    guest.send(
      ClientMessage.cases.Join.make({
        roomId: roomA.roomId,
        clientId: ClientId.make("guest-1"),
        token: roomA.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Guest", pageId),
      }),
    );

    const welcome = await guest.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Welcome",
    );

    assert.strictEqual(welcome.role, "viewer");
    assert.strictEqual(welcome.isAnonymous, true);
    assert.strictEqual(welcome.principalId, "anon:guest-1");

    const illegalPatch: SyncPatch = {
      opId: makeOpId("guest-1", 1),
      ops: [{ op: "layer.set", id: LayerId.make("rect-1"), set: { field: "x", value: 999 } }],
    };

    guest.send(ClientMessage.cases.PushPatch.make({ patch: illegalPatch }));

    const rejected = await guest.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PatchRejected" }> =>
        Predicate.isTagged(msg, "PatchRejected"),
      "PatchRejected",
    );

    assert.strictEqual(rejected.reason, "Unauthorized");

    // 3. Using Room A's share token on Room B is rejected with InvalidLink (4401).
    const crossShare = connect(server.wsUrl);
    await crossShare.open();

    crossShare.send(
      ClientMessage.cases.Join.make({
        roomId: roomB.roomId,
        clientId: ClientId.make("cross-1"),
        token: roomA.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Cross", pageId),
      }),
    );

    const crossErr = await crossShare.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "ServerError" }> =>
        Predicate.isTagged(msg, "ServerError"),
      "ServerError",
    );

    assert.strictEqual(crossErr.code, "InvalidLink");
    const crossClosed = await crossShare.waitClose();
    assert.strictEqual(crossClosed.code, 4401);

    // 4. Using Room A's admin session token on Room B (a different team) is denied (TeamOnly / 4403).
    const crossMember = connect(server.wsUrl);
    await crossMember.open();

    crossMember.send(
      ClientMessage.cases.Join.make({
        roomId: roomB.roomId,
        clientId: ClientId.make("cross-member"),
        token: roomA.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice", pageId),
      }),
    );

    const crossMemberErr = await crossMember.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "ServerError" }> =>
        Predicate.isTagged(msg, "ServerError"),
      "ServerError",
    );

    assert.strictEqual(crossMemberErr.code, "TeamOnly");
    const crossMemberClosed = await crossMember.waitClose();
    assert.strictEqual(crossMemberClosed.code, 4403);
  });

  it("handles bulk invite deduplication, file mail sink, one-time atomic acceptance, and rejects invitation reuse", async () => {
    const { server } = await spawn();
    const doc = starterDesign();
    const room = await createSharedRoom(server, doc, "team");

    // Bulk invite with duplicate in batch + existing admin member + 2 new addresses (only example.test / example.com).
    const invResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [
          { email: "bob@example.test", displayName: "Bob Editor", role: "editor" },
          { email: "BOB@example.test", role: "viewer" },
          { email: "alice@example.test", role: "editor" },
          { email: "carol@example.com", displayName: "Carol Viewer", role: "viewer" },
        ],
      }),
    });

    assert.strictEqual(invResp.status, 201);
    const created = decodeInviteCreate(await invResp.json());
    assert.strictEqual(created.created.length, 2);
    assert.strictEqual(created.deliveryFailures.length, 0);
    assert.deepStrictEqual(created.skipped, [
      { email: "bob@example.test", reason: "duplicate_in_batch" },
      { email: "alice@example.test", reason: "already_member" },
    ]);

    // Sending again to bob@example.test skips him as already_invited and sends ZERO duplicate mail.
    const repeatResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [{ email: "bob@example.test", role: "editor" }],
      }),
    });

    assert.strictEqual(repeatResp.status, 201);
    const repeated = decodeInviteCreate(await repeatResp.json());
    assert.strictEqual(repeated.created.length, 0);
    assert.deepStrictEqual(repeated.skipped, [
      { email: "bob@example.test", reason: "already_invited" },
    ]);

    // Verify local file mail sink contains exact 2 intended recipients and no duplicates.
    const sentMail = await Effect.runPromise(server.mailSender.readSent);
    assert.strictEqual(sentMail.length, 2);
    assert.deepStrictEqual(sentMail.map((item) => item.to).toSorted(), [
      "bob@example.test",
      "carol@example.com",
    ]);

    const bobMail = sentMail.find((item) => item.to === "bob@example.test");
    assert.isDefined(bobMail);
    const bobInviteToken = extractInviteTokenFromUrl(bobMail.inviteUrl);

    // Inspect does NOT consume the token.
    const inspectResp = await fetch(server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + bobInviteToken,
      },
    });

    assert.strictEqual(inspectResp.status, 200);

    // Concurrent accept attempts: exactly ONE succeeds, the second gets 410 InvitationAlreadyUsed!
    const [acceptA, acceptB] = await Promise.all([
      fetch(server.url + "/api/invitations/accept", {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4175",
          "Content-Type": "application/json",
          Authorization: "Bearer " + bobInviteToken,
        },
        body: JSON.stringify({ displayName: "Bob Designer" }),
      }),
      fetch(server.url + "/api/invitations/accept", {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4175",
          "Content-Type": "application/json",
          Authorization: "Bearer " + bobInviteToken,
        },
        body: JSON.stringify({ displayName: "Bob Replay" }),
      }),
    ]);

    const statuses = [acceptA.status, acceptB.status].toSorted((a, b) => a - b);
    assert.deepStrictEqual(statuses, [200, 410]);

    const winnerResp = acceptA.status === 200 ? acceptA : acceptB;
    const accepted = decodeAcceptInvite(await winnerResp.json());
    assert.strictEqual(accepted.member.role, "editor");
    assert.strictEqual(accepted.member.email, "bob@example.test");

    // Sequential reuse also fails with 410.
    const reuseResp = await fetch(server.url + "/api/invitations/accept", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + bobInviteToken,
      },
    });

    assert.strictEqual(reuseResp.status, 410);
  });

  it("enforces live role downgrade, member removal, and link revocation/expiration immediately on active sockets", async () => {
    let fakeNow = 1_700_000_000_000;
    const { server } = await spawn({ now: () => fakeNow });
    const doc = starterDesign();
    const pageId = doc.pages[0].id;
    const room = await createSharedRoom(server, doc, "anyone");

    // Invite Bob as Editor and accept.
    await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [{ email: "bob@example.test", displayName: "Bob", role: "editor" }],
      }),
    });

    const sent = await Effect.runPromise(server.mailSender.readSent);
    const bobInviteToken = extractInviteTokenFromUrl(sent[0]?.inviteUrl ?? "");

    const acceptResp = await fetch(server.url + "/api/invitations/accept", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + bobInviteToken,
      },
    });

    const bob = decodeAcceptInvite(await acceptResp.json());

    // Bob joins as Editor and commits patch #1.
    const bobSock = connect(server.wsUrl);
    await bobSock.open();

    bobSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("bob-tab"),
        token: bob.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Bob", pageId),
      }),
    );

    const bobWelcome = await bobSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Welcome",
    );

    assert.strictEqual(bobWelcome.role, "editor");
    assert.strictEqual(bobWelcome.principalId, bob.member.principalId);

    // Anonymous guest also joins via public share link.
    const guestSock = connect(server.wsUrl);
    await guestSock.open();

    guestSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("guest-live"),
        token: room.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Guest", pageId),
      }),
    );

    await guestSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Guest Welcome",
    );

    // Bob commits a valid edit while Editor.
    bobSock.send(
      ClientMessage.cases.PushPatch.make({
        patch: {
          opId: makeOpId("bob-tab", 1),
          ops: [{ op: "layer.set", id: LayerId.make("rect-1"), set: { field: "x", value: 55 } }],
        },
      }),
    );

    await bobSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PatchAccepted" }> =>
        Predicate.isTagged(msg, "PatchAccepted"),
      "PatchAccepted",
    );

    // 1. Admin downgrades Bob to Viewer live -> Bob receives RoleChanged immediately and patch #2 is rejected!
    const downgradeResp = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/members/" + bob.member.memberId,
      {
        method: "PATCH",
        headers: {
          Origin: "http://127.0.0.1:4175",
          "Content-Type": "application/json",
          Authorization: "Bearer " + room.sessionToken,
        },
        body: JSON.stringify({ role: "viewer" }),
      },
    );

    assert.strictEqual(downgradeResp.status, 200);

    const roleChanged = await bobSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "RoleChanged" }> =>
        Predicate.isTagged(msg, "RoleChanged"),
      "RoleChanged",
    );

    assert.strictEqual(roleChanged.role, "viewer");

    bobSock.send(
      ClientMessage.cases.PushPatch.make({
        patch: {
          opId: makeOpId("bob-tab", 2),
          ops: [{ op: "layer.set", id: LayerId.make("rect-1"), set: { field: "x", value: 777 } }],
        },
      }),
    );

    const rejectedAfterDowngrade = await bobSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PatchRejected" }> =>
        Predicate.isTagged(msg, "PatchRejected"),
      "PatchRejected",
    );

    assert.strictEqual(rejectedAfterDowngrade.reason, "Unauthorized");

    // 2. Admin rotates share link with a 5-second expiry -> live guest socket is closed with LinkRevoked!
    const rotateResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
      method: "PATCH",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({ rotateShareLink: true, shareLinkExpiresInMs: 5_000 }),
    });

    assert.strictEqual(rotateResp.status, 200);
    const rotated = decodePatchSharing(await rotateResp.json());
    assert.isDefined(rotated.shareLink);

    const guestErr = await guestSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "ServerError" }> =>
        Predicate.isTagged(msg, "ServerError"),
      "Guest ServerError",
    );

    assert.strictEqual(guestErr.code, "LinkRevoked");
    const guestClosed = await guestSock.waitClose();
    assert.strictEqual(guestClosed.code, 4401);

    // Advance clock past 5s expiry -> joining with rotated link returns LinkExpired!
    fakeNow += 10_000;
    const expiredSock = connect(server.wsUrl);
    await expiredSock.open();

    expiredSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("guest-expired"),
        token: rotated.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Expired", pageId),
      }),
    );

    const expiredErr = await expiredSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "ServerError" }> =>
        Predicate.isTagged(msg, "ServerError"),
      "Expired ServerError",
    );

    assert.strictEqual(expiredErr.code, "LinkExpired");

    // 3. Admin removes Bob -> Bob's live socket closes immediately with AccessRevoked (4403)!
    const removeResp = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/members/" + bob.member.memberId,
      {
        method: "DELETE",
        headers: {
          Origin: "http://127.0.0.1:4175",
          Authorization: "Bearer " + room.sessionToken,
        },
      },
    );

    assert.strictEqual(removeResp.status, 200);

    const bobRevoked = await bobSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "ServerError" }> =>
        Predicate.isTagged(msg, "ServerError"),
      "Bob AccessRevoked",
    );

    assert.strictEqual(bobRevoked.code, "AccessRevoked");
    const bobClosed = await bobSock.waitClose();
    assert.strictEqual(bobClosed.code, 4403);
  });

  it("rate-limits brute-force token attempts and invitation bursts", async () => {
    const { server } = await spawn({
      rateLimits: {
        authWindowMs: 60_000,
        maxAuthFailures: 3,
        inviteWindowMs: 60_000,
        maxInvites: 2,
      },
    });

    const doc = starterDesign();
    const room = await createSharedRoom(server, doc, "team");

    // 1. Invitation rate limit: 2 allowed, 3rd returns 429 Too Many Requests.
    const firstBatch = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [
          { email: "one@example.test", role: "viewer" },
          { email: "two@example.test", role: "viewer" },
        ],
      }),
    });

    assert.strictEqual(firstBatch.status, 201);

    const overLimit = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [{ email: "three@example.test", role: "viewer" }],
      }),
    });

    assert.strictEqual(overLimit.status, 429);

    // 2. Brute-force token guessing hits 429 after maxAuthFailures (3).
    const attempts = await Promise.all(
      [0, 1, 2].map((i) =>
        fetch(server.url + "/api/invitations/inspect", {
          method: "POST",
          headers: {
            Origin: "http://127.0.0.1:4175",
            Authorization: "Bearer wrong-guess-" + String(i),
          },
        }),
      ),
    );

    for (const attempt of attempts) {
      assert.strictEqual(attempt.status, 401);
    }

    const blocked = await fetch(server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer wrong-guess-4",
      },
    });

    assert.strictEqual(blocked.status, 429);
  });

  it("opens pre-existing room databases that only contain the original four tables", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);

    // Create a legacy database with ONLY the original ADR 0002 tables and one room + token.
    const legacyDb = new DatabaseSync(tmp.dbPath);

    legacyDb.exec(`
      CREATE TABLE rooms (
        room_id TEXT PRIMARY KEY,
        snapshot_seq INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE patches (
        room_id TEXT NOT NULL,
        server_seq INTEGER NOT NULL,
        client_id TEXT NOT NULL,
        op_seq INTEGER NOT NULL,
        patch_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, server_seq)
      );
      CREATE TABLE op_dedup (
        room_id TEXT NOT NULL,
        client_id TEXT NOT NULL,
        op_seq INTEGER NOT NULL,
        server_seq INTEGER NOT NULL,
        patch_digest TEXT NOT NULL,
        PRIMARY KEY (room_id, client_id, op_seq)
      );
      CREATE TABLE room_tokens (
        token_hash TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
        principal_id TEXT,
        created_at INTEGER NOT NULL
      );
    `);

    const doc = starterDesign();
    const replica = designToReplica(doc);
    const now = Date.now();
    legacyDb
      .prepare(
        "INSERT INTO rooms (room_id, snapshot_seq, snapshot_json, created_at, updated_at) VALUES (?, 0, ?, ?, ?)",
      )
      .run("legacy-room", JSON.stringify(replica), now, now);
    legacyDb.close();

    // Start the upgraded server against that legacy database — must open cleanly!
    const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    cleanups.push(() => server.close());

    const token = await Effect.runPromise(
      server.access.issueToken({ roomId: RoomId.make("legacy-room"), role: "editor" }),
    );

    const sock = connect(server.wsUrl);
    await sock.open();

    sock.send(
      ClientMessage.cases.Join.make({
        roomId: RoomId.make("legacy-room"),
        clientId: ClientId.make("legacy-client"),
        token: Redacted.value(token),
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Legacy User", doc.pages[0].id),
      }),
    );

    const welcome = await sock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Legacy Welcome",
    );

    assert.strictEqual(welcome.role, "editor");
    assert.isDefined(welcome.principalId);
    assert.isNotNull(welcome.snapshot);
  });

  it("re-checks access after a blocked loadRoom for removal, downgrade, link revocation, and team-only", async () => {
    let enteredLoadRoom: (() => void) | null = null;
    let gateReleasePromise: Promise<void> | null = null;

    const { server } = await spawn({
      onBeforeLoadRoom: async () => {
        if (enteredLoadRoom !== null) {
          const notify = enteredLoadRoom;
          enteredLoadRoom = null;
          notify();
        }

        if (gateReleasePromise !== null) {
          const pending = gateReleasePromise;
          gateReleasePromise = null;
          await pending;
        }
      },
    });

    function createBlockedLoadGate() {
      const waitEntered = new Promise<void>((resolve) => {
        enteredLoadRoom = resolve;
      });

      let doRelease: (() => void) | null = null;
      gateReleasePromise = new Promise<void>((resolve) => {
        doRelease = resolve;
      });

      return {
        waitEntered,
        release: () => {
          doRelease?.();
        },
      };
    }

    const doc = starterDesign();
    const pageId = doc.pages[0].id;
    const room = await createSharedRoom(server, doc, "anyone");

    async function inviteAndAccept(email: string, name: string, role: "editor" | "viewer") {
      const before = await Effect.runPromise(server.mailSender.readSent);
      const beforeIds = new Set(before.map((item) => item.id));

      const invResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4175",
          "Content-Type": "application/json",
          Authorization: "Bearer " + room.sessionToken,
        },
        body: JSON.stringify({
          recipients: [{ email, displayName: name, role }],
        }),
      });

      assert.strictEqual(invResp.status, 201);
      const after = await Effect.runPromise(server.mailSender.readSent);
      const mail = after.find((item) => !beforeIds.has(item.id) && item.to === email);
      assert.isDefined(mail);
      const token = extractInviteTokenFromUrl(mail.inviteUrl);

      const acceptResp = await fetch(server.url + "/api/invitations/accept", {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4175",
          Authorization: "Bearer " + token,
        },
      });

      assert.strictEqual(acceptResp.status, 200);

      return decodeAcceptInvite(await acceptResp.json());
    }

    // (a) Member removed while loadRoom is blocked -> rejected with LinkRevoked (4401).
    const bob = await inviteAndAccept("bob-race@example.test", "Bob Race", "editor");
    const gateRemove = createBlockedLoadGate();
    const bobSock = connect(server.wsUrl);
    await bobSock.open();

    bobSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("bob-race-remove"),
        token: bob.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Bob Race", pageId),
      }),
    );

    await gateRemove.waitEntered;

    const removeResp = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/members/" + bob.member.memberId,
      {
        method: "DELETE",
        headers: {
          Origin: "http://127.0.0.1:4175",
          Authorization: "Bearer " + room.sessionToken,
        },
      },
    );

    assert.strictEqual(removeResp.status, 200);
    gateRemove.release();

    const removeMsg = await bobSock.next();

    if (!Predicate.isTagged(removeMsg, "ServerError")) {
      assert.fail("Removed member must not receive Welcome");
    }

    assert.strictEqual(removeMsg.code, "LinkRevoked");
    const bobClosed = await bobSock.waitClose();
    assert.strictEqual(bobClosed.code, 4401);

    // (b) Member downgraded from editor -> viewer while loadRoom is blocked -> receives viewer Welcome and cannot patch.
    const carol = await inviteAndAccept("carol-race@example.test", "Carol Race", "editor");
    const gateDowngrade = createBlockedLoadGate();
    const carolSock = connect(server.wsUrl);
    await carolSock.open();

    carolSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("carol-race-downgrade"),
        token: carol.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Carol Race", pageId),
      }),
    );

    await gateDowngrade.waitEntered;

    const downgradeResp = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/members/" + carol.member.memberId,
      {
        method: "PATCH",
        headers: {
          Origin: "http://127.0.0.1:4175",
          "Content-Type": "application/json",
          Authorization: "Bearer " + room.sessionToken,
        },
        body: JSON.stringify({ role: "viewer" }),
      },
    );

    assert.strictEqual(downgradeResp.status, 200);
    gateDowngrade.release();

    const carolWelcome = await carolSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Carol Welcome",
    );

    assert.strictEqual(carolWelcome.role, "viewer");

    carolSock.send(
      ClientMessage.cases.PushPatch.make({
        patch: {
          opId: makeOpId("carol-race-downgrade", 1),
          ops: [{ op: "layer.set", id: LayerId.make("rect-1"), set: { field: "x", value: 444 } }],
        },
      }),
    );

    const carolReject = await carolSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PatchRejected" }> =>
        Predicate.isTagged(msg, "PatchRejected"),
      "Carol PatchRejected",
    );

    assert.strictEqual(carolReject.reason, "Unauthorized");

    // (c) Share link rotated/revoked while loadRoom is blocked -> guest rejected with LinkRevoked (4401).
    const gateRevoke = createBlockedLoadGate();
    const guestRevokeSock = connect(server.wsUrl);
    await guestRevokeSock.open();

    guestRevokeSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("guest-race-revoke"),
        token: room.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Guest Revoke", pageId),
      }),
    );

    await gateRevoke.waitEntered;

    const rotateResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
      method: "PATCH",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({ rotateShareLink: true }),
    });

    assert.strictEqual(rotateResp.status, 200);
    const rotated = decodePatchSharing(await rotateResp.json());
    assert.isDefined(rotated.shareLink);
    gateRevoke.release();

    const revokeMsg = await guestRevokeSock.next();

    if (!Predicate.isTagged(revokeMsg, "ServerError")) {
      assert.fail("Revoked share link must not receive Welcome");
    }

    assert.strictEqual(revokeMsg.code, "LinkRevoked");
    const revokeClosed = await guestRevokeSock.waitClose();
    assert.strictEqual(revokeClosed.code, 4401);

    // (d) Room switched to team-only while loadRoom is blocked -> guest rejected with TeamOnly (4403).
    const gateTeamOnly = createBlockedLoadGate();
    const guestTeamSock = connect(server.wsUrl);
    await guestTeamSock.open();

    guestTeamSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("guest-race-team"),
        token: rotated.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Guest TeamOnly", pageId),
      }),
    );

    await gateTeamOnly.waitEntered;

    const teamOnlyResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
      method: "PATCH",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({ linkAccess: "team" }),
    });

    assert.strictEqual(teamOnlyResp.status, 200);
    gateTeamOnly.release();

    const teamMsg = await guestTeamSock.next();

    if (!Predicate.isTagged(teamMsg, "ServerError")) {
      assert.fail("Team-only room must not send Welcome to guest");
    }

    assert.strictEqual(teamMsg.code, "TeamOnly");
    const teamClosed = await guestTeamSock.waitClose();
    assert.strictEqual(teamClosed.code, 4403);
  });

  it("closes live WebSocket connections immediately when their share link or member session expires", async () => {
    let fakeNow = 1_700_000_000_000;
    const { server } = await spawn({ now: () => fakeNow, heartbeatIntervalMs: 30 });
    const doc = starterDesign();
    const pageId = doc.pages[0].id;
    const room = await createSharedRoom(server, doc, "anyone");

    // Rotate share link with a 5-second TTL.
    const rotateResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
      method: "PATCH",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({ rotateShareLink: true, shareLinkExpiresInMs: 5_000 }),
    });

    assert.strictEqual(rotateResp.status, 200);
    const rotated = decodePatchSharing(await rotateResp.json());
    assert.isDefined(rotated.shareLink);

    // Connect guest with expiring share link and admin with 30-day session.
    const guestSock = connect(server.wsUrl);
    await guestSock.open();

    guestSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("guest-live-expiry"),
        token: rotated.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Guest Expiring", pageId),
      }),
    );

    await guestSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Guest Welcome",
    );

    const adminSock = connect(server.wsUrl);
    await adminSock.open();

    adminSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("admin-live-expiry"),
        token: room.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice Admin", pageId),
      }),
    );

    await adminSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Admin Welcome",
    );

    // Advance past 5s share-link TTL -> guest socket closes automatically with LinkExpired (4401).
    fakeNow += 6_000;

    const guestErr = await guestSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "ServerError" }> =>
        Predicate.isTagged(msg, "ServerError"),
      "Guest LinkExpired",
    );

    assert.strictEqual(guestErr.code, "LinkExpired");
    const guestClosed = await guestSock.waitClose();
    assert.strictEqual(guestClosed.code, 4401);

    // Advance past 30-day member session TTL -> admin socket closes automatically with LinkExpired (4401).
    fakeNow += 31 * 24 * 60 * 60 * 1000;

    const adminErr = await adminSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "ServerError" }> =>
        Predicate.isTagged(msg, "ServerError"),
      "Admin LinkExpired",
    );

    assert.strictEqual(adminErr.code, "LinkExpired");
    const adminClosed = await adminSock.waitClose();
    assert.strictEqual(adminClosed.code, 4401);
  });

  it("delivers an edit committed while another collaborator is still joining", async () => {
    const authorizeCalls = new Map<string, number>();
    const joinReleased = Promise.withResolvers<void>();
    const joinWaiting = Promise.withResolvers<void>();

    const slowRecheckAccess: AccessInterface = {
      authorize: (input) =>
        Effect.gen(function* () {
          const caller = String(input.clientId);
          const call = (authorizeCalls.get(caller) ?? 0) + 1;
          authorizeCalls.set(caller, call);

          if (caller === "late-joiner" && call === 2) {
            joinWaiting.resolve();
            yield* Effect.promise(() => joinReleased.promise);
          }

          return {
            roomId: input.roomId,
            principalId: PrincipalId.make("principal-" + caller),
            displayName: caller,
            role: "editor" as const,
            isAnonymous: false,
            authSource: { kind: "roomToken" as const, tokenHash: caller },
          };
        }),
      issueToken: () => Effect.succeed(Redacted.make("room-token")),
      revokeToken: () => Effect.void,
    };

    const { server } = await spawn({
      accessLayer: Layer.succeed(AccessService, slowRecheckAccess),
    });

    const doc = starterDesign();
    const pageId = doc.pages[0].id;
    const { roomId } = await server.createRoom({ design: doc });

    const join = (clientId: string) =>
      ClientMessage.cases.Join.make({
        roomId,
        clientId: ClientId.make(clientId),
        token: "room-token",
        lastSeq: ServerSeq.make(0),
        presence: makePresence(clientId, pageId),
      });

    const writer = connect(server.wsUrl);
    await writer.open();
    writer.send(join("writer"));
    await writer.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Writer Welcome",
    );

    const joiner = connect(server.wsUrl);
    await joiner.open();
    joiner.send(join("late-joiner"));
    await joinWaiting.promise;

    writer.send(
      ClientMessage.cases.PushPatch.make({
        patch: {
          opId: makeOpId("writer", 1),
          ops: [{ op: "doc.name", value: "Edited during join" }],
        },
      }),
    );

    const accepted = await writer.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PatchAccepted" }> =>
        Predicate.isTagged(msg, "PatchAccepted"),
      "Writer PatchAccepted",
    );

    joinReleased.resolve();

    const welcome = await joiner.next();
    assert.isTrue(Predicate.isTagged(welcome, "Welcome"));

    const missed = await joiner.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PatchAccepted" }> =>
        Predicate.isTagged(msg, "PatchAccepted"),
      "Joiner PatchAccepted",
    );

    assert.deepStrictEqual(missed.confirmed, accepted.confirmed);
  });

  it("enforces verified member displayName and marks guests in presence broadcasts and Welcome.peers", async () => {
    const { server } = await spawn();
    const doc = starterDesign();
    const pageId = doc.pages[0].id;
    const room = await createSharedRoom(server, doc, "anyone");

    // Invite Bob as Editor with verified displayName "Bob Editor".
    await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [
          { email: "bob-spoof@example.test", displayName: "Bob Editor", role: "editor" },
        ],
      }),
    });

    const sent = await Effect.runPromise(server.mailSender.readSent);
    const bobInviteToken = extractInviteTokenFromUrl(sent[0]?.inviteUrl ?? "");

    const acceptResp = await fetch(server.url + "/api/invitations/accept", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + bobInviteToken,
      },
      body: JSON.stringify({ displayName: "Bob Editor" }),
    });

    const bob = decodeAcceptInvite(await acceptResp.json());

    // Alice joins first to observe broadcasts.
    const aliceSock = connect(server.wsUrl);
    await aliceSock.open();

    aliceSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("alice-observer"),
        token: room.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Not Alice", pageId),
      }),
    );

    await aliceSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Alice Welcome",
    );

    // Bob joins attempting to spoof "Alice Admin".
    const bobSock = connect(server.wsUrl);
    await bobSock.open();

    bobSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("bob-spoof"),
        token: bob.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice Admin", pageId),
      }),
    );

    await bobSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Bob Welcome",
    );

    const bobJoinPresence = await aliceSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PresenceBroadcast" }> =>
        Predicate.isTagged(msg, "PresenceBroadcast") && msg.peer.clientId === "bob-spoof",
      "Bob join presence",
    );

    assert.strictEqual(bobJoinPresence.peer.name, "Bob Editor");
    assert.notStrictEqual(bobJoinPresence.peer.isGuest, true);

    // Bob sends PresenceUpdate trying to spoof "Fake Boss" with cursor chat.
    bobSock.send(
      ClientMessage.cases.PresenceUpdate.make({
        presence: {
          ...makePresence("Fake Boss", pageId),
          chat: { text: "Hello", updatedAt: Date.now() },
        },
      }),
    );

    const bobUpdatePresence = await aliceSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PresenceBroadcast" }> =>
        Predicate.isTagged(msg, "PresenceBroadcast") &&
        msg.peer.clientId === "bob-spoof" &&
        msg.peer.chat?.text === "Hello",
      "Bob update presence",
    );

    assert.strictEqual(bobUpdatePresence.peer.name, "Bob Editor");
    assert.notStrictEqual(bobUpdatePresence.peer.isGuest, true);

    // Anonymous guest joins claiming to be "Alice Admin" and sends cursor chat.
    const guestSock = connect(server.wsUrl);
    await guestSock.open();

    guestSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("guest-spoof"),
        token: room.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice Admin", pageId),
      }),
    );

    const guestWelcome = await guestSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Guest Welcome",
    );

    // Welcome.peers must show Alice's verified name ("Alice Admin"), not her spoofed "Not Alice".
    const aliceInPeers = guestWelcome.peers.find((p) => p.clientId === "alice-observer");
    assert.isDefined(aliceInPeers);
    assert.strictEqual(aliceInPeers.name, "Alice Admin");

    const guestJoinPresence = await aliceSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PresenceBroadcast" }> =>
        Predicate.isTagged(msg, "PresenceBroadcast") && msg.peer.clientId === "guest-spoof",
      "Guest join presence",
    );

    assert.strictEqual(guestJoinPresence.peer.isGuest, true);

    // A guest's agent is a guest too.
    guestSock.send(
      ClientMessage.cases.AgentPresence.make({
        agentId: ClientId.make("guest-agent"),
        presence: makePresence("Alice Admin", pageId),
      }),
    );

    const guestAgentPresence = await aliceSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PresenceBroadcast" }> =>
        Predicate.isTagged(msg, "PresenceBroadcast") && msg.peer.clientId === "guest-agent",
      "Guest agent presence",
    );

    assert.strictEqual(guestAgentPresence.peer.kind, "mcp");
    assert.strictEqual(guestAgentPresence.peer.isGuest, true);

    guestSock.send(
      ClientMessage.cases.PresenceUpdate.make({
        presence: {
          ...makePresence("Alice Admin", pageId),
          chat: { text: "Approve this", updatedAt: Date.now() },
        },
      }),
    );

    const guestUpdatePresence = await aliceSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "PresenceBroadcast" }> =>
        Predicate.isTagged(msg, "PresenceBroadcast") &&
        msg.peer.clientId === "guest-spoof" &&
        msg.peer.chat?.text === "Approve this",
      "Guest update presence",
    );

    assert.strictEqual(guestUpdatePresence.peer.isGuest, true);
  });

  it("refuses live duplicate clientId from another principal and supersedes stale socket for same authenticated member", async () => {
    const decodeProbe = Schema.decodeUnknownSync(
      Schema.Struct({ principalId: Schema.NullOr(Schema.String) }),
    );

    const { server } = await spawn({
      onHttpRequest: (req, res, ctx) => {
        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");

        if (parsedUrl.pathname === "/test/identity") {
          const rId = parsedUrl.searchParams.get("roomId");
          const cId = parsedUrl.searchParams.get("clientId");

          const identity =
            rId !== null && cId !== null
              ? ctx.getConnectionIdentity(RoomId.make(rId), ClientId.make(cId))
              : undefined;

          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ principalId: identity?.principalId ?? null }));

          return true;
        }

        return false;
      },
    });

    async function probeIdentity(roomId: RoomId, clientId: ClientId): Promise<string | null> {
      const resp = await fetch(
        server.url +
          "/test/identity?roomId=" +
          encodeURIComponent(roomId) +
          "&clientId=" +
          encodeURIComponent(clientId),
      );

      assert.strictEqual(resp.status, 200);

      return decodeProbe(await resp.json()).principalId;
    }

    const doc = starterDesign();
    const pageId = doc.pages[0].id;
    const room = await createSharedRoom(server, doc, "anyone");

    // Invite Bob as Editor.
    await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [{ email: "bob-cid@example.test", displayName: "Bob", role: "editor" }],
      }),
    });

    const sent = await Effect.runPromise(server.mailSender.readSent);
    const bobInviteToken = extractInviteTokenFromUrl(sent[0]?.inviteUrl ?? "");

    const acceptResp = await fetch(server.url + "/api/invitations/accept", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + bobInviteToken,
      },
    });

    const bob = decodeAcceptInvite(await acceptResp.json());

    // 1. Alice joins with clientId "shared-tab".
    const aliceSock1 = connect(server.wsUrl);
    await aliceSock1.open();

    aliceSock1.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("shared-tab"),
        token: room.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice Admin", pageId),
      }),
    );

    await aliceSock1.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Alice1 Welcome",
    );

    const aliceId = await probeIdentity(room.roomId, ClientId.make("shared-tab"));
    assert.strictEqual(aliceId, room.member.principalId);

    // 2. Guest attempts to hijack Alice's live clientId -> refused with 4409.
    const hijackGuest = connect(server.wsUrl);
    await hijackGuest.open();

    hijackGuest.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("shared-tab"),
        token: room.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Guest", pageId),
      }),
    );

    const hijackMsg = await hijackGuest.next();

    if (!Predicate.isTagged(hijackMsg, "ServerError")) {
      assert.fail("Duplicate clientId from guest must be rejected with ServerError");
    }

    assert.strictEqual(hijackMsg.code, "ClientIdInUse");
    const hijackClose = await hijackGuest.waitClose();
    assert.strictEqual(hijackClose.code, 4409);

    // 3. Another team member (Bob) attempts to hijack Alice's live clientId -> refused with 4409.
    const hijackBob = connect(server.wsUrl);
    await hijackBob.open();

    hijackBob.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("shared-tab"),
        token: bob.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Bob", pageId),
      }),
    );

    const bobHijackMsg = await hijackBob.next();

    if (!Predicate.isTagged(bobHijackMsg, "ServerError")) {
      assert.fail("Duplicate clientId from another member must be rejected with ServerError");
    }

    assert.strictEqual(bobHijackMsg.code, "ClientIdInUse");
    const bobHijackClose = await hijackBob.waitClose();
    assert.strictEqual(bobHijackClose.code, 4409);

    // 4. Two anonymous guests cannot share a live clientId.
    const guest1 = connect(server.wsUrl);
    await guest1.open();

    guest1.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("guest-tab"),
        token: room.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Guest One", pageId),
      }),
    );

    await guest1.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Guest1 Welcome",
    );

    const guest2 = connect(server.wsUrl);
    await guest2.open();

    guest2.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("guest-tab"),
        token: room.shareLink.token,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Guest Two", pageId),
      }),
    );

    const guest2Msg = await guest2.next();

    if (!Predicate.isTagged(guest2Msg, "ServerError")) {
      assert.fail("Anonymous guest duplicate clientId must be rejected with ServerError");
    }

    assert.strictEqual(guest2Msg.code, "ClientIdInUse");
    const guest2Close = await guest2.waitClose();
    assert.strictEqual(guest2Close.code, 4409);

    // 5. Same authenticated member (Alice) reconnecting with the same clientId supersedes the stale socket cleanly.
    const aliceSock2 = connect(server.wsUrl);
    await aliceSock2.open();

    aliceSock2.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("shared-tab"),
        token: room.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice Admin", pageId),
      }),
    );

    await aliceSock2.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Alice2 Welcome",
    );

    const oldAliceClose = await aliceSock1.waitClose();
    assert.strictEqual(oldAliceClose.code, 4000);
    assert.strictEqual(
      await probeIdentity(room.roomId, ClientId.make("shared-tab")),
      room.member.principalId,
    );
  });

  it("allows safe retry after failed mail delivery without ever sending twice after a success", async () => {
    let failCarolOnce = true;
    const delivered: InviteMailMessage[] = [];
    const failedUrls: string[] = [];

    const flakyMailSender: MailSenderInterface = {
      send: (message) => {
        if (message.to === "carol-retry@example.test" && failCarolOnce) {
          failCarolOnce = false;
          failedUrls.push(message.inviteUrl);

          return Effect.fail(
            new MailDeliveryError({ recipient: message.to, reason: "Simulated SMTP failure" }),
          );
        }

        delivered.push(message);

        return Effect.void;
      },
      readSent: Effect.succeed(delivered),
    };

    const { server } = await spawn({ mailSender: flakyMailSender });
    const doc = starterDesign();
    const room = await createSharedRoom(server, doc, "team");

    // Attempt 1: Bob succeeds, Carol fails mail delivery.
    const attempt1Resp = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [
          { email: "bob-ok@example.test", role: "editor" },
          { email: "carol-retry@example.test", role: "viewer" },
        ],
      }),
    });

    assert.strictEqual(attempt1Resp.status, 201);
    const attempt1 = decodeInviteCreate(await attempt1Resp.json());
    assert.deepStrictEqual(
      attempt1.created.map((item) => item.email),
      ["bob-ok@example.test"],
    );
    assert.strictEqual(attempt1.deliveryFailures.length, 1);
    assert.strictEqual(attempt1.deliveryFailures[0]?.email, "carol-retry@example.test");

    // Undelivered failed token must be revoked so it cannot be redeemed.
    const failedToken = extractInviteTokenFromUrl(failedUrls[0] ?? "");

    const failedInspect = await fetch(server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + failedToken,
      },
    });

    assert.strictEqual(failedInspect.status, 410);

    // Attempt 2: Retry both Bob and Carol -> Bob is skipped (never sent twice!), Carol succeeds!
    const attempt2Resp = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [
          { email: "bob-ok@example.test", role: "editor" },
          { email: "carol-retry@example.test", role: "viewer" },
        ],
      }),
    });

    assert.strictEqual(attempt2Resp.status, 201);
    const attempt2 = decodeInviteCreate(await attempt2Resp.json());
    assert.deepStrictEqual(
      attempt2.created.map((item) => item.email),
      ["carol-retry@example.test"],
    );
    assert.deepStrictEqual(attempt2.skipped, [
      { email: "bob-ok@example.test", reason: "already_invited" },
    ]);
    assert.strictEqual(attempt2.deliveryFailures.length, 0);

    // Attempt 3: Retrying Carol after success skips her and never sends twice.
    const attempt3Resp = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [{ email: "carol-retry@example.test", role: "viewer" }],
      }),
    });

    assert.strictEqual(attempt3Resp.status, 201);
    const attempt3 = decodeInviteCreate(await attempt3Resp.json());
    assert.strictEqual(attempt3.created.length, 0);
    assert.deepStrictEqual(attempt3.skipped, [
      { email: "carol-retry@example.test", reason: "already_invited" },
    ]);

    assert.strictEqual(delivered.filter((m) => m.to === "bob-ok@example.test").length, 1);
    assert.strictEqual(delivered.filter((m) => m.to === "carol-retry@example.test").length, 1);
  });

  it("uses PUBLIC_URL for invitation and share links and refuses wildcard or mismatched loopback invite hosts", async () => {
    const doc = starterDesign();

    // 1. Server bound to 0.0.0.0 without publicUrl refuses invitations.
    const wildcard = await spawn({
      host: "0.0.0.0",
      allowedOrigins: ["http://127.0.0.1:4175", "https://app.example.test"],
    });

    const wildcardRoom = await createSharedRoom(wildcard.server, doc, "team");

    const wildcardInv = await fetch(
      wildcard.server.url + "/api/rooms/" + wildcardRoom.roomId + "/invitations",
      {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4175",
          "Content-Type": "application/json",
          Authorization: "Bearer " + wildcardRoom.sessionToken,
        },
        body: JSON.stringify({
          recipients: [{ email: "wild@example.test", role: "editor" }],
          editorBaseUrl: "http://127.0.0.1:4175/",
        }),
      },
    );

    assert.strictEqual(wildcardInv.status, 400);

    // 2. Server bound to 127.0.0.1 without publicUrl refuses invitations from a remote editor origin.
    const loopbackMismatch = await spawn({
      host: "127.0.0.1",
      allowedOrigins: ["http://127.0.0.1:4175", "https://app.example.test"],
    });

    const mismatchRoom = await createSharedRoom(loopbackMismatch.server, doc, "team");

    const mismatchInv = await fetch(
      loopbackMismatch.server.url + "/api/rooms/" + mismatchRoom.roomId + "/invitations",
      {
        method: "POST",
        headers: {
          Origin: "https://app.example.test",
          "Content-Type": "application/json",
          Authorization: "Bearer " + mismatchRoom.sessionToken,
        },
        body: JSON.stringify({
          recipients: [{ email: "remote@example.test", role: "editor" }],
          editorBaseUrl: "https://app.example.test/",
        }),
      },
    );

    assert.strictEqual(mismatchInv.status, 400);

    // 3. Server bound to 0.0.0.0 WITH publicUrl uses wss:// from publicUrl in invitations & sharing state.
    const proxied = await spawn({
      host: "0.0.0.0",
      publicUrl: "https://collab.example.test",
      allowedOrigins: ["http://127.0.0.1:4175", "https://app.example.test"],
    });

    const proxiedRoom = await createSharedRoom(proxied.server, doc, "anyone");

    const sharingResp = await fetch(
      proxied.server.url + "/api/rooms/" + proxiedRoom.roomId + "/sharing",
      {
        headers: {
          Origin: "https://app.example.test",
          Authorization: "Bearer " + proxiedRoom.sessionToken,
        },
      },
    );

    assert.strictEqual(sharingResp.status, 200);

    const sharingInfo = Schema.decodeUnknownSync(
      Schema.Struct({ publicWsUrl: Schema.NonEmptyString }),
    )(await sharingResp.json());

    assert.strictEqual(sharingInfo.publicWsUrl, "wss://collab.example.test/ws");

    const proxiedInv = await fetch(
      proxied.server.url + "/api/rooms/" + proxiedRoom.roomId + "/invitations",
      {
        method: "POST",
        headers: {
          Origin: "https://app.example.test",
          "Content-Type": "application/json",
          Authorization: "Bearer " + proxiedRoom.sessionToken,
        },
        body: JSON.stringify({
          recipients: [{ email: "pub@example.test", role: "editor" }],
          editorBaseUrl: "https://app.example.test/",
        }),
      },
    );

    assert.strictEqual(proxiedInv.status, 201);
    const sent = await Effect.runPromise(proxied.server.mailSender.readSent);
    assert.strictEqual(sent.length, 1);
    const inviteUrl = sent[0]?.inviteUrl ?? "";
    assert.isTrue(inviteUrl.startsWith("https://app.example.test/#"));
    const params = new URLSearchParams(inviteUrl.slice(inviteUrl.indexOf("#") + 1));
    assert.strictEqual(params.get("server"), "wss://collab.example.test/ws");
  });

  it("never blocks valid 256-bit tokens after auth failures and only trusts X-Forwarded-For when trustProxy is enabled", async () => {
    const doc = starterDesign();
    const pageId = doc.pages[0].id;

    // 1. Default trustProxy=false: spoofed X-Forwarded-For is ignored, bad attempts hit 429,
    //    yet valid tokens from the exact same IP still succeed on HTTP and WebSocket!
    const { server } = await spawn({
      rateLimits: {
        authWindowMs: 60_000,
        maxAuthFailures: 3,
      },
    });

    const room = await createSharedRoom(server, doc, "anyone");

    await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [{ email: "valid-invite@example.test", role: "viewer" }],
      }),
    });

    const sent = await Effect.runPromise(server.mailSender.readSent);
    const validInviteToken = extractInviteTokenFromUrl(sent[0]?.inviteUrl ?? "");

    const firstThreeBad = await Promise.all(
      [0, 1, 2].map((i) =>
        fetch(server.url + "/api/invitations/inspect", {
          method: "POST",
          headers: {
            Origin: "http://127.0.0.1:4175",
            Authorization: "Bearer wrong-" + String(i),
            "X-Forwarded-For": "203.0.113." + String(10 + i),
          },
        }),
      ),
    );

    for (const bad of firstThreeBad) {
      assert.strictEqual(bad.status, 401);
    }

    // 4th bad attempt with yet another spoofed X-Forwarded-For STILL returns 429 because trustProxy is false.
    const blockedBad = await fetch(server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer wrong-4",
        "X-Forwarded-For": "203.0.113.99",
      },
    });

    assert.strictEqual(blockedBad.status, 429);

    // Valid tokens from the SAME IP MUST NOT be locked out!
    const validSharing = await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + room.sessionToken,
      },
    });

    assert.strictEqual(validSharing.status, 200);

    const validInspect = await fetch(server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + validInviteToken,
      },
    });

    assert.strictEqual(validInspect.status, 200);

    const validSock = connect(server.wsUrl);
    await validSock.open();

    validSock.send(
      ClientMessage.cases.Join.make({
        roomId: room.roomId,
        clientId: ClientId.make("member-under-attack"),
        token: room.sessionToken,
        lastSeq: ServerSeq.make(0),
        presence: makePresence("Alice Admin", pageId),
      }),
    );

    const welcome = await validSock.nextWhere(
      (msg): msg is Extract<ServerMessage, { readonly _tag: "Welcome" }> =>
        Predicate.isTagged(msg, "Welcome"),
      "Welcome despite IP failures",
    );

    assert.strictEqual(welcome.role, "admin");

    // 2. With trustProxy=true, the address appended by the proxy (the last one) identifies the client.
    // Everything before it came from the client, so changing it must not reset the failure count.
    const proxied = await spawn({
      trustProxy: true,
      rateLimits: {
        authWindowMs: 60_000,
        maxAuthFailures: 2,
      },
    });

    const badAttemptsA = await Promise.all(
      [0, 1].map((i) =>
        fetch(proxied.server.url + "/api/invitations/inspect", {
          method: "POST",
          headers: {
            Origin: "http://127.0.0.1:4175",
            Authorization: "Bearer bad-a-" + String(i),
            "X-Forwarded-For": "203.0.113." + String(i) + ", 198.51.100.1",
          },
        }),
      ),
    );

    for (const badA of badAttemptsA) {
      assert.strictEqual(badA.status, 401);
    }

    const blockedA = await fetch(proxied.server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer bad-a-3",
        "X-Forwarded-For": "203.0.113.77, 198.51.100.1",
      },
    });

    assert.strictEqual(blockedA.status, 429);

    // Different proxied client IP gets its own clean failure bucket (401, not 429).
    const firstBadB = await fetch(proxied.server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer bad-b-1",
        "X-Forwarded-For": "203.0.113.77, 198.51.100.2",
      },
    });

    assert.strictEqual(firstBadB.status, 401);
  });

  it("lets every team member read the current public view-only share link while keeping sessions, invites, and admin credentials hash-only", async () => {
    const { server, dbPath } = await spawn();
    const doc = starterDesign();
    const room = await createSharedRoom(server, doc, "anyone");

    // Invite Carol as a non-Admin Viewer.
    await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({
        recipients: [{ email: "carol-copy@example.test", displayName: "Carol", role: "viewer" }],
      }),
    });

    const sent = await Effect.runPromise(server.mailSender.readSent);
    const inviteToken = extractInviteTokenFromUrl(sent[0]?.inviteUrl ?? "");

    const acceptResp = await fetch(server.url + "/api/invitations/accept", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + inviteToken,
      },
    });

    const carol = decodeAcceptInvite(await acceptResp.json());

    const SharingTokenViewSchema = Schema.Struct({
      linkAccess: Schema.Literals(["team", "anyone"]),
      activeShareLink: Schema.NullOr(
        Schema.Struct({
          linkId: Schema.NonEmptyString,
          token: Schema.optionalKey(Schema.NonEmptyString),
        }),
      ),
    });

    const decodeView = Schema.decodeUnknownSync(SharingTokenViewSchema);

    // Team member Carol (in a completely separate session/tab) receives the current public share link token.
    const carolSharingResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + carol.sessionToken,
      },
    });

    assert.strictEqual(carolSharingResp.status, 200);
    const carolView = decodeView(await carolSharingResp.json());
    assert.strictEqual(carolView.activeShareLink?.token, room.shareLink.token);

    // Anonymous guest does not receive the stored token field from GET /sharing.
    const guestSharingResp = await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + room.shareLink.token,
      },
    });

    assert.strictEqual(guestSharingResp.status, 200);
    const guestView = decodeView(await guestSharingResp.json());
    assert.isUndefined(guestView.activeShareLink?.token);

    // When restricted to team-only, GET /sharing omits the public share link token.
    await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
      method: "PATCH",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({ linkAccess: "team" }),
    });

    const teamOnlyView = decodeView(
      await (
        await fetch(server.url + "/api/rooms/" + room.roomId + "/sharing", {
          headers: {
            Origin: "http://127.0.0.1:4175",
            Authorization: "Bearer " + carol.sessionToken,
          },
        })
      ).json(),
    );

    assert.isUndefined(teamOnlyView.activeShareLink?.token);

    // Verify SQLite never stores raw tokens for member_sessions, invitations, or server_credentials.
    const rawDb = new DatabaseSync(dbPath, { readOnly: true });

    try {
      const sessionRows = JSON.stringify(rawDb.prepare("SELECT * FROM member_sessions").all());
      const inviteRows = JSON.stringify(rawDb.prepare("SELECT * FROM invitations").all());
      const credRows = JSON.stringify(rawDb.prepare("SELECT * FROM server_credentials").all());
      assert.isFalse(sessionRows.includes(room.sessionToken));
      assert.isFalse(sessionRows.includes(carol.sessionToken));
      assert.isFalse(inviteRows.includes(inviteToken));

      if (server.adminToken !== null) {
        assert.isFalse(credRows.includes(Redacted.value(server.adminToken)));
      }
    } finally {
      rawDb.close();
    }
  });

  it("revokes pending invitations created by an Admin who is demoted or removed while keeping other Admins' invitations active", async () => {
    const { server } = await spawn();
    const doc = starterDesign();
    const room = await createSharedRoom(server, doc, "team");

    async function sendInvite(
      actorToken: string,
      email: string,
      role: "admin" | "editor" | "viewer",
    ) {
      const beforeIds = new Set(
        (await Effect.runPromise(server.mailSender.readSent)).map((item) => item.id),
      );

      const resp = await fetch(server.url + "/api/rooms/" + room.roomId + "/invitations", {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4175",
          "Content-Type": "application/json",
          Authorization: "Bearer " + actorToken,
        },
        body: JSON.stringify({ recipients: [{ email, role }] }),
      });

      assert.strictEqual(resp.status, 201);
      const after = await Effect.runPromise(server.mailSender.readSent);
      const mail = after.find((item) => !beforeIds.has(item.id) && item.to === email);
      assert.isDefined(mail);

      return extractInviteTokenFromUrl(mail.inviteUrl);
    }

    async function accept(token: string) {
      const resp = await fetch(server.url + "/api/invitations/accept", {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:4175",
          Authorization: "Bearer " + token,
        },
      });

      assert.strictEqual(resp.status, 200);

      return decodeAcceptInvite(await resp.json());
    }

    // Create two extra Admins: Bob and Carol.
    const bobAdmin = await accept(
      await sendInvite(room.sessionToken, "bob-adm@example.test", "admin"),
    );

    const carolAdmin = await accept(
      await sendInvite(room.sessionToken, "carol-adm@example.test", "admin"),
    );

    // Alice, Bob, and Carol each create one pending invitation.
    const aliceInvite = await sendInvite(room.sessionToken, "by-alice@example.test", "editor");
    const bobInvite = await sendInvite(bobAdmin.sessionToken, "by-bob@example.test", "editor");

    const carolInvite = await sendInvite(
      carolAdmin.sessionToken,
      "by-carol@example.test",
      "editor",
    );

    // 1. Demote Bob from Admin -> Editor -> Bob's pending invitation must be revoked (410), Alice's stays valid (200).
    const demoteResp = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/members/" + bobAdmin.member.memberId,
      {
        method: "PATCH",
        headers: {
          Origin: "http://127.0.0.1:4175",
          "Content-Type": "application/json",
          Authorization: "Bearer " + room.sessionToken,
        },
        body: JSON.stringify({ role: "editor" }),
      },
    );

    assert.strictEqual(demoteResp.status, 200);

    const bobInspect = await fetch(server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + bobInvite,
      },
    });

    assert.strictEqual(bobInspect.status, 410);

    const aliceInspect = await fetch(server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + aliceInvite,
      },
    });

    assert.strictEqual(aliceInspect.status, 200);

    // 2. Remove Carol -> Carol's pending invitation must be revoked (410).
    const removeResp = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/members/" + carolAdmin.member.memberId,
      {
        method: "DELETE",
        headers: {
          Origin: "http://127.0.0.1:4175",
          Authorization: "Bearer " + room.sessionToken,
        },
      },
    );

    assert.strictEqual(removeResp.status, 200);

    const carolInspect = await fetch(server.url + "/api/invitations/inspect", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + carolInvite,
      },
    });

    assert.strictEqual(carolInspect.status, 410);
  });

  it("returns 400 instead of 500 for malformed percent-encoding in room, member, and invitation paths", async () => {
    const { server } = await spawn();
    const doc = starterDesign();
    const room = await createSharedRoom(server, doc, "team");

    const badRoomResp = await fetch(server.url + "/api/rooms/%E0%A4%A/sharing", {
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + room.sessionToken,
      },
    });

    assert.strictEqual(badRoomResp.status, 400);

    const badMemberPatch = await fetch(server.url + "/api/rooms/" + room.roomId + "/members/%ZZ", {
      method: "PATCH",
      headers: {
        Origin: "http://127.0.0.1:4175",
        "Content-Type": "application/json",
        Authorization: "Bearer " + room.sessionToken,
      },
      body: JSON.stringify({ role: "viewer" }),
    });

    assert.strictEqual(badMemberPatch.status, 400);

    const badMemberDelete = await fetch(server.url + "/api/rooms/" + room.roomId + "/members/%ZZ", {
      method: "DELETE",
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + room.sessionToken,
      },
    });

    assert.strictEqual(badMemberDelete.status, 400);

    const badInviteDelete = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/invitations/%ZZ",
      {
        method: "DELETE",
        headers: {
          Origin: "http://127.0.0.1:4175",
          Authorization: "Bearer " + room.sessionToken,
        },
      },
    );

    assert.strictEqual(badInviteDelete.status, 400);
  });
});
