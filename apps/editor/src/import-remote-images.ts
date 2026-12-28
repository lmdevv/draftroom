import { Effect, Result, Schema } from "effect";
import { ImageFill } from "@draftroom/core";
import { decodeHeicBytes, isHeicDataUrl, parseHeicDataUrl } from "./heic.ts";
import { splitCssList } from "./import-code-fills.ts";
import { isImportTag } from "./html-tags.ts";
import { readsSlowly } from "./import-limits.ts";
import { readImage } from "./import-image.ts";

const hostFetchPath = "/api/fetch-image";

const maxRemoteImageBytes = 10 * 1024 * 1024;

const imageTimeoutMs = 8_000;

const pasteDeadlineMs = 30_000;

const allowedImageTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

/** Settled outcome for one image URL discovered in pasted HTML. */
export type ResolvedRemoteImage =
  | { readonly ok: true; readonly fill: ImageFill }
  | { readonly ok: false; readonly reason: string };

/** Extract a single http(s) or embedded raster data URL from a CSS `background-image` value. */
export function extractCssBackgroundUrl(value: string): string | undefined {
  const trimmed = value.trim();

  if (trimmed === "" || trimmed === "none" || trimmed === "initial") return undefined;
  const match = /^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"\s]+))\s*\)$/i.exec(trimmed);
  const candidate = (match?.[1] ?? match?.[2] ?? match?.[3])?.trim();

  if (candidate === undefined || candidate === "") return undefined;

  return normalizeImageUrl(candidate);
}

/** Normalize an `http:`, `https:`, or supported `data:image/` URL; reject all other schemes. */
export function normalizeImageUrl(raw: string): string | undefined {
  const trimmed = raw.trim();

  if (trimmed === "") return undefined;

  if (trimmed.toLowerCase().startsWith("data:image/"))
    return Schema.is(ImageFill.fields.src)(trimmed) || isHeicDataUrl(trimmed) ? trimmed : undefined;

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;

  return parsed.href;
}

/** Name the images that could not be loaded. */
export function failedImagesText(names: readonly string[]): string {
  return "Could not load " + (names.length === 1 ? "image" : "images") + ": " + names.join(", ");
}

/** Derive a concise human-readable label for a failed image URL. */
export function imageUrlLabel(url: string): string {
  if (url.toLowerCase().startsWith("data:")) return "embedded image";

  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split("/").findLast((part) => part.length > 0);

    return segment !== undefined ? decodeURIComponent(segment) : parsed.hostname;
  } catch {
    return "image";
  }
}

/** Collect all unique image URLs referenced by `<img>` or inline `background-image: url(...)`. */
function extractHtmlImageUrls(source: string): readonly string[] {
  // The import refuses such markup, so nothing is requested for it either.
  if (readsSlowly(source)) return [];
  const template = document.createElement("template");
  template.innerHTML = source;
  const urls = new Set<string>();

  function walk(root: DocumentFragment | Element) {
    for (const child of root.childNodes) {
      // A drawing paints an image through an element inside its own SVG.
      if (child instanceof SVGSVGElement) {
        for (const panel of child.querySelectorAll("foreignObject")) walk(panel);
        continue;
      }

      if (!(child instanceof HTMLElement) || !isImportTag(child.tagName)) continue;

      if (child.tagName === "IMG") {
        const src = normalizeImageUrl(child.getAttribute("src") ?? "");

        if (src !== undefined) urls.add(src);
      } else if (
        !child.hasAttribute("data-draftroom-image") &&
        !child.hasAttribute("data-draftroom-fills")
      ) {
        for (const layer of splitCssList(child.style.backgroundImage)) {
          const bg = extractCssBackgroundUrl(layer);

          if (bg !== undefined) urls.add(bg);
        }
      }

      walk(child);
    }
  }

  walk(template.content);

  return [...urls];
}

async function decodeDataUrl(src: string): Promise<ResolvedRemoteImage> {
  if (isHeicDataUrl(src)) {
    const bytes = parseHeicDataUrl(src);

    if (bytes === undefined) return { ok: false, reason: "Unsupported HEIC data URL" };

    const result = await Effect.runPromise(Effect.result(decodeHeicBytes(bytes)));

    return Result.isSuccess(result)
      ? { ok: true, fill: result.success }
      : { ok: false, reason: result.failure.reason };
  }

  if (!Schema.is(ImageFill.fields.src)(src))
    return { ok: false, reason: "Unsupported image format" };

  try {
    const image = new Image();
    image.src = src;
    await image.decode();

    const fill = Schema.decodeSync(ImageFill)({
      kind: "image",
      src,
      width: image.naturalWidth,
      height: image.naturalHeight,
      fit: "cover",
    });

    return { ok: true, fill };
  } catch {
    return { ok: false, reason: "Could not decode image" };
  }
}

async function readBoundedBlob(response: Response): Promise<Blob | undefined> {
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();

  if (contentType === undefined || !allowedImageTypes.has(contentType)) return undefined;

  const declared = response.headers.get("content-length");

  if (declared !== null) {
    const size = Number.parseInt(declared, 10);

    if (Number.isFinite(size) && size > maxRemoteImageBytes) return undefined;
  }

  const blob = await response.blob();

  if (blob.size === 0 || blob.size > maxRemoteImageBytes) return undefined;

  return blob.type === contentType ? blob : blob.slice(0, blob.size, contentType);
}

async function decodeBlob(blob: Blob): Promise<ResolvedRemoteImage> {
  const file = new File([blob], "remote", { type: blob.type });

  const result = await Effect.runPromise(Effect.result(readImage(file)));

  return Result.isSuccess(result)
    ? { ok: true, fill: result.success }
    : { ok: false, reason: result.failure.reason };
}

function canUseHostFallback(): boolean {
  const protocol = globalThis.location.protocol;

  return protocol === "http:" || protocol === "https:";
}

async function fetchOneImage(url: string, deadline: AbortSignal): Promise<ResolvedRemoteImage> {
  if (url.toLowerCase().startsWith("data:image/")) return decodeDataUrl(url);

  const signal = AbortSignal.any([deadline, AbortSignal.timeout(imageTimeoutMs)]);
  const timedOut = () => signal.aborted;

  try {
    const response = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    });

    if (response.ok) {
      const blob = await readBoundedBlob(response);

      if (blob !== undefined) return await decodeBlob(blob);

      return { ok: false, reason: "Unsupported image response" };
    }

    // HTTP errors (404, 500, etc.) mean the server responded with CORS; no need to retry via host.
    return { ok: false, reason: "Image returned HTTP " + String(response.status) };
  } catch {
    if (timedOut()) return { ok: false, reason: "Image request timed out" };
  }

  if (canUseHostFallback()) {
    try {
      const fallback = await fetch(hostFetchPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
        credentials: "same-origin",
        referrerPolicy: "no-referrer",
        signal,
      });

      if (!fallback.ok) return { ok: false, reason: "Host image fetch rejected" };
      const blob = await readBoundedBlob(fallback);

      if (blob !== undefined) return await decodeBlob(blob);

      return { ok: false, reason: "Unsupported image response" };
    } catch {
      return {
        ok: false,
        reason: timedOut() ? "Image request timed out" : "Image could not be reached",
      };
    }
  }

  return { ok: false, reason: "Image could not be reached" };
}

/**
 * Fetch and decode all remote `<img>` and inline `background-image: url(...)` assets in pasted HTML.
 * Never fails the overall paste; each URL settles to either a validated `ImageFill` or a failure record.
 * Images still loading at `deadlineMs` settle as failures.
 */
export const resolveHtmlRemoteImages = Effect.fn("html.resolveRemoteImages")(function* (
  source: string,
  deadlineMs: number = pasteDeadlineMs,
): Effect.fn.Return<ReadonlyMap<string, ResolvedRemoteImage>> {
  const urls = extractHtmlImageUrls(source);

  if (urls.length === 0) return new Map();
  const deadline = AbortSignal.timeout(deadlineMs);

  const entries = yield* Effect.forEach(
    urls,
    (url) =>
      Effect.promise(() => fetchOneImage(url, deadline)).pipe(
        Effect.map((result) => [url, result] as const),
      ),
    { concurrency: 4 },
  );

  return new Map(entries);
});
