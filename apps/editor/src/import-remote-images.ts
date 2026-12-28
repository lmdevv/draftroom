import { Effect, Option, Result, Schema } from "effect";
import { ImageFill } from "@draftroom/core";
import { decodeHeicBytes, isHeicDataUrl, parseHeicDataUrl } from "./heic.ts";
import { splitCssList } from "./import-code-fills.ts";
import { isLeftOut } from "./html-clean.ts";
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

/** Why a remote or embedded picture could not be loaded during HTML import. */
export type ImageFailureKind =
  | "local-blocked"
  | "site-blocked"
  | "not-found"
  | "timeout"
  | "invalid"
  | "unreachable";

/** One picture that failed to load, with its short label and typed reason. */
export type FailedImage = {
  readonly name: string;
  readonly kind: ImageFailureKind;
};

/** Settled outcome for one image URL discovered in pasted HTML. */
export type ResolvedRemoteImage =
  | { readonly ok: true; readonly fill: ImageFill }
  | { readonly ok: false; readonly kind: ImageFailureKind; readonly reason: string };

const HostErrorBody = Schema.fromJsonString(Schema.Struct({ code: Schema.String }));

const decodeHostErrorBody = Schema.decodeUnknownOption(HostErrorBody);

/** Whether `rawUrl` points at this computer or a private/local network address. */
export function isLocalOrPrivateUrl(rawUrl: string): boolean {
  let parsed: URL;

  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1" ||
    host === "::" ||
    host === "0.0.0.0" ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80:")
  )
    return true;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);

  if (ipv4 === null) return false;
  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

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

function previewImageNames(failures: readonly FailedImage[]): string {
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const item of failures) {
    const label = item.name.trim() || "Image";

    if (!seen.has(label)) {
      seen.add(label);
      unique.push(label);
    }
  }

  if (unique.length <= 3) return unique.join(", ");

  return unique.slice(0, 3).join(", ") + " and " + String(unique.length - 3) + " more";
}

function joinClauses(clauses: readonly string[]): string {
  if (clauses.length <= 1) return clauses[0] ?? "";

  if (clauses.length === 2) return (clauses[0] ?? "") + " and " + (clauses[1] ?? "");

  return clauses.slice(0, -1).join(", ") + " and " + (clauses.at(-1) ?? "");
}

function localServerAdvice(localCount: number): string {
  const noun = localCount === 1 ? "image file" : "image files";

  return (
    "; start the server and let it send an Access-Control-Allow-Origin header, or upload the " +
    noun
  );
}

/**
 * Summarize failed HTML images in one sentence, naming how many pictures failed, why, and what
 * the owner can do when a local server forbids cross-origin reads.
 */
export function failedImagesText(failures: readonly FailedImage[]): string {
  const count = failures.length;

  if (count === 0) return "";

  const heading =
    "Could not load " +
    String(count) +
    (count === 1 ? " image" : " images") +
    " (" +
    previewImageNames(failures) +
    ")";

  const counts = new Map<ImageFailureKind, number>();

  for (const item of failures) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);

  if (counts.size === 1) {
    const [only] = counts.keys();

    switch (only) {
      case "local-blocked":
        return (
          heading +
          (count === 1 ? " because its local server" : " because their local servers") +
          " did not answer or" +
          (count === 1 ? " does" : " do") +
          " not allow access" +
          localServerAdvice(count) +
          "."
        );
      case "site-blocked":
        return (
          heading +
          (count === 1
            ? " because its site forbids cross-origin access."
            : " because their sites forbid cross-origin access.")
        );
      case "not-found":
        return (
          heading + (count === 1 ? " because it was not found." : " because they were not found.")
        );
      case "timeout":
        return (
          heading +
          (count === 1 ? " because the request timed out." : " because the requests timed out.")
        );
      case "invalid":
        return (
          heading +
          (count === 1
            ? " because the response was not a supported image."
            : " because the responses were not supported images.")
        );
      case "unreachable":
      case undefined:
        return (
          heading +
          (count === 1
            ? " because it could not be reached."
            : " because they could not be reached.")
        );
    }
  }

  const order: readonly ImageFailureKind[] = [
    "local-blocked",
    "site-blocked",
    "not-found",
    "timeout",
    "invalid",
    "unreachable",
  ];

  const clauses: string[] = [];

  for (const kind of order) {
    const n = counts.get(kind);

    if (n === undefined) continue;
    const verb = n === 1 ? "was" : "were";

    switch (kind) {
      case "local-blocked":
        clauses.push(
          String(n) +
            (n === 1 ? " is" : " are") +
            " on a local server that did not answer or does not allow access",
        );
        break;
      case "site-blocked":
        clauses.push(String(n) + " " + verb + " forbidden by the site");
        break;
      case "not-found":
        clauses.push(String(n) + " " + verb + " not found");
        break;
      case "timeout":
        clauses.push(String(n) + " timed out");
        break;
      case "invalid":
        clauses.push(
          String(n) + " " + verb + (n === 1 ? " not a supported image" : " not supported images"),
        );
        break;
      case "unreachable":
        clauses.push(String(n) + " could not be reached");
        break;
    }
  }

  const localCount = counts.get("local-blocked") ?? 0;

  return (
    heading +
    " because " +
    joinClauses(clauses) +
    (localCount > 0 ? localServerAdvice(localCount) : "") +
    "."
  );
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

      if (!(child instanceof HTMLElement) || isLeftOut(child.tagName)) continue;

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

    if (bytes === undefined)
      return { ok: false, kind: "invalid", reason: "Unsupported HEIC data URL" };

    const result = await Effect.runPromise(Effect.result(decodeHeicBytes(bytes)));

    return Result.isSuccess(result)
      ? { ok: true, fill: result.success }
      : { ok: false, kind: "invalid", reason: result.failure.reason };
  }

  if (!Schema.is(ImageFill.fields.src)(src))
    return { ok: false, kind: "invalid", reason: "Unsupported image format" };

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
    return { ok: false, kind: "invalid", reason: "Could not decode image" };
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
    : { ok: false, kind: "invalid", reason: result.failure.reason };
}

function canUseHostFallback(): boolean {
  const protocol = globalThis.location.protocol;

  return protocol === "http:" || protocol === "https:";
}

function classifyHostError(
  status: number,
  code: string | undefined,
  local: boolean,
): ImageFailureKind {
  if (code === "BlockedAddress") return "local-blocked";

  if (code === "Forbidden") return local ? "local-blocked" : "site-blocked";

  if (code === "NotFound") return "not-found";

  if (code === "Timeout") return "timeout";

  if (code === "TooLarge" || code === "InvalidContentType" || code === "InvalidUrl")
    return "invalid";

  if (status === 404 || status === 405 || status === 403)
    return local ? "local-blocked" : "site-blocked";

  return "unreachable";
}

async function fetchOneImage(url: string, deadline: AbortSignal): Promise<ResolvedRemoteImage> {
  if (url.toLowerCase().startsWith("data:image/")) return decodeDataUrl(url);

  const local = isLocalOrPrivateUrl(url);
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

      return { ok: false, kind: "invalid", reason: "Unsupported image response" };
    }

    // HTTP errors (403, 404, 500, etc.) mean the server responded with CORS; no need to retry via host.
    const kind: ImageFailureKind =
      response.status === 401 || response.status === 403
        ? local
          ? "local-blocked"
          : "site-blocked"
        : response.status === 404 || response.status === 410
          ? "not-found"
          : "unreachable";

    return { ok: false, kind, reason: "Image returned HTTP " + String(response.status) };
  } catch {
    if (timedOut()) return { ok: false, kind: "timeout", reason: "Image request timed out" };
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

      if (!fallback.ok) {
        const raw = await fallback.text().catch(() => "");
        const parsed = decodeHostErrorBody(raw);
        const code = Option.isSome(parsed) ? parsed.value.code : undefined;

        return {
          ok: false,
          kind: classifyHostError(fallback.status, code, local),
          reason: code ?? "Host image fetch rejected",
        };
      }

      const blob = await readBoundedBlob(fallback);

      if (blob !== undefined) return await decodeBlob(blob);

      return { ok: false, kind: "invalid", reason: "Unsupported image response" };
    } catch {
      return {
        ok: false,
        kind: timedOut() ? "timeout" : local ? "local-blocked" : "site-blocked",
        reason: timedOut() ? "Image request timed out" : "Image could not be reached",
      };
    }
  }

  return {
    ok: false,
    kind: local ? "local-blocked" : "site-blocked",
    reason: "Image could not be reached",
  };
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
