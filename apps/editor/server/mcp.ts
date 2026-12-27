import type { Duplex } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Option, Predicate, Redacted, Schema, Struct } from "effect";
import type { Plugin } from "vite";
import { WebSocket, WebSocketServer } from "ws";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  CancelledNotificationSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  Reply,
  toolResult,
  mcpPaths,
  type BridgeCall,
  type SessionMode,
} from "../src/mcp-protocol.ts";
import {
  mcpInstructions,
  mcpPermissions,
  mcpServerInfo,
  sanitizeClientField,
} from "../src/mcp-manifest.ts";
import { staticJsx } from "./static-jsx.ts";

const decodeReply = Schema.decodeUnknownOption(Schema.fromJsonString(Reply));

class Offline extends Schema.TaggedError<Offline, { readonly brand: unique symbol }>()(
  "Offline",
  {},
) {}

/** Agents number their requests from zero, so only the session tells two of them apart. */
function requestKey(session: string, requestId: string | number) {
  return JSON.stringify([session, requestId]);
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
    let deadline: "60 seconds" | "45 seconds" | "10 seconds" = "10 seconds";

    if (call.name === "export") deadline = "60 seconds";
    else if (call.name === "export_combined_pdf") deadline = "45 seconds";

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

      // Interrupted by the agent or the deadline. The tab must stop working on it too.
      return Effect.sync(() => {
        pending.delete(id);

        if (socket.readyState === WebSocket.OPEN)
          socket.send(JSON.stringify({ kind: "cancel", id }));
      });
    }).pipe(Effect.timeout(call.name === "generate_image" ? "150 seconds" : deadline));
  }

  function notifyClient(peer: { readonly name?: string; readonly version?: string }) {
    if (socket.readyState !== WebSocket.OPEN) return;
    const name = sanitizeClientField(peer.name, 120) ?? "MCP client";
    const version = sanitizeClientField(peer.version, 60);
    const client = version === undefined ? { name } : { name, version };
    socket.send(JSON.stringify({ kind: "client", client }));
  }

  const { schema, manifest: available } = mcpPermissions[mode];
  const cancellers = new Map<string, AbortController>();

  return {
    token,
    request,
    notifyClient,
    available,
    /** Make one request reachable for a cancellation that arrives in a separate HTTP request. */
    trackRequest(session: string, requestId: string | number, signal: AbortSignal) {
      const key = requestKey(session, requestId);
      const canceller = new AbortController();
      cancellers.set(key, canceller);

      return {
        signal: AbortSignal.any([signal, canceller.signal]),
        release: () => {
          if (cancellers.get(key) === canceller) cancellers.delete(key);
        },
      };
    },
    cancelRequest(session: string, requestId: string | number) {
      cancellers.get(requestKey(session, requestId))?.abort();
    },
    decode: Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" }),
  };
}

type Tab = ReturnType<typeof connection>;

/** Compile static JSX payloads into HTML before forwarding calls to an editor tab. */
export const prepareMcpCall = Effect.fn("mcp.prepare")(function* (call: typeof BridgeCall.Type) {
  if (call.name === "write_html" && call.arguments.format === "jsx") {
    const { targetNodeId, mode, slot } = call.arguments;
    const html = yield* staticJsx(call.arguments.html);

    return {
      name: call.name,
      arguments: { targetNodeId, mode, html, ...(slot !== undefined && { slot }) },
    } as const;
  }

  if (call.name === "write_jsx") {
    const { targetNodeId, mode, slot } = call.arguments;
    const html = yield* staticJsx(call.arguments.jsx, { allowComponents: true });

    return {
      name: "write_html" as const,
      arguments: { targetNodeId, mode, html, ...(slot !== undefined && { slot }) },
    } as const;
  }

  if (
    call.name === "write_jsx_component" &&
    (call.arguments.jsx !== undefined || call.arguments.format === "jsx")
  ) {
    const source = call.arguments.jsx ?? call.arguments.html;

    if (source === undefined) return call;
    const html = yield* staticJsx(source, { allowComponents: true, allowComponentSlots: true });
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
  const server = new Server(mcpServerInfo, {
    capabilities: { tools: {} },
    instructions: mcpInstructions,
  });

  const known = req.headers["mcp-session-id"];
  const session = Predicate.isString(known) ? known : crypto.randomUUID();

  // Requests share nothing but the token. This label only pairs a cancellation with its request.
  if (session !== known) res.setHeader("mcp-session-id", session);

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...tab.available],
  }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }, extra) => {
    const tracked = tab.trackRequest(session, extra.requestId, extra.signal);

    return Effect.runPromise(
      tab
        .decode({
          name: params.name,
          arguments: params.arguments ?? {},
        })
        .pipe(
          Effect.flatMap(prepareMcpCall),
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
            onSuccess: (reply) =>
              toolResult(reply.isError, reply.data, reply.attachment, reply.attachments),
          }),
          Effect.ensuring(Effect.sync(tracked.release)),
        ),
      { signal: tracked.signal },
    );
  });
  server.setNotificationHandler(CancelledNotificationSchema, ({ params }) => {
    if (params.requestId !== undefined) tab.cancelRequest(session, params.requestId);
  });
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
