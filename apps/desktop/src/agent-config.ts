import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { Effect, Option, Schema } from "effect";
import type {
  McpAgentId,
  McpAgentPreview,
  McpAgentSummary,
} from "@draftroom/editor/mcp-relay-protocol";
import {
  atomicWrite,
  chmodPath,
  linkTarget,
  lstatPath,
  prepareDirectory,
  readText,
  writeExclusiveFile,
} from "./disk.ts";
import {
  readJsoncEntry,
  removeJsoncEntry,
  upsertJsoncEntry,
  ConfigParseError,
} from "./config-jsonc.ts";
import { readTomlMcpServer, removeTomlMcpServer, upsertTomlMcpServer } from "./config-toml.ts";

const isJsonObject = Schema.is(Schema.JsonObject);

/** Explicit environment inputs so tests always target temporary home directories. */
export type AgentConfigEnvironment = {
  readonly homeDir: string;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cliPath: string;
};

type AgentChangeResult = {
  readonly id: McpAgentId;
  readonly configPath: string;
  readonly backupPath: string | null;
  readonly changed: boolean;
};

/** Typed failure raised when inspecting or writing an agent config file fails. */
class AgentConfigError extends Schema.TaggedError<
  AgentConfigError,
  { readonly brand: unique symbol }
>()("AgentConfigError", {
  code: Schema.Literals(["ParseError", "ConcurrentModification", "IoError", "MissingCliPath"]),
  message: Schema.String,
}) {}

type AgentSpec = {
  readonly id: McpAgentId;
  readonly label: string;
  readonly docsUrl: string;
  readonly format: "json" | "jsonc" | "toml";
  readonly resolvePath: (env: AgentConfigEnvironment) => Promise<string>;
  readonly jsonPath?: readonly string[];
  /** Where the entry goes when the file already uses an older layout under the same first key. */
  readonly olderLayout?: {
    readonly path: readonly string[];
    readonly isUsed: (value: Schema.Json) => boolean;
  };
  /** An older top-level key that the agent refuses to see next to `jsonPath`. */
  readonly olderKey?: string;
  readonly buildJsonEntry?: (cliPath: string) => Schema.JsonObject;
  readonly matchesJsonEntry?: (entry: Schema.Json, cliPath: string) => boolean;
};

function isStringArrayMatching(
  value: Schema.Json | undefined,
  expected: readonly string[],
): boolean {
  return (
    Array.isArray(value) &&
    value.length === expected.length &&
    value.every((item, index) => item === expected[index])
  );
}

function matchesStdioJsonEntry(
  entry: Schema.Json,
  cliPath: string,
  expectedType?: "stdio",
): boolean {
  if (!isJsonObject(entry)) return false;

  if (expectedType !== undefined && entry.type !== expectedType) return false;

  return entry.command === cliPath && isStringArrayMatching(entry.args, ["mcp"]);
}

function resolveClaudeDesktopPath({ homeDir, platform, env }: AgentConfigEnvironment): string {
  if (platform === "darwin") {
    return join(homeDir, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  }

  if (platform === "win32") {
    const appData = env.APPDATA ?? join(homeDir, "AppData", "Roaming");

    return join(appData, "Claude", "claude_desktop_config.json");
  }

  return join(homeDir, ".config", "Claude", "claude_desktop_config.json");
}

function resolveCodexPath({ homeDir, env }: AgentConfigEnvironment): string {
  const codexHome = env.CODEX_HOME;

  if (codexHome !== undefined && codexHome.length > 0) {
    return join(codexHome, "config.toml");
  }

  return join(homeDir, ".codex", "config.toml");
}

function resolveCopilotPath({ homeDir, env }: AgentConfigEnvironment): string {
  const copilotHome = env.COPILOT_HOME;

  if (copilotHome !== undefined && copilotHome.length > 0) {
    return join(copilotHome, "mcp-config.json");
  }

  return join(homeDir, ".copilot", "mcp-config.json");
}

async function resolveOpenCodePath({ homeDir }: AgentConfigEnvironment): Promise<string> {
  const jsoncPath = join(homeDir, ".config", "opencode", "opencode.jsonc");
  const existingJsonc = await lstatPath(jsoncPath).catch(() => null);

  if (existingJsonc !== null) return jsoncPath;

  return join(homeDir, ".config", "opencode", "opencode.json");
}

const verifiedAgentSpecs: readonly AgentSpec[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    docsUrl: "https://code.claude.com/docs/en/mcp",
    format: "json",
    resolvePath: ({ homeDir }) => Promise.resolve(join(homeDir, ".claude.json")),
    jsonPath: ["mcpServers", "draftroom"],
    buildJsonEntry: (cliPath) => ({ type: "stdio", command: cliPath, args: ["mcp"] }),
    matchesJsonEntry: (entry, cliPath) => matchesStdioJsonEntry(entry, cliPath, "stdio"),
  },
  {
    id: "claude-desktop",
    label: "Claude Desktop",
    docsUrl: "https://modelcontextprotocol.io/docs/develop/connect-local-servers",
    format: "json",
    resolvePath: (configEnv) => Promise.resolve(resolveClaudeDesktopPath(configEnv)),
    jsonPath: ["mcpServers", "draftroom"],
    buildJsonEntry: (cliPath) => ({ command: cliPath, args: ["mcp"] }),
    matchesJsonEntry: (entry, cliPath) => matchesStdioJsonEntry(entry, cliPath),
  },
  {
    id: "cursor",
    label: "Cursor",
    docsUrl: "https://cursor.com/docs/context/mcp",
    format: "jsonc",
    resolvePath: ({ homeDir }) => Promise.resolve(join(homeDir, ".cursor", "mcp.json")),
    jsonPath: ["mcpServers", "draftroom"],
    buildJsonEntry: (cliPath) => ({ command: cliPath, args: ["mcp"] }),
    matchesJsonEntry: (entry, cliPath) => matchesStdioJsonEntry(entry, cliPath),
  },
  {
    id: "codex",
    label: "Codex",
    docsUrl: "https://developers.openai.com/codex/mcp",
    format: "toml",
    resolvePath: (configEnv) => Promise.resolve(resolveCodexPath(configEnv)),
  },
  {
    id: "vscode-copilot",
    label: "VS Code / Copilot",
    docsUrl: "https://code.visualstudio.com/docs/agents/reference/mcp-configuration",
    format: "jsonc",
    resolvePath: (configEnv) => Promise.resolve(resolveCopilotPath(configEnv)),
    jsonPath: ["mcpServers", "draftroom"],
    buildJsonEntry: (cliPath) => ({
      type: "stdio",
      command: cliPath,
      args: ["mcp"],
      tools: ["*"],
    }),
    matchesJsonEntry: (entry, cliPath) => matchesStdioJsonEntry(entry, cliPath, "stdio"),
  },
  {
    id: "opencode",
    label: "OpenCode",
    docsUrl: "https://opencode.ai/docs/mcp-servers",
    format: "jsonc",
    resolvePath: resolveOpenCodePath,
    jsonPath: ["mcp", "servers", "draftroom"],
    // Version 1 names servers directly under `mcp`. Version 2 keeps them under `mcp.servers`.
    olderLayout: {
      path: ["mcp", "draftroom"],
      isUsed: (servers) =>
        isJsonObject(servers) &&
        !isJsonObject(servers.servers) &&
        Object.values(servers).some((entry) => isJsonObject(entry) && "type" in entry),
    },
    buildJsonEntry: (cliPath) => ({ type: "local", command: [cliPath, "mcp"] }),
    matchesJsonEntry: (entry, cliPath) => {
      if (!isJsonObject(entry)) return false;

      return entry.type === "local" && isStringArrayMatching(entry.command, [cliPath, "mcp"]);
    },
  },
  {
    id: "antigravity",
    label: "Antigravity",
    docsUrl: "https://antigravity.google/docs/mcp",
    format: "json",
    resolvePath: ({ homeDir }) =>
      Promise.resolve(join(homeDir, ".gemini", "config", "mcp_config.json")),
    jsonPath: ["mcpServers", "draftroom"],
    buildJsonEntry: (cliPath) => ({ command: cliPath, args: ["mcp"] }),
    matchesJsonEntry: (entry, cliPath) => matchesStdioJsonEntry(entry, cliPath),
  },
  {
    id: "fx",
    label: "fx",
    docsUrl: "https://fx.sh/docs/capabilities/mcp",
    format: "json",
    resolvePath: ({ homeDir }) => Promise.resolve(join(homeDir, ".fx", "mcp.json")),
    jsonPath: ["mcpServers", "draftroom"],
    olderKey: "mcp",
    buildJsonEntry: (cliPath) => ({ type: "stdio", command: [cliPath, "mcp"] }),
    matchesJsonEntry: (entry, cliPath) => {
      if (!isJsonObject(entry) || entry.type !== "stdio") return false;

      return (
        isStringArrayMatching(entry.command, [cliPath, "mcp"]) ||
        matchesStdioJsonEntry(entry, cliPath, "stdio")
      );
    },
  },
];

function findAgentSpec(id: McpAgentId): AgentSpec {
  const match = verifiedAgentSpecs.find((spec) => spec.id === id);

  if (match === undefined) {
    throw new Error("Unknown verified agent id: " + id);
  }

  return match;
}

function hashContent(content: string | null): string {
  if (content === null) return "missing";

  return createHash("sha256").update(content, "utf8").digest("hex");
}

function mapParseError(error: ConfigParseError): AgentConfigError {
  return new AgentConfigError({ code: "ParseError", message: error.message });
}

/** Find where this file keeps its servers, so that both layouts are never mixed. */
function entryPath(
  { format, jsonPath = ["mcpServers", "draftroom"], olderLayout }: AgentSpec,
  source: string | null,
): Effect.Effect<readonly string[], ConfigParseError> {
  if (olderLayout === undefined || source === null || source.trim() === "")
    return Effect.succeed(jsonPath);

  return readJsoncEntry(source, jsonPath.slice(0, 1), { allowComments: format === "jsonc" }).pipe(
    Effect.map((found) =>
      Option.isSome(found) && olderLayout.isUsed(found.value) ? olderLayout.path : jsonPath,
    ),
  );
}

function inspectOneAgent(
  configEnv: AgentConfigEnvironment,
  spec: AgentSpec,
): Effect.Effect<McpAgentSummary> {
  return Effect.gen(function* () {
    const configPath = yield* Effect.promise(() => spec.resolvePath(configEnv));

    const sourceResult = yield* Effect.tryPromise({
      try: () => readText(configPath),
      catch: () => "UnreadableFile" as const,
    }).pipe(
      Effect.match({
        onFailure: () => ({ ok: false as const }),
        onSuccess: (text) => ({ ok: true as const, text }),
      }),
    );

    if (!sourceResult.ok) {
      return {
        id: spec.id,
        label: spec.label,
        configPath,
        docsUrl: spec.docsUrl,
        state: "unreadable" as const,
        exists: true,
        error: "Could not read config file.",
      };
    }

    const source = sourceResult.text;

    if (source === null || source.trim().length === 0) {
      return {
        id: spec.id,
        label: spec.label,
        configPath,
        docsUrl: spec.docsUrl,
        state: "not-configured" as const,
        exists: source !== null,
      };
    }

    if (spec.format === "toml") {
      return yield* readTomlMcpServer(source, "draftroom").pipe(
        Effect.match({
          onFailure: (error): McpAgentSummary => ({
            id: spec.id,
            label: spec.label,
            configPath,
            docsUrl: spec.docsUrl,
            state: "unreadable",
            exists: true,
            error: error.message,
          }),
          onSuccess: (found): McpAgentSummary => {
            if (Option.isNone(found)) {
              return {
                id: spec.id,
                label: spec.label,
                configPath,
                docsUrl: spec.docsUrl,
                state: "not-configured",
                exists: true,
              };
            }

            const upToDate =
              found.value.command === configEnv.cliPath &&
              found.value.args.length === 1 &&
              found.value.args[0] === "mcp";

            return {
              id: spec.id,
              label: spec.label,
              configPath,
              docsUrl: spec.docsUrl,
              state: upToDate ? "configured" : "outdated",
              exists: true,
            };
          },
        }),
      );
    }

    return yield* entryPath(spec, source).pipe(
      Effect.flatMap((path) =>
        readJsoncEntry(source, path, { allowComments: spec.format === "jsonc" }),
      ),
      Effect.match({
        onFailure: (error): McpAgentSummary => ({
          id: spec.id,
          label: spec.label,
          configPath,
          docsUrl: spec.docsUrl,
          state: "unreadable",
          exists: true,
          error: error.message,
        }),
        onSuccess: (found): McpAgentSummary => {
          if (Option.isNone(found)) {
            return {
              id: spec.id,
              label: spec.label,
              configPath,
              docsUrl: spec.docsUrl,
              state: "not-configured",
              exists: true,
            };
          }

          const matches = spec.matchesJsonEntry?.(found.value, configEnv.cliPath) ?? false;

          return {
            id: spec.id,
            label: spec.label,
            configPath,
            docsUrl: spec.docsUrl,
            state: matches ? "configured" : "outdated",
            exists: true,
          };
        },
      }),
    );
  });
}

/** Inspect all verified agent config files without modifying anything on disk. */
export const inspectAllAgents = Effect.fn("agentConfig.inspectAll")(function* (
  configEnv: AgentConfigEnvironment,
) {
  const results: McpAgentSummary[] = [];

  for (const spec of verifiedAgentSpecs) {
    results.push(yield* inspectOneAgent(configEnv, spec));
  }

  return results;
});

/** A file with both keys would stop loading, so a file that uses the older one is left alone. */
function refuseOlderKey(
  { format, label, olderKey }: AgentSpec,
  source: string | null,
): Effect.Effect<void, ConfigParseError> {
  if (olderKey === undefined || source === null || source.trim() === "") return Effect.void;

  return readJsoncEntry(source, [olderKey], { allowComments: format === "jsonc" }).pipe(
    Effect.flatMap((found) =>
      Option.isNone(found)
        ? Effect.void
        : Effect.fail(
            new ConfigParseError({
              message:
                label +
                ' reads this file through its older "' +
                olderKey +
                '" key. Rename that key to "mcpServers", then try again.',
            }),
          ),
    ),
  );
}

function computePlan(
  configEnv: AgentConfigEnvironment,
  spec: AgentSpec,
  source: string | null,
  operation: "add" | "remove",
): Effect.Effect<
  { readonly content: string; readonly snippet: string; readonly changed: boolean },
  AgentConfigError
> {
  if (operation === "add" && configEnv.cliPath.length === 0) {
    return Effect.fail(
      new AgentConfigError({
        code: "MissingCliPath",
        message: "Draftroom CLI launcher is not installed yet.",
      }),
    );
  }

  if (spec.format === "toml") {
    if (operation === "add") {
      return upsertTomlMcpServer(source, "draftroom", {
        command: configEnv.cliPath,
        args: ["mcp"],
      }).pipe(Effect.mapError(mapParseError));
    }

    if (source === null) {
      return Effect.succeed({
        content: "",
        snippet: "[mcp_servers.draftroom]",
        changed: false,
      });
    }

    return removeTomlMcpServer(source, "draftroom").pipe(
      Effect.map(({ content, removed }) => ({
        content,
        snippet: "Remove [mcp_servers.draftroom]",
        changed: removed,
      })),
      Effect.mapError(mapParseError),
    );
  }

  const jsonOptions = { allowComments: spec.format === "jsonc" };

  return Effect.gen(function* () {
    const path = yield* entryPath(spec, source);

    if (operation === "add") {
      yield* refuseOlderKey(spec, source);

      const entry = spec.buildJsonEntry?.(configEnv.cliPath) ?? {
        command: configEnv.cliPath,
        args: ["mcp"],
      };

      return yield* upsertJsoncEntry(source, path, entry, jsonOptions);
    }

    const snippet = 'Remove "' + path.join(".") + '"';

    if (source === null) return { content: "", snippet, changed: false };
    const { content, removed } = yield* removeJsoncEntry(source, path, jsonOptions);

    return { content, snippet, changed: removed };
  }).pipe(Effect.mapError(mapParseError));
}

/** Preview an add or remove change without modifying any file on disk. */
export const previewAgentChange = Effect.fn("agentConfig.preview")(function* (
  configEnv: AgentConfigEnvironment,
  agentId: McpAgentId,
  operation: "add" | "remove",
) {
  const spec = findAgentSpec(agentId);
  const configPath = yield* Effect.promise(() => spec.resolvePath(configEnv));
  yield* resolveConfigFile(configPath);

  const source = yield* Effect.tryPromise({
    try: () => readText(configPath),
    catch: () =>
      new AgentConfigError({
        code: "IoError",
        message: "Could not read " + configPath + ".",
      }),
  });

  const plan = yield* computePlan(configEnv, spec, source, operation);

  return {
    id: spec.id,
    label: spec.label,
    operation,
    configPath,
    exists: source !== null,
    willCreateBackup: source !== null && plan.changed,
    changed: plan.changed,
    snippet: plan.snippet,
    expectedHash: hashContent(source),
  } satisfies McpAgentPreview;
});

/** Dotfile managers link configs to files kept elsewhere. Writes must reach that file. */
function resolveConfigFile(configPath: string): Effect.Effect<string, AgentConfigError> {
  return Effect.tryPromise({
    try: () => linkTarget(configPath),
    catch: () =>
      new AgentConfigError({
        code: "IoError",
        message: configPath + " is a link to a file that cannot be found.",
      }),
  });
}

function buildBackupPath(configPath: string): string {
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const suffix = randomUUID().slice(0, 8);

  return configPath + ".draftroom-backup-" + stamp + "-" + suffix + ".bak";
}

/** Apply a previously previewed change after verifying the file was not modified concurrently. */
export const applyAgentChange = Effect.fn("agentConfig.apply")(function* (
  configEnv: AgentConfigEnvironment,
  agentId: McpAgentId,
  operation: "add" | "remove",
  expectedHash: string,
) {
  const spec = findAgentSpec(agentId);
  const configPath = yield* Effect.promise(() => spec.resolvePath(configEnv));
  const targetPath = yield* resolveConfigFile(configPath);

  const source = yield* Effect.tryPromise({
    try: () => readText(configPath),
    catch: () =>
      new AgentConfigError({
        code: "IoError",
        message: "Could not read " + configPath + ".",
      }),
  });

  if (hashContent(source) !== expectedHash) {
    return yield* new AgentConfigError({
      code: "ConcurrentModification",
      message: "The config file changed since you opened the preview. Review the preview again.",
    });
  }

  const plan = yield* computePlan(configEnv, spec, source, operation);

  if (!plan.changed) {
    return {
      id: spec.id,
      configPath,
      backupPath: null,
      changed: false,
    } satisfies AgentChangeResult;
  }

  let backupPath: string | null = null;
  let existingMode: number | undefined;

  if (source !== null) {
    const stats = yield* Effect.tryPromise({
      try: () => lstatPath(targetPath),
      catch: () =>
        new AgentConfigError({
          code: "IoError",
          message: "Could not inspect " + configPath + ".",
        }),
    });

    if (stats !== null) existingMode = stats.mode & 0o777;

    // Replacing a file does not need write access to it, so a read-only file is refused here.
    if (existingMode !== undefined && (existingMode & 0o200) === 0) {
      return yield* new AgentConfigError({
        code: "IoError",
        message:
          targetPath + " is read-only. Another tool may manage it. Add the entry there instead.",
      });
    }

    const candidateBackup = buildBackupPath(configPath);

    yield* Effect.tryPromise({
      try: () => writeExclusiveFile(candidateBackup, source, existingMode ?? 0o600),
      catch: () =>
        new AgentConfigError({
          code: "IoError",
          message: "Could not create a backup copy before editing " + configPath + ".",
        }),
    });

    backupPath = candidateBackup;
  }

  yield* Effect.tryPromise({
    try: async () => {
      await prepareDirectory(dirname(targetPath));
      await atomicWrite(targetPath, plan.content);

      if (existingMode !== undefined) {
        await chmodPath(targetPath, existingMode);
      }
    },
    catch: () =>
      new AgentConfigError({
        code: "IoError",
        message: "Could not write updated configuration to " + configPath + ".",
      }),
  });

  return {
    id: spec.id,
    configPath,
    backupPath,
    changed: true,
  } satisfies AgentChangeResult;
});
