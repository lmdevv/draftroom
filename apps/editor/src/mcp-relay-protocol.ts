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
