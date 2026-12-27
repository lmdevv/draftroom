import { Effect, Exit, Option, Predicate, Schema, type JsonSchema } from "effect";
import { editTools, tools, toolResult, type Reply, type ToolCall } from "./mcp-protocol.ts";

type BrowserTool = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema.JsonSchema;
  readonly annotations: { readonly readOnlyHint: boolean };
  readonly execute: (input: Schema.JsonObject) => Promise<ReturnType<typeof toolResult>>;
};

type ModelContext = {
  readonly registerTool: (
    tool: BrowserTool,
    options: { signal: AbortSignal },
  ) => void | Promise<void>;
  readonly unregisterTool?: (name: string) => void;
};

/** Older browsers expose the same registry on navigator instead of document. */
export function browserModelContext(): ModelContext | undefined {
  const browser: Navigator & { modelContext?: ModelContext } = navigator;
  const page: Document & { modelContext?: ModelContext } = document;
  const context = browser.modelContext ?? page.modelContext;

  return Predicate.isFunction(context?.registerTool) ? context : undefined;
}

type BrowserSession = {
  readonly mode: "read-only" | "editing";
  readonly isCurrent: () => boolean;
  readonly answer: (call: ToolCall) => Effect.Effect<Reply>;
  readonly onFailure: () => void;
};

type Entry = (typeof tools)[number] | (typeof editTools)[number];

/** JSX needs the local server's native parser, which a page cannot reach. */
const browserEditTools = editTools.filter((entry) => entry.name !== "write_jsx");

function browserEntry(entry: Entry) {
  if (entry.name === "get_font_family_info")
    return {
      ...entry,
      description:
        "Get styles and weights for one or more web font families (`family` or `familyNames`). Installed fonts are not shared.",
    };

  if (entry.name === "write_jsx_component") {
    const args = Schema.Struct({
      name: entry.args.fields.name,
      html: Schema.NonEmptyString,
      format: Schema.optionalKey(Schema.Literal("html")),
      props: entry.args.fields.props,
      targetPageId: entry.args.fields.targetPageId,
      componentId: entry.args.fields.componentId,
    });

    return {
      name: entry.name,
      description:
        "Create or update a main component from static HTML markup and optional prop definitions in one undo step.",
      args,
      call: Schema.Struct({ name: entry.call.fields.name, arguments: args }),
    };
  }

  if (entry.name !== "write_html") return entry;

  // JSX is normalized by the local server's native parser before it reaches planEdit.
  const args = Schema.Struct({
    ...entry.args.fields,
    format: Schema.optionalKey(Schema.Literal("html")),
  });

  return {
    name: entry.name,
    description: "Insert or replace a branch using inline HTML and CSS. Returns created IDs.",
    args,
    call: Schema.Struct({ name: entry.call.fields.name, arguments: args }),
  };
}

const unavailable = () => toolResult(true, { code: "EditorUnavailable" });

/** Register one file's tools. Disposal revokes retained callbacks before removing their names. */
export function registerWebMcp(context: ModelContext, session: BrowserSession): () => void {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const registered: string[] = [];

  function unregister(name: string) {
    try {
      context.unregisterTool?.(name);
    } catch {
      // A browser may already have removed the tool. Continue revoking the rest.
    }
  }

  function disconnect() {
    if (signal.aborted) return;
    lifetime.abort();
    registered.forEach(unregister);
  }

  const current = () => !signal.aborted && session.isCurrent();

  function describe(source: Entry, readOnlyHint: boolean): BrowserTool {
    const entry = browserEntry(source);

    const { schema, definitions } = Schema.toJsonSchemaDocument(entry.args, {
      onExcessProperty: "error",
    });

    const decode = Schema.decodeUnknownOption(entry.call, { onExcessProperty: "error" });

    return {
      name: entry.name,
      description: entry.description,
      inputSchema: { ...schema, $defs: definitions },
      annotations: { readOnlyHint },
      async execute(input) {
        if (!current()) return unavailable();
        const call = decode({ name: entry.name, arguments: input });

        if (Option.isNone(call)) return toolResult(true, { code: "InvalidArguments" });

        const exit = await Effect.runPromiseExit(session.answer(call.value), { signal });

        if (!current() || Exit.isFailure(exit)) return unavailable();
        const { isError, data, attachment, attachments } = exit.value;

        // An in-page caller must never acquire mutable references to the editor's live state.
        return toolResult(isError, structuredClone(data), attachment, attachments);
      },
    };
  }

  const registration = Effect.tryPromise({
    try: async () => {
      const manifest = tools.map((entry) => describe(entry, true));

      if (session.mode === "editing")
        for (const entry of browserEditTools) manifest.push(describe(entry, false));

      await Promise.all(
        manifest.map(async (tool) => {
          if (!current()) return;
          const pending = context.registerTool(tool, { signal });

          if (pending !== undefined) await pending;

          if (signal.aborted) unregister(tool.name);
          else registered.push(tool.name);
        }),
      );
    },
    catch: () => "RegistrationFailed" as const,
  });

  Effect.runFork(
    registration.pipe(
      Effect.match({
        onFailure: () => {
          if (signal.aborted) return;
          disconnect();
          session.onFailure();
        },
        onSuccess: () => undefined,
      }),
    ),
  );

  return disconnect;
}
