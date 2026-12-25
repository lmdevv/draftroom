import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { Effect } from "effect";
import type { DesignFile, LayerId, PageId, RoomId } from "@draftroom/core";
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
import type { Directory } from "./file-directory.ts";
import { session } from "./session.ts";

type UseDeepLinkOptions = {
  readonly design: DesignFile;
  readonly directory: Directory;
  readonly collabStatus: "local" | "synced" | "syncing" | "offline" | "access-denied";
  readonly collabRoomId: RoomId | null;
  readonly desktopReady: boolean | null;
  readonly onExpandPage: (pageId: PageId) => void;
  readonly onSelect: (ids: Set<LayerId>) => void;
  readonly onCenter: (target: "page" | ReadonlySet<LayerId>) => void;
};

/** Copy-link actions bound to the active document context. */
export type DeepLinkActions = {
  readonly copyPageLink: (pageId: PageId) => void;
  readonly copyLayerLink: (layerId: LayerId, pageId?: PageId) => void;
};

/**
 * Resolve page/layer deep links on startup and hash changes across local files, shared rooms,
 * and desktop documents, and expose secret-free link copy helpers.
 */
export function useDeepLink({
  design,
  directory,
  collabStatus,
  collabRoomId,
  desktopReady,
  onExpandPage,
  onSelect,
  onCenter,
}: UseDeepLinkOptions): DeepLinkActions {
  const expand = useEffectEvent(onExpandPage);
  const select = useEffectEvent(onSelect);
  const center = useEffectEvent(onCenter);

  const [pending, setPending] = useState<LinkTarget | null>(
    () => parseUrlFragment(window.location.hash, window.location.search).target,
  );

  useEffect(() => {
    function handleHashChange() {
      const parsed = parseUrlFragment(window.location.hash, window.location.search);

      if (parsed.target !== null) setPending(parsed.target);
    }

    window.addEventListener("hashchange", handleHashChange);

    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  useEffect(() => {
    if (pending === null) return;

    // 1. Room-scoped links verify we are connected to the target room and wait for its snapshot.
    if (pending.roomId !== undefined) {
      if (collabRoomId === null || collabRoomId !== pending.roomId) {
        session.reportNotice(
          'This link points to shared room "' +
            pending.roomId +
            '". Open that room with an invite link to view the target.',
        );
        setPending(null);

        return;
      }

      if (collabStatus === "access-denied") {
        setPending(null);

        return;
      }

      if (collabStatus === "syncing" && design.name === "Connecting…") return;
    } else if (pending.fileId !== undefined) {
      // 2. Local-file links switch within the browser library or explain why another computer cannot open them.
      if (collab.isCollaborative()) {
        session.reportNotice(
          "This link points to a local file. Leave the collaborative room to open local files.",
        );
        setPending(null);

        return;
      }

      if (directory.current.id !== pending.fileId) {
        const entry = directory.files.find(
          (file) => file.id === pending.fileId && file.archived !== true,
        );

        if (entry === undefined) {
          session.reportNotice(
            "This link points to a local file that is only stored in the browser where it was created.",
          );
          setPending(null);

          return;
        }

        session.manageFiles(directory, entry);

        return;
      }
    } else if (desktopReady === false) {
      // 3. Desktop links wait until the desktop bridge finishes loading the active document.
      return;
    }

    const resolved = resolveLinkInDesign(design, pending);

    if (resolved.kind === "missing-page") {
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
      center("page");
      session.reportNotice("The linked layer could not be found. It may have been deleted.");
      setPending(null);

      return;
    }

    if (resolved.kind === "page") {
      center("page");
      setPending(null);

      return;
    }

    expand(resolved.pageId);
    const nextSelection = new Set<LayerId>([resolved.layerId]);
    select(nextSelection);
    center(nextSelection);
    setPending(null);
  }, [pending, design, directory, collabStatus, collabRoomId, desktopReady]);

  const copyLink = useCallback(
    (pageId: PageId, layerId?: LayerId) => {
      const context: DeepLinkContext = desktopKey
        ? { kind: "desktop" }
        : collabRoomId !== null
          ? { kind: "room", roomId: collabRoomId }
          : { kind: "local", fileId: directory.current.id };

      const built = buildDeepLink({
        origin: window.location.origin,
        pathname: window.location.pathname,
        context,
        pageId,
        ...(layerId !== undefined && { layerId }),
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
    [collabRoomId, directory],
  );

  const copyPageLink = useCallback((pageId: PageId) => copyLink(pageId), [copyLink]);

  const copyLayerLink = useCallback(
    (layerId: LayerId, pageId?: PageId) => copyLink(pageId ?? design.activePageId, layerId),
    [copyLink, design.activePageId],
  );

  return { copyPageLink, copyLayerLink };
}
