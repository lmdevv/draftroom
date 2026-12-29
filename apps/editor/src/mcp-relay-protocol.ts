import { Schema } from "effect";
import { BridgeCall, ClientInfo, Reply } from "./mcp-protocol.ts";

/** Access state of one connected stdio relay session inside Draftroom Desktop. */
export const RelayAccessMode = Schema.Literals(["pending", "read-only", "editing"]);

export type RelayAccessMode = typeof RelayAccessMode.Type;

/** Non-sensitive summary of a connected stdio relay session shown in the Desktop MCP panel. */
export const RelaySessionSummary = Schema.Struct({
  sessionId: Schema.NonEmptyString,
  client: ClientInfo,
  anonymous: Schema.Boolean,
  mode: RelayAccessMode,
  trusted: Schema.Boolean,
  editTabId: Schema.NullOr(Schema.NonEmptyString),
  editFileName: Schema.NullOr(Schema.String),
  connectedAt: Schema.Finite,
});

export type RelaySessionSummary = typeof RelaySessionSummary.Type;

/** Sanitized agent name remembered for read-only auto-approval across app restarts. */
export const RelayTrustedClient = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isMaxLength(120)),
  approvedAt: Schema.Finite,
});

export type RelayTrustedClient = typeof RelayTrustedClient.Type;

/** User consent actions sent from the Desktop MCP panel to the local relay hub. */
export const RelayControlAction = Schema.TaggedUnion({
  ApproveReadOnly: { sessionId: Schema.NonEmptyString },
  ApproveEditing: {
    sessionId: Schema.NonEmptyString,
    fileToken: Schema.NonEmptyString,
    fileName: Schema.String,
  },
  DowngradeReadOnly: { sessionId: Schema.NonEmptyString },
  DenySession: { sessionId: Schema.NonEmptyString },
  DisconnectSession: { sessionId: Schema.NonEmptyString },
  ForgetTrustedClient: { name: Schema.NonEmptyString },
});

export type RelayControlAction = typeof RelayControlAction.Type;

/** Messages pushed from the desktop host to an editor tab over `/mcp/relay-tab`. */
export const RelayTabHostMessage = Schema.TaggedUnion({
  RelayState: {
    cliPath: Schema.String,
    sessions: Schema.Array(RelaySessionSummary),
    trustedClients: Schema.Array(RelayTrustedClient),
    activeTabId: Schema.NullOr(Schema.String),
  },
  RelayCall: {
    id: Schema.NonEmptyString,
    sessionId: Schema.NonEmptyString,
    mode: Schema.Literals(["read-only", "editing"]),
    expectedFileToken: Schema.NullOr(Schema.NonEmptyString),
    call: BridgeCall,
  },
  /** The agent cancelled this call or went away, so nobody waits for the reply. */
  RelayCancel: { id: Schema.NonEmptyString },
});

export type RelayTabHostMessage = typeof RelayTabHostMessage.Type;

/** Messages sent from an editor tab to the desktop host over `/mcp/relay-tab`. */
export const RelayTabClientMessage = Schema.TaggedUnion({
  FileReady: {
    fileToken: Schema.NonEmptyString,
    fileName: Schema.String,
  },
  RelayReply: {
    id: Schema.NonEmptyString,
    reply: Reply,
  },
  RelayAction: {
    action: RelayControlAction,
  },
});

export type RelayTabClientMessage = typeof RelayTabClientMessage.Type;

/** Verified AI agents whose MCP stdio config formats are confirmed from their official docs. */
export const McpAgentId = Schema.Literals([
  "claude-code",
  "claude-desktop",
  "cursor",
  "codex",
  "vscode-copilot",
  "opencode",
  "antigravity",
  "fx",
]);

export type McpAgentId = typeof McpAgentId.Type;

/** Current configuration status of one verified agent in the user's home directory. */
export const McpAgentInstallState = Schema.Literals([
  "not-configured",
  "configured",
  "outdated",
  "unreadable",
]);

export type McpAgentInstallState = typeof McpAgentInstallState.Type;

/** Non-sensitive inspection summary of one verified agent config file. */
export const McpAgentSummary = Schema.Struct({
  id: McpAgentId,
  label: Schema.NonEmptyString,
  configPath: Schema.NonEmptyString,
  docsUrl: Schema.NonEmptyString,
  state: McpAgentInstallState,
  exists: Schema.Boolean,
  error: Schema.optionalKey(Schema.String),
});

export type McpAgentSummary = typeof McpAgentSummary.Type;

/** Confirmation preview returned before any agent config file is modified. */
export const McpAgentPreview = Schema.Struct({
  id: McpAgentId,
  label: Schema.NonEmptyString,
  operation: Schema.Literals(["add", "remove"]),
  configPath: Schema.NonEmptyString,
  exists: Schema.Boolean,
  willCreateBackup: Schema.Boolean,
  changed: Schema.Boolean,
  snippet: Schema.String,
  expectedHash: Schema.NonEmptyString,
});

export type McpAgentPreview = typeof McpAgentPreview.Type;

/** Validated renderer-to-main IPC request for inspecting or updating verified agent configs. */
export const IpcMcpSetupRequest = Schema.TaggedUnion({
  Inspect: {},
  Preview: {
    agentId: McpAgentId,
    operation: Schema.Literals(["add", "remove"]),
  },
  Apply: {
    agentId: McpAgentId,
    operation: Schema.Literals(["add", "remove"]),
    expectedHash: Schema.NonEmptyString,
  },
});

export type IpcMcpSetupRequest = typeof IpcMcpSetupRequest.Type;

/** Validated main-to-renderer IPC response for verified agent config operations. */
export const IpcMcpSetupResponse = Schema.TaggedUnion({
  Inspected: {
    cliPath: Schema.String,
    agents: Schema.Array(McpAgentSummary),
  },
  Previewed: {
    preview: McpAgentPreview,
  },
  Applied: {
    id: McpAgentId,
    configPath: Schema.NonEmptyString,
    backupPath: Schema.NullOr(Schema.NonEmptyString),
    changed: Schema.Boolean,
    agents: Schema.Array(McpAgentSummary),
  },
  SetupError: {
    code: Schema.Literals([
      "ParseError",
      "ConcurrentModification",
      "IoError",
      "MissingCliPath",
      "InvalidRequest",
    ]),
    message: Schema.String,
  },
});

export type IpcMcpSetupResponse = typeof IpcMcpSetupResponse.Type;
