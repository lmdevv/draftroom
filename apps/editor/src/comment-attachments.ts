import { useEffect, useState } from "react";
import { Predicate, Redacted } from "effect";
import {
  isValidCommentAttachmentDataUrl,
  type CommentAttachment,
  type RoomId,
} from "@draftroom/core";
import { collab } from "./collab-client.ts";

const objectUrlCache = new Map<string, string>();

const inflightFetches = new Map<string, Promise<string | null>>();

function cacheKey(roomId: RoomId, attachmentId: string): string {
  return roomId + "::" + attachmentId;
}

/** Revoke and clear all cached lazy-loaded attachment object URLs (e.g. when leaving a room). */
export function clearCommentAttachmentCache(): void {
  for (const url of objectUrlCache.values()) {
    if ("URL" in globalThis) URL.revokeObjectURL(url);
  }

  objectUrlCache.clear();
  inflightFetches.clear();
}

async function fetchAuthorizedAttachmentUrl(
  httpUrl: string,
  roomId: RoomId,
  attachmentId: string,
): Promise<string | null> {
  const key = cacheKey(roomId, attachmentId);
  const cached = objectUrlCache.get(key);

  if (cached !== undefined) return cached;

  const existing = inflightFetches.get(key);

  if (existing !== undefined) return existing;

  const task = (async (): Promise<string | null> => {
    const auth = collab.resolveAuthTokens();
    const bearer = auth.token ?? auth.shareToken;
    const headers: Record<string, string> = {};

    if (bearer !== undefined) {
      headers.Authorization = "Bearer " + Redacted.value(bearer);
    }

    if (auth.token !== undefined && auth.shareToken !== undefined) {
      headers["X-Draftroom-Share-Token"] = Redacted.value(auth.shareToken);
    }

    const endpoint =
      httpUrl.replace(/\/+$/, "") +
      "/api/rooms/" +
      encodeURIComponent(roomId) +
      "/comments/attachments/" +
      encodeURIComponent(attachmentId);

    try {
      const response = await fetch(endpoint, { method: "GET", headers });

      if (!response.ok) return null;
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      objectUrlCache.set(key, objectUrl);

      return objectUrl;
    } catch {
      return null;
    } finally {
      inflightFetches.delete(key);
    }
  })();

  inflightFetches.set(key, task);

  return task;
}

function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      resolve(Predicate.isString(reader.result) ? reader.result : null);
    });
    reader.addEventListener("error", () => resolve(null));
    reader.readAsDataURL(blob);
  });
}

/** Load a room image as a data URL so a downloaded file still contains it. Null when unavailable. */
export async function loadCommentAttachmentDataUrl(
  attachment: CommentAttachment,
): Promise<string | null> {
  const { roomId, httpUrl } = collab.getSnapshot();

  if (roomId === null || httpUrl === null) return null;
  const url = await fetchAuthorizedAttachmentUrl(httpUrl, roomId, attachment.id);

  if (url === null) return null;

  try {
    const response = await fetch(url);
    const dataUrl = await blobToDataUrl(await response.blob());

    return dataUrl !== null && isValidCommentAttachmentDataUrl(attachment.mimeType, dataUrl)
      ? dataUrl
      : null;
  } catch {
    return null;
  }
}

/**
 * Resolve a displayable image URL for a comment attachment.
 * - Uses inline `dataUrl` synchronously for standalone local files and unsynced uploads.
 * - Lazily fetches room-stored attachments ONLY when rendered, over an authorized
 *   `Authorization: Bearer` request (never putting credentials in the URL).
 */
export function useCommentAttachmentUrl(attachment: CommentAttachment | undefined): string | null {
  const inlineUrl = attachment?.dataUrl ?? null;
  const attachmentId = attachment?.id ?? null;
  const snap = collab.getSnapshot();
  const roomId = snap.roomId;
  const httpUrl = snap.httpUrl;

  const [fetchedUrl, setFetchedUrl] = useState<string | null>(() => {
    if (inlineUrl !== null) return inlineUrl;

    if (roomId === null || attachmentId === null) return null;

    return objectUrlCache.get(cacheKey(roomId, attachmentId)) ?? null;
  });

  useEffect(() => {
    if (inlineUrl !== null) {
      setFetchedUrl(inlineUrl);

      return undefined;
    }

    if (roomId === null || httpUrl === null || attachmentId === null) {
      setFetchedUrl(null);

      return undefined;
    }

    const cached = objectUrlCache.get(cacheKey(roomId, attachmentId));

    if (cached !== undefined) {
      setFetchedUrl(cached);

      return undefined;
    }

    const controller = new AbortController();

    void (async () => {
      const url = await fetchAuthorizedAttachmentUrl(httpUrl, roomId, attachmentId);

      if (!controller.signal.aborted) setFetchedUrl(url);
    })();

    return () => {
      controller.abort();
    };
  }, [inlineUrl, roomId, httpUrl, attachmentId]);

  return inlineUrl ?? fetchedUrl;
}
