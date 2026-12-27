import "./comments.css";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Effect } from "effect";
import {
  type Camera,
  type CommentAnchor,
  type CommentAttachment,
  type CommentThreadId,
  type DesignFile,
  type PageId,
  type Point,
  type Sheet,
} from "@draftroom/core";
import { CommentComposer } from "./comment-composer.tsx";
import { resolveCanvasCommentAnchor } from "./comment-geometry.ts";
import { CommentLightbox } from "./comment-lightbox.tsx";
import { CommentPins } from "./comment-pins.tsx";
import { commentStore, type CommentStoreSnapshot } from "./comment-store.ts";
import { CommentThreadPopover } from "./comment-thread-popover.tsx";
import { writeClipboardText } from "./copy-layer.ts";
import { indexScene } from "./geometry.ts";
import type { MenuAnchor } from "./menu.tsx";
import { session } from "./session.ts";

/** Draft composer anchor created when clicking the canvas with the Comment tool. */
export interface PendingCommentComposer {
  readonly anchor: CommentAnchor;
  readonly screen: Point;
}

/** Transient toast shown immediately after resolving a thread with an Undo action. */
export interface ResolvedCommentToast {
  readonly threadId: CommentThreadId;
}

type CommentOverlayProps = {
  readonly design: DesignFile;
  readonly sheet: Sheet;
  readonly camera: Camera;
  readonly stage: HTMLElement | null;
  readonly commentsState: CommentStoreSnapshot;
  readonly commentsHidden: boolean;
  readonly showResolved: boolean;
  readonly activeThreadId: CommentThreadId | null;
  readonly openMenuThreadId: CommentThreadId | null;
  readonly suppressPopoverEscape: boolean;
  readonly pendingComposer: PendingCommentComposer | null;
  readonly resolvedToast: ResolvedCommentToast | null;
  readonly onSelectThread: (threadId: CommentThreadId) => void;
  readonly onOpenThreadMenu: (threadId: CommentThreadId, anchor: MenuAnchor) => void;
  readonly onCloseThread: () => void;
  readonly onSubmitComposer: (
    anchor: CommentAnchor,
    body: string,
    attachments: readonly CommentAttachment[],
  ) => { readonly ok: true } | { readonly ok: false; readonly reason: string };
  readonly onCancelComposer: () => void;
  readonly onThreadResolved: (threadId: CommentThreadId) => void;
  readonly onUndoResolved: (threadId: CommentThreadId) => void;
  readonly onDismissToast: () => void;
};

/** Show a comment warning, with the text that could not be sent when there is any. */
function CommentNotice({
  notice,
  unsentText,
}: {
  readonly notice: string | null;
  readonly unsentText: string | null;
}): ReactElement | null {
  if (notice === null && unsentText === null) return null;

  return (
    <div className="comment-toast comment-notice" data-testid="comment-notice" role="alert">
      <div className="comment-notice-body">
        {notice === null ? null : <span>{notice}</span>}
        {unsentText === null ? null : (
          <>
            <span>Your unsent text:</span>
            <textarea readOnly aria-label="Unsent comment text" rows={3} value={unsentText} />
          </>
        )}
      </div>
      {unsentText === null ? null : (
        <button
          type="button"
          className="comment-toast-undo"
          onClick={() => {
            void Effect.runPromise(
              writeClipboardText(unsentText).pipe(
                Effect.match({
                  onSuccess: () => session.reportNotice("Copied the unsent comment text"),
                  onFailure: () =>
                    session.reportNotice("Clipboard unavailable. Select the text to copy it."),
                }),
              ),
            );
          }}
        >
          Copy text
        </button>
      )}
      <button
        type="button"
        className="comment-toast-undo"
        aria-label="Dismiss comment error"
        onClick={() => commentStore.clearNotice()}
      >
        ×
      </button>
    </div>
  );
}

/**
 * Coordinates canvas comment pins, new-comment composer, open thread popover,
 * attachment lightbox, resolved-toast with undo, and deleted-layer fallback tracking.
 */
export function CommentOverlay({
  design,
  sheet,
  camera,
  stage,
  commentsState,
  commentsHidden,
  showResolved,
  activeThreadId,
  openMenuThreadId,
  suppressPopoverEscape,
  pendingComposer,
  resolvedToast,
  onSelectThread,
  onOpenThreadMenu,
  onCloseThread,
  onSubmitComposer,
  onCancelComposer,
  onThreadResolved,
  onUndoResolved,
  onDismissToast,
}: CommentOverlayProps): ReactElement {
  const [lightbox, setLightbox] = useState<{
    readonly attachments: readonly CommentAttachment[];
    readonly index: number;
  } | null>(null);

  const lastKnownPositions = useRef(
    new Map<CommentThreadId, { readonly pageId: PageId; readonly x: number; readonly y: number }>(),
  );

  const activeScene = useMemo(() => indexScene(sheet, stage ?? undefined), [sheet, stage]);

  const resolvedItems = useMemo(
    () =>
      commentsState.threads.map((thread) => ({
        thread,
        resolved: resolveCanvasCommentAnchor(design, thread.anchor, activeScene),
      })),
    [commentsState.threads, design, activeScene],
  );

  // Track last known world positions in standalone local files (collaborative rooms compute fallbacks on the server).
  useEffect(() => {
    const cache = lastKnownPositions.current;

    if (commentsState.isCollaborative) {
      cache.clear();

      return;
    }

    const liveIds = new Set<CommentThreadId>();

    for (const { thread, resolved } of resolvedItems) {
      liveIds.add(thread.id);

      if (thread.anchor.kind !== "layer") continue;

      if (!resolved.orphaned) {
        cache.set(thread.id, { pageId: resolved.pageId, x: resolved.x, y: resolved.y });
      } else {
        const previous = cache.get(thread.id);

        if (previous !== undefined) {
          commentStore.updateAnchorFallback(thread.id, previous.pageId, previous.x, previous.y);
          cache.delete(thread.id);
        }
      }
    }

    for (const key of cache.keys()) {
      if (!liveIds.has(key)) cache.delete(key);
    }
  }, [commentsState.isCollaborative, resolvedItems]);

  const activeItem =
    activeThreadId === null
      ? undefined
      : resolvedItems.find(
          (entry) =>
            entry.thread.id === activeThreadId && entry.resolved.pageId === design.activePageId,
        );

  const activeThread = activeItem?.thread;
  const activeId = activeThread?.id ?? null;
  const activeStatus = activeThread?.status ?? null;
  const activeUpdatedAt = activeThread?.updatedAt ?? 0;

  // Close the popover when a thread is resolved remotely while resolved threads are hidden.
  useEffect(() => {
    if (activeId === null) return;

    if (activeStatus === "resolved" && !showResolved) {
      onCloseThread();

      return;
    }

    commentStore.markThreadSeen(activeId, activeUpdatedAt);
  }, [activeId, activeStatus, activeUpdatedAt, showResolved, onCloseThread]);

  const stageWidth = stage?.clientWidth ?? 960;
  const stageHeight = stage?.clientHeight ?? 640;

  return (
    <>
      <CommentPins
        items={resolvedItems}
        activePageId={design.activePageId}
        camera={camera}
        hidden={commentsHidden}
        showResolved={showResolved}
        activeThreadId={activeThreadId}
        selfAuthorId={commentsState.selfAuthorId}
        readState={commentsState.readState}
        onSelectThread={onSelectThread}
      />

      {pendingComposer === null ? null : (
        <CommentComposer
          anchor={pendingComposer.anchor}
          screen={pendingComposer.screen}
          stageWidth={stageWidth}
          stageHeight={stageHeight}
          onSubmit={(body, attachments) =>
            onSubmitComposer(pendingComposer.anchor, body, attachments)
          }
          onCancel={onCancelComposer}
        />
      )}

      {activeItem === undefined ? null : (
        <CommentThreadPopover
          thread={activeItem.thread}
          resolved={activeItem.resolved}
          screen={{
            x: activeItem.resolved.x * camera.zoom + camera.x,
            y: activeItem.resolved.y * camera.zoom + camera.y,
          }}
          stageWidth={stageWidth}
          stageHeight={stageHeight}
          selfAuthorId={commentsState.selfAuthorId}
          role={commentsState.role}
          canComment={commentsState.canComment}
          threadMenuOpen={openMenuThreadId === activeItem.thread.id}
          suppressEscape={suppressPopoverEscape}
          onOpenThreadMenu={onOpenThreadMenu}
          onReply={(threadId, body, attachments) =>
            commentStore.addReply(threadId, body, attachments)
          }
          onEditMessage={(threadId, messageId, body) =>
            commentStore.editMessage(threadId, messageId, body)
          }
          onDeleteMessage={(threadId, messageId) => {
            const result = commentStore.deleteMessage(threadId, messageId);

            if (result.ok && activeItem.thread.messages.length <= 1) onCloseThread();

            return result;
          }}
          onToggleReaction={(threadId, messageId, emoji) => {
            commentStore.toggleReaction(threadId, messageId, emoji);
          }}
          onSetStatus={(threadId, status) => {
            const result = commentStore.setThreadStatus(threadId, status);

            if (result.ok && status === "resolved") onThreadResolved(threadId);
          }}
          onOpenLightbox={(attachments, index) => setLightbox({ attachments, index })}
          onClose={onCloseThread}
          onRemoved={(threadId, typed) => {
            // Leaving the room or file closes the card too, but deletes nothing.
            if (commentStore.getSnapshot().scope === commentsState.scope) {
              commentStore.reportOpenThreadGone(threadId, typed);
            }
          }}
        />
      )}

      <CommentNotice notice={commentsState.notice} unsentText={commentsState.unsentText} />

      {resolvedToast === null ? null : (
        <output className="comment-toast" data-testid="comment-resolved-toast" aria-live="polite">
          <span>Comment resolved</span>
          <button
            type="button"
            className="comment-toast-undo"
            onClick={() => onUndoResolved(resolvedToast.threadId)}
          >
            Undo
          </button>
          <button
            type="button"
            className="comment-toast-undo"
            aria-label="Dismiss notification"
            onClick={onDismissToast}
          >
            ×
          </button>
        </output>
      )}

      {lightbox === null ? null : (
        <CommentLightbox
          attachments={lightbox.attachments}
          index={lightbox.index}
          onChangeIndex={(index) =>
            setLightbox((current) => (current === null ? null : { ...current, index }))
          }
          onClose={() => setLightbox(null)}
        />
      )}
    </>
  );
}
