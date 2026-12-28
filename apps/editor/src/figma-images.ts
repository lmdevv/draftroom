import { Effect, Option, Redacted, Schema, Struct } from "effect";
import {
  activePage,
  withSheet,
  type BlendMode,
  type DesignFile,
  type FillPaint,
  type ImageFill,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { desktopKey } from "./desktop-access.ts";
import type { MissingFigmaImage } from "./import-figma.ts";
import { readImage } from "./import-image.ts";

const FIGMA_API_ORIGIN = "https://api.figma.com";

const HOST_FIGMA_IMAGES_PATH = "/api/figma-images";

const HOST_FIGMA_TOKEN_PATH = "/api/figma-token";

const HOST_FETCH_IMAGE_PATH = "/api/fetch-image";

const TOKEN_SAVED_HEADER = "X-Figma-Token-Saved";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const FILE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** Structured error codes for fetching missing Figma images via the public REST API. */
const FigmaImageFetchErrorCode = Schema.Literals([
  "InvalidFileKey",
  "MissingToken",
  "Unauthorized",
  "NotFound",
  "RateLimited",
  "NetworkFailed",
  "InvalidResponse",
  "ImageDecodeFailed",
]);

class FigmaImageFetchError extends Schema.TaggedError<
  FigmaImageFetchError,
  { readonly brand: unique symbol }
>()("FigmaImageFetchError", {
  code: FigmaImageFetchErrorCode,
  reason: Schema.String,
}) {}

const FigmaFileImagesResponse = Schema.Struct({
  error: Schema.optionalKey(Schema.Boolean),
  status: Schema.optionalKey(Schema.Finite),
  meta: Schema.Struct({
    images: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  }),
});

const decodeImagesResponse = Schema.decodeEffect(Schema.fromJsonString(FigmaFileImagesResponse));

const decodeDesktopTokenStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      available: Schema.Boolean,
      saved: Schema.Boolean,
      unreadable: Schema.optionalKey(Schema.Boolean),
    }),
  ),
);

/** Availability and saved state of the desktop app's protected OS keyring Figma token store. */
type DesktopFigmaTokenStatus = {
  readonly available: boolean;
  readonly saved: boolean;
  /** Something is saved, but no token comes out of it any more. */
  readonly unreadable?: boolean;
};

const unavailableDesktopTokenStatus: DesktopFigmaTokenStatus = {
  available: false,
  saved: false,
};

/** Check whether the desktop host has OS protected storage and a saved Figma token. */
export async function getDesktopFigmaTokenStatus(options?: {
  readonly fetchImpl?: FigmaFetchLike;
  readonly authKey?: Redacted.Redacted;
}): Promise<DesktopFigmaTokenStatus> {
  const authKey = options?.authKey ?? desktopKey;

  if (authKey === undefined) return unavailableDesktopTokenStatus;
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;

  try {
    const response = await fetchImpl(HOST_FIGMA_TOKEN_PATH, {
      method: "GET",
      headers: { Authorization: "Bearer " + Redacted.value(authKey) },
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
    });

    if (!response.ok) return unavailableDesktopTokenStatus;
    const parsed = decodeDesktopTokenStatus(await response.text());

    return Option.isSome(parsed) ? parsed.value : unavailableDesktopTokenStatus;
  } catch {
    return unavailableDesktopTokenStatus;
  }
}

type RemovedFigmaToken =
  | { readonly ok: true; readonly status: DesktopFigmaTokenStatus }
  | { readonly ok: false; readonly reason: string };

/** Delete any Figma token stored in the desktop app's protected OS keyring. */
export async function removeDesktopFigmaToken(options?: {
  readonly fetchImpl?: FigmaFetchLike;
  readonly authKey?: Redacted.Redacted;
}): Promise<RemovedFigmaToken> {
  const failed: RemovedFigmaToken = {
    ok: false,
    reason: "Could not remove the saved token. It is still on this computer. Try again.",
  };

  const authKey = options?.authKey ?? desktopKey;

  if (authKey === undefined) return failed;
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;

  try {
    const response = await fetchImpl(HOST_FIGMA_TOKEN_PATH, {
      method: "DELETE",
      headers: { Authorization: "Bearer " + Redacted.value(authKey) },
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
    });

    if (!response.ok) return failed;
    const parsed = decodeDesktopTokenStatus(await response.text());

    return Option.isSome(parsed) && !parsed.value.saved
      ? { ok: true, status: parsed.value }
      : failed;
  } catch {
    return failed;
  }
}

// In-memory only: never persisted to localStorage, documents, URLs, or logs.
let sessionToken: Redacted.Redacted | null = null;

/** Check whether a Figma personal access token is currently held in memory for this tab. */
export function hasSessionFigmaToken(): boolean {
  return sessionToken !== null;
}

/** Store a Figma personal access token in memory only for the current tab session. */
export function setSessionFigmaToken(raw: string): Redacted.Redacted | null {
  const trimmed = raw.trim();

  if (trimmed === "") return null;
  sessionToken = Redacted.make(trimmed);

  return sessionToken;
}

/** Retrieve the current in-memory Figma token wrapper without unwrapping its secret value. */
export function getSessionFigmaToken(): Redacted.Redacted | null {
  return sessionToken;
}

/** Forget the in-memory Figma access token immediately. */
export function clearSessionFigmaToken(): void {
  sessionToken = null;
}

/** Pending missing image references from the most recent Figma import, kept out of saved files. */
export type PendingFigmaImages = {
  /** File key from Figma `(figmeta)` metadata when available, otherwise null. */
  readonly fileKey: string | null;
  /** Missing image fills bound to placed layer IDs in the active document. */
  readonly items: readonly MissingFigmaImage[];
};

type ResolvedFigmaImage = {
  readonly fill: ImageFill;
  readonly opacity: number;
  readonly visible: boolean;
  readonly blendMode?: BlendMode;
};

/** Remap missing-image layer IDs 1-to-1 after `placeBranches` or `targetedCopies` assigns fresh IDs. */
export function remapMissingFigmaImages(
  source: readonly Layer[],
  placed: readonly Layer[],
  items: readonly MissingFigmaImage[],
): readonly MissingFigmaImage[] {
  if (items.length === 0) return [];
  const idMap = new Map<LayerId, LayerId>();
  const count = Math.min(source.length, placed.length);

  for (let index = 0; index < count; index += 1) {
    const before = source[index];
    const after = placed[index];

    if (before !== undefined && after !== undefined) {
      idMap.set(before.id, after.id);
    }
  }

  const remapped: MissingFigmaImage[] = [];

  for (const item of items) {
    const nextId = idMap.get(item.layerId);

    if (nextId !== undefined) {
      remapped.push({ ...item, layerId: nextId });
    }
  }

  return remapped;
}

/** Fetch signature injectable in unit tests without module mocking. */
export type FigmaFetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type FetchFigmaImagesOptions = {
  readonly fileKey: string;
  readonly token: Redacted.Redacted | null;
  readonly items: readonly MissingFigmaImage[];
  readonly useHostProxy?: boolean;
  readonly rememberToken?: boolean;
  readonly useSavedToken?: boolean;
  readonly desktopAuthKey?: Redacted.Redacted;
  readonly fetchImpl?: FigmaFetchLike;
  readonly decodeImageFile?: (file: File) => Effect.Effect<ImageFill, FigmaImageFetchError>;
};

type FetchFigmaImagesResult = {
  readonly resolved: ReadonlyMap<LayerId, ResolvedFigmaImage>;
  readonly unresolved: readonly MissingFigmaImage[];
  /** Whether the keyring took the token, when it was asked to. */
  readonly tokenSaved?: boolean;
};

type AppliedFigmaImages = {
  readonly design: DesignFile;
  readonly appliedCount: number;
};

function parseSafeImageUrl(raw: string): URL | undefined {
  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") {
    return undefined;
  }

  return parsed;
}

function fileExtensionForMime(contentType: string): string {
  const lower = contentType.toLowerCase();

  if (lower.includes("png")) return "png";

  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";

  if (lower.includes("webp")) return "webp";

  if (lower.includes("gif")) return "gif";

  if (lower.includes("heic")) return "heic";

  if (lower.includes("heif")) return "heif";

  return "png";
}

function fetchError(code: typeof FigmaImageFetchErrorCode.Type, reason: string) {
  return new FigmaImageFetchError({ code, reason });
}

/**
 * Fetch missing Figma image fills by file key using the public Figma REST API.
 * Only contacts `https://api.figma.com` (with `X-Figma-Token`) and the exact HTTPS image URLs
 * returned by that endpoint (without sending the token).
 */
export const fetchFigmaImages = Effect.fn("figma.fetchImages")(function* (
  options: FetchFigmaImagesOptions,
) {
  const fileKey = options.fileKey.trim();

  if (!FILE_KEY_PATTERN.test(fileKey)) {
    return yield* fetchError(
      "InvalidFileKey",
      "Enter a valid Figma file key (letters, numbers, hyphens, or underscores).",
    );
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const useHostProxy =
    options.useHostProxy ?? (options.fetchImpl === undefined && desktopKey !== undefined);

  const authKey = options.desktopAuthKey ?? desktopKey;
  const useSavedToken = useHostProxy && options.useSavedToken === true;
  const rememberToken = useHostProxy && options.rememberToken === true;
  const secret = options.token === null ? "" : Redacted.value(options.token).trim();

  if (secret === "" && !useSavedToken) {
    return yield* fetchError("MissingToken", "Enter a Figma personal access token.");
  }

  const apiUrl = new URL("/v1/files/" + encodeURIComponent(fileKey) + "/images", FIGMA_API_ORIGIN);

  if (apiUrl.origin !== FIGMA_API_ORIGIN) {
    return yield* fetchError("InvalidFileKey", "Invalid Figma API destination.");
  }

  const proxyHeaders = {
    "Content-Type": "application/json",
    ...(secret !== "" && { "X-Figma-Token": secret }),
    ...((rememberToken || useSavedToken) &&
      authKey !== undefined && { Authorization: "Bearer " + Redacted.value(authKey) }),
  };

  const proxyBody = JSON.stringify({
    fileKey,
    ...(rememberToken && { rememberToken: true }),
    ...(useSavedToken && { useSavedToken: true }),
  });

  const response = yield* Effect.tryPromise({
    try: () =>
      useHostProxy
        ? fetchImpl(HOST_FIGMA_IMAGES_PATH, {
            method: "POST",
            headers: proxyHeaders,
            body: proxyBody,
            credentials: "same-origin",
            referrerPolicy: "no-referrer",
          })
        : fetchImpl(apiUrl.toString(), {
            method: "GET",
            headers: { "X-Figma-Token": secret },
            credentials: "omit",
            referrerPolicy: "no-referrer",
          }),
    catch: () =>
      fetchError("NetworkFailed", "Could not reach api.figma.com. Check your connection."),
  });

  if (response.status === 401 && useSavedToken && secret === "") {
    const answer = yield* Effect.promise(() => response.text().catch(() => ""));

    if (answer.includes('"MissingToken"'))
      return yield* fetchError(
        "MissingToken",
        "The saved token cannot be read. Remove it or enter a new one.",
      );
  }

  if (response.status === 401 || response.status === 403) {
    return yield* fetchError(
      "Unauthorized",
      "Figma rejected the token or it lacks access to this file.",
    );
  }

  if (response.status === 404) {
    return yield* fetchError("NotFound", "Figma file not found. Check the file key and access.");
  }

  if (response.status === 429) {
    return yield* fetchError("RateLimited", "Figma API rate limit reached. Try again shortly.");
  }

  if (!response.ok) {
    return yield* fetchError(
      "NetworkFailed",
      "Figma API returned HTTP " + String(response.status) + ".",
    );
  }

  const rawText = yield* Effect.tryPromise({
    try: () => response.text(),
    catch: () => fetchError("InvalidResponse", "Unexpected response from api.figma.com."),
  });

  const parsed = yield* decodeImagesResponse(rawText).pipe(
    Effect.mapError(() =>
      fetchError("InvalidResponse", "Unexpected image manifest from api.figma.com."),
    ),
  );

  // Deduplicate downloads by imageRef across multiple layers using the same image hash.
  const refsNeeded = new Set(options.items.map((item) => item.imageRef));
  const downloadedByRef = new Map<string, ImageFill>();

  const decodeImageFile =
    options.decodeImageFile ??
    ((file: File) =>
      readImage(file).pipe(
        Effect.mapError(() =>
          fetchError("ImageDecodeFailed", "Could not decode downloaded Figma image."),
        ),
      ));

  for (const ref of refsNeeded) {
    const rawImageUrl = parsed.meta.images[ref];

    if (rawImageUrl === undefined || rawImageUrl === null) continue;
    const safeUrl = parseSafeImageUrl(rawImageUrl);

    if (safeUrl === undefined) continue;

    const imageResp = yield* Effect.tryPromise({
      try: () =>
        useHostProxy
          ? fetchImpl(HOST_FETCH_IMAGE_PATH, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url: safeUrl.toString() }),
              credentials: "same-origin",
              referrerPolicy: "no-referrer",
            })
          : fetchImpl(safeUrl.toString(), {
              method: "GET",
              credentials: "omit",
              referrerPolicy: "no-referrer",
            }),
      catch: () => undefined,
    }).pipe(Effect.orElseSucceed(() => undefined));

    if (imageResp === undefined || !imageResp.ok) continue;

    const buffer = yield* Effect.tryPromise({
      try: () => imageResp.arrayBuffer(),
      catch: () => undefined,
    }).pipe(Effect.orElseSucceed(() => undefined));

    if (buffer === undefined || buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
      continue;
    }

    const mime = imageResp.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    const ext = fileExtensionForMime(mime);
    const file = new File([buffer], ref.slice(0, 12) + "." + ext, { type: mime });

    const decoded = yield* decodeImageFile(file).pipe(Effect.orElseSucceed(() => undefined));

    if (decoded !== undefined) {
      downloadedByRef.set(ref, decoded);
    }
  }

  const resolved = new Map<LayerId, ResolvedFigmaImage>();
  const unresolved: MissingFigmaImage[] = [];

  for (const item of options.items) {
    const baseFill = downloadedByRef.get(item.imageRef);

    if (baseFill === undefined) {
      unresolved.push(item);
      continue;
    }

    resolved.set(item.layerId, {
      fill: { ...baseFill, fit: item.fit },
      opacity: item.opacity,
      visible: item.visible,
      ...(item.blendMode !== undefined && { blendMode: item.blendMode }),
    });
  }

  const result: FetchFigmaImagesResult = {
    resolved,
    unresolved,
    ...(rememberToken && { tokenSaved: response.headers.get(TOKEN_SAVED_HEADER) === "true" }),
  };

  return result;
});

/** Apply resolved Figma image fills onto matching layers in the active page as one pure update. */
export function applyResolvedFigmaImages(
  design: DesignFile,
  resolved: ReadonlyMap<LayerId, ResolvedFigmaImage>,
): AppliedFigmaImages {
  if (resolved.size === 0) return { design, appliedCount: 0 };
  const page = activePage(design);
  let appliedCount = 0;

  const nextLayers: Layer[] = [];

  for (const layer of page.layers) {
    const entry = resolved.get(layer.id);

    if (entry === undefined || layer.group === true) {
      nextLayers.push(layer);
      continue;
    }

    appliedCount += 1;

    if (layer.fillEnabled === false) {
      const cleaned = Struct.omit(layer, ["fillToken", "fillBlendMode"]);
      nextLayers.push({
        ...cleaned,
        fill: entry.fill,
        fillEnabled: entry.visible,
        fillOpacity: entry.opacity,
        ...(entry.blendMode !== undefined && { fillBlendMode: entry.blendMode }),
      });
      continue;
    }

    const addedPaint: FillPaint = {
      fill: entry.fill,
      fillEnabled: entry.visible,
      fillOpacity: entry.opacity,
      ...(entry.blendMode !== undefined && { fillBlendMode: entry.blendMode }),
    };

    const existingStack = layer.fillStack;
    nextLayers.push({
      ...layer,
      fillStack: {
        above: [addedPaint, ...(existingStack?.above ?? [])],
        below: existingStack?.below ?? [],
      },
    });
  }

  if (appliedCount === 0) return { design, appliedCount: 0 };

  return {
    design: withSheet(design, { version: 1, name: design.name, layers: nextLayers }),
    appliedCount,
  };
}
