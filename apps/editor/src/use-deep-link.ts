import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Effect } from "effect";
import type {
  CommentThread,
  CommentThreadId,
  DesignFile,
  LayerId,
  PageId,
  RoomId,
} from "@draftroom/core";
import { collab } from "./collab-client.ts";
import { writeClipboardText } from "./copy-layer.ts";
import {
  buildDeepLink,
  parseUrlFragment,
  resolveLinkInDesign,
  type DeepLinkContext,
  type LinkTarget,
} from "./deep-link.ts";
import { desktopKey } from "./desktop-access.ts";
import { namesOtherDocument, startedFromOwnAddress, startupTarget } from "./address-sync.ts";
import { readPageStart } from "./address-storage.ts";
import { inArchive, type Directory, type FileId } from "./file-directory.ts";
import { archivedNotice } from "./local-files.ts";
import { session } from "./session.ts";

const OTHER_ROOM_NOTICE = "This link points to another shared file. Reload the page to open it.";

type UseDeepLinkOptions = {
  readonly design: DesignFile;
  readonly directory: Directory;
  /** False while the tab shows no stored file, such as after leaving a room it started in. */
  readonly localFileOpen: boolean;
  readonly room: {
    readonly id: RoomId;
    readonly wsUrl: string;
    readonly connected: boolean;
    readonly offline: boolean;
  } | null;
  readonly roomLoaded: boolean;
  readonly desktopReady: boolean | null;
  readonly externalTarget?: LinkTarget | null;
  readonly onConsumeExternalTarget?: () => void;
  readonly threads: readonly CommentThread[];
  readonly commentsLoaded: boolean;
  /** False while the room may hold comments that this tab has not received. */
  readonly commentsComplete: boolean;
  readonly commentsFileId: FileId | null;
  readonly onExpandPage: (pageId: PageId) => void;
  readonly onSelect: (ids: Set<LayerId>) => void;
  readonly onCenter: (target: "page" | ReadonlySet<LayerId>) => void;
  readonly onOpenComment: (threadId: CommentThreadId, source: LinkSource) => void;
};

/** `startup` is the address the page opened with, which a reload repeats. */
export type LinkSource = "startup" | "followed";

/** Copy-link actions bound to the active document context. */
export type DeepLinkActions = {
  readonly copyPageLink: (pageId: PageId) => void;
  readonly copyLayerLink: (layerId: LayerId, pageId?: PageId) => void;
  readonly copyCommentLink: (threadId: CommentThreadId, pageId: PageId) => void;
  /** True while a startup or followed link is still resolving. */
  readonly pending: boolean;
  /** The page opened with an address that the editor wrote, not with a link. */
  readonly ownAddress: boolean;
};

/**
 * Resolve page, layer, and comment deep links on startup and hash changes across local files,
 * shared rooms, and desktop documents, and expose secret-free link copy helpers.
 */
export function useDeepLink({
  design,
  directory,
  localFileOpen,
  room,
  roomLoaded,
  desktopReady,
  externalTarget,
  onConsumeExternalTarget,
  threads,
  commentsLoaded,
  commentsComplete,
  commentsFileId,
  onExpandPage,
  onSelect,
  onCenter,
  onOpenComment,
}: UseDeepLinkOptions): DeepLinkActions {
  const expand = useEffectEvent(onExpandPage);
  const select = useEffectEvent(onSelect);
  const center = useEffectEvent(onCenter);
  const consumeExternal = useEffectEvent(() => onConsumeExternalTarget?.());
  const openComment = useEffectEvent(onOpenComment);

  const roomId = room?.id ?? null;
  const roomServer = room?.wsUrl ?? null;
  const roomConnected = room?.connected ?? true;
  const roomOffline = room?.offline ?? false;
  const source = useRef<LinkSource>("startup");
  const [start] = useState(readPageStart);
  const ownAddress = startedFromOwnAddress(start);
  /** Coming back to an address that the editor wrote. The camera stays, and nobody followed a link. */
  const returning = useRef(ownAddress);
  const reportedOffline = useRef<LinkTarget | null>(null);

  const [pending, setPending] = useState<LinkTarget | null>(() => {
    return startupTarget({
      start,
      target: parseUrlFragment(start.hash, window.location.search).target,
      context:
        roomId !== null && roomServer !== null
          ? { kind: "room", roomId, wsUrl: roomServer }
          : localFileOpen
            ? { kind: "local", fileId: directory.current.id }
            : null,
    });
  });

  /** A room ID can exist on two servers, so the address decides whether a link means the open room. */
  const linksToOpenRoom = useEffectEvent(
    (target: RoomId) =>
      roomId === target &&
      roomServer !== null &&
      (desktopKey !== undefined ||
        !namesOtherDocument(window.location.hash, {
          kind: "room",
          roomId,
          wsUrl: roomServer,
        })),
  );

  useEffect(() => {
    if (externalTarget === undefined || externalTarget === null) return;
    returning.current = false;
    setPending(externalTarget);
    consumeExternal();
  }, [externalTarget]);

  useEffect(() => {
    function handleHashChange() {
      const parsed = parseUrlFragment(window.location.hash, window.location.search);

      if (parsed.target === null) {
        // A share link names no page. An open tab ignores it like any other room.
        if (parsed.room !== null && !linksToOpenRoom(parsed.room.roomId))
          session.reportNotice(OTHER_ROOM_NOTICE);

        return;
      }

      source.current = "followed";
      returning.current = false;
      setPending(parsed.target);
    }

    window.addEventListener("hashchange", handleHashChange);

    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  useEffect(() => {
    if (pending === null) return;

    // 1. Room-scoped links wait for the room's document, including while someone signs in.
    if (pending.roomId !== undefined) {
      if (!linksToOpenRoom(pending.roomId)) {
        if (desktopKey !== undefined) {
          setPending(null);

          return;
        }

        const { room: linked } = parseUrlFragment(window.location.hash, window.location.search);

        // An open tab ignores a pasted address. Reloading is left to the person editing.
        session.reportNotice(
          linked?.roomId === pending.roomId
            ? OTHER_ROOM_NOTICE
            : "This link does not say which server its shared file is on. Ask for an invite link.",
        );
        setPending(null);

        return;
      }

      if (!roomLoaded) return;

      if (pending.commentThreadId !== undefined && !commentsLoaded) return;
    } else if (pending.fileId !== undefined) {
      // 2. Local-file links switch within the browser library or explain why another computer cannot open them.
      if (collab.isCollaborative()) {
        session.reportNotice(
          "This link points to a local file. Leave the collaborative room to open local files.",
        );
        setPending(null);

        return;
      }

      if (!localFileOpen) {
        session.reportNotice("This link points to a local file. Reload the page to open it.");
        setPending(null);

        return;
      }

      if (directory.current.id !== pending.fileId) {
        const entry = directory.files.find((file) => file.id === pending.fileId);

        if (entry === undefined) {
          session.reportNotice(
            "This link points to a local file that is only stored in the browser where it was created.",
          );
          setPending(null);

          return;
        }

        // Another tab can archive the file at this moment, or storage can be full.
        const problem = inArchive(entry, directory.folders)
          ? archivedNotice(entry.design.name, design.name)
          : session.openStored(entry);

        if (problem !== null) {
          session.reportNotice(problem);
          setPending(null);
        }

        return;
      }

      if (
        pending.commentThreadId !== undefined &&
        (!commentsLoaded || commentsFileId !== directory.current.id)
      ) {
        return;
      }
    } else if (desktopReady === false) {
      // 3. Desktop links wait until the desktop bridge finishes loading the active document.
      return;
    } else if (pending.commentThreadId !== undefined && !commentsLoaded) {
      return;
    }

    const resolved = resolveLinkInDesign(design, pending, threads);

    const missing =
      resolved.kind === "missing-page" ||
      resolved.kind === "missing-layer" ||
      resolved.kind === "missing-comment";

    const complete = roomConnected && (pending.commentThreadId === undefined || commentsComplete);

    // This browser's copy of a room can be older than the link, so only the server knows.
    if (missing && !complete) {
      if (roomOffline && !returning.current && reportedOffline.current !== pending) {
        reportedOffline.current = pending;
        session.reportNotice(
          "This room is offline. The link opens when the room is connected again.",
        );
      }

      return;
    }

    if (resolved.kind === "missing-page") {
      if (!returning.current)
        session.reportNotice("The linked page could not be found. It may have been deleted.");
      setPending(null);

      return;
    }

    // Switch page first and let `restoreView` settle before applying selection and camera focus.
    if (design.activePageId !== resolved.pageId) {
      session.viewPage(resolved.pageId);

      return;
    }

    if (resolved.kind === "missing-layer") {
      if (!returning.current) {
        center("page");
        session.reportNotice("The linked layer could not be found. It may have been deleted.");
      }

      setPending(null);

      return;
    }

    if (resolved.kind === "missing-comment") {
      center("page");
      session.reportNotice("The linked comment could not be found. It may have been deleted.");
      setPending(null);

      return;
    }

    if (resolved.kind === "comment") {
      openComment(resolved.threadId, source.current);
      setPending(null);

      return;
    }

    if (resolved.kind === "page") {
      if (!returning.current) center("page");
      setPending(null);

      return;
    }

    expand(resolved.pageId);
    const nextSelection = new Set<LayerId>([resolved.layerId]);
    select(nextSelection);

    if (!returning.current) center(nextSelection);
    setPending(null);
  }, [
    pending,
    design,
    directory,
    localFileOpen,
    roomId,
    roomLoaded,
    roomConnected,
    roomOffline,
    desktopReady,
    threads,
    commentsLoaded,
    commentsComplete,
    commentsFileId,
  ]);

  const copyLink = useCallback(
    (
      pageId: PageId,
      target?: { readonly layerId?: LayerId; readonly commentThreadId?: CommentThreadId },
    ) => {
      const context: DeepLinkContext = desktopKey
        ? { kind: "desktop" }
        : roomId !== null && roomServer !== null
          ? { kind: "room", roomId, wsUrl: roomServer }
          : { kind: "local", fileId: directory.current.id };

      const built = buildDeepLink({
        origin: window.location.origin,
        pathname: window.location.pathname,
        context,
        pageId,
        ...(target?.layerId !== undefined && { layerId: target.layerId }),
        ...(target?.commentThreadId !== undefined && { commentThreadId: target.commentThreadId }),
      });

      void Effect.runPromise(
        writeClipboardText(built.url).pipe(
          Effect.match({
            onSuccess: () => session.reportNotice(built.notice),
            onFailure: () => session.reportNotice("Clipboard unavailable. Link not copied."),
          }),
        ),
      );
    },
    [roomId, roomServer, directory],
  );

  const copyPageLink = useCallback((pageId: PageId) => copyLink(pageId), [copyLink]);

  const copyLayerLink = useCallback(
    (layerId: LayerId, pageId?: PageId) => copyLink(pageId ?? design.activePageId, { layerId }),
    [copyLink, design.activePageId],
  );

  const copyCommentLink = useCallback(
    (threadId: CommentThreadId, pageId: PageId) => copyLink(pageId, { commentThreadId: threadId }),
    [copyLink],
  );

  return { copyPageLink, copyLayerLink, copyCommentLink, pending: pending !== null, ownAddress };
}
