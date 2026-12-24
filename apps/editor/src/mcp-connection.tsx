import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Effect, Redacted, Schema, Option, Match } from "effect";
import type { LayerId } from "@draftroom/core";
import { EditCall, Greeting, Query, type Reply } from "./mcp-protocol.ts";
import { describePages } from "./mcp-search.ts";
import { planEdit } from "./mcp-edit.ts";
import { indexScene } from "./geometry.ts";
import { session } from "./session.ts";
import { McpControls } from "./mcp-controls.tsx";
import { inspect, type Inspection } from "./mcp-inspect.ts";

const decodeGreeting = Schema.decodeUnknownOption(Schema.fromJsonString(Greeting));

const decodeQuery = Schema.decodeUnknownOption(Schema.fromJsonString(Query), {
  onExcessProperty: "error",
});

const isEdit = Schema.is(EditCall);

class ReadOnly extends Schema.TaggedError<ReadOnly, { readonly brand: unique symbol }>()(
  "ReadOnly",
  {},
) {}

type Connection =
  | { readonly status: "off" | "failed"; readonly file: null }
  | { readonly status: "connecting" | "connected"; readonly file: symbol | null };

type LiveEditor = Omit<Inspection, "stage"> & {
  file: symbol;
  busy: () => boolean;
  removeFromSelection: (removed: ReadonlySet<LayerId>) => void;
  stage: { readonly current: HTMLElement | null };
};

/** A session is bound to the current tab and is never restored from storage. */
export function McpConnection(editor: LiveEditor) {
  const [connection, setConnection] = useState<Connection>({ status: "off", file: null });
  const access = connection.file;
  const expired = access !== null && access !== editor.file;
  const status = expired ? "off" : connection.status;
  const active = status === "connecting" || status === "connected";
  const editing = active && access !== null;
  const credential = useRef<Redacted.Redacted | null>(null);
  const rendered = useRef(editor.sheet);
  const waiting = useRef(new Set<() => void>());

  useLayoutEffect(() => {
    rendered.current = editor.sheet;

    for (const notify of waiting.current) notify();
    waiting.current.clear();
  }, [editor.sheet]);

  const answer = useEffectEvent(({ id, call }: typeof Query.Type): Effect.Effect<Reply> => {
    const stage = editor.stage.current;

    if (!active || stage === null || (editing && session.get().file !== access))
      return Effect.succeed({ id, isError: true, data: { code: "EditorUnavailable" } });

    if (isEdit(call) && editor.busy())
      return Effect.succeed({ id, isError: true, data: { code: "EditorBusy" } });

    const action = Effect.gen(function* () {
      if (!isEdit(call)) return yield* inspect(call, { ...editor, stage });

      if (access === null) return yield* new ReadOnly();
      const batch = yield* planEdit(call, editor.design, editor.sheet, stage);
      const next = yield* session.edit(access, editor.design, batch.design);

      if (batch.kind === "layers" && batch.removed.length > 0)
        editor.removeFromSelection(new Set(batch.removed));

      // A commit can precede React's layout pass. Only measure the exact committed revision.
      if (next !== editor.sheet && rendered.current === editor.sheet)
        yield* Effect.callback<void>((resume) => {
          const notify = () => resume(Effect.void);
          waiting.current.add(notify);

          return Effect.sync(() => {
            waiting.current.delete(notify);
          });
        });

      if (batch.kind === "pages") {
        const pages = describePages(batch.design);

        return { data: "pageId" in batch ? { pages, pageId: batch.pageId } : { pages } };
      }

      const measured = rendered.current === next;
      const scene = indexScene(next, measured ? stage : undefined);

      const nodes = batch.changed.flatMap((nodeId) => {
        const node = scene.byId.get(nodeId);

        if (node === undefined) return [];
        const { name, parent, kind, x, y, width, height, rotation } = node;

        return [{ id: nodeId, name, parent, kind, geometry: { x, y, width, height, rotation } }];
      });

      return { data: { nodes, removed: [...batch.removed], measured } };
    });

    return action.pipe(
      Effect.match({
        onFailure: (error): Reply => ({
          id,
          isError: true,
          data: Match.value(error).pipe(
            Match.tagsExhaustive({
              SearchScopeNotFound: () => ({ code: "SearchScopeNotFound" }),
              NodeHidden: ({ nodeId }) => ({ code: "NodeHidden", nodeId }),
              NodeNotFound: ({ nodeId }) => ({ code: "NodeNotFound", nodeId }),
              RasterFailure: ({ reason }) => ({ code: reason }),
              HtmlFailure: () => ({ code: "RenderFailed" }),
              HtmlImportError: ({ reason }) => ({ code: "InvalidHTML", reason }),
              InvalidPageEdit: ({ reason }) => ({ code: "InvalidPageEdit", reason }),
              InvalidEdit: ({ reason }) => ({ code: "InvalidEdit", reason }),
              InvalidStyle: ({ property }) => ({ code: "InvalidStyle", property }),
              SchemaError: () => ({ code: "InvalidEdit" }),
              StaleDocument: () => ({ code: "StaleDocument" }),
              ReadOnly: () => ({ code: "ReadOnly" }),
            }),
          ),
        }),
        onSuccess: (result): Reply => ({ id, isError: false, ...result }),
      }),
    );
  });

  useEffect(() => {
    if (!active) return undefined;
    const lifetime = new AbortController();

    const socket = new WebSocket(
      "ws://" + location.host + (editing ? "/mcp/editor/edit" : "/mcp/editor"),
    );

    function close() {
      lifetime.abort();
      credential.current = null;
      socket.removeEventListener("message", receive);
      socket.removeEventListener("close", fail);
      socket.close();
    }

    function fail() {
      close();
      setConnection({ status: "failed", file: null });
    }

    function receive(event: MessageEvent<string>) {
      if (credential.current === null) {
        const hello = decodeGreeting(event.data);

        if (Option.isNone(hello)) return fail();
        credential.current = hello.value.token;
        setConnection((current) =>
          current.status === "connecting" ? { ...current, status: "connected" } : current,
        );

        return;
      }

      const request = decodeQuery(event.data);

      if (Option.isNone(request)) return fail();

      Effect.runFork(
        answer(request.value).pipe(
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
  }, [active, editing]);

  function copyToken() {
    const token = credential.current;

    if (token === null) return Promise.resolve(false);

    return Effect.runPromise(
      Effect.isSuccess(
        Effect.tryPromise({
          try: () => navigator.clipboard.writeText(Redacted.value(token)),
          catch: () => "ClipboardUnavailable" as const,
        }),
      ),
    );
  }

  return (
    <McpControls
      status={status}
      copyToken={copyToken}
      endpoint={location.origin + "/mcp"}
      editing={editing}
      enable={(write) => setConnection({ status: "connecting", file: write ? editor.file : null })}
      disable={() => setConnection({ status: "off", file: null })}
    />
  );
}
