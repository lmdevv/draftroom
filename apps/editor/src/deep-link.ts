import { Option, Redacted, Schema } from "effect";
import {
  CommentThreadId,
  LayerId,
  PageId,
  resolveCommentAnchor,
  RoomId,
  type CommentThread,
  type DesignFile,
} from "@draftroom/core";
import { parseRoomFragment, type RoomConfig } from "./collab-config.ts";
import { FileId } from "./file-directory.ts";

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));

const decodeFileId = Schema.decodeUnknownOption(FileId.check(Schema.isMaxLength(128)));

const decodeRoomId = Schema.decodeUnknownOption(RoomId);

const decodePageId = Schema.decodeUnknownOption(PageId.check(Schema.isMaxLength(128)));

const decodeLayerId = Schema.decodeUnknownOption(LayerId.check(Schema.isMaxLength(128)));

const decodeCommentThreadId = Schema.decodeUnknownOption(CommentThreadId);

/** Validated deep-link target extracted from the URL hash or query string. */
export type LinkTarget = {
  readonly fileId?: FileId;
  readonly roomId?: RoomId;
  readonly pageId?: PageId;
  readonly layerId?: LayerId;
  readonly commentThreadId?: CommentThreadId;
};

/** Unified parse result for desktop key, multiplayer room config, and deep-link target. */
export type ParsedUrlFragment = {
  readonly desktopKey: Redacted.Redacted | undefined;
  readonly room: RoomConfig | null;
  readonly target: LinkTarget | null;
};

/** Context describing where the current document lives so copied links omit all secrets. */
export type DeepLinkContext =
  | { readonly kind: "local"; readonly fileId: FileId }
  | { readonly kind: "room"; readonly roomId: RoomId; readonly wsUrl: string }
  | { readonly kind: "desktop" };

/** Input to {@link buildDeepLink}. Deliberately excludes room tokens and desktop keys. */
export type BuildDeepLinkOptions = {
  readonly origin: string;
  readonly pathname: string;
  readonly context: DeepLinkContext;
  readonly pageId: PageId;
  readonly layerId?: LayerId;
  readonly commentThreadId?: CommentThreadId;
};

/** Built deep link URL paired with an honest user-facing clipboard notice. */
export type BuiltDeepLink = {
  readonly url: string;
  readonly notice: string;
};

/** Pure lookup outcome when resolving a {@link LinkTarget} inside a loaded document. */
export type LinkResolution =
  | { readonly kind: "select"; readonly pageId: PageId; readonly layerId: LayerId }
  | { readonly kind: "comment"; readonly pageId: PageId; readonly threadId: CommentThreadId }
  | { readonly kind: "page"; readonly pageId: PageId }
  | { readonly kind: "missing-layer"; readonly pageId: PageId }
  | { readonly kind: "missing-comment"; readonly pageId: PageId }
  | { readonly kind: "missing-page" };

/**
 * Extract the desktop session UUID from `location.hash`, working both when the hash is
 * `#<uuid>` alone and when deep-link parameters follow (`#<uuid>&page=...&node=...`).
 */
export function parseDesktopKey(hash: string): Redacted.Redacted | undefined {
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;

  if (trimmed.length === 0) return undefined;
  const amp = trimmed.indexOf("&");
  const head = amp < 0 ? trimmed : trimmed.slice(0, amp);

  return isUuid(head) ? Redacted.make(head) : undefined;
}

function readParam(
  hashParams: URLSearchParams,
  searchParams: URLSearchParams,
  key: string,
): string | undefined {
  const value = (hashParams.get(key) ?? searchParams.get(key))?.trim();

  return value !== undefined && value.length > 0 ? value : undefined;
}

/**
 * Parse desktop key, multiplayer room config, and page/layer deep-link target in one pass.
 * Works beside `#room=<id>&token=<tok>&server=<ws>`, `#<desktop-uuid>`, or standalone URLs.
 */
export function parseUrlFragment(
  hash: string,
  search = "",
  fallbackWsUrl?: string,
): ParsedUrlFragment {
  const trimmedHash = hash.startsWith("#") ? hash.slice(1) : hash;
  const amp = trimmedHash.indexOf("&");
  const head = amp < 0 ? trimmedHash : trimmedHash.slice(0, amp);
  const desktopKey = isUuid(head) ? Redacted.make(head) : undefined;

  const hashQuery =
    desktopKey !== undefined ? (amp < 0 ? "" : trimmedHash.slice(amp + 1)) : trimmedHash;

  const hashParams = new URLSearchParams(hashQuery);
  const searchParams = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const room = desktopKey === undefined ? parseRoomFragment(hash, fallbackWsUrl) : null;

  const rawFile = readParam(hashParams, searchParams, "file");
  const rawRoom = readParam(hashParams, searchParams, "room");
  const rawPage = readParam(hashParams, searchParams, "page");
  const rawNode = readParam(hashParams, searchParams, "node");
  const rawComment = readParam(hashParams, searchParams, "comment");

  const fileId = rawFile === undefined ? undefined : Option.getOrUndefined(decodeFileId(rawFile));
  const roomId = rawRoom === undefined ? undefined : Option.getOrUndefined(decodeRoomId(rawRoom));
  const pageId = rawPage === undefined ? undefined : Option.getOrUndefined(decodePageId(rawPage));
  const layerId = rawNode === undefined ? undefined : Option.getOrUndefined(decodeLayerId(rawNode));

  const commentThreadId =
    rawComment === undefined ? undefined : Option.getOrUndefined(decodeCommentThreadId(rawComment));

  const target: LinkTarget | null =
    pageId === undefined && layerId === undefined && commentThreadId === undefined
      ? null
      : {
          ...(fileId !== undefined && { fileId }),
          ...(roomId !== undefined && { roomId }),
          ...(pageId !== undefined && { pageId }),
          ...(layerId !== undefined && { layerId }),
          ...(commentThreadId !== undefined && { commentThreadId }),
        };

  return { desktopKey, room, target };
}

/**
 * Build a shareable deep link for a page, layer, or comment thread without ever embedding room
 * tokens, desktop session keys, or local paths. A shared file's link names its server, as invite
 * links do, because the room cannot be found without it.
 */
export function buildDeepLink(options: BuildDeepLinkOptions): BuiltDeepLink {
  const params = new URLSearchParams();

  switch (options.context.kind) {
    case "local":
      params.set("file", options.context.fileId);
      break;
    case "room":
      params.set("room", options.context.roomId);
      params.set("server", options.context.wsUrl);
      break;
    case "desktop":
      break;
  }

  params.set("page", options.pageId);

  if (options.layerId !== undefined) params.set("node", options.layerId);

  if (options.commentThreadId !== undefined) params.set("comment", options.commentThreadId);

  const url = options.origin + options.pathname + "#" + params.toString();

  switch (options.context.kind) {
    case "local":
      return {
        url,
        notice: "Copied link (this browser only — local files cannot open on another computer)",
      };
    case "room":
      return {
        url,
        notice: "Copied link. It opens for people who already have access to this file",
      };
    case "desktop":
      return {
        url,
        notice: "Copied link for this desktop document",
      };
  }

  return options.context satisfies never;
}

/** Resolve a deep-link target against a loaded document and comment threads, handling deleted pages, layers, or comments. */
export function resolveLinkInDesign(
  design: DesignFile,
  target: LinkTarget,
  threads?: readonly CommentThread[],
): LinkResolution {
  const targetPage =
    target.pageId === undefined
      ? undefined
      : design.pages.find((page) => page.id === target.pageId);

  if (target.commentThreadId !== undefined) {
    const thread = threads?.find((item) => item.id === target.commentThreadId);

    if (thread !== undefined) {
      const resolved = resolveCommentAnchor(design.pages, thread.anchor);
      const anchorPage = design.pages.find((page) => page.id === resolved.pageId);

      if (anchorPage !== undefined) {
        return { kind: "comment", pageId: anchorPage.id, threadId: thread.id };
      }

      if (targetPage !== undefined) {
        return { kind: "comment", pageId: targetPage.id, threadId: thread.id };
      }

      return { kind: "missing-page" };
    }

    if (targetPage !== undefined) return { kind: "missing-comment", pageId: targetPage.id };

    return target.pageId !== undefined
      ? { kind: "missing-page" }
      : { kind: "missing-comment", pageId: design.activePageId };
  }

  if (target.layerId !== undefined) {
    if (targetPage?.layers.some((layer) => layer.id === target.layerId) === true) {
      return { kind: "select", pageId: targetPage.id, layerId: target.layerId };
    }

    // If the layer moved to another page in the same file, follow it there.
    const relocated = design.pages.find((page) =>
      page.layers.some((layer) => layer.id === target.layerId),
    );

    if (relocated !== undefined) {
      return { kind: "select", pageId: relocated.id, layerId: target.layerId };
    }

    if (targetPage !== undefined) return { kind: "missing-layer", pageId: targetPage.id };

    return target.pageId !== undefined
      ? { kind: "missing-page" }
      : { kind: "missing-layer", pageId: design.activePageId };
  }

  if (targetPage !== undefined) return { kind: "page", pageId: targetPage.id };

  return { kind: "missing-page" };
}
