import { Option, Predicate, Schema } from "effect";
import {
  CommentAttachment,
  CommentAttachmentId,
  CommentAttachmentMime,
  createLayerCommentAnchor,
  MAX_ATTACHMENT_BYTES,
  resolveCommentAnchor,
  type CommentAnchor,
  type CommentPageSceneOverride,
  type DesignFile,
  type LayerId,
  type PageId,
  type Point,
  type ResolvedCommentAnchor,
} from "@draftroom/core";
import { contentOffset, type Scene } from "./geometry.ts";

const decodeMime = Schema.decodeUnknownOption(CommentAttachmentMime);

const decodeAttachment = Schema.decodeUnknownOption(CommentAttachment);

/** Build a `CommentPageSceneOverride` from a measured editor `Scene` for flex/grid/scroll accuracy. */
export function sceneOverrideForPage(pageId: PageId, scene: Scene): CommentPageSceneOverride {
  return {
    pageId,
    byId: scene.byId,
    contentOffsetOf: (layer) => contentOffset(scene, layer),
  };
}

/** Create a page- or layer-anchored `CommentAnchor` from a canvas click in world coordinates. */
export function createCanvasCommentAnchor(
  design: DesignFile,
  worldPoint: Point,
  targetLayerId: LayerId | null,
  activeScene?: Scene,
): CommentAnchor {
  if (targetLayerId === null) {
    return {
      kind: "page",
      pageId: design.activePageId,
      x: worldPoint.x,
      y: worldPoint.y,
    };
  }

  return createLayerCommentAnchor(
    design.pages,
    design.activePageId,
    targetLayerId,
    worldPoint,
    activeScene === undefined ? undefined : sceneOverrideForPage(design.activePageId, activeScene),
  );
}

/** Resolve a `CommentAnchor` against the live document and active page rendered scene. */
export function resolveCanvasCommentAnchor(
  design: DesignFile,
  anchor: CommentAnchor,
  activeScene?: Scene,
): ResolvedCommentAnchor {
  return resolveCommentAnchor(
    design.pages,
    anchor,
    activeScene === undefined ? undefined : sceneOverrideForPage(design.activePageId, activeScene),
  );
}

function readAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();

    reader.addEventListener(
      "load",
      () => {
        resolve(Predicate.isString(reader.result) ? reader.result : null);
      },
      { once: true },
    );
    reader.addEventListener("error", () => resolve(null), { once: true });
    reader.readAsDataURL(file);
  });
}

function probeImageDimensions(
  dataUrl: string,
): Promise<{ readonly width: number; readonly height: number } | null> {
  if (!("Image" in globalThis)) return Promise.resolve(null);

  return new Promise((resolve) => {
    const image = new Image();

    image.addEventListener(
      "load",
      () => {
        if (image.naturalWidth > 0 && image.naturalHeight > 0) {
          resolve({ width: image.naturalWidth, height: image.naturalHeight });
        } else {
          resolve(null);
        }
      },
      { once: true },
    );
    image.addEventListener("error", () => resolve(null), { once: true });
    image.src = dataUrl;
  });
}

/** Result of reading and validating a user-selected image attachment file. */
export type ReadAttachmentResult =
  | { readonly ok: true; readonly attachment: CommentAttachment }
  | { readonly ok: false; readonly reason: string };

/**
 * Validate MIME type, byte size, and magic-byte header of a browser `File` before creating
 * a `CommentAttachment`. Rejects SVG and oversized files cleanly with a human-readable reason.
 */
export async function readCommentImageFile(file: File): Promise<ReadAttachmentResult> {
  const mime = decodeMime(file.type);

  if (Option.isNone(mime)) {
    return {
      ok: false,
      reason: "Unsupported image type. Use PNG, JPEG, WebP, or GIF.",
    };
  }

  if (file.size === 0 || file.size > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      reason: "Image exceeds the 2 MiB comment attachment limit.",
    };
  }

  const dataUrl = await readAsDataUrl(file);

  if (dataUrl === null) {
    return { ok: false, reason: "Could not read image file." };
  }

  const dims = await probeImageDimensions(dataUrl);
  const safeName = file.name.trim().slice(0, 160) || "image";

  const candidate = {
    id: CommentAttachmentId.make(crypto.randomUUID()),
    name: safeName,
    mimeType: mime.value,
    dataUrl,
    ...(dims !== null && { width: dims.width, height: dims.height }),
  };

  const parsed = decodeAttachment(candidate);

  if (Option.isNone(parsed)) {
    return {
      ok: false,
      reason: "Image file signature does not match a valid PNG, JPEG, WebP, or GIF.",
    };
  }

  return { ok: true, attachment: parsed.value };
}
