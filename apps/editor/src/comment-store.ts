import { Effect, Predicate } from "effect";
import {
  applyCommentAction,
  authorizeCommentAction,
  canReadCommentAction,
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
  LOCAL_COMMENT_AUTHOR_ID,
  mapThreadMessages,
  OperationSeq,
  type AccessRole,
  type CommentAnchor,
  type CommentAttachment,
  type CommentAuthorSnapshot,
  type CommentIdentity,
  type CommentMessage,
  type CommentMutation,
  type CommentReactionEmoji,
  type CommentRejectReason,
  type CommentStatus,
  type CommentThread,
  type CommentThreadReadState,
  type ConfirmedCommentEvent,
  type OpId,
  type PageId,
  type RoomId,
} from "@draftroom/core";
import type { CollabClient } from "./collab-client.ts";
import { wsUrlToHttpUrl } from "./collab-config.ts";
import { desktopKey } from "./desktop-access.ts";
import {
  clearCommentAttachmentCache,
  loadCommentAttachmentDataUrl,
} from "./comment-attachments.ts";
import {
  loadCommentReadState,
  loadLocalFileComments,
  mergeLocalFileComments,
  openCommentTabStorage,
  saveCommentReadState,
  saveLocalFileComments,
  type CommentStorageBackend,
  type CommentTabStorageSession,
} from "./comment-storage.ts";
import type { FileId } from "./file-directory.ts";
import { cannotShare, commentActionKind } from "./older-server.ts";
import type { StorageResult, TabLockProvider } from "./room-database.ts";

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
  readonly commentIdentity: CommentIdentity;
  readonly isCollaborative: boolean;
  /** True once the threads can be shown. Offline, they come from this browser's saved copy. */
  readonly loaded: boolean;
  /** False while a room is not connected. A thread missing then may exist on the server. */
  readonly complete: boolean;
  readonly activeFileId: FileId | null;
  /** Names the room or local file that the threads belong to. */
  readonly scope: string;
  readonly readState: ReadonlyMap<CommentThreadId, CommentThreadReadState>;
  readonly notice: string | null;
  /** Text the person typed for a thread that is now gone, kept until they dismiss it. */
  readonly unsentText: string | null;
  /** True when a local file has comment changes that its saved copy lacks. */
  readonly unsaved: boolean;
  /** Unsent comments of an earlier version, which did not save their server. */
  readonly unclaimedCount: number;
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
  /**
   * Keep the comments of local files in memory only. The desktop app saves them in the file on
   * disk, and its tabs share one browser storage in which their files have the same IDs.
   */
  readonly filesOnDisk?: boolean;
}

/** Comments of a local file, and the ones its saved copy has. */
type FileComments = {
  readonly threads: readonly CommentThread[];
  readonly saved: readonly CommentThread[];
  readonly readState: ReadonlyMap<CommentThreadId, CommentThreadReadState>;
};

const noThreads: readonly CommentThread[] = [];

const LOCAL_AUTHOR_NAME = "You";

const LOCAL_AUTHOR_COLOR = "#6346ed";

function sameOpId(a: OpId, b: OpId): boolean {
  return a.clientId === b.clientId && a.seq === b.seq;
}

function sameReadState(state: CommentThreadReadState | undefined, next: CommentThreadReadState) {
  return state?.lastReadAt === next.lastReadAt && state.markedUnread === next.markedUnread;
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

/** Text that a rejected action would lose. */
function typedText(action: CommentAction | undefined): string {
  return action !== undefined &&
    (Predicate.isTagged(action, "AddReply") || Predicate.isTagged(action, "EditMessage"))
    ? action.body
    : "";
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

/** Copy threads with the images that they do not hold themselves, where `images` has them. */
function withImages(
  threads: readonly CommentThread[],
  images: ReadonlyMap<CommentAttachment["id"], string | null>,
): readonly CommentThread[] {
  const change = (message: CommentMessage): CommentMessage => ({
    ...message,
    attachments: message.attachments.map((attachment) => {
      const dataUrl = attachment.dataUrl ?? images.get(attachment.id) ?? null;

      return dataUrl === null ? attachment : { ...attachment, dataUrl };
    }),
  });

  return threads.map((thread) => mapThreadMessages(thread, change));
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
  private selfAuthorId: CommentAuthorId = LOCAL_COMMENT_AUTHOR_ID;
  private selfAuthorName: string = LOCAL_AUTHOR_NAME;
  private selfAuthorColor: string = LOCAL_AUTHOR_COLOR;
  private role: AccessRole = "editor";
  private isAnonymous = false;
  private canComment = true;
  private commentIdentity: CommentIdentity = "personal";

  private confirmed: readonly CommentThread[] = [];
  private pending: CommentMutation[] = [];
  private threads: readonly CommentThread[] = [];
  /** Threads as they were when the local file was last loaded or saved. */
  private savedThreads = this.threads;
  /** Comments of local files that are not open, when storage does not keep them. */
  private readonly closedFiles = new Map<FileId, FileComments>();
  /** Threads as this tab last loaded them from browser storage or saved them there. */
  private storedThreads = this.threads;
  /** Threads this tab deleted, whose disappearance is no surprise to the person. */
  private readonly ownDeletions = new Set<CommentThreadId>();
  private loaded = false;
  private complete = false;
  private readState: ReadonlyMap<CommentThreadId, CommentThreadReadState> = new Map();
  private notice: string | null = null;
  private unsentText: string | null = null;

  private readonly pendingWaiters = new Map<
    string,
    (result: { readonly ok: true } | { readonly ok: false; readonly reason: string }) => void
  >();

  private readonly listeners = new Set<() => void>();
  private unclaimedSent = false;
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

  /**
   * Threads for a downloaded copy, with room images loaded from the server. A room sends only image
   * details, so `missingImages` counts the ones that could not be loaded.
   */
  async loadThreadsForExport(): Promise<{
    readonly threads: readonly CommentThread[];
    readonly missingImages: number;
  }> {
    const threads = this.threads;
    const remote = new Map<CommentAttachment["id"], CommentAttachment>();

    for (const thread of threads) {
      for (const message of thread.messages) {
        for (const attachment of message.attachments) {
          if (attachment.dataUrl === undefined) remote.set(attachment.id, attachment);
        }
      }
    }

    if (remote.size === 0) return { threads, missingImages: 0 };

    const loaded = await Effect.runPromise(
      Effect.forEach(
        Array.from(remote.values()),
        (attachment) =>
          Effect.promise(() => loadCommentAttachmentDataUrl(attachment)).pipe(
            Effect.map((dataUrl) => [attachment.id, dataUrl] as const),
          ),
        { concurrency: 4 },
      ),
    );

    const images = new Map(loaded);

    return {
      threads: withImages(threads, images),
      missingImages: loaded.filter(([, dataUrl]) => dataUrl === null).length,
    };
  }

  /** Record that `threads` are now in the saved copy of a file. Later changes stay unsaved. */
  markSaved(fileId: FileId, threads: readonly CommentThread[]): void {
    const closed = this.closedFiles.get(fileId);

    if (fileId === this.activeFileId) this.savedThreads = threads;
    else if (closed !== undefined) this.closedFiles.set(fileId, { ...closed, saved: threads });
    this.emit();
  }

  /** Whether a local file has comment changes that its saved copy lacks. */
  isUnsaved(fileId: FileId): boolean {
    if (fileId === this.activeFileId) return this.snapshotCache.unsaved;
    const closed = this.closedFiles.get(fileId);

    return closed !== undefined && closed.threads !== closed.saved;
  }

  /** The comments of a local file that is not open. */
  getClosedThreads(fileId: FileId): readonly CommentThread[] {
    return this.closedFiles.get(fileId)?.threads ?? noThreads;
  }

  /** Give a local file that is not open the comments it had before the page was loaded. */
  restoreClosedThreads(fileId: FileId, threads: readonly CommentThread[]): void {
    if (fileId === this.activeFileId) return;
    this.closedFiles.set(fileId, { threads, saved: threads, readState: new Map() });
  }

  /** Whether the comments shown now belong to a file on disk, which browser storage must not hold. */
  private onDisk(): boolean {
    return this.options.filesOnDisk === true && this.roomId === null;
  }

  private loadStoredThreads(fileId: FileId): readonly CommentThread[] {
    return this.options.filesOnDisk === true ? [] : loadLocalFileComments(fileId);
  }

  /** The read state that any tab saved. A file on disk has only what this tab knows. */
  private loadReadState(): ReadonlyMap<CommentThreadId, CommentThreadReadState> {
    return this.onDisk() ? this.readState : loadCommentReadState(this.readScope());
  }

  private saveReadState(threadId: CommentThreadId, state: CommentThreadReadState | null): void {
    if (!this.onDisk()) saveCommentReadState(this.readScope(), threadId, state);
  }

  /** Make `fileId` the open file and return the comments it had when it was last open. */
  private switchFile(fileId: FileId): FileComments | undefined {
    if (this.options.filesOnDisk === true && this.activeFileId !== null) {
      this.closedFiles.set(this.activeFileId, {
        threads: this.threads,
        saved: this.savedThreads,
        readState: this.readState,
      });
    }

    const kept = this.closedFiles.get(fileId);
    this.closedFiles.delete(fileId);
    this.activeFileId = fileId;

    return kept;
  }

  /** Show a dismissible comment warning. */
  reportNotice(message: string): void {
    this.notice = message;
    this.emit();
  }

  /** Clear the latest user-facing comment warning/error notice. */
  clearNotice(): void {
    if (this.notice === null && this.unsentText === null) return;
    this.notice = null;
    this.unsentText = null;
    this.emit();
  }

  /**
   * Tell the person that a thread they had open is gone, and keep what they were typing in it.
   * Does nothing while the thread exists or when they deleted it themselves.
   */
  reportOpenThreadGone(threadId: CommentThreadId, typed: string): void {
    if (this.ownDeletions.has(threadId)) return;

    if (this.threads.some((thread) => thread.id === threadId)) return;
    this.keepUnsentText(typed);
    this.notice = "This comment thread was deleted.";
    this.emit();
  }

  /** Attach to a collaborative `CollabClient`, hydrate IndexedDB offline queue, and listen for live events. */
  async startCollab(client: CollabClient): Promise<void> {
    this.stopCollab();

    const snap = client.getSnapshot();

    if (snap.roomId === null || snap.wsUrl === null) return;
    const room = { server: wsUrlToHttpUrl(snap.wsUrl), roomId: snap.roomId };

    const generation = ++this.startGeneration;
    this.collabClient = client;
    this.roomId = snap.roomId;
    this.activeFileId = null;
    this.loaded = false;
    this.complete = false;
    this.lastCommentSeq = CommentSeq.make(0);
    this.confirmed = [];
    this.pending = [];
    this.threads = [];
    this.savedThreads = [];
    this.role = snap.role;
    this.isAnonymous = snap.isAnonymous;
    this.canComment = !snap.isAnonymous;
    this.commentIdentity = snap.commentIdentity;
    this.selfAuthorName = snap.displayName ?? snap.name;
    this.selfAuthorColor = snap.color;
    this.selfAuthorId = CommentAuthorId.make(snap.principalId ?? snap.clientId);
    this.readState = loadCommentReadState("room:" + snap.roomId);

    this.collabUnsub = client.subscribe(() => {
      const latest = client.getSnapshot();
      let changed = false;

      if (latest.status === "offline" && this.tabStorage !== null && !this.loaded) {
        this.loaded = true;
        changed = true;
      }

      if (!latest.connected && this.complete) {
        this.complete = false;
        changed = true;
      }

      if (this.role !== latest.role) {
        this.role = latest.role;
        changed = true;
      }

      if (this.commentIdentity !== latest.commentIdentity) {
        this.commentIdentity = latest.commentIdentity;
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

    const storage = await openCommentTabStorage(room, {
      ...(this.options.storageBackend !== undefined && { backend: this.options.storageBackend }),
      ...(this.options.lockProvider !== undefined && { locks: this.options.lockProvider }),
    });

    if (generation !== this.startGeneration) {
      storage.release();

      return;
    }

    this.tabStorage = storage;
    this.unclaimedSent = false;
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

    if (client.getSnapshot().status === "offline") {
      this.loaded = true;
    }

    if (earlyPending.length > 0) this.persistTabQueue();
    this.recomputeThreads();
    this.emit();

    // If the WebSocket already joined before IndexedDB hydration finished, request sync & replay now.
    client.requestCommentSync(this.lastCommentSeq);
  }

  /** Send the comments that an earlier version saved without their server to this room. */
  async sendUnclaimedComments(): Promise<void> {
    const storage = this.tabStorage;
    const unclaimed = storage?.unclaimed ?? null;

    if (storage === null || unclaimed === null || this.unclaimedSent) return;
    this.unclaimedSent = true;
    this.pending = [...this.pending, ...unclaimed.edits];
    this.recomputeThreads();
    this.emit();
    this.collabClient?.requestCommentSync(this.lastCommentSeq);
    const saved = await storage.saveTabQueue(this.nextOpSeq, [...this.pending]);

    if (saved.ok) await unclaimed.forget();
  }

  /** Detach from collaborative sync and release tab lock. */
  stopCollab(): void {
    this.startGeneration += 1;
    this.loaded = false;
    this.complete = false;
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

  /**
   * Prepare the comments of a room for the local file that takes over its content.
   *
   * @param complete - The room had sent all its comments. Otherwise it cannot remove one from the file.
   */
  leaveRoomFor(fileId: FileId, complete: boolean): void {
    const stored = this.loadStoredThreads(fileId);
    const images = new Map<CommentAttachment["id"], string | null>();

    for (const { messages } of stored) {
      for (const { attachments } of messages) {
        for (const { id, dataUrl } of attachments) images.set(id, dataUrl ?? null);
      }
    }

    const threads = withImages(this.threads, images);
    const known = new Set(threads.map((thread) => thread.id));

    this.threads = complete
      ? threads
      : [...threads, ...stored.filter((thread) => !known.has(thread.id))];
  }

  /** Leave the comments of a room behind, because none of its content stays here. */
  dropRoomComments(): void {
    this.roomId = null;
    this.activeFileId = null;
    this.threads = [];
  }

  /** Bind local-file storage to `fileId` when running standalone (outside a collaborative room). */
  setActiveLocalFile(fileId: FileId): void {
    if (this.collabClient !== null) return;

    // Leaving a room keeps its document in this file, so its comments stay with it.
    const leftRoom = this.roomId !== null;

    if (this.activeFileId === fileId && !leftRoom) return;
    this.roomId = null;
    const kept = this.switchFile(fileId);
    const stored = kept?.threads ?? this.loadStoredThreads(fileId);

    this.role = "editor";
    this.isAnonymous = false;
    this.canComment = true;
    this.commentIdentity = "personal";
    this.selfAuthorId = LOCAL_COMMENT_AUTHOR_ID;
    this.selfAuthorName = LOCAL_AUTHOR_NAME;
    this.selfAuthorColor = LOCAL_AUTHOR_COLOR;
    this.confirmed = leftRoom ? this.threads : stored;
    this.pending = [];
    this.threads = this.confirmed;

    // A desktop tab decides itself whether the copy it takes out of a room still needs saving.
    if (leftRoom) this.savedThreads = this.options.filesOnDisk === true ? this.threads : [];
    else this.savedThreads = kept?.saved ?? this.confirmed;

    this.storedThreads = leftRoom ? this.loadStoredThreads(fileId) : this.confirmed;

    if (leftRoom) this.saveLocalThreads(fileId);
    else this.readState = kept?.readState ?? new Map();
    this.readState = this.loadReadState();
    this.loaded = true;
    this.complete = true;
    this.notice = null;
    this.emit();
  }

  /** Replace local comment threads after opening a `.draftroom.json` file or creating a blank file. */
  loadOpenedFileComments(fileId: FileId, threads: readonly CommentThread[]): void {
    if (this.collabClient !== null) return;
    this.roomId = null;
    this.switchFile(fileId);
    this.role = "editor";
    this.isAnonymous = false;
    this.canComment = true;
    this.commentIdentity = "personal";
    this.selfAuthorId = LOCAL_COMMENT_AUTHOR_ID;
    this.selfAuthorName = LOCAL_AUTHOR_NAME;
    this.selfAuthorColor = LOCAL_AUTHOR_COLOR;
    this.confirmed = threads;
    this.pending = [];
    this.threads = threads;
    this.savedThreads = threads;
    this.storedThreads = this.loadStoredThreads(fileId);
    this.readState = new Map();
    this.readState = this.loadReadState();
    this.loaded = true;
    this.complete = true;
    this.notice = null;
    this.saveLocalThreads(fileId);
    this.emit();
  }

  /** Record that the person opened a thread. Clears their manual unread mark. */
  markThreadRead(threadId: CommentThreadId, timestamp?: number): void {
    const thread = this.threads.find((item) => item.id === threadId);
    const target = timestamp ?? thread?.updatedAt ?? Date.now();

    this.changeReadState(threadId, (previous) => ({
      lastReadAt: Math.max(previous?.lastReadAt ?? 0, target),
      markedUnread: false,
    }));
  }

  /** Record activity in a thread that is already open. Keeps a manual unread mark. */
  markThreadSeen(threadId: CommentThreadId, timestamp: number): void {
    this.changeReadState(threadId, (previous) => ({
      lastReadAt: Math.max(previous?.lastReadAt ?? 0, timestamp),
      markedUnread: previous?.markedUnread ?? false,
    }));
  }

  /** Manually mark a thread as unread for this person only until they open it again. */
  markThreadUnread(threadId: CommentThreadId): void {
    if (!this.threads.some((item) => item.id === threadId)) return;

    this.changeReadState(threadId, (previous) => ({
      lastReadAt: previous?.lastReadAt ?? 0,
      markedUnread: true,
    }));
  }

  /** Change one thread's read state, starting from what any tab last saved for it. */
  private changeReadState(
    threadId: CommentThreadId,
    change: (previous: CommentThreadReadState | undefined) => CommentThreadReadState,
  ): void {
    const stored = this.loadReadState();
    const shown = this.readState.get(threadId);
    const saved = stored.get(threadId);
    const next = change(saved ?? shown);

    if (sameReadState(shown, next) && sameReadState(saved ?? shown, next)) return;
    const known = new Map([...this.readState, ...stored]);
    known.set(threadId, next);
    this.readState = known;
    this.saveReadState(threadId, next);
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
    const outcome = this.dispatchAction(
      CommentAction.cases.DeleteMessage.make({ threadId, messageId }),
    );

    if (outcome.ok && !this.threads.some((thread) => thread.id === threadId)) {
      this.ownDeletions.add(threadId);
    }

    return outcome;
  }

  /** Delete an entire comment thread for everyone (first-message author or admin only). */
  deleteThread(threadId: CommentThreadId): CommentMutationResult {
    const outcome = this.dispatchAction(CommentAction.cases.DeleteThread.make({ threadId }));

    if (outcome.ok) this.ownDeletions.add(threadId);

    if (outcome.ok && this.collabClient === null) {
      this.pruneReadStateEntry(threadId);
      this.emit();
    }

    return outcome;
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

  private keepUnsentText(typed: string): void {
    if (typed.trim().length === 0) return;
    this.unsentText = this.unsentText === null ? typed : this.unsentText + "\n\n" + typed;
  }

  private saveLocalThreads(fileId: FileId): StorageResult {
    if (this.options.filesOnDisk === true) return { ok: true };
    const saved = saveLocalFileComments(fileId, this.threads);

    if (saved.ok) this.storedThreads = this.threads;

    return saved;
  }

  /** Take over changes that other tabs saved for the open local file. */
  private adoptStoredThreads(): void {
    if (this.onDisk() || this.collabClient !== null || this.activeFileId === null) return;

    const { stored, threads } = mergeLocalFileComments(
      this.activeFileId,
      this.storedThreads,
      this.threads,
    );

    this.storedThreads = stored;

    const same =
      threads.length === this.threads.length &&
      threads.every((thread, index) => thread === this.threads[index]);

    if (same) return;
    this.threads = threads;
    this.confirmed = threads;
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
    this.adoptStoredThreads();

    const authResult = Effect.runSync(
      authorizeCommentAction(
        this.selfAuthorId,
        this.role,
        this.threads,
        action,
        this.canComment,
        this.commentIdentity,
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

    const serverVersion = this.collabClient?.getSnapshot().serverVersion ?? null;

    if (serverVersion !== null && !canReadCommentAction(serverVersion, action)) {
      const reason = cannotShare(commentActionKind(action), serverVersion);
      this.notice = reason;
      this.emit();

      return { ok: false, reason };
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
        const saved = this.saveLocalThreads(this.activeFileId);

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
      this.settleWaiter(acked, { ok: true });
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

    this.loaded = true;
    this.complete = true;
    this.dropUnreadablePending();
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

  /** Drop queued actions that this server cannot read, such as a thread deleted while offline. */
  private dropUnreadablePending(): void {
    const serverVersion = this.collabClient?.getSnapshot().serverVersion ?? null;

    if (serverVersion === null) return;

    for (const { opId, action } of this.pending) {
      if (canReadCommentAction(serverVersion, action)) continue;
      this.pending = this.pending.filter((item) => !sameOpId(item.opId, opId));
      this.notice = cannotShare(commentActionKind(action), serverVersion);
      this.ownDeletions.delete(action.threadId);
      this.settleWaiter(opId, { ok: false, reason: this.notice });
    }
  }

  private settleWaiter(opId: OpId, result: CommentMutationResult): void {
    const opKey = opId.clientId + ":" + String(opId.seq);
    const waiter = this.pendingWaiters.get(opKey);

    if (waiter === undefined) return;
    this.pendingWaiters.delete(opKey);
    waiter(result);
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

    this.settleWaiter(event.opId, { ok: true });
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

    const rejected = this.pending.find((item) => sameOpId(item.opId, opId))?.action;

    if (rejected !== undefined) this.ownDeletions.delete(rejected.threadId);

    if (reason === "NotFound") this.keepUnsentText(typedText(rejected));
    this.pending = this.pending.filter((item) => !sameOpId(item.opId, opId));
    this.notice = message;
    this.recomputeThreads();
    this.persistTabQueue();
    this.settleWaiter(opId, { ok: false, reason: message });
    this.emit();
  }

  private pruneReadStateEntry(threadId: CommentThreadId): void {
    if (!this.readState.has(threadId)) return;
    const next = new Map(this.readState);
    next.delete(threadId);
    this.readState = next;
    this.saveReadState(threadId, null);
  }

  private applyConfirmedEvent(event: ConfirmedCommentEvent): void {
    if (event.seq > this.lastCommentSeq) {
      const previousCount = this.confirmed.length;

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

      if (
        Predicate.isTagged(event.action, "DeleteThread") ||
        (Predicate.isTagged(event.action, "DeleteMessage") && next.length < previousCount)
      ) {
        this.pruneReadStateEntry(event.action.threadId);
      }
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
      commentIdentity: this.commentIdentity,
      isCollaborative: this.collabClient !== null,
      loaded: this.loaded,
      complete: this.complete,
      activeFileId: this.activeFileId,
      scope: this.readScope(),
      readState: this.readState,
      notice: this.notice,
      unsentText: this.unsentText,
      unsaved: this.collabClient === null && this.threads !== this.savedThreads,
      unclaimedCount: this.unclaimedSent ? 0 : (this.tabStorage?.unclaimed?.edits.length ?? 0),
    };
  }

  private emit(): void {
    this.snapshotCache = this.buildSnapshot();

    for (const listener of this.listeners) listener();
  }
}

/** Singleton comment store for the active editor session. */
export const commentStore = new CommentStore({ filesOnDisk: desktopKey !== undefined });
