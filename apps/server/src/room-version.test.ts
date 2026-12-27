import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Effect, Predicate, Redacted, Schema } from "effect";
import { WebSocket } from "ws";
import {
  applyPatch,
  ClientId,
  ClientMessage,
  ColorTokenId,
  CommentAction,
  CommentMessageId,
  CommentSeq,
  CommentThreadId,
  defaultShaderFill,
  EmailAddress,
  fromSheet,
  isShaderFill,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  PageId,
  ROOM_VERSION,
  RoomId,
  ServerMessage,
  ServerSeq,
  withShaderColorToken,
  type DesignFile,
  type PatchOp,
  type Replica,
  type ShaderFill,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "./server.ts";
import { createTempDb } from "./temp-db.ts";

const currentVersion = `?roomVersion=${String(ROOM_VERSION)}`;

const encodeClient = Schema.encodeSync(Schema.fromJsonString(ClientMessage));

const decodeServer = Schema.decodeUnknownSync(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const decodeObject = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

type RoomAccess = { readonly roomId: RoomId; readonly token: Redacted.Redacted };

function missingRoom(): never {
  throw new Error("The server sent no room");
}

/** A connection to a room. `query` holds what the app adds to the address, if anything. */
async function join(
  server: CollabServer,
  access: RoomAccess,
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

  const edit = (...ops: readonly PatchOp[]) => {
    seq += 1;
    const patch = { opId: { clientId: ClientId.make(name), seq: OperationSeq.make(seq) }, ops };
    send(ClientMessage.cases.PushPatch.make({ patch }));
  };

  /** The room as this app has it after everything it received. */
  const room = (): Replica => {
    let replica: Replica | undefined;

    for (const { message } of received) {
      if (Predicate.isTagged(message, "Welcome")) {
        replica = message.patches.reduce(
          (state, item) => applyPatch(state, item.patch, item.serverSeq),
          message.snapshot ?? replica ?? missingRoom(),
        );
      }

      if (Predicate.isTagged(message, "PatchAccepted") && replica !== undefined)
        replica = applyPatch(replica, message.confirmed.patch, message.confirmed.serverSeq);
    }

    return replica ?? missingRoom();
  };

  await beforeWelcome();
  send(
    ClientMessage.cases.Join.make({
      roomId: access.roomId,
      clientId: ClientId.make(name),
      token: Redacted.value(access.token),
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

  return { socket, received, until, count, comment, threads, edit, room };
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
    const current = await join(server, room, "current", currentVersion);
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
    expect(welcome(current)["roomVersion"]).toBe(ROOM_VERSION);
    expect(welcome(newer)["roomVersion"]).toBe(ROOM_VERSION);
  });

  it("sends an older app the remaining comments instead of a deletion it cannot read", async () => {
    const older = await join(server, room, "older");
    const current = await join(server, room, "current", currentVersion);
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
    const current = await join(server, room, "current", currentVersion);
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
    const first = await join(server, room, "first", currentVersion);
    const second = await join(server, room, "second", currentVersion);
    const admin = await join(server, { ...room, token: adminToken }, "admin", currentVersion);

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
    const shared = await join(server, room, "shared", currentVersion);
    expect(decodeObject(shared.received[0]?.raw ?? "{}")["commentIdentity"]).toBe("shared");
  });
});

function shaderIn(replica: Replica): ShaderFill {
  const fill = normalizeReplica(replica).pages[0].layers[0]?.fill;

  if (fill === undefined || !isShaderFill(fill)) throw new Error("Expected a shader");

  return fill;
}

describe("linked shader colors with an older app in the room", () => {
  const ink = ColorTokenId.make("ink");
  const card = LayerId.make("card");

  const shader = withShaderColorToken(
    { ...defaultShaderFill("mesh-gradient"), colors: ["#0000ff", "#ffffff"], speed: 10 },
    "colors.0",
    ink,
  );

  let server: CollabServer;
  let room: RoomAccess;
  let cleanUp: () => Promise<void>;

  beforeEach(async () => {
    const tmp = await createTempDb();
    server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });

    cleanUp = async () => {
      await server.close();
      await tmp.remove();
    };

    const box = { x: 0, y: 0, width: 200, height: 120 };

    const empty = fromSheet({ version: 1, name: "Links", layers: [] });
    const layers = [{ ...newLayer(card, "Rectangle", box), fill: shader }];

    const design: DesignFile = {
      ...empty,
      pages: [{ ...empty.pages[0], layers }],
      colorTokens: [{ id: ink, name: "Ink", value: "#0000ff" }],
    };

    const created = await server.createRoom({ roomId: RoomId.make("linked-shader"), design });
    room = { roomId: created.roomId, token: created.editorToken };
  });

  afterEach(() => cleanUp());

  const setFill = (value: ShaderFill): PatchOp => ({
    op: "layer.set",
    id: card,
    set: { field: "fill", value },
  });

  for (const [name, query] of [
    ["an app from before the links", "?roomVersion=2"],
    ["an app that states no version", ""],
  ] as const) {
    it(`keeps links, colors and speed for everyone with ${name}`, async () => {
      const current = await join(server, room, "current", currentVersion);
      const older = await join(server, room, "older", query);
      expect(shaderIn(current.room())).toEqual(shader);
      expect(shaderIn(older.room()).colors).toEqual(["#0000ff", "#ffffff"]);
      expect(shaderIn(older.room()).speed).toBe(4);

      // A token change reaches the older app as plain colors.
      current.edit({ op: "colorToken.value", id: ink, value: "#ff0000" });
      await older.until(() => older.count("PatchAccepted") === 1);
      expect(shaderIn(older.room()).colors).toEqual(["#ff0000", "#ffffff"]);

      // An edit from the older app leaves the link and the speed it was not shown.
      const seen = shaderIn(older.room());
      older.edit(setFill({ ...seen, params: { ...seen.params, swirl: 0.7 } }));
      await current.until(() => current.count("PatchAccepted") === 2);
      await older.until(() => older.count("PatchAccepted") === 2);
      expect(shaderIn(current.room())).toEqual({
        ...shader,
        colors: ["#ff0000", "#ffffff"],
        params: { ...shader.params, swirl: 0.7 },
      });
      expect(shaderIn(older.room()).params.swirl).toBe(0.7);

      // The link still works, and nothing the older app received has one.
      current.edit(setFill({ ...shaderIn(current.room()), speed: -5 }), {
        op: "colorToken.value",
        id: ink,
        value: "#00ff00",
      });
      await older.until(() => older.count("PatchAccepted") === 3);
      expect(shaderIn(older.room()).colors).toEqual(["#00ff00", "#ffffff"]);
      expect(shaderIn(older.room()).speed).toBe(0);
      expect(older.received.filter((item) => item.raw.includes("colors.0"))).toEqual([]);
      expect(older.socket.readyState).toBe(WebSocket.OPEN);
      expect(current.count("PatchRejected") + older.count("PatchRejected")).toBe(0);

      // A new connection of the older app reads the same document.
      const again = await join(server, room, "older-again", query);
      expect(shaderIn(again.room())).toEqual(shaderIn(older.room()));
    });
  }
});
