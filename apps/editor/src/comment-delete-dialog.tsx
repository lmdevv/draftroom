import { useId, useLayoutEffect, useRef, type ReactElement } from "react";
import { X } from "lucide-react";
import type { CommentThread } from "@draftroom/core";

type CommentDeleteDialogProps = {
  readonly thread: CommentThread;
  readonly isCollaborative: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
};

/** Modal confirmation dialog before permanently deleting an entire comment thread. */
export function CommentDeleteDialog({
  thread,
  isCollaborative,
  onConfirm,
  onCancel,
}: CommentDeleteDialogProps): ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const replyCount = Math.max(0, thread.messages.length - 1);

  useLayoutEffect(() => {
    const returnTo = document.activeElement;
    const dialog = dialogRef.current;

    if (dialog !== null && !dialog.open) dialog.showModal();

    return () => {
      if (dialog !== null && dialog.open) dialog.close();
      const focused = document.activeElement;

      const moved =
        focused !== null && focused !== document.body && dialog?.contains(focused) !== true;

      if (!moved && returnTo instanceof HTMLElement && returnTo.isConnected) {
        returnTo.focus({ preventScroll: true });
      }
    };
  }, []);

  const description =
    replyCount > 0
      ? "Remove this thread and its " +
        String(replyCount) +
        (replyCount === 1 ? " reply" : " replies") +
        " permanently" +
        (isCollaborative ? " for everyone" : "") +
        "? This action cannot be undone."
      : "Remove this comment permanently" +
        (isCollaborative ? " for everyone" : "") +
        "? This action cannot be undone.";

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      className="comment-confirm-dialog"
      data-testid="comment-delete-dialog"
      data-thread-id={thread.id}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <div className="comment-confirm-head">
        <h2 id={titleId}>Delete thread</h2>
        <button
          type="button"
          className="comment-icon-btn"
          aria-label="Cancel deleting thread"
          onClick={onCancel}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <p id={descId} className="comment-confirm-body">
        {description}
      </p>
      <div className="comment-confirm-actions">
        <button type="button" className="comment-btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="comment-btn-danger" onClick={onConfirm}>
          Delete
        </button>
      </div>
    </dialog>
  );
}
