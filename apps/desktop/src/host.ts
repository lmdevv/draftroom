import { createServer, type ServerResponse, type Server } from "node:http";
import { extname, join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { Effect, Redacted, Schema, Predicate } from "effect";
import { createMcpBridge } from "@draftroom/editor/server/mcp";
import { DesktopEvent } from "@draftroom/editor/desktop-protocol";
import { bytes } from "./disk.ts";
import { disk, windowState } from "./window-state.ts";
import { documents } from "./documents.ts";
import { localFonts } from "./local-fonts.ts";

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

function createHost(
  dist: string,
  index: string,
  settings: Effect.Success<ReturnType<typeof windowState>>,
  catalog: Effect.Success<ReturnType<typeof localFonts>>,
) {
  const key = Redacted.make(crypto.randomUUID());
  const mcp = createMcpBridge();
  const ipc = new WebSocketServer({ noServer: true });
  let host = "";
  let editor: WebSocket | undefined;

  const files = documents(settings, (message) => {
    if (editor?.readyState === WebSocket.OPEN) editor.send(JSON.stringify(message));
  });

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

    const url = req.url ?? "";

    if (url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(index);

      return;
    }

    if (url === "/favicon.ico") {
      res.writeHead(204).end();

      return;
    }

    if (url.startsWith("/fonts/")) return respond(res, catalog.lookup(url.slice(7)));
    respond(res, /^\/assets\/[\w.-]+$/.test(url) ? join(dist, url) : undefined);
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

    if (req.url !== "/desktop" || editor !== undefined) {
      socket.destroy();

      return;
    }

    ipc.handleUpgrade(req, socket, head, (ws) => {
      editor = ws;
      ws.on("error", () => ws.terminate());
      ws.once("close", () => {
        editor = undefined;
      });
      ws.on("message", (data, binary) => {
        if (binary || !Buffer.isBuffer(data)) return ws.terminate();
        files.receive(data.toString("utf8"));
      });
      ws.send(
        JSON.stringify(
          DesktopEvent.cases.Ready.make({
            fonts: catalog.fonts,
            recent: settings.current().recent,
          }),
        ),
      );
    });
  });

  return {
    start: listen(server).pipe(
      Effect.map((address) => {
        host = address;

        return {
          url: Redacted.make("http://" + host + "/#" + Redacted.value(key)),
          origin: "http://" + host,
          bounds: settings.current().bounds,
          moveBounds: settings.move,
          dispatch: files.dispatch,
          dirty: files.dirty,
        };
      }),
    ),
    close: () =>
      Effect.gen(function* () {
        mcp.close();

        for (const client of ipc.clients) client.terminate();
        ipc.close();
        yield* files.close();
        yield* Effect.callback<void>((resume) => {
          server.close(() => resume(Effect.void));
          server.closeAllConnections();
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
