import { useMemo, type CSSProperties, type ReactElement } from "react";
import { Eye, EyeOff, MessageCircle, X } from "lucide-react";
import {
  filterAndSortCommentThreads,
  isCommentThreadUnread,
  type CommentAuthorId,
  type CommentSortMode,
  type CommentThread,
  type CommentThreadId,
  type DesignFile,
  type PageId,
} from "@draftroom/core";
import { sceneOverrideForPage } from "./comment-geometry.ts";
import type { Scene } from "./geometry.ts";

/** Filter and sort state shared between the comments panel and canvas pin overlay. */
export interface CommentPanelFilters {
  readonly search: string;
  readonly author: string;
  readonly pageFilter: "all" | "current" | PageId;
  readonly showResolved: boolean;
  readonly sort: CommentSortMode;
}

type CommentPanelProps = {
  readonly design: DesignFile;
  readonly activeScene: Scene;
  readonly threads: readonly CommentThread[];
  readonly filters: CommentPanelFilters;
  readonly commentsHidden: boolean;
  readonly activeThreadId: CommentThreadId | null;
  readonly selfAuthorId: CommentAuthorId;
  readonly isAnonymous?: boolean;
  readonly readTimestamps: ReadonlyMap<CommentThreadId, number>;
  readonly onChangeFilters: (next: CommentPanelFilters) => void;
  readonly onToggleHidden: () => void;
  readonly onSelectThread: (threadId: CommentThreadId) => void;
  readonly onClose: () => void;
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

/** Right-sidebar comments panel with search, author/page filters, show-resolved switch, and sorting. */
export function CommentPanel({
  design,
  activeScene,
  threads,
  filters,
  commentsHidden,
  activeThreadId,
  selfAuthorId,
  isAnonymous = false,
  readTimestamps,
  onChangeFilters,
  onToggleHidden,
  onSelectThread,
  onClose,
}: CommentPanelProps): ReactElement {
  const authors = useMemo(() => {
    const names = new Set<string>();

    for (const thread of threads) {
      for (const msg of thread.messages) names.add(msg.author.name);
    }

    return Array.from(names).toSorted((a, b) => a.localeCompare(b));
  }, [threads]);

  const pageNames = useMemo(() => {
    const map = new Map<PageId, string>();

    for (const page of design.pages) map.set(page.id, page.name);

    return map;
  }, [design.pages]);

  const resolvedItems = useMemo(() => {
    let pageId: PageId | undefined;

    if (filters.pageFilter === "current") pageId = design.activePageId;
    else if (filters.pageFilter !== "all") pageId = filters.pageFilter;

    return filterAndSortCommentThreads(
      threads,
      design.pages,
      {
        ...(filters.search.trim().length > 0 && { search: filters.search }),
        ...(filters.author.length > 0 && { author: filters.author }),
        ...(pageId !== undefined && { pageId }),
        status: filters.showResolved ? "all" : "open",
        sort: filters.sort,
      },
      sceneOverrideForPage(design.activePageId, activeScene),
    );
  }, [threads, design.pages, design.activePageId, filters, activeScene]);

  return (
    <aside className="right comments-panel" data-testid="comments-panel" aria-label="Comments">
      <div className="comments-panel-head">
        <h2>
          <MessageCircle size={15} aria-hidden="true" />
          Comments <span>{resolvedItems.length}</span>
        </h2>
        <button
          type="button"
          className="comment-icon-btn"
          aria-label={commentsHidden ? "Show comments" : "Hide comments"}
          aria-pressed={commentsHidden}
          title={commentsHidden ? "Show comment pins on canvas" : "Hide comment pins on canvas"}
          onClick={onToggleHidden}
        >
          {commentsHidden ? (
            <EyeOff size={15} aria-hidden="true" />
          ) : (
            <Eye size={15} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className="comment-icon-btn"
          aria-label="Close comments panel"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      {commentsHidden ? (
        <div className="comments-hidden-notice">
          <span>Pins are hidden on canvas.</span>
          <button type="button" className="comment-btn-secondary" onClick={onToggleHidden}>
            Show
          </button>
        </div>
      ) : null}

      <div className="comments-panel-filters">
        <input
          type="search"
          className="comments-search-input"
          aria-label="Search comments"
          placeholder="Search comments…"
          value={filters.search}
          onChange={(event) => onChangeFilters({ ...filters, search: event.currentTarget.value })}
        />
        <div className="comments-filter-grid">
          <select
            className="comments-filter-select"
            aria-label="Filter by author"
            value={filters.author}
            onChange={(event) => onChangeFilters({ ...filters, author: event.currentTarget.value })}
          >
            <option value="">All authors</option>
            {authors.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            className="comments-filter-select"
            aria-label="Filter by page"
            value={filters.pageFilter}
            onChange={(event) => {
              const raw = event.currentTarget.value;

              const pageFilter =
                raw === "all" || raw === "current"
                  ? raw
                  : (design.pages.find((item) => item.id === raw)?.id ?? "all");

              onChangeFilters({ ...filters, pageFilter });
            }}
          >
            <option value="all">All pages</option>
            <option value="current">Current page</option>
            {design.pages.map((page) => (
              <option key={page.id} value={page.id}>
                {page.name}
              </option>
            ))}
          </select>
        </div>
        <select
          className="comments-filter-select"
          aria-label="Sort comments"
          value={filters.sort}
          onChange={(event) => {
            const raw = event.currentTarget.value;
            let sort: CommentSortMode = "newest";

            if (raw === "oldest") sort = "oldest";
            else if (raw === "page") sort = "page";

            onChangeFilters({ ...filters, sort });
          }}
        >
          <option value="newest">Sort: Newest first</option>
          <option value="oldest">Sort: Oldest first</option>
          <option value="page">Sort: Page</option>
        </select>
        <label className="comments-switch-row">
          <span>Show resolved</span>
          <input
            type="checkbox"
            role="switch"
            aria-checked={filters.showResolved}
            aria-label="Show resolved"
            checked={filters.showResolved}
            onChange={(event) =>
              onChangeFilters({ ...filters, showResolved: event.currentTarget.checked })
            }
          />
        </label>
      </div>

      {resolvedItems.length === 0 ? (
        <div className="comments-panel-list">
          <p className="comments-panel-empty">
            {threads.length === 0
              ? isAnonymous
                ? "No comments on this document yet."
                : "Press C or pick the Comment tool, then click anywhere on the canvas."
              : "No comments match the current filters."}
          </p>
        </div>
      ) : (
        <ul className="comments-panel-list" aria-label="Comment threads">
          {resolvedItems.map(({ thread, resolved }) => {
            const root = thread.messages[0];

            const unread = isCommentThreadUnread(
              thread,
              readTimestamps.get(thread.id),
              selfAuthorId,
            );

            const active = thread.id === activeThreadId;
            const replyCount = Math.max(0, thread.messages.length - 1);
            const pageLabel = pageNames.get(resolved.pageId) ?? resolved.pageId;
            const avatarStyle: CSSProperties = { background: root.author.color };

            const previewText =
              root.deleted === true
                ? "Message deleted"
                : root.body.length > 0
                  ? root.body
                  : root.attachments.length > 0
                    ? "[Image attachment]"
                    : "";

            return (
              <li key={thread.id}>
                <button
                  type="button"
                  className="comments-panel-item"
                  data-comment-list-item={thread.id}
                  data-comment-status={thread.status}
                  data-comment-unread={unread ? "true" : "false"}
                  data-comment-active={active ? "true" : undefined}
                  onClick={() => onSelectThread(thread.id)}
                >
                  <div className="comments-panel-item-top">
                    <span className="comment-avatar" style={avatarStyle} aria-hidden="true">
                      {initialsFor(root.author.name)}
                    </span>
                    <span className="comment-author">{root.author.name}</span>
                    {unread ? (
                      <span className="comments-pill comments-pill-unread">Unread</span>
                    ) : null}
                    {thread.status === "resolved" ? (
                      <span className="comments-pill comments-pill-resolved">Resolved</span>
                    ) : null}
                  </div>
                  <span className="comments-panel-item-body">{previewText}</span>
                  <div className="comments-panel-item-meta">
                    <span className="comments-pill">{pageLabel}</span>
                    {replyCount > 0 ? (
                      <span>
                        {replyCount} {replyCount === 1 ? "reply" : "replies"}
                      </span>
                    ) : null}
                    {resolved.orphaned ? (
                      <span className="comments-pill comments-pill-orphan">Layer deleted</span>
                    ) : null}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
