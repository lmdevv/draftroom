import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { Effect, Exit, Option, Predicate, Redacted, Schema, Scope } from "effect";
import { expect, it, vi } from "vitest";
import { WebSocket, type RawData } from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { DesktopEvent, DesktopRequest, type TabFiles } from "@draftroom/editor/desktop-protocol";
import { FileId, LayerId, RoomId } from "@draftroom/core";
import type { ArtworkEncryption } from "./artwork-key.ts";
import { CollabHttpOrigin } from "./collab-servers.ts";
import { startDesktop } from "./host.ts";
import { buildRepoTtcFixture } from "./ttc-test-fixture.ts";
import { atomicWrite, readText } from "./disk.ts";
import { fixture, makeDir, writeFixture } from "./host-fixture.ts";

const parseEvent = Schema.decodeSync(Schema.fromJsonString(DesktopEvent));

const parseToken = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      token: Schema.RedactedFromValue(Schema.NonEmptyString, { disallowEncode: true }),
    }),
  ),
);

const request = DesktopRequest.cases;

const source = (name: string) => JSON.stringify({ version: 1, name, layers: [] });

function connect(url: URL, path = "/desktop") {
  return new WebSocket("ws://" + url.host + path, url.hash.slice(1), { origin: url.origin });
}

const parseFontList = Schema.decodeOption(Schema.fromJsonString(Schema.TaggedStruct("Fonts", {})));

/** The next text frame. The list of fonts can come at any time, so it does not count. */
function message(socket: WebSocket) {
  return new Promise<string>((done, reject) => {
    const receive = (data: RawData) => {
      if (Buffer.isBuffer(data) && Option.isSome(parseFontList(data.toString("utf8")))) return;
      socket.off("message", receive);

      if (Buffer.isBuffer(data)) done(data.toString("utf8"));
      else reject(new Error("Expected a text frame"));
    };

    socket.on("message", receive);
  });
}

/** The first complete list of fonts that a new window gets. */
function installedFonts(socket: WebSocket) {
  return new Promise<(typeof DesktopEvent.cases.Fonts.Type)["fonts"]>((done) => {
    socket.on("message", (data) => {
      if (!Buffer.isBuffer(data)) return;
      const event = parseEvent(data.toString("utf8"));

      if (
        DesktopEvent.guards.Fonts(event) ||
        (DesktopEvent.guards.Ready(event) && event.fontsPending !== true)
      )
        done(event.fonts);
    });
  });
}

async function exchange(socket: WebSocket, operation: typeof DesktopRequest.Type) {
  const reply = message(socket);
  socket.send(JSON.stringify(operation));

  return parseEvent(await reply);
}

async function start(root: string, dist: string, options?: Parameters<typeof startDesktop>[2]) {
  const scope = Scope.makeUnsafe();
  const host = await Effect.runPromise(Scope.provide(startDesktop(root, dist, options), scope));

  return {
    host,
    url: new URL(Redacted.value(host.url)),
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}

it("restores signed bounds and recent paths, updates files by rename and rejects stale or invalid writes", async () => {
  const temp = await fixture();
  const path = join(temp.root, "sample.draftroom");
  const bounds = { x: -1230, y: 120, width: 1200, height: 850 };
  const first = await start(temp.root, temp.dist);

  try {
    const ws = connect(first.url);
    expect(parseEvent(await message(ws))).toMatchObject({ _tag: "Ready", recent: [] });
    ws.send(JSON.stringify(request.Bounds.make({ bounds })));
    ws.send(JSON.stringify(request.Dirty.make({ dirty: true })));
    expect(await exchange(ws, request.Command.make({ command: "Save" }))).toMatchObject({
      command: "Save",
    });
    expect(first.host.dirty()).toBe(true);

    const save = (text: string) =>
      exchange(ws, request.Save.make({ path, source: text, overwrite: false }));

    expect(await save(source("First"))).toMatchObject({ _tag: "Saved", recent: [path] });
    expect(first.host.dirty()).toBe(false);
    const before = await temp.inode(path);
    expect(await save(source("Second"))).toMatchObject({ _tag: "Saved" });
    expect(await temp.inode(path)).not.toBe(before);
    expect(await readText(path)).toBe(source("Second"));
    expect(await save("{bad")).toMatchObject({ _tag: "Error" });
    expect(await readText(path)).toBe(source("Second"));
    const change = message(ws);
    await atomicWrite(path, source("Remote"));
    expect(parseEvent(await change)).toMatchObject({ _tag: "Changed", path });
    expect(await save(source("Mine"))).toMatchObject({ _tag: "SaveConflict" });
    expect(await readText(path)).toBe(source("Remote"));
    expect(await exchange(ws, request.Keep.make({ path }))).toMatchObject({ _tag: "Kept" });
    expect(first.host.dirty()).toBe(true);
    expect(await save(source("Mine"))).toMatchObject({ _tag: "Saved" });
    expect(await exchange(ws, request.Open.make({ path }))).toMatchObject({
      _tag: "Opened",
      source: source("Mine"),
    });
    expect(
      await exchange(ws, request.Open.make({ path: join(temp.root, "window.json") })),
    ).toMatchObject({ _tag: "Error" });
    expect((await temp.entries()).toSorted()).toEqual([
      "dist",
      "mcp-relay.json",
      "sample.draftroom",
      "window.json",
    ]);
  } finally {
    await first.close();
  }

  expect((await temp.entries()).toSorted()).toEqual(["dist", "sample.draftroom", "window.json"]);

  const next = await start(temp.root, temp.dist);

  try {
    expect(next.host.bounds).toEqual(bounds);
    const ws = connect(next.url);
    expect(parseEvent(await message(ws))).toMatchObject({ recent: [path] });
    expect(
      await exchange(ws, request.Save.make({ path, source: source("Lost"), overwrite: false })),
    ).toMatchObject({ _tag: "Exists" });
    expect(await readText(path)).toBe(source("Mine"));
  } finally {
    await next.close();
    await temp.remove();
  }
});

it("keeps corrupt settings intact", async () => {
  const temp = await fixture();
  const path = join(temp.root, "window.json");

  try {
    await atomicWrite(path, "{bad");
    await expect(
      Effect.runPromise(Effect.scoped(startDesktop(temp.root, temp.dist))),
    ).rejects.toThrow(/Invalid window/);
    expect(await readText(path)).toBe("{bad");
  } finally {
    await temp.remove();
  }
});

it("serves offline assets and installed fonts by opaque ID, authorizes MCP and closes active sockets", async () => {
  const temp = await fixture();
  const app = await start(temp.root, temp.dist);
  const { url } = app;
  const client = new Client({ name: "test", version: "1" });

  try {
    expect(url.hostname).toBe("127.0.0.1");
    const home = await fetch(url);
    expect(await home.text()).toContain("draftroom-desktop");
    const csp = home.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(
      "connect-src 'self' blob: data: https://fonts.googleapis.com https://fonts.gstatic.com ws://" +
        url.host +
        ";",
    );
    expect(csp).not.toContain("https://api.figma.com");
    expect(csp).not.toContain("https:*");
    const asset = await fetch(new URL("/assets/editor.js", url));
    expect(await asset.text()).toContain("Offline");
    expect((await fetch(new URL("/assets/%2fwindow.json", url))).status).toBe(404);
    expect((await fetch(new URL("/fonts/window.json", url))).status).toBe(404);

    const untrusted = new WebSocket("ws://" + url.host + "/desktop", crypto.randomUUID(), {
      origin: url.origin,
    });

    await new Promise<void>((done, reject) => {
      untrusted.once("open", () => reject(new Error("Unauthorized desktop connection")));
      untrusted.once("error", () => done());
    });

    const ws = connect(url);
    const font = (await installedFonts(ws)).at(0);

    if (!font) throw new Error("Expected an installed system font");
    expect(font.family.startsWith("local:")).toBe(true);
    const face = await fetch(new URL("/fonts/" + font.id, url));
    expect(face.headers.get("content-type")).toMatch(/^font\//);
    expect((await face.arrayBuffer()).byteLength).toBeGreaterThan(64);
    const endpoint = new URL("/mcp", url);
    expect((await fetch(endpoint, { method: "POST" })).status).toBe(401);
    expect(
      (await fetch(endpoint, { method: "POST", headers: { origin: "https://invalid.example" } }))
        .status,
    ).toBe(403);
    const peer = connect(url, "/mcp/editor");
    const { token } = parseToken(await message(peer));
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { authorization: "Bearer " + Redacted.value(token) } },
      }),
    );
    const manifest = await client.listTools();
    expect(manifest.tools.some((item) => item.name === "get_basic_info")).toBe(true);
    expect(manifest.tools.some((item) => item.name === "set_text_content")).toBe(false);

    const closed = [ws, peer].map(
      (socket) => new Promise<void>((done) => socket.once("close", () => done())),
    );

    await app.close();
    await Promise.all(closed);
    await expect(fetch(endpoint)).rejects.toThrow();
  } finally {
    await client.close();
    await app.close();
    await temp.remove();
  }
});

it("binds a stable port across restarts and falls back cleanly with a warning when the port is taken", async () => {
  const temp = await fixture();
  const first = await start(temp.root, temp.dist);
  const stablePort = Number(first.url.port);

  try {
    expect(stablePort).toBeGreaterThanOrEqual(1024);
    expect(stablePort).not.toBe(29979);
  } finally {
    await first.close();
  }

  // Restart with the same profile -> must bind the exact same stable port.
  const second = await start(temp.root, temp.dist);

  try {
    expect(Number(second.url.port)).toBe(stablePort);
  } finally {
    await second.close();
  }

  // Occupy the stable port -> must fall back to an available port, emit a warning, and keep Host/Origin/token checks intact.
  const blocker = createServer();
  await new Promise<void>((done, reject) => {
    blocker.once("error", reject);
    blocker.listen(stablePort, "127.0.0.1", () => done());
  });

  const fallback = await start(temp.root, temp.dist);

  try {
    const fallbackPort = Number(fallback.url.port);
    expect(fallbackPort).not.toBe(stablePort);
    const ws = connect(fallback.url);

    const received = await new Promise<(typeof DesktopEvent.Type)[]>((done) => {
      const items: (typeof DesktopEvent.Type)[] = [];
      ws.on("message", (data) => {
        if (Buffer.isBuffer(data)) items.push(parseEvent(data.toString("utf8")));

        if (items.length >= 2) done(items);
      });
    });

    expect(received[0]).toMatchObject({ _tag: "Ready" });
    const warnMsg = received[1];
    expect(warnMsg).toMatchObject({ _tag: "Warning" });

    if (warnMsg !== undefined && DesktopEvent.guards.Warning(warnMsg)) {
      expect(warnMsg.message).toContain(String(stablePort));
      expect(warnMsg.message).toContain(String(fallbackPort));
    }

    // Host/Origin/token checks still hold on fallback port.
    expect((await fetch(new URL("/mcp", fallback.url), { method: "POST" })).status).toBe(401);
    expect(
      (
        await fetch(new URL("/mcp", fallback.url), {
          method: "POST",
          headers: { origin: "https://evil.example" },
        })
      ).status,
    ).toBe(403);
    ws.close();
  } finally {
    await fallback.close();
    await new Promise<void>((done) => blocker.close(() => done()));
    await temp.remove();
  }
});

it("mounts /api/fetch-image with SSRF guards and proxies /api/figma-images without storing or leaking tokens", async () => {
  const temp = await fixture();

  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );

  const figmaRequests: { readonly url: string; readonly token: string | null }[] = [];
  const secretToken = "figd_desktop_host_secret_98765";

  const imageServer = createHttpServer((req, res) => {
    if (req.url === "/sample.png") {
      res.writeHead(200, { "Content-Type": "image/png" }).end(pngBytes);

      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((done) => imageServer.listen(0, "127.0.0.1", () => done()));
  const imageAddr = imageServer.address();

  if (imageAddr === null || Predicate.isString(imageAddr)) throw new Error("No image server port");
  const imageUrl = "http://127.0.0.1:" + String(imageAddr.port) + "/sample.png";

  // 1) Default SSRF guard blocks loopback URLs and cross-origin callers on /api/fetch-image.
  const locked = await start(temp.root, temp.dist);

  try {
    const crossOrigin = await fetch(new URL("/api/fetch-image", locked.url), {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ url: imageUrl }),
    });

    expect(crossOrigin.status).toBe(403);

    const ssrfBlocked = await fetch(new URL("/api/fetch-image", locked.url), {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: locked.url.origin },
      body: JSON.stringify({ url: imageUrl }),
    });

    expect(ssrfBlocked.status).toBe(403);
  } finally {
    await locked.close();
  }

  // 2) With test remote-image & Figma upstream hooks, both host endpoints succeed and never leak tokens.
  const app = await start(temp.root, temp.dist, {
    remoteImage: {
      addressGuard: () => true,
      lookup: async () => [{ address: "127.0.0.1", family: 4 }],
    },
    figmaFetch: async (url, init) => {
      const headers = new Headers(init?.headers);
      figmaRequests.push({ url, token: headers.get("X-Figma-Token") });

      return new Response(
        JSON.stringify({
          error: false,
          status: 200,
          meta: { images: { hash1: "https://figma-cdn.example/hash1.png" } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  try {
    const imgRes = await fetch(new URL("/api/fetch-image", app.url), {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: app.url.origin },
      body: JSON.stringify({ url: imageUrl }),
    });

    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await imgRes.arrayBuffer())).toEqual(pngBytes);

    // Cross-origin, invalid fileKey, and missing token are rejected on /api/figma-images.
    expect(
      (
        await fetch(new URL("/api/figma-images", app.url), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: "https://evil.example",
            "X-Figma-Token": secretToken,
          },
          body: JSON.stringify({ fileKey: "Key123" }),
        })
      ).status,
    ).toBe(403);

    const badKeyRes = await fetch(new URL("/api/figma-images", app.url), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: app.url.origin,
        "X-Figma-Token": secretToken,
      },
      body: JSON.stringify({ fileKey: "../evil" }),
    });

    expect(badKeyRes.status).toBe(400);
    expect(await badKeyRes.text()).not.toContain(secretToken);

    expect(
      (
        await fetch(new URL("/api/figma-images", app.url), {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: app.url.origin },
          body: JSON.stringify({ fileKey: "Key123" }),
        })
      ).status,
    ).toBe(401);

    // Valid same-origin request forwards token ONLY to https://api.figma.com/v1/files/<key>/images.
    const figmaRes = await fetch(new URL("/api/figma-images", app.url), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: app.url.origin,
        "X-Figma-Token": secretToken,
      },
      body: JSON.stringify({ fileKey: "FileKey42" }),
    });

    expect(figmaRes.status).toBe(200);
    expect(figmaRes.headers.get("cache-control")).toBe("no-store");
    const figmaBody = await figmaRes.text();
    expect(figmaBody).toContain("figma-cdn.example/hash1.png");
    expect(figmaBody).not.toContain(secretToken);
    expect(figmaRequests).toEqual([
      { url: "https://api.figma.com/v1/files/FileKey42/images", token: secretToken },
    ]);

    // Token must never be written anywhere in profile settings.
    const settingsText = await readText(join(temp.root, "window.json"));
    expect(settingsText ?? "").not.toContain(secretToken);
  } finally {
    await app.close();
    await new Promise<void>((done) => imageServer.close(() => done()));
    await temp.remove();
  }
});

it("scopes collaboration CSP strictly per approved tab, persists approved servers and room tabs, supports SaveCopy without binding disk files, and strips CSP when removed", async () => {
  const temp = await fixture();
  const localCopy = join(temp.root, "RoomSnapshot.draftroom");
  const collabOrigin = CollabHttpOrigin.make("http://127.0.0.1:45123");
  const collabWs = "ws://127.0.0.1:45123/ws";
  const roomId = RoomId.make("room_desktop_host_1");

  const first = await start(temp.root, temp.dist);

  try {
    // Unapproved server cannot be bound to any tab's CSP or room state.
    expect(first.host.setTabCollabOrigin("tab-room", collabOrigin)).toBe(false);
    expect(
      await Effect.runPromise(
        first.host.setTabRoom("tab-room", {
          tabId: "tab-room",
          roomId,
          httpOrigin: collabOrigin,
          wsUrl: collabWs,
          title: "Shared Board",
          name: "Alice",
          color: "#6346ed",
        }),
      ),
    ).toBe(false);

    // Reject remote plaintext http:// at the host boundary.
    const insecure = await Effect.runPromise(
      first.host.approveCollabServer("http://collab.example.test:4176"),
    );

    expect(insecure).toMatchObject({ ok: false, reason: "insecure" });
    expect(first.host.approvedCollabServers()).toEqual([]);

    // Approve exact loopback server, bind only tab-room -> tab-local keeps exact baseline CSP!
    const approved = await Effect.runPromise(
      first.host.approveCollabServer("http://127.0.0.1:45123/api/rooms"),
    );

    expect(approved).toEqual({
      ok: true,
      httpOrigin: collabOrigin,
      wsOrigin: "ws://127.0.0.1:45123",
    });

    expect(
      await Effect.runPromise(
        first.host.setTabRoom("tab-room", {
          tabId: "tab-room",
          roomId,
          httpOrigin: collabOrigin,
          wsUrl: collabWs,
          title: "Shared Board",
          name: "Alice",
          color: "#6346ed",
        }),
      ),
    ).toBe(true);

    const roomPage = await fetch(new URL("/?tab=tab-room", first.url));
    const roomCsp = roomPage.headers.get("Content-Security-Policy") ?? "";
    expect(roomCsp).toContain(
      "connect-src 'self' blob: data: https://fonts.googleapis.com https://fonts.gstatic.com ws://" +
        first.url.host +
        " http://127.0.0.1:45123 ws://127.0.0.1:45123;",
    );
    expect(roomCsp).not.toContain("*");

    const localPage = await fetch(new URL("/?tab=tab-local", first.url));
    const localCsp = localPage.headers.get("Content-Security-Policy") ?? "";
    expect(localCsp).toContain(
      "connect-src 'self' blob: data: https://fonts.googleapis.com https://fonts.gstatic.com ws://" +
        first.url.host +
        ";",
    );
    expect(localCsp).not.toContain("127.0.0.1:45123");

    // Reconnecting tab-room delivers Ready(activeCollabOrigin) + RoomRestored, and SaveCopy writes a standalone file without watching it.
    const ws = connect(first.url, "/desktop?tab=tab-room");

    const initialMessages = await new Promise<(typeof DesktopEvent.Type)[]>((done) => {
      const items: (typeof DesktopEvent.Type)[] = [];

      const onMsg = (data: Buffer | ArrayBuffer | Buffer[]) => {
        if (Buffer.isBuffer(data)) items.push(parseEvent(data.toString("utf8")));

        if (items.length >= 2) {
          ws.off("message", onMsg);
          done(items);
        }
      };

      ws.on("message", onMsg);
    });

    expect(initialMessages[0]).toMatchObject({
      _tag: "Ready",
      activeCollabOrigin: collabOrigin,
    });

    expect(initialMessages[1]).toMatchObject({
      _tag: "RoomRestored",
      room: { roomId, httpOrigin: collabOrigin, wsUrl: collabWs, title: "Shared Board" },
    });

    // Room tabs never create recovery snapshots on disk.
    ws.send(
      JSON.stringify(
        request.Snapshot.make({
          path: "",
          source: source("Room Snapshot"),
          dirty: true,
          conflict: false,
        }),
      ),
    );
    await Effect.runPromise(first.host.flushRecoveries());
    const scan = await Effect.runPromise(first.host.scanRecoveries());
    expect(scan.records).toEqual([]);

    // SaveCopy writes the .draftroom file without binding it to the room tab or watching disk changes.
    expect(
      await exchange(
        ws,
        request.SaveCopy.make({
          path: localCopy,
          source: source("Exported Room"),
          overwrite: false,
        }),
      ),
    ).toMatchObject({ _tag: "SavedCopy", path: localCopy });
    expect(await readText(localCopy)).toBe(source("Exported Room"));

    // Updating the exported file on disk must NOT emit a Changed conflict event on the room tab.
    let unexpectedChange = false;
    ws.on("message", (data) => {
      if (Buffer.isBuffer(data) && DesktopEvent.guards.Changed(parseEvent(data.toString("utf8")))) {
        unexpectedChange = true;
      }
    });
    await atomicWrite(localCopy, source("External Edit"));
    await new Promise((done) => setTimeout(done, 80));
    expect(unexpectedChange).toBe(false);

    // Quit preserves persisted room tab metadata without secrets.
    first.host.disposeTab("tab-room", { preserveRoom: true });
    ws.close();
  } finally {
    await first.close();
  }

  // Restart with the same profile: approved server and persisted room tab survive restart.
  const second = await start(temp.root, temp.dist);

  try {
    expect(second.host.approvedCollabServers()).toEqual([collabOrigin]);
    const restoredRooms = second.host.openRoomTabs();
    expect(restoredRooms).toHaveLength(1);
    expect(restoredRooms[0]).toMatchObject({
      tabId: "tab-room",
      roomId,
      httpOrigin: collabOrigin,
      wsUrl: collabWs,
    });

    const restoredRoom = restoredRooms[0];

    if (restoredRoom === undefined) throw new Error("Expected restored room tab");

    expect(second.host.seedRoomTab("tab-room", restoredRoom)).toBe(true);

    // Removing the approved server revokes CSP, clears openRoomTabs, and returns affected tabs.
    const affected = await Effect.runPromise(second.host.removeCollabServer(collabOrigin));
    expect(affected).toEqual(["tab-room"]);
    expect(second.host.approvedCollabServers()).toEqual([]);
    expect(second.host.openRoomTabs()).toEqual([]);

    const afterRemovePage = await fetch(new URL("/?tab=tab-room", second.url));
    const afterRemoveCsp = afterRemovePage.headers.get("Content-Security-Policy") ?? "";
    expect(afterRemoveCsp).not.toContain("127.0.0.1:45123");
  } finally {
    await second.close();
    await temp.remove();
  }
});

/** A desktop profile with a stand-in keyring, and a loopback provider that never bills. */
async function artworkProfile() {
  const temp = await fixture();
  const billed: string[] = [];

  const provider = createHttpServer((req, res) => {
    if (req.method === "POST") billed.push(req.url ?? "");
    res.end('{"data":[]}');
  });

  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const address = provider.address();

  if (address === null || Predicate.isString(address)) throw new Error("Missing test port");
  const key = Redacted.make(crypto.randomUUID());

  const options: NonNullable<Parameters<typeof startDesktop>[2]> = {
    preferredPort: 0,
    artworkBaseUrl: "http://127.0.0.1:" + String(address.port) + "/api/v1",
    artworkEncryption: {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => "gnome_libsecret",
      encryptStringAsync: async (value) => Buffer.from("sealed:" + value),
      decryptStringAsync: async (bytes) => ({
        result: bytes.toString("utf8").replace("sealed:", ""),
        shouldReEncrypt: false,
      }),
    },
  };

  return {
    key,
    billed,
    start: () => start(temp.root, temp.dist, options),
    stored: () => readText(join(temp.root, "openrouter.enc")),
    remove: async () => {
      provider.close();
      await temp.remove();
    },
  };
}

function artworkRequest(
  url: URL,
  body: Schema.JsonObject,
  authorization: string | undefined = "Bearer " + url.hash.slice(1),
) {
  return fetch(new URL("/api/artwork", url), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: url.origin,
      ...(authorization !== "" && { authorization }),
    },
    body: JSON.stringify(body),
  });
}

async function artworkStorage(url: URL, body: Schema.JsonObject) {
  const response = await artworkRequest(url, body);

  return Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ storage: Schema.String })))(
    await response.text(),
  ).storage;
}

it("restores a desktop artwork connection from encrypted storage without disclosing the key", async () => {
  const profile = await artworkProfile();
  const { key } = profile;

  try {
    const first = await profile.start();

    try {
      const connected = await artworkRequest(first.url, {
        action: "connect",
        key: Redacted.value(key),
      });

      const raw = await connected.text();
      expect(raw.includes(Redacted.value(key))).toBe(false);
      expect(raw).toContain('"storage":"encrypted"');
    } finally {
      await first.close();
    }

    const reopened = await profile.start();

    try {
      expect(await artworkStorage(reopened.url, { action: "status" })).toBe("encrypted");
      expect(await artworkStorage(reopened.url, { action: "remove" })).toBe("none");
      expect(await profile.stored()).toBeNull();
    } finally {
      await reopened.close();
    }
  } finally {
    await profile.remove();
  }
});

it("refuses artwork requests that lack the desktop session credential", async () => {
  const profile = await artworkProfile();
  const app = await profile.start();

  try {
    const { url } = app;
    const saved = { action: "connect", key: Redacted.value(profile.key) };
    expect(await artworkStorage(url, saved)).toBe("encrypted");
    const stored = await profile.stored();
    const session = url.hash.slice(1);

    const actions = [
      { action: "status" },
      { action: "connect", key: crypto.randomUUID() },
      { action: "remove" },
      {
        action: "generate",
        request: {
          model: "openai/gpt-image-2.6-flare",
          format: "png",
          ratio: "1:1",
          prompt: "Maple",
        },
      },
    ];

    const credentials = ["", session, "Bearer ", "Bearer " + crypto.randomUUID()];

    await Promise.all(
      actions.flatMap((body) =>
        credentials.map(async (authorization) => {
          const response = await artworkRequest(url, body, authorization);
          expect(response.status).toBe(401);
          expect(await response.text()).toBe("");
        }),
      ),
    );

    expect((await fetch(new URL("/api/artwork?key=" + session, url))).ok).toBe(false);
    expect(profile.billed).toEqual([]);
    expect(await profile.stored()).toBe(stored);
    expect(await artworkStorage(url, { action: "status" })).toBe("encrypted");
  } finally {
    await app.close();
    await profile.remove();
  }
});

it("disconnects an environment key without deleting the key saved in the profile", async () => {
  const profile = await artworkProfile();

  try {
    const first = await profile.start();

    try {
      await artworkStorage(first.url, { action: "connect", key: Redacted.value(profile.key) });
    } finally {
      await first.close();
    }

    const stored = await profile.stored();
    expect(stored).not.toBeNull();
    vi.stubEnv("OPENROUTER_API_KEY", crypto.randomUUID());

    const second = await profile.start();

    try {
      expect(await artworkStorage(second.url, { action: "status" })).toBe("environment");
      expect(await artworkStorage(second.url, { action: "remove" })).toBe("none");
      // A second tab can still show the key as connected and ask again.
      expect(await artworkStorage(second.url, { action: "remove" })).toBe("none");
      expect(await profile.stored()).toBe(stored);
    } finally {
      await second.close();
    }

    vi.unstubAllEnvs();
    const third = await profile.start();

    try {
      expect(await artworkStorage(third.url, { action: "status" })).toBe("encrypted");
    } finally {
      await third.close();
    }
  } finally {
    vi.unstubAllEnvs();
    await profile.remove();
  }
});

it("follows the disk copy of the open file and remembers the others", async () => {
  const temp = await fixture();
  const mill = join(temp.root, "mill.draftroom");
  const copy = join(temp.root, "copy.draftroom");
  await atomicWrite(mill, source("Mill"));
  const app = await start(temp.root, temp.dist);

  try {
    const ws = connect(app.url);
    await message(ws);
    expect(await exchange(ws, request.Open.make({ path: mill }))).toMatchObject({ _tag: "Opened" });

    // A file without a copy on disk cannot save over the one that was open before.
    ws.send(JSON.stringify(request.Dirty.make({ dirty: true })));
    ws.send(JSON.stringify(request.Attach.make({ path: "" })));

    const save = (path: string, name: string) =>
      exchange(ws, request.Save.make({ path, source: source(name), overwrite: false }));

    expect(await save(mill, "Copy")).toMatchObject({ _tag: "Exists" });
    expect(await readText(mill)).toBe(source("Mill"));
    expect(app.host.dirty()).toBe(true);
    expect(await save(copy, "Copy")).toMatchObject({ _tag: "Saved", path: copy });

    // Back in the first file, Save writes to its own path without asking.
    ws.send(JSON.stringify(request.Attach.make({ path: mill })));
    expect(await save(mill, "Mill two")).toMatchObject({ _tag: "Saved", path: mill });
    expect(await readText(copy)).toBe(source("Copy"));

    // A change made while the file was not open is reported when it opens again.
    await atomicWrite(copy, source("Outside"));
    expect(await exchange(ws, request.Attach.make({ path: copy }))).toMatchObject({
      _tag: "Changed",
      path: copy,
    });
    expect(await save(copy, "Mine")).toMatchObject({ _tag: "SaveConflict" });
    expect(await readText(copy)).toBe(source("Outside"));
  } finally {
    await app.close();
    await temp.remove();
  }
});

/** The events a tab gets when it connects, up to the one that brings its document back. */
function restoredEvent(socket: WebSocket) {
  return new Promise<typeof DesktopEvent.Type>((done) => {
    const receive = (data: Buffer | ArrayBuffer | Buffer[]) => {
      if (!Buffer.isBuffer(data)) return;
      const event = parseEvent(data.toString("utf8"));

      if (!DesktopEvent.guards.Restored(event) && !DesktopEvent.guards.RoomRestored(event)) return;
      socket.off("message", receive);
      done(event);
    };

    socket.on("message", receive);
  });
}

function millFile(path: string, dirty: boolean): TabFiles {
  return {
    current: { id: FileId.make("open"), folder: null },
    files: [
      {
        id: FileId.make("mill"),
        folder: null,
        source: source("Mill"),
        path,
        dirty,
        conflict: false,
      },
    ],
    folders: [],
  };
}

it("brings back the other files of a tab after a new page and after a restart", async () => {
  const temp = await fixture();
  const mill = join(temp.root, "mill.draftroom");
  await atomicWrite(mill, source("Mill"));
  const files = millFile(mill, true);
  const first = await start(temp.root, temp.dist);

  try {
    const ws = connect(first.url, "/desktop?tab=work");
    await message(ws);
    expect(await exchange(ws, request.Open.make({ path: mill }))).toMatchObject({ _tag: "Opened" });
    ws.send(JSON.stringify(request.Attach.make({ path: "" })));
    ws.send(JSON.stringify(request.Files.make({ files })));

    const open = { path: "", source: source("Open"), dirty: false, conflict: false };
    ws.send(
      JSON.stringify(
        request.Snapshot.make({ ...open, location: { ...files.current, updatedAt: 7 } }),
      ),
    );
    // New replaces the open file, and nothing else.
    ws.send(JSON.stringify(request.Detach.make({})));
    expect(await exchange(ws, request.Command.make({ command: "Save" }))).toMatchObject({
      command: "Save",
    });
    expect(first.host.isTabDirty("work")).toBe(true);
    ws.close();
    await new Promise((done) => ws.once("close", done));

    const again = connect(first.url, "/desktop?tab=work");
    expect(await restoredEvent(again)).toMatchObject({
      _tag: "Restored",
      path: "",
      dirty: false,
      files: { ...files, current: { ...files.current, updatedAt: 7 } },
    });
  } finally {
    await first.close();
  }

  await atomicWrite(mill, source("Outside"));
  const second = await start(temp.root, temp.dist);

  try {
    const { records } = await Effect.runPromise(second.host.scanRecoveries());
    const [record] = records;

    if (record === undefined) throw new Error("Expected a recovery file");
    second.host.seedRecoveredTab("work", record);
    const ws = connect(second.url, "/desktop?tab=work");
    expect(await restoredEvent(ws)).toMatchObject({
      _tag: "Restored",
      files: { files: files.files },
    });

    // What was on disk before the restart still counts, so the change in between is a conflict.
    expect(await exchange(ws, request.Attach.make({ path: mill }))).toMatchObject({
      _tag: "Changed",
      path: mill,
    });
  } finally {
    await second.close();
    await temp.remove();
  }
});

it("never pairs the place of a newly opened file with the content of the earlier one", async () => {
  const temp = await fixture();
  const app = await start(temp.root, temp.dist);
  const opened = millFile("", true);
  const mill = { id: FileId.make("mill"), folder: null };
  const [millBefore] = opened.files;

  if (millBefore === undefined) throw new Error("Expected a file");

  // The same tab after Mill was opened from the dashboard.
  const switched: TabFiles = {
    ...opened,
    current: mill,
    files: [{ ...millBefore, ...opened.current, source: source("Open") }],
  };

  const recovered = async () => {
    await Effect.runPromise(app.host.flushRecoveries());
    const { records } = await Effect.runPromise(app.host.scanRecoveries());

    return records.map((record) => [record.title, record.files?.current.id]);
  };

  try {
    const ws = connect(app.url, "/desktop?tab=work");
    await message(ws);

    const settled = () => exchange(ws, request.Command.make({ command: "Save" }));

    const snapshot = (name: string, location: TabFiles["current"]) =>
      request.Snapshot.make({
        path: "",
        source: source(name),
        dirty: true,
        conflict: false,
        location,
      });

    ws.send(JSON.stringify(request.Files.make({ files: opened })));
    ws.send(JSON.stringify(snapshot("Open", opened.current)));
    await settled();
    expect(await recovered()).toEqual([["Open", "open"]]);

    ws.send(JSON.stringify(request.Files.make({ files: switched })));
    await settled();
    expect(await recovered()).toEqual([["Open", "open"]]);

    ws.send(JSON.stringify(snapshot("Mill", mill)));
    await settled();
    expect(await recovered()).toEqual([["Mill", "mill"]]);
  } finally {
    await app.close();
    await temp.remove();
  }
});

it("keeps the other files of a room tab, but never the content of the room", async () => {
  const temp = await fixture();
  const httpOrigin = CollabHttpOrigin.make("http://127.0.0.1:45124");

  const room = {
    tabId: "shared",
    roomId: RoomId.make("room-with-files"),
    httpOrigin,
    wsUrl: "ws://127.0.0.1:45124/collab",
    title: "Shared Board",
    name: "Alice",
    color: "#6346ed",
  };

  const app = await start(temp.root, temp.dist);

  const enterWith = async (dirty: boolean) => {
    await Effect.runPromise(app.host.approveCollabServer(httpOrigin));
    const open = { path: "", source: source("Secret"), dirty: true, conflict: false };
    app.host.updateTabSnapshot("shared", { title: "Secret", ...open }, millFile("", dirty));
    expect(await Effect.runPromise(app.host.setTabRoom("shared", room))).toBe(true);
  };

  const scan = async () => {
    await Effect.runPromise(app.host.flushRecoveries());

    return (await Effect.runPromise(app.host.scanRecoveries())).records;
  };

  try {
    await enterWith(true);
    const kept = await scan();
    expect(kept).toMatchObject([{ title: "Shared Board", dirty: false, files: { files: [{}] } }]);
    expect(JSON.stringify(kept)).not.toContain("Secret");
    const ws = connect(app.url, "/desktop?tab=shared");
    expect(await restoredEvent(ws)).toMatchObject({
      _tag: "RoomRestored",
      files: millFile("", true),
    });

    // Quitting with unsaved work means that the person discarded it.
    app.host.disposeTab("shared", { preserveRoom: true });
    expect(await scan()).toEqual([]);

    // Files that are all saved open again with their room.
    await enterWith(false);
    app.host.disposeTab("shared", { preserveRoom: true });
    expect(await scan()).toHaveLength(1);

    // Closing the tab forgets them.
    await enterWith(false);
    app.host.disposeTab("shared");
    expect(await scan()).toEqual([]);
  } finally {
    await app.close();
    await temp.remove();
  }
});

it("lists and serves individual faces from a .ttc font collection while skipping broken collections", async () => {
  const temp = await fixture();
  const fontDir = join(temp.root, "custom-fonts");
  await makeDir(fontDir);
  const { ttc } = await buildRepoTtcFixture();
  await writeFixture(join(fontDir, "repo-duo.ttc"), ttc);
  await writeFixture(join(fontDir, "broken.ttc"), "ttcf-broken");

  const app = await start(temp.root, temp.dist, {
    localFonts: { roots: [fontDir] },
  });

  try {
    const ws = connect(app.url);
    const fonts = await installedFonts(ws);
    expect(fonts.map((font) => [font.family, font.weight, font.italic])).toEqual([
      ["local:Repo Companion", 700, false],
      ["local:Repo Duo", 400, false],
      ["local:Repo Duo", 800, true],
    ]);

    const companion = fonts.find((font) => font.family === "local:Repo Companion");
    const duoItalic = fonts.find((font) => font.family === "local:Repo Duo" && font.italic);

    if (companion === undefined || duoItalic === undefined) {
      throw new Error("Expected TTC faces");
    }

    const [companionRes, duoItalicRes] = await Promise.all([
      fetch(new URL("/fonts/" + companion.id, app.url)),
      fetch(new URL("/fonts/" + duoItalic.id, app.url)),
    ]);

    expect(companionRes.status).toBe(200);
    expect(companionRes.headers.get("content-type")).toBe("font/ttf");
    expect(duoItalicRes.status).toBe(200);
    expect(duoItalicRes.headers.get("content-type")).toBe("font/ttf");

    const companionBytes = new Uint8Array(await companionRes.arrayBuffer());
    const duoItalicBytes = new Uint8Array(await duoItalicRes.arrayBuffer());

    // Extracted standalone SFNT files start with 0x00010000 (not "ttcf") and differ by face.
    expect(new DataView(companionBytes.buffer).getUint32(0, false)).toBe(0x00010000);
    expect(new DataView(duoItalicBytes.buffer).getUint32(0, false)).toBe(0x00010000);
    expect(Buffer.from(companionBytes).equals(Buffer.from(duoItalicBytes))).toBe(false);
    ws.close();
  } finally {
    await app.close();
    await temp.remove();
  }
});

it("starts before the installed fonts are listed and sends them afterwards", async () => {
  const temp = await fixture();
  const fontDir = join(temp.root, "custom-fonts");
  await makeDir(fontDir);
  await writeFixture(join(fontDir, "repo-duo.ttc"), (await buildRepoTtcFixture()).ttc);
  const slow = Promise.withResolvers<string>();
  const app = await start(temp.root, temp.dist, { localFonts: { fontconfig: () => slow.promise } });

  try {
    const ws = connect(app.url);
    const fonts = installedFonts(ws);
    expect(parseEvent(await message(ws))).toMatchObject({
      _tag: "Ready",
      fonts: [],
      fontsPending: true,
    });
    slow.resolve(`Repo Duo\tRegular\t${join(fontDir, "repo-duo.ttc")}\t0`);
    expect((await fonts).map((font) => font.family)).toEqual(["local:Repo Duo"]);
    ws.close();
  } finally {
    slow.resolve("");
    await app.close();
    await temp.remove();
  }
});

it("remembers a desktop Figma token only on opt-in in protected storage and deletes it cleanly", async () => {
  const temp = await fixture();
  const seenTokens: (string | null)[] = [];
  const fakeToken = "figd_fake_protected_token_54321";

  const fakeFigma = createHttpServer((req, res) => {
    seenTokens.push(
      Predicate.isString(req.headers["x-figma-token"]) ? req.headers["x-figma-token"] : null,
    );

    if (req.url === "/v1/files/RememberKey/images" && req.headers["x-figma-token"] === fakeToken) {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(
          '{"error":false,"status":200,"meta":{"images":{"h1":"https://figma-cdn.example/h1.png"}}}',
        );

      return;
    }

    res.writeHead(403, { "Content-Type": "application/json" }).end('{"err":"Forbidden"}');
  });

  await new Promise<void>((done) => fakeFigma.listen(0, "127.0.0.1", () => done()));
  const addr = fakeFigma.address();

  if (addr === null || Predicate.isString(addr)) throw new Error("Missing fake Figma port");
  const figmaBaseUrl = "http://127.0.0.1:" + String(addr.port);

  const keyring: ArtworkEncryption = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptStringAsync: async (value: string) => Buffer.from("sealed:" + value, "utf8"),
    decryptStringAsync: async (bytes: Buffer) => ({
      result: bytes.toString("utf8").replace("sealed:", ""),
      shouldReEncrypt: false,
    }),
  };

  try {
    // 1) Without protected storage, availability is false and opt-in never writes figma-token.enc.
    const noKeyring = await start(temp.root, temp.dist, {
      preferredPort: 0,
      figmaBaseUrl,
      artworkEncryption: {
        ...keyring,
        isAsyncEncryptionAvailable: async () => false,
      },
    });

    try {
      const auth = "Bearer " + noKeyring.url.hash.slice(1);
      expect(
        (
          await fetch(new URL("/api/figma-token", noKeyring.url), {
            headers: { origin: noKeyring.url.origin },
          })
        ).status,
      ).toBe(401);

      const statusRes = await fetch(new URL("/api/figma-token", noKeyring.url), {
        headers: { origin: noKeyring.url.origin, authorization: auth },
      });

      expect(statusRes.status).toBe(200);
      expect(await statusRes.text()).toBe('{"available":false,"saved":false}');
      expect(await readText(join(temp.root, "figma-token.enc"))).toBeNull();
    } finally {
      await noKeyring.close();
    }

    // 2) With protected storage, opting in saves encrypted token and never echoes it.
    const first = await start(temp.root, temp.dist, {
      preferredPort: 0,
      figmaBaseUrl,
      artworkEncryption: keyring,
    });

    try {
      const auth = "Bearer " + first.url.hash.slice(1);

      const initialStatus = await fetch(new URL("/api/figma-token", first.url), {
        headers: { origin: first.url.origin, authorization: auth },
      });

      expect(await initialStatus.text()).toBe('{"available":true,"saved":false}');

      // Unauthenticated rememberToken/useSavedToken requests are rejected.
      expect(
        (
          await fetch(new URL("/api/figma-images", first.url), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              origin: first.url.origin,
              "X-Figma-Token": fakeToken,
            },
            body: JSON.stringify({ fileKey: "RememberKey", rememberToken: true }),
          })
        ).status,
      ).toBe(401);

      const remembered = await fetch(new URL("/api/figma-images", first.url), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: first.url.origin,
          authorization: auth,
          "X-Figma-Token": fakeToken,
        },
        body: JSON.stringify({ fileKey: "RememberKey", rememberToken: true }),
      });

      expect(remembered.status).toBe(200);
      expect(remembered.headers.get("X-Figma-Token-Saved")).toBe("true");
      expect(await remembered.text()).not.toContain(fakeToken);

      const diskEnc = await readText(join(temp.root, "figma-token.enc"));
      expect(diskEnc).not.toBeNull();
      expect(diskEnc ?? "").not.toContain(fakeToken);
      expect((await readText(join(temp.root, "window.json"))) ?? "").not.toContain(fakeToken);
    } finally {
      await first.close();
    }

    // 3) Restart desktop host -> saved token works without X-Figma-Token and DELETE removes it.
    const second = await start(temp.root, temp.dist, {
      preferredPort: 0,
      figmaBaseUrl,
      artworkEncryption: keyring,
    });

    try {
      const auth = "Bearer " + second.url.hash.slice(1);

      const restoredStatus = await fetch(new URL("/api/figma-token", second.url), {
        headers: { origin: second.url.origin, authorization: auth },
      });

      const statusBody = await restoredStatus.text();
      expect(statusBody).toBe('{"available":true,"saved":true}');
      expect(statusBody).not.toContain(fakeToken);

      const usedSaved = await fetch(new URL("/api/figma-images", second.url), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: second.url.origin,
          authorization: auth,
        },
        body: JSON.stringify({ fileKey: "RememberKey", useSavedToken: true }),
      });

      expect(usedSaved.status).toBe(200);
      expect(seenTokens).toEqual([fakeToken, fakeToken]);

      const removed = await fetch(new URL("/api/figma-token", second.url), {
        method: "DELETE",
        headers: { origin: second.url.origin, authorization: auth },
      });

      expect(removed.status).toBe(200);
      expect(await removed.text()).toBe('{"available":true,"saved":false}');
      expect(await readText(join(temp.root, "figma-token.enc"))).toBeNull();
    } finally {
      await second.close();
    }
  } finally {
    await new Promise<void>((done) => fakeFigma.close(() => done()));
    await temp.remove();
  }
});

it("reports a Figma token that cannot be read, removed or saved, and answers every request", async () => {
  const temp = await fixture();
  const path = join(temp.root, "figma-token.enc");
  await makeDir(path);

  const app = await start(temp.root, temp.dist, {
    preferredPort: 0,
    figmaFetch: async () => new Response('{"meta":{"images":{}}}', { status: 200 }),
    artworkEncryption: {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => "gnome_libsecret",
      encryptStringAsync: () => Promise.reject(new Error("The keyring is locked")),
      decryptStringAsync: () => Promise.reject(new Error("Damaged")),
    },
  });

  const headers = {
    "Content-Type": "application/json",
    origin: app.url.origin,
    authorization: "Bearer " + app.url.hash.slice(1),
  };

  const token = (method: string) =>
    fetch(new URL("/api/figma-token", app.url), {
      method,
      headers,
      signal: AbortSignal.timeout(5000),
    });

  const images = (
    body: { readonly [key: string]: boolean },
    extra: Readonly<Record<string, string>> = {},
  ) =>
    fetch(new URL("/api/figma-images", app.url), {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify({ fileKey: "Key", ...body }),
      signal: AbortSignal.timeout(5000),
    });

  try {
    const status = await token("GET");
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ available: true, saved: true, unreadable: true });

    const failed = await token("DELETE");
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ available: true, saved: true, unreadable: true });

    const unreadable = await images({ useSavedToken: true });
    expect(unreadable.status).toBe(401);
    expect(await unreadable.json()).toEqual({ code: "MissingToken" });

    const refused = await images({ rememberToken: true }, { "X-Figma-Token": "figd_fake" });
    expect(refused.status).toBe(200);
    expect(refused.headers.get("X-Figma-Token-Saved")).toBe("false");
    const once = await images({}, { "X-Figma-Token": "figd_fake" });
    expect(once.headers.has("X-Figma-Token-Saved")).toBe(false);
  } finally {
    await app.close();
    await temp.remove();
  }
});

it("keeps the thumbnail of a file for later sessions and tells the other tabs about it", async () => {
  const temp = await fixture();
  const pier = LayerId.make("pier");
  const quay = LayerId.make("quay");
  const path = join(temp.root, "harbor.draftroom");
  const copy = join(temp.root, "copy.draftroom");
  await atomicWrite(path, source("Harbor"));
  await atomicWrite(copy, source("Old copy"));
  const first = await start(temp.root, temp.dist);

  try {
    const one = connect(first.url, "/desktop?tab=one");
    const two = connect(first.url, "/desktop?tab=two");
    await Promise.all([message(one), message(two)]);
    const opened = await exchange(one, request.Open.make({ path }));
    expect(opened).toMatchObject({ _tag: "Opened", path });
    expect(opened).not.toHaveProperty("cover");
    await exchange(two, request.Open.make({ path }));

    const heard = message(two);
    one.send(JSON.stringify(request.Cover.make({ path, cover: pier })));
    expect(parseEvent(await heard)).toEqual({ _tag: "CoverChanged", path, cover: pier });

    // The first tab is not told about its own choice, and a save never brings an old one back.
    const save = { path, source: source("Harbor"), overwrite: false, cover: quay };
    expect(await exchange(one, request.Save.make(save))).toMatchObject({ _tag: "Saved" });
    expect(await exchange(two, request.Open.make({ path }))).toMatchObject({ cover: pier });

    // A new place on disk gets the choice of the tab, also when it replaces another file.
    const saveAs = { path: copy, source: source("Harbor"), overwrite: true, cover: pier };
    expect(await exchange(one, request.Save.make(saveAs))).toMatchObject({ _tag: "Saved" });
    const changed = message(one);
    two.send(JSON.stringify(request.Cover.make({ path, cover: quay })));
    expect(parseEvent(await changed)).toMatchObject({ _tag: "CoverChanged", cover: quay });

    // A tab that comes back later shows what the other one chose meanwhile.
    const current = { id: FileId.make("open"), folder: null, cover: pier };
    const [millEntry] = millFile(path, false).files;

    if (millEntry === undefined) throw new Error("Expected a file");
    const away = { current, files: [{ ...millEntry, cover: pier }], folders: [] };
    one.send(JSON.stringify(request.Files.make({ files: away })));
    await exchange(one, request.Command.make({ command: "Save" }));
    one.close();
    await new Promise((done) => one.once("close", done));
    const back = await restoredEvent(connect(first.url, "/desktop?tab=one"));
    expect(back).toMatchObject({
      _tag: "Restored",
      path: copy,
      files: { current: { cover: pier }, files: [{ path, cover: quay }] },
    });
  } finally {
    await first.close();
  }

  const second = await start(temp.root, temp.dist);

  try {
    const ws = connect(second.url);
    await message(ws);
    expect(await exchange(ws, request.Open.make({ path }))).toMatchObject({ cover: quay });
    expect(await exchange(ws, request.Open.make({ path: copy }))).toMatchObject({ cover: pier });
  } finally {
    await second.close();
    await temp.remove();
  }
});
