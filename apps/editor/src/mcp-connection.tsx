import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Effect, Redacted, Schema, Option, Match } from "effect";
import type { LayerId } from "@draftroom/core";
import {
  EditCall,
  FileCall,
  mcpPaths,
  Greeting,
  ServerMessage,
  type ClientInfo,
  type Query,
  type Reply,
} from "./mcp-protocol.ts";
import { formatClientSetup, type McpClientId } from "./mcp-clients.ts";
import { describePages } from "./mcp-search.ts";
import { tokenLists } from "./mcp-bindings.ts";
import { planEdit } from "./mcp-edit.ts";
import { finishWorking, workingAfterEdit } from "./mcp-activity.ts";
import { requestLocalFaces, type FontAccess } from "./mcp-local-fonts.ts";
import { indexFile, layoutsFor } from "./mcp-pages.ts";
import { desktopKey } from "./desktop-access.ts";
import { collab } from "./collab-client.ts";
import { session } from "./session.ts";
import { browserModelContext, registerWebMcp } from "./webmcp.ts";
import { McpControls } from "./mcp-controls.tsx";
import { inspect, type Inspection } from "./mcp-inspect.ts";
import { setCommentThreadStatus } from "./mcp-comments.ts";
import { commentStore } from "./comment-store.ts";
import { presence } from "./presence.ts";

const decodeGreeting = Schema.decodeUnknownOption(Schema.fromJsonString(Greeting));

const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const isEdit = Schema.is(EditCall);

const isFileCall = Schema.is(FileCall);

function copyText(text: string) {
  return Effect.runPromise(
    Effect.isSuccess(
      Effect.tryPromise({
        try: () => navigator.clipboard.writeText(text),
        catch: () => "ClipboardUnavailable" as const,
      }),
    ),
  );
}

class ReadOnly extends Schema.TaggedError<ReadOnly, { readonly brand: unique symbol }>()(
  "ReadOnly",
  {},
) {}

type Permission =
  | { readonly mode: "read-only" | "files"; readonly file: null }
  | { readonly mode: "editing"; readonly file: symbol };

type Connection =
  | { readonly status: "off" | "failed" | "browser-failed" }
  | { readonly status: "browser"; readonly mode: "read-only" | "editing"; readonly file: symbol }
  | (Permission &
      (
        | { readonly status: "connecting" }
        | {
            readonly status: "connected";
            readonly fonts: FontAccess;
            readonly peer: ClientInfo | null;
          }
      ));

export type McpActivity = { readonly file: symbol; readonly boards: ReadonlySet<LayerId> };

type LiveEditor = Omit<Inspection, "stage" | "localFonts"> & {
  file: symbol;
  readOnly?: boolean;
  workingBoards: ReadonlySet<LayerId> | undefined;
  setActivity: Dispatch<SetStateAction<McpActivity | null>>;
  busy: () => boolean;
  removeFromSelection: (removed: ReadonlySet<LayerId>) => void;
  stage: { readonly current: HTMLElement | null };
};

/** A session is bound to the current tab and is never restored from storage. */
export function McpConnection(editor: LiveEditor) {
  const { setActivity } = editor;

  const local =
    (import.meta.env.DEV || desktopKey !== undefined) &&
    location.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

  const isReadOnly = editor.readOnly === true || collab.isReadOnly();
  const [context] = useState(browserModelContext);
  const [connection, setConnection] = useState<Connection>({ status: "off" });
  const access = "file" in connection ? connection.file : null;
  const expired = access !== null && access !== editor.file;
  const blockedByReadOnly = isReadOnly && "mode" in connection && connection.mode !== "read-only";
  const status = expired || blockedByReadOnly ? "off" : connection.status;
  const socketActive = status === "connecting" || status === "connected";
  const browser = !expired && connection.status === "browser" ? connection : null;
  const active = socketActive || browser !== null;
  const mode = active && "mode" in connection ? connection.mode : "read-only";
  const editing = mode === "editing";
  const fonts = connection.status === "connected" ? connection.fonts : null;
  const peer = connection.status === "connected" ? connection.peer : null;
  const credential = useRef<Redacted.Redacted | null>(null);
  const rendered = useRef(editor.sheet);
  const waiting = useRef(new Set<() => void>());

  useLayoutEffect(() => {
    rendered.current = editor.sheet;

    // Inactive page readback mounts another React root after this commit exits.
    for (const notify of waiting.current) queueMicrotask(notify);
    waiting.current.clear();
  }, [editor.sheet]);

  useEffect(() => {
    if (!isReadOnly) return;

    setConnection((current) =>
      "mode" in current && current.mode !== "read-only" ? { status: "off" } : current,
    );
  }, [isReadOnly]);

  const mcpConnected = status === "connected" || status === "browser";
  const mcpAgentName = peer?.name ?? (status === "browser" ? "Browser Agent" : "MCP Agent");

  useEffect(() => {
    if (!mcpConnected) {
      presence.setLocalMcpAgent(null);

      return undefined;
    }

    presence.setLocalMcpAgent({
      name: mcpAgentName,
      pageId: editor.design.activePageId,
      selection: editor.workingBoards === undefined ? [] : [...editor.workingBoards],
    });

    return () => {
      presence.setLocalMcpAgent(null);
    };
  }, [mcpConnected, mcpAgentName, editor.design.activePageId, editor.workingBoards]);

  const answer = useEffectEvent(({ id, call }: typeof Query.Type): Effect.Effect<Reply> => {
    const stage = editor.stage.current;

    if (!active || stage === null || (access !== null && session.get().file !== access))
      return Effect.succeed({ id, isError: true, data: { code: "EditorUnavailable" } });

    if (isFileCall(call) !== (mode === "files"))
      return Effect.succeed({ id, isError: true, data: { code: "AccessDenied" } });

    if (
      ((isEdit(call) && call.name !== "finish_working_on_nodes") ||
        (isFileCall(call) && call.name !== "list_files")) &&
      editor.busy()
    )
      return Effect.succeed({ id, isError: true, data: { code: "EditorBusy" } });

    const action = Effect.gen(function* () {
      if (isFileCall(call)) {
        if (isReadOnly || collab.isReadOnly()) return yield* new ReadOnly();

        return { data: yield* session.manageLibrary(call) };
      }

      if (!isEdit(call)) {
        const localFonts = fonts?.status === "shared" ? fonts.faces : null;
        const read = inspect(call, { ...editor, stage, localFonts });

        // Allow five seconds to deliver a result before the bridge closes the request.
        return yield* call.name === "export_combined_pdf"
          ? read.pipe(Effect.timeout("40 seconds"))
          : read;
      }

      if (!editing || access === null || isReadOnly || collab.isReadOnly()) {
        return yield* new ReadOnly();
      }

      if (call.name === "finish_working_on_nodes") {
        setActivity((current) =>
          current?.file === access
            ? {
                file: access,
                boards: finishWorking(current.boards, editor.design, call.arguments.nodeIds),
              }
            : current,
        );

        return { data: { finished: true } };
      }

      if (call.name === "set_comment_thread_status") {
        return { data: yield* setCommentThreadStatus(commentStore, call.arguments) };
      }

      const batch = yield* planEdit(call, editor.design, stage);
      const propagated = "propagated" in batch && batch.propagated;

      const { sheet: next, design } = yield* session.edit(
        access,
        editor.design,
        batch.design,
        propagated ? { propagated: true } : undefined,
      );

      if (batch.kind !== "pages") {
        setActivity((current) => ({
          file: access,
          boards: workingAfterEdit(
            current?.file === access ? current.boards : new Set(),
            editor.design,
            design,
          ),
        }));
      }

      if (batch.kind === "layers" || batch.kind === "move" || batch.kind === "component") {
        const remaining = new Set(next.layers.map((item) => item.id));
        const missing = editor.selection.difference(remaining);

        if (missing.size > 0) editor.removeFromSelection(missing);
      }

      // A commit can precede React's layout pass. Only measure the exact committed revision.
      if (next !== editor.sheet && rendered.current === editor.sheet)
        yield* Effect.callback<void>((resume) => {
          const notify = () => resume(Effect.void);
          waiting.current.add(notify);

          return Effect.sync(() => {
            waiting.current.delete(notify);
          });
        });

      if (batch.kind === "tokens") return { data: tokenLists(design) };

      if (batch.kind === "pages") {
        const pages = describePages(design);

        return { data: "pageId" in batch ? { pages, pageId: batch.pageId } : { pages } };
      }

      // A readback failure cannot turn a committed edit into a rejected batch.
      const { owners, layers } = indexFile(design);
      const layout = layoutsFor(design, stage);
      const nodes: Schema.JsonObject[] = [];
      let measured = rendered.current === next;

      for (const nodeId of batch.changed) {
        const source = owners.get(nodeId);

        if (source === undefined) continue;

        const result =
          rendered.current === next ? yield* Effect.option(layout(source)) : Option.none();

        const live = Option.getOrUndefined(result);
        const node = live?.scene.byId.get(nodeId) ?? layers.get(nodeId);

        if (node === undefined) continue;

        if (live?.elements.has(nodeId) !== true) measured = false;
        const { name, parent, kind, x, y, width, height, rotation } = node;
        nodes.push({
          id: nodeId,
          pageId: source.id,
          name,
          parent,
          kind,
          geometry: { x, y, width, height, rotation },
        });
      }

      const data = { nodes, removed: [...batch.removed], measured };

      if (batch.kind === "move")
        return { data: { ...data, moves: batch.moves, affectedParents: batch.affectedParents } };

      if (batch.kind === "component")
        return {
          data: {
            ...data,
            componentId: batch.componentId,
            nodeId: batch.nodeId,
            pageId: batch.pageId,
            name: batch.name,
            props: [...batch.props],
            updatedInstances: [...batch.updatedInstances],
          },
        };

      if (batch.kind === "componentLink")
        return {
          data: {
            ...data,
            nodeId: batch.nodeId,
            componentId: batch.componentId,
            link: batch.link,
          },
        };

      return { data };
    });

    return Effect.scoped(action).pipe(
      Effect.match({
        onFailure: (error): Reply => ({
          id,
          isError: true,
          data: Match.value(error).pipe(
            Match.tagsExhaustive({
              MeasurementFailed: () => ({ code: "MeasurementFailed" }),
              SearchScopeNotFound: () => ({ code: "SearchScopeNotFound" }),
              NodeHidden: ({ nodeId }) => ({ code: "NodeHidden", nodeId }),
              NodeNotFound: ({ nodeId }) => ({ code: "NodeNotFound", nodeId }),
              NotAComponent: ({ nodeId }) => ({ code: "NotAComponent", nodeId }),
              ComponentError: ({ reason }) => ({ code: "InvalidComponent", reason }),
              TimeoutError: () => ({ code: "PdfTimeout" }),
              PdfFailure: () => ({ code: "PdfFailed" }),
              InvalidPdfExport: ({ reason }) => ({ code: reason }),
              RasterFailure: ({ reason }) => ({ code: reason }),
              ShaderAssetFailure: ({ reason }) => ({ code: reason }),
              HtmlFailure: () => ({ code: "RenderFailed" }),
              HtmlImportError: ({ reason }) => ({ code: "InvalidHTML", reason }),
              InvalidPageEdit: ({ reason }) => ({ code: "InvalidPageEdit", reason }),
              InvalidEdit: ({ reason }) => ({ code: "InvalidEdit", reason }),
              InvalidStyle: ({ property }) => ({ code: "InvalidStyle", property }),
              SchemaError: () => ({ code: "InvalidEdit" }),
              StaleDocument: () => ({ code: "StaleDocument" }),
              ReadOnly: () => ({ code: "ReadOnly" }),
              LibraryFailure: ({ code }) => ({ code }),
              CommentThreadNotFound: ({ threadId }) => ({
                code: "CommentThreadNotFound",
                threadId,
              }),
              CommentStatusDenied: ({ reason }) => ({
                code: "CommentStatusDenied",
                reason,
              }),
            }),
          ),
        }),
        onSuccess: (result): Reply => ({ id, isError: false, ...result }),
      }),
    );
  });

  useLayoutEffect(() => {
    if (browser === null || context === undefined) return undefined;

    const disconnect = registerWebMcp(context, {
      mode: browser.mode,
      isCurrent: () => session.get().file === browser.file,
      answer: (call) => answer({ id: call.name, call }),
      onFailure: () => setConnection({ status: "browser-failed" }),
    });

    return () => {
      disconnect();

      if (browser.mode === "editing") setActivity(null);
    };
  }, [browser, context, setActivity]);

  useEffect(() => {
    if (!socketActive || !local) return undefined;
    const lifetime = new AbortController();

    const socket = new WebSocket(
      "ws://" + location.host + mcpPaths[mode],
      desktopKey ? Redacted.value(desktopKey) : undefined,
    );

    function close() {
      lifetime.abort();

      if (editing) setActivity(null);
      credential.current = null;
      socket.removeEventListener("message", receive);
      socket.removeEventListener("close", fail);
      socket.close();
    }

    function fail() {
      close();
      setConnection({ status: "failed" });
    }

    function receive(event: MessageEvent<string>) {
      if (credential.current === null) {
        const hello = decodeGreeting(event.data);

        if (Option.isNone(hello)) return fail();
        credential.current = hello.value.token;
        setConnection((current) =>
          current.status === "connecting"
            ? { ...current, status: "connected", fonts: { status: "off" }, peer: null }
            : current,
        );

        return;
      }

      const incoming = decodeServerMessage(event.data);

      if (Option.isNone(incoming)) return fail();

      if ("kind" in incoming.value) {
        const connectedPeer = incoming.value.client;
        setConnection((current) =>
          current.status === "connected" ? { ...current, peer: connectedPeer } : current,
        );

        return;
      }

      Effect.runFork(
        answer(incoming.value).pipe(
          Effect.tap((reply) =>
            Effect.sync(() => {
              if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(reply));
            }),
          ),
        ),
        { signal: lifetime.signal },
      );
    }

    socket.addEventListener("close", fail);
    socket.addEventListener("message", receive);

    return close;
  }, [socketActive, local, editing, mode, setActivity]);

  async function shareFonts(allow: boolean) {
    if (connection.status !== "connected") return;

    if (!allow) {
      setConnection({ ...connection, fonts: { status: "off" } });

      return;
    }

    const pending = { ...connection, fonts: { status: "requesting" } } as const;
    setConnection(pending);

    const result = await Effect.runPromise(
      requestLocalFaces.pipe(
        Effect.match({
          onFailure: (): FontAccess => ({ status: "unavailable" }),
          onSuccess: (faces): FontAccess => ({ status: "shared", faces }),
        }),
      ),
    );

    // Permission may resolve after a disconnect or after a different token was issued.
    setConnection((current) => (current === pending ? { ...current, fonts: result } : current));
  }

  const endpoint = location.origin + "/mcp";

  function copyToken() {
    const token = credential.current;

    if (token === null) return Promise.resolve(false);

    return copyText(Redacted.value(token));
  }

  function copySetup(client: McpClientId) {
    const token = credential.current;

    if (token === null) return Promise.resolve(false);

    return copyText(formatClientSetup(client, endpoint, token));
  }

  if (!local && context === undefined) return null;

  return (
    <McpControls
      local={local}
      readOnly={isReadOnly}
      browserAvailable={context !== undefined}
      enableBrowser={(next) =>
        setConnection({
          status: "browser",
          mode: isReadOnly ? "read-only" : next,
          file: editor.file,
        })
      }
      fontAccess={fonts?.status ?? "off"}
      shareFonts={shareFonts}
      peer={peer}
      status={status}
      copyToken={copyToken}
      copySetup={copySetup}
      endpoint={endpoint}
      mode={mode}
      enable={(next) => {
        const effectiveMode = isReadOnly ? "read-only" : next;

        setConnection(
          effectiveMode === "editing"
            ? { status: "connecting", mode: effectiveMode, file: editor.file }
            : { status: "connecting", mode: effectiveMode, file: null },
        );
      }}
      disable={() => setConnection({ status: "off" })}
    />
  );
}
