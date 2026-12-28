import { Option, Predicate, Redacted, Schema } from "effect";
import {
  addRoomVersion,
  applyPatch,
  canEditRole,
  canReadCommentAction,
  canReadPatch,
  ClientId,
  ClientMessage,
  colorLinkVersion,
  explicitPatch,
  namesContentSlots,
  namesInstanceSizeOverrides,
  namesItemStyles,
  namesNegativeGap,
  namesNewColorLinks,
  namesSvgGroupStyles,
  normalizeReplica,
  OperationSeq,
  PageId,
  rebasePending,
  renameFills,
  ServerMessage,
  ServerSeq,
  settleSavedLinks,
  sharedRoomVersion,
  storesFillNames,
  UNSTATED_ROOM_VERSION,
  type AccessRole,
  type CommentAuthorId,
  type CommentIdentity,
  type CommentMutation,
  type CommentRejectReason,
  type CommentSeq,
  type CommentThread,
  type ConfirmedCommentEvent,
  type ConfirmedPatch,
  type DesignFile,
  type FillRenames,
  type OpId,
  type PatchRejectReason,
  type PeerPresence,
  type PresencePayload,
  type PrincipalId,
  type Replica,
  type RoomId,
  type RoomVersion,
  type ServerErrorCode,
  type SyncPatch,
} from "@draftroom/core";
import {
  INSECURE_SERVER_MESSAGE,
  isAllowedServerTransport,
  peerColorFor,
  resolveInitialRoomConfig,
  wsUrlToHttpUrl,
  type RoomConfig,
} from "./collab-config.ts";
import {
  openTabStorage,
  type CollabStorageBackend,
  type TabStorageSession,
} from "./collab-storage.ts";
import { desktopKey } from "./desktop-access.ts";
import { cannotShare, commentActionKind, designChangeKinds } from "./older-server.ts";
import type { StorageResult, TabLockProvider } from "./room-database.ts";
import { fetchRoomSharing, getStoredMemberSession } from "./share-client.ts";

/** Maximum encoded UTF-8 byte length of one `PushPatch` frame (matches the server's 64 MiB limit). */
const MAX_SYNC_PATCH_BYTES = 64 * 1024 * 1024;

/**
 * Visible multiplayer connection state for the editor header. `held` means connected to a server
 * that cannot read some of this tab's edits, which wait here.
 */
type CollabStatus = "local" | "synced" | "syncing" | "held" | "offline" | "access-denied";

/** Structured terminal access failure surfaced to the editor UI (distinct from generic offline). */
export interface CollabAccessError {
  readonly code:
    | "invalid"
    | "revoked"
    | "expired"
    | "team_only"
    | "not_found"
    | "rate_limited"
    | "superseded"
    | "outdated"
    | "server_outdated";
  readonly title: string;
  readonly message: string;
}

/** Resolved primary bearer token and optional secondary share link token for auth handshakes. */
type ResolvedAuthTokens = {
  readonly token?: Redacted.Redacted;
  readonly shareToken?: Redacted.Redacted;
};

/** Access and origin of another link to the room that is already open. */
export type RoomLinkAccess = {
  readonly token?: Redacted.Redacted;
  readonly fromMember?: boolean;
};

/** Captured copy of local unsynced edits when read-only access or revocation prevents pushing them. */
interface UnsyncedBackup {
  readonly design: DesignFile;
  readonly reason: string;
}

/** Public snapshot of the collaboration client's connection metadata and resolved identity. */
interface CollabSnapshot {
  readonly status: CollabStatus;
  readonly roomId: RoomId | null;
  readonly wsUrl: string | null;
  readonly httpUrl: string | null;
  readonly role: AccessRole;
  readonly principalId: PrincipalId | null;
  readonly displayName: string | null;
  readonly isAnonymous: boolean;
  readonly clientId: ClientId;
  readonly name: string;
  readonly color: string;
  readonly pendingCount: number;
  readonly lastSeq: ServerSeq;
  readonly storageWarning: string | null;
  /** Why some edits wait in this tab while it is connected. */
  readonly heldWarning: string | null;
  /** Version of the room's server, or null before it first answered. */
  readonly serverVersion: RoomVersion | null;
  /** Whether this person's comments share an author ID with everyone who has the same room link. */
  readonly commentIdentity: CommentIdentity;
  readonly unsyncedBackup: UnsyncedBackup | null;
  /** Unsent edits of an earlier version, which did not save their server. The person decides. */
  readonly unclaimedCount: number;
  readonly accessError: CollabAccessError | null;
  /** The link's sender has a session on this server that this app does not have. */
  readonly needsSignIn: boolean;
  /** False until the room's document has arrived from the server or this browser's saved copy. */
  readonly documentLoaded: boolean;
  /** True while this tab receives every change to the room, so `role` is the real one. */
  readonly connected: boolean;
}

/** Callbacks supplied by the comment store to share the room WebSocket transport. */
export interface CollabCommentHooks {
  readonly getLastCommentSeq: () => CommentSeq;
  readonly onCommentsSync: (payload: {
    readonly selfAuthorId: CommentAuthorId;
    readonly canComment?: boolean;
    readonly commentSeq: CommentSeq;
    readonly threads: readonly CommentThread[] | null;
    readonly events: readonly ConfirmedCommentEvent[];
    readonly ackedOpId?: OpId;
  }) => void;
  readonly onCommentAccepted: (event: ConfirmedCommentEvent) => void;
  readonly onCommentRejected: (opId: OpId, reason: CommentRejectReason, message?: string) => void;
}

/** Callbacks supplied by the document session and presence store. */
interface CollabHandlers {
  /** This tab opens a room that did not start from the document it shows. */
  readonly onJoin?: () => void;
  readonly onRemoteReplica: (replica: Replica, notice?: string) => void;
  /** The next replica uses other names for some fills, so saved undo steps have to follow. */
  readonly onFillsRenamed?: (renames: FillRenames) => void;
  readonly onPeersSnapshot: (peers: readonly PeerPresence[]) => void;
  readonly onPeerUpdate: (peer: PeerPresence) => void;
  readonly onPeerLeft: (clientId: ClientId) => void;
  readonly getInitialPresence: () => PresencePayload;
  readonly onNotice?: (message: string) => void;
}

/** Optional overrides for testing storage failures, lock contention, or custom size limits. */
interface CollabClientOptions {
  readonly maxPatchBytes?: number;
  readonly storageBackend?: CollabStorageBackend;
  readonly lockProvider?: TabLockProvider;
}

/** An operation sent on this connection that the server has not answered. */
type UnansweredOp = {
  readonly kind: "patch" | "comment";
  readonly opId: OpId;
  /** What the operation changes, in words. */
  readonly label: string;
};

/** Edits from `from` onward wait, because later ones may build on the one the server refused. */
type HeldEdits = {
  readonly from: OpId;
  readonly serverVersion: RoomVersion | null;
  readonly warning: string;
};

/** Result of pre-flight checking an encoded `PushPatch` against the sync payload limit. */
type PatchSizeCheck =
  | { readonly ok: true; readonly bytes: number }
  | {
      readonly ok: false;
      readonly bytes: number;
      readonly maxBytes: number;
      readonly message: string;
    };

const encodeClientMessage = Schema.encodeSync(Schema.fromJsonString(ClientMessage));

const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ServerMessage), {
  onExcessProperty: "error",
});

const utf8Encoder = new TextEncoder();

const CONFIRMED_FLUSH_MS = 50;

const roleRank: Record<AccessRole, number> = { viewer: 0, editor: 1, admin: 2 };

/** Access errors that another credential can solve. */
const credentialErrors: ReadonlySet<CollabAccessError["code"]> = new Set([
  "invalid",
  "revoked",
  "expired",
  "team_only",
]);

function sameOpId(a: OpId, b: OpId): boolean {
  return a.clientId === b.clientId && a.seq === b.seq;
}

function formatByteLimit(bytes: number): string {
  const mib = bytes / (1024 * 1024);

  if (mib >= 1) return String(Math.round(mib)) + " MiB";

  return String(Math.round(bytes / 1024)) + " KiB";
}

function rejectNotice(reason: PatchRejectReason): string {
  switch (reason) {
    case "Unauthorized":
      return "Read-only access: your edit could not be synced. Download a copy to keep it.";
    case "InvalidPatch":
      return "Edit could not be synced and was reverted";
    case "RateLimited":
      return "Too many edits; please slow down";
    case "PayloadTooLarge":
      return "Edit too large to sync";
  }

  return reason satisfies never;
}

function mapServerErrorToAccessError(
  code: ServerErrorCode,
  serverMessage: string,
): CollabAccessError | null {
  switch (code) {
    case "InvalidLink":
    case "Unauthorized":
      return {
        code: "invalid",
        title: "Invalid link",
        message:
          serverMessage.length > 0
            ? serverMessage
            : "This share link is invalid or does not grant access to this document.",
      };
    case "LinkRevoked":
    case "AccessRevoked":
      return {
        code: "revoked",
        title: "Access revoked",
        message:
          serverMessage.length > 0
            ? serverMessage
            : "This access link has been revoked by a team Admin.",
      };
    case "LinkExpired":
      return {
        code: "expired",
        title: "Link expired",
        message:
          serverMessage.length > 0
            ? serverMessage
            : "This access link has expired. Ask a team Admin for a new link.",
      };
    case "TeamOnly":
      return {
        code: "team_only",
        title: "Team members only",
        message:
          serverMessage.length > 0
            ? serverMessage
            : "Only team members can access this document. Accept a team invitation to open it.",
      };
    case "RoomNotFound":
      return {
        code: "not_found",
        title: "Document not found",
        message:
          serverMessage.length > 0
            ? serverMessage
            : "This shared document room was not found or is no longer available.",
      };
    case "RateLimited":
      return {
        code: "rate_limited",
        title: "Too many attempts",
        message:
          serverMessage.length > 0
            ? serverMessage
            : "Too many access attempts. Please wait a moment before trying again.",
      };
    // The server still holds this tab's dropped connection. Reconnecting works once it times out.
    case "ClientIdInUse":
    case "InvalidMessage":
    case "InternalError":
      return null;
  }

  return code satisfies never;
}

function fallbackCloseAccessError(closeCode: number): CollabAccessError | null {
  if (closeCode === 4404) {
    return {
      code: "not_found",
      title: "Document not found",
      message: "This shared document room was not found or is no longer available.",
    };
  }

  if (closeCode === 4403) {
    return {
      code: "revoked",
      title: "Access revoked",
      message: "You no longer have permission to access this document.",
    };
  }

  if (closeCode === 4401) {
    return {
      code: "invalid",
      title: "Invalid or revoked link",
      message: "This access link is invalid, revoked, or expired.",
    };
  }

  if (closeCode === 4000) {
    return {
      code: "superseded",
      title: "Open in another tab",
      message: "This document was opened in another tab. Reload this tab to edit here.",
    };
  }

  if (closeCode === 4429) {
    return {
      code: "rate_limited",
      title: "Too many attempts",
      message: "Too many access attempts. Please wait a moment before trying again.",
    };
  }

  return null;
}

/** Credentials for a room, preferring a saved member session unless the config names its own. */
function authTokensFor(config: RoomConfig): ResolvedAuthTokens {
  const { token, shareToken } = config;

  if (token !== undefined && config.tokenKind === "link") return { token };

  // Preserve a tab's explicit member session token so two tabs on the same origin can hold separate identities.
  if (token !== undefined && config.tokenKind === "member") {
    return shareToken !== undefined ? { token, shareToken } : { token };
  }

  const storedSession = getStoredMemberSession(config.httpUrl);

  if (storedSession !== null) {
    const secondaryShare =
      shareToken ??
      (token !== undefined && Redacted.value(token) !== Redacted.value(storedSession.sessionToken)
        ? token
        : undefined);

    return secondaryShare !== undefined
      ? { token: storedSession.sessionToken, shareToken: secondaryShare }
      : { token: storedSession.sessionToken };
  }

  if (token !== undefined) return shareToken !== undefined ? { token, shareToken } : { token };

  return shareToken !== undefined ? { shareToken } : {};
}

function createInitialClientId(): ClientId {
  return ClientId.make(crypto.randomUUID());
}

/**
 * Stateful browser multiplayer sync controller.
 *
 * Manages per-tab Web Lock identity, IndexedDB offline durability, WebSocket lifecycle,
 * exponential backoff reconnects, pre-send size validation, optimistic rebasing over
 * server-confirmed patches, viewer-downgrade and revocation backup capture, and ephemeral
 * presence transport.
 */
export class CollabClient {
  private config: RoomConfig | null;
  private options: CollabClientOptions;
  private clientId: ClientId;
  private name: string;
  private color: string;
  private nextOpSeq: number;
  private lastSeq: ServerSeq;
  private confirmed: Replica | null;
  /** Set while joining to replace `confirmed` with a full copy. */
  private needsFullCopy = false;
  private pending: SyncPatch[];
  private status: CollabStatus;
  private role: AccessRole = "editor";
  private principalId: PrincipalId | null = null;
  private displayName: string | null = null;
  private isAnonymous = false;
  private storageWarning: string | null = null;
  private unsyncedBackup: UnsyncedBackup | null = null;
  /** The edits in `unsyncedBackup`. They stay saved, because other access can still send them. */
  private refused: SyncPatch[] = [];
  private accessError: CollabAccessError | null = null;
  private serverVersion: RoomVersion | null = null;
  /**
   * Version that this app and the server had in common when `confirmed` arrived in full. Later
   * changes build on that copy.
   */
  private copyVersion: RoomVersion | null = null;
  private commentIdentity: CommentIdentity = "personal";
  /** Oldest first. The server answers in order, so the first one is what it could not read. */
  private unanswered: UnansweredOp[] = [];
  private held: HeldEdits | null = null;
  private socket: WebSocket | null = null;
  private joined = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private confirmedFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private lastConfirmedFlush = 0;
  private closed = false;
  private startGeneration = 0;
  private tabStorage: TabStorageSession | null = null;
  private unclaimedSent = false;
  private lastStorageWrite: Promise<unknown> = Promise.resolve();
  private handlers: CollabHandlers | null = null;
  private commentHooks: CollabCommentHooks | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshotCache: CollabSnapshot;

  constructor(config: RoomConfig | null, options: CollabClientOptions = {}) {
    this.config = config;
    this.options = options;
    this.clientId = createInitialClientId();
    this.name = config?.name ?? "Editor";
    this.color = config?.color ?? peerColorFor(this.clientId);
    this.nextOpSeq = 1;
    this.lastSeq = ServerSeq.make(0);
    this.confirmed = null;
    this.copyVersion = null;
    this.pending = [];
    this.status = config === null ? "local" : "syncing";
    this.snapshotCache = this.buildSnapshot();
  }

  /** True when this tab is bound to a collaborative room. */
  isCollaborative(): boolean {
    return this.config !== null;
  }

  /** True when this tab is in a collaborative room with read-only (`viewer`) permissions. */
  isReadOnly(): boolean {
    return this.config !== null && !canEditRole(this.role);
  }

  /** Return the currently active `RoomConfig`, if any (keeps tokens wrapped in `Redacted`). */
  getConfig(): RoomConfig | null {
    return this.config;
  }

  /**
   * Resolve the best active bearer credential and optional secondary share token for HTTP sharing
   * API calls and WebSocket `Join` handshakes. Prefers a saved member session for the server.
   */
  resolveAuthTokens(): ResolvedAuthTokens {
    return this.config === null ? {} : authTokensFor(this.config);
  }

  /** Register editor session/presence handlers without immediately starting a room socket. */
  attachHandlers(handlers: CollabHandlers): void {
    this.handlers = handlers;
  }

  /** Reconfigure this client for a different room or return to standalone mode (clears live sockets/locks). */
  reconfigure(config: RoomConfig | null, options: CollabClientOptions = {}): void {
    this.stop();
    this.closed = false;
    this.config = config;
    this.options = options;
    this.clientId = createInitialClientId();
    this.name = config?.name ?? "Editor";
    this.color = config?.color ?? peerColorFor(this.clientId);
    this.nextOpSeq = 1;
    this.lastSeq = ServerSeq.make(0);
    this.confirmed = null;
    this.copyVersion = null;
    this.needsFullCopy = false;
    this.pending = [];
    this.role = "editor";
    this.principalId = null;
    this.displayName = null;
    this.isAnonymous = false;
    this.storageWarning = null;
    this.unsyncedBackup = null;
    this.refused = [];
    this.accessError = null;
    this.serverVersion = null;
    this.commentIdentity = "personal";
    this.unanswered = [];
    this.held = null;
    this.status = config === null ? "local" : "syncing";
    this.emit();
  }

  /**
   * Single unified entry point to open a collaborative room from a `RoomConfig`.
   * Works identically from URL fragments, the Share dialog (local -> room upload), accepted
   * invitations, and the Electron desktop shell without relying on `location.hash`.
   */
  async openRoom(
    config: RoomConfig,
    options?: {
      readonly initialReplica?: Replica;
      readonly handlers?: CollabHandlers;
      readonly clientOptions?: CollabClientOptions;
    },
  ): Promise<void> {
    const activeHandlers = options?.handlers ?? this.handlers;
    this.reconfigure(config, options?.clientOptions ?? this.options);

    if (options?.initialReplica === undefined) activeHandlers?.onJoin?.();
    else this.confirmed = options.initialReplica;

    if (activeHandlers !== null) {
      await this.start(activeHandlers);
    }
  }

  /** Leave the active collaborative room cleanly and return to standalone local mode. */
  leaveRoom(): void {
    this.reconfigure(null, this.options);
    this.handlers?.onPeersSnapshot([]);
  }

  /**
   * Allocate the next unique local `OpId` for a document mutation.
   * Never serializes the confirmed replica.
   */
  allocateOpId(): OpId {
    const opId: OpId = { clientId: this.clientId, seq: OperationSeq.make(this.nextOpSeq) };
    this.nextOpSeq += 1;

    return opId;
  }

  /** Check whether an encoded `PushPatch` fits within the server's post-Join payload limit. */
  checkPatchSize(edit: SyncPatch): PatchSizeCheck {
    const maxBytes = this.options.maxPatchBytes ?? MAX_SYNC_PATCH_BYTES;
    const patch = this.forServer(edit);
    const encoded = encodeClientMessage(ClientMessage.cases.PushPatch.make({ patch }));
    const bytes = utf8Encoder.encode(encoded).byteLength;

    if (bytes > maxBytes) {
      return {
        ok: false,
        bytes,
        maxBytes,
        message:
          "Edit exceeds the " +
          formatByteLimit(maxBytes) +
          " sync limit and was not sent. Other edits will keep syncing.",
      };
    }

    return { ok: true, bytes };
  }

  /** Current snapshot for `useSyncExternalStore`. */
  getSnapshot = (): CollabSnapshot => this.snapshotCache;

  /** Subscribe to connection status / role / pending / warning / error changes. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Dismiss the unsynced backup banner after the user downloads or acknowledges it. */
  clearUnsyncedBackup(): void {
    if (this.unsyncedBackup === null) return;
    this.unsyncedBackup = null;
    this.refused = [];
    void this.persistTabQueue();
    this.emit();
  }

  /**
   * Use another link to the open room if its token gives more rights than this tab has now. Unsent
   * edits stay and are sent with the new rights. Returns the config to remember, if it changed.
   */
  async offerLink(link: RoomLinkAccess): Promise<RoomConfig | null> {
    const generation = this.startGeneration;
    let offered: RoomConfig | null = null;

    if (this.config === null) return null;

    if (link.fromMember === true && this.config.fromMember !== true) {
      offered = { ...this.config, fromMember: true };
      this.config = offered;
      this.emit();
    }

    if (link.token === undefined) return offered;
    const newToken = link.token;
    const { config } = this;

    const known = [config.token, config.shareToken].some(
      (token) => token !== undefined && Redacted.value(token) === Redacted.value(newToken),
    );

    if (this.accessError === null ? known : !credentialErrors.has(this.accessError.code))
      return offered;

    const current = this.accessError === null ? roleRank[this.role] : -1;
    const { tokenKind: _kind, shareToken: _share, ...room } = config;
    const withSession: RoomConfig = { ...room, token: newToken };
    const linkOnly: RoomConfig = { ...withSession, tokenKind: "link" };

    // A session of another team would hide what the link itself allows.
    const candidates =
      getStoredMemberSession(config.httpUrl) === null ? [withSession] : [withSession, linkOnly];

    const ranked = await Promise.all(
      candidates.map(async (candidate) => {
        const { httpUrl, roomId } = candidate;
        const sharing = await fetchRoomSharing({ httpUrl, roomId, ...authTokensFor(candidate) });

        return { candidate, rank: sharing.ok ? roleRank[sharing.data.currentUser.role] : -1 };
      }),
    );

    // The tab can have left the room or changed its access meanwhile.
    if (generation !== this.startGeneration || this.config !== config) return offered;

    const best = ranked.reduce((left, right) => (right.rank > left.rank ? right : left));

    if (best.rank <= current) return offered;
    this.changeAccess(best.candidate);

    return best.candidate;
  }

  /** Send the edits that an earlier version saved without their server to this room. */
  async sendUnclaimedPatches(): Promise<void> {
    const unclaimed = this.tabStorage?.unclaimed ?? null;

    if (unclaimed === null || this.unclaimedSent || !canEditRole(this.role)) return;
    this.unclaimedSent = true;
    const base = unclaimed.room?.confirmed ?? null;

    // These edits name fills as the old copy did, which can differ from this one.
    const edits =
      base === null || this.confirmed === null
        ? unclaimed.edits
        : renameFills(base, this.confirmed).patches(unclaimed.edits);

    this.pending.push(...edits);

    if (this.confirmed !== null) {
      this.handlers?.onRemoteReplica(rebasePending(this.confirmed, this.pending));
    }

    if (this.joined) {
      this.status = this.joinedStatus();

      for (const patch of edits) this.sendUnlessHeld(patch);
    }

    this.emit();

    if ((await this.persistTabQueue()).ok) await unclaimed.forget();
  }

  /** The document with the unclaimed edits, or null while no copy of the room is here. */
  unclaimedDesign(): DesignFile | null {
    const unclaimed = this.tabStorage?.unclaimed ?? null;
    const base = unclaimed?.room?.confirmed ?? this.confirmed;

    if (unclaimed === null || base === null) return null;

    return normalizeReplica(rebasePending(settleSavedLinks(base), unclaimed.edits));
  }

  /** Rejoin the open room with the member session that was just saved for its server. */
  switchToMemberSession(): void {
    if (this.config === null) return;
    const { tokenKind: _kind, ...config } = this.config;
    this.changeAccess(config);
  }

  private changeAccess(config: RoomConfig): void {
    this.config = config;
    this.accessError = null;
    this.pending = this.unsentEdits();
    this.refused = [];
    this.unsyncedBackup = null;
    this.joined = false;
    this.reconnectAttempt = 0;
    this.clearTimers();
    const { socket } = this;
    this.socket = null;
    socket?.close();
    this.handlers?.onPeersSnapshot([]);
    void this.persistTabQueue();
    this.connect();
    this.emit();
  }

  /**
   * Attach session/presence handlers, acquire this tab's exclusive Web Lock identity from
   * IndexedDB (adopting any closed tab's offline queue), and open the WebSocket.
   */
  async start(handlers: CollabHandlers): Promise<void> {
    this.handlers = handlers;
    this.closed = false;

    if (this.config === null) return;

    const config = this.config;
    const generation = ++this.startGeneration;

    if ("window" in globalThis) {
      window.addEventListener("online", this.onBrowserOnline);
      window.addEventListener("offline", this.onBrowserOffline);
    }

    const room = { server: wsUrlToHttpUrl(config.wsUrl), roomId: config.roomId };

    const tabSession = await openTabStorage(room, {
      ...(this.options.storageBackend !== undefined && { backend: this.options.storageBackend }),
      ...(this.options.lockProvider !== undefined && { locks: this.options.lockProvider }),
    });

    if (generation !== this.startGeneration) {
      tabSession.release();

      return;
    }

    this.tabStorage = tabSession;
    this.unclaimedSent = false;
    const earlyEdits = this.pending;

    // Early edits keep their temporary client ID. The saved counter always belongs to the adopted ID.
    this.clientId = tabSession.clientId;
    this.nextOpSeq = tabSession.nextOpSeq;
    this.pending = [...tabSession.pending, ...earlyEdits];

    if (earlyEdits.length > 0) void this.persistTabQueue();

    if (tabSession.confirmed !== null && this.confirmed === null) {
      this.confirmed = settleSavedLinks(tabSession.confirmed);
      this.copyVersion = tabSession.copyVersion;
      this.lastSeq = tabSession.lastSeq;
      const effective = rebasePending(this.confirmed, this.pending);
      handlers.onRemoteReplica(effective);
    }

    if (tabSession.initialSaveError !== null) {
      this.reportStorageFailure(tabSession.initialSaveError);
    }

    this.emit();
    this.connect();
  }

  /**
   * Enqueue a newly committed local patch for optimistic sync and IndexedDB durability.
   * Returns `false` (without enqueueing) if the patch exceeds the maximum payload size.
   */
  enqueueLocalPatch(edit: SyncPatch): boolean {
    if (this.config === null || edit.ops.length === 0) return true;
    // A patch that is sent again must be the same, so decide what it says only once.
    const patch = this.forServer(edit);

    const sizeCheck = this.checkPatchSize(patch);

    if (!sizeCheck.ok) {
      this.handlers?.onNotice?.(sizeCheck.message);

      return false;
    }

    this.pending.push(patch);
    void this.persistTabQueue();

    if (this.joined && this.socket !== null && this.socket.readyState === WebSocket.OPEN) {
      this.sendUnlessHeld(patch);
      this.setStatus(this.joinedStatus());
    } else if (this.accessError === null) {
      this.setStatus("offline");
    }

    return true;
  }

  /** Attach or detach comment-channel transport hooks sharing this room's WebSocket. */
  setCommentHooks(hooks: CollabCommentHooks | null): void {
    this.commentHooks = hooks;
  }

  /**
   * Send an idempotent comment mutation if the room socket is joined and the server can read it.
   * A server closes the connection at anything it cannot read.
   */
  sendCommentMutation(mutation: CommentMutation): boolean {
    if (!this.joined || this.socket === null || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }

    if (this.serverVersion !== null && !canReadCommentAction(this.serverVersion, mutation.action)) {
      return false;
    }

    this.unanswered.push({
      kind: "comment",
      opId: mutation.opId,
      label: commentActionKind(mutation.action),
    });
    this.sendMessage(ClientMessage.cases.PushComment.make({ mutation }));

    return true;
  }

  /** Request incremental or full comment catch-up from `lastCommentSeq`. */
  requestCommentSync(lastCommentSeq: CommentSeq): void {
    if (!this.joined || this.socket === null || this.socket.readyState !== WebSocket.OPEN) return;
    this.sendMessage(ClientMessage.cases.SyncComments.make({ lastCommentSeq }));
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

  /** Wait for any pending IndexedDB room snapshot or offline patch queue writes to complete. */
  async flushStorage(): Promise<void> {
    if (this.confirmedFlushTimer !== null) this.flushConfirmed();
    await this.lastStorageWrite;
  }

  /** Close the WebSocket, cancel reconnect timers, and release this tab's exclusive Web Lock. */
  stop(): void {
    if (this.confirmedFlushTimer !== null) this.flushConfirmed();
    this.closed = true;
    this.startGeneration += 1;
    this.clearTimers();

    if ("window" in globalThis) {
      window.removeEventListener("online", this.onBrowserOnline);
      window.removeEventListener("offline", this.onBrowserOffline);
    }

    this.socket?.close();
    this.socket = null;
    this.joined = false;
    this.tabStorage?.release();
    this.tabStorage = null;
  }

  /** Process one raw server frame (also exposed for deterministic unit testing). */
  receiveServerMessage(raw: string): void {
    this.handleRawMessage(raw);
  }

  private buildSnapshot(): CollabSnapshot {
    return {
      status: this.status,
      roomId: this.config?.roomId ?? null,
      wsUrl: this.config?.wsUrl ?? null,
      httpUrl: this.config?.httpUrl ?? null,
      role: this.role,
      principalId: this.principalId,
      displayName: this.displayName,
      isAnonymous: this.isAnonymous,
      clientId: this.clientId,
      name: this.name,
      color: this.color,
      pendingCount: this.pending.length,
      lastSeq: this.lastSeq,
      storageWarning: this.storageWarning,
      heldWarning: this.held?.warning ?? null,
      serverVersion: this.serverVersion,
      commentIdentity: this.commentIdentity,
      unsyncedBackup: this.unsyncedBackup,
      unclaimedCount: this.unclaimedSent ? 0 : (this.tabStorage?.unclaimed?.edits.length ?? 0),
      accessError: this.accessError,
      needsSignIn: this.needsSignIn(),
      documentLoaded: this.confirmed !== null,
      connected: this.joined,
    };
  }

  private needsSignIn(): boolean {
    if (this.config?.fromMember !== true) return false;

    if (getStoredMemberSession(this.config.httpUrl) !== null) return false;

    return this.accessError === null
      ? !canEditRole(this.role)
      : credentialErrors.has(this.accessError.code);
  }

  /** Edits to keep on this computer. Refused edits can still be waiting for their own answer. */
  private unsentEdits(): SyncPatch[] {
    const { refused } = this;

    return [
      ...refused,
      ...this.pending.filter((item) => !refused.some((old) => sameOpId(old.opId, item.opId))),
    ];
  }

  private emit(): void {
    this.snapshotCache = this.buildSnapshot();

    for (const listener of this.listeners) listener();
  }

  /** Status while connected to the room. */
  private joinedStatus(): CollabStatus {
    if (this.pending.length === 0) return "synced";

    return this.held === null ? "syncing" : "held";
  }

  /** Edits after a held one wait with it, so that the server gets them in order. */
  private sendUnlessHeld(patch: SyncPatch): void {
    if (this.held === null && this.readable(patch)) this.sendPatch(patch);
  }

  /** Tell a server that does not know what else ends with a color token, or that is not known yet. */
  private forServer(patch: SyncPatch): SyncPatch {
    const version = this.serverVersion ?? this.copyVersion ?? UNSTATED_ROOM_VERSION;
    const room = version >= colorLinkVersion ? null : this.roomWithEdits();

    return room === null ? patch : explicitPatch(room, patch);
  }

  /** The room with every edit of this tab, or null while no copy of the room is here. */
  private readonly roomWithEdits = (): Replica | null =>
    this.confirmed === null ? null : rebasePending(this.confirmed, this.pending);

  /** Hold a patch that the server is known not to read, and everything after it. */
  private readable(patch: SyncPatch): boolean {
    const { serverVersion } = this;

    if (serverVersion === null || canReadPatch(serverVersion, patch, this.roomWithEdits))
      return true;

    this.held = {
      from: patch.opId,
      serverVersion,
      warning: cannotShare(
        namesSvgGroupStyles(patch, this.roomWithEdits)
          ? "SVG styles"
          : namesNegativeGap(patch)
            ? "negative gaps"
            : namesInstanceSizeOverrides(patch)
              ? "instance size overrides"
              : namesContentSlots(patch)
                ? "component slots"
                : namesItemStyles(patch)
                  ? "margins and other placement styles"
                  : namesNewColorLinks(patch, this.roomWithEdits)
                    ? "color token links"
                    : "linked shader colors and new shader values",
        serverVersion,
      ),
    };

    return false;
  }

  private sendPatch(patch: SyncPatch): void {
    this.unanswered.push({
      kind: "patch",
      opId: patch.opId,
      label: designChangeKinds(patch.ops, this.roomWithEdits),
    });
    this.sendMessage(ClientMessage.cases.PushPatch.make({ patch }));
  }

  /** The server read this operation and everything sent before it. */
  private markAnswered(opId: OpId): void {
    const index = this.unanswered.findIndex((item) => sameOpId(item.opId, opId));

    if (index >= 0) this.unanswered.splice(0, index + 1);
  }

  /**
   * The server could not read a message and is closing the connection. Sending the same message
   * again would only repeat that, so a comment is dropped and design edits wait in this tab.
   */
  private handleUnreadable(): void {
    const [refused] = this.unanswered;
    this.unanswered = [];
    this.joined = false;

    if (refused === undefined) {
      this.stopForUpdate({
        code: "server_outdated",
        title: "Server update needed",
        message:
          "This room's server runs an older version of Draftroom that cannot work with this one. Ask its owner to update it. Unsynced edits are kept.",
      });

      return;
    }

    const message = cannotShare(refused.label, this.serverVersion);

    if (refused.kind === "comment") {
      this.commentHooks?.onCommentRejected(refused.opId, "InvalidComment", message);
    } else {
      this.held = { from: refused.opId, serverVersion: this.serverVersion, warning: message };
    }

    this.setStatus("offline");
  }

  private setStatus(next: CollabStatus): void {
    const unchanged =
      this.status === next &&
      this.snapshotCache.pendingCount === this.pending.length &&
      this.snapshotCache.connected === this.joined;

    if (unchanged) return;
    this.status = next;
    this.emit();
  }

  /** Offer the unsent edits as a copy. They also stay saved, for when access is back. */
  private captureUnsyncedBackupIfNeeded(reason: string): boolean {
    if (this.pending.length === 0) return false;
    this.refused = this.unsentEdits();

    if (this.confirmed !== null) {
      const unsynced = normalizeReplica(rebasePending(this.confirmed, this.pending));
      this.unsyncedBackup ??= { design: unsynced, reason };
    }

    this.pending = [];
    this.held = null;
    void this.persistTabQueue();

    return true;
  }

  private handleStorageResult(result: StorageResult): void {
    if (result.ok) {
      if (this.storageWarning !== null) {
        this.storageWarning = null;
        this.emit();
      }

      return;
    }

    this.reportStorageFailure(result.reason);
  }

  private reportStorageFailure(reason: string): void {
    const warning =
      "Could not save offline edits (" + reason + "). Download a copy before closing.";

    this.storageWarning = warning;
    this.emit();
    this.handlers?.onNotice?.(warning);
  }

  private persistTabQueue(): Promise<StorageResult> {
    if (this.config === null || this.tabStorage === null) {
      return Promise.resolve({ ok: false, reason: "No room is open" });
    }

    const storage = this.tabStorage;
    const seq = this.nextOpSeq;
    const pendingCopy = this.unsentEdits();

    const write = (async () => {
      const result = await storage.saveTabQueue(seq, pendingCopy);
      this.handleStorageResult(result);

      return result;
    })();

    this.lastStorageWrite = this.lastStorageWrite.then(
      () => write,
      () => write,
    );

    return write;
  }

  private persistRoomSnapshot(): void {
    if (this.config === null || this.tabStorage === null) return;
    const storage = this.tabStorage;
    const seq = this.lastSeq;
    const { confirmed, copyVersion } = this;

    const write = (async () => {
      const result = await storage.saveRoomSnapshot(seq, confirmed, copyVersion);
      this.handleStorageResult(result);
    })();

    this.lastStorageWrite = this.lastStorageWrite.then(
      () => write,
      () => write,
    );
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

  /** Leave the room until one side is updated. */
  private stopForUpdate(error: CollabAccessError): void {
    this.accessError = error;

    // The queue stays saved, because the updated version can still send it.
    if (this.pending.length > 0 && this.confirmed !== null) {
      this.unsyncedBackup ??= {
        design: normalizeReplica(rebasePending(this.confirmed, this.pending)),
        reason: error.message,
      };
    }

    const socket = this.socket;
    this.socket = null;
    this.joined = false;
    this.clearTimers();
    socket?.close();
    this.handlers?.onPeersSnapshot([]);
    this.role = "viewer";
    this.status = "access-denied";
    this.emit();
  }

  private readonly onBrowserOnline = (): void => {
    if (this.closed || this.config === null || this.accessError !== null) return;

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

    if (this.accessError === null) this.setStatus("offline");
  };

  private connect(): void {
    if (this.closed || this.config === null) return;

    const config = this.config;

    if (!isAllowedServerTransport(config.wsUrl)) {
      this.accessError = {
        code: "invalid",
        title: "Insecure connection blocked",
        message: INSECURE_SERVER_MESSAGE,
      };
      this.role = "viewer";
      this.status = "access-denied";
      this.emit();

      return;
    }

    this.setStatus(this.reconnectAttempt > 0 ? "offline" : "syncing");

    let ws: WebSocket;

    try {
      ws = new WebSocket(addRoomVersion(config.wsUrl));
    } catch {
      this.scheduleReconnect();

      return;
    }

    this.socket = ws;
    this.unanswered = [];

    ws.addEventListener("open", () => {
      if (this.socket !== ws) return;
      const presence = this.handlers?.getInitialPresence() ?? this.fallbackPresence();
      const lastCommentSeq = this.commentHooks?.getLastCommentSeq();
      const auth = this.resolveAuthTokens();

      this.sendMessage(
        ClientMessage.cases.Join.make({
          roomId: config.roomId,
          clientId: this.clientId,
          ...(auth.token !== undefined && { token: Redacted.value(auth.token) }),
          ...(auth.shareToken !== undefined && { shareToken: Redacted.value(auth.shareToken) }),
          lastSeq: this.needsFullCopy ? ServerSeq.make(0) : this.lastSeq,
          ...(lastCommentSeq !== undefined && { lastCommentSeq }),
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

      const fallbackError = fallbackCloseAccessError(event.code);

      if (fallbackError !== null || this.accessError !== null) {
        this.accessError ??= fallbackError;

        if (this.accessError !== null) {
          const hadPending = this.captureUnsyncedBackupIfNeeded(
            this.accessError.message + " Download a copy to keep your unsynced edits.",
          );

          if (hadPending && this.confirmed !== null) {
            this.handlers?.onRemoteReplica(this.confirmed, this.accessError.message);
          }

          this.role = "viewer";
          this.status = "access-denied";
          this.emit();

          return;
        }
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
    if (this.closed || this.config === null || this.accessError !== null) return;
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

  private applyConfirmedPatch(confirmed: ConfirmedPatch): boolean {
    if (this.confirmed === null) return false;
    let changed = false;

    if (confirmed.serverSeq > this.lastSeq) {
      this.confirmed = applyPatch(this.confirmed, confirmed.patch, confirmed.serverSeq);
      this.lastSeq = confirmed.serverSeq;
      changed = true;
    }

    const beforeLen = this.pending.length;
    this.pending = this.pending.filter((item) => !sameOpId(item.opId, confirmed.patch.opId));
    this.refused = this.refused.filter((item) => !sameOpId(item.opId, confirmed.patch.opId));
    this.releaseHeld();

    return changed || this.pending.length !== beforeLen;
  }

  /** Stop holding edits once the refused one is gone. */
  private releaseHeld(): void {
    const { held } = this;

    if (held !== null && !this.pending.some((item) => sameOpId(item.opId, held.from))) {
      this.held = null;
    }
  }

  /** Publish at once when idle. In a burst, publish every 50 ms instead of once per patch. */
  private scheduleConfirmedFlush(): void {
    if (this.confirmedFlushTimer !== null) return;
    const wait = this.lastConfirmedFlush + CONFIRMED_FLUSH_MS - Date.now();

    if (wait <= 0) {
      this.flushConfirmed();

      return;
    }

    this.confirmedFlushTimer = setTimeout(() => this.flushConfirmed(), wait);
  }

  /** Rebase, save and publish everything confirmed since the last flush. */
  private flushConfirmed(): void {
    this.cancelConfirmedFlush();
    this.lastConfirmedFlush = Date.now();
    this.persistRoomSnapshot();
    void this.persistTabQueue();

    if (this.confirmed !== null)
      this.handlers?.onRemoteReplica(rebasePending(this.confirmed, this.pending));

    if (this.joined) this.status = this.joinedStatus();
    this.emit();
  }

  private cancelConfirmedFlush(): void {
    if (this.confirmedFlushTimer === null) return;
    clearTimeout(this.confirmedFlushTimer);
    this.confirmedFlushTimer = null;
  }

  /** Join again at once to receive the whole document. Waiting edits stay in the queue. */
  private rejoinForFullCopy(): void {
    this.needsFullCopy = true;
    const socket = this.socket;
    this.socket = null;
    this.clearTimers();
    socket?.close();
    this.connect();
  }

  /** Point waiting edits and undo steps at the names that the server's copy uses for its fills. */
  private followFillNames(snapshot: Replica, patches: readonly ConfirmedPatch[]): void {
    if (this.confirmed === null || storesFillNames(this.copyVersion ?? UNSTATED_ROOM_VERSION))
      return;

    // Compare the same moment of both copies when the server still has it.
    const same = patches
      .filter(({ serverSeq }) => serverSeq <= this.lastSeq)
      .reduce((room, { patch, serverSeq }) => applyPatch(room, patch, serverSeq), snapshot);

    const renames = renameFills(this.confirmed, same);
    this.pending = [...renames.patches(this.pending)];
    this.refused = [...renames.patches(this.refused)];
    this.handlers?.onFillsRenamed?.(renames);
  }

  private handleRawMessage(raw: string): void {
    const parsed = decodeServerMessage(raw);

    // Skipping a message this version cannot read would let the document drift from the room.
    if (Option.isNone(parsed)) {
      this.stopForUpdate({
        code: "outdated",
        title: "Update needed",
        message:
          "This room uses a newer version of Draftroom. Reload to continue. Unsynced edits are kept.",
      });

      return;
    }

    ServerMessage.match(parsed.value, {
      Welcome: ({
        role,
        principalId,
        displayName,
        isAnonymous,
        seq,
        snapshot,
        patches,
        peers,
        roomVersion = UNSTATED_ROOM_VERSION,
        commentIdentity = "personal",
      }) => {
        const version = sharedRoomVersion(roomVersion);

        // Servers of another version may store more than the one this copy is from. Patches alone
        // would keep the difference, and nobody would notice.
        if (
          snapshot === null &&
          this.confirmed !== null &&
          this.copyVersion !== version &&
          !this.needsFullCopy
        ) {
          this.rejoinForFullCopy();

          return;
        }

        this.needsFullCopy = false;

        // An updated server may read what the old one refused.
        if (this.held !== null && this.held.serverVersion !== roomVersion) this.held = null;
        this.serverVersion = roomVersion;
        this.commentIdentity = commentIdentity;
        this.joined = true;
        this.reconnectAttempt = 0;
        this.role = role;
        this.principalId = principalId ?? null;
        this.displayName = displayName ?? null;
        this.isAnonymous = isAnonymous ?? false;
        this.accessError = null;

        if (displayName !== undefined && displayName.length > 0) {
          this.name = displayName;
        }

        let roomChanged = false;

        if (snapshot !== null) {
          this.followFillNames(snapshot, patches);
          this.confirmed = settleSavedLinks(snapshot);
          this.copyVersion = version;
          this.lastSeq = ServerSeq.make(0);
          roomChanged = true;
        }

        for (const item of patches) {
          if (this.applyConfirmedPatch(item)) roomChanged = true;
        }

        if (seq > this.lastSeq) {
          this.lastSeq = seq;
          roomChanged = true;
        }

        let notice: string | undefined;

        // If downgraded to viewer while holding unsynced local edits, preserve them for download!
        if (!canEditRole(role) && this.pending.length > 0) {
          const reason =
            "Read-only access: your offline edits could not be synced. Download a copy to keep them.";

          this.captureUnsyncedBackupIfNeeded(reason);
          notice = reason;
        }

        if (roomChanged) this.persistRoomSnapshot();
        void this.persistTabQueue();

        if (this.confirmed !== null) {
          const effective = rebasePending(this.confirmed, this.pending);
          this.handlers?.onRemoteReplica(effective, notice);
        } else if (notice !== undefined) {
          this.handlers?.onNotice?.(notice);
        }

        this.handlers?.onPeersSnapshot(peers);

        // Replay remaining unacknowledged pending patches in order.
        const heldFrom = this.held?.from;

        for (const pendingPatch of this.pending) {
          if (heldFrom !== undefined && sameOpId(pendingPatch.opId, heldFrom)) break;

          if (!this.readable(pendingPatch)) break;
          this.sendPatch(pendingPatch);
        }

        this.pingTimer = setInterval(() => {
          this.sendMessage(ClientMessage.cases.Ping.make({ t: Date.now() }));
        }, 8_000);

        this.status = this.joinedStatus();
        this.emit();
      },
      RoleChanged: ({ role, reason }) => {
        const prevRole = this.role;
        this.role = role;

        if (!canEditRole(role) && this.pending.length > 0) {
          const backupReason = reason + " Download a copy to keep your unsynced edits.";
          this.captureUnsyncedBackupIfNeeded(backupReason);

          if (this.confirmed !== null) {
            this.handlers?.onRemoteReplica(this.confirmed, backupReason);
          } else {
            this.handlers?.onNotice?.(backupReason);
          }

          this.status = "synced";
          this.emit();

          return;
        }

        if (prevRole !== role) this.handlers?.onNotice?.(reason);
        this.emit();
      },
      PatchAccepted: ({ confirmed }) => {
        this.markAnswered(confirmed.patch.opId);

        // A missed patch would diverge silently. Rejoining replays everything after `lastSeq`.
        if (confirmed.serverSeq > this.lastSeq + 1) {
          this.socket?.close();

          return;
        }

        if (this.applyConfirmedPatch(confirmed)) this.scheduleConfirmedFlush();
      },
      PatchRejected: ({ opId, reason }) => {
        this.markAnswered(opId);
        const notice = rejectNotice(reason);

        if (reason === "Unauthorized" && this.confirmed !== null && this.pending.length > 0) {
          // The first rejection still holds every pending edit, so later ones must not replace it.
          if (this.unsyncedBackup === null) {
            this.unsyncedBackup = {
              design: normalizeReplica(rebasePending(this.confirmed, this.pending)),
              reason: notice,
            };
            this.refused = [...this.pending];
          }

          this.role = "viewer";
        }

        this.pending = this.pending.filter((item) => !sameOpId(item.opId, opId));
        this.releaseHeld();
        void this.persistTabQueue();

        if (this.confirmed !== null) {
          const effective = rebasePending(this.confirmed, this.pending);
          this.handlers?.onRemoteReplica(effective, notice);
        }

        this.status = this.joinedStatus();
        this.emit();
      },
      CommentsSync: ({ selfAuthorId, canComment, commentSeq, threads, events, ackedOpId }) => {
        if (ackedOpId !== undefined) this.markAnswered(ackedOpId);

        this.commentHooks?.onCommentsSync({
          selfAuthorId,
          ...(canComment !== undefined && { canComment }),
          commentSeq,
          threads,
          events,
          ...(ackedOpId !== undefined && { ackedOpId }),
        });
      },
      CommentAccepted: ({ event }) => {
        this.markAnswered(event.opId);
        this.commentHooks?.onCommentAccepted(event);
      },
      CommentRejected: ({ opId, reason, message }) => {
        this.markAnswered(opId);
        this.commentHooks?.onCommentRejected(opId, reason, message);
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
      ServerError: ({ code, message }) => {
        const mapped = mapServerErrorToAccessError(code, message);

        if (mapped !== null) {
          this.accessError = mapped;
          this.role = "viewer";

          const hadPending = this.captureUnsyncedBackupIfNeeded(
            mapped.message + " Download a copy to keep your unsynced edits.",
          );

          if (hadPending && this.confirmed !== null) {
            this.handlers?.onRemoteReplica(this.confirmed, mapped.message);
          } else {
            this.handlers?.onNotice?.(mapped.message);
          }

          this.status = "access-denied";
          this.emit();

          return;
        }

        if (code === "InvalidMessage") {
          this.handleUnreadable();

          return;
        }

        this.setStatus("offline");

        // On storage/internal failure, close the socket so we reconnect and replay pending in order.
        if (code === "InternalError") {
          this.socket?.close();
        }
      },
      Pong: () => {
        // Heartbeat acknowledged.
      },
    });
  }
}

const initialConfig =
  "window" in globalThis
    ? resolveInitialRoomConfig(window.location.hash, desktopKey !== undefined)
    : null;

/** Singleton collaboration client for the active browser tab (inert when no room is open). */
export const collab = new CollabClient(initialConfig);
