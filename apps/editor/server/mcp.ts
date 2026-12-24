import type { Duplex } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Option, Redacted, Schema } from "effect";
import type { Plugin } from "vite";
import { WebSocket, WebSocketServer } from "ws";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ToolSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { Reply, ToolCall, tools } from "../src/mcp-protocol.ts";

const manifest = tools.map(({ name, description, args }) =>
  ToolSchema.parse({
    name,
    description,
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: Schema.toJsonSchemaDocument(args, { onExcessProperty: "error" }).schema,
  }),
);

const decodeReply = Schema.decodeUnknownOption(Schema.fromJsonString(Reply));

const decodeCall = Schema.decodeUnknownEffect(ToolCall, { onExcessProperty: "error" });

class Offline extends Schema.TaggedError<Offline, { readonly brand: unique symbol }>()(
  "Offline",
  {},
) {}

/** Each socket belongs to one enabled tab. Keep no document snapshots on the server. */
function connection(socket: WebSocket) {
  const token = Redacted.make(crypto.randomUUID());
  const pending = new Map<string, (reply: Reply | undefined) => void>();
  socket.on("error", () => socket.terminate());
  socket.on("close", () => {
    for (const complete of pending.values()) complete(undefined);
    pending.clear();
  });
  socket.on("message", (data, binary) => {
    if (binary || !Buffer.isBuffer(data)) return socket.terminate();
    const reply = decodeReply(data.toString("utf8"));

    if (Option.isNone(reply)) return socket.terminate();
    pending.get(reply.value.id)?.(reply.value);
  });
  socket.send(JSON.stringify({ token: Redacted.value(token) }));

  function request(call: ToolCall) {
    return Effect.callback<Reply, Offline>((resume) => {
      if (socket.readyState !== WebSocket.OPEN) {
        resume(Effect.fail(new Offline()));

        return Effect.void;
      }

      const id = crypto.randomUUID();

      function complete(reply: Reply | undefined) {
        pending.delete(id);
        resume(reply === undefined ? Effect.fail(new Offline()) : Effect.succeed(reply));
      }

      pending.set(id, complete);
      socket.send(JSON.stringify({ id, call }), (error) => {
        if (error != null) complete(undefined);
      });

      return Effect.sync(() => {
        pending.delete(id);
      });
    }).pipe(Effect.timeout("10 seconds"));
  }

  return { token, request };
}

type Tab = ReturnType<typeof connection>;

function result(isError: boolean, data: Schema.JsonObject, png?: string) {
  return {
    isError,
    structuredContent: data,
    content:
      png === undefined
        ? [{ type: "text" as const, text: JSON.stringify(data) }]
        : [{ type: "image" as const, mimeType: "image/png", data: png }],
  };
}

// The lower-level SDK server accepts JSON schemas generated from the same Effect codecs as the editor.
function endpoint(tab: Tab, req: IncomingMessage, res: ServerResponse) {
  const server = new Server(
    { name: "draftroom", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: manifest }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) =>
    Effect.runPromise(
      decodeCall({ name: params.name, arguments: params.arguments ?? {} }).pipe(
        Effect.flatMap(tab.request),
        Effect.match({
          onFailure: (error) =>
            result(true, {
              code: Schema.isSchemaError(error) ? "InvalidArguments" : "EditorUnavailable",
            }),
          onSuccess: (reply) => result(reply.isError, reply.data, reply.png),
        }),
      ),
      { signal },
    ),
  );
  const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
  res.once("close", () => {
    void server.close().catch(() => transport.close());
  });

  return server.connect(transport).then(() => transport.handleRequest(req, res));
}

function local(req: IncomingMessage) {
  const peer = req.socket.remoteAddress;
  const host = req.headers.host;

  return (
    (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1") &&
    host !== undefined &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) &&
    (req.headers.origin === undefined || req.headers.origin === "http://" + host)
  );
}

/** Vite development only. Authorize a single tab per bearer token, never the whole workspace. */
export function localMcp(): Plugin {
  return {
    name: "draftroom-mcp",
    apply: "serve",
    configureServer(vite) {
      const http = vite.httpServer;

      if (http === null) return;
      const sockets = new WebSocketServer({ noServer: true });
      const tabs = new Set<Tab>();

      http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        if (req.url !== "/mcp/editor") return;

        if (!local(req) || req.headers.origin === undefined) {
          socket.destroy();

          return;
        }

        sockets.handleUpgrade(req, socket, head, (ws) => {
          const tab = connection(ws);
          tabs.add(tab);
          ws.once("close", () => tabs.delete(tab));
        });
      });
      http.once("close", () => {
        for (const socket of sockets.clients) socket.terminate();
        sockets.close();
      });
      vite.middlewares.use((req, res, next) => {
        if (req.url !== "/mcp") return next();
        res.setHeader("Cache-Control", "no-store");

        if (!local(req)) {
          res.writeHead(403).end();

          return;
        }

        const authorization = Redacted.make(req.headers.authorization ?? "");

        const tab = Array.from(tabs).find(
          ({ token }) => Redacted.value(authorization) === "Bearer " + Redacted.value(token),
        );

        if (tab === undefined) {
          res.writeHead(401, { "WWW-Authenticate": "Bearer" }).end();

          return;
        }

        if (req.method !== "POST") {
          res.writeHead(405, { Allow: "POST" }).end();

          return;
        }

        void endpoint(tab, req, res).catch(() => {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
      });
    },
  };
}
