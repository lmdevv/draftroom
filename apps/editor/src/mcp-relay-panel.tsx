import { useEffect, useState, type ReactElement } from "react";
import { Match } from "effect";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  ShieldAlert,
  Terminal,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { desktopPreload } from "./desktop-access.ts";
import { formatStdioInstallLink } from "./mcp-clients.ts";
import {
  IpcMcpSetupRequest,
  IpcMcpSetupResponse,
  RelayControlAction,
  type McpAgentId,
  type McpAgentPreview,
  type McpAgentSummary,
  type RelaySessionSummary,
  type RelayTrustedClient,
} from "./mcp-relay-protocol.ts";

export type RelayPanelState = {
  readonly cliPath: string;
  readonly currentTabId: string;
  readonly currentFileToken: string;
  readonly currentFileName: string;
  readonly sessions: readonly RelaySessionSummary[];
  readonly trustedClients: readonly RelayTrustedClient[];
};

type McpRelayPanelProps = {
  readonly open: boolean;
  readonly readOnly: boolean;
  readonly relay: RelayPanelState;
  readonly onAction: (action: RelayControlAction) => void;
  readonly onCopyText: (text: string) => Promise<boolean>;
};

function formatGenericStdioConfig(cliPath: string): string {
  const command = cliPath.length > 0 ? cliPath : "/path/to/draftroom";

  return JSON.stringify(
    {
      mcpServers: {
        draftroom: {
          command,
          args: ["mcp"],
        },
      },
    },
    null,
    2,
  );
}

function formatShellCommand(cliPath: string): string {
  if (cliPath.length === 0) return "draftroom mcp";

  if (/[\s"'$`\\]/.test(cliPath)) {
    return "'" + cliPath.replaceAll("'", "'\"'\"'") + "' mcp";
  }

  return cliPath + " mcp";
}

function describeSessionMode(session: RelaySessionSummary): string {
  if (session.mode === "pending") return "Pending approval";

  if (session.mode === "editing") {
    return session.editFileName !== null && session.editFileName.length > 0
      ? "Editing · " + session.editFileName
      : "Editing";
  }

  return "Read-only";
}

/**
 * Desktop-only stdio relay controls: first-time agent approval, file-scoped edit elevation,
 * confirmed "Add to <agent>" config writers, and copyable generic stdio setup.
 */
export function McpRelayPanel({
  open,
  readOnly,
  relay,
  onAction,
  onCopyText,
}: McpRelayPanelProps): ReactElement {
  const [agents, setAgents] = useState<readonly McpAgentSummary[]>([]);
  const [cliPathFromSetup, setCliPathFromSetup] = useState("");
  const [preview, setPreview] = useState<McpAgentPreview | null>(null);
  const [busyAgent, setBusyAgent] = useState<McpAgentId | null>(null);

  const [feedback, setFeedback] = useState<{
    readonly kind: "ok" | "error";
    readonly text: string;
  } | null>(null);

  const effectiveCliPath = relay.cliPath.length > 0 ? relay.cliPath : cliPathFromSetup;

  useEffect(() => {
    if (!open || desktopPreload === undefined) return undefined;
    let active = true;

    void desktopPreload
      .mcpSetup(IpcMcpSetupRequest.cases.Inspect.make({}))
      .then((response) => {
        if (!active) return undefined;

        IpcMcpSetupResponse.match(response, {
          Inspected: (inspected) => {
            setAgents(inspected.agents);
            setCliPathFromSetup(inspected.cliPath);
          },
          Previewed: () => undefined,
          Applied: () => undefined,
          SetupError: ({ message }) => {
            setFeedback({ kind: "error", text: message });
          },
        });

        return undefined;
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [open]);

  async function requestPreview(agentId: McpAgentId, operation: "add" | "remove") {
    if (desktopPreload === undefined) return;
    setBusyAgent(agentId);
    setFeedback(null);

    try {
      const response = await desktopPreload.mcpSetup(
        IpcMcpSetupRequest.cases.Preview.make({ agentId, operation }),
      );

      IpcMcpSetupResponse.match(response, {
        Previewed: ({ preview: next }) => {
          setPreview(next);
        },
        SetupError: ({ message }) => {
          setPreview(null);
          setFeedback({ kind: "error", text: message });
        },
        Inspected: () => undefined,
        Applied: () => undefined,
      });
    } finally {
      setBusyAgent(null);
    }
  }

  async function confirmPreview() {
    if (desktopPreload === undefined || preview === null) return;
    const current = preview;
    setBusyAgent(current.id);
    setFeedback(null);

    try {
      const response = await desktopPreload.mcpSetup(
        IpcMcpSetupRequest.cases.Apply.make({
          agentId: current.id,
          operation: current.operation,
          expectedHash: current.expectedHash,
        }),
      );

      IpcMcpSetupResponse.match(response, {
        Applied: (applied) => {
          setAgents(applied.agents);
          setPreview(null);

          const verb = current.operation === "add" ? "Updated " : "Removed Draftroom from ";

          const backupNote =
            applied.backupPath !== null ? " Backup saved at " + applied.backupPath + "." : "";

          setFeedback({
            kind: "ok",
            text: verb + current.label + " (" + applied.configPath + ")." + backupNote,
          });
        },
        SetupError: ({ message }) => {
          setPreview(null);
          setFeedback({ kind: "error", text: message });
        },
        Inspected: () => undefined,
        Previewed: () => undefined,
      });
    } finally {
      setBusyAgent(null);
    }
  }

  async function copyCommand() {
    const copied = await onCopyText(formatShellCommand(effectiveCliPath));
    setFeedback(
      copied
        ? { kind: "ok", text: "CLI command copied to clipboard." }
        : { kind: "error", text: "Could not copy CLI command." },
    );
  }

  async function copyGenericConfig() {
    const copied = await onCopyText(formatGenericStdioConfig(effectiveCliPath));
    setFeedback(
      copied
        ? { kind: "ok", text: "Generic stdio MCP config copied to clipboard." }
        : { kind: "error", text: "Could not copy generic config." },
    );
  }

  return (
    <div className="mcp-relay-section" data-testid="mcp-relay-section">
      <div className="mcp-details">
        <div className="mcp-detail">
          <span className="mcp-detail-label">Command-line relay agents</span>
          {relay.sessions.length === 0 ? (
            <p className="mcp-detail-copy">
              No stdio agent connected yet. Agents configured with{" "}
              <code className="mcp-inline-code">draftroom mcp</code> connect automatically while
              Draftroom is open and require approval on first use.
            </p>
          ) : (
            <ul className="mcp-relay-list">
              {relay.sessions.map((session) => {
                const peerTitle =
                  session.client.version === undefined
                    ? session.client.name
                    : session.client.name + " " + session.client.version;

                return (
                  <li
                    key={session.sessionId}
                    className="mcp-relay-item"
                    data-relay-mode={session.mode}
                  >
                    <div className="mcp-relay-row">
                      <span className="mcp-relay-name">{peerTitle}</span>
                      <span className="mcp-relay-badge" data-relay-mode={session.mode}>
                        {Match.value(session.mode).pipe(
                          Match.when("pending", () => <ShieldAlert aria-hidden="true" />),
                          Match.when("editing", () => <TriangleAlert aria-hidden="true" />),
                          Match.when("read-only", () => <CheckCircle2 aria-hidden="true" />),
                          Match.exhaustive,
                        )}
                        {describeSessionMode(session)}
                      </span>
                    </div>

                    <div className="mcp-actions">
                      {Match.value(session.mode).pipe(
                        Match.when("pending", () => (
                          <>
                            <button
                              type="button"
                              className="mcp-button mcp-button-primary"
                              aria-label={"Approve read-only for " + session.client.name}
                              onClick={() =>
                                onAction(
                                  RelayControlAction.cases.ApproveReadOnly.make({
                                    sessionId: session.sessionId,
                                  }),
                                )
                              }
                            >
                              Approve read-only
                            </button>
                            <button
                              type="button"
                              className="mcp-button mcp-button-danger"
                              aria-label={"Deny " + session.client.name}
                              onClick={() =>
                                onAction(
                                  RelayControlAction.cases.DenySession.make({
                                    sessionId: session.sessionId,
                                  }),
                                )
                              }
                            >
                              Deny
                            </button>
                          </>
                        )),
                        Match.when("read-only", () => (
                          <>
                            <button
                              type="button"
                              className="mcp-button mcp-button-warning"
                              disabled={readOnly}
                              aria-label={"Allow edits for " + session.client.name}
                              onClick={() =>
                                onAction(
                                  RelayControlAction.cases.ApproveEditing.make({
                                    sessionId: session.sessionId,
                                    fileToken: relay.currentFileToken,
                                    fileName: relay.currentFileName,
                                  }),
                                )
                              }
                            >
                              Allow edits
                            </button>
                            <button
                              type="button"
                              className="mcp-button mcp-button-secondary"
                              aria-label={"Disconnect " + session.client.name}
                              onClick={() =>
                                onAction(
                                  RelayControlAction.cases.DisconnectSession.make({
                                    sessionId: session.sessionId,
                                  }),
                                )
                              }
                            >
                              Disconnect
                            </button>
                          </>
                        )),
                        Match.when("editing", () => (
                          <>
                            <button
                              type="button"
                              className="mcp-button mcp-button-secondary"
                              aria-label={"Switch " + session.client.name + " to read-only"}
                              onClick={() =>
                                onAction(
                                  RelayControlAction.cases.DowngradeReadOnly.make({
                                    sessionId: session.sessionId,
                                  }),
                                )
                              }
                            >
                              Read-only
                            </button>
                            <button
                              type="button"
                              className="mcp-button mcp-button-danger"
                              aria-label={"Disconnect " + session.client.name}
                              onClick={() =>
                                onAction(
                                  RelayControlAction.cases.DisconnectSession.make({
                                    sessionId: session.sessionId,
                                  }),
                                )
                              }
                            >
                              Disconnect
                            </button>
                          </>
                        )),
                        Match.exhaustive,
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {relay.trustedClients.length > 0 ? (
          <div className="mcp-detail">
            <span className="mcp-detail-label">Remembered read-only agents</span>
            <ul className="mcp-trusted-list">
              {relay.trustedClients.map((entry) => (
                <li key={entry.name} className="mcp-trusted-item">
                  <span>{entry.name}</span>
                  <button
                    type="button"
                    className="mcp-link-button"
                    aria-label={"Forget " + entry.name}
                    onClick={() =>
                      onAction(
                        RelayControlAction.cases.ForgetTrustedClient.make({ name: entry.name }),
                      )
                    }
                  >
                    Forget
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {desktopPreload !== undefined ? (
          <div className="mcp-detail">
            <span className="mcp-detail-label">Add to an agent</span>
            <p className="mcp-detail-copy">
              Choose an agent to preview the exact config file change before writing. Existing
              settings, comments, and backups are preserved.
            </p>
            {preview !== null ? (
              <section className="mcp-confirm-card" aria-label="Confirm agent setup">
                <p className="mcp-confirm-title">
                  {preview.operation === "add"
                    ? "Add Draftroom to " + preview.label + "?"
                    : "Remove Draftroom from " + preview.label + "?"}
                </p>
                <p className="mcp-detail-copy">
                  File: <code className="mcp-inline-code">{preview.configPath}</code>
                </p>
                <p className="mcp-detail-copy">
                  {preview.willCreateBackup
                    ? "A backup copy will be saved next to this file before writing."
                    : preview.exists
                      ? "Existing file will not be modified."
                      : "This file will be created."}
                </p>
                <pre className="mcp-snippet">
                  <code>{preview.snippet}</code>
                </pre>
                <div className="mcp-actions">
                  <button
                    type="button"
                    className={
                      preview.operation === "remove"
                        ? "mcp-button mcp-button-danger"
                        : "mcp-button mcp-button-primary"
                    }
                    disabled={busyAgent !== null}
                    onClick={() => void confirmPreview()}
                  >
                    {preview.operation === "add" ? "Confirm & write" : "Confirm & remove"}
                  </button>
                  <button
                    type="button"
                    className="mcp-button mcp-button-secondary"
                    disabled={busyAgent !== null}
                    onClick={() => setPreview(null)}
                  >
                    Cancel
                  </button>
                </div>
              </section>
            ) : null}
            <ul className="mcp-agent-list">
              {agents.map((agent) => {
                const disabled = busyAgent !== null || agent.state === "unreadable";

                return (
                  <li key={agent.id} className="mcp-agent-item" data-agent-state={agent.state}>
                    <div className="mcp-agent-row">
                      <span className="mcp-agent-name">{agent.label}</span>
                      <div className="mcp-agent-actions">
                        {Match.value(agent.state).pipe(
                          Match.when("configured", () => (
                            <button
                              type="button"
                              className="mcp-chip-button mcp-chip-danger"
                              disabled={busyAgent !== null}
                              onClick={() => void requestPreview(agent.id, "remove")}
                            >
                              <Trash2 aria-hidden="true" />
                              Remove
                            </button>
                          )),
                          Match.when("outdated", () => (
                            <>
                              <button
                                type="button"
                                className="mcp-chip-button"
                                disabled={disabled}
                                onClick={() => void requestPreview(agent.id, "add")}
                              >
                                Update {agent.label}
                              </button>
                              <button
                                type="button"
                                className="mcp-chip-button mcp-chip-danger"
                                disabled={busyAgent !== null}
                                onClick={() => void requestPreview(agent.id, "remove")}
                              >
                                Remove
                              </button>
                            </>
                          )),
                          Match.orElse(() => (
                            <button
                              type="button"
                              className="mcp-chip-button"
                              disabled={disabled}
                              onClick={() => void requestPreview(agent.id, "add")}
                            >
                              Add to {agent.label}
                            </button>
                          )),
                        )}
                      </div>
                    </div>
                    {agent.state === "unreadable" && agent.error !== undefined ? (
                      <p className="mcp-agent-error">
                        Unreadable config ({agent.configPath}): {agent.error}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="mcp-detail">
          <span className="mcp-detail-label">Other agents (stdio command)</span>
          <code className="mcp-endpoint">{formatShellCommand(effectiveCliPath)}</code>
          <div className="mcp-actions">
            <button
              type="button"
              className="mcp-button mcp-button-secondary"
              onClick={() => void copyCommand()}
            >
              <Terminal aria-hidden="true" />
              Copy command
            </button>
            <button
              type="button"
              className="mcp-button mcp-button-secondary"
              onClick={() => void copyGenericConfig()}
            >
              <Copy aria-hidden="true" />
              Copy stdio config
            </button>
          </div>
          {effectiveCliPath.length > 0 ? (
            <a
              className="mcp-install-link"
              href={formatStdioInstallLink("vscode", effectiveCliPath).href}
              onClick={(event) => {
                if (desktopPreload === undefined) return;
                event.preventDefault();
                void desktopPreload.openExternal(
                  formatStdioInstallLink("vscode", effectiveCliPath).href,
                );
              }}
            >
              <ExternalLink aria-hidden="true" />
              Install in VS Code (stdio)
            </a>
          ) : null}
        </div>

        {feedback !== null ? (
          <output
            className="mcp-feedback"
            aria-live="polite"
            data-state={feedback.kind === "ok" ? "copied" : "failed"}
          >
            {feedback.text}
          </output>
        ) : null}
      </div>
    </div>
  );
}
