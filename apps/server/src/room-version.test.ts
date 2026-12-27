import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Effect, Predicate, Redacted, Schema } from "effect";
import { WebSocket } from "ws";
import {
  ClientId,
  ClientMessage,
  CommentAction,
  CommentMessageId,
  CommentSeq,
  CommentThreadId,
  ComponentId,
  EmailAddress,
  LayerId,
  OperationSeq,
  OrderKey,
  PageId,
  RoomId,
  ServerMessage,
  ServerSeq,
  newLayer,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "./server.ts";
import { createTempDb } from "./temp-db.ts";

const encodeClient = Schema.encodeSync(Schema.fromJsonString(ClientMessage));

const decodeServer = Schema.decodeUnknownSync(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const decodeObject = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

type RoomAccess = { readonly roomId: RoomId; readonly token: Redacted.Redacted };

/** A connection to a room. `query` holds what the app adds to the address, if anything. */
async function join(
  server: CollabServer,
  room: RoomAccess,
  name: string,
  query = "",
  beforeWelcome: () => Promise<void> = () => Promise.resolve(),
) {
  const socket = new WebSocket(server.wsUrl + query, {
    headers: { Origin: "http://127.0.0.1:5173" },
  });

  const received: { readonly raw: string; readonly message: ServerMessage }[] = [];
  const watchers = new Set<() => void>();
  let seq = 0;

  socket.on("message", (data) => {
    if (!Buffer.isBuffer(data)) return;
    const raw = data.toString("utf8");
    received.push({ raw, message: decodeServer(raw) });

    for (const watcher of watchers) watcher();
  });

  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });

  const until = (ready: () => boolean) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        watchers.delete(check);
        reject(new Error(name + " only received " + received.map((item) => item.raw).join("\n")));
      }, 5_000);

      const check = () => {
        if (!ready()) return;
        clearTimeout(timer);
        watchers.delete(check);
        resolve();
      };

      watchers.add(check);
      check();
    });

  const count = (tag: ServerMessage["_tag"]) =>
    received.filter((item) => Predicate.isTagged(item.message, tag)).length;

  const send = (message: ClientMessage) => socket.send(encodeClient(message));

  const comment = (action: CommentAction) => {
    seq += 1;
    send(
      ClientMessage.cases.PushComment.make({
        mutation: { opId: { clientId: ClientId.make(name), seq: OperationSeq.make(seq) }, action },
      }),
    );
  };

  await beforeWelcome();
  send(
    ClientMessage.cases.Join.make({
      roomId: room.roomId,
      clientId: ClientId.make(name),
      token: Redacted.value(room.token),
      lastSeq: ServerSeq.make(0),
      lastCommentSeq: CommentSeq.make(0),
      presence: {
        name,
        color: "#6346ed",
        kind: "user",
        pageId: PageId.make("canvas"),
        cursor: null,
        selection: [],
      },
    }),
  );
  await until(() => count("CommentsSync") > 0);

  /** Threads this app shows after it applies everything it received. */
  const threads = () => {
    let ids: string[] = [];

    for (const { message } of received) {
      if (Predicate.isTagged(message, "CommentsSync") && message.threads !== null) {
        ids = message.threads.map((thread) => thread.id);
      }

      if (Predicate.isTagged(message, "CommentAccepted")) {
        const { action } = message.event;

        if (Predicate.isTagged(action, "CreateThread")) ids = [...ids, action.threadId];

        if (Predicate.isTagged(action, "DeleteThread"))
          ids = ids.filter((id) => id !== action.threadId);
      }
    }

    return ids;
  };

  return { socket, received, until, count, comment, threads };
}

const createThread = (id: string) =>
  CommentAction.cases.CreateThread.make({
    threadId: CommentThreadId.make(id),
    messageId: CommentMessageId.make(id + "-root"),
    anchor: { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 20 },
    body: "Thread " + id,
    attachments: [],
  });

const reply = (id: string, message: string) =>
  CommentAction.cases.AddReply.make({
    threadId: CommentThreadId.make(id),
    messageId: CommentMessageId.make(message),
    body: "Reply " + message,
    attachments: [],
  });

const deleteThread = (id: string) =>
  CommentAction.cases.DeleteThread.make({ threadId: CommentThreadId.make(id) });

describe("apps of different versions in one room", () => {
  let server: CollabServer;
  let room: RoomAccess;
  let adminToken: Redacted.Redacted;
  let cleanUp: () => Promise<void>;
  let beforeLoad: (() => Promise<void>) | null;

  beforeEach(async () => {
    const tmp = await createTempDb();
    beforeLoad = null;

    server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      onBeforeLoadRoom: () => beforeLoad?.(),
    });

    cleanUp = async () => {
      await server.close();
      await tmp.remove();
    };

    const created = await server.createRoom({ roomId: RoomId.make("mixed-versions") });
    room = { roomId: created.roomId, token: created.editorToken };

    adminToken = await Effect.runPromise(
      Effect.gen(function* () {
        const owner = yield* server.members.createTeamWithOwner({
          teamName: "Mixed versions",
          ownerEmail: EmailAddress.make("owner@example.test"),
          ownerName: "Owner",
        });

        yield* server.members.attachRoomToTeam({
          roomId: created.roomId,
          teamId: owner.teamId,
          linkAccess: "team",
          createdBy: owner.member.principalId,
        });

        return owner.sessionToken;
      }),
    );
  });

  afterEach(() => cleanUp());

  it("states its version only to an app that stated one", async () => {
    const older = await join(server, room, "older");
    const current = await join(server, room, "current", "?roomVersion=3");
    const newer = await join(server, room, "newer", "?roomVersion=99");
    const odd = await join(server, room, "odd", "?roomVersion=two");
    const welcome = (app: typeof older) => decodeObject(app.received[0]?.raw ?? "{}");

    expect(Object.keys(welcome(older)).toSorted()).toEqual([
      "_tag",
      "displayName",
      "isAnonymous",
      "patches",
      "peers",
      "principalId",
      "role",
      "roomId",
      "seq",
      "snapshot",
    ]);
    expect(Object.keys(welcome(odd)).toSorted()).toEqual(Object.keys(welcome(older)).toSorted());
    expect(welcome(current)["roomVersion"]).toBe(3);
    expect(welcome(newer)["roomVersion"]).toBe(3);
  });

  it("sends an older app the remaining comments instead of a deletion it cannot read", async () => {
    const older = await join(server, room, "older");
    const current = await join(server, room, "current", "?roomVersion=2");
    current.comment(createThread("gone"));
    current.comment(createThread("kept"));
    await older.until(() => older.threads().length === 2);

    current.comment(deleteThread("gone"));
    await current.until(() => !current.threads().includes("gone"));
    await older.until(() => !older.threads().includes("gone"));

    expect(older.threads()).toEqual(["kept"]);
    expect(older.received.some((item) => item.raw.includes("DeleteThread"))).toBe(false);
    // The current app gets the deletion itself, not every comment again.
    expect(current.count("CommentsSync")).toBe(1);

    // The older app is still in the room and keeps receiving comments.
    current.comment(createThread("after"));
    await older.until(() => older.threads().includes("after"));
    older.comment(reply("after", "from-older"));
    await current.until(() => current.received.some((item) => item.raw.includes("from-older")));
    expect(older.socket.readyState).toBe(WebSocket.OPEN);
  });

  it("does not show a deleted thread to an older app that was joining", async () => {
    const current = await join(server, room, "current", "?roomVersion=2");
    current.comment(createThread("gone"));
    current.comment(createThread("kept"));
    await current.until(() => current.threads().length === 2);

    beforeLoad = async () => {
      beforeLoad = null;
      current.comment(deleteThread("gone"));
    };

    const older = await join(server, room, "older");
    await older.until(() => older.threads().join() === "kept");
    expect(older.received.some((item) => item.raw.includes("DeleteThread"))).toBe(false);
  });

  it("lets people who share one room token delete a thread only while it has no replies", async () => {
    const first = await join(server, room, "first", "?roomVersion=2");
    const second = await join(server, room, "second", "?roomVersion=2");
    const admin = await join(server, { ...room, token: adminToken }, "admin", "?roomVersion=2");

    first.comment(createThread("answered"));
    first.comment(createThread("quiet"));
    first.comment(reply("answered", "answer"));
    await second.until(() => second.count("CommentAccepted") === 3);

    second.comment(deleteThread("answered"));
    await second.until(() => second.count("CommentRejected") === 1);
    expect(second.received.at(-1)?.raw).toContain("Unauthorized");
    expect(first.threads()).toEqual(["answered", "quiet"]);

    second.comment(deleteThread("quiet"));
    await first.until(() => !first.threads().includes("quiet"));

    admin.comment(deleteThread("answered"));
    await first.until(() => first.threads().length === 0);
  });

  it("tells an app when its author name stands for everyone with the same token", async () => {
    const shared = await join(server, room, "shared", "?roomVersion=3");
    expect(decodeObject(shared.received[0]?.raw ?? "{}")["commentIdentity"]).toBe("shared");
  });

  it("blocks an older app from joining or destroying slot content once a room uses component slots", async () => {
    const older = await join(server, room, "older", "?roomVersion=2");
    const current = await join(server, room, "current", "?roomVersion=3");

    const card = {
      ...newLayer(LayerId.make("slot-card"), "Frame", { x: 0, y: 0, width: 240, height: 160 }),
      name: "Card",
      componentId: ComponentId.make("slot-card"),
    };

    const body = {
      ...newLayer(
        LayerId.make("slot-body"),
        "Frame",
        { x: 12, y: 12, width: 216, height: 136 },
        card.id,
      ),
      name: "Body",
      contentSlot: "children",
    };

    const { id: _cId, parent: _cParent, ...cardFields } = card;
    const { id: _bId, parent: _bParent, ...bodyFields } = body;

    const patch = {
      opId: { clientId: ClientId.make("current"), seq: OperationSeq.make(1) },
      ops: [
        {
          op: "layer.create" as const,
          id: card.id,
          pageId: PageId.make("canvas"),
          parent: null,
          order: OrderKey.make("a1"),
          fields: cardFields,
        },
        {
          op: "layer.create" as const,
          id: body.id,
          pageId: PageId.make("canvas"),
          parent: card.id,
          order: OrderKey.make("a1"),
          fields: bodyFields,
        },
      ],
    };

    current.socket.send(encodeClient(ClientMessage.cases.PushPatch.make({ patch })));
    await current.until(() => current.count("PatchAccepted") === 1);

    // Older connected client gets a clean ServerError instead of an undecodable slot patch.
    await older.until(() => older.count("ServerError") === 1);
    expect(older.received.some((item) => item.raw.includes("contentSlot"))).toBe(false);
    expect(older.received.at(-1)?.raw).toContain("component slots");

    // A newly connecting older client is also refused cleanly before Welcome.
    const lateOlder = new WebSocket(server.wsUrl + "?roomVersion=2", {
      headers: { Origin: "http://127.0.0.1:5173" },
    });

    const lateMessages: string[] = [];
    lateOlder.on("message", (data) => {
      if (Buffer.isBuffer(data)) lateMessages.push(data.toString("utf8"));
    });

    await new Promise<void>((resolve, reject) => {
      lateOlder.once("open", () => resolve());
      lateOlder.once("error", reject);
    });

    lateOlder.send(
      encodeClient(
        ClientMessage.cases.Join.make({
          roomId: room.roomId,
          clientId: ClientId.make("late-older"),
          token: Redacted.value(room.token),
          lastSeq: ServerSeq.make(0),
          presence: {
            name: "late-older",
            color: "#6346ed",
            kind: "user",
            pageId: PageId.make("canvas"),
            cursor: null,
            selection: [],
          },
        }),
      ),
    );

    await new Promise<void>((resolve) => {
      lateOlder.once("close", () => resolve());
    });

    expect(
      lateMessages.some((raw) => raw.includes("ServerError") && raw.includes("component slots")),
    ).toBe(true);
    expect(lateMessages.some((raw) => raw.includes("Welcome"))).toBe(false);
  });
});
