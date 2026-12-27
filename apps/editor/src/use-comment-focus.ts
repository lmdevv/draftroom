import { useEffect, useRef } from "react";
import type { CommentThread } from "@draftroom/core";

const threadPart = "[data-comment-list-item], .comment-popover, .comment-confirm-dialog";

function threadIdOf(part: Element | null): string | undefined {
  return part instanceof HTMLElement
    ? (part.dataset.commentListItem ?? part.dataset.threadId)
    : undefined;
}

function openButtonOf(row: Element | null | undefined): HTMLElement | null {
  return row?.querySelector<HTMLElement>(".comments-panel-item-open") ?? null;
}

/**
 * Return the focus when a deletion removes the part of a comment thread that held it. It goes to
 * the next comment in the list, or to the Comments button when the list is closed or empty.
 */
export function useCommentFocus(threads: readonly CommentThread[]): void {
  const last = useRef<{
    readonly part: Element;
    readonly neighbours: readonly (Element | null)[];
  } | null>(null);

  useEffect(() => {
    function handleFocus(event: FocusEvent) {
      if (!(event.target instanceof Element)) return;
      const part = event.target.closest(threadPart);

      if (part === null) {
        // The thread's own menu is on the way to its delete dialog.
        if (event.target.closest(".menu-layer") === null) last.current = null;

        return;
      }

      const row = part.matches("[data-comment-list-item]") ? part : null;

      last.current = {
        part,
        neighbours:
          row === null
            ? (last.current?.neighbours ?? [])
            : [row.nextElementSibling, row.previousElementSibling],
      };
    }

    document.addEventListener("focusin", handleFocus);

    return () => document.removeEventListener("focusin", handleFocus);
  }, []);

  // Runs after every render, because a part that closed for another reason must be forgotten.
  useEffect(() => {
    const removed = last.current;

    if (removed === null || removed.part.isConnected) return;
    last.current = null;
    const id = threadIdOf(removed.part);

    if (threads.some((thread) => thread.id === id)) return;
    const focused = document.activeElement;

    if (focused !== null && focused !== document.body) return;

    const target =
      removed.neighbours.map(openButtonOf).find((button) => button?.isConnected === true) ??
      document.querySelector<HTMLElement>(".comments-panel-item-open") ??
      document.querySelector<HTMLElement>(".comments-toggle");

    target?.focus({ preventScroll: true });
  });
}
