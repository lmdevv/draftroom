import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Ellipsis,
  ImagePlus,
  Pencil,
  RotateCcw,
  SmilePlus,
  Trash2,
  X,
} from "lucide-react";
import {
  DEFAULT_COMMENT_REACTIONS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_COMMENT_BODY_LENGTH,
  type AccessRole,
  type CommentAttachment,
  type CommentAuthorId,
  type CommentMessageId,
  type CommentReactionEmoji,
  type CommentStatus,
  type CommentThread,
  type CommentThreadId,
  type Point,
  type ResolvedCommentAnchor,
} from "@draftroom/core";
import { useCommentAttachmentUrl } from "./comment-attachments.ts";
import { readCommentImageFile } from "./comment-geometry.ts";
import { useEnterKey, useFloatingWindow } from "./floating-window.ts";
import type { MenuAnchor } from "./menu.tsx";

function LazyAttachmentThumb({
  attachment,
  onClick,
}: {
  readonly attachment: CommentAttachment;
  readonly onClick: () => void;
}): ReactElement {
  const src = useCommentAttachmentUrl(attachment);

  return (
    <button
      type="button"
      className="comment-attachment-thumb"
      aria-label={"Open attachment " + attachment.name}
      onClick={onClick}
    >
      {src === null ? (
        <span className="comment-attachment-loading">{attachment.name}</span>
      ) : (
        <img src={src} alt={attachment.name} />
      )}
    </button>
  );
}

type ThreadPopoverProps = {
  readonly thread: CommentThread;
  readonly resolved: ResolvedCommentAnchor;
  readonly screen: Point;
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly selfAuthorId: CommentAuthorId;
  readonly role: AccessRole;
  readonly canComment: boolean;
  readonly threadMenuOpen: boolean;
  readonly suppressEscape: boolean;
  readonly onOpenThreadMenu: (threadId: CommentThreadId, anchor: MenuAnchor) => void;
  readonly onReply: (
    threadId: CommentThreadId,
    body: string,
    attachments: readonly CommentAttachment[],
  ) => { readonly ok: true } | { readonly ok: false; readonly reason: string };
  readonly onEditMessage: (
    threadId: CommentThreadId,
    messageId: CommentMessageId,
    body: string,
  ) => { readonly ok: true } | { readonly ok: false; readonly reason: string };
  readonly onDeleteMessage: (
    threadId: CommentThreadId,
    messageId: CommentMessageId,
  ) => { readonly ok: true } | { readonly ok: false; readonly reason: string };
  readonly onToggleReaction: (
    threadId: CommentThreadId,
    messageId: CommentMessageId,
    emoji: CommentReactionEmoji,
  ) => void;
  readonly onSetStatus: (threadId: CommentThreadId, status: CommentStatus) => void;
  readonly onOpenLightbox: (attachments: readonly CommentAttachment[], index: number) => void;
  readonly onClose: () => void;
  /** Called with the text being typed when the card disappears for any reason. */
  readonly onRemoved: (threadId: CommentThreadId, typed: string) => void;
};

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

function formatTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function clampPopoverPosition(
  screen: Point,
  stageWidth: number,
  stageHeight: number,
): CSSProperties {
  const width = 316;
  const height = 380;
  const left = Math.max(12, Math.min(screen.x + 42, Math.max(12, stageWidth - width - 12)));
  const top = Math.max(12, Math.min(screen.y - 36, Math.max(12, stageHeight - height - 12)));

  return { left, top };
}

type ReactionGroup = {
  readonly emoji: CommentReactionEmoji;
  readonly count: number;
  readonly reactedBySelf: boolean;
  readonly authors: readonly string[];
};

function groupReactions(
  reactions: CommentThread["messages"][number]["reactions"],
  selfAuthorId: CommentAuthorId,
): readonly ReactionGroup[] {
  const byEmoji = new Map<
    CommentReactionEmoji,
    { count: number; reactedBySelf: boolean; authors: string[] }
  >();

  for (const reaction of reactions) {
    const entry = byEmoji.get(reaction.emoji);

    if (entry === undefined) {
      byEmoji.set(reaction.emoji, {
        count: 1,
        reactedBySelf: reaction.authorId === selfAuthorId,
        authors: [reaction.authorName],
      });
    } else {
      entry.count += 1;

      if (reaction.authorId === selfAuthorId) entry.reactedBySelf = true;
      entry.authors.push(reaction.authorName);
    }
  }

  return Array.from(byEmoji, ([emoji, data]) => ({ emoji, ...data }));
}

/** Anchored comment thread popover with replies, reactions, edit/delete actions, attachments, and resolve. */
export function CommentThreadPopover({
  thread,
  resolved,
  screen,
  stageWidth,
  stageHeight,
  selfAuthorId,
  role,
  canComment,
  threadMenuOpen,
  suppressEscape,
  onOpenThreadMenu,
  onReply,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onSetStatus,
  onOpenLightbox,
  onClose,
  onRemoved,
}: ThreadPopoverProps): ReactElement {
  const [replyBody, setReplyBody] = useState("");
  const [replyAttachments, setReplyAttachments] = useState<readonly CommentAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<CommentMessageId | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [pickerFor, setPickerFor] = useState<CommentMessageId | null>(null);
  const panelRef = useRef<HTMLDialogElement>(null);

  const floating = useFloatingWindow({
    panelRef,
    bounds: () => ({ width: stageWidth, height: stageHeight }),
    margin: 12,
    resetKey: thread.id,
  });

  const replyInputRef = useRef<HTMLTextAreaElement>(null);
  const editInputRef = useRef<HTMLTextAreaElement>(null);
  const replyFileRef = useRef<HTMLInputElement>(null);
  const canChangeStatus = canComment && (role === "editor" || role === "admin");

  useEffect(() => {
    setReplyBody("");
    setReplyAttachments([]);
    setError(null);
    setEditingId(null);
    setPickerFor(null);
  }, [thread.id]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented || suppressEscape) return;

      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }

    window.addEventListener("keydown", handleKey);

    return () => {
      window.removeEventListener("keydown", handleKey);
    };
  }, [onClose, suppressEscape]);

  const edited = thread.messages.find((message) => message.id === editingId);
  const editChanged = edited !== undefined && edited.body !== editDraft;

  // Enter closes the window. With a draft it leads back to the text.
  useEnterKey(
    () => {
      if (editChanged) editInputRef.current?.focus();
      else if (replyBody !== "" || replyAttachments.length > 0) replyInputRef.current?.focus();
      else onClose();
    },
    !suppressEscape && !threadMenuOpen && pickerFor === null,
  );

  const handleRemoved = useEffectEvent(() => {
    const typed = editChanged ? [editDraft] : [];

    if (replyBody.trim().length > 0) typed.push(replyBody);
    onRemoved(thread.id, typed.join("\n\n"));
  });

  useLayoutEffect(() => () => handleRemoved(), []);

  const canReply = replyBody.trim().length > 0 || replyAttachments.length > 0;

  async function addReplyFiles(files: readonly File[]) {
    setError(null);
    const remaining = MAX_ATTACHMENTS_PER_MESSAGE - replyAttachments.length;

    if (remaining <= 0) {
      setError("Up to " + String(MAX_ATTACHMENTS_PER_MESSAGE) + " images per reply.");

      return;
    }

    const results = await Promise.all(
      files.slice(0, remaining).map((file) => readCommentImageFile(file)),
    );

    const added: CommentAttachment[] = [];

    for (const result of results) {
      if (result.ok) added.push(result.attachment);
      else setError(result.reason);
    }

    if (added.length > 0) setReplyAttachments((current) => [...current, ...added]);
  }

  function submitReply() {
    if (!canReply) return;
    const outcome = onReply(thread.id, replyBody, replyAttachments);

    if (outcome.ok) {
      setReplyBody("");
      setReplyAttachments([]);
      setError(null);
    } else {
      setError(outcome.reason);
    }
  }

  function submitEdit(messageId: CommentMessageId) {
    const outcome = onEditMessage(thread.id, messageId, editDraft);

    if (outcome.ok) {
      setEditingId(null);
      setEditDraft("");
      setError(null);
    } else {
      setError(outcome.reason);
    }
  }

  const headerTitle =
    resolved.layerName !== null ? "Thread on " + resolved.layerName : "Canvas thread";

  return (
    <dialog
      ref={panelRef}
      open
      tabIndex={-1}
      className="comment-popover"
      data-testid="comment-thread-popover"
      data-thread-id={thread.id}
      aria-label={headerTitle}
      style={{ ...clampPopoverPosition(screen, stageWidth, stageHeight), ...floating.style }}
    >
      <div
        className="comment-popover-head"
        data-dragging={floating.dragging || undefined}
        {...floating.handleProps}
      >
        <span className="comment-popover-title">{headerTitle}</span>
        {thread.status === "open" ? (
          <button
            type="button"
            className="comment-icon-btn"
            aria-label="Resolve comment"
            title={canChangeStatus ? "Resolve comment" : "Only editors can resolve comments"}
            disabled={!canChangeStatus}
            onClick={() => onSetStatus(thread.id, "resolved")}
          >
            <CheckCircle2 size={15} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="comment-icon-btn"
            aria-label="Reopen comment"
            title={canChangeStatus ? "Reopen comment" : "Only editors can reopen comments"}
            disabled={!canChangeStatus}
            onClick={() => onSetStatus(thread.id, "open")}
          >
            <RotateCcw size={15} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="comment-icon-btn"
          aria-label="Comment thread actions"
          aria-haspopup="menu"
          aria-expanded={threadMenuOpen}
          title="Comment thread actions"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            onOpenThreadMenu(thread.id, { x: box.right, y: box.bottom + 4, align: "end" });
          }}
        >
          <Ellipsis size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="comment-icon-btn"
          aria-label="Close thread"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      {resolved.orphaned ? (
        <div className="comment-orphan-banner" data-testid="comment-orphan-notice" role="note">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            Anchored layer{resolved.layerName === null ? "" : ' "' + resolved.layerName + '"'} was
            deleted — pinned at its last position.
          </span>
        </div>
      ) : null}

      <ul className="comment-messages" aria-label="Comment messages">
        {thread.messages.map((msg) => {
          const isOwn = msg.author.id === selfAuthorId;
          const canEdit = canComment && isOwn;
          const canDelete = canComment && (isOwn || role === "admin");
          const isDeleted = msg.deleted === true;
          const groups = groupReactions(msg.reactions, selfAuthorId);

          const avatarStyle: CSSProperties = { background: msg.author.color };

          return (
            <li key={msg.id} className="comment-message" data-comment-message={msg.id}>
              <div className="comment-message-head">
                <span className="comment-avatar" style={avatarStyle} aria-hidden="true">
                  {initialsFor(msg.author.name)}
                </span>
                <span className="comment-author">{msg.author.name}</span>
                <span className="comment-time">
                  {formatTime(msg.createdAt)}
                  {msg.editedAt !== undefined && !isDeleted ? " (edited)" : ""}
                </span>
                {(canEdit || canDelete) && !isDeleted ? (
                  <div className="comment-message-actions">
                    {canEdit ? (
                      <button
                        type="button"
                        className="comment-icon-btn"
                        aria-label={"Edit message by " + msg.author.name}
                        title="Edit message"
                        onClick={() => {
                          setEditingId(msg.id);
                          setEditDraft(msg.body);
                        }}
                      >
                        <Pencil size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                    {canDelete ? (
                      <button
                        type="button"
                        className="comment-icon-btn"
                        aria-label={"Delete message by " + msg.author.name}
                        title="Delete message"
                        onClick={() => {
                          const result = onDeleteMessage(thread.id, msg.id);

                          if (!result.ok) setError(result.reason);
                        }}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {editingId === msg.id ? (
                <div className="comment-edit-form">
                  <textarea
                    ref={editInputRef}
                    className="comment-textarea"
                    aria-label="Edit comment message"
                    maxLength={MAX_COMMENT_BODY_LENGTH}
                    value={editDraft}
                    onChange={(event) => setEditDraft(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setEditingId(null);
                      } else if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        event.stopPropagation();
                        submitEdit(msg.id);
                      }
                    }}
                  />
                  <div className="comment-form-footer">
                    <button
                      type="button"
                      className="comment-btn-secondary"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="comment-btn-primary"
                      disabled={editDraft.trim().length === 0}
                      onClick={() => submitEdit(msg.id)}
                    >
                      Save
                    </button>
                  </div>
                </div>
              ) : isDeleted ? (
                <p className="comment-body comment-body-deleted">Message deleted</p>
              ) : msg.body.length > 0 ? (
                <p className="comment-body">{msg.body}</p>
              ) : null}

              {!isDeleted && msg.attachments.length > 0 ? (
                <div className="comment-attachments">
                  {msg.attachments.map((att, attIndex) => (
                    <LazyAttachmentThumb
                      key={att.id}
                      attachment={att}
                      onClick={() => onOpenLightbox(msg.attachments, attIndex)}
                    />
                  ))}
                </div>
              ) : null}

              {!isDeleted ? (
                <div className="comment-reactions">
                  {groups.map((group) => (
                    <button
                      key={group.emoji}
                      type="button"
                      className="comment-reaction-chip"
                      aria-pressed={group.reactedBySelf}
                      disabled={!canComment}
                      aria-label={
                        group.emoji +
                        " reaction, " +
                        String(group.count) +
                        " (" +
                        group.authors.join(", ") +
                        ")"
                      }
                      title={group.authors.join(", ")}
                      onClick={() => onToggleReaction(thread.id, msg.id, group.emoji)}
                    >
                      <span>{group.emoji}</span>
                      <span>{group.count}</span>
                    </button>
                  ))}
                  {canComment ? (
                    <>
                      <button
                        type="button"
                        className="comment-icon-btn"
                        aria-label="Add reaction"
                        aria-expanded={pickerFor === msg.id}
                        title="Add reaction"
                        onClick={() =>
                          setPickerFor((current) => (current === msg.id ? null : msg.id))
                        }
                      >
                        <SmilePlus size={13} aria-hidden="true" />
                      </button>
                      {pickerFor === msg.id ? (
                        <fieldset className="comment-reaction-picker" aria-label="Pick a reaction">
                          {DEFAULT_COMMENT_REACTIONS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              className="comment-reaction-option"
                              aria-label={"React with " + emoji}
                              onClick={() => {
                                onToggleReaction(thread.id, msg.id, emoji);
                                setPickerFor(null);
                              }}
                            >
                              {emoji}
                            </button>
                          ))}
                        </fieldset>
                      ) : null}
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {!canComment ? (
        <div className="comment-form" data-testid="comment-anonymous-readonly">
          <p className="comment-time">Only team members can reply or react.</p>
        </div>
      ) : (
        <div className="comment-form">
          <textarea
            ref={replyInputRef}
            className="comment-textarea"
            aria-label="Reply to comment"
            placeholder="Reply…"
            maxLength={MAX_COMMENT_BODY_LENGTH}
            value={replyBody}
            onChange={(event) => {
              setReplyBody(event.currentTarget.value);

              if (error !== null) setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.stopPropagation();
                submitReply();
              }
            }}
          />
          {replyAttachments.length > 0 ? (
            <div className="comment-attachments" style={{ paddingLeft: 0 }}>
              {replyAttachments.map((att) => (
                <div key={att.id} className="comment-attachment-thumb">
                  <img src={att.dataUrl} alt={att.name} />
                  <button
                    type="button"
                    className="comment-attachment-remove"
                    aria-label={"Remove " + att.name}
                    onClick={() =>
                      setReplyAttachments((current) => current.filter((item) => item.id !== att.id))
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
              ref={replyFileRef}
              type="file"
              hidden
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif"
              aria-label="Attach reply image"
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void addReplyFiles(files);
              }}
            />
            <button
              type="button"
              className="comment-icon-btn"
              title="Attach image"
              aria-label="Attach reply image"
              onClick={() => replyFileRef.current?.click()}
            >
              <ImagePlus size={15} aria-hidden="true" />
            </button>
            <span className="comment-spacer" />
            <button
              type="button"
              className="comment-btn-primary"
              disabled={!canReply}
              onClick={submitReply}
            >
              Reply
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
