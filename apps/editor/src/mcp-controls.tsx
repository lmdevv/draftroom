import { desktopKey, desktopPreload } from "./desktop-access.ts";
import "./mcp-controls.css";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ToggleEvent,
} from "react";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Pencil,
  Plug,
  TriangleAlert,
  Unplug,
} from "lucide-react";
import type { ClientInfo, SessionMode } from "./mcp-protocol.ts";
import {
  formatClientInstallLink,
  formatClientSetup,
  mcpClientIds,
  mcpClients,
  type McpClientId,
} from "./mcp-clients.ts";
import type { FontAccess } from "./mcp-local-fonts.ts";
import { FirstPrompts } from "./mcp-first-prompts.tsx";
import { McpRelayPanel, type RelayPanelState } from "./mcp-relay-panel.tsx";
import type { RelayControlAction } from "./mcp-relay-protocol.ts";

/** Connection lifecycle state for a tab-scoped local MCP session. */
type McpStatus = "off" | "connecting" | "connected" | "failed";

type McpControlsProps = {
  readonly local: boolean;
  readonly readOnly?: boolean;
  readonly browserAvailable: boolean;
  readonly enableBrowser: (mode: "read-only" | "editing") => void;
  readonly fontAccess: FontAccess["status"];
  readonly shareFonts: (allow: boolean) => Promise<void>;
  readonly peer: ClientInfo | null;
  readonly status: McpStatus | "browser" | "browser-failed";
  readonly mode: SessionMode;
  readonly enable: (mode: SessionMode) => void;
  readonly disable: () => void;
  readonly copyToken: () => Promise<boolean>;
  readonly copySetup: (client: McpClientId) => Promise<boolean>;
  readonly copyText?: ((text: string) => Promise<boolean>) | undefined;
  readonly relay?: RelayPanelState | undefined;
  readonly onRelayAction?: ((action: RelayControlAction) => void) | undefined;
  readonly endpoint: string;
};

type CopyResult = "token-copied" | "token-failed" | "setup-copied" | "setup-failed" | null;

type StatusPresentation = {
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
};

const readOnlyStatusCopy: Record<McpStatus, StatusPresentation> = {
  off: {
    badge: "Off",
    title: "MCP connection: Off",
    summary: "Connect a local MCP client to this tab.",
  },
  connecting: {
    badge: "Connecting",
    title: "MCP connection: Connecting (read-only)",
    summary: "Connecting this tab in read-only mode…",
  },
  connected: {
    badge: "Connected",
    title: "MCP connection: Connected (read-only)",
    summary: "Disconnect or reload this tab to revoke read access.",
  },
  failed: {
    badge: "Failed",
    title: "MCP connection: Failed",
    summary: "Connection lost. Reconnect for a new token.",
  },
};

const editingStatusCopy: Record<"connecting" | "connected", StatusPresentation> = {
  connecting: {
    badge: "Connecting",
    title: "MCP connection: Connecting (editing)",
    summary: "Connecting this file with editing enabled…",
  },
  connected: {
    badge: "Editing",
    title: "MCP connection: Editing",
    summary: "Disconnect or reload this tab to revoke access.",
  },
};

function panelStatus(connection: McpControlsProps["status"]): McpStatus {
  if (connection === "browser-failed") return "failed";

  return connection === "browser" ? "connected" : connection;
}

function describeStatus(status: McpStatus, mode: SessionMode): StatusPresentation {
  if (mode === "files")
    return {
      badge: status === "connecting" ? "Connecting" : "Files",
      title: "MCP connection: Personal files",
      summary: "Disconnect or reload this tab to revoke file management.",
    };

  if (mode === "editing" && (status === "connecting" || status === "connected")) {
    return editingStatusCopy[status];
  }

  return readOnlyStatusCopy[status];
}

const fontFeedback: Record<FontAccess["status"], string> = {
  off: "Anyone with the token could check installed font names and styles. Font files stay private.",
  requesting: "Waiting for browser permission…",
  shared:
    "Installed font names and styles are available for this connection. Uncheck to stop sharing.",
  unavailable: "Local fonts unavailable. Check site permissions and try again.",
};

const copyFeedbackText: Record<Exclude<CopyResult, null>, string> = {
  "token-copied": "Token copied to clipboard.",
  "token-failed": "Could not copy token.",
  "setup-copied": "Client setup copied to clipboard.",
  "setup-failed": "Could not copy client setup.",
};

function isMcpClientId(value: string): value is McpClientId {
  return mcpClientIds.some((id) => id === value);
}

const VIEWPORT_MARGIN = 8;

const PANEL_GAP = 8;

/**
 * Header trigger and anchored native popover for local clients and browser agents.
 * Sessions default to read-only, require explicit opt-in for editing, and keep tokens out of the DOM.
 */
export function McpControls({
  local,
  readOnly = false,
  browserAvailable,
  enableBrowser,
  fontAccess,
  shareFonts,
  peer,
  status: connection,
  mode,
  enable,
  disable,
  copyToken,
  copySetup,
  copyText,
  relay,
  onRelayAction,
  endpoint,
}: McpControlsProps): ReactElement {
  const panelId = useId();
  const titleId = useId();
  const scopeId = useId();
  const clientSelectId = useId();
  const allowEditingId = useId();
  const editScopeId = useId();
  const fileScopeId = useId();
  const fontScopeId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDialogElement>(null);
  const copyRequest = useRef(0);
  const [open, setOpen] = useState(false);
  const [browserSelected, selectBrowser] = useState(!local);
  const [choice, choose] = useState<SessionMode>("read-only");
  const [client, setClient] = useState<McpClientId>("claude-code");
  const [copying, setCopying] = useState(false);
  const [copyResult, setCopyResult] = useState<CopyResult>(null);

  const browserActive = connection === "browser";
  const browserFailed = connection === "browser-failed";
  const status = panelStatus(connection);
  const canEnable = status === "off" || status === "failed";
  const activeEditing = !readOnly && mode === "editing";
  const allowEditingChecked = !readOnly && canEnable && choice === "editing";
  const allowFiles = !readOnly && canEnable && choice === "files";
  const showLocal = local && !browserSelected;
  const canSwitch = browserAvailable && local && canEnable;
  const meta = describeStatus(status, mode);
  const activeCopyResult: CopyResult = status === "connected" ? copyResult : null;

  const relayPending = relay?.sessions.some((entry) => entry.mode === "pending") ?? false;

  const relayEditingHere =
    relay?.sessions.some(
      (entry) => entry.mode === "editing" && entry.editTabId === relay.currentTabId,
    ) ?? false;

  const relayConnected =
    relay?.sessions.some((entry) => entry.mode === "read-only" || entry.mode === "editing") ??
    false;

  const triggerStatus: McpStatus =
    status !== "off" ? status : relayPending ? "connecting" : relayConnected ? "connected" : "off";

  const triggerMode: SessionMode =
    status !== "off" ? mode : relayEditingHere ? "editing" : "read-only";

  const triggerLabel =
    activeEditing || (status === "off" && relayEditingHere)
      ? "MCP · Edit"
      : mode === "files"
        ? "MCP · Files"
        : status === "off" && relayPending
          ? "MCP · Approve"
          : "MCP";

  const headerBadge =
    status !== "off"
      ? meta.badge
      : relayEditingHere
        ? "Editing"
        : relayPending
          ? "Pending"
          : relayConnected
            ? "Connected"
            : meta.badge;

  function positionPanel() {
    const trigger = triggerRef.current;
    const panel = panelRef.current;

    if (trigger === null || panel === null) return;

    const rect = trigger.getBoundingClientRect();

    const maxLeft = Math.max(
      VIEWPORT_MARGIN,
      window.innerWidth - panel.offsetWidth - VIEWPORT_MARGIN,
    );

    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.right - panel.offsetWidth, maxLeft));

    const maxTop = Math.max(
      VIEWPORT_MARGIN,
      window.innerHeight - panel.offsetHeight - VIEWPORT_MARGIN,
    );

    const top = Math.max(VIEWPORT_MARGIN, Math.min(rect.bottom + PANEL_GAP, maxTop));

    panel.style.left = `${String(Math.round(left))}px`;
    panel.style.top = `${String(Math.round(top))}px`;
  }

  useEffect(() => {
    return () => {
      copyRequest.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    if (!open) return;

    positionPanel();

    const panel = panelRef.current;

    if (panel !== null && document.activeElement === document.body) {
      panel.focus({ preventScroll: true });
    }
  }, [open, status, mode, choice, client, peer, activeCopyResult, fontAccess, showLocal, relay]);

  useEffect(() => {
    if (!open) return undefined;

    const panel = panelRef.current;

    // Intercept Escape before editor canvas shortcuts run, and keep keys typed inside
    // the popover from bubbling to global window shortcuts.
    function handleWindowKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;

      event.preventDefault();
      event.stopPropagation();

      if (panel !== null && panel.matches(":popover-open")) panel.hidePopover();
      triggerRef.current?.focus();
    }

    function stopPanelKeyDown(event: KeyboardEvent) {
      event.stopPropagation();
    }

    window.addEventListener("keydown", handleWindowKeyDown, { capture: true });
    window.addEventListener("resize", positionPanel);
    panel?.addEventListener("keydown", stopPanelKeyDown);

    return () => {
      window.removeEventListener("keydown", handleWindowKeyDown, { capture: true });
      window.removeEventListener("resize", positionPanel);
      panel?.removeEventListener("keydown", stopPanelKeyDown);
    };
  }, [open]);

  function resetCopyState() {
    copyRequest.current += 1;
    setCopying(false);
    setCopyResult(null);
  }

  function handleToggle(event: ToggleEvent<HTMLDialogElement>) {
    const isOpen = event.newState === "open";
    setOpen(isOpen);

    if (isOpen) {
      positionPanel();
      const panel = panelRef.current;

      if (panel !== null && !panel.contains(document.activeElement)) {
        panel.focus({ preventScroll: true });
      }
    } else {
      resetCopyState();
      choose("read-only");
    }
  }

  function handleEnable() {
    resetCopyState();
    choose("read-only");

    if (showLocal) enable(choice);
    else enableBrowser(allowEditingChecked ? "editing" : "read-only");
  }

  function handleDisable() {
    resetCopyState();
    choose("read-only");
    disable();
  }

  async function handleCopy(kind: "token" | "setup") {
    const request = copyRequest.current + 1;
    copyRequest.current = request;
    setCopying(true);
    setCopyResult(null);

    const copied = kind === "token" ? await copyToken() : await copySetup(client);

    if (copyRequest.current !== request) return;
    setCopying(false);
    setCopyResult(
      kind === "token"
        ? copied
          ? "token-copied"
          : "token-failed"
        : copied
          ? "setup-copied"
          : "setup-failed",
    );
  }

  const copyMessage = activeCopyResult === null ? "" : copyFeedbackText[activeCopyResult];

  const copyState =
    activeCopyResult === null ? "idle" : activeCopyResult.endsWith("-copied") ? "copied" : "failed";

  const clientSpec = mcpClients[client];
  const setupPreview = formatClientSetup(client, endpoint, null);
  const installLink = formatClientInstallLink(client, endpoint);

  return (
    <div className="mcp-controls">
      <button
        ref={triggerRef}
        type="button"
        className="mcp-trigger"
        aria-label="MCP connection"
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
        popoverTarget={panelId}
        popoverTargetAction="toggle"
        data-status={triggerStatus}
        data-mode={triggerMode}
        data-relay-pending={relayPending ? "true" : "false"}
        title={meta.title}
      >
        <span className="mcp-indicator" aria-hidden="true" />
        <span className="mcp-trigger-label" aria-hidden="true">
          {triggerLabel}
        </span>
      </button>

      <dialog
        ref={panelRef}
        id={panelId}
        className="mcp-panel"
        popover="auto"
        aria-labelledby={titleId}
        aria-describedby={scopeId}
        tabIndex={-1}
        data-status={status}
        data-mode={mode}
        onToggle={handleToggle}
      >
        <div className="mcp-header">
          <h2 id={titleId}>
            <Plug aria-hidden="true" />
            {canSwitch ? "MCP access" : showLocal ? "Local MCP" : "WebMCP"}
          </h2>
          <span className="mcp-status-badge" data-status={triggerStatus} data-mode={triggerMode}>
            <span className="mcp-indicator" aria-hidden="true" />
            {headerBadge}
          </span>
        </div>

        {canSwitch ? (
          <div className="mcp-actions">
            {(["Local MCP", "WebMCP"] as const).map((label) => {
              const browser = label === "WebMCP";
              const selected = browserSelected === browser;

              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={selected}
                  className={
                    selected ? "mcp-button mcp-button-primary" : "mcp-button mcp-button-secondary"
                  }
                  onClick={() => {
                    choose("read-only");
                    selectBrowser(browser);
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : null}

        {browserFailed && !showLocal ? (
          <p className="mcp-summary" role="alert">
            Could not register WebMCP tools. Try again.
          </p>
        ) : showLocal && (!canSwitch || connection === "failed") ? (
          <p className="mcp-summary">{meta.summary}</p>
        ) : null}

        {!showLocal ? (
          <div className="mcp-details">
            <div className="mcp-detail">
              <span className="mcp-detail-label">
                {browserActive
                  ? activeEditing
                    ? "Browser editing enabled"
                    : "Read-only browser access"
                  : "Browser agents · WebMCP"}
              </span>
              <p id={scopeId} className="mcp-detail-copy">
                Browser agents can read design tokens and all layers in this file, including hidden
                ones.
                {activeEditing
                  ? " They can also edit pages and change or delete editable layers and tokens."
                  : ""}{" "}
                Switching files disconnects WebMCP.
              </p>
            </div>
          </div>
        ) : null}

        {showLocal && activeEditing ? (
          <div className="mcp-warning" role="note">
            <TriangleAlert aria-hidden="true" />
            <p id={scopeId}>
              <strong>
                {status === "connected"
                  ? "Editing is active for this file."
                  : "Editing requested for this file."}
              </strong>{" "}
              Anyone with the token can read all layers (including hidden ones) and modify or delete
              editable layers and design tokens. Switching files disconnects the client.
            </p>
          </div>
        ) : null}

        {showLocal &&
        relay !== undefined &&
        onRelayAction !== undefined &&
        copyText !== undefined ? (
          <McpRelayPanel
            open={open}
            readOnly={readOnly}
            relay={relay}
            onAction={onRelayAction}
            onCopyText={copyText}
          />
        ) : null}

        {showLocal ? (
          <div className="mcp-details">
            <div className="mcp-detail">
              <label className="mcp-detail-label" htmlFor={clientSelectId}>
                Client setup
              </label>
              <select
                id={clientSelectId}
                className="mcp-client-select"
                aria-label="MCP client"
                value={client}
                onChange={(event) => {
                  if (isMcpClientId(event.currentTarget.value))
                    setClient(event.currentTarget.value);
                }}
              >
                {mcpClientIds.map((id) => (
                  <option key={id} value={id}>
                    {mcpClients[id].label}
                  </option>
                ))}
              </select>
              <p className="mcp-detail-copy">{clientSpec.hint}</p>
              <pre className="mcp-snippet">
                <code>{setupPreview}</code>
              </pre>
              {installLink !== undefined ? (
                <a
                  className="mcp-install-link"
                  href={installLink.href}
                  onClick={(event) => {
                    if (desktopPreload === undefined) return;
                    event.preventDefault();
                    void desktopPreload.openExternal(installLink.href);
                  }}
                >
                  <ExternalLink aria-hidden="true" />
                  {installLink.label}
                </a>
              ) : null}
              <p className="mcp-detail-copy">
                Tokens stay hidden from the page. Use Copy setup after connecting to copy a
                ready-to-paste config with your session token.
              </p>
            </div>

            {status === "connected" ? (
              <div className="mcp-detail">
                <span className="mcp-detail-label">Client status</span>
                <output className="mcp-peer" data-connected={peer !== null}>
                  {peer === null ? (
                    "Waiting for client to connect…"
                  ) : (
                    <>
                      <CheckCircle2 aria-hidden="true" />
                      <span>
                        Connected to {peer.name}
                        {peer.version === undefined ? "" : " " + peer.version}
                      </span>
                    </>
                  )}
                </output>
              </div>
            ) : null}

            <div className="mcp-detail">
              <span className="mcp-detail-label">Local server URL</span>
              <code className="mcp-endpoint">{endpoint}</code>
            </div>

            {mode === "files" || allowFiles ? (
              <div className="mcp-detail">
                <span className="mcp-detail-label">Personal file management</span>
                <p id={scopeId} className="mcp-detail-copy">
                  Anyone with this token can see file and folder names, create, rename, move,
                  archive and restore them in this browser. Layers and design content stay private.
                </p>
              </div>
            ) : activeEditing ? null : (
              <div className="mcp-detail">
                <span className="mcp-detail-label">
                  {allowEditingChecked ? "Current file" : "Read-only access"}
                </span>
                <p id={scopeId} className="mcp-detail-copy">
                  Anyone with the token can read design tokens and all layers, including hidden
                  ones,{" "}
                  {allowEditingChecked ? "in this file." : "in any file you open in this tab."}
                </p>
              </div>
            )}

            <div className="mcp-detail">
              <span className="mcp-detail-label">Authentication</span>
              <p className="mcp-detail-copy">
                Pass the copied session token in the{" "}
                <code className="mcp-inline-code">Authorization: Bearer &lt;token&gt;</code> header.
              </p>
            </div>
          </div>
        ) : null}

        {canEnable && !readOnly ? (
          <div className="mcp-opt-in" data-checked={allowEditingChecked ? "true" : "false"}>
            <label className="mcp-opt-in-label" htmlFor={allowEditingId}>
              <input
                id={allowEditingId}
                type="checkbox"
                checked={allowEditingChecked}
                aria-describedby={editScopeId}
                onChange={(event) => {
                  choose(event.currentTarget.checked ? "editing" : "read-only");
                }}
              />
              <span>Allow edits to this file</span>
            </label>
            <p id={editScopeId} className="mcp-opt-in-copy">
              The client can edit pages and change or delete editable layers and design tokens.
              Switching files disconnects it.
            </p>
          </div>
        ) : canEnable && readOnly ? (
          <div className="mcp-opt-in" data-checked="false">
            <p id={editScopeId} className="mcp-opt-in-copy">
              View-only access: MCP clients can inspect layers, styles, and tokens, but editing is
              disabled.
            </p>
          </div>
        ) : null}

        {showLocal && canEnable && !readOnly && !desktopKey ? (
          <div className="mcp-opt-in" data-checked={allowFiles}>
            <label className="mcp-opt-in-label">
              <input
                type="checkbox"
                checked={allowFiles}
                aria-describedby={fileScopeId}
                onChange={(event) => choose(event.currentTarget.checked ? "files" : "read-only")}
              />
              Manage personal files
            </label>
            <p id={fileScopeId} className="mcp-opt-in-copy">
              Allow organization and archiving across all local folders. This token only works with
              file and folder metadata.
            </p>
          </div>
        ) : null}
        {showLocal && status === "connected" && mode !== "files" && "queryLocalFonts" in window ? (
          <div className="mcp-opt-in" data-checked={fontAccess === "shared"}>
            <label className="mcp-opt-in-label">
              <input
                type="checkbox"
                checked={fontAccess === "shared"}
                disabled={fontAccess === "requesting"}
                aria-describedby={fontScopeId}
                onChange={(event) => void shareFonts(event.currentTarget.checked)}
              />
              Allow local font lookup
            </label>
            <p id={fontScopeId} className="mcp-opt-in-copy" aria-live="polite">
              {fontFeedback[fontAccess]}
            </p>
          </div>
        ) : null}

        <div className="mcp-actions-stack">
          {canEnable ? (
            <div className="mcp-actions">
              <button
                type="button"
                className={
                  choice !== "read-only"
                    ? "mcp-button mcp-button-warning"
                    : "mcp-button mcp-button-primary"
                }
                onClick={handleEnable}
              >
                {allowEditingChecked ? <Pencil aria-hidden="true" /> : <Plug aria-hidden="true" />}
                {showLocal
                  ? allowFiles
                    ? "Enable file management"
                    : allowEditingChecked
                      ? "Enable editing"
                      : "Enable MCP"
                  : allowEditingChecked
                    ? "Enable WebMCP edits"
                    : "Enable WebMCP"}
              </button>
            </div>
          ) : null}

          {showLocal && status === "connected" ? (
            <div className="mcp-actions">
              <button
                type="button"
                className="mcp-button mcp-button-primary"
                disabled={copying}
                onClick={() => {
                  void handleCopy("setup");
                }}
              >
                <Copy aria-hidden="true" />
                Copy setup
              </button>
              <button
                type="button"
                className="mcp-button mcp-button-secondary"
                disabled={copying}
                onClick={() => {
                  void handleCopy("token");
                }}
              >
                <Copy aria-hidden="true" />
                Copy token
              </button>
            </div>
          ) : null}

          {!canEnable ? (
            <div className="mcp-actions">
              <button
                type="button"
                className="mcp-button mcp-button-danger"
                onClick={handleDisable}
              >
                <Unplug aria-hidden="true" />
                {browserActive ? "Disconnect WebMCP" : "Disconnect MCP"}
              </button>
            </div>
          ) : null}
        </div>

        <FirstPrompts />

        <output
          className="mcp-feedback"
          aria-live="polite"
          aria-atomic="true"
          data-state={copyState}
        >
          {copyMessage}
        </output>
      </dialog>
    </div>
  );
}
