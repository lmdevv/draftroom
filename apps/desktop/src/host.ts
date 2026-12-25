import { createServer, type ServerResponse, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { extname, join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { Effect, Redacted, Schema, Predicate } from "effect";
import { createMcpBridge } from "@draftroom/editor/server/mcp";
import {
  DesktopEvent,
  DesktopRequest,
  type DesktopCommand,
} from "@draftroom/editor/desktop-protocol";
import { bytes } from "./disk.ts";
import { disk, windowState } from "./window-state.ts";
import { documents } from "./documents.ts";
import { localFonts } from "./local-fonts.ts";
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

type TabDocumentSession = {
  readonly files: ReturnType<typeof documents>;
  socket: WebSocket | undefined;
  pendingOpen: string | undefined;
};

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

function listen(server: Server) {
  return Effect.callback<string, StartupError>((resume) => {
    const fail = () =>
      resume(
        Effect.fail(
          new StartupError({ message: "Could not start the loopback desktop listener." }),
        ),
      );

    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (address === null || Predicate.isString(address)) return fail();
      server.off("error", fail);
      resume(Effect.succeed("127.0.0.1:" + String(address.port)));
    });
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

function createHost(
  dist: string,
  index: string,
  settings: Effect.Success<ReturnType<typeof windowState>>,
  catalog: Effect.Success<ReturnType<typeof localFonts>>,
) {
  const key = Redacted.make(crypto.randomUUID());
  const mcp = createMcpBridge();
  const ipc = new WebSocketServer({ noServer: true });
  const sessions = new Map<string, TabDocumentSession>();
  const sockets = new Set<Duplex>();
  const printDocuments = new Map<string, string>();
  let host = "";

  function getOrCreateSession(tabId: string): TabDocumentSession {
    const existing = sessions.get(tabId);

    if (existing !== undefined) return existing;

    const entry: TabDocumentSession = {
      files: documents(settings, (message) => {
        if (entry.socket?.readyState === WebSocket.OPEN) entry.socket.send(JSON.stringify(message));
      }),
      socket: undefined,
      pendingOpen: undefined,
    };

    sessions.set(tabId, entry);

    return entry;
  }

  function dispatchToTab(tabId: string, command: typeof DesktopCommand.Type) {
    const entry = sessions.get(tabId);
    entry?.files.dispatch(command);
  }

  function openFileInTab(tabId: string, filePath: string) {
    const entry = getOrCreateSession(tabId);

    if (entry.socket?.readyState === WebSocket.OPEN) {
      entry.files.receive(JSON.stringify(DesktopRequest.cases.Open.make({ path: filePath })));
    } else {
      entry.pendingOpen = filePath;
    }
  }

  function disposeTab(tabId: string) {
    const entry = sessions.get(tabId);

    if (entry === undefined) return;
    sessions.delete(tabId);
    entry.socket?.terminate();
    Effect.runFork(entry.files.close());
  }

  function isTabDirty(tabId: string): boolean {
    return sessions.get(tabId)?.files.dirty() ?? false;
  }

  function anyDirty(): boolean {
    for (const entry of sessions.values()) {
      if (entry.files.dirty()) return true;
    }

    return false;
  }

  const server = createServer((req, res) => {
    if (req.headers.host !== host) {
      res.writeHead(403).end();

      return;
    }

    if (req.url === "/mcp") return mcp.request(req, res);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' blob: data: ws://" +
        host +
        "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );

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

    if (pathname.startsWith("/fonts/")) return respond(res, catalog.lookup(pathname.slice(7)));
    respond(res, /^\/assets\/[\w.-]+$/.test(pathname) ? join(dist, pathname) : undefined);
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => {
      sockets.delete(socket);
    });
  });

  server.on("upgrade", (req, socket, head) => {
    if (
      req.headers.host !== host ||
      req.headers.origin !== "http://" + host ||
      req.headers["sec-websocket-protocol"] !== Redacted.value(key)
    ) {
      socket.destroy();

      return;
    }

    if (mcp.upgrade(req, socket, head)) return;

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
        entry.files.receive(data.toString("utf8"));
      });
      ws.send(
        JSON.stringify(
          DesktopEvent.cases.Ready.make({
            fonts: catalog.fonts,
            recent: settings.current().recent,
          }),
        ),
      );

      if (entry.pendingOpen !== undefined) {
        const queued = entry.pendingOpen;
        entry.pendingOpen = undefined;
        entry.files.receive(JSON.stringify(DesktopRequest.cases.Open.make({ path: queued })));
      }
    });
  });

  return {
    start: listen(server).pipe(
      Effect.map((address) => {
        host = address;

        return {
          url: Redacted.make("http://" + host + "/#" + Redacted.value(key)),
          tabUrl: (tabId: string) =>
            Redacted.make(
              "http://" + host + "/?tab=" + encodeURIComponent(tabId) + "#" + Redacted.value(key),
            ),
          shellUrl: () => Redacted.make("http://" + host + "/shell#" + Redacted.value(key)),
          origin: "http://" + host,
          bounds: settings.current().bounds,
          recent: () => settings.current().recent,
          onRecentChange: settings.onRecentChange,
          moveBounds: settings.move,
          dispatch: (command: typeof DesktopCommand.Type) => dispatchToTab("default", command),
          dispatchToTab,
          openFileInTab,
          disposeTab,
          isTabDirty,
          dirty: anyDirty,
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
    ),
    close: () =>
      Effect.gen(function* () {
        mcp.close();

        for (const client of ipc.clients) client.terminate();
        ipc.close();
        yield* Effect.forEach(Array.from(sessions.values()), (entry) => entry.files.close());
        sessions.clear();
        printDocuments.clear();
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
export const startDesktop = Effect.fn("desktop.start")(function* (directory: string, dist: string) {
  const settings = yield* windowState(directory);

  const index = yield* disk("Build the editor with pnpm build before starting Draftroom.", () =>
    bytes(join(dist, "index.html")),
  );

  const html = index
    .toString("utf8")
    .replace("<head>", '<head><meta name="draftroom-desktop" content="1">');

  const fonts = yield* localFonts();
  const host = createHost(dist, html, settings, fonts);
  yield* Effect.addFinalizer(host.close);

  return yield* host.start;
});
