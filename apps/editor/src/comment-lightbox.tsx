import { useEffect, useRef, type ReactElement } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { CommentAttachment } from "@draftroom/core";
import { useCommentAttachmentUrl } from "./comment-attachments.ts";

type LightboxProps = {
  readonly attachments: readonly CommentAttachment[];
  readonly index: number;
  readonly onChangeIndex: (index: number) => void;
  readonly onClose: () => void;
};

/** Accessible modal image lightbox for comment attachments with keyboard navigation. */
export function CommentLightbox({
  attachments,
  index,
  onChangeIndex,
  onClose,
}: LightboxProps): ReactElement | null {
  const closeRef = useRef<HTMLButtonElement>(null);
  const current = attachments[index];
  const resolvedUrl = useCommentAttachmentUrl(current);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowLeft" && attachments.length > 1) {
        event.preventDefault();
        onChangeIndex((index - 1 + attachments.length) % attachments.length);
      } else if (event.key === "ArrowRight" && attachments.length > 1) {
        event.preventDefault();
        onChangeIndex((index + 1) % attachments.length);
      }
    }

    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      previous?.focus();
    };
  }, [attachments.length, index, onChangeIndex, onClose]);

  if (current === undefined) return null;

  return (
    <div
      className="comment-lightbox-backdrop"
      data-testid="comment-lightbox"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <dialog
        open
        className="comment-lightbox"
        aria-modal="true"
        aria-label={"Attachment preview: " + current.name}
      >
        <div className="comment-lightbox-bar">
          <span className="comment-lightbox-title">{current.name}</span>
          {attachments.length > 1 ? (
            <>
              <button
                type="button"
                aria-label="Previous attachment"
                onClick={() => onChangeIndex((index - 1 + attachments.length) % attachments.length)}
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <span aria-live="polite">
                {index + 1} / {attachments.length}
              </span>
              <button
                type="button"
                aria-label="Next attachment"
                onClick={() => onChangeIndex((index + 1) % attachments.length)}
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </>
          ) : null}
          <button
            ref={closeRef}
            type="button"
            aria-label="Close attachment preview"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="comment-lightbox-stage">
          {resolvedUrl === null ? (
            <p className="comment-time">Loading attachment…</p>
          ) : (
            <img src={resolvedUrl} alt={current.name} />
          )}
        </div>
      </dialog>
    </div>
  );
}
