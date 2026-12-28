import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Effect, Redacted, Schema, Option, Match, Predicate } from "effect";
import {
  InvalidPageEdit,
  findLostEdit,
  lostEditReason,
  settleEdit,
  type LayerId,
} from "@draftroom/core";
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
import { planEdit, requestPaidArtwork } from "./mcp-edit.ts";
import { finishWorking, workingAfterEdit } from "./mcp-activity.ts";
import { requestLocalFaces, type FontAccess } from "./mcp-local-fonts.ts";
import { indexFile, layoutsFor, reject } from "./mcp-pages.ts";
import { desktopKey } from "./desktop-access.ts";
import { collab } from "./collab-client.ts";
import { session } from "./session.ts";
import { createCallRunner } from "./mcp-calls.ts";
import { browserModelContext, registerWebMcp } from "./webmcp.ts";
import { McpControls } from "./mcp-controls.tsx";
import type { RelayPanelState } from "./mcp-relay-panel.tsx";
import {
  RelayTabClientMessage,
  RelayTabHostMessage,
  type RelayControlAction,
  type RelaySessionSummary,
  type RelayTrustedClient,
} from "./mcp-relay-protocol.ts";
import { inspect, type Inspection } from "./mcp-inspect.ts";
import { setCommentThreadStatus } from "./mcp-comments.ts";
import { commentStore } from "./comment-store.ts";
import { presence } from "./presence.ts";

const decodeGreeting = Schema.decodeUnknownOption(Schema.fromJsonString(Greeting));

const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const decodeRelayHostMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(RelayTabHostMessage),
  { onExcessProperty: "error" },
);

const fileTokens = new WeakMap<symbol, string>();

function tokenForFile(file: symbol): string {
  const existing = fileTokens.get(file);

  if (existing !== undefined) return existing;
  const created = crypto.randomUUID();
  fileTokens.set(file, created);

  return created;
}

function currentDesktopTabId(): string {
  const id = new URLSearchParams(location.search).get("tab");

  return id !== null && id.length > 0 ? id : "default";
}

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
  const grantLifetime = useRef(0);
  useLayoutEffect(
    () => () => {
      grantLifetime.current++;
    },
    [editor.file, isReadOnly],
  );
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
  const relaySocket = useRef<WebSocket | null>(null);
  const rendered = useRef(editor.sheet);
  const waiting = useRef(new Set<() => void>());
  const [relayCliPath, setRelayCliPath] = useState("");
  const [relaySessions, setRelaySessions] = useState<readonly RelaySessionSummary[]>([]);
  const [relayTrusted, setRelayTrusted] = useState<readonly RelayTrustedClient[]>([]);

  const currentTabId = currentDesktopTabId();
  const currentFileToken = tokenForFile(editor.file);
  const currentFileName = editor.design.name.trim().length > 0 ? editor.design.name : "Untitled";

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

  const activeRelayAgent = relaySessions.find(
    (entry) => entry.mode === "editing" || entry.mode === "read-only",
  );

  const mcpConnected =
    status === "connected" || status === "browser" || activeRelayAgent !== undefined;

  const mcpAgentName =
    peer?.name ??
    (status === "browser"
      ? "Browser Agent"
      : activeRelayAgent !== undefined
        ? activeRelayAgent.client.name
        : "MCP Agent");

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

  const executeCall = useEffectEvent(
    (
      { id, call }: typeof Query.Type,
      grant: { readonly mode: "read-only" | "editing" | "files"; readonly file: symbol | null },
    ): Effect.Effect<Reply> => {
      const stage = editor.stage.current;

      if (stage === null || (grant.file !== null && session.get().file !== grant.file))
        return Effect.succeed({ id, isError: true, data: { code: "EditorUnavailable" } });

      if (isFileCall(call) !== (grant.mode === "files"))
        return Effect.succeed({ id, isError: true, data: { code: "AccessDenied" } });

      if (
        ((isEdit(call) && call.name !== "finish_working_on_nodes") ||
          (isFileCall(call) && call.name !== "list_files" && call.name !== "list_resources")) &&
        editor.busy()
      )
        return Effect.succeed({ id, isError: true, data: { code: "EditorBusy" } });

      const grantEditing = grant.mode === "editing";
      const grantFile = grant.file;

      const action = Effect.gen(function* () {
        if (isFileCall(call)) {
          if (isReadOnly || collab.isReadOnly()) return yield* new ReadOnly();

          return { data: yield* session.manageLibrary(call) };
        }

        if (!isEdit(call)) {
          const localFonts = fonts?.status === "shared" ? fonts.faces : null;
          const read = inspect(call, { ...editor, stage, localFonts });

          // Allow five seconds to deliver a result before the bridge closes the request.
          if (call.name === "export") return yield* read.pipe(Effect.timeout("55 seconds"));

          if (call.name === "export_combined_pdf")
            return yield* read.pipe(Effect.timeout("40 seconds"));

          return yield* read;
        }

        if (!grantEditing || grantFile === null || isReadOnly || collab.isReadOnly()) {
          return yield* new ReadOnly();
        }

        if (call.name === "finish_working_on_nodes") {
          setActivity((current) =>
            current?.file === grantFile
              ? {
                  file: grantFile,
                  boards: finishWorking(current.boards, editor.design, call.arguments.nodeIds),
                }
              : current,
          );

          return { data: { finished: true } };
        }

        if (call.name === "set_comment_thread_status") {
          return { data: yield* setCommentThreadStatus(commentStore, call.arguments) };
        }

        if (call.name === "switch_page") {
          const before = session.get();

          if (before.file !== grantFile) return yield* new ReadOnly();
          const target = before.design.pages.find((page) => page.id === call.arguments.pageId);

          if (target === undefined) {
            return yield* new InvalidPageEdit({ reason: "Unknown page" });
          }

          const switched = before.design.activePageId !== target.id;

          if (switched) {
            session.pageCommand({ kind: "select", id: target.id });
            const after = session.get();

            if (after.sheet !== before.sheet && rendered.current === before.sheet) {
              yield* Effect.callback<void>((resume) => {
                const notify = () => resume(Effect.void);
                waiting.current.add(notify);

                return Effect.sync(() => {
                  waiting.current.delete(notify);
                });
              });
            }
          }

          return {
            data: {
              pageId: target.id,
              name: target.name,
              switched,
              pages: describePages(session.get().design),
            },
          };
        }

        const lifetime = grantLifetime.current;
        const paid = yield* requestPaidArtwork(call, editor.design, stage);

        const plan = Effect.gen(function* () {
          // Paid artwork can take minutes. Plan on the file as it is now, not as it was before.
          const before = paid === undefined ? editor : session.get();
          const batch = yield* planEdit(call, before.design, stage, paid);

          if (grantLifetime.current !== lifetime || collab.isReadOnly())
            return yield* new ReadOnly();
          const propagated = "propagated" in batch && batch.propagated;

          if (batch.kind === "layers" || batch.kind === "move" || batch.kind === "duplicate") {
            const settled = settleEdit(before.design, batch.design, false);

            if (findLostEdit(before.design, batch.design, settled, batch) !== undefined)
              return yield* reject(lostEditReason);
          }

          const { sheet: next, design } = yield* session.edit(
            grantFile,
            before.design,
            batch.design,
            propagated ? { propagated: true } : undefined,
          );

          return { before, batch, next, design };
        });

        // Another edit can land while this one waits for its turn. Paid artwork is then planned again.
        const { before, batch, next, design } = yield* paid === undefined
          ? plan
          : Effect.retry(plan, {
              while: (error) =>
                Predicate.isTagged(error, "StaleDocument") && session.get().file === grantFile,
            });

        if (batch.kind !== "pages") {
          setActivity((current) => ({
            file: grantFile,
            boards: workingAfterEdit(
              current?.file === grantFile ? current.boards : new Set(),
              before.design,
              design,
            ),
          }));
        }

        if (
          batch.kind === "layers" ||
          batch.kind === "move" ||
          batch.kind === "component" ||
          batch.kind === "duplicate"
        ) {
          const remaining = new Set(next.layers.map((item) => item.id));
          const missing = editor.selection.difference(remaining);

          if (missing.size > 0) editor.removeFromSelection(missing);
        }

        // A commit can precede React's layout pass. Only measure the exact committed revision.
        if (next !== before.sheet && rendered.current === before.sheet)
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

        const data = {
          nodes,
          removed: [...batch.removed],
          measured,
          ...("note" in batch && Predicate.isString(batch.note) && { note: batch.note }),
        };

        if (batch.kind === "move")
          return { data: { ...data, moves: batch.moves, affectedParents: batch.affectedParents } };

        if (batch.kind === "duplicate") return { data: { ...data, duplicates: batch.duplicates } };

        if (batch.kind === "component")
          return {
            data: {
              ...data,
              componentId: batch.componentId,
              nodeId: batch.nodeId,
              pageId: batch.pageId,
              name: batch.name,
              props: [...batch.props],
              slots: [...batch.slots],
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
                NoImageFill: ({ nodeId, reason }) => ({ code: "NoImageFill", nodeId, reason }),
                NotAComponent: ({ nodeId }) => ({ code: "NotAComponent", nodeId }),
                ComponentError: ({ reason }) => ({ code: "InvalidComponent", reason }),
                TimeoutError: () => ({
                  code: call.name === "export" ? "ExportTimeout" : "PdfTimeout",
                }),
                PdfFailure: () => ({ code: "PdfFailed" }),
                VectorFailure: () => ({ code: "ExportFailed", reason: "SvgFailed" }),
                VideoExportFailure: ({ reason, detail }) => ({
                  code: reason,
                  ...(detail !== undefined && { message: detail }),
                }),
                McpExportError: ({ code, message, format, maxBytes, actualBytes }) => ({
                  code,
                  message,
                  ...(format !== undefined && { format }),
                  ...(maxBytes !== undefined && { maxBytes }),
                  ...(actualBytes !== undefined && { actualBytes }),
                }),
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
    },
  );

  const answer = useEffectEvent((query: typeof Query.Type): Effect.Effect<Reply> => {
    if (!active)
      return Effect.succeed({ id: query.id, isError: true, data: { code: "EditorUnavailable" } });

    return executeCall(query, { mode, file: access });
  });

  const answerRelay = useEffectEvent(
    (
      incoming: Extract<RelayTabHostMessage, { readonly _tag: "RelayCall" }>,
    ): Effect.Effect<Reply> => {
      if (incoming.mode === "editing") {
        if (incoming.expectedFileToken !== tokenForFile(editor.file)) {
          return Effect.succeed({
            id: incoming.id,
            isError: true,
            data: { code: "ReadOnly" },
          });
        }

        return executeCall(
          { id: incoming.id, call: incoming.call },
          { mode: "editing", file: editor.file },
        );
      }

      return executeCall(
        { id: incoming.id, call: incoming.call },
        { mode: "read-only", file: null },
      );
    },
  );

  const announceRelayFile = useEffectEvent((ws: WebSocket) => {
    ws.send(
      JSON.stringify(
        RelayTabClientMessage.cases.FileReady.make({
          fileToken: tokenForFile(editor.file),
          fileName: editor.design.name.trim().length > 0 ? editor.design.name : "Untitled",
        }),
      ),
    );
  });

  useEffect(() => {
    if (desktopKey === undefined || !local) return undefined;
    const lifetime = new AbortController();
    const calls = createCallRunner(lifetime.signal);

    const ws = new WebSocket(
      "ws://" + location.host + "/mcp/relay-tab?tab=" + encodeURIComponent(currentTabId),
      Redacted.value(desktopKey),
    );

    relaySocket.current = ws;

    function onOpen() {
      announceRelayFile(ws);
    }

    function onMessage(event: MessageEvent<string>) {
      const decoded = decodeRelayHostMessage(event.data);

      if (Option.isNone(decoded)) return;

      RelayTabHostMessage.match(decoded.value, {
        RelayState: (state) => {
          setRelayCliPath(state.cliPath);
          setRelaySessions(state.sessions);
          setRelayTrusted(state.trustedClients);
        },
        RelayCancel: ({ id }) => calls.cancel(id),
        RelayCall: (incoming) => {
          calls.run(
            incoming,
            answerRelay(incoming).pipe(
              Effect.tap((reply) =>
                Effect.sync(() => {
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(
                      JSON.stringify(
                        RelayTabClientMessage.cases.RelayReply.make({
                          id: incoming.id,
                          reply,
                        }),
                      ),
                    );
                  }
                }),
              ),
            ),
          );
        },
      });
    }

    ws.addEventListener("open", onOpen);
    ws.addEventListener("message", onMessage);

    return () => {
      lifetime.abort();
      ws.removeEventListener("open", onOpen);
      ws.removeEventListener("message", onMessage);

      if (relaySocket.current === ws) relaySocket.current = null;
      ws.close();
    };
  }, [local, currentTabId]);

  useEffect(() => {
    const ws = relaySocket.current;

    if (ws === null || ws.readyState !== WebSocket.OPEN) return;

    ws.send(
      JSON.stringify(
        RelayTabClientMessage.cases.FileReady.make({
          fileToken: currentFileToken,
          fileName: currentFileName,
        }),
      ),
    );
  }, [currentFileToken, currentFileName]);

  function sendRelayAction(action: RelayControlAction) {
    const ws = relaySocket.current;

    if (ws === null || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(RelayTabClientMessage.cases.RelayAction.make({ action })));
  }

  const relayPanel: RelayPanelState | undefined =
    desktopKey !== undefined && local
      ? {
          cliPath: relayCliPath,
          currentTabId,
          currentFileToken,
          currentFileName,
          sessions: relaySessions,
          trustedClients: relayTrusted,
        }
      : undefined;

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
    const calls = createCallRunner(lifetime.signal);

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
        if (incoming.value.kind === "cancel") return calls.cancel(incoming.value.id);
        const connectedPeer = incoming.value.client;
        setConnection((current) =>
          current.status === "connected" ? { ...current, peer: connectedPeer } : current,
        );

        return;
      }

      calls.run(
        incoming.value,
        answer(incoming.value).pipe(
          Effect.tap((reply) =>
            Effect.sync(() => {
              if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(reply));
            }),
          ),
        ),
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
      copyText={copyText}
      relay={relayPanel}
      onRelayAction={sendRelayAction}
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
