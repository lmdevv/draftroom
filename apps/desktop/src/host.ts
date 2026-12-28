import { fromSheet, writeDesign, type FileId } from "@draftroom/core";
import { artworkPath, createArtworkHandler } from "@draftroom/editor/server/openrouter";
import { artworkKeyStore, type ArtworkEncryption } from "./artwork-key.ts";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { extname, join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { Effect, Option, Redacted, Schema, Predicate } from "effect";
import { createMcpBridge } from "@draftroom/editor/server/mcp";
import {
  createRemoteImageHandler,
  remoteImagePath,
  type RemoteImageOptions,
} from "@draftroom/editor/server/remote-image";
import {
  DesktopEvent,
  DesktopRequest,
  type DesktopCommand,
  type TabFiles,
} from "@draftroom/editor/desktop-protocol";
import { bytes } from "./disk.ts";
import {
  buildDesktopCsp,
  parseCollabServerOrigin,
  type CollabHttpOrigin,
  type CollabServerOrigin,
  type CollabServerOriginResult,
  type PersistedRoomTab,
} from "./collab-servers.ts";
import {
  createFigmaImagesHandler,
  createFigmaTokenHandler,
  figmaImagesPath,
  figmaTokenPath,
  type FigmaProxyFetch,
} from "./figma-proxy.ts";
import { figmaTokenStore } from "./figma-token.ts";
import { thumbnailStore, type ThumbnailStore } from "./thumbnails.ts";
import { disk, windowState } from "./window-state.ts";
import { documents } from "./documents.ts";
import { localFonts, type LocalFontAsset, type LocalFontScanOptions } from "./local-fonts.ts";
import { extractTtcFace } from "./ttc.ts";
import { createRecoveryStore, otherFilesDirty, type RecoveryRecord } from "./recovery.ts";
import { createMcpRelayHub } from "./mcp-relay-hub.ts";
import { verifyBearerToken } from "./mcp-relay-security.ts";
import { shellHtml, shellScript } from "./shell-html.ts";

class StartupError extends Schema.TaggedError<StartupError, { readonly brand: unique symbol }>()(
  "StartupError",
  { message: Schema.String },
) {}

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript"],
  [".css", "text/css"],
  [".wasm", "application/wasm"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".ttf", "font/ttf"],
  [".otf", "font/otf"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
]);

/** Live in-memory document snapshot retained across renderer reload and crash recovery. */
type TabSnapshot = {
  readonly title: string;
  readonly path: string;
  readonly source: string;
  readonly dirty: boolean;
  readonly conflict: boolean;
};

type TabDocumentSession = {
  readonly files: ReturnType<typeof documents>;
  socket: WebSocket | undefined;
  pendingOpen: string | undefined;
  snapshot: TabSnapshot | undefined;
  /** The dashboard of the tab. Its other files stay with it while the tab is in a room. */
  tabFiles: TabFiles | undefined;
  /** The dashboard after another file was opened, until the content of that file arrives. */
  nextTabFiles: TabFiles | undefined;
  /** The file that `snapshot` holds. */
  snapshotFile: FileId | undefined;
  room: PersistedRoomTab | undefined;
  cspCollabOrigin: CollabHttpOrigin | undefined;
  hasContinuation: boolean;
};

/**
 * Stands in for the open file when its content is not ours to keep, because it is in a room, or
 * when a new one has no edits yet.
 */
const blankSnapshot: TabSnapshot = {
  title: "Untitled",
  path: "",
  source: Effect.runSync(writeDesign(fromSheet({ version: 1, name: "Untitled", layers: [] }))),
  dirty: false,
  conflict: false,
};

const decodeClientRequest = Schema.decodeUnknownOption(Schema.fromJsonString(DesktopRequest), {
  onExcessProperty: "error",
});

const decodeDocName = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ name: Schema.String })),
);

function titleFromSource(source: string, fallback = "Untitled"): string {
  const parsed = decodeDocName(source);

  return Option.isSome(parsed) && parsed.value.name.length > 0 ? parsed.value.name : fallback;
}

function respond(res: ServerResponse, path: string | undefined) {
  const type = path === undefined ? undefined : types.get(extname(path).toLowerCase());

  if (path === undefined || type === undefined) {
    res.writeHead(404).end();

    return;
  }

  Effect.runFork(
    disk("Asset unavailable.", () => bytes(path)).pipe(
      Effect.match({
        onFailure: () => {
          res.writeHead(404).end();
        },
        onSuccess: (data) => {
          res.writeHead(200, { "Content-Type": type }).end(data);
        },
      }),
    ),
  );
}

function respondFont(res: ServerResponse, asset: LocalFontAsset | undefined) {
  if (asset === undefined) {
    res.writeHead(404).end();

    return;
  }

  if (asset.kind === "file") {
    respond(res, asset.path);

    return;
  }

  Effect.runFork(
    disk("Font unavailable.", () => bytes(asset.path)).pipe(
      Effect.match({
        onFailure: () => {
          res.writeHead(404).end();
        },
        onSuccess: (data) => {
          const extracted = extractTtcFace(data, asset.faceIndex);

          if (extracted === undefined) {
            res.writeHead(404).end();

            return;
          }

          res.writeHead(200, { "Content-Type": extracted.contentType }).end(extracted.bytes);
        },
      }),
    ),
  );
}

type BoundAddress = {
  readonly address: string;
  readonly port: number;
  readonly fallbackFrom: number | undefined;
};

function listen(server: Server, preferredPort: number) {
  return Effect.callback<BoundAddress, StartupError>((resume) => {
    let fallbackFrom: number | undefined;

    const fail = () =>
      resume(
        Effect.fail(
          new StartupError({ message: "Could not start the loopback desktop listener." }),
        ),
      );

    const onError = (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE" && preferredPort !== 0 && fallbackFrom === undefined) {
        fallbackFrom = preferredPort;
        server.listen(0, "127.0.0.1");

        return;
      }

      server.off("error", onError);
      server.off("listening", onListening);
      fail();
    };

    const onListening = () => {
      const address = server.address();
      server.off("error", onError);

      if (address === null || Predicate.isString(address)) return fail();
      resume(
        Effect.succeed({
          address: "127.0.0.1:" + String(address.port),
          port: address.port,
          fallbackFrom,
        }),
      );
    };

    server.on("error", onError);
    server.once("listening", onListening);
    server.listen(preferredPort, "127.0.0.1");
  });
}

function parseDesktopTabId(rawUrl: string | undefined, host: string): string | undefined {
  if (rawUrl === undefined) return undefined;

  try {
    const parsed = new URL(rawUrl, "http://" + host);

    if (parsed.pathname !== "/desktop") return undefined;
    const id = parsed.searchParams.get("tab");

    if (id === null || id.length === 0) return "default";

    return /^[\w-]{1,64}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

function parseRootTabId(rawUrl: string | undefined, host: string): string | undefined {
  if (rawUrl === undefined) return undefined;

  try {
    const parsed = new URL(rawUrl, "http://" + host);

    if (parsed.pathname !== "/") return undefined;
    const id = parsed.searchParams.get("tab");

    if (id === null || id.length === 0) return undefined;

    return /^[\w-]{1,64}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Optional injectable network and lifecycle hooks for the desktop host. */
export type DesktopHostOptions = {
  readonly remoteImage?: RemoteImageOptions;
  readonly artworkEncryption?: ArtworkEncryption;
  readonly artworkBaseUrl?: string;
  readonly figmaFetch?: FigmaProxyFetch;
  readonly figmaBaseUrl?: string;
  readonly localFonts?: LocalFontScanOptions;
  readonly onTabDirtyChange?: (tabId: string, dirty: boolean) => void;
  readonly relayCliPath?: string | undefined;
  readonly preferredPort?: number | undefined;
  readonly getUid?: (() => number | undefined) | undefined;
};

function createHost(
  directory: string,
  dist: string,
  index: string,
  settings: Effect.Success<ReturnType<typeof windowState>>,
  catalog: Effect.Success<ReturnType<typeof localFonts>>,
  recovery: ReturnType<typeof createRecoveryStore>,
  thumbnails: ThumbnailStore,
  options?: DesktopHostOptions,
) {
  const key = Redacted.make(crypto.randomUUID());
  const mcp = createMcpBridge();

  const relay = createMcpRelayHub(directory, {
    cliPath: options?.relayCliPath,
    getUid: options?.getUid,
  });

  const remoteImageHandler = createRemoteImageHandler(options?.remoteImage);

  const artworkHandler = createArtworkHandler({
    ...(options?.artworkEncryption && {
      store: artworkKeyStore(directory, options.artworkEncryption),
    }),
    ...(options?.artworkBaseUrl !== undefined && { baseUrl: options.artworkBaseUrl }),
  });

  const figmaToken = options?.artworkEncryption
    ? figmaTokenStore(directory, options.artworkEncryption)
    : undefined;

  const authorizeDesktop = (req: IncomingMessage) =>
    verifyBearerToken(req.headers.authorization, key);

  const figmaTokenHandler = createFigmaTokenHandler({
    ...(figmaToken !== undefined && { tokenStore: figmaToken }),
    authorize: authorizeDesktop,
  });

  const figmaImagesHandler = createFigmaImagesHandler({
    ...(options?.figmaFetch !== undefined && { fetchImpl: options.figmaFetch }),
    ...(options?.figmaBaseUrl !== undefined && { apiOrigin: options.figmaBaseUrl }),
    ...(figmaToken !== undefined && { tokenStore: figmaToken }),
    authorize: authorizeDesktop,
  });

  let activeCatalog = catalog;
  const ipc = new WebSocketServer({ noServer: true });
  const sessions = new Map<string, TabDocumentSession>();
  const sockets = new Set<Duplex>();
  const printDocuments = new Map<string, string>();
  let host = "";
  let portWarning: string | undefined;

  /** Room tabs open again after a restart without asking, so their other files must as well. */
  function reopensWithFiles({ room, tabFiles }: TabDocumentSession): boolean {
    return room !== undefined && tabFiles !== undefined && tabFiles.files.length > 0;
  }

  function persistRecovery(tabId: string, entry: TabDocumentSession) {
    const { room, tabFiles } = entry;
    // The content of a room never goes into a recovery file.
    const snap = room === undefined ? entry.snapshot : undefined;

    if (snap?.dirty !== true && !otherFilesDirty(tabFiles) && !reopensWithFiles(entry)) {
      Effect.runFork(recovery.remove(tabId).pipe(Effect.catchTag("DiskError", () => Effect.void)));

      return;
    }

    const record: RecoveryRecord = {
      tabId,
      ...(snap ?? { ...blankSnapshot, title: room?.title ?? blankSnapshot.title }),
      diskBaseline: snap === undefined ? null : entry.files.diskBaseline(),
      savedAt: Date.now(),
      ...(tabFiles !== undefined && {
        files: tabFiles,
        baselines: Object.fromEntries(
          tabFiles.files.flatMap(({ path }) =>
            path === "" ? [] : [[path, entry.files.baselineOf(path)] as const],
          ),
        ),
      }),
    };

    Effect.runFork(recovery.save(record).pipe(Effect.catchTag("DiskError", () => Effect.void)));
  }

  function approvedCollabOriginForTab(tabId: string | undefined): CollabServerOrigin | undefined {
    if (tabId === undefined) return undefined;
    const origin = sessions.get(tabId)?.cspCollabOrigin;

    if (origin === undefined || !settings.approvedCollabServers().includes(origin)) {
      return undefined;
    }

    const parsed = parseCollabServerOrigin(origin);

    return parsed.ok ? { httpOrigin: parsed.httpOrigin, wsOrigin: parsed.wsOrigin } : undefined;
  }

  /** The thumbnail choices for one tab. The other tabs hear about every change it makes. */
  function sharedThumbnails(tabId: string): Pick<ThumbnailStore, "find" | "choose"> {
    return {
      find: thumbnails.find,
      choose: (path, cover) =>
        Effect.suspend(() => {
          if ((thumbnails.peek(path) ?? null) !== cover) {
            const payload = JSON.stringify(DesktopEvent.cases.CoverChanged.make({ path, cover }));

            for (const [id, { socket }] of sessions) {
              if (id !== tabId && socket?.readyState === WebSocket.OPEN) socket.send(payload);
            }
          }

          return thumbnails.choose(path, cover);
        }),
    };
  }

  function knownCover(path: string) {
    const cover = thumbnails.peek(path);

    return cover === undefined ? {} : { cover };
  }

  /** A tab that was away does not know what other tabs chose since. */
  function withKnownCovers(files: TabFiles, openPath: string): TabFiles {
    return {
      ...files,
      current: { ...files.current, ...knownCover(openPath) },
      files: files.files.map((file) => ({ ...file, ...knownCover(file.path) })),
    };
  }

  function getOrCreateSession(tabId: string): TabDocumentSession {
    const existing = sessions.get(tabId);

    if (existing !== undefined) return existing;

    const entry: TabDocumentSession = {
      files: documents(settings, sharedThumbnails(tabId), (message) => {
        if (DesktopEvent.guards.Opened(message)) {
          entry.snapshot = {
            title: titleFromSource(message.source),
            path: message.path,
            source: message.source,
            dirty: false,
            conflict: false,
          };
          persistRecovery(tabId, entry);
        } else if (DesktopEvent.guards.Saved(message)) {
          if (entry.snapshot !== undefined) {
            entry.snapshot = {
              ...entry.snapshot,
              path: message.path,
              dirty: false,
              conflict: false,
            };
          }

          persistRecovery(tabId, entry);
        } else if (DesktopEvent.guards.Changed(message)) {
          if (entry.snapshot !== undefined) {
            entry.snapshot = { ...entry.snapshot, conflict: true };
            persistRecovery(tabId, entry);
          }
        } else if (DesktopEvent.guards.Kept(message)) {
          if (entry.snapshot !== undefined) {
            entry.snapshot = { ...entry.snapshot, conflict: false, dirty: true };
            persistRecovery(tabId, entry);
          }
        }

        if (entry.socket?.readyState === WebSocket.OPEN) entry.socket.send(JSON.stringify(message));
      }),
      socket: undefined,
      pendingOpen: undefined,
      snapshot: undefined,
      tabFiles: undefined,
      nextTabFiles: undefined,
      snapshotFile: undefined,
      room: undefined,
      cspCollabOrigin: undefined,
      hasContinuation: false,
    };

    sessions.set(tabId, entry);

    return entry;
  }

  function setTabFiles(entry: TabDocumentSession, tabFiles: TabFiles | undefined) {
    entry.tabFiles = tabFiles;
    entry.nextTabFiles = undefined;
    entry.snapshotFile = tabFiles?.current.id;
  }

  function updateTabSnapshot(tabId: string, snapshot: TabSnapshot, tabFiles?: TabFiles) {
    const entry = getOrCreateSession(tabId);

    if (tabFiles !== undefined) setTabFiles(entry, tabFiles);

    if (entry.room === undefined) entry.snapshot = snapshot;
    persistRecovery(tabId, entry);
  }

  function approveCollabServer(rawUrl: string) {
    return Effect.gen(function* () {
      const parsed: CollabServerOriginResult = parseCollabServerOrigin(rawUrl);

      if (!parsed.ok) return parsed;
      yield* settings.approveCollabServer(parsed.httpOrigin);

      return parsed;
    });
  }

  function removeCollabServer(rawUrl: string) {
    return Effect.gen(function* () {
      const parsed = parseCollabServerOrigin(rawUrl);
      const affected: string[] = [];

      if (!parsed.ok) return affected;
      yield* settings.removeCollabServer(parsed.httpOrigin);

      for (const [tabId, entry] of sessions.entries()) {
        if (
          entry.cspCollabOrigin === parsed.httpOrigin ||
          entry.room?.httpOrigin === parsed.httpOrigin
        ) {
          entry.cspCollabOrigin = undefined;
          entry.room = undefined;
          entry.hasContinuation = false;
          affected.push(tabId);
        }
      }

      return affected;
    });
  }

  function getTabCollabOrigin(tabId: string): CollabHttpOrigin | undefined {
    const origin = sessions.get(tabId)?.cspCollabOrigin;

    if (origin === undefined || !settings.approvedCollabServers().includes(origin)) {
      return undefined;
    }

    return origin;
  }

  function setTabCollabOrigin(tabId: string, origin: CollabHttpOrigin | null): boolean {
    if (origin !== null && !settings.approvedCollabServers().includes(origin)) {
      return false;
    }

    const entry = getOrCreateSession(tabId);
    entry.cspCollabOrigin = origin ?? undefined;

    return true;
  }

  function setTabHasContinuation(tabId: string, has: boolean) {
    const entry = getOrCreateSession(tabId);
    entry.hasContinuation = has;
  }

  function setTabRoom(tabId: string, room: PersistedRoomTab | null) {
    return Effect.gen(function* () {
      const entry = getOrCreateSession(tabId);

      if (room === null) {
        entry.room = undefined;
        persistRecovery(tabId, entry);
        yield* settings.removeOpenRoomTab(tabId);

        return true;
      }

      if (!settings.approvedCollabServers().includes(room.httpOrigin)) {
        return false;
      }

      entry.room = room;
      entry.cspCollabOrigin = room.httpOrigin;
      entry.snapshot = undefined;

      if (entry.nextTabFiles !== undefined) setTabFiles(entry, entry.nextTabFiles);
      persistRecovery(tabId, entry);
      yield* settings.upsertOpenRoomTab(room);

      return true;
    });
  }

  /** Bring back the files of the tab that were not open. */
  function restoreTabFiles(entry: TabDocumentSession, record: RecoveryRecord) {
    setTabFiles(entry, record.files);
    entry.files.restoreBaselines(record.baselines ?? {});
  }

  function seedRoomTab(tabId: string, room: PersistedRoomTab, record?: RecoveryRecord): boolean {
    if (!settings.approvedCollabServers().includes(room.httpOrigin)) return false;
    const entry = getOrCreateSession(tabId);
    entry.room = room;
    entry.cspCollabOrigin = room.httpOrigin;
    entry.snapshot = undefined;

    if (record !== undefined) restoreTabFiles(entry, record);
    persistRecovery(tabId, entry);

    return true;
  }

  function seedRecoveredTab(tabId: string, record: RecoveryRecord) {
    const entry = getOrCreateSession(tabId);
    entry.snapshot = {
      title: record.title,
      path: record.path,
      source: record.source,
      dirty: record.dirty,
      conflict: record.conflict,
    };
    restoreTabFiles(entry, record);
    entry.files.restoreActive(record.path, record.diskBaseline, record.dirty);

    if (record.tabId !== tabId) {
      Effect.runFork(
        recovery.remove(record.tabId).pipe(Effect.catchTag("DiskError", () => Effect.void)),
      );
    }

    persistRecovery(tabId, entry);
  }

  function dispatchToTab(tabId: string, command: typeof DesktopCommand.Type): boolean {
    const entry = sessions.get(tabId);

    if (entry === undefined || entry.socket?.readyState !== WebSocket.OPEN) return false;
    entry.files.dispatch(command);

    return true;
  }

  function isTabConnected(tabId: string): boolean {
    return sessions.get(tabId)?.socket?.readyState === WebSocket.OPEN;
  }

  function openFileInTab(tabId: string, filePath: string) {
    const entry = getOrCreateSession(tabId);

    if (entry.socket?.readyState === WebSocket.OPEN) {
      entry.files.receive(JSON.stringify(DesktopRequest.cases.Open.make({ path: filePath })));
    } else {
      entry.pendingOpen = filePath;
    }
  }

  function disposeTab(tabId: string, disposeOptions?: { readonly preserveRoom?: boolean }) {
    relay.disposeTab(tabId);
    const entry = sessions.get(tabId);

    if (entry === undefined) return;
    sessions.delete(tabId);
    entry.socket?.terminate();
    Effect.runFork(entry.files.close());

    const reopens =
      disposeOptions?.preserveRoom === true &&
      reopensWithFiles(entry) &&
      !otherFilesDirty(entry.tabFiles);

    // Unsaved work that is still here was discarded by the person.
    if (!reopens) {
      Effect.runFork(recovery.remove(tabId).pipe(Effect.catchTag("DiskError", () => Effect.void)));
    }

    if (disposeOptions?.preserveRoom !== true) {
      Effect.runFork(
        settings.removeOpenRoomTab(tabId).pipe(Effect.catchTag("DiskError", () => Effect.void)),
      );
    }
  }

  function holdsWork(entry: TabDocumentSession): boolean {
    return entry.files.dirty() || otherFilesDirty(entry.tabFiles);
  }

  function isTabDirty(tabId: string): boolean {
    const entry = sessions.get(tabId);

    return entry !== undefined && holdsWork(entry);
  }

  function anyDirty(): boolean {
    for (const entry of sessions.values()) {
      if (holdsWork(entry)) return true;
    }

    return false;
  }

  const server = createServer((req, res) => {
    if (req.headers.host !== host) {
      res.writeHead(403).end();

      return;
    }

    if (req.url === "/mcp") return mcp.request(req, res);

    if (req.url === remoteImagePath) return remoteImageHandler(req, res);

    // Any local process can reach this port, and these requests spend, replace or remove a key.
    if (req.url === artworkPath) {
      if (verifyBearerToken(req.headers.authorization, key)) return artworkHandler(req, res);
      res.writeHead(401, { "Cache-Control": "no-store" }).end();

      return;
    }

    if (req.url === figmaTokenPath) return figmaTokenHandler(req, res);

    if (req.url === figmaImagesPath) return figmaImagesHandler(req, res);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    const rootTabId = parseRootTabId(req.url, host);
    const tabCollabOrigin = approvedCollabOriginForTab(rootTabId);
    res.setHeader("Content-Security-Policy", buildDesktopCsp(host, tabCollabOrigin));

    if (req.method !== "GET") {
      res.writeHead(405).end();

      return;
    }

    const rawUrl = req.url ?? "";
    const pathname = rawUrl.split("?")[0] ?? "";

    if (pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(index);

      return;
    }

    if (pathname === "/shell") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(shellHtml);

      return;
    }

    if (pathname === "/shell.js") {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" }).end(shellScript);

      return;
    }

    if (pathname === "/favicon.ico") {
      res.writeHead(204).end();

      return;
    }

    if (pathname.startsWith("/print/")) {
      const token = pathname.slice(7);
      const html = printDocuments.get(token);

      if (html === undefined) {
        res.writeHead(404).end();

        return;
      }

      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      );
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);

      return;
    }

    if (pathname.startsWith("/fonts/"))
      return respondFont(res, activeCatalog.lookup(pathname.slice(7)));
    respond(res, /^\/assets\/[\w.-]+$/.test(pathname) ? join(dist, pathname) : undefined);
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => {
      sockets.delete(socket);
    });
  });

  server.on("upgrade", (req, socket, head) => {
    if (relay.upgradeRelay(req, socket, head)) return;

    if (
      req.headers.host !== host ||
      req.headers.origin !== "http://" + host ||
      req.headers["sec-websocket-protocol"] !== Redacted.value(key)
    ) {
      socket.destroy();

      return;
    }

    if (mcp.upgrade(req, socket, head)) return;

    if (relay.upgradeTab(req, socket, head)) return;

    const tabId = parseDesktopTabId(req.url, host);

    if (tabId === undefined) {
      socket.destroy();

      return;
    }

    const entry = getOrCreateSession(tabId);

    if (entry.socket !== undefined && entry.socket.readyState === WebSocket.OPEN) {
      socket.destroy();

      return;
    }

    ipc.handleUpgrade(req, socket, head, (ws) => {
      entry.socket = ws;
      ws.on("error", () => ws.terminate());
      ws.once("close", () => {
        if (entry.socket === ws) entry.socket = undefined;
      });
      ws.on("message", (data, binary) => {
        if (binary || !Buffer.isBuffer(data)) return ws.terminate();
        const text = data.toString("utf8");
        const parsed = decodeClientRequest(text);

        if (Option.isSome(parsed)) {
          if (DesktopRequest.guards.Files(parsed.value)) {
            const { files } = parsed.value;

            // Until its content is here too, a crash must find the earlier file with its own.
            if (
              entry.snapshot !== undefined &&
              entry.snapshotFile !== undefined &&
              entry.snapshotFile !== files.current.id
            ) {
              entry.nextTabFiles = files;

              return;
            }

            entry.tabFiles = files;
            entry.nextTabFiles = undefined;
            persistRecovery(tabId, entry);

            return;
          }

          if (DesktopRequest.guards.Snapshot(parsed.value)) {
            if (entry.room !== undefined) return;
            const snap = parsed.value;
            entry.snapshot = {
              title: titleFromSource(snap.source),
              path: snap.path,
              source: snap.source,
              dirty: snap.dirty,
              conflict: snap.conflict,
            };

            if (snap.location !== undefined) {
              entry.snapshotFile = snap.location.id;

              if (snap.location.id === entry.nextTabFiles?.current.id) {
                setTabFiles(entry, entry.nextTabFiles);
              }
            }

            // The time of the last edit changes too often to send all files again for it.
            if (snap.location !== undefined && snap.location.id === entry.tabFiles?.current.id) {
              entry.tabFiles = { ...entry.tabFiles, current: snap.location };
            }

            persistRecovery(tabId, entry);
            // Another file of this tab can hold unsaved work while the open one has none.
            options?.onTabDirtyChange?.(tabId, snap.dirty || holdsWork(entry));

            return;
          }

          if (DesktopRequest.guards.Dirty(parsed.value)) {
            options?.onTabDirtyChange?.(tabId, parsed.value.dirty);
          }

          if (DesktopRequest.guards.RefreshFonts(parsed.value)) {
            const refresh = async () => {
              try {
                activeCatalog = await Effect.runPromise(localFonts(options?.localFonts));

                const payload = JSON.stringify(
                  DesktopEvent.cases.Fonts.make({ fonts: activeCatalog.fonts }),
                );

                for (const sessionEntry of sessions.values()) {
                  if (sessionEntry.socket?.readyState === WebSocket.OPEN) {
                    sessionEntry.socket.send(payload);
                  }
                }
              } catch {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(
                    JSON.stringify(DesktopEvent.cases.Fonts.make({ fonts: activeCatalog.fonts })),
                  );
                }
              }
            };

            void refresh();

            return;
          }

          if (DesktopRequest.guards.Detach(parsed.value)) {
            entry.snapshot = undefined;
            persistRecovery(tabId, entry);
            options?.onTabDirtyChange?.(tabId, otherFilesDirty(entry.tabFiles));
          }
        }

        entry.files.receive(text);
      });
      const activeOrigin = approvedCollabOriginForTab(tabId);
      ws.send(
        JSON.stringify(
          DesktopEvent.cases.Ready.make({
            fonts: activeCatalog.fonts,
            recent: settings.current().recent,
            ...(activeOrigin !== undefined && { activeCollabOrigin: activeOrigin.httpOrigin }),
          }),
        ),
      );

      if (thumbnails.problem !== undefined) {
        const { problem } = thumbnails;
        ws.send(JSON.stringify(DesktopEvent.cases.Warning.make({ message: problem })));
      }

      if (portWarning !== undefined) {
        ws.send(JSON.stringify(DesktopEvent.cases.Warning.make({ message: portWarning })));
      }

      const restored = {
        ...(entry.tabFiles !== undefined && {
          files: withKnownCovers(
            entry.tabFiles,
            entry.room === undefined ? (entry.snapshot?.path ?? "") : "",
          ),
        }),
        recent: settings.current().recent,
      };

      if (
        entry.room !== undefined &&
        settings.approvedCollabServers().includes(entry.room.httpOrigin)
      ) {
        ws.send(
          JSON.stringify(
            DesktopEvent.cases.RoomRestored.make({
              room: {
                roomId: entry.room.roomId,
                httpOrigin: entry.room.httpOrigin,
                wsUrl: entry.room.wsUrl,
                title: entry.room.title,
                name: entry.room.name,
                color: entry.room.color,
              },
              ...restored,
            }),
          ),
        );
      } else {
        const queued = entry.pendingOpen;

        // A file that waits to be opened replaces the open one, but the others still come back.
        if (
          entry.tabFiles !== undefined ||
          (entry.snapshot !== undefined && queued === undefined)
        ) {
          const { path, source, dirty, conflict } = entry.snapshot ?? blankSnapshot;

          ws.send(
            JSON.stringify(
              DesktopEvent.cases.Restored.make({ path, source, dirty, conflict, ...restored }),
            ),
          );
          entry.files.recheck();
        }

        if (queued !== undefined) {
          entry.pendingOpen = undefined;
          entry.files.receive(JSON.stringify(DesktopRequest.cases.Open.make({ path: queued })));
        }
      }

      if (entry.hasContinuation) {
        ws.send(JSON.stringify(DesktopEvent.cases.ContinuationReady.make({})));
      }
    });
  });

  return {
    start: Effect.gen(function* () {
      const preferredPort = options?.preferredPort ?? settings.preferredPort();
      const bound = yield* listen(server, preferredPort);
      host = bound.address;

      yield* relay
        .start(bound.port, host)
        .pipe(Effect.mapError((error) => new StartupError({ message: error.message })));

      if (bound.fallbackFrom !== undefined) {
        portWarning =
          "Port " +
          String(bound.fallbackFrom) +
          " is already in use; Draftroom is running on port " +
          String(bound.port) +
          " for this session.";
        process.stderr.write(portWarning + "\n");
      } else if (settings.current().port === undefined) {
        yield* settings.setPort(bound.port).pipe(Effect.catchTag("DiskError", () => Effect.void));
      }

      return {
        url: Redacted.make("http://" + host + "/#" + Redacted.value(key)),
        tabUrl: (tabId: string) =>
          Redacted.make(
            "http://" + host + "/?tab=" + encodeURIComponent(tabId) + "#" + Redacted.value(key),
          ),
        shellUrl: () => Redacted.make("http://" + host + "/shell#" + Redacted.value(key)),
        origin: "http://" + host,
        port: bound.port,
        portWarning,
        bounds: settings.current().bounds,
        recent: () => settings.current().recent,
        onRecentChange: settings.onRecentChange,
        moveBounds: settings.move,
        dispatch: (command: typeof DesktopCommand.Type) => dispatchToTab("default", command),
        dispatchToTab,
        isTabConnected,
        openFileInTab,
        updateTabSnapshot,
        seedRecoveredTab,
        seedRoomTab,
        approvedCollabServers: settings.approvedCollabServers,
        isCollabServerApproved: (origin: CollabHttpOrigin) =>
          settings.approvedCollabServers().includes(origin),
        approveCollabServer,
        removeCollabServer,
        getTabCollabOrigin,
        setTabCollabOrigin,
        setTabHasContinuation,
        setTabRoom,
        openRoomTabs: settings.openRoomTabs,
        scanRecoveries: recovery.scan,
        removeRecoveries: recovery.removeMany,
        flushRecoveries: recovery.flush,
        disposeTab,
        isTabDirty,
        dirty: anyDirty,
        setActiveTab: relay.setActiveTab,
        setRelayCliPath: relay.setCliPath,
        relaySessions: relay.sessions,
        registerPrintDocument: (html: string) => {
          const token = crypto.randomUUID();
          printDocuments.set(token, html);

          return {
            url: "http://" + host + "/print/" + token,
            dispose: () => {
              printDocuments.delete(token);
            },
          };
        },
      };
    }),
    close: () =>
      Effect.gen(function* () {
        yield* relay.close();
        mcp.close();

        for (const client of ipc.clients) client.terminate();
        ipc.close();
        yield* Effect.forEach(Array.from(sessions.values()), (entry) => entry.files.close());
        sessions.clear();
        printDocuments.clear();
        yield* recovery.flush();
        yield* Effect.callback<void>((resume) => {
          server.close(() => resume(Effect.void));
          server.closeAllConnections();

          for (const socket of sockets) socket.destroy();
          sockets.clear();
        });
      }),
  };
}

/** The enclosing scope owns all watchers, MCP sessions and HTTP connections. */
export const startDesktop = Effect.fn("desktop.start")(function* (
  directory: string,
  dist: string,
  options?: DesktopHostOptions,
) {
  const settings = yield* windowState(directory);

  const index = yield* disk("Build the editor with pnpm build before starting Draftroom.", () =>
    bytes(join(dist, "index.html")),
  );

  const html = index
    .toString("utf8")
    .replace("<head>", '<head><meta name="draftroom-desktop" content="1">');

  const fonts = yield* localFonts(options?.localFonts);
  const recovery = createRecoveryStore(directory);
  const thumbnails = yield* thumbnailStore(directory);

  const host = createHost(directory, dist, html, settings, fonts, recovery, thumbnails, options);
  yield* Effect.addFinalizer(host.close);

  return yield* host.start;
});
