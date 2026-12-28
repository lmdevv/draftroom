import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Effect, Predicate, Redacted, Schema, Struct } from "effect";
import { WebSocket } from "ws";
import {
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  changeComponent,
  ClientId,
  ClientMessage,
  ColorTokenId,
  CommentAction,
  CommentMessageId,
  CommentSeq,
  CommentThreadId,
  ComponentId,
  defaultShaderFill,
  diffReplica,
  EmailAddress,
  fromSheet,
  FillId,
  isShaderFill,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  PageId,
  replicaToDesign,
  ROOM_VERSION,
  RoomId,
  ServerMessage,
  ServerSeq,
  withShaderColorToken,
  type DesignFile,
  type FillPaint,
  type Gradient,
  type Layer,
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

const setLayers =
  (change: (layers: readonly Layer[]) => readonly Layer[]) =>
  (file: DesignFile): DesignFile => ({
    ...file,
    pages: [{ ...file.pages[0], layers: change(file.pages[0].layers) }, ...file.pages.slice(1)],
  });

const slotCard: Layer = {
  ...newLayer(LayerId.make("slot-card"), "Frame", { x: 0, y: 0, width: 240, height: 160 }),
  componentId: ComponentId.make("slot-card"),
};

const body: Layer = {
  ...newLayer(
    LayerId.make("slot-body"),
    "Frame",
    { x: 12, y: 12, width: 216, height: 136 },
    slotCard.id,
  ),
  contentSlot: "children",
};

const note = (id: string): Layer =>
  newLayer(LayerId.make(id), "Rectangle", { x: 300, y: 0, width: 20, height: 20 });

const paint = (fill: Pick<FillPaint, "fill" | "fillToken">): FillPaint => ({
  fillEnabled: true,
  fillOpacity: 1,
  ...fill,
});

const addSlot = setLayers((layers) => [...layers, slotCard, body]);

const removeSlot = setLayers((layers) =>
  layers.filter(({ id }) => id !== slotCard.id && id !== body.id),
);

/** The changes in the last patch that an app received. */
function sentOps(app: Awaited<ReturnType<typeof join>>): readonly string[] {
  const message = app.received.findLast((item) =>
    Predicate.isTagged(item.message, "PatchAccepted"),
  )?.message;

  return message !== undefined && Predicate.isTagged(message, "PatchAccepted")
    ? message.confirmed.patch.ops.map(({ op }) => op)
    : [];
}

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

  /** Edit the room like an app does: change the design, and send the difference. */
  const editor = (app: Awaited<ReturnType<typeof join>>, name: string) => {
    let seq = 100;

    return async (edit: (file: DesignFile) => DesignFile) => {
      const replica = await Effect.runPromise(server.store.currentReplica(room.roomId));
      seq += 1;
      const opId = { clientId: ClientId.make(name), seq: OperationSeq.make(seq) };
      const patch = diffReplica(replica, edit(replicaToDesign(replica)), opId);
      app.socket.send(encodeClient(ClientMessage.cases.PushPatch.make({ patch })));

      return { patch, inverse: captureUndoEntry(replica, patch) };
    };
  };

  it("never rejects an edit that an older app sent before it heard of a slot", async () => {
    const older = await join(server, room, "older", "?roomVersion=5");
    const current = await join(server, room, "current", currentVersion);
    const replica = await Effect.runPromise(server.store.currentReplica(room.roomId));

    const unsent = diffReplica(
      replica,
      setLayers((layers) => [...layers, note("unsent")])(replicaToDesign(replica)),
      { clientId: ClientId.make("older"), seq: OperationSeq.make(1) },
    );

    await editor(current, "current")(addSlot);
    older.socket.send(encodeClient(ClientMessage.cases.PushPatch.make({ patch: unsent })));
    await older.until(() => older.count("ServerError") > 0);
    await new Promise<void>((resolve) => {
      if (older.socket.readyState === WebSocket.CLOSED) resolve();
      else older.socket.once("close", () => resolve());
    });

    // A rejection makes an app forget the edit. The error makes it offer a copy of all of them.
    expect(older.count("PatchRejected")).toBe(0);
    expect(older.received.some((item) => item.raw.includes("contentSlot"))).toBe(false);

    // Once updated, the app sends the edit again.
    const updated = await join(server, room, "older", currentVersion);
    updated.socket.send(encodeClient(ClientMessage.cases.PushPatch.make({ patch: unsent })));
    await updated.until(() => updated.count("PatchAccepted") === 1);

    const after = replicaToDesign(
      await Effect.runPromise(server.store.currentReplica(room.roomId)),
    );

    expect(after.pages[0].layers.map(({ id }) => id)).toEqual(
      expect.arrayContaining(["slot-card", "slot-body", "unsent"]),
    );
  });

  it("opens for an older app after the last slot is gone, until a slot comes back", async () => {
    const current = await join(server, room, "current", currentVersion);
    const push = editor(current, "current");
    await push(addSlot);
    await current.until(() => current.count("PatchAccepted") === 1);
    const removal = await push(removeSlot);
    await current.until(() => current.count("PatchAccepted") === 2);

    const older = await join(server, room, "older", "?roomVersion=5");
    expect(older.count("Welcome")).toBe(1);
    expect(older.received.some((item) => item.raw.includes("contentSlot"))).toBe(false);
    await editor(older, "older")(setLayers((layers) => [...layers, note("from-older")]));
    await current.until(() => current.count("PatchAccepted") === 3);
    expect(older.count("PatchRejected")).toBe(0);

    // The undo only says that the layers are back. It names no slot.
    const replica = await Effect.runPromise(server.store.currentReplica(room.roomId));
    const opId = { clientId: ClientId.make("current"), seq: OperationSeq.make(200) };
    const { patch } = buildUndoPatch(replica, removal.inverse, opId);
    current.socket.send(encodeClient(ClientMessage.cases.PushPatch.make({ patch })));
    await current.until(() => current.count("PatchAccepted") === 4);
    await older.until(() => older.count("ServerError") === 1);
    expect(older.count("PatchAccepted")).toBe(1);
  });

  it("blocks an older app from joining or destroying slot content once a room uses component slots", async () => {
    const older = await join(server, room, "older", "?roomVersion=5");
    const current = await join(server, room, "current", currentVersion);

    await editor(current, "current")(addSlot);
    await current.until(() => current.count("PatchAccepted") === 1);

    // Older connected client gets a clean ServerError instead of an undecodable slot patch.
    await older.until(() => older.count("ServerError") === 1);
    expect(older.received.some((item) => item.raw.includes("contentSlot"))).toBe(false);
    expect(older.received.at(-1)?.raw).toContain("component slots");

    // A newly connecting older client is also refused cleanly before Welcome.
    const lateOlder = new WebSocket(server.wsUrl + "?roomVersion=5", {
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

  it("asks a version 6 app to update once a room uses version 7 color token links", async () => {
    const v6 = await join(server, room, "v6-client", "?roomVersion=6");
    const v7 = await join(server, room, "v7-client", currentVersion);
    const ink = ColorTokenId.make("ink");

    await editor(
      v7,
      "v7-client",
    )((doc) => ({
      ...doc,
      colorTokens: [{ id: ink, name: "Ink", value: "#112233" }],
      pages: [
        {
          ...doc.pages[0],
          fill: { color: "#112233", colorToken: ink, opacity: 1 },
        },
      ],
    }));

    await v7.until(() => v7.count("PatchAccepted") === 1);
    await v6.until(() => v6.count("ServerError") === 1);
    expect(v6.received.at(-1)?.raw).toContain("color token links");
  });

  it("keeps a version 6 app when a fill gets a link after it became the main one", async () => {
    const v6 = await join(server, room, "v6-client", "?roomVersion=6");
    const v7 = await join(server, room, "v7-client", currentVersion);
    const edit = editor(v7, "v7-client");
    const ink = ColorTokenId.make("ink");

    const card: Layer = {
      ...note("card"),
      fill: "#aabbcc",
      fillStack: { above: [paint({ fill: "#112233" })], below: [] },
    };

    await edit((doc) => ({
      ...setLayers((layers) => [...layers, card])(doc),
      colorTokens: [{ id: ink, name: "Ink", value: "#112233" }],
    }));
    await v7.until(() => v7.count("PatchAccepted") === 1);

    const change = (next: (layer: Layer) => Layer) =>
      edit(
        setLayers((layers) => layers.map((layer) => (layer.id === card.id ? next(layer) : layer))),
      );

    // Someone removes the main fill, so the other one takes its place.
    await change((layer) => ({ ...Struct.omit(layer, ["fillStack"]), fill: "#112233" }));
    await v7.until(() => v7.count("PatchAccepted") === 2);
    const { patch } = await change((layer) => ({ ...layer, fillToken: ink }));
    await v6.until(() => v6.count("PatchAccepted") + v6.count("ServerError") === 3);

    // The write names a paint that was not the main one when the layer was made.
    expect(patch.ops.map(({ op }) => op)).toEqual(["layer.fill.set"]);
    expect(v6.count("ServerError")).toBe(0);
    const shown = normalizeReplica(v6.room()).pages[0].layers.find(({ id }) => id === card.id);
    expect(shown?.fillToken).toBe(ink);

    const late = await join(server, room, "late-v6", "?roomVersion=6");
    expect(late.count("ServerError")).toBe(0);

    // The same link on the other paint is new in version 7.
    await change((layer) => ({
      ...layer,
      fillStack: { above: [paint({ fill: "#112233", fillToken: ink })], below: [] },
    }));
    await v6.until(() => v6.count("ServerError") === 1);
    expect(v6.received.at(-1)?.raw).toContain("color token links");
  });

  for (const version of [6, 5, 3])
    it(`tells a version ${String(version)} app which color a deleted token leaves`, async () => {
      const query = `?roomVersion=${String(version)}`;
      const current = await join(server, room, "current", currentVersion);
      const older = await join(server, room, "older", query);
      const edit = editor(current, "current");
      const ink = ColorTokenId.make("ink");
      const card: Layer = { ...note("card"), fill: "#112233", fillToken: ink };

      await edit((doc) => ({
        ...setLayers((layers) => [...layers, card])(doc),
        colorTokens: [{ id: ink, name: "Ink", value: "#112233" }],
      }));
      await current.until(() => current.count("PatchAccepted") === 1);
      current.edit({ op: "colorToken.value", id: ink, value: "#ff0000" });
      await current.until(() => current.count("PatchAccepted") === 2);
      current.edit({ op: "colorToken.alive", id: ink, value: false });
      await older.until(() => older.count("PatchAccepted") === 3);

      // The current app hears only of the deletion. The older one is told what else it does.
      expect(sentOps(current)).toEqual(["colorToken.alive"]);
      expect(sentOps(older)).toContain("colorToken.alive");
      expect(older.received.at(-1)?.raw).toContain('"value":"#ff0000"');

      // A nudge of the older app comes back without a color. Nobody sees the first one again.
      older.edit({ op: "layer.set", id: card.id, set: { field: "x", value: 301 } });
      await current.until(() => current.count("PatchAccepted") === 4);

      const late = await join(server, room, "late", query);

      for (const person of [current, older, late]) {
        const stored = replicaToDesign(person.room()).pages[0].layers;
        const shown = stored.find(({ id }) => id === card.id);
        expect(shown?.fill).toBe("#ff0000");
        expect(shown?.fillToken).toBeUndefined();
      }

      expect(late.received[0]?.raw).toContain('"#ff0000"');
      expect(late.received[0]?.raw).not.toContain('"#112233"');

      // The undo is one short message. The older app gets the link in its own words, and what it
      // changed since stays.
      older.edit({
        op: "layer.set",
        id: card.id,
        set: { field: "border", value: { width: 3, color: "#00ff00" } },
      });
      current.edit({ op: "colorToken.alive", id: ink, value: true, links: true });
      await older.until(() => older.count("PatchAccepted") === 6);
      await current.until(() => current.count("PatchAccepted") === 6);
      expect(sentOps(current)).toEqual(["colorToken.alive"]);
      expect(sentOps(older)).toEqual(["colorToken.alive", "layer.set", "layer.set"]);
      expect(older.received.at(-1)?.raw).not.toContain('"links"');

      for (const person of [current, older]) {
        const shown = replicaToDesign(person.room()).pages[0].layers.find(
          ({ id }) => id === card.id,
        );

        expect(shown).toMatchObject({
          x: 301,
          fill: "#ff0000",
          fillToken: ink,
          border: { width: 3, color: "#00ff00" },
        });
      }
    });

  it("asks a version 6 app to update when a main fill returns above a linked one", async () => {
    const v7 = await join(server, room, "v7-client", currentVersion);
    const edit = editor(v7, "v7-client");
    const ink = ColorTokenId.make("ink");

    const card: Layer = {
      ...note("card"),
      fill: "#aabbcc",
      fillStack: { above: [paint({ fill: "#112233", fillToken: ink })], below: [] },
    };

    await edit((doc) => ({
      ...setLayers((layers) => [...layers, card])(doc),
      colorTokens: [{ id: ink, name: "Ink", value: "#112233" }],
    }));
    await v7.until(() => v7.count("PatchAccepted") === 1);

    // The other fill takes the place of the removed one, where version 6 can read its link.
    const removal = await edit(
      setLayers((layers) =>
        layers.map((layer) =>
          layer.id === card.id
            ? { ...Struct.omit(layer, ["fillStack"]), fill: "#112233", fillToken: ink }
            : layer,
        ),
      ),
    );

    await v7.until(() => v7.count("PatchAccepted") === 2);
    const v6 = await join(server, room, "v6-client", "?roomVersion=6");
    expect(v6.count("ServerError")).toBe(0);
    v6.edit({
      op: "layer.fill.set",
      id: card.id,
      fill: FillId.make("start-0"),
      write: { field: "fillOpacity", value: 0.5 },
    });
    await v7.until(() => v7.count("PatchAccepted") === 3);

    const { patch } = buildUndoPatch(v7.room(), removal.inverse, {
      clientId: ClientId.make("v7-client"),
      seq: OperationSeq.make(200),
    });

    expect(patch.ops.map(({ op }) => op)).toEqual(["layer.fill.restore", "layer.fill.set"]);
    v7.socket.send(encodeClient(ClientMessage.cases.PushPatch.make({ patch })));
    await v6.until(() => v6.count("ServerError") === 1);
    expect(v6.received.at(-1)?.raw).toContain("color token links");
    const stored = await Effect.runPromise(server.store.currentReplica(room.roomId));
    const shown = replicaToDesign(stored).pages[0].layers.find(({ id }) => id === card.id);
    expect(shown?.fill).toBe("#aabbcc");
    expect(shown?.fillStack?.above).toEqual([
      { fill: "#112233", fillToken: ink, fillEnabled: true, fillOpacity: 0.5 },
    ]);
  });

  it("opens for a version 6 app once everything with a version 7 link is deleted", async () => {
    const v7 = await join(server, room, "v7-client", currentVersion);
    const edit = editor(v7, "v7-client");
    const ink = ColorTokenId.make("ink");
    const link = { color: "#112233", colorToken: ink };
    const extra = PageId.make("extra");

    const gradient: Gradient = {
      kind: "linear",
      angle: 90,
      stops: [
        { position: 0, opacity: 1, ...link },
        { position: 100, color: "#ffffff", opacity: 1 },
      ],
    };

    const kept: Layer = {
      ...note("kept"),
      fillStack: { above: [paint({ fill: gradient })], below: [] },
    };

    const gone: Layer = { ...note("gone"), outline: { width: 2, ...link }, fill: gradient };

    await edit((doc) => {
      const linked = setLayers((layers) => [...layers, kept, gone])(doc);

      return {
        ...linked,
        colorTokens: [{ id: ink, name: "Ink", value: "#112233" }],
        pages: [
          linked.pages[0],
          { id: extra, name: "Extra", layers: [], fill: { opacity: 1, ...link } },
        ],
      };
    });
    await v7.until(() => v7.count("PatchAccepted") === 1);

    const deletion = await edit((doc) => {
      const [page] = setLayers((layers) =>
        layers
          .filter(({ id }) => id !== gone.id)
          .map((layer) => (layer.id === kept.id ? Struct.omit(layer, ["fillStack"]) : layer)),
      )(doc).pages;

      return { ...doc, activePageId: page.id, pages: [page] };
    });

    await v7.until(() => v7.count("PatchAccepted") === 2);

    const v6 = await join(server, room, "v6-client", "?roomVersion=6");
    expect(v6.count("ServerError")).toBe(0);
    expect(v6.received[0]?.raw).not.toContain('"colorToken":');
    expect(replicaToDesign(v6.room())).toEqual(replicaToDesign(v7.room()));

    // Undo brings the links back, so the older app has to leave.
    const { patch } = buildUndoPatch(v7.room(), deletion.inverse, {
      clientId: ClientId.make("v7-client"),
      seq: OperationSeq.make(200),
    });

    v7.socket.send(encodeClient(ClientMessage.cases.PushPatch.make({ patch })));
    await v6.until(() => v6.count("ServerError") === 1);
    expect(v6.received.at(-1)?.raw).toContain("color token links");

    const restored = replicaToDesign(
      await Effect.runPromise(server.store.currentReplica(room.roomId)),
    );

    expect(restored.pages[1]?.fill).toEqual({ opacity: 1, ...link });
    expect(restored.pages[0].layers.find(({ id }) => id === gone.id)?.outline).toEqual(
      gone.outline,
    );
    expect(restored.pages[0].layers.find(({ id }) => id === kept.id)?.fillStack).toEqual(
      kept.fillStack,
    );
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

describe("room version 8 gating for instance size overrides", () => {
  const mainId = LayerId.make("main-card");
  const instId = LayerId.make("inst-card");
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

    const base = fromSheet({
      version: 1,
      name: "Instance size room",
      layers: [
        { ...newLayer(mainId, "Frame", { x: 0, y: 0, width: 180, height: 90 }), name: "Card" },
      ],
    });

    const promoted = Effect.runSync(changeComponent(base, { kind: "promote", id: mainId }));

    const design = Effect.runSync(
      changeComponent(promoted, {
        kind: "instantiate",
        id: instId,
        source: mainId,
        parent: null,
        x: 240,
        y: 0,
      }),
    );

    const created = await server.createRoom({ roomId: RoomId.make("instance-size-room"), design });
    room = { roomId: created.roomId, token: created.editorToken };
  });

  afterEach(() => cleanUp());

  it("evicts a v7 app on an instance size override, blocks rejoin, and allows rejoin after deletion", async () => {
    const current = await join(server, room, "current", currentVersion);
    const v7 = await join(server, room, "v7", "?roomVersion=7");
    expect(v7.socket.readyState).toBe(WebSocket.OPEN);

    // Current app overrides instance width -> v7 receives an update error and closes.
    current.edit(
      { op: "layer.override.set", id: instId, slot: mainId, set: { field: "width", value: 280 } },
      { op: "layer.set", id: instId, set: { field: "width", value: 280 } },
    );

    await current.until(() => current.count("PatchAccepted") === 1);
    await v7.until(() => v7.count("ServerError") > 0);
    expect(v7.received.at(-1)?.raw).toMatch(/instance size overrides.*Update Draftroom/i);

    // A new v7 connection is rejected while the size override is live.
    const lateV7 = new WebSocket(server.wsUrl + "?roomVersion=7", {
      headers: { Origin: "http://127.0.0.1:5173" },
    });

    const lateMessages: string[] = [];
    lateV7.on("message", (data) => {
      if (Buffer.isBuffer(data)) lateMessages.push(data.toString("utf8"));
    });

    await new Promise<void>((resolve, reject) => {
      lateV7.once("open", () => resolve());
      lateV7.once("error", reject);
    });

    lateV7.send(
      encodeClient(
        ClientMessage.cases.Join.make({
          roomId: room.roomId,
          clientId: ClientId.make("v7-blocked"),
          token: Redacted.value(room.token),
          lastSeq: ServerSeq.make(0),
          presence: {
            name: "v7-blocked",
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
      lateV7.once("close", () => resolve());
    });

    expect(
      lateMessages.some(
        (raw) => raw.includes("ServerError") && raw.includes("instance size overrides"),
      ),
    ).toBe(true);
    expect(lateMessages.some((raw) => raw.includes("Welcome"))).toBe(false);

    // Deleting the resized instance allows a v7 app to join cleanly again.
    current.edit({ op: "layer.alive", id: instId, value: false });
    await current.until(() => current.count("PatchAccepted") === 2);

    const rejoined = await join(server, room, "v7-rejoined", "?roomVersion=7");
    expect(rejoined.count("Welcome")).toBe(1);
    expect(rejoined.count("ServerError")).toBe(0);
    expect(rejoined.socket.readyState).toBe(WebSocket.OPEN);
  });
});

describe("SVG group styles and room version 9", () => {
  const svgId = LayerId.make("svg-icon");
  const pathId = LayerId.make("svg-glyph");
  const plainId = LayerId.make("plain-group");
  const rectId = LayerId.make("plain-rect");
  const box = { x: 0, y: 0, width: 100, height: 80 };

  function legacyFixture(): DesignFile {
    // Matches eb63f17 / 2c4352ae: placeholder fill "#ffffff", omitted fillEnabled, numeric radius.
    const layers: readonly Layer[] = [
      {
        ...newLayer(svgId, "Frame", box),
        name: "Icon",
        group: true,
        radius: 6,
        overflow: "hidden",
      },
      {
        ...newLayer(pathId, "Path", { x: 10, y: 10, width: 40, height: 40 }, svgId),
        name: "Glyph",
        fill: "#224466",
        path: {
          width: 40,
          height: 40,
          closed: true,
          nodes: [
            { x: 0, y: 0 },
            { x: 40, y: 0 },
            { x: 20, y: 40 },
          ],
        },
      },
      {
        ...newLayer(plainId, "Frame", { ...box, x: 140 }),
        name: "Plain Group",
        group: true,
        radius: 4,
      },
      newLayer(rectId, "Rectangle", { x: 0, y: 0, width: 40, height: 40 }, plainId),
    ];

    return fromSheet({ version: 1, name: "Legacy SVG Room", layers });
  }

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

    const created = await server.createRoom({
      roomId: RoomId.make("svg-panels-room"),
      design: legacyFixture(),
    });

    room = { roomId: created.roomId, token: created.editorToken };
  });

  afterEach(() => cleanUp());

  it("lets older apps join legacy SVG rooms, asks them to update on SVG styles, preserves values, and unblocks when cleared", async () => {
    // Legacy SVG group with placeholder fill & numeric radius does NOT block v7 or v8 clients.
    const current = await join(server, room, "current", currentVersion);
    const v8 = await join(server, room, "v8-client", "?roomVersion=8");
    expect(v8.count("Welcome")).toBe(1);
    expect(v8.count("ServerError")).toBe(0);

    // Current app styles the SVG group (fill + border).
    current.edit(
      { op: "layer.set", id: svgId, set: { field: "fillEnabled", value: true } },
      { op: "layer.set", id: svgId, set: { field: "fill", value: "#ff5500" } },
      {
        op: "layer.set",
        id: svgId,
        set: {
          field: "border",
          value: { width: 3, color: "#112233", placement: "outside", enabled: true },
        },
      },
    );

    await current.until(() => current.count("PatchAccepted") === 1);
    await v8.until(() => v8.count("ServerError") === 1);

    const err = v8.received.find((entry) => Predicate.isTagged(entry.message, "ServerError"));
    expect(err).toBeDefined();

    if (err !== undefined && Predicate.isTagged(err.message, "ServerError")) {
      expect(err.message.message).toContain("SVG styles");
    }

    // A fresh v8 client joining while SVG styles are present also sees ServerError and never wipes values.
    const lateV8 = new WebSocket(server.wsUrl + "?roomVersion=8", {
      headers: { Origin: "http://127.0.0.1:5173" },
    });

    const lateMessages: string[] = [];
    lateV8.on("message", (data) => {
      if (Buffer.isBuffer(data)) lateMessages.push(data.toString("utf8"));
    });

    await new Promise<void>((resolve, reject) => {
      lateV8.once("open", () => resolve());
      lateV8.once("error", reject);
    });

    lateV8.send(
      encodeClient(
        ClientMessage.cases.Join.make({
          roomId: room.roomId,
          clientId: ClientId.make("late-v8"),
          token: Redacted.value(room.token),
          lastSeq: ServerSeq.make(0),
          presence: {
            name: "late-v8",
            color: "#6346ed",
            kind: "user",
            pageId: PageId.make("canvas"),
            cursor: null,
            selection: [],
          },
        }),
      ),
    );

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for ServerError")), 5_000);
      lateV8.on("message", () => {
        if (lateMessages.some((raw) => raw.includes("SVG styles"))) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    lateV8.close();

    // Current client still has all SVG group styles intact.
    const styled = normalizeReplica(current.room()).pages[0].layers.find((l) => l.id === svgId);
    expect(styled?.fillEnabled).toBe(true);
    expect(styled?.fill).toBe("#ff5500");
    expect(styled?.border?.width).toBe(3);

    // Clearing SVG group styles allows v8 clients to join again cleanly.
    current.edit(
      { op: "layer.set", id: svgId, set: { field: "fillEnabled", value: false } },
      { op: "layer.unset", id: svgId, field: "border" },
    );
    await current.until(() => current.count("PatchAccepted") === 2);

    const returnedV8 = await join(server, room, "returned-v8", "?roomVersion=8");
    expect(returnedV8.count("Welcome")).toBe(1);
    expect(returnedV8.count("ServerError")).toBe(0);
  });
});
