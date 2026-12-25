import "./presence.css";
import { useEffect, useRef, type CSSProperties, type ReactElement } from "react";
import { Bot } from "lucide-react";
import {
  clampZoom,
  type Camera,
  type ClientId,
  type PageId,
  type PeerPresence,
  type Point,
  type PresenceViewport,
  type Sheet,
} from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { selectionBounds } from "./viewport.ts";
import { collab } from "./collab-client.ts";

/** Compute a local camera centered on the followed collaborator's viewport center and zoom. */
export function followedCamera(
  viewport: PresenceViewport,
  stageWidth: number,
  stageHeight: number,
): Camera {
  const zoom = clampZoom(viewport.zoom);
  const centerWorldX = (viewport.width / 2 - viewport.x) / viewport.zoom;
  const centerWorldY = (viewport.height / 2 - viewport.y) / viewport.zoom;

  return {
    zoom,
    x: stageWidth / 2 - centerWorldX * zoom,
    y: stageHeight / 2 - centerWorldY * zoom,
  };
}

/** Format a collaborator's visible label, always marking share-link guests as guests. */
export function formatPeerLabel(peer: Pick<PeerPresence, "name" | "isGuest">): string {
  const trimmed = peer.name.trim();
  const base = trimmed.length > 0 ? trimmed : peer.isGuest === true ? "Guest" : "Collaborator";

  if (peer.isGuest !== true) return base;
  const lower = base.toLowerCase();

  if (lower === "guest" || lower.endsWith("(guest)")) return base;

  return base + " (Guest)";
}

function initialsFor(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);

  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "?";
  const second = parts.length > 1 ? (parts[1]?.[0] ?? "") : "";

  return (first + second).toUpperCase();
}

type AvatarsProps = {
  readonly peers: readonly PeerPresence[];
  readonly followingId: ClientId | null;
  readonly onToggleFollow: (peer: PeerPresence) => void;
};

/** Top-right collaborator avatar row including connected MCP agents and viewport follow controls. */
export function PresenceAvatars({
  peers,
  followingId,
  onToggleFollow,
}: AvatarsProps): ReactElement | null {
  if (peers.length === 0) return null;

  const followed = followingId === null ? undefined : peers.find((p) => p.clientId === followingId);

  const followedStyle =
    followed === undefined
      ? undefined
      : ({
          background: followed.color,
          "--peer-color": followed.color,
        } satisfies CSSProperties & { readonly "--peer-color": string });

  const followedLabel = followed === undefined ? undefined : formatPeerLabel(followed);

  return (
    <div className="presence-avatars" data-testid="presence-avatars" aria-label="Collaborators">
      {followed === undefined ? null : (
        <button
          type="button"
          className="presence-following-pill"
          style={followedStyle}
          onClick={() => onToggleFollow(followed)}
          title="Stop following viewport"
        >
          Following {followedLabel}
        </button>
      )}
      {peers.map((peer) => {
        const following = peer.clientId === followingId;
        const canFollow = peer.kind === "user";
        const label = formatPeerLabel(peer);
        const isGuest = peer.isGuest === true;

        const avatarStyle = {
          background: peer.color,
          "--peer-color": peer.color,
        } satisfies CSSProperties & { readonly "--peer-color": string };

        return (
          <button
            key={peer.clientId}
            type="button"
            className="presence-avatar"
            data-peer-avatar={peer.clientId}
            data-peer-kind={peer.kind}
            data-peer-guest={isGuest ? "true" : undefined}
            data-following={following ? "true" : undefined}
            style={avatarStyle}
            aria-label={
              peer.kind === "mcp"
                ? label + " (MCP agent)"
                : following
                  ? "Stop following " + label
                  : "Follow " + label
            }
            title={
              peer.kind === "mcp"
                ? label + " (MCP agent)"
                : following
                  ? "Following " + label + " — click to stop"
                  : label + " — click to follow viewport"
            }
            disabled={!canFollow}
            onClick={() => {
              if (canFollow) onToggleFollow(peer);
            }}
          >
            {peer.kind === "mcp" ? <Bot aria-hidden="true" /> : initialsFor(peer.name)}
            {isGuest ? (
              <span className="presence-avatar-guest-dot" aria-hidden="true">
                G
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

type OverlayProps = {
  readonly peers: readonly PeerPresence[];
  readonly activePageId: PageId;
  readonly sheet: Sheet;
  readonly camera: Camera;
  readonly stage: HTMLElement | null;
  readonly cursorsHidden: boolean;
};

/**
 * Live presence overlay rendering peers' selection outlines, world-accurate cursors with name
 * labels, and ephemeral cursor chat bubbles for collaborators on the active page.
 */
export function PresenceOverlay({
  peers,
  activePageId,
  sheet,
  camera,
  stage,
  cursorsHidden,
}: OverlayProps): ReactElement | null {
  if (!collab.isCollaborative()) return null;

  const onPage = peers.filter((peer) => peer.pageId === activePageId);

  if (onPage.length === 0) return null;

  const scene = indexScene(sheet, stage ?? undefined);

  return (
    <div className="presence-overlay" data-testid="presence-overlay">
      {onPage.flatMap((peer) =>
        peer.selection.flatMap((layerId, idx) => {
          const bounds = selectionBounds(scene, new Set([layerId]));

          if (bounds === undefined) return [];

          const style = {
            left: bounds.x * camera.zoom + camera.x,
            top: bounds.y * camera.zoom + camera.y,
            width: bounds.width * camera.zoom,
            height: bounds.height * camera.zoom,
            "--peer-color": peer.color,
          } satisfies CSSProperties & { readonly "--peer-color": string };

          return [
            <div
              key={"sel-" + peer.clientId + "-" + layerId}
              className="peer-selection-box"
              data-peer-selection={peer.clientId}
              data-layer-id={layerId}
              style={style}
            >
              {idx === 0 ? (
                <span
                  className="peer-selection-label"
                  data-peer-guest={peer.isGuest === true ? "true" : undefined}
                >
                  {formatPeerLabel(peer)}
                </span>
              ) : null}
            </div>,
          ];
        }),
      )}
      {cursorsHidden
        ? null
        : onPage.flatMap((peer) => {
            if (peer.cursor === null) return [];
            const screenX = peer.cursor.x * camera.zoom + camera.x;
            const screenY = peer.cursor.y * camera.zoom + camera.y;
            const chatText = peer.chat?.text.trim() ?? "";

            const style = {
              transform: "translate(" + String(screenX) + "px, " + String(screenY) + "px)",
              "--peer-color": peer.color,
            } satisfies CSSProperties & { readonly "--peer-color": string };

            return [
              <div
                key={"cur-" + peer.clientId}
                className="peer-cursor"
                data-peer-cursor={peer.clientId}
                data-world-x={String(peer.cursor.x)}
                data-world-y={String(peer.cursor.y)}
                style={style}
              >
                <svg
                  className="peer-cursor-arrow"
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M1 1L7.2 16.2L9.8 10.2L15.8 7.6L1 1Z"
                    fill={peer.color}
                    stroke="white"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                </svg>
                <span
                  className="peer-cursor-tag"
                  data-peer-guest={peer.isGuest === true ? "true" : undefined}
                >
                  {formatPeerLabel(peer)}
                </span>
                {chatText.length > 0 ? (
                  <div className="peer-cursor-chat" data-peer-chat={peer.clientId}>
                    {chatText}
                  </div>
                ) : null}
              </div>,
            ];
          })}
    </div>
  );
}

type ChatInputProps = {
  readonly at: Point;
  readonly color: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly onClose: (clear: boolean) => void;
};

/** Floating ephemeral cursor chat input triggered by `/` or canvas right-click. */
export function CursorChatInput({
  at,
  color,
  value,
  onChange,
  onClose,
}: ChatInputProps): ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const style = {
    left: at.x + 14,
    top: at.y + 14,
    "--peer-color": color,
  } satisfies CSSProperties & { readonly "--peer-color": string };

  return (
    <div className="cursor-chat-box" data-testid="cursor-chat-input" style={style}>
      <input
        ref={inputRef}
        type="text"
        aria-label="Cursor chat"
        placeholder="Say something…"
        maxLength={200}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose(true);
          } else if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            onClose(false);
          }
        }}
        onBlur={() => onClose(false)}
      />
    </div>
  );
}
