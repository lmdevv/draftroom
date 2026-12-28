import {
  ClientId,
  maxSharedSelection,
  PageId,
  type CursorChat,
  type LayerId,
  type PeerPresence,
  type Point,
  type PresencePayload,
  type PresenceViewport,
} from "@draftroom/core";
import { collab } from "./collab-client.ts";

const PRESENCE_INTERVAL_MS = 33;

const CHAT_TTL_MS = 6000;

/** Snapshot of all remote peers and any locally connected MCP agent. */
interface PresenceSnapshot {
  readonly peers: readonly PeerPresence[];
}

/**
 * Ephemeral collaborator presence store completely separate from `session.ts`.
 *
 * Presence updates never touch undo history, dirty state, autosave, or local storage.
 * Outgoing cursor/selection/viewport/chat updates coalesce to ~30 Hz (33 ms trailing throttle).
 */
class PresenceStore {
  private readonly remotePeers = new Map<ClientId, PeerPresence>();
  private localAgent: PeerPresence | null = null;
  private localPageId: PageId = PageId.make("canvas");
  private localCursor: Point | null = null;
  private localSelection: readonly LayerId[] = [];
  private localViewport: PresenceViewport | undefined;
  private localChat: CursorChat | null = null;
  private lastSentAt = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private chatExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshotCache: PresenceSnapshot = { peers: [] };

  getSnapshot = (): PresenceSnapshot => this.snapshotCache;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Current local presence payload for initial `Join` handshake. */
  buildLocalPayload(): PresencePayload {
    const info = collab.getSnapshot();

    const activeChat =
      this.localChat !== null && Date.now() - this.localChat.updatedAt < CHAT_TTL_MS
        ? this.localChat
        : null;

    return {
      name: info.name,
      color: info.color,
      kind: "user",
      pageId: this.localPageId,
      cursor: this.localCursor,
      selection: this.localSelection.slice(0, maxSharedSelection),
      ...(this.localViewport !== undefined && { viewport: this.localViewport }),
      ...(activeChat !== null && { chat: activeChat }),
    };
  }

  /** Replace the remote peer list (on `Welcome`, `PresenceSnapshot`, or disconnect). */
  setRemotePeers(peers: readonly PeerPresence[]): void {
    this.remotePeers.clear();
    const myId = collab.getSnapshot().clientId;
    const myAgentId = this.localAgent?.clientId;

    for (const peer of peers) {
      if (peer.clientId === myId || peer.clientId === myAgentId) continue;
      this.remotePeers.set(peer.clientId, peer);
    }

    this.emit();
  }

  /** Apply one incoming `PresenceBroadcast` update. */
  upsertRemotePeer(peer: PeerPresence): void {
    const myId = collab.getSnapshot().clientId;

    if (peer.clientId === myId || peer.clientId === this.localAgent?.clientId) return;
    this.remotePeers.set(peer.clientId, peer);
    this.emit();
  }

  /** Promptly remove a disconnected or timed-out peer. */
  removeRemotePeer(clientId: ClientId): void {
    if (!this.remotePeers.delete(clientId)) return;
    this.emit();
  }

  /** Update local world-space cursor without triggering React re-renders. */
  setLocalCursor(cursor: Point | null): void {
    this.localCursor = cursor;
    this.scheduleFlush();
  }

  /** Read the most recent local world-space cursor (for cursor chat anchoring). */
  getLocalCursor(): Point | null {
    return this.localCursor;
  }

  /** Update local page, selection, and viewport for presence broadcast. */
  setLocalContext(
    pageId: PageId,
    selection: readonly LayerId[],
    viewport: PresenceViewport | undefined,
  ): void {
    this.localPageId = pageId;
    this.localSelection = selection;
    this.localViewport = viewport;
    this.scheduleFlush();
  }

  /** Update ephemeral cursor chat text (clears automatically after TTL). */
  setLocalChat(text: string | null): void {
    if (this.chatExpiryTimer !== null) {
      clearTimeout(this.chatExpiryTimer);
      this.chatExpiryTimer = null;
    }

    const trimmed = text?.slice(0, 200) ?? "";

    if (trimmed.length === 0) {
      this.localChat = null;
      this.scheduleFlush();

      return;
    }

    this.localChat = { text: trimmed, updatedAt: Date.now() };
    this.scheduleFlush();

    this.chatExpiryTimer = setTimeout(() => {
      this.chatExpiryTimer = null;
      this.localChat = null;
      this.scheduleFlush();
    }, CHAT_TTL_MS);
  }

  /**
   * Report a locally connected MCP agent (or `null` when disconnected) so both this tab's
   * avatar bar and remote room participants see the agent in presence.
   */
  setLocalMcpAgent(
    agent: {
      readonly name: string;
      readonly pageId: PageId;
      readonly selection: readonly LayerId[];
    } | null,
  ): void {
    const agentId = ClientId.make(collab.getSnapshot().clientId + ":mcp");

    if (agent === null) {
      if (this.localAgent === null) return;
      this.localAgent = null;
      collab.sendAgentPresence(agentId, null);
      this.emit();

      return;
    }

    const payload: PresencePayload = {
      name: agent.name.slice(0, 80) || "MCP Agent",
      color: "#10b981",
      kind: "mcp",
      pageId: agent.pageId,
      cursor: null,
      selection: agent.selection.slice(0, maxSharedSelection),
    };

    const nextPeer: PeerPresence = { clientId: agentId, ...payload };
    this.localAgent = nextPeer;
    collab.sendAgentPresence(agentId, payload);
    this.emit();
  }

  /** Re-broadcast attached MCP agent presence immediately after joining/reconnecting a room. */
  resyncLocalAgent(): void {
    if (this.localAgent === null) return;

    collab.sendAgentPresence(this.localAgent.clientId, {
      name: this.localAgent.name,
      color: this.localAgent.color,
      kind: "mcp",
      pageId: this.localAgent.pageId,
      cursor: null,
      selection: this.localAgent.selection,
    });
  }

  private scheduleFlush(): void {
    if (!collab.isCollaborative()) return;
    const now = Date.now();
    const elapsed = now - this.lastSentAt;

    if (elapsed >= PRESENCE_INTERVAL_MS) {
      if (this.flushTimer !== null) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }

      this.lastSentAt = now;
      collab.sendPresence(this.buildLocalPayload());

      return;
    }

    if (this.flushTimer !== null) return;

    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.lastSentAt = Date.now();
      collab.sendPresence(this.buildLocalPayload());
    }, PRESENCE_INTERVAL_MS - elapsed);
  }

  private emit(): void {
    const peers: PeerPresence[] = [...this.remotePeers.values()];

    if (this.localAgent !== null) peers.push(this.localAgent);
    this.snapshotCache = { peers };

    for (const listener of this.listeners) listener();
  }
}

/** Singleton ephemeral presence store for live cursors, selections, avatars, and MCP agents. */
export const presence = new PresenceStore();
