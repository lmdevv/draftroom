import { Option, Predicate, Redacted, Schema } from "effect";
import {
  applyPatch,
  ClientId,
  ClientMessage,
  OperationSeq,
  PageId,
  rebasePending,
  ServerMessage,
  ServerSeq,
  type AccessRole,
  type ConfirmedPatch,
  type OpId,
  type PatchRejectReason,
  type PeerPresence,
  type PresencePayload,
  type Replica,
  type RoomId,
  type SyncPatch,
} from "@draftroom/core";
import { parseRoomFragment, peerColorFor, type RoomConfig } from "./collab-config.ts";
import { loadCollabState, saveCollabState } from "./collab-storage.ts";

/** Visible multiplayer connection state for the editor header. */
type CollabStatus = "local" | "synced" | "syncing" | "offline";

/** Public snapshot of the collaboration client's connection metadata. */
interface CollabSnapshot {
  readonly status: CollabStatus;
  readonly roomId: RoomId | null;
  readonly role: AccessRole;
  readonly clientId: ClientId;
  readonly name: string;
  readonly color: string;
  readonly pendingCount: number;
  readonly lastSeq: ServerSeq;
}

/** Callbacks supplied by the document session and presence store. */
interface CollabHandlers {
  readonly onRemoteReplica: (replica: Replica, notice?: string) => void;
  readonly onPeersSnapshot: (peers: readonly PeerPresence[]) => void;
  readonly onPeerUpdate: (peer: PeerPresence) => void;
  readonly onPeerLeft: (clientId: ClientId) => void;
  readonly getInitialPresence: () => PresencePayload;
}

const encodeClientMessage = Schema.encodeSync(Schema.fromJsonString(ClientMessage));

const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

function sameOpId(a: OpId, b: OpId): boolean {
  return a.clientId === b.clientId && a.seq === b.seq;
}

function rejectNotice(reason: PatchRejectReason): string {
  switch (reason) {
    case "Unauthorized":
      return "Read-only access: edit reverted";
    case "InvalidPatch":
      return "Edit could not be synced and was reverted";
    case "RateLimited":
      return "Too many edits; please slow down";
    case "PayloadTooLarge":
      return "Edit too large to sync";
  }

  return reason satisfies never;
}

function createInitialClientId(): ClientId {
  return ClientId.make(crypto.randomUUID());
}

/**
 * Stateful browser multiplayer sync controller.
 *
 * Manages WebSocket lifecycle, exponential backoff reconnects, offline patch persistence,
 * optimistic rebasing over server-confirmed patches, and ephemeral presence transport.
 */
class CollabClient {
  private readonly config: RoomConfig | null;
  private readonly clientId: ClientId;
  private readonly name: string;
  private readonly color: string;
  private nextOpSeq: number;
  private lastSeq: ServerSeq;
  private confirmed: Replica | null;
  private pending: SyncPatch[];
  private status: CollabStatus;
  private role: AccessRole = "editor";
  private socket: WebSocket | null = null;
  private joined = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private handlers: CollabHandlers | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshotCache: CollabSnapshot;

  constructor(config: RoomConfig | null) {
    this.config = config;

    if (config === null) {
      this.clientId = createInitialClientId();
      this.name = "Editor";
      this.color = peerColorFor(this.clientId);
      this.nextOpSeq = 1;
      this.lastSeq = ServerSeq.make(0);
      this.confirmed = null;
      this.pending = [];
      this.status = "local";
    } else {
      const saved = loadCollabState(config.roomId);
      this.clientId = saved?.clientId ?? createInitialClientId();
      this.name = config.name;
      this.color = config.color;
      this.nextOpSeq = saved?.nextOpSeq ?? 1;
      this.lastSeq = saved?.lastSeq ?? ServerSeq.make(0);
      this.confirmed = saved?.confirmed ?? null;
      this.pending = saved !== null ? [...saved.pending] : [];
      this.status = "syncing";
    }

    this.snapshotCache = this.buildSnapshot();
  }

  /** True when this tab is bound to a collaborative room. */
  isCollaborative(): boolean {
    return this.config !== null;
  }

  /** Allocate the next unique local `OpId` for a document mutation. */
  allocateOpId(): OpId {
    const opId: OpId = { clientId: this.clientId, seq: OperationSeq.make(this.nextOpSeq) };
    this.nextOpSeq += 1;
    this.persistState();

    return opId;
  }

  /** Returns any hydrated local replica (confirmed + pending rebased) before the first `Welcome`. */
  hydratedReplica(): Replica | null {
    if (this.confirmed === null) return null;

    return rebasePending(this.confirmed, this.pending);
  }

  /** Current snapshot for `useSyncExternalStore`. */
  getSnapshot = (): CollabSnapshot => this.snapshotCache;

  /** Subscribe to connection status / role / pending count changes. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Attach session/presence handlers and open the WebSocket when a room is configured. */
  start(handlers: CollabHandlers): void {
    this.handlers = handlers;

    if (this.config === null) return;

    if ("window" in globalThis) {
      window.addEventListener("online", this.onBrowserOnline);
      window.addEventListener("offline", this.onBrowserOffline);
    }

    this.connect();
  }

  /** Enqueue a newly committed local patch for optimistic sync and offline durability. */
  enqueueLocalPatch(patch: SyncPatch): void {
    if (this.config === null || patch.ops.length === 0) return;
    this.pending.push(patch);
    this.persistState();

    if (this.joined && this.socket !== null && this.socket.readyState === WebSocket.OPEN) {
      this.setStatus("syncing");
      this.sendMessage(ClientMessage.cases.PushPatch.make({ patch }));
    } else {
      this.setStatus("offline");
    }
  }

  /** Send a coalesced ephemeral presence payload when joined to a room. */
  sendPresence(presence: PresencePayload): void {
    if (!this.joined || this.socket === null || this.socket.readyState !== WebSocket.OPEN) return;
    this.sendMessage(ClientMessage.cases.PresenceUpdate.make({ presence }));
  }

  /** Publish or clear presence for a local MCP agent attached to this tab. */
  sendAgentPresence(agentId: ClientId, presence: PresencePayload | null): void {
    if (!this.joined || this.socket === null || this.socket.readyState !== WebSocket.OPEN) return;
    this.sendMessage(ClientMessage.cases.AgentPresence.make({ agentId, presence }));
  }

  /** Close the WebSocket and cancel reconnect timers. */
  stop(): void {
    this.closed = true;
    this.clearTimers();

    if ("window" in globalThis) {
      window.removeEventListener("online", this.onBrowserOnline);
      window.removeEventListener("offline", this.onBrowserOffline);
    }

    this.socket?.close();
    this.socket = null;
    this.joined = false;
  }

  private buildSnapshot(): CollabSnapshot {
    return {
      status: this.status,
      roomId: this.config?.roomId ?? null,
      role: this.role,
      clientId: this.clientId,
      name: this.name,
      color: this.color,
      pendingCount: this.pending.length,
      lastSeq: this.lastSeq,
    };
  }

  private emit(): void {
    this.snapshotCache = this.buildSnapshot();

    for (const listener of this.listeners) listener();
  }

  private setStatus(next: CollabStatus): void {
    if (this.status === next && this.snapshotCache.pendingCount === this.pending.length) return;
    this.status = next;
    this.emit();
  }

  private persistState(): void {
    if (this.config === null) return;

    saveCollabState(this.config.roomId, {
      version: 1,
      clientId: this.clientId,
      nextOpSeq: this.nextOpSeq,
      lastSeq: this.lastSeq,
      confirmed: this.confirmed,
      pending: this.pending,
    });
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private readonly onBrowserOnline = (): void => {
    if (this.closed || this.config === null) return;

    if (this.socket === null || this.socket.readyState === WebSocket.CLOSED) {
      this.reconnectAttempt = 0;
      this.clearTimers();
      this.connect();
    }
  };

  private readonly onBrowserOffline = (): void => {
    if (this.closed || this.config === null) return;
    this.joined = false;
    this.clearTimers();
    this.socket?.close();
    this.socket = null;
    this.handlers?.onPeersSnapshot([]);
    this.setStatus("offline");
  };

  private connect(): void {
    if (this.closed || this.config === null) return;

    if ("navigator" in globalThis && !navigator.onLine) {
      this.setStatus("offline");

      return;
    }

    const config = this.config;
    this.setStatus(this.reconnectAttempt > 0 ? "offline" : "syncing");

    let ws: WebSocket;

    try {
      ws = new WebSocket(config.wsUrl);
    } catch {
      this.scheduleReconnect();

      return;
    }

    this.socket = ws;

    ws.addEventListener("open", () => {
      if (this.socket !== ws) return;
      const presence = this.handlers?.getInitialPresence() ?? this.fallbackPresence();

      this.sendMessage(
        ClientMessage.cases.Join.make({
          roomId: config.roomId,
          clientId: this.clientId,
          token: Redacted.value(config.token),
          lastSeq: this.lastSeq,
          presence,
        }),
      );
    });

    ws.addEventListener("message", (event) => {
      if (this.socket !== ws || !Predicate.isString(event.data)) return;
      this.handleRawMessage(event.data);
    });

    ws.addEventListener("close", (event) => {
      if (this.socket !== ws) return;
      this.socket = null;
      this.joined = false;
      this.clearTimers();
      this.handlers?.onPeersSnapshot([]);

      if (event.code === 4401 || event.code === 4404) {
        this.setStatus("offline");

        return;
      }

      this.scheduleReconnect();
    });

    ws.addEventListener("error", () => {
      // `close` fires immediately after `error` and schedules reconnect.
    });
  }

  private fallbackPresence(): PresencePayload {
    return {
      name: this.name,
      color: this.color,
      kind: "user",
      pageId: PageId.make("canvas"),
      cursor: null,
      selection: [],
    };
  }

  private scheduleReconnect(): void {
    if (this.closed || this.config === null) return;
    this.setStatus("offline");
    const baseMs = Math.min(5000, 250 * 2 ** this.reconnectAttempt);
    const jitterMs = Math.floor(Math.random() * 150);
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, baseMs + jitterMs);
  }

  private sendMessage(message: ClientMessage): void {
    if (this.socket === null || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(encodeClientMessage(message));
  }

  private applyConfirmedPatch(confirmed: ConfirmedPatch): void {
    if (this.confirmed === null) return;

    if (confirmed.serverSeq > this.lastSeq) {
      this.confirmed = applyPatch(this.confirmed, confirmed.patch, confirmed.serverSeq);
      this.lastSeq = confirmed.serverSeq;
    }

    this.pending = this.pending.filter((item) => !sameOpId(item.opId, confirmed.patch.opId));
  }

  private handleRawMessage(raw: string): void {
    const parsed = decodeServerMessage(raw);

    if (Option.isNone(parsed)) return;

    ServerMessage.match(parsed.value, {
      Welcome: ({ role, seq, snapshot, patches, peers }) => {
        this.joined = true;
        this.reconnectAttempt = 0;
        this.role = role;

        if (snapshot !== null) {
          this.confirmed = snapshot;
          this.lastSeq = ServerSeq.make(0);
        }

        for (const item of patches) this.applyConfirmedPatch(item);

        if (seq > this.lastSeq) this.lastSeq = seq;

        // If viewer role, drop any local pending edits that cannot be sent.
        if (role === "viewer" && this.pending.length > 0) {
          this.pending = [];
        }

        this.persistState();

        if (this.confirmed !== null) {
          const effective = rebasePending(this.confirmed, this.pending);
          this.handlers?.onRemoteReplica(effective);
        }

        this.handlers?.onPeersSnapshot(peers);

        // Replay remaining unacknowledged pending patches in order.
        for (const pendingPatch of this.pending) {
          this.sendMessage(ClientMessage.cases.PushPatch.make({ patch: pendingPatch }));
        }

        this.pingTimer = setInterval(() => {
          this.sendMessage(ClientMessage.cases.Ping.make({ t: Date.now() }));
        }, 8_000);

        this.status = this.pending.length === 0 ? "synced" : "syncing";
        this.emit();
      },
      PatchAccepted: ({ confirmed }) => {
        this.applyConfirmedPatch(confirmed);
        this.persistState();

        if (this.confirmed !== null) {
          const effective = rebasePending(this.confirmed, this.pending);
          this.handlers?.onRemoteReplica(effective);
        }

        this.status = this.pending.length === 0 ? "synced" : "syncing";
        this.emit();
      },
      PatchRejected: ({ opId, reason }) => {
        this.pending = this.pending.filter((item) => !sameOpId(item.opId, opId));
        this.persistState();

        if (this.confirmed !== null) {
          const effective = rebasePending(this.confirmed, this.pending);
          this.handlers?.onRemoteReplica(effective, rejectNotice(reason));
        }

        this.status = this.pending.length === 0 ? "synced" : "syncing";
        this.emit();
      },
      PresenceSnapshot: ({ peers }) => {
        this.handlers?.onPeersSnapshot(peers);
      },
      PresenceBroadcast: ({ peer }) => {
        this.handlers?.onPeerUpdate(peer);
      },
      PeerLeft: ({ clientId }) => {
        this.handlers?.onPeerLeft(clientId);
      },
      ServerError: () => {
        this.setStatus("offline");
      },
      Pong: () => {
        // Heartbeat acknowledged.
      },
    });
  }
}

const initialConfig = "window" in globalThis ? parseRoomFragment(window.location.hash) : null;

/** Singleton collaboration client for the active browser tab (inert when no `#room=` is set). */
export const collab = new CollabClient(initialConfig);
