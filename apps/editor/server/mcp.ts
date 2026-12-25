import type { Duplex } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Option, Predicate, Redacted, Schema, Struct } from "effect";
import type { Plugin } from "vite";
import { WebSocket, WebSocketServer } from "ws";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ToolSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  Reply,
  toolResult,
  ReadCall,
  ToolCall,
  editTools,
  tools,
  FileCall,
  fileTools,
  mcpPaths,
  type BridgeCall,
  type SessionMode,
} from "../src/mcp-protocol.ts";
import { staticJsx } from "./static-jsx.ts";

function describe(
  {
    name,
    description,
    args,
  }: (typeof tools)[number] | (typeof editTools)[number] | (typeof fileTools)[number],
  readOnlyHint: boolean,
) {
  return ToolSchema.parse({
    name,
    description,
    annotations: { readOnlyHint, openWorldHint: false },
    inputSchema: Schema.toJsonSchemaDocument(args, { onExcessProperty: "error" }).schema,
  });
}

const manifest = tools.map((entry) => describe(entry, true));

const writable = [...manifest, ...editTools.map((entry) => describe(entry, false))];

const decodeReply = Schema.decodeUnknownOption(Schema.fromJsonString(Reply));

const permissions = {
  "read-only": { manifest, schema: ReadCall },
  editing: { manifest: writable, schema: ToolCall },
  files: {
    manifest: fileTools.map((entry) => describe(entry, entry.name === "list_files")),
    schema: FileCall,
  },
} satisfies Record<SessionMode, { manifest: readonly unknown[]; schema: Schema.Constraint }>;

class Offline extends Schema.TaggedError<Offline, { readonly brand: unique symbol }>()(
  "Offline",
  {},
) {}

function sanitizeField(value: string | undefined, max: number): string | undefined {
  if (value === undefined) return undefined;

  const cleaned = Array.from(value, (char) => {
    const code = char.codePointAt(0) ?? 0;

    return code < 32 || code === 127 ? " " : char;
  })
    .join("")
    .trim()
    .slice(0, max);

  return cleaned.length > 0 ? cleaned : undefined;
}

/** Each socket belongs to one enabled tab. Keep no document snapshots on the server. */
function connection(socket: WebSocket, mode: SessionMode) {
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

  function request(call: typeof BridgeCall.Type) {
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
    }).pipe(Effect.timeout(call.name === "export_combined_pdf" ? "45 seconds" : "10 seconds"));
  }

  function notifyClient(peer: { readonly name?: string; readonly version?: string }) {
    if (socket.readyState !== WebSocket.OPEN) return;
    const name = sanitizeField(peer.name, 120) ?? "MCP client";
    const version = sanitizeField(peer.version, 60);
    const client = version === undefined ? { name } : { name, version };
    socket.send(JSON.stringify({ kind: "client", client }));
  }

  const { schema, manifest: available } = permissions[mode];

  return {
    token,
    request,
    notifyClient,
    available,
    decode: Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" }),
  };
}

type Tab = ReturnType<typeof connection>;

const prepare = Effect.fn("mcp.prepare")(function* (call: typeof BridgeCall.Type) {
  if (call.name === "write_html" && call.arguments.format === "jsx") {
    const { targetNodeId, mode } = call.arguments;
    const html = yield* staticJsx(call.arguments.html);

    return { name: call.name, arguments: { targetNodeId, mode, html } } as const;
  }

  if (
    call.name === "write_jsx_component" &&
    (call.arguments.jsx !== undefined || call.arguments.format === "jsx")
  ) {
    const source = call.arguments.jsx ?? call.arguments.html;

    if (source === undefined) return call;
    const html = yield* staticJsx(source);
    const { jsx: _jsx, format: _format, ...rest } = call.arguments;

    return {
      name: call.name,
      arguments: { ...rest, html, format: "html" as const },
    } as const;
  }

  return call;
});

// The lower-level SDK server accepts JSON schemas generated from the same Effect codecs as the editor.
async function endpoint(tab: Tab, req: IncomingMessage, res: ServerResponse) {
  const server = new Server(
    { name: "draftroom", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tab.available,
  }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) =>
    Effect.runPromise(
      tab
        .decode({
          name: params.name,
          arguments: params.arguments ?? {},
        })
        .pipe(
          Effect.flatMap(prepare),
          Effect.flatMap(tab.request),
          Effect.match({
            onFailure: (error) => {
              if (Schema.isSchemaError(error))
                return toolResult(true, { code: "InvalidArguments" });

              if (Predicate.isTagged(error, "InvalidJSX"))
                return toolResult(true, { code: "InvalidJSX", reason: error.reason });

              if (
                tab.available.some(
                  (tool) => tool.name === params.name && tool.annotations?.readOnlyHint === false,
                )
              )
                return toolResult(true, {
                  code: "OutcomeUnknown",
                  message: "Check the document before repeating this edit.",
                });

              return toolResult(true, { code: "EditorUnavailable" });
            },
            onSuccess: (reply) => toolResult(reply.isError, reply.data, reply.attachment),
          }),
        ),
      { signal },
    ),
  );
  const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
  res.once("close", () => {
    void server.close().catch(() => transport.close());
  });

  await server.connect(transport);
  await transport.handleRequest(req, res);
  const peer = server.getClientVersion();

  if (peer !== undefined) tab.notifyClient(peer);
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

type McpBridge = {
  upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean;
  request: (req: IncomingMessage, res: ServerResponse) => void;
  close: () => void;
};

/** One listener owns its peers and revokes all capabilities on close. */
export function createMcpBridge(): McpBridge {
  const sockets = new WebSocketServer({ noServer: true });
  const tabs = new Set<Tab>();

  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const mode = Struct.keys(mcpPaths).find((key) => mcpPaths[key] === req.url);

    if (mode === undefined) return false;

    if (!local(req) || req.headers.origin === undefined) {
      socket.destroy();

      return true;
    }

    sockets.handleUpgrade(req, socket, head, (ws) => {
      const tab = connection(ws, mode);
      tabs.add(tab);
      ws.once("close", () => tabs.delete(tab));
    });

    return true;
  }

  function close() {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
  }

  function request(req: IncomingMessage, res: ServerResponse) {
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
  }

  return { upgrade, request, close };
}

/** Serve the same opt-in protocol in the local Vite editor. */
export function localMcp(): Plugin {
  return {
    name: "draftroom-mcp",
    apply: "serve",
    configureServer(vite) {
      const http = vite.httpServer;

      if (http === null) return;
      const bridge = createMcpBridge();
      http.on("upgrade", bridge.upgrade);
      http.once("close", bridge.close);
      vite.middlewares.use((req, res, next) => {
        if (req.url !== "/mcp") return next();
        bridge.request(req, res);
      });
    },
  };
}
