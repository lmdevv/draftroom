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
import { Copy, Pencil, Plug, TriangleAlert, Unplug } from "lucide-react";
import type { SessionMode } from "./mcp-protocol.ts";
import type { FontAccess } from "./mcp-local-fonts.ts";

/** Connection lifecycle state for a tab-scoped local MCP session. */
type McpStatus = "off" | "connecting" | "connected" | "failed";

type McpControlsProps = {
  readonly fontAccess: FontAccess["status"];
  readonly shareFonts: (allow: boolean) => Promise<void>;
  readonly status: McpStatus;
  readonly mode: SessionMode;
  readonly enable: (mode: SessionMode) => void;
  readonly disable: () => void;
  readonly copyToken: () => Promise<boolean>;
  readonly endpoint: string;
};

type CopyResult = "copied" | "failed" | null;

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
  copied: "Token copied to clipboard.",
  failed: "Could not copy token.",
};

const VIEWPORT_MARGIN = 8;

const PANEL_GAP = 8;

/**
 * Header trigger and anchored native popover for opt-in local Draftroom MCP access.
 * Sessions default to read-only, require explicit opt-in for editing, and keep tokens out of the DOM.
 */
export function McpControls({
  fontAccess,
  shareFonts,
  status,
  mode,
  enable,
  disable,
  copyToken,
  endpoint,
}: McpControlsProps): ReactElement {
  const panelId = useId();
  const titleId = useId();
  const scopeId = useId();
  const allowEditingId = useId();
  const editScopeId = useId();
  const fileScopeId = useId();
  const fontScopeId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDialogElement>(null);
  const copyRequest = useRef(0);
  const [open, setOpen] = useState(false);
  const [choice, choose] = useState<SessionMode>("read-only");
  const [copying, setCopying] = useState(false);
  const [copyResult, setCopyResult] = useState<CopyResult>(null);

  const canEnable = status === "off" || status === "failed";
  const activeEditing = mode === "editing";
  const allowEditingChecked = canEnable && choice === "editing";
  const allowFiles = canEnable && choice === "files";
  const meta = describeStatus(status, mode);
  const activeCopyResult: CopyResult = status === "connected" ? copyResult : null;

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
  }, [open, status, mode, choice, activeCopyResult, fontAccess]);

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
    enable(choice);
  }

  function handleDisable() {
    resetCopyState();
    choose("read-only");
    disable();
  }

  async function handleCopyToken() {
    const request = copyRequest.current + 1;
    copyRequest.current = request;
    setCopying(true);
    setCopyResult(null);

    const copied = await copyToken();

    if (copyRequest.current !== request) return;
    setCopying(false);
    setCopyResult(copied ? "copied" : "failed");
  }

  const copyMessage = activeCopyResult === null ? "" : copyFeedbackText[activeCopyResult];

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
        data-status={status}
        data-mode={mode}
        title={meta.title}
      >
        <span className="mcp-indicator" aria-hidden="true" />
        <span className="mcp-trigger-label" aria-hidden="true">
          {activeEditing ? "MCP · Edit" : mode === "files" ? "MCP · Files" : "MCP"}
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
            Local MCP
          </h2>
          <span className="mcp-status-badge" data-status={status} data-mode={mode}>
            <span className="mcp-indicator" aria-hidden="true" />
            {meta.badge}
          </span>
        </div>

        <p className="mcp-summary">{meta.summary}</p>

        {activeEditing ? (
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

        <div className="mcp-details">
          <div className="mcp-detail">
            <span className="mcp-detail-label">Local server URL</span>
            <code className="mcp-endpoint">{endpoint}</code>
          </div>

          {mode === "files" || allowFiles ? (
            <div className="mcp-detail">
              <span className="mcp-detail-label">Personal file management</span>
              <p id={scopeId} className="mcp-detail-copy">
                Anyone with this token can see file and folder names, create, rename, move, archive
                and restore them in this browser. Layers and design content stay private.
              </p>
            </div>
          ) : activeEditing ? null : (
            <div className="mcp-detail">
              <span className="mcp-detail-label">
                {allowEditingChecked ? "Current file" : "Read-only access"}
              </span>
              <p id={scopeId} className="mcp-detail-copy">
                Anyone with the token can read design tokens and all layers, including hidden ones,{" "}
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

        {canEnable ? (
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
        ) : null}

        {canEnable ? (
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
        {status === "connected" && mode !== "files" && "queryLocalFonts" in window ? (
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

        <div className="mcp-actions">
          {canEnable ? (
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
              {allowFiles
                ? "Enable file management"
                : allowEditingChecked
                  ? "Enable editing"
                  : "Enable MCP"}
            </button>
          ) : null}

          {status === "connected" ? (
            <button
              type="button"
              className="mcp-button mcp-button-secondary"
              disabled={copying}
              onClick={() => {
                void handleCopyToken();
              }}
            >
              <Copy aria-hidden="true" />
              Copy token
            </button>
          ) : null}

          {!canEnable ? (
            <button type="button" className="mcp-button mcp-button-danger" onClick={handleDisable}>
              <Unplug aria-hidden="true" />
              Disconnect MCP
            </button>
          ) : null}
        </div>

        <output
          className="mcp-feedback"
          aria-live="polite"
          aria-atomic="true"
          data-state={activeCopyResult ?? "idle"}
        >
          {copyMessage}
        </output>
      </dialog>
    </div>
  );
}
