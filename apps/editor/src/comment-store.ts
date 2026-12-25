import { Effect, Option, Predicate, Schema } from "effect";
import {
  applyCommentAction,
  authorizeCommentAction,
  ClientId,
  CommentAction,
  CommentAuthorId,
  CommentMessageId,
  CommentSeq,
  CommentThreadId,
  decodedBase64Bytes,
  DEFAULT_MAX_LOCAL_COMMENT_ATTACHMENT_BYTES,
  DEFAULT_MAX_LOCAL_COMMENT_MESSAGES,
  DEFAULT_MAX_LOCAL_COMMENT_THREADS,
  OperationSeq,
  RoomId,
  type AccessRole,
  type CommentAnchor,
  type CommentAttachment,
  type CommentAuthorSnapshot,
  type CommentMutation,
  type CommentReactionEmoji,
  type CommentRejectReason,
  type CommentStatus,
  type CommentThread,
  type ConfirmedCommentEvent,
  type DesignFile,
  type OpId,
  type PageId,
} from "@draftroom/core";
import type { CollabClient } from "./collab-client.ts";
import { type TabLockProvider } from "./collab-storage.ts";
import { clearCommentAttachmentCache } from "./comment-attachments.ts";
import {
  loadCommentReadState,
  loadLocalFileComments,
  openCommentTabStorage,
  saveCommentReadState,
  saveLocalFileComments,
  type CommentStorageBackend,
  type CommentTabStorageSession,
} from "./comment-storage.ts";
import type { FileId } from "./file-directory.ts";

/** Public snapshot exposed to React via `useSyncExternalStore` and to MCP handlers. */
export interface CommentStoreSnapshot {
  readonly threads: readonly CommentThread[];
  readonly pendingCount: number;
  readonly selfAuthorId: CommentAuthorId;
  readonly selfAuthorName: string;
  readonly selfAuthorColor: string;
  readonly role: AccessRole;
  readonly isAnonymous: boolean;
  readonly canComment: boolean;
  readonly isCollaborative: boolean;
  readonly readTimestamps: ReadonlyMap<CommentThreadId, number>;
  readonly notice: string | null;
}

/** Result of creating a new comment thread. */
export type CreateThreadResult =
  | { readonly ok: true; readonly threadId: CommentThreadId }
  | { readonly ok: false; readonly reason: string };

/** Result of mutating a thread or message. */
export type CommentMutationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

/** Result of toggling a thread's open/resolved status. */
export type SetThreadStatusResult =
  | { readonly ok: true; readonly previousStatus: CommentStatus }
  | { readonly ok: false; readonly reason: string };

/** Configurable local-file comment limits (sized for browser storage). */
interface LocalCommentLimits {
  readonly maxThreads?: number;
  readonly maxMessages?: number;
  readonly maxAttachmentBytes?: number;
}

/** Optional test overrides for storage, locks, and local limits. */
export interface CommentStoreOptions {
  readonly storageBackend?: CommentStorageBackend;
  readonly lockProvider?: TabLockProvider;
  readonly localLimits?: LocalCommentLimits;
}

const LOCAL_AUTHOR_ID = CommentAuthorId.make("local-author");

const LOCAL_AUTHOR_NAME = "You";

const LOCAL_AUTHOR_COLOR = "#6346ed";

function sameOpId(a: OpId, b: OpId): boolean {
  return a.clientId === b.clientId && a.seq === b.seq;
}

function attachmentByteLength(attachment: CommentAttachment): number {
  if (attachment.byteLength !== undefined) return attachment.byteLength;

  if (attachment.dataUrl === undefined) return 0;
  const comma = attachment.dataUrl.indexOf(",");

  if (comma < 0) return 0;

  return decodedBase64Bytes(attachment.dataUrl.slice(comma + 1));
}

function rejectMessage(reason: CommentRejectReason): string {
  switch (reason) {
    case "Unauthorized":
      return "You do not have permission for this comment action.";
    case "InvalidComment":
      return "Comment could not be saved and was reverted.";
    case "NotFound":
      return "Comment thread or message no longer exists.";
    case "RateLimited":
      return "You are commenting too quickly. Please wait a moment and try again.";
    case "PayloadTooLarge":
      return "Comment attachment is too large to sync.";
    case "LimitExceeded":
      return "This document has reached its comment storage limit.";
  }

  return reason satisfies never;
}

function rebasePendingComments(
  confirmed: readonly CommentThread[],
  pending: readonly CommentMutation[],
  localAuthor: CommentAuthorSnapshot,
): readonly CommentThread[] {
  let current = confirmed;
  const now = Date.now();

  for (const mutation of pending) {
    const next = Effect.runSync(
      applyCommentAction(current, localAuthor, now, mutation.action).pipe(
        Effect.match({
          onFailure: () => current,
          onSuccess: (updated) => updated,
        }),
      ),
    );

    current = next;
  }

  return current;
}

const CreatedRoomSchema = Schema.Struct({
  roomId: RoomId,
  sessionToken: Schema.optionalKey(Schema.NonEmptyString),
  shareLink: Schema.Struct({
    token: Schema.NonEmptyString,
  }),
});

const decodeCreatedRoom = Schema.decodeUnknownOption(CreatedRoomSchema);

/** Credentials returned when promoting a local file (with its comment threads) to a shared room. */
type PromotedRoom = {
  readonly roomId: RoomId;
  readonly sessionToken?: string;
  readonly shareToken: string;
};

/**
 * Promote a local design file and its local comment threads into a new shared room via
 * `POST /api/rooms` followed by `POST /api/rooms/:roomId/comments/seed`, preserving all
 * thread anchors, replies, reactions, attachments, and status.
 */
export async function promoteLocalFileToRoom(
  serverHttpUrl: string,
  design: DesignFile,
  comments: readonly CommentThread[],
  authToken?: string,
): Promise<
  | { readonly ok: true; readonly room: PromotedRoom }
  | { readonly ok: false; readonly reason: string }
> {
  const baseUrl = serverHttpUrl.replace(/\/+$/, "");

  try {
    const response = await fetch(baseUrl + "/api/rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authToken !== undefined && { Authorization: "Bearer " + authToken }),
      },
      body: JSON.stringify({ design }),
    });

    if (!response.ok) {
      return {
        ok: false,
        reason: "Server rejected room creation (" + String(response.status) + ")",
      };
    }

    const parsed = decodeCreatedRoom(await response.json());

    if (Option.isNone(parsed)) {
      return { ok: false, reason: "Unexpected room creation response from server" };
    }

    const roomToken = parsed.value.sessionToken ?? authToken;

    if (comments.length > 0) {
      const seedResponse = await fetch(
        baseUrl + "/api/rooms/" + encodeURIComponent(parsed.value.roomId) + "/comments/seed",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(roomToken !== undefined && { Authorization: "Bearer " + roomToken }),
          },
          body: JSON.stringify({ threads: comments }),
        },
      );

      if (!seedResponse.ok) {
        return {
          ok: false,
          reason: "Server rejected seeding comments (" + String(seedResponse.status) + ")",
        };
      }
    }

    return {
      ok: true,
      room: {
        roomId: parsed.value.roomId,
        ...(parsed.value.sessionToken !== undefined && {
          sessionToken: parsed.value.sessionToken,
        }),
        shareToken: parsed.value.shareLink.token,
      },
    };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "Could not reach collaboration server",
    };
  }
}

/**
 * Reactive comment store supporting both collaborative rooms (with IndexedDB offline queueing,
 * idempotent `OpId`s, optimistic rebasing, and reconnect catch-up) and standalone local files
 * (persisted separately from document undo history and dirty state).
 */
export class CommentStore {
  private readonly options: CommentStoreOptions;
  private collabClient: CollabClient | null = null;
  private collabUnsub: (() => void) | null = null;
  private tabStorage: CommentTabStorageSession | null = null;
  private startGeneration = 0;

  private roomId: RoomId | null = null;
  private activeFileId: FileId | null = null;
  private clientId: ClientId = ClientId.make(crypto.randomUUID());
  private nextOpSeq = 1;
  private lastCommentSeq: CommentSeq = CommentSeq.make(0);
  private selfAuthorId: CommentAuthorId = LOCAL_AUTHOR_ID;
  private selfAuthorName: string = LOCAL_AUTHOR_NAME;
  private selfAuthorColor: string = LOCAL_AUTHOR_COLOR;
  private role: AccessRole = "editor";
  private isAnonymous = false;
  private canComment = true;

  private confirmed: readonly CommentThread[] = [];
  private pending: CommentMutation[] = [];
  private threads: readonly CommentThread[] = [];
  private readTimestamps: ReadonlyMap<CommentThreadId, number> = new Map();
  private notice: string | null = null;

  private readonly pendingWaiters = new Map<
    string,
    (result: { readonly ok: true } | { readonly ok: false; readonly reason: string }) => void
  >();

  private readonly listeners = new Set<() => void>();
  private snapshotCache: CommentStoreSnapshot;

  constructor(options: CommentStoreOptions = {}) {
    this.options = options;
    this.snapshotCache = this.buildSnapshot();
  }

  /** Subscribe for `useSyncExternalStore`. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Current immutable snapshot for `useSyncExternalStore`. */
  getSnapshot = (): CommentStoreSnapshot => this.snapshotCache;

  /** Return threads for inclusion in `.draftroom.json` save/download or room promotion. */
  getThreadsForExport(): readonly CommentThread[] {
    return this.threads;
  }

  /** Clear the latest user-facing comment warning/error notice. */
  clearNotice(): void {
    if (this.notice === null) return;
    this.notice = null;
    this.emit();
  }

  /** Attach to a collaborative `CollabClient`, hydrate IndexedDB offline queue, and listen for live events. */
  async startCollab(client: CollabClient): Promise<void> {
    this.stopCollab();

    const snap = client.getSnapshot();

    if (snap.roomId === null) return;

    const generation = ++this.startGeneration;
    this.collabClient = client;
    this.roomId = snap.roomId;
    this.role = snap.role;
    this.isAnonymous = snap.isAnonymous;
    this.canComment = !snap.isAnonymous;
    this.selfAuthorName = snap.displayName ?? snap.name;
    this.selfAuthorColor = snap.color;
    this.selfAuthorId = CommentAuthorId.make(snap.principalId ?? snap.clientId);
    this.readTimestamps = loadCommentReadState("room:" + snap.roomId);

    this.collabUnsub = client.subscribe(() => {
      const latest = client.getSnapshot();
      let changed = false;

      if (this.role !== latest.role) {
        this.role = latest.role;
        changed = true;
      }

      if (this.isAnonymous !== latest.isAnonymous) {
        this.isAnonymous = latest.isAnonymous;

        if (latest.isAnonymous) this.canComment = false;
        changed = true;
      }

      const nextName = latest.displayName ?? latest.name;

      if (this.selfAuthorName !== nextName || this.selfAuthorColor !== latest.color) {
        this.selfAuthorName = nextName;
        this.selfAuthorColor = latest.color;
        changed = true;
      }

      if (latest.principalId !== null) {
        const nextId = CommentAuthorId.make(latest.principalId);

        if (this.selfAuthorId !== nextId) {
          this.selfAuthorId = nextId;
          changed = true;
        }
      }

      if (changed) this.emit();
    });

    client.setCommentHooks({
      getLastCommentSeq: () => this.lastCommentSeq,
      onCommentsSync: (payload) => this.handleCommentsSync(payload),
      onCommentAccepted: (event) => this.handleCommentAccepted(event),
      onCommentRejected: (opId, reason, message) =>
        this.handleCommentRejected(opId, reason, message),
    });

    const storage = await openCommentTabStorage(snap.roomId, {
      ...(this.options.storageBackend !== undefined && { backend: this.options.storageBackend }),
      ...(this.options.lockProvider !== undefined && { locks: this.options.lockProvider }),
    });

    if (generation !== this.startGeneration) {
      storage.release();

      return;
    }

    this.tabStorage = storage;
    const earlyPending = this.pending;
    this.clientId = storage.clientId;
    this.nextOpSeq = storage.nextOpSeq;
    this.pending = [...storage.pending, ...earlyPending];

    if (this.lastCommentSeq === 0 && storage.confirmed.length > 0) {
      this.confirmed = storage.confirmed;
      this.lastCommentSeq = storage.lastCommentSeq;
    }

    if (storage.selfAuthorId !== null) {
      this.selfAuthorId = storage.selfAuthorId;
    }

    if (earlyPending.length > 0) this.persistTabQueue();
    this.recomputeThreads();
    this.emit();

    // If the WebSocket already joined before IndexedDB hydration finished, request sync & replay now.
    client.requestCommentSync(this.lastCommentSeq);
  }

  /** Detach from collaborative sync and release tab lock. */
  stopCollab(): void {
    this.startGeneration += 1;
    this.collabClient?.setCommentHooks(null);
    this.collabClient = null;
    this.collabUnsub?.();
    this.collabUnsub = null;
    this.tabStorage?.release();
    this.tabStorage = null;
    clearCommentAttachmentCache();

    for (const resolve of this.pendingWaiters.values()) {
      resolve({ ok: false, reason: "Disconnected from room" });
    }

    this.pendingWaiters.clear();
  }

  /** Bind local-file storage to `fileId` when running standalone (outside a collaborative room). */
  setActiveLocalFile(fileId: FileId): void {
    if (this.collabClient !== null) return;

    if (this.activeFileId === fileId) return;
    this.activeFileId = fileId;
    this.role = "editor";
    this.isAnonymous = false;
    this.canComment = true;
    this.selfAuthorId = LOCAL_AUTHOR_ID;
    this.selfAuthorName = LOCAL_AUTHOR_NAME;
    this.selfAuthorColor = LOCAL_AUTHOR_COLOR;
    this.confirmed = loadLocalFileComments(fileId);
    this.pending = [];
    this.threads = this.confirmed;
    this.readTimestamps = loadCommentReadState("file:" + fileId);
    this.notice = null;
    this.emit();
  }

  /** Replace local comment threads after opening a `.draftroom.json` file or creating a blank file. */
  loadOpenedFileComments(fileId: FileId, threads: readonly CommentThread[]): void {
    if (this.collabClient !== null) return;
    this.activeFileId = fileId;
    this.role = "editor";
    this.isAnonymous = false;
    this.canComment = true;
    this.selfAuthorId = LOCAL_AUTHOR_ID;
    this.selfAuthorName = LOCAL_AUTHOR_NAME;
    this.selfAuthorColor = LOCAL_AUTHOR_COLOR;
    this.confirmed = threads;
    this.pending = [];
    this.threads = threads;
    this.readTimestamps = loadCommentReadState("file:" + fileId);
    this.notice = null;
    saveLocalFileComments(fileId, threads);
    this.emit();
  }

  /** Mark a thread as read up to `timestamp` (defaults to the thread's latest activity). */
  markThreadRead(threadId: CommentThreadId, timestamp?: number): void {
    const thread = this.threads.find((item) => item.id === threadId);
    const target = timestamp ?? thread?.updatedAt ?? Date.now();
    const previous = this.readTimestamps.get(threadId) ?? 0;

    if (target <= previous) return;
    const next = new Map(this.readTimestamps);
    next.set(threadId, target);
    this.readTimestamps = next;
    saveCommentReadState(this.readScope(), next);
    this.emit();
  }

  /** Create a new anchored comment thread. */
  createThread(input: {
    readonly anchor: CommentAnchor;
    readonly body: string;
    readonly attachments: readonly CommentAttachment[];
  }): CreateThreadResult {
    const threadId = CommentThreadId.make(crypto.randomUUID());
    const messageId = CommentMessageId.make(crypto.randomUUID());

    const action = CommentAction.cases.CreateThread.make({
      threadId,
      messageId,
      anchor: input.anchor,
      body: input.body,
      attachments: [...input.attachments],
    });

    const outcome = this.dispatchAction(action);

    if (!outcome.ok) return outcome;
    this.markThreadRead(threadId, Date.now());

    return { ok: true, threadId };
  }

  /** Post a reply to an existing thread. */
  addReply(
    threadId: CommentThreadId,
    body: string,
    attachments: readonly CommentAttachment[],
  ): CommentMutationResult {
    const messageId = CommentMessageId.make(crypto.randomUUID());

    const outcome = this.dispatchAction(
      CommentAction.cases.AddReply.make({
        threadId,
        messageId,
        body,
        attachments: [...attachments],
      }),
    );

    if (outcome.ok) this.markThreadRead(threadId, Date.now());

    return outcome;
  }

  /** Edit one of the current user's own messages. */
  editMessage(
    threadId: CommentThreadId,
    messageId: CommentMessageId,
    body: string,
  ): CommentMutationResult {
    return this.dispatchAction(CommentAction.cases.EditMessage.make({ threadId, messageId, body }));
  }

  /** Delete one of the current user's own messages. */
  deleteMessage(threadId: CommentThreadId, messageId: CommentMessageId): CommentMutationResult {
    return this.dispatchAction(CommentAction.cases.DeleteMessage.make({ threadId, messageId }));
  }

  /** Toggle an emoji reaction on a message. */
  toggleReaction(
    threadId: CommentThreadId,
    messageId: CommentMessageId,
    emoji: CommentReactionEmoji,
  ): CommentMutationResult {
    return this.dispatchAction(
      CommentAction.cases.ToggleReaction.make({ threadId, messageId, emoji }),
    );
  }

  /** Resolve or reopen a comment thread (editor-only in rooms). */
  setThreadStatus(threadId: CommentThreadId, status: CommentStatus): SetThreadStatusResult {
    const existing = this.threads.find((item) => item.id === threadId);

    if (existing === undefined) {
      return { ok: false, reason: "Comment thread not found." };
    }

    const previousStatus = existing.status;

    if (previousStatus === status) return { ok: true, previousStatus };

    const outcome = this.dispatchAction(
      CommentAction.cases.SetThreadStatus.make({ threadId, status }),
    );

    return outcome.ok ? { ok: true, previousStatus } : outcome;
  }

  /** Resolve or reopen a thread and await server acknowledgement when online in a room. */
  async setThreadStatusAsync(
    threadId: CommentThreadId,
    status: CommentStatus,
  ): Promise<SetThreadStatusResult> {
    const existing = this.threads.find((item) => item.id === threadId);

    if (existing === undefined) {
      return { ok: false, reason: "Comment thread not found." };
    }

    const previousStatus = existing.status;

    if (previousStatus === status) return { ok: true, previousStatus };

    const action = CommentAction.cases.SetThreadStatus.make({ threadId, status });
    const dispatched = this.dispatchActionWithOp(action);

    if (!dispatched.ok) return dispatched;

    if (this.collabClient === null || dispatched.opId === null || !dispatched.sentLive) {
      return { ok: true, previousStatus };
    }

    const opKey = dispatched.opId.clientId + ":" + String(dispatched.opId.seq);

    const confirmed = await new Promise<
      { readonly ok: true } | { readonly ok: false; readonly reason: string }
    >((resolve) => {
      const timer = setTimeout(() => {
        this.pendingWaiters.delete(opKey);
        resolve({ ok: true });
      }, 3_000);

      this.pendingWaiters.set(opKey, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
    });

    return confirmed.ok ? { ok: true, previousStatus } : confirmed;
  }

  /** Persist a deleted layer's last known world coordinates on its anchored thread. */
  updateAnchorFallback(
    threadId: CommentThreadId,
    fallbackPageId: PageId,
    fallbackX: number,
    fallbackY: number,
  ): void {
    const existing = this.threads.find((item) => item.id === threadId);

    if (existing === undefined || existing.anchor.kind !== "layer") return;

    if (
      existing.anchor.fallbackPageId === fallbackPageId &&
      Math.abs(existing.anchor.fallbackX - fallbackX) < 0.5 &&
      Math.abs(existing.anchor.fallbackY - fallbackY) < 0.5
    ) {
      return;
    }

    this.dispatchAction(
      CommentAction.cases.UpdateAnchorFallback.make({
        threadId,
        fallbackPageId,
        fallbackX,
        fallbackY,
      }),
    );
  }

  private localAuthorSnapshot(): CommentAuthorSnapshot {
    return {
      id: this.selfAuthorId,
      name: this.selfAuthorName,
      color: this.selfAuthorColor,
    };
  }

  private readScope(): string {
    if (this.roomId !== null) return "room:" + this.roomId;

    return "file:" + (this.activeFileId ?? "first");
  }

  private allocateOpId(): OpId {
    const opId: OpId = { clientId: this.clientId, seq: OperationSeq.make(this.nextOpSeq) };
    this.nextOpSeq += 1;

    return opId;
  }

  private dispatchAction(action: CommentAction): CommentMutationResult {
    const result = this.dispatchActionWithOp(action);

    return result.ok ? { ok: true } : { ok: false, reason: result.reason };
  }

  private dispatchActionWithOp(
    action: CommentAction,
  ):
    | { readonly ok: true; readonly opId: OpId | null; readonly sentLive: boolean }
    | { readonly ok: false; readonly reason: string } {
    const authResult = Effect.runSync(
      authorizeCommentAction(
        this.selfAuthorId,
        this.role,
        this.threads,
        action,
        this.canComment,
      ).pipe(
        Effect.match({
          onFailure: (error) => ({ ok: false as const, reason: error.reason }),
          onSuccess: () => ({ ok: true as const }),
        }),
      ),
    );

    if (!authResult.ok) {
      this.notice = authResult.reason;
      this.emit();

      return authResult;
    }

    if (this.collabClient === null) {
      const localLimitError = this.checkLocalLimits(action);

      if (localLimitError !== null) {
        this.notice = localLimitError;
        this.emit();

        return { ok: false, reason: localLimitError };
      }
    }

    const author = this.localAuthorSnapshot();
    const now = Date.now();

    const applied = Effect.runSync(
      applyCommentAction(this.threads, author, now, action).pipe(
        Effect.match({
          onFailure: (error) => ({ ok: false as const, reason: error.reason }),
          onSuccess: (next) => ({ ok: true as const, next }),
        }),
      ),
    );

    if (!applied.ok) {
      this.notice = applied.reason;
      this.emit();

      return applied;
    }

    if (this.collabClient === null) {
      this.confirmed = applied.next;
      this.threads = applied.next;
      this.notice = null;

      if (this.activeFileId !== null) {
        const saved = saveLocalFileComments(this.activeFileId, this.threads);

        if (!saved.ok) this.notice = saved.reason;
      }

      this.emit();

      return { ok: true, opId: null, sentLive: false };
    }

    const opId = this.allocateOpId();
    const mutation: CommentMutation = { opId, action };
    this.pending = [...this.pending, mutation];
    this.threads = applied.next;
    this.notice = null;
    this.persistTabQueue();
    const sentLive = this.collabClient.sendCommentMutation(mutation);
    this.emit();

    return { ok: true, opId, sentLive };
  }

  private handleCommentsSync(payload: {
    readonly selfAuthorId: CommentAuthorId;
    readonly canComment?: boolean;
    readonly commentSeq: CommentSeq;
    readonly threads: readonly CommentThread[] | null;
    readonly events: readonly ConfirmedCommentEvent[];
    readonly ackedOpId?: OpId;
  }): void {
    this.selfAuthorId = payload.selfAuthorId;

    if (payload.canComment !== undefined) {
      this.canComment = payload.canComment;
    }

    if (payload.ackedOpId !== undefined) {
      const acked = payload.ackedOpId;
      this.pending = this.pending.filter((item) => !sameOpId(item.opId, acked));
      const opKey = acked.clientId + ":" + String(acked.seq);
      const waiter = this.pendingWaiters.get(opKey);

      if (waiter !== undefined) {
        this.pendingWaiters.delete(opKey);
        waiter({ ok: true });
      }
    }

    if (payload.threads !== null) {
      this.confirmed = payload.threads;
      this.lastCommentSeq = payload.commentSeq;
    }

    for (const event of payload.events) {
      this.applyConfirmedEvent(event);
    }

    if (payload.commentSeq > this.lastCommentSeq) {
      this.lastCommentSeq = payload.commentSeq;
    }

    this.recomputeThreads();
    this.persistRoomSnapshot();
    this.persistTabQueue();
    this.emit();

    // Replay remaining unacknowledged offline comment mutations in order.
    if (this.collabClient !== null) {
      for (const mutation of this.pending) {
        this.collabClient.sendCommentMutation(mutation);
      }
    }
  }

  private handleCommentAccepted(event: ConfirmedCommentEvent): void {
    // Detect sequence gaps and request catch-up instead of dropping events.
    if (event.seq > this.lastCommentSeq + 1) {
      this.collabClient?.requestCommentSync(this.lastCommentSeq);

      return;
    }

    this.applyConfirmedEvent(event);
    this.recomputeThreads();
    this.persistRoomSnapshot();
    this.persistTabQueue();

    const opKey = event.opId.clientId + ":" + String(event.opId.seq);
    const waiter = this.pendingWaiters.get(opKey);

    if (waiter !== undefined) {
      this.pendingWaiters.delete(opKey);
      waiter({ ok: true });
    }

    this.emit();
  }

  private checkLocalLimits(action: CommentAction): string | null {
    const maxThreads = this.options.localLimits?.maxThreads ?? DEFAULT_MAX_LOCAL_COMMENT_THREADS;

    const maxMessages = this.options.localLimits?.maxMessages ?? DEFAULT_MAX_LOCAL_COMMENT_MESSAGES;

    const maxAttachmentBytes =
      this.options.localLimits?.maxAttachmentBytes ?? DEFAULT_MAX_LOCAL_COMMENT_ATTACHMENT_BYTES;

    if (Predicate.isTagged(action, "CreateThread") && this.threads.length >= maxThreads) {
      return (
        "Local file reached the limit of " +
        String(maxThreads) +
        " comment threads. Share to a collaboration server for higher limits."
      );
    }

    if (Predicate.isTagged(action, "CreateThread") || Predicate.isTagged(action, "AddReply")) {
      let totalMessages = 0;
      let totalAttachmentBytes = 0;

      for (const thread of this.threads) {
        totalMessages += thread.messages.length;

        for (const msg of thread.messages) {
          for (const att of msg.attachments) totalAttachmentBytes += attachmentByteLength(att);
        }
      }

      if (totalMessages >= maxMessages) {
        return (
          "Local file reached the limit of " +
          String(maxMessages) +
          " comment messages. Share to a collaboration server for higher limits."
        );
      }

      let addedBytes = 0;

      for (const att of action.attachments) addedBytes += attachmentByteLength(att);

      if (addedBytes > 0 && totalAttachmentBytes + addedBytes > maxAttachmentBytes) {
        return "Local file reached its comment attachment storage limit. Remove old attachments or share to a collaboration server.";
      }
    }

    return null;
  }

  private handleCommentRejected(
    opId: OpId,
    reason: CommentRejectReason,
    serverMessage?: string,
  ): void {
    const message =
      serverMessage !== undefined && serverMessage.length > 0
        ? serverMessage
        : rejectMessage(reason);

    this.pending = this.pending.filter((item) => !sameOpId(item.opId, opId));
    this.notice = message;
    this.recomputeThreads();
    this.persistTabQueue();

    const opKey = opId.clientId + ":" + String(opId.seq);
    const waiter = this.pendingWaiters.get(opKey);

    if (waiter !== undefined) {
      this.pendingWaiters.delete(opKey);
      waiter({ ok: false, reason: message });
    }

    this.emit();
  }

  private applyConfirmedEvent(event: ConfirmedCommentEvent): void {
    if (event.seq > this.lastCommentSeq) {
      const next = Effect.runSync(
        applyCommentAction(this.confirmed, event.author, event.timestamp, event.action).pipe(
          Effect.match({
            onFailure: () => this.confirmed,
            onSuccess: (updated) => updated,
          }),
        ),
      );

      this.confirmed = next;
      this.lastCommentSeq = event.seq;
    }

    this.pending = this.pending.filter((item) => !sameOpId(item.opId, event.opId));
  }

  private recomputeThreads(): void {
    this.threads = rebasePendingComments(this.confirmed, this.pending, this.localAuthorSnapshot());
  }

  private persistRoomSnapshot(): void {
    if (this.tabStorage === null) return;
    void this.tabStorage.saveRoomSnapshot(this.lastCommentSeq, this.selfAuthorId, this.confirmed);
  }

  private persistTabQueue(): void {
    if (this.tabStorage === null) return;
    void this.tabStorage.saveTabQueue(this.nextOpSeq, [...this.pending]);
  }

  private buildSnapshot(): CommentStoreSnapshot {
    return {
      threads: this.threads,
      pendingCount: this.pending.length,
      selfAuthorId: this.selfAuthorId,
      selfAuthorName: this.selfAuthorName,
      selfAuthorColor: this.selfAuthorColor,
      role: this.role,
      isAnonymous: this.isAnonymous,
      canComment: this.canComment,
      isCollaborative: this.collabClient !== null,
      readTimestamps: this.readTimestamps,
      notice: this.notice,
    };
  }

  private emit(): void {
    this.snapshotCache = this.buildSnapshot();

    for (const listener of this.listeners) listener();
  }
}

/** Singleton comment store for the active editor session. */
export const commentStore = new CommentStore();
