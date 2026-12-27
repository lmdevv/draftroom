import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { ImagePlus, X } from "lucide-react";
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_COMMENT_BODY_LENGTH,
  type CommentAnchor,
  type CommentAttachment,
  type Point,
} from "@draftroom/core";
import { readCommentImageFile } from "./comment-geometry.ts";
import { needsEnterKey, useFloatingWindow } from "./floating-window.ts";

type ComposerProps = {
  readonly anchor: CommentAnchor;
  readonly screen: Point;
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly onSubmit: (
    body: string,
    attachments: readonly CommentAttachment[],
  ) => { readonly ok: true } | { readonly ok: false; readonly reason: string };
  readonly onCancel: () => void;
};

function clampCardPosition(screen: Point, stageWidth: number, stageHeight: number): CSSProperties {
  const width = 316;
  const height = 240;
  const left = Math.max(12, Math.min(screen.x + 16, Math.max(12, stageWidth - width - 12)));
  const top = Math.max(12, Math.min(screen.y - 16, Math.max(12, stageHeight - height - 12)));

  return { left, top };
}

/** Anchored canvas composer shown after clicking the canvas with the Comment tool. */
export function CommentComposer({
  anchor,
  screen,
  stageWidth,
  stageHeight,
  onSubmit,
  onCancel,
}: ComposerProps): ReactElement {
  const [body, setBody] = useState("");
  const [attachments, setAttachments] = useState<readonly CommentAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDialogElement>(null);

  const floating = useFloatingWindow({
    panelRef,
    bounds: () => ({ width: stageWidth, height: stageHeight }),
    margin: 12,
    resetKey: anchor,
  });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (
        event.key !== "Enter" ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        event.defaultPrevented ||
        needsEnterKey(event.target)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }

    window.addEventListener("keydown", handleKey);

    return () => window.removeEventListener("keydown", handleKey);
  }, [onCancel]);

  const canSubmit = body.trim().length > 0 || attachments.length > 0;

  async function addFiles(files: readonly File[]) {
    setError(null);
    const remaining = MAX_ATTACHMENTS_PER_MESSAGE - attachments.length;

    if (remaining <= 0) {
      setError("Up to " + String(MAX_ATTACHMENTS_PER_MESSAGE) + " images per comment.");

      return;
    }

    const toProcess = files.slice(0, remaining);
    const results = await Promise.all(toProcess.map((file) => readCommentImageFile(file)));
    const added: CommentAttachment[] = [];

    for (const result of results) {
      if (result.ok) added.push(result.attachment);
      else setError(result.reason);
    }

    if (added.length > 0) setAttachments((current) => [...current, ...added]);
  }

  function submit() {
    if (!canSubmit) return;
    const outcome = onSubmit(body, attachments);

    if (!outcome.ok) setError(outcome.reason);
  }

  const targetLabel =
    anchor.kind === "layer" ? "Comment on " + (anchor.layerName ?? "layer") : "Comment on canvas";

  return (
    <dialog
      ref={panelRef}
      open
      tabIndex={-1}
      className="comment-composer"
      data-testid="comment-composer"
      aria-label="New comment"
      style={{ ...clampCardPosition(screen, stageWidth, stageHeight), ...floating.style }}
    >
      <div
        className="comment-composer-head"
        data-dragging={floating.dragging || undefined}
        {...floating.handleProps}
      >
        <span className="comment-popover-title">{targetLabel}</span>
        <button
          type="button"
          className="comment-icon-btn"
          aria-label="Cancel comment"
          onClick={onCancel}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <div className="comment-form">
        <textarea
          ref={textareaRef}
          className="comment-textarea"
          aria-label="New comment"
          placeholder="Add a comment…"
          maxLength={MAX_COMMENT_BODY_LENGTH}
          value={body}
          onChange={(event) => {
            setBody(event.currentTarget.value);

            if (error !== null) setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            } else if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.stopPropagation();
              submit();
            }
          }}
        />
        {attachments.length > 0 ? (
          <div className="comment-attachments" style={{ paddingLeft: 0 }}>
            {attachments.map((att) => (
              <div key={att.id} className="comment-attachment-thumb">
                <img src={att.dataUrl} alt={att.name} />
                <button
                  type="button"
                  className="comment-attachment-remove"
                  aria-label={"Remove " + att.name}
                  onClick={() =>
                    setAttachments((current) => current.filter((item) => item.id !== att.id))
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {error === null ? null : (
          <p className="comment-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="comment-form-footer">
          <input
            ref={fileRef}
            type="file"
            hidden
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif"
            aria-label="Attach comment image"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void addFiles(files);
            }}
          />
          <button
            type="button"
            className="comment-icon-btn"
            title="Attach image (PNG, JPEG, WebP, GIF)"
            aria-label="Attach image"
            onClick={() => fileRef.current?.click()}
          >
            <ImagePlus size={15} aria-hidden="true" />
          </button>
          <span className="comment-spacer" />
          <button type="button" className="comment-btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="comment-btn-primary"
            disabled={!canSubmit}
            onClick={submit}
          >
            Post
          </button>
        </div>
      </div>
    </dialog>
  );
}
