import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Effect, Redacted, Schema, Option, Match } from "effect";
import { Greeting, Query, type Reply } from "./mcp-protocol.ts";
import { McpControls, type McpStatus } from "./mcp-controls.tsx";
import { inspect, type Inspection } from "./mcp-inspect.ts";

const decodeGreeting = Schema.decodeUnknownOption(Schema.fromJsonString(Greeting));

const decodeQuery = Schema.decodeUnknownOption(Schema.fromJsonString(Query), {
  onExcessProperty: "error",
});

type LiveEditor = Omit<Inspection, "stage"> & { stage: { readonly current: HTMLElement | null } };

/** A session is bound to the current tab and is never restored from storage. */
export function McpConnection(editor: LiveEditor) {
  const [status, setStatus] = useState<McpStatus>("off");
  const active = status === "connecting" || status === "connected";
  const credential = useRef<Redacted.Redacted | null>(null);

  const answer = useEffectEvent(({ id, call }: typeof Query.Type): Effect.Effect<Reply> => {
    const stage = editor.stage.current;

    if (stage === null)
      return Effect.succeed({ id, isError: true, data: { code: "EditorUnavailable" } });

    return inspect(call, { ...editor, stage }).pipe(
      Effect.match({
        onFailure: (error): Reply => ({
          id,
          isError: true,
          data: Match.value(error).pipe(
            Match.tagsExhaustive({
              NodeHidden: ({ nodeId }) => ({ code: "NodeHidden", nodeId }),
              NodeNotFound: ({ nodeId }) => ({ code: "NodeNotFound", nodeId }),
              RasterFailure: ({ reason }) => ({ code: reason }),
              HtmlFailure: () => ({ code: "RenderFailed" }),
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
    const socket = new WebSocket("ws://" + location.host + "/mcp/editor");

    function close() {
      lifetime.abort();
      credential.current = null;
      socket.removeEventListener("message", receive);
      socket.removeEventListener("close", fail);
      socket.close();
    }

    function fail() {
      close();
      setStatus("failed");
    }

    function receive(event: MessageEvent<string>) {
      if (credential.current === null) {
        const hello = decodeGreeting(event.data);

        if (Option.isNone(hello)) return fail();
        credential.current = hello.value.token;
        setStatus("connected");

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
  }, [active]);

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
      enable={() => setStatus("connecting")}
      disable={() => setStatus("off")}
    />
  );
}
