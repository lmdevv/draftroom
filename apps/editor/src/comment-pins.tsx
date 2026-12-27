import type { CSSProperties, ReactElement } from "react";
import { Check } from "lucide-react";
import {
  isCommentThreadUnread,
  type Camera,
  type CommentAuthorId,
  type CommentThreadId,
  type CommentThreadReadState,
  type PageId,
  type ResolvedCommentThread,
} from "@draftroom/core";

type CommentPinsProps = {
  readonly items: readonly ResolvedCommentThread[];
  readonly activePageId: PageId;
  readonly camera: Camera;
  readonly hidden: boolean;
  readonly showResolved: boolean;
  readonly activeThreadId: CommentThreadId | null;
  readonly selfAuthorId: CommentAuthorId;
  readonly readState: ReadonlyMap<CommentThreadId, CommentThreadReadState>;
  readonly onSelectThread: (threadId: CommentThreadId) => void;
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

/**
 * Screen-space overlay rendering constant-size comment pins anchored to world coordinates
 * or layers on the active page. Excludes pins from canvas exports and MCP screenshots.
 */
export function CommentPins({
  items,
  activePageId,
  camera,
  hidden,
  showResolved,
  activeThreadId,
  selfAuthorId,
  readState,
  onSelectThread,
}: CommentPinsProps): ReactElement | null {
  if (hidden) return null;

  const visible = items.filter(({ thread, resolved }) => {
    if (resolved.pageId !== activePageId) return false;

    if (thread.status === "resolved" && !showResolved && thread.id !== activeThreadId) {
      return false;
    }

    return true;
  });

  if (visible.length === 0) return null;

  return (
    <section
      className="comment-pins-overlay"
      data-testid="comment-pins-overlay"
      aria-label="Canvas comment pins"
    >
      {visible.map(({ thread, resolved }) => {
        const root = thread.messages[0];
        const screenX = resolved.x * camera.zoom + camera.x;
        const screenY = resolved.y * camera.zoom + camera.y;
        const unread = isCommentThreadUnread(thread, readState.get(thread.id), selfAuthorId);
        const active = thread.id === activeThreadId;
        const replyCount = Math.max(0, thread.messages.length - 1);

        const style = {
          transform: "translate(" + String(screenX) + "px, " + String(screenY) + "px)",
          "--pin-color": root.author.color,
        } satisfies CSSProperties & { readonly "--pin-color": string };

        const preview = root.deleted === true ? "Message deleted" : root.body.slice(0, 60);
        const statusParts: string[] = [];

        if (replyCount > 0) {
          statusParts.push(String(replyCount) + (replyCount === 1 ? " reply" : " replies"));
        }

        if (unread) statusParts.push("unread");

        if (thread.status === "resolved") statusParts.push("resolved");

        if (resolved.orphaned) statusParts.push("anchored layer deleted");

        const ariaLabel =
          "Comment by " +
          root.author.name +
          (preview.length > 0 ? ": " + preview : "") +
          (statusParts.length > 0 ? " (" + statusParts.join(", ") + ")" : "");

        return (
          <button
            key={thread.id}
            type="button"
            className="comment-pin"
            data-comment-pin={thread.id}
            data-comment-status={thread.status}
            data-comment-unread={unread ? "true" : "false"}
            data-comment-active={active ? "true" : undefined}
            data-comment-orphaned={resolved.orphaned ? "true" : undefined}
            data-world-x={String(resolved.x)}
            data-world-y={String(resolved.y)}
            style={style}
            aria-label={ariaLabel}
            aria-expanded={active}
            title={ariaLabel}
            onClick={(event) => {
              event.stopPropagation();
              onSelectThread(thread.id);
            }}
          >
            {thread.status === "resolved" ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              initialsFor(root.author.name)
            )}
            {unread ? <span className="comment-pin-unread-dot" aria-hidden="true" /> : null}
            {replyCount > 0 ? (
              <span className="comment-pin-count" aria-hidden="true">
                {thread.messages.length}
              </span>
            ) : null}
          </button>
        );
      })}
    </section>
  );
}
