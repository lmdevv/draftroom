import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, assert, describe, it } from "vitest";
import { Effect, Option, Predicate, Redacted, Result, Schema } from "effect";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocket } from "ws";
import {
  ClientId,
  ClientMessage,
  CommentAction,
  CommentAuthorId,
  CommentMessageId,
  CommentThreadId,
  editTools,
  fromSheet,
  LayerId,
  MemberId,
  mcpInstructions,
  newLayer,
  PageId,
  RoomId,
  ServerMessage,
  ServerSeq,
  TeamId,
  tools,
  type DesignFile,
  type PresencePayload,
  OperationSeq,
  diffReplica,
  normalizeReplica,
} from "@draftroom/core";
import { openAgentCredentialsStore } from "./agent-credentials.ts";
import type { InviteMailMessage, MailSenderInterface } from "./mail-sink.ts";
import { openMembersStore } from "./members.ts";
import { openOAuthStore } from "./oauth.ts";
import { startCollabServer, type CollabServer } from "./server.ts";
import { openRoomStore } from "./storage.ts";
import { createTempDb } from "./temp-db.ts";

const encodeClientMessage = Schema.encodeSync(Schema.fromJsonString(ClientMessage));

const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const CreateRoomResponse = Schema.Struct({
  roomId: RoomId,
  teamId: Schema.NonEmptyString,
  sessionToken: Schema.NonEmptyString,
  member: Schema.Struct({
    memberId: Schema.NonEmptyString,
    displayName: Schema.NonEmptyString,
    role: Schema.Literals(["admin", "editor", "viewer"]),
  }),
});

const CreateAgentCredResponse = Schema.Struct({
  mcpUrl: Schema.NonEmptyString,
  token: Schema.NonEmptyString,
  credential: Schema.Struct({
    credentialId: Schema.NonEmptyString,
    roomId: RoomId,
    name: Schema.NonEmptyString,
    role: Schema.Literals(["viewer", "editor"]),
    grantedRole: Schema.Literals(["viewer", "editor"]),
    createdByMemberId: Schema.NonEmptyString,
    createdByName: Schema.NonEmptyString,
    createdAt: Schema.Int,
    expiresAt: Schema.NullOr(Schema.Int),
    lastUsedAt: Schema.NullOr(Schema.Int),
    revokedAt: Schema.NullOr(Schema.Int),
    status: Schema.Literals(["active", "revoked", "expired"]),
    canRevoke: Schema.Boolean,
  }),
});

const ListAgentCredsResponse = Schema.Struct({
  roomId: RoomId,
  mcpUrl: Schema.NonEmptyString,
  credentials: Schema.Array(CreateAgentCredResponse.fields.credential),
});

const AcceptInviteResponse = Schema.Struct({
  sessionToken: Schema.NonEmptyString,
  member: Schema.Struct({
    memberId: Schema.NonEmptyString,
    displayName: Schema.NonEmptyString,
    role: Schema.Literals(["admin", "editor", "viewer"]),
  }),
});

const OAuthRegisterResponse = Schema.Struct({
  client_id: Schema.NonEmptyString,
  client_name: Schema.NonEmptyString,
  redirect_uris: Schema.Array(Schema.NonEmptyString),
});

const OAuthTokenResponse = Schema.Struct({
  access_token: Schema.NonEmptyString,
  token_type: Schema.Literal("Bearer"),
  scope: Schema.NonEmptyString,
});

const decodeCreateRoom = Schema.decodeUnknownSync(CreateRoomResponse);

const decodeCreateAgentCred = Schema.decodeUnknownSync(CreateAgentCredResponse);

const decodeListAgentCreds = Schema.decodeUnknownSync(ListAgentCredsResponse);

const decodeAcceptInvite = Schema.decodeUnknownSync(AcceptInviteResponse);

const decodeOAuthRegister = Schema.decodeUnknownSync(OAuthRegisterResponse);

const decodeOAuthToken = Schema.decodeUnknownSync(OAuthTokenResponse);

const decodeDuplicates = Schema.decodeUnknownSync(
  Schema.Struct({
    duplicates: Schema.Array(Schema.Struct({ sourceId: Schema.String, nodeId: Schema.String })),
  }),
);

const decodeChildren = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        children: Schema.Array(
          Schema.Struct({ id: Schema.String, name: Schema.String, kind: Schema.String }),
        ),
      }),
    ),
  }),
);

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

function starterDesign(): DesignFile {
  const frame = {
    ...newLayer(LayerId.make("board-1"), "Frame", { x: 0, y: 0, width: 480, height: 320 }),
    name: "Hero Board",
  };

  const rect = {
    ...newLayer(
      LayerId.make("rect-1"),
      "Rectangle",
      { x: 24, y: 32, width: 120, height: 80 },
      frame.id,
    ),
    name: "Card",
    fill: "#6346ed",
  };

  const title = {
    ...newLayer(
      LayerId.make("text-1"),
      "Text",
      { x: 24, y: 140, width: 240, height: 40 },
      frame.id,
    ),
    name: "Headline",
    text: "Initial Heading",
    fill: "#111111",
  };

  return fromSheet({ version: 1, name: "Remote MCP Deck", layers: [frame, rect, title] });
}

function makePresence(name: string): PresencePayload {
  return {
    name,
    color: "#6346ed",
    kind: "user",
    pageId: PageId.make("canvas"),
    cursor: null,
    selection: [],
  };
}

function makeTestMailSender() {
  const sent: InviteMailMessage[] = [];

  const mailSender: MailSenderInterface = {
    send: (message) =>
      Effect.sync(() => {
        sent.push(message);
      }),
    readSent: Effect.sync(() => [...sent]),
  };

  return { sent, mailSender };
}

async function createTeamRoom(server: CollabServer, design: DesignFile = starterDesign()) {
  const adminToken = server.adminToken;

  if (adminToken === null) throw new Error("Expected admin token");

  const res = await fetch(server.url + "/api/rooms", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + Redacted.value(adminToken),
    },
    body: JSON.stringify({
      design,
      teamName: "Design Team",
      ownerName: "Alice Admin",
      ownerEmail: "alice@example.test",
      linkAccess: "team",
    }),
  });

  assert.strictEqual(res.status, 201);

  return decodeCreateRoom(decodeJson(await res.text()));
}

/** Get a sign-in code the way the Share dialog does. */
async function requestSignInCode(
  server: CollabServer,
  room: { readonly roomId: RoomId; readonly sessionToken: string },
): Promise<string> {
  const res = await fetch(
    server.url + "/api/rooms/" + room.roomId + "/agent-credentials/sign-in-code",
    { method: "POST", headers: { Authorization: "Bearer " + room.sessionToken } },
  );

  assert.strictEqual(res.status, 201);

  return Schema.decodeUnknownSync(Schema.Struct({ code: Schema.NonEmptyString }))(
    decodeJson(await res.text()),
  ).code;
}

async function inviteAndAccept(
  server: CollabServer,
  sent: readonly InviteMailMessage[],
  roomId: RoomId,
  adminToken: string,
  email: string,
  displayName: string,
  role: "admin" | "editor" | "viewer",
) {
  const before = sent.length;

  const invRes = await fetch(server.url + "/api/rooms/" + roomId + "/invitations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + adminToken,
    },
    body: JSON.stringify({
      recipients: [{ email, displayName, role }],
      editorBaseUrl: "http://127.0.0.1:4175/",
    }),
  });

  assert.strictEqual(invRes.status, 201);
  const mail = sent[before];

  if (mail === undefined) throw new Error("Expected invite mail");
  const hashParams = new URLSearchParams(mail.inviteUrl.slice(mail.inviteUrl.indexOf("#") + 1));
  const inviteToken = hashParams.get("invite");

  if (inviteToken === null) throw new Error("Expected invite token in fragment");

  const acceptRes = await fetch(server.url + "/api/invitations/accept", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + inviteToken,
    },
    body: JSON.stringify({ displayName }),
  });

  assert.strictEqual(acceptRes.status, 200);

  return decodeAcceptInvite(decodeJson(await acceptRes.text()));
}

async function createAgentCredential(
  server: CollabServer,
  roomId: RoomId,
  memberToken: string,
  payload: {
    readonly name: string;
    readonly role: "viewer" | "editor" | "admin";
    readonly expiresInMs?: number | null;
  },
) {
  return await fetch(server.url + "/api/rooms/" + roomId + "/agent-credentials", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + memberToken,
    },
    body: JSON.stringify(payload),
  });
}

async function connectMcpClient(
  mcpUrl: string,
  token: string,
  options?: {
    readonly clientName?: string;
    readonly extraHeaders?: Readonly<Record<string, string>>;
  },
) {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: "Bearer " + token,
        ...options?.extraHeaders,
      },
    },
  });

  const client = new Client({
    name: options?.clientName ?? "cloud-agent-test",
    version: "1.0.0",
  });

  await client.connect(transport);

  return { client, transport };
}

function connectWsEditor(
  wsUrl: string,
  roomId: RoomId,
  clientId: string,
  token: string,
  name: string,
) {
  return new Promise<{
    readonly socket: WebSocket;
    readonly messages: ServerMessage[];
    readonly waitForMessage: <T extends ServerMessage>(
      predicate: (msg: ServerMessage) => msg is T,
      timeoutMs?: number,
    ) => Promise<T>;
    readonly close: () => Promise<void>;
  }>((resolve, reject) => {
    const socket = new WebSocket(wsUrl, {
      headers: {
        Origin: "http://127.0.0.1:4175",
        Authorization: "Bearer " + token,
      },
    });

    const messages: ServerMessage[] = [];
    const waiters: ((msg: ServerMessage) => void)[] = [];

    socket.on("message", (raw) => {
      if (!Buffer.isBuffer(raw)) return;
      const text = raw.toString("utf8");
      const parsed = decodeServerMessage(text);

      if (Option.isNone(parsed)) return;
      messages.push(parsed.value);

      for (const listener of waiters.slice()) listener(parsed.value);
    });

    const waitForMessage = <T extends ServerMessage>(
      predicate: (msg: ServerMessage) => msg is T,
      timeoutMs = 5_000,
    ): Promise<T> => {
      const existing = messages.find(predicate);

      if (existing !== undefined) return Promise.resolve(existing);

      return new Promise<T>((res, rej) => {
        const timer = setTimeout(() => {
          rej(new Error("Timed out waiting for WebSocket message"));
        }, timeoutMs);

        const listener = (msg: ServerMessage) => {
          if (!predicate(msg)) return;
          clearTimeout(timer);
          const idx = waiters.indexOf(listener);

          if (idx >= 0) waiters.splice(idx, 1);
          res(msg);
        };

        waiters.push(listener);
      });
    };

    const close = () =>
      new Promise<void>((done) => {
        if (socket.readyState === WebSocket.CLOSED) {
          done();

          return;
        }

        socket.once("close", () => done());
        socket.close();
      });

    socket.once("error", reject);

    socket.once("open", () => {
      socket.send(
        encodeClientMessage(
          ClientMessage.cases.Join.make({
            roomId,
            clientId: ClientId.make(clientId),
            lastSeq: ServerSeq.make(0),
            presence: makePresence(name),
          }),
        ),
      );

      void (async () => {
        try {
          await waitForMessage((msg): msg is Extract<ServerMessage, { _tag: "Welcome" }> =>
            Predicate.isTagged(msg, "Welcome"),
          );
          resolve({ socket, messages, waitForMessage, close });
        } catch (err) {
          reject(err);
        }
      })();
    });
  });
}

function getStructured(
  result: Awaited<ReturnType<Client["callTool"]>>,
): Record<string, Schema.Json> {
  const decoded = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
    result.structuredContent,
  );

  return decoded;
}

describe("remote MCP server over Streamable HTTP", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    const fns = cleanups.splice(0, cleanups.length).toReversed();
    await fns.reduce<Promise<void>>((chain, fn) => chain.then(fn), Promise.resolve());
  });

  it("shares the exact local MCP tool manifest and instructions, reads and edits with no editor open, and persists across server restarts", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);

    const server1 = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    let server1Closed = false;

    cleanups.push(async () => {
      if (!server1Closed) await server1.close();
    });

    const room = await createTeamRoom(server1);

    const credRes = await createAgentCredential(server1, room.roomId, room.sessionToken, {
      name: "Cloud Builder",
      role: "editor",
    });

    assert.strictEqual(credRes.status, 201);
    const created = decodeCreateAgentCred(decodeJson(await credRes.text()));
    assert.strictEqual(created.credential.lastUsedAt, null);

    // Raw token is NEVER persisted in SQLite (stored hashed only).
    const inspectDb = new DatabaseSync(tmp.dbPath);

    try {
      const rows = inspectDb
        .prepare("SELECT token_hash FROM agent_credentials WHERE credential_id = ?")
        .all(created.credential.credentialId);

      assert.strictEqual(rows.length, 1);
      assert.strictEqual(JSON.stringify(rows).includes(created.token), false);
    } finally {
      inspectDb.close();
    }

    // Connect real MCP client with NO browser editor open!
    const { client, transport } = await connectMcpClient(created.mcpUrl, created.token);

    try {
      assert.strictEqual(client.getInstructions(), mcpInstructions);

      const listed = await client.listTools();
      const expectedNames = [...tools.map((t) => t.name), ...editTools.map((t) => t.name)];
      assert.deepStrictEqual(
        listed.tools.map((t) => t.name),
        expectedNames,
      );

      // Read tools with no editor open.
      const basic = await client.callTool({ name: "get_basic_info", arguments: {} });
      assert.strictEqual(basic.isError, false);
      const basicData = getStructured(basic);

      const artboards = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            measured: Schema.Boolean,
            rendered: Schema.Boolean,
          }),
        ),
      )(basicData.artboards);

      assert.strictEqual(artboards.length, 1);
      assert.strictEqual(artboards[0]?.id, "board-1");
      assert.strictEqual(artboards[0]?.measured, false);
      assert.strictEqual(artboards[0]?.rendered, false);

      const found = await client.callTool({
        name: "find_nodes",
        arguments: {
          name: "Card",
          filters: [{ styleName: "background-color", styleValue: "#6346ed" }],
        },
      });

      assert.strictEqual(found.isError, false);
      assert.strictEqual(getStructured(found).total, 1);

      const info = await client.callTool({
        name: "get_node_info",
        arguments: { nodeIds: ["rect-1", "missing-id"] },
      });

      assert.strictEqual(info.isError, false);
      assert.deepStrictEqual(getStructured(info).notFound, ["missing-id"]);

      const children = await client.callTool({
        name: "get_children",
        arguments: { nodeIds: ["board-1"] },
      });

      assert.strictEqual(children.isError, false);

      const summary = await client.callTool({
        name: "get_tree_summary",
        arguments: { nodeIds: ["board-1"] },
      });

      assert.strictEqual(summary.isError, false);

      const shaders = await client.callTool({ name: "list_shaders", arguments: {} });
      assert.strictEqual(shaders.isError, false);

      const fontInfo = await client.callTool({
        name: "get_font_family_info",
        arguments: { family: "Inter" },
      });

      assert.strictEqual(fontInfo.isError, false);
      assert.strictEqual(getStructured(fontInfo).source, "web");
      assert.strictEqual(getStructured(fontInfo).localFontsChecked, false);

      // Edit tools with no editor open.
      const renamed = await client.callTool({
        name: "rename_nodes",
        arguments: { updates: [{ nodeId: "rect-1", name: "Primary Card" }] },
      });

      assert.strictEqual(renamed.isError, false);
      assert.strictEqual(getStructured(renamed).measured, false);

      const textSet = await client.callTool({
        name: "set_text_content",
        arguments: { updates: [{ nodeId: "text-1", html: "Hello &amp; Welcome<br>Line 2" }] },
      });

      assert.strictEqual(textSet.isError, false);

      const badText = await client.callTool({
        name: "set_text_content",
        arguments: { updates: [{ nodeId: "text-1", html: "<b>Not allowed</b>" }] },
      });

      assert.strictEqual(badText.isError, true);

      const styled = await client.callTool({
        name: "update_styles",
        arguments: {
          updates: [
            { nodeIds: ["rect-1"], styles: { width: "220px", backgroundColor: "#0f9d7a" } },
          ],
        },
      });

      assert.strictEqual(styled.isError, false);

      const createdBoard = await client.callTool({
        name: "create_artboard",
        arguments: { name: "Mobile Frame", styles: { width: 390, height: 844 } },
      });

      assert.strictEqual(createdBoard.isError, false);

      const createdTokens = await client.callTool({
        name: "create_tokens",
        arguments: { tokens: [{ kind: "color", name: "Brand / Accent", value: "#ff5500" }] },
      });

      assert.strictEqual(createdTokens.isError, false);

      const createdPage = await client.callTool({
        name: "create_page",
        arguments: { name: "Specs" },
      });

      assert.strictEqual(createdPage.isError, false);

      const shaderAdded = await client.callTool({
        name: "set_shader_fill",
        arguments: { targetNodeId: "board-1", kind: "mesh-gradient", name: "Mesh BG" },
      });

      assert.strictEqual(shaderAdded.isError, false);

      const finished = await client.callTool({
        name: "finish_working_on_nodes",
        arguments: {},
      });

      assert.strictEqual(finished.isError, false);
    } finally {
      await transport.terminateSession().catch(() => undefined);
      await client.close();
    }

    // Verify lastUsedAt was updated in credential listing.
    const listRes = await fetch(server1.url + "/api/rooms/" + room.roomId + "/agent-credentials", {
      headers: { Authorization: "Bearer " + room.sessionToken },
    });

    assert.strictEqual(listRes.status, 200);
    const listedCreds = decodeListAgentCreds(decodeJson(await listRes.text()));
    assert.strictEqual(listedCreds.credentials.length, 1);
    assert.ok(listedCreds.credentials[0]?.lastUsedAt !== null);

    // Close server1 and reopen a brand-new server on the exact same SQLite DB!
    await server1.close();
    server1Closed = true;

    const server2 = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    cleanups.push(() => server2.close());

    const reopened = await connectMcpClient(server2.mcpUrl, created.token);

    try {
      const infoAfter = await reopened.client.callTool({
        name: "get_node_info",
        arguments: { nodeIds: ["rect-1", "text-1"] },
      });

      assert.strictEqual(infoAfter.isError, false);

      const nodes = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            width: Schema.Finite,
            fill: Schema.String,
            textContent: Schema.optionalKey(Schema.String),
          }),
        ),
      )(getStructured(infoAfter).nodes);

      assert.strictEqual(nodes[0]?.name, "Primary Card");
      assert.strictEqual(nodes[0]?.width, 220);
      assert.strictEqual(nodes[0]?.fill, "#0f9d7a");
      assert.strictEqual(nodes[1]?.textContent, "Hello & Welcome\nLine 2");

      const tokensAfter = await reopened.client.callTool({ name: "get_tokens", arguments: {} });
      assert.strictEqual(tokensAfter.isError, false);

      const colorTokens = Schema.decodeUnknownSync(
        Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
      )(getStructured(tokensAfter).colorTokens);

      assert.ok(colorTokens.some((t) => t.name === "Brand / Accent" && t.value === "#ff5500"));

      const basicAfter = await reopened.client.callTool({ name: "get_basic_info", arguments: {} });

      const pagesAfter = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Struct({ type: Schema.String, name: Schema.optionalKey(Schema.String) }),
        ),
      )(getStructured(basicAfter).pages);

      assert.ok(pagesAfter.some((p) => p.name === "Specs"));
    } finally {
      await reopened.client.close();
    }
  });

  it("broadcasts agent edits live to open editors and manages agent presence lifecycle", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    cleanups.push(() => server.close());

    const room = await createTeamRoom(server);

    const credRes = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Design Reviewer",
      role: "editor",
    });

    const created = decodeCreateAgentCred(decodeJson(await credRes.text()));

    // Open a live WebSocket editor.
    const editor = await connectWsEditor(
      server.wsUrl,
      room.roomId,
      "editor-tab-1",
      room.sessionToken,
      "Alice Admin",
    );

    cleanups.push(() => editor.close());

    // Agent connects -> editor receives PresenceBroadcast with kind: "mcp".
    const { client, transport } = await connectMcpClient(created.mcpUrl, created.token, {
      clientName: "ClaudeCloud",
    });

    const agentJoin = await editor.waitForMessage(
      (msg): msg is Extract<ServerMessage, { _tag: "PresenceBroadcast" }> =>
        Predicate.isTagged(msg, "PresenceBroadcast") && msg.peer.kind === "mcp",
    );

    assert.ok(agentJoin.peer.name.includes("Design Reviewer"));

    // Second editor joining now sees the remote MCP agent in Welcome.peers!
    const editor2 = await connectWsEditor(
      server.wsUrl,
      room.roomId,
      "editor-tab-2",
      room.sessionToken,
      "Alice Tab 2",
    );

    cleanups.push(() => editor2.close());

    const welcome2 = editor2.messages.find((m): m is Extract<ServerMessage, { _tag: "Welcome" }> =>
      Predicate.isTagged(m, "Welcome"),
    );

    assert.ok(welcome2 !== undefined);
    assert.ok(
      welcome2.peers.some((p) => p.kind === "mcp" && p.clientId === agentJoin.peer.clientId),
    );

    // Agent makes an edit -> open editors immediately receive one PatchAccepted.
    const editRes = await client.callTool({
      name: "rename_nodes",
      arguments: { updates: [{ nodeId: "rect-1", name: "Live Agent Edit" }] },
    });

    assert.strictEqual(editRes.isError, false);

    const accepted = await editor.waitForMessage(
      (msg): msg is Extract<ServerMessage, { _tag: "PatchAccepted" }> =>
        Predicate.isTagged(msg, "PatchAccepted"),
    );

    assert.strictEqual(accepted.confirmed.serverSeq, 1);

    // Agent ends session -> open editors immediately receive PeerLeft.
    await transport.terminateSession();
    await client.close();

    const left = await editor.waitForMessage(
      (msg): msg is Extract<ServerMessage, { _tag: "PeerLeft" }> =>
        Predicate.isTagged(msg, "PeerLeft") && msg.clientId === agentJoin.peer.clientId,
    );

    assert.strictEqual(left.clientId, agentJoin.peer.clientId);
  });

  it("enforces Viewer read-only credentials, creator role caps, revocation, expiry, member removal, member downgrade, and ends open SSE streams immediately", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    let fakeNow = Date.now();
    const { sent, mailSender } = makeTestMailSender();

    const server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      mailSender,
      now: () => fakeNow,
    });

    cleanups.push(() => server.close());

    const room = await createTeamRoom(server);

    const bob = await inviteAndAccept(
      server,
      sent,
      room.roomId,
      room.sessionToken,
      "bob@example.test",
      "Bob Editor",
      "editor",
    );

    const carol = await inviteAndAccept(
      server,
      sent,
      room.roomId,
      room.sessionToken,
      "carol@example.test",
      "Carol Editor",
      "editor",
    );

    const viewer = await inviteAndAccept(
      server,
      sent,
      room.roomId,
      room.sessionToken,
      "vic@example.test",
      "Vic Viewer",
      "viewer",
    );

    // Viewer member cannot create credentials; Editor cannot create "admin" credential.
    const viewerCreateRes = await createAgentCredential(server, room.roomId, viewer.sessionToken, {
      name: "Forbidden",
      role: "viewer",
    });

    assert.strictEqual(viewerCreateRes.status, 403);

    const editorAdminCredRes = await createAgentCredential(server, room.roomId, bob.sessionToken, {
      name: "Escalation",
      role: "admin",
    });

    assert.strictEqual(editorAdminCredRes.status, 403);

    // 1. Viewer credential cannot edit.
    const viewerCredRes = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Read Only Bot",
      role: "viewer",
    });

    assert.strictEqual(viewerCredRes.status, 201);
    const viewerCred = decodeCreateAgentCred(decodeJson(await viewerCredRes.text()));
    const viewerMcp = await connectMcpClient(viewerCred.mcpUrl, viewerCred.token);

    try {
      const listed = await viewerMcp.client.listTools();
      assert.deepStrictEqual(
        listed.tools.map((t) => t.name),
        tools.map((t) => t.name),
      );

      const basic = await viewerMcp.client.callTool({ name: "get_basic_info", arguments: {} });
      assert.strictEqual(basic.isError, false);

      const editAttempt = await viewerMcp.client.callTool({
        name: "rename_nodes",
        arguments: { updates: [{ nodeId: "rect-1", name: "Should Fail" }] },
      });

      assert.strictEqual(editAttempt.isError, true);
      assert.strictEqual(getStructured(editAttempt).code, "ReadOnly");
    } finally {
      await viewerMcp.transport.terminateSession().catch(() => undefined);
      await viewerMcp.client.close();
    }

    // Helper to open a session + real GET /mcp SSE stream and observe when server closes it.
    async function openRawSessionWithSse(token: string) {
      const initRes = await fetch(server.mcpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "sse-probe", version: "1.0.0" },
          },
        }),
      });

      assert.strictEqual(initRes.status, 200);
      const sessionId = initRes.headers.get("mcp-session-id");

      if (sessionId === null) throw new Error("Expected mcp-session-id");
      await initRes.text();

      const sseRes = await fetch(server.mcpUrl, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          Authorization: "Bearer " + token,
          "Mcp-Session-Id": sessionId,
        },
      });

      assert.strictEqual(sseRes.status, 200);
      const reader = sseRes.body?.getReader();

      if (reader === undefined) throw new Error("Expected SSE stream body");

      const closedPromise = (async () => {
        const drain = async (): Promise<boolean> => {
          const chunk = await reader.read();

          return chunk.done ? true : await drain();
        };

        try {
          return await drain();
        } catch {
          return true;
        }
      })();

      return { sessionId, closedPromise };
    }

    // 2. Direct credential revocation closes open SSE stream and blocks next call!
    const revokeCredRes = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Revocable Bot",
      role: "editor",
    });

    const revokeCred = decodeCreateAgentCred(decodeJson(await revokeCredRes.text()));
    const revokeSse = await openRawSessionWithSse(revokeCred.token);

    // Non-admin Editor cannot revoke Admin's credential.
    const unauthorizedDel = await fetch(
      server.url +
        "/api/rooms/" +
        room.roomId +
        "/agent-credentials/" +
        revokeCred.credential.credentialId,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer " + bob.sessionToken },
      },
    );

    assert.strictEqual(unauthorizedDel.status, 403);

    const delRes = await fetch(
      server.url +
        "/api/rooms/" +
        room.roomId +
        "/agent-credentials/" +
        revokeCred.credential.credentialId,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer " + room.sessionToken },
      },
    );

    assert.strictEqual(delRes.status, 200);
    assert.strictEqual(await revokeSse.closedPromise, true);

    const afterRevoke = await fetch(server.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + revokeCred.token,
        "Mcp-Session-Id": revokeSse.sessionId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });

    assert.strictEqual(afterRevoke.status, 401);

    // 3. Removing creator member (Bob) ends open SSE stream and stops next call!
    const bobCredRes = await createAgentCredential(server, room.roomId, bob.sessionToken, {
      name: "Bob Agent",
      role: "editor",
    });

    assert.strictEqual(bobCredRes.status, 201);
    const bobCred = decodeCreateAgentCred(decodeJson(await bobCredRes.text()));
    const bobSse = await openRawSessionWithSse(bobCred.token);

    const removeBobRes = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/members/" + bob.member.memberId,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer " + room.sessionToken },
      },
    );

    assert.strictEqual(removeBobRes.status, 200);
    assert.strictEqual(await bobSse.closedPromise, true);

    const afterRemove = await fetch(server.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + bobCred.token,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "after-remove", version: "1.0.0" },
        },
      }),
    });

    assert.strictEqual(afterRemove.status, 401);

    // 4. Lowering creator member's role (Carol: editor -> viewer) ends open SSE stream and caps credential to viewer!
    const carolCredRes = await createAgentCredential(server, room.roomId, carol.sessionToken, {
      name: "Carol Agent",
      role: "editor",
    });

    assert.strictEqual(carolCredRes.status, 201);
    const carolCred = decodeCreateAgentCred(decodeJson(await carolCredRes.text()));
    const carolSse = await openRawSessionWithSse(carolCred.token);

    const downgradeRes = await fetch(
      server.url + "/api/rooms/" + room.roomId + "/members/" + carol.member.memberId,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + room.sessionToken,
        },
        body: JSON.stringify({ role: "viewer" }),
      },
    );

    assert.strictEqual(downgradeRes.status, 200);
    assert.strictEqual(await carolSse.closedPromise, true);

    // Reconnecting with Carol's credential now has effective Viewer role only!
    const carolAfter = await connectMcpClient(carolCred.mcpUrl, carolCred.token);

    try {
      const carolTools = await carolAfter.client.listTools();
      assert.deepStrictEqual(
        carolTools.tools.map((t) => t.name),
        tools.map((t) => t.name),
      );

      const carolEdit = await carolAfter.client.callTool({
        name: "rename_nodes",
        arguments: { updates: [{ nodeId: "rect-1", name: "Blocked After Downgrade" }] },
      });

      assert.strictEqual(carolEdit.isError, true);
      assert.strictEqual(getStructured(carolEdit).code, "ReadOnly");
    } finally {
      await carolAfter.transport.terminateSession().catch(() => undefined);
      await carolAfter.client.close();
    }

    // Carol is a Viewer now. She sees and revokes her own agent only, and cannot create one.
    const carolAuth = { Authorization: "Bearer " + carol.sessionToken };
    const credentialsUrl = server.url + "/api/rooms/" + room.roomId + "/agent-credentials";
    const carolList = await fetch(credentialsUrl, { headers: carolAuth });
    assert.strictEqual(carolList.status, 200);
    assert.deepStrictEqual(
      decodeListAgentCreds(decodeJson(await carolList.text())).credentials.map((item) => [
        item.name,
        item.canRevoke,
      ]),
      [[carolCred.credential.name, true]],
    );

    const carolCreate = await createAgentCredential(server, room.roomId, carol.sessionToken, {
      name: "Viewer Agent",
      role: "viewer",
    });

    assert.strictEqual(carolCreate.status, 403);

    const carolRevoke = await fetch(credentialsUrl + "/" + carolCred.credential.credentialId, {
      method: "DELETE",
      headers: carolAuth,
    });

    assert.strictEqual(carolRevoke.status, 200);

    // 5. Credential expiry takes effect immediately when clock advances.
    const expCredRes = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Short Lived",
      role: "viewer",
      expiresInMs: 5_000,
    });

    const expCred = decodeCreateAgentCred(decodeJson(await expCredRes.text()));
    const expMcp = await connectMcpClient(expCred.mcpUrl, expCred.token);
    const okBefore = await expMcp.client.callTool({ name: "get_basic_info", arguments: {} });
    assert.strictEqual(okBefore.isError, false);
    await expMcp.transport.terminateSession().catch(() => undefined);
    await expMcp.client.close();

    fakeNow += 6_000;

    const afterExpiry = await fetch(server.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + expCred.token,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "expired", version: "1.0.0" },
        },
      }),
    });

    assert.strictEqual(afterExpiry.status, 401);
  });

  it("makes retried mutating calls idempotent across headers, _meta, and replayed requests", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    cleanups.push(() => server.close());

    const room = await createTeamRoom(server);

    const credRes = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Retrying Agent",
      role: "editor",
    });

    const created = decodeCreateAgentCred(decodeJson(await credRes.text()));

    // 1. Same Idempotency-Key HTTP header across two separate client sessions -> creates ONE artboard!
    const first = await connectMcpClient(created.mcpUrl, created.token, {
      extraHeaders: { "Idempotency-Key": "artboard-retry-1" },
    });

    const second = await connectMcpClient(created.mcpUrl, created.token, {
      extraHeaders: { "Idempotency-Key": "artboard-retry-1" },
    });

    try {
      const r1 = await first.client.callTool({
        name: "create_artboard",
        arguments: { name: "Idempotent Board", styles: { width: 320, height: 240 } },
      });

      const r2 = await second.client.callTool({
        name: "create_artboard",
        arguments: { name: "Idempotent Board", styles: { width: 320, height: 240 } },
      });

      assert.strictEqual(r1.isError, false);
      assert.strictEqual(r2.isError, false);
      assert.deepStrictEqual(r1.structuredContent, r2.structuredContent);

      // Conflicting arguments under the same key -> IdempotencyConflict!
      const conflict = await second.client.callTool({
        name: "create_artboard",
        arguments: { name: "Different Board", styles: { width: 640, height: 480 } },
      });

      assert.strictEqual(conflict.isError, true);
      assert.strictEqual(getStructured(conflict).code, "IdempotencyConflict");
    } finally {
      await first.client.close();
      await second.client.close();
    }

    // 2. Replayed raw HTTP POST with same (Mcp-Session-Id, JSON-RPC id) -> creates ONE artboard!
    const initRes = await fetch(server.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + created.token,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "raw-retry", version: "1.0.0" },
        },
      }),
    });

    const sessionId = initRes.headers.get("mcp-session-id");

    if (sessionId === null) throw new Error("Expected sessionId");
    await initRes.text();

    const rawCallPayload = JSON.stringify({
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: {
        name: "create_artboard",
        arguments: { name: "Raw Replay Board", styles: { width: 200, height: 200 } },
      },
    });

    const callHeaders = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: "Bearer " + created.token,
      "Mcp-Session-Id": sessionId,
    };

    const raw1 = await fetch(server.mcpUrl, {
      method: "POST",
      headers: callHeaders,
      body: rawCallPayload,
    });

    assert.strictEqual(raw1.status, 200);
    await raw1.text();

    const raw2 = await fetch(server.mcpUrl, {
      method: "POST",
      headers: callHeaders,
      body: rawCallPayload,
    });

    assert.strictEqual(raw2.status, 200);
    await raw2.text();

    // Verify exact total artboard count: 1 starter + 1 header-idempotent + 1 raw-replay = 3 (not 5!).
    const check = await connectMcpClient(created.mcpUrl, created.token);

    try {
      const info = await check.client.callTool({ name: "get_basic_info", arguments: {} });

      const boards = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ name: Schema.String })))(
        getStructured(info).artboards,
      );

      assert.strictEqual(boards.length, 3);
      assert.strictEqual(boards.filter((b) => b.name === "Idempotent Board").length, 1);
      assert.strictEqual(boards.filter((b) => b.name === "Raw Replay Board").length, 1);
    } finally {
      await check.client.close();
    }
  });

  it("returns clear typed BrowserRequired errors for browser-only tools and layout-dependent operations", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    cleanups.push(() => server.close());

    // Build a design with a flex frame and a responsive root to verify layout-measurement guards too.
    const flexFrame = {
      ...newLayer(LayerId.make("flex-1"), "Frame", { x: 0, y: 0, width: 400, height: 300 }),
      name: "Responsive Flex",
      widthSizing: { mode: "hug" as const, min: null, max: null },
      layout: {
        direction: "row" as const,
        gap: 12,
        padding: 16,
        align: "start" as const,
        justify: "start" as const,
      },
    };

    const child = newLayer(
      LayerId.make("child-1"),
      "Rectangle",
      { x: 0, y: 0, width: 80, height: 40 },
      flexFrame.id,
    );

    const otherFrame = newLayer(LayerId.make("other-1"), "Frame", {
      x: 500,
      y: 0,
      width: 300,
      height: 300,
    });

    const room = await createTeamRoom(
      server,
      fromSheet({ version: 1, name: "Browser Split Doc", layers: [flexFrame, child, otherFrame] }),
    );

    const credRes = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Split Verifier",
      role: "editor",
    });

    const created = decodeCreateAgentCred(decodeJson(await credRes.text()));
    const { client } = await connectMcpClient(created.mcpUrl, created.token);

    try {
      const browserCalls: readonly {
        readonly name: string;
        readonly arguments: Record<string, Schema.Json>;
      }[] = [
        { name: "get_selection", arguments: {} },
        { name: "get_computed_styles", arguments: { nodeIds: ["child-1"] } },
        { name: "get_screenshot", arguments: { nodeId: "flex-1" } },
        { name: "export", arguments: { nodeId: "flex-1", format: "png" } },
        { name: "export_combined_pdf", arguments: { nodeIds: ["flex-1"] } },
        { name: "get_jsx", arguments: { nodeId: "flex-1" } },
        { name: "export_jsx", arguments: { nodeId: "flex-1" } },
        { name: "get_jsx_component", arguments: { nodeId: "flex-1" } },
        { name: "export_jsx_component", arguments: { nodeId: "flex-1" } },
        {
          name: "write_html",
          arguments: { targetNodeId: "other-1", html: "<div>Hi</div>", mode: "insert-children" },
        },
        {
          name: "write_jsx",
          arguments: { targetNodeId: "other-1", jsx: "<div>Hi</div>", mode: "insert-children" },
        },
        {
          name: "write_jsx_component",
          arguments: { name: "Button", html: "<div>Click</div>" },
        },
        { name: "generate_image", arguments: { prompt: "sunset mountain poster" } },
        { name: "switch_page", arguments: { pageId: "canvas" } },
      ];

      const results = await Promise.all(
        browserCalls.map(async (call) => ({ call, res: await client.callTool(call) })),
      );

      for (const { call, res } of results) {
        assert.strictEqual(res.isError, true, "Expected error for " + call.name);
        const body = getStructured(res);
        assert.strictEqual(body.code, "BrowserRequired");
        assert.strictEqual(body.tool, call.name);
        assert.ok(Predicate.isString(body.requires) && body.requires.length > 0);
        assert.ok(Predicate.isString(body.message) && body.message.length > 0);
      }

      // Auto-placing an artboard beside a responsive root without explicit `left` refuses to guess!
      const autoBoard = await client.callTool({
        name: "create_artboard",
        arguments: { name: "Guessed", styles: { width: 300, height: 200 } },
      });

      assert.strictEqual(autoBoard.isError, true);
      assert.strictEqual(getStructured(autoBoard).code, "BrowserRequired");

      // Supplying an explicit `left` coordinate works cleanly!
      const explicitBoard = await client.callTool({
        name: "create_artboard",
        arguments: { name: "Explicit", styles: { left: 900, width: 300, height: 200 } },
      });

      assert.strictEqual(explicitBoard.isError, false);

      // Reparenting out of a flex layout refuses to guess rendered coordinates!
      const reparentFromFlex = await client.callTool({
        name: "move_nodes",
        arguments: { moves: [{ nodeId: "child-1", parentId: "other-1" }] },
      });

      assert.strictEqual(reparentFromFlex.isError, true);
      assert.strictEqual(getStructured(reparentFromFlex).code, "BrowserRequired");

      // Duplicating a top-level artboard beside responsive roots refuses to guess blank space!
      const dupResponsive = await client.callTool({
        name: "duplicate_nodes",
        arguments: { nodeIds: ["other-1"] },
      });

      assert.strictEqual(dupResponsive.isError, true);
      assert.strictEqual(getStructured(dupResponsive).code, "BrowserRequired");
    } finally {
      await client.close();
    }
  });

  it("protects /mcp with Origin checks, body limits, query-token rejection, shared rate limits, session caps, idle cleanup, and non-leaking errors", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    let fakeNow = Date.now();

    const server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      allowedOrigins: ["http://127.0.0.1:4175"],
      maxMcpBodyBytes: 1024,
      maxMcpSessions: 2,
      maxMcpSessionsPerCredential: 1,
      mcpSessionIdleTimeoutMs: 500,
      rateLimits: { authWindowMs: 60_000, maxAuthFailures: 4 },
      now: () => fakeNow,
    });

    cleanups.push(() => server.close());
    const room = await createTeamRoom(server);

    const credRes = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Guarded Agent",
      role: "editor",
    });

    const created = decodeCreateAgentCred(decodeJson(await credRes.text()));

    // 1. Disallowed Origin -> 403.
    const badOrigin = await fetch(server.mcpUrl, {
      method: "POST",
      headers: {
        Origin: "https://evil.example.test",
        Authorization: "Bearer " + created.token,
        "Content-Type": "application/json",
      },
      body: "{}",
    });

    assert.strictEqual(badOrigin.status, 403);

    // 2. Oversized body -> 413.
    const bigBody = await fetch(server.mcpUrl, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + created.token,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ pad: "x".repeat(2048) }),
    });

    assert.strictEqual(bigBody.status, 413);

    // 3. Token in URL query string is rejected (even when valid!).
    const queryToken = await fetch(server.mcpUrl + "?token=" + encodeURIComponent(created.token), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: "{}",
    });

    assert.strictEqual(queryToken.status, 401);

    // 4. Session cap per credential (max 1) -> second initialize gets 503.
    const first = await connectMcpClient(created.mcpUrl, created.token);

    const secondAttempt = await fetch(server.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + created.token,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "second-session", version: "1.0.0" },
        },
      }),
    });

    assert.strictEqual(secondAttempt.status, 503);
    await first.transport.terminateSession();
    await first.client.close();

    // 5. Idle session cleanup removes expired sessions and emits PeerLeft.
    const editor = await connectWsEditor(
      server.wsUrl,
      room.roomId,
      "idle-watch-editor",
      room.sessionToken,
      "Alice",
    );

    cleanups.push(() => editor.close());

    const idleClient = await connectMcpClient(created.mcpUrl, created.token);
    await idleClient.client.callTool({ name: "get_basic_info", arguments: {} });

    const joined = await editor.waitForMessage(
      (msg): msg is Extract<ServerMessage, { _tag: "PresenceBroadcast" }> =>
        Predicate.isTagged(msg, "PresenceBroadcast") && msg.peer.kind === "mcp",
    );

    // Wait briefly for any initial GET /mcp SSE open to finish before advancing fakeNow.
    await new Promise((resolve) => setTimeout(resolve, 50));
    fakeNow += 1_000;

    const left = await editor.waitForMessage(
      (msg): msg is Extract<ServerMessage, { _tag: "PeerLeft" }> =>
        Predicate.isTagged(msg, "PeerLeft") && msg.clientId === joined.peer.clientId,
      3_000,
    );

    assert.strictEqual(left.clientId, joined.peer.clientId);
    await idleClient.client.close().catch(() => undefined);

    // 6. Uniform non-leaking 401 error + shared authLimiter -> 429 on repeated failures.
    const bad1 = await fetch(server.mcpUrl, {
      method: "POST",
      headers: { Authorization: "Bearer drmcp_bogus_1", "Content-Type": "application/json" },
      body: "{}",
    });

    assert.strictEqual(bad1.status, 401);
    const bad1Text = await bad1.text();
    const wwwAuth = bad1.headers.get("www-authenticate");
    assert.ok(wwwAuth !== null && wwwAuth.includes("oauth-protected-resource"));
    assert.strictEqual(bad1Text.includes(room.roomId), false);

    // Delete the room row and verify revoked/missing-room credential produces the EXACT same 401 body!
    const room2 = await createTeamRoom(server);

    const cred2Res = await createAgentCredential(server, room2.roomId, room2.sessionToken, {
      name: "Soon Deleted",
      role: "viewer",
    });

    const cred2 = decodeCreateAgentCred(decodeJson(await cred2Res.text()));
    await fetch(
      server.url +
        "/api/rooms/" +
        room2.roomId +
        "/agent-credentials/" +
        cred2.credential.credentialId,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer " + room2.sessionToken },
      },
    );

    const bad2 = await fetch(server.mcpUrl, {
      method: "POST",
      headers: { Authorization: "Bearer " + cred2.token, "Content-Type": "application/json" },
      body: "{}",
    });

    assert.strictEqual(bad2.status, 401);
    assert.strictEqual(await bad2.text(), bad1Text);

    // Next failures hit the shared authLimiter (already consumed 3 failures: queryToken + bad1 + bad2).
    const bad3 = await fetch(server.mcpUrl, {
      method: "POST",
      headers: { Authorization: "Bearer drmcp_bogus_3", "Content-Type": "application/json" },
      body: "{}",
    });

    assert.strictEqual(bad3.status, 401);

    const limited = await fetch(server.mcpUrl, {
      method: "POST",
      headers: { Authorization: "Bearer drmcp_bogus_4", "Content-Type": "application/json" },
      body: "{}",
    });

    assert.strictEqual(limited.status, 429);
    assert.ok(limited.headers.get("retry-after") !== null);
  });

  it("completes OAuth 2.1 + PKCE S256 sign-in with protected-resource metadata, exact redirect matching, consent UI, and replay revocation", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    let fakeNow = Date.now();

    const server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
      oauthCodeTtlMs: 30_000,
      now: () => fakeNow,
    });

    cleanups.push(() => server.close());
    const room = await createTeamRoom(server);

    // 1. Protected resource metadata & authorization server metadata.
    const prmRes = await fetch(server.url + "/.well-known/oauth-protected-resource");
    assert.strictEqual(prmRes.status, 200);

    const prm = Schema.decodeUnknownSync(
      Schema.Struct({
        resource: Schema.NonEmptyString,
        authorization_servers: Schema.NonEmptyArray(Schema.NonEmptyString),
        bearer_methods_supported: Schema.Array(Schema.String),
      }),
    )(decodeJson(await prmRes.text()));

    assert.strictEqual(prm.resource, server.publicMcpUrl);
    assert.deepStrictEqual(prm.authorization_servers, [server.publicUrl]);
    assert.deepStrictEqual(prm.bearer_methods_supported, ["header"]);

    const asmRes = await fetch(server.url + "/.well-known/oauth-authorization-server");
    assert.strictEqual(asmRes.status, 200);

    const asm = Schema.decodeUnknownSync(
      Schema.Struct({
        issuer: Schema.NonEmptyString,
        authorization_endpoint: Schema.NonEmptyString,
        token_endpoint: Schema.NonEmptyString,
        registration_endpoint: Schema.NonEmptyString,
        code_challenge_methods_supported: Schema.Array(Schema.String),
      }),
    )(decodeJson(await asmRes.text()));

    assert.deepStrictEqual(asm.code_challenge_methods_supported, ["S256"]);

    // 2. Dynamic client registration blocks unsafe redirect URIs and accepts exact loopback/HTTPS URIs.
    const unsafeReg = await fetch(asm.registration_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Evil Agent",
        redirect_uris: ["http://evil.example.test/callback"],
      }),
    });

    assert.strictEqual(unsafeReg.status, 400);

    const redirectUri = "http://127.0.0.1:49876/oauth/callback";

    const regRes = await fetch(asm.registration_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Cloud <Agent>",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
      }),
    });

    assert.strictEqual(regRes.status, 201);
    const registered = decodeOAuthRegister(decodeJson(await regRes.text()));

    // 3. Exact redirect matching prevents open redirects (400 HTML, NEVER 302!).
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");

    const openRedirectAttempt = await fetch(
      asm.authorization_endpoint +
        "?response_type=code&client_id=" +
        encodeURIComponent(registered.client_id) +
        "&redirect_uri=" +
        encodeURIComponent("http://127.0.0.1:49876/oauth/callback?extra=1") +
        "&code_challenge=" +
        encodeURIComponent(challenge) +
        "&code_challenge_method=S256&state=s1",
      { redirect: "manual" },
    );

    assert.strictEqual(openRedirectAttempt.status, 400);
    assert.strictEqual(openRedirectAttempt.headers.get("location"), null);

    // 4. PKCE S256 required (plain rejected).
    const plainPkce = await fetch(
      asm.authorization_endpoint +
        "?response_type=code&client_id=" +
        encodeURIComponent(registered.client_id) +
        "&redirect_uri=" +
        encodeURIComponent(redirectUri) +
        "&code_challenge=" +
        encodeURIComponent(challenge) +
        "&code_challenge_method=plain&state=s2",
      { redirect: "manual" },
    );

    assert.strictEqual(plainPkce.status, 302);
    const plainLoc = plainPkce.headers.get("location");
    assert.ok(plainLoc !== null && plainLoc.includes("error=invalid_request"));

    // 5. Full sign-in + consent page naming client (escaped), document, and role.
    const authUrl =
      asm.authorization_endpoint +
      "?response_type=code&client_id=" +
      encodeURIComponent(registered.client_id) +
      "&redirect_uri=" +
      encodeURIComponent(redirectUri) +
      "&code_challenge=" +
      encodeURIComponent(challenge) +
      "&code_challenge_method=S256&scope=mcp%3Aread+mcp%3Aedit&state=csrf-state-123";

    const signInPageRes = await fetch(authUrl, { redirect: "manual" });
    assert.strictEqual(signInPageRes.status, 200);
    const signInHtml = await signInPageRes.text();
    assert.ok(signInHtml.includes("Cloud &lt;Agent&gt;"));
    assert.strictEqual(signInHtml.includes("Cloud <Agent>"), false);

    const csrfMatch = /name='csrf' value='([^']+)'/.exec(signInHtml);

    if (csrfMatch?.[1] === undefined) throw new Error("Expected csrf nonce");
    const csrf = csrfMatch[1];

    const signInCode = await requestSignInCode(server, room);

    // A page on another site cannot submit this form.
    const forged = await fetch(asm.authorization_endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: "http://127.0.0.1:49999",
      },
      body: new URLSearchParams({ csrf, step: "signin", sign_in_code: signInCode }).toString(),
    });

    assert.strictEqual(forged.status, 403);

    // Step 1: submit a one-use sign-in code. No credential goes into a cookie, because browsers
    // send cookies for 127.0.0.1 to every local port, including the client's own callback page.
    const consentRes = await fetch(asm.authorization_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        csrf,
        step: "signin",
        decision: "signin",
        sign_in_code: signInCode,
      }).toString(),
      redirect: "manual",
    });

    assert.strictEqual(consentRes.status, 200);
    assert.strictEqual(consentRes.headers.get("set-cookie"), null);

    const consentHtml = await consentRes.text();
    assert.ok(consentHtml.includes("Cloud &lt;Agent&gt;"));
    assert.ok(consentHtml.includes("Remote MCP Deck"));
    assert.ok(consentHtml.includes("an app on this computer (127.0.0.1:49876)"));
    assert.ok(consentHtml.includes("Editor (read &amp; edit)"));
    assert.ok(consentHtml.includes("Viewer (read-only)"));

    // Step 2: Approve access for the document with Editor role.
    const approveRes = await fetch(asm.authorization_endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        csrf,
        step: "consent",
        decision: "approve",
        room_id: room.roomId,
        role: "editor",
      }).toString(),
      redirect: "manual",
    });

    assert.strictEqual(approveRes.status, 302);
    const location = approveRes.headers.get("location");

    if (location === null) throw new Error("Expected redirect Location");
    const callbackUrl = new URL(location);
    assert.strictEqual(callbackUrl.origin + callbackUrl.pathname, redirectUri);
    assert.strictEqual(callbackUrl.searchParams.get("state"), "csrf-state-123");
    const code = callbackUrl.searchParams.get("code");

    if (code === null) throw new Error("Expected authorization code");

    // Wrong PKCE code_verifier is rejected without consuming the code.
    const wrongVerifier = await fetch(asm.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: registered.client_id,
        code_verifier: randomBytes(32).toString("base64url"),
      }).toString(),
    });

    assert.strictEqual(wrongVerifier.status, 400);

    // Valid PKCE S256 verifier exchanges code for Bearer token.
    const tokenRes = await fetch(asm.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: registered.client_id,
        code_verifier: verifier,
      }).toString(),
    });

    assert.strictEqual(tokenRes.status, 200);
    const tokenData = decodeOAuthToken(decodeJson(await tokenRes.text()));

    // Access token works over /mcp with a real MCP Client!
    const oauthMcp = await connectMcpClient(server.mcpUrl, tokenData.access_token);

    const editRes = await oauthMcp.client.callTool({
      name: "rename_nodes",
      arguments: { updates: [{ nodeId: "rect-1", name: "OAuth Edited Card" }] },
    });

    assert.strictEqual(editRes.isError, false);

    // OAuth-issued token appears in the document's agent credentials list!
    const listRes = await fetch(server.url + "/api/rooms/" + room.roomId + "/agent-credentials", {
      headers: { Authorization: "Bearer " + room.sessionToken },
    });

    const creds = decodeListAgentCreds(decodeJson(await listRes.text()));
    assert.ok(creds.credentials.some((c) => c.name === "Cloud <Agent>" && c.status === "active"));

    // 6. Single-use enforcement: replaying the code returns 400 AND revokes the issued token!
    const replayRes = await fetch(asm.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: registered.client_id,
        code_verifier: verifier,
      }).toString(),
    });

    assert.strictEqual(replayRes.status, 400);

    const afterReplay = await fetch(server.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + tokenData.access_token,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "replayed", version: "1.0.0" },
        },
      }),
    });

    assert.strictEqual(afterReplay.status, 401);
    await oauthMcp.client.close().catch(() => undefined);

    // 7. Expired authorization code is rejected!
    const expAuthRes = await fetch(authUrl, { redirect: "manual" });
    const expCsrf = /name='csrf' value='([^']+)'/.exec(await expAuthRes.text())?.[1];

    if (expCsrf === undefined) throw new Error("Expected csrf for expiry check");

    const signIn = async (entered: string) => {
      const res = await fetch(asm.authorization_endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          csrf: expCsrf,
          step: "signin",
          sign_in_code: entered,
        }).toString(),
      });

      return res.status;
    };

    // The first code was already used.
    assert.strictEqual(await signIn(signInCode), 401);
    assert.strictEqual(await signIn(await requestSignInCode(server, room)), 200);

    const expApprove = await fetch(asm.authorization_endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        csrf: expCsrf,
        step: "consent",
        decision: "approve",
        room_id: room.roomId,
        role: "viewer",
      }).toString(),
      redirect: "manual",
    });

    const expLoc = expApprove.headers.get("location");
    const expCode = expLoc !== null ? new URL(expLoc).searchParams.get("code") : null;

    if (expCode === null) throw new Error("Expected expCode");

    fakeNow += 31_000;

    const expiredTokenRes = await fetch(asm.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: expCode,
        redirect_uri: redirectUri,
        client_id: registered.client_id,
        code_verifier: verifier,
      }).toString(),
    });

    assert.strictEqual(expiredTokenRes.status, 400);
  });

  it("removes unused client registrations instead of refusing new ones", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    let ts = 1_000_000;
    const store = openRoomStore({ dbPath: tmp.dbPath });
    openMembersStore(store, () => ts);

    const oauth = openOAuthStore(
      store,
      openAgentCredentialsStore(store, () => ts),
      {
        now: () => ts,
        maxClients: 2,
      },
    );

    const register = () =>
      Effect.runPromise(
        Effect.result(
          oauth.registerClient({
            clientName: "Agent",
            redirectUris: ["https://agent.example.test/callback"],
          }),
        ),
      );

    try {
      assert.ok(Result.isSuccess(await register()));
      assert.ok(Result.isSuccess(await register()));
      assert.ok(Result.isFailure(await register()));
      ts += 2 * 60 * 60 * 1000;
      assert.ok(Result.isSuccess(await register()));
    } finally {
      store.close();
    }
  });

  it("keeps a sign-in code spent when another save rolls back during its exchange", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    cleanups.push(() => server.close());
    const room = await createTeamRoom(server);
    const { store } = server;
    const oauth = openOAuthStore(store, openAgentCredentialsStore(store));
    const redirectUri = "https://agent.example.test/callback";
    const verifier = randomBytes(32).toString("base64url");

    const client = await Effect.runPromise(
      oauth.registerClient({ clientName: "Agent", redirectUris: [redirectUri] }),
    );

    const code = await Effect.runPromise(
      oauth.issueCode({
        clientId: client.clientId,
        redirectUri,
        codeChallenge: createHash("sha256").update(verifier, "ascii").digest("base64url"),
        roomId: room.roomId,
        teamId: TeamId.make(room.teamId),
        memberId: MemberId.make(room.member.memberId),
        role: "editor",
        scope: "mcp:read",
        resource: null,
      }),
    );

    const exchange = () =>
      Effect.runPromise(
        Effect.result(
          oauth.redeemCode({
            code,
            clientId: client.clientId,
            redirectUri,
            codeVerifier: Redacted.make(verifier),
          }),
        ),
      );

    const failedSave = Effect.runPromise(
      store.exclusive(
        Effect.gen(function* () {
          store.database.exec("BEGIN IMMEDIATE");
          yield* Effect.sleep(50);
          store.database.exec("ROLLBACK");
        }),
      ),
    );

    const first = await exchange();
    await failedSave;
    assert.ok(Result.isSuccess(first));
    const second = await exchange();
    assert.ok(Result.isFailure(second));
    assert.ok(Predicate.isTagged(second.failure, "OAuthCodeReplayed"));
  });

  it("undoes an edit when the reply for its retry cannot be saved with it", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    cleanups.push(() => server.close());
    const room = await createTeamRoom(server);
    const before = await Effect.runPromise(server.store.currentReplica(room.roomId));
    const design = normalizeReplica(before);

    const patch = diffReplica(
      before,
      { ...design, name: "Half saved" },
      { clientId: ClientId.make("mcp:test"), seq: OperationSeq.make(1) },
    );

    const outcome = await Effect.runPromise(
      Effect.result(
        server.store.commitPatch(room.roomId, patch, {
          alongside: () => {
            throw new Error("disk full");
          },
        }),
      ),
    );

    assert.ok(Result.isFailure(outcome));
    const after = await Effect.runPromise(server.store.currentReplica(room.roomId));
    assert.strictEqual(normalizeReplica(after).name, design.name);
  });

  it("lists, reads and resolves comments as the agent, and keeps pins when it deletes their layer", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);
    const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
    cleanups.push(() => server.close());
    const room = await createTeamRoom(server);
    const threadId = CommentThreadId.make("thread-1");

    await Effect.runPromise(
      server.commentStore.commitComment(
        room.roomId,
        {
          id: CommentAuthorId.make("alice"),
          name: "Alice",
          color: "#6346ed",
          role: "editor",
          canComment: true,
          identity: "personal",
        },
        {
          opId: { clientId: ClientId.make("alice-tab"), seq: OperationSeq.make(1) },
          action: CommentAction.cases.CreateThread.make({
            threadId,
            messageId: CommentMessageId.make("message-1"),
            anchor: {
              kind: "layer",
              layerId: LayerId.make("rect-1"),
              offsetX: 0.5,
              offsetY: 0.25,
              fallbackPageId: PageId.make("canvas"),
              fallbackX: 0,
              fallbackY: 0,
            },
            body: "Check this card",
            attachments: [],
          }),
        },
      ),
    );

    const created = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Reviewer",
      role: "editor",
    });

    const { token } = decodeCreateAgentCred(decodeJson(await created.text()));
    const { client } = await connectMcpClient(server.mcpUrl, token);

    try {
      const listed = await client.callTool({ name: "list_comment_threads", arguments: {} });
      assert.strictEqual(getStructured(listed).total, 1);
      assert.strictEqual(getStructured(listed).untrustedUserContent, true);

      const resolved = await client.callTool({
        name: "set_comment_thread_status",
        arguments: { threadId, status: "resolved" },
      });

      assert.strictEqual(getStructured(resolved).previousStatus, "open");

      const missing = await client.callTool({
        name: "get_comment_thread",
        arguments: { threadId: "nope" },
      });

      assert.strictEqual(getStructured(missing).code, "CommentThreadNotFound");
      await client.callTool({ name: "delete_nodes", arguments: { nodeIds: ["rect-1"] } });

      const [thread] = await Effect.runPromise(server.commentStore.listThreads(room.roomId));
      assert.strictEqual(thread?.status, "resolved");
      assert.strictEqual(thread?.resolvedBy?.name, "Reviewer");

      const after = getStructured(
        await client.callTool({ name: "get_comment_thread", arguments: { threadId } }),
      );

      // The 120 by 80 card sat at 24,32. Pin offsets are fractions of the layer's size.
      assert.strictEqual(after.orphaned, true);
      assert.deepStrictEqual(after.anchor, {
        pageId: "canvas",
        x: 84,
        y: 52,
        layerId: "rect-1",
        layerName: null,
        orphaned: true,
      });

      const authors = getStructured(
        await client.callTool({ name: "list_comment_thread_authors", arguments: {} }),
      );

      assert.strictEqual(authors.untrustedUserContent, true);
      assert.strictEqual(authors.total, 1);
    } finally {
      await client.close();
    }
  });

  it("serves get_guide, get_fill_image, batch get_font_family_info, and duplicate_nodes over remote HTTP MCP", async () => {
    const tmp = await createTempDb();
    cleanups.push(tmp.remove);

    const server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: tmp.dbPath,
    });

    cleanups.push(() => server.close());

    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";

    const design = fromSheet({
      version: 1,
      name: "Remote Tools",
      layers: [
        {
          ...newLayer(LayerId.make("board-1"), "Frame", { x: 0, y: 0, width: 400, height: 300 }),
          name: "Board",
        },
        {
          ...newLayer(
            LayerId.make("photo-1"),
            "Rectangle",
            { x: 20, y: 20, width: 120, height: 80 },
            LayerId.make("board-1"),
          ),
          name: "Photo",
          fill: {
            kind: "image",
            src: "data:image/png;base64," + pngBase64,
            width: 320,
            height: 240,
            fit: "cover",
          },
        },
        {
          ...newLayer(
            LayerId.make("solid-1"),
            "Rectangle",
            { x: 160, y: 20, width: 80, height: 80 },
            LayerId.make("board-1"),
          ),
          name: "Solid",
          fill: "#114488",
        },
      ],
    });

    const room = await createTeamRoom(server, design);

    const credRes = await createAgentCredential(server, room.roomId, room.sessionToken, {
      name: "Parity Agent",
      role: "editor",
    });

    const created = decodeCreateAgentCred(decodeJson(await credRes.text()));
    const { client } = await connectMcpClient(created.mcpUrl, created.token);

    try {
      const guideRes = await client.callTool({
        name: "get_guide",
        arguments: { topic: "components/using" },
      });

      assert.strictEqual(guideRes.isError, false);
      const guideBody = getStructured(guideRes);
      assert.strictEqual(guideBody.topic, "components/using");
      assert.ok(Predicate.isString(guideBody.content) && guideBody.content.includes("write_jsx"));

      const badGuide = await client.callTool({
        name: "get_guide",
        arguments: { topic: "does-not-exist" },
      });

      assert.strictEqual(badGuide.isError, true);

      const batchFonts = await client.callTool({
        name: "get_font_family_info",
        arguments: { familyNames: ["Inter", "system-ui", "Roboto", "NotARealFontXYZ"] },
      });

      assert.strictEqual(batchFonts.isError, false);
      const fontBody = getStructured(batchFonts);

      assert.ok(
        Predicate.isObject(fontBody.fontsPerFamily) &&
          "Inter" in fontBody.fontsPerFamily &&
          "system-ui" in fontBody.fontsPerFamily,
      );
      assert.ok(
        Predicate.isObject(fontBody.errors) &&
          "Roboto" in fontBody.errors &&
          "NotARealFontXYZ" in fontBody.errors,
      );

      const fillRes = await client.callTool({
        name: "get_fill_image",
        arguments: { nodeId: "photo-1" },
      });

      assert.strictEqual(fillRes.isError, false);
      assert.strictEqual(getStructured(fillRes).width, 320);
      assert.strictEqual(getStructured(fillRes).height, 240);

      const fillContent = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Struct({
            type: Schema.Literal("image"),
            mimeType: Schema.Literal("image/png"),
            data: Schema.NonEmptyString,
          }),
        ),
      )(fillRes.content);

      assert.strictEqual(fillContent[0]?.data, pngBase64);

      const solidFillRes = await client.callTool({
        name: "get_fill_image",
        arguments: { nodeId: "solid-1" },
      });

      assert.strictEqual(solidFillRes.isError, true);
      assert.strictEqual(getStructured(solidFillRes).code, "NoImageFill");

      const dupBoard = await client.callTool({
        name: "duplicate_nodes",
        arguments: { nodeIds: ["board-1"] },
      });

      assert.strictEqual(dupBoard.isError, false);
      const dupBody = getStructured(dupBoard);
      assert.ok(Array.isArray(dupBody.duplicates) && dupBody.duplicates.length === 1);

      const dupChild = await client.callTool({
        name: "duplicate_nodes",
        arguments: { nodeIds: ["solid-1"], parentId: "board-1" },
      });

      assert.strictEqual(dupChild.isError, false);
      const [childCopy] = decodeDuplicates(getStructured(dupChild)).duplicates;
      assert.ok(childCopy !== undefined && childCopy.sourceId === "solid-1");

      // Read the room again. The reply alone cannot prove that the copy was stored.
      const board = decodeChildren(
        getStructured(
          await client.callTool({ name: "get_children", arguments: { nodeIds: ["board-1"] } }),
        ),
      );

      assert.deepStrictEqual(board.nodes[0]?.children, [
        { id: "photo-1", name: "Photo", kind: "Rectangle" },
        { id: "solid-1", name: "Solid", kind: "Rectangle" },
        { id: childCopy.nodeId, name: "Solid", kind: "Rectangle" },
      ]);

      const dupMissing = await client.callTool({
        name: "duplicate_nodes",
        arguments: { nodeIds: ["missing-node"] },
      });

      assert.strictEqual(dupMissing.isError, true);
      assert.strictEqual(getStructured(dupMissing).code, "InvalidEdit");
    } finally {
      await client.close();
    }
  });
});
