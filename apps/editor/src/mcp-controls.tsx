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
import { Copy, Plug, Unplug } from "lucide-react";

export type McpStatus = "off" | "connecting" | "connected" | "failed";

type McpControlsProps = {
  readonly status: McpStatus;
  readonly enable: () => void;
  readonly disable: () => void;
  readonly copyToken: () => Promise<boolean>;
  readonly endpoint: string;
};

type CopyResult = "copied" | "failed" | null;

type StatusCopy = {
  readonly label: string;
  readonly summary: string;
};

const statusCopy: Record<McpStatus, StatusCopy> = {
  off: {
    label: "Off",
    summary: "Enable read-only access for a local MCP client.",
  },
  connecting: {
    label: "Connecting",
    summary: "Connecting this tab…",
  },
  connected: {
    label: "Connected",
    summary: "Disconnect or reload this tab to revoke access.",
  },
  failed: {
    label: "Failed",
    summary: "Connection lost. Enable MCP again to get a new token.",
  },
};

const copyFeedbackText: Record<Exclude<CopyResult, null>, string> = {
  copied: "Token copied to clipboard.",
  failed: "Could not copy token.",
};

const VIEWPORT_MARGIN = 8;

const PANEL_GAP = 8;

/**
 * Header trigger and anchored native popover for opt-in local Draftroom MCP access.
 * Session tokens stay outside the DOM and are only copied on explicit user action.
 */
export function McpControls({
  status,
  enable,
  disable,
  copyToken,
  endpoint,
}: McpControlsProps): ReactElement {
  const panelId = useId();
  const titleId = useId();
  const scopeId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDialogElement>(null);
  const copyRequest = useRef(0);
  const [open, setOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyResult, setCopyResult] = useState<CopyResult>(null);

  const meta = statusCopy[status];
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
  }, [open, status, activeCopyResult]);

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
    }
  }

  function handleEnable() {
    resetCopyState();
    enable();
  }

  function handleDisable() {
    resetCopyState();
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
        title={`MCP connection: ${meta.label}`}
      >
        <span className="mcp-indicator" aria-hidden="true" />
        <span className="mcp-trigger-label" aria-hidden="true">
          MCP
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
        onToggle={handleToggle}
      >
        <div className="mcp-header">
          <h2 id={titleId}>
            <Plug aria-hidden="true" />
            Local MCP
          </h2>
          <span className="mcp-status-badge" data-status={status}>
            <span className="mcp-indicator" aria-hidden="true" />
            {meta.label}
          </span>
        </div>

        <p className="mcp-summary">{meta.summary}</p>

        <div className="mcp-details">
          <div className="mcp-detail">
            <span className="mcp-detail-label">Local server URL</span>
            <code className="mcp-endpoint">{endpoint}</code>
          </div>

          <div className="mcp-detail">
            <span className="mcp-detail-label">Read-only access</span>
            <p id={scopeId} className="mcp-detail-copy">
              Anyone with the token can read your selection and all layers, including hidden ones,
              in any file you open in this tab.
            </p>
          </div>

          <div className="mcp-detail">
            <span className="mcp-detail-label">Authentication</span>
            <p className="mcp-detail-copy">
              Pass the copied session token in the{" "}
              <code className="mcp-inline-code">Authorization: Bearer &lt;token&gt;</code> header.
            </p>
          </div>
        </div>

        <div className="mcp-actions">
          {status === "off" || status === "failed" ? (
            <button type="button" className="mcp-button mcp-button-primary" onClick={handleEnable}>
              <Plug aria-hidden="true" />
              Enable MCP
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

          {status === "connecting" || status === "connected" ? (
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
