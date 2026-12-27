import { Schema } from "effect";
import { ClientInfo, Reply } from "@draftroom/editor/mcp-protocol";
import { RelayAccessMode, RelayTrustedClient } from "@draftroom/editor/mcp-relay-protocol";

/** Exact loopback WebSocket upgrade path used by `draftroom mcp`. */
export const RELAY_WS_PATH = "/mcp/relay";

/** Authenticated editor-tab WebSocket path connecting open desktop tabs to the relay hub. */
export const RELAY_TAB_WS_PATH = "/mcp/relay-tab";

/** User-only discovery file inside `<profile>/` advertising the running Desktop relay port and secret. */
export const RELAY_DISCOVERY_FILE = "mcp-relay.json";

/** User-only persisted read-only trust list inside `<profile>/`. */
export const RELAY_TRUST_FILE = "mcp-relay-trust.json";

/** Maximum WebSocket and stdio frame size (64 MiB) for large screenshots, PDFs, and layer trees. */
export const RELAY_MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;

/** Close code telling a relay that the user refused or disconnected it, so it must not return. */
export const RELAY_REFUSED_CLOSE_CODE = 4003;

/** Discovery record written atomically (mode 0o600) by Draftroom Desktop at startup. */
export const RelayDiscoveryRecord = Schema.Struct({
  version: Schema.Literal(1),
  instanceId: Schema.NonEmptyString,
  pid: Schema.Int.check(Schema.isGreaterThan(0)),
  port: Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 })),
  secret: Schema.RedactedFromValue(Schema.NonEmptyString, { disallowEncode: true }),
  startedAt: Schema.Finite,
});

export type RelayDiscoveryRecord = typeof RelayDiscoveryRecord.Type;

/** Persisted remembered read-only agent trust file inside `<profile>/mcp-relay-trust.json`. */
export const RelayTrustStore = Schema.Struct({
  version: Schema.Literal(1),
  trusted: Schema.Array(RelayTrustedClient),
});

export type RelayTrustStore = typeof RelayTrustStore.Type;

/** Messages sent from the stdio relay process to Draftroom Desktop over `/mcp/relay`. */
export const RelayToHostMessage = Schema.TaggedUnion({
  Hello: {
    sessionId: Schema.NonEmptyString,
    client: ClientInfo,
    anonymous: Schema.Boolean,
  },
  Call: {
    callId: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
    arguments: Schema.JsonObject,
  },
  /** The agent cancelled this call, so it needs no result. */
  Cancel: { callId: Schema.NonEmptyString },
  Ping: {},
});

export type RelayToHostMessage = typeof RelayToHostMessage.Type;

/** Messages sent from Draftroom Desktop to the stdio relay process over `/mcp/relay`. */
export const HostToRelayMessage = Schema.TaggedUnion({
  Permissions: {
    mode: RelayAccessMode,
    editFileName: Schema.NullOr(Schema.String),
  },
  Result: {
    callId: Schema.NonEmptyString,
    isError: Schema.Boolean,
    data: Schema.JsonObject,
    attachment: Schema.optionalKey(Reply.fields.attachment),
    attachments: Schema.optionalKey(Reply.fields.attachments),
  },
  Pong: {},
});

export type HostToRelayMessage = typeof HostToRelayMessage.Type;
