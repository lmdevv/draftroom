import { Effect, Option, Predicate, Schema } from "effect";
import { ImageFill } from "@draftroom/core";
import {
  AiCatalogStatus,
  AiProviderErrorCode,
  resolveCuratedCatalog,
  type AiAspectRatio,
  type AiBackground,
  type AiOutputFormat,
  type AiQuality,
  type AiResolution,
} from "./ai-models.ts";

/** Host key status returned by `GET /api/ai/status` or key mutations; never contains the key. */
const AiHostKeyStatus = Schema.Struct({
  configured: Schema.Boolean,
  source: Schema.Literals(["env", "encrypted", "memory", "none"]),
  encryptionAvailable: Schema.Boolean,
  persistenceWarning: Schema.optionalKey(Schema.String),
});

type AiHostKeyStatus = typeof AiHostKeyStatus.Type;

export type AiHostState =
  | ({ readonly hostAvailable: true } & AiHostKeyStatus)
  | {
      readonly hostAvailable: false;
      readonly configured: false;
      readonly source: "none";
      readonly encryptionAvailable: false;
    };

const AiErrorEnvelope = Schema.Struct({
  code: Schema.optionalKey(AiProviderErrorCode),
  message: Schema.optionalKey(Schema.String),
});

const decodeErrorEnvelope = Schema.decodeUnknownOption(Schema.fromJsonString(AiErrorEnvelope));

const decodeKeyStatus = Schema.decodeUnknownOption(Schema.fromJsonString(AiHostKeyStatus));

const decodeCatalog = Schema.decodeUnknownOption(Schema.fromJsonString(AiCatalogStatus));

const AiGenerateSuccess = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("svg"),
    mediaType: Schema.Literal("image/svg+xml"),
    svg: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("raster"),
    mediaType: Schema.Literals(["image/png", "image/jpeg", "image/webp", "image/gif"]),
    dataUrl: ImageFill.fields.src,
    width: Schema.Int.check(Schema.isGreaterThan(0)),
    height: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
]);

const decodeGenerateSuccess = Schema.decodeUnknownOption(Schema.fromJsonString(AiGenerateSuccess));

export type LiveAiOutput = typeof AiGenerateSuccess.Type;

/** Typed error for host AI provider requests. Never carries secret material. */
export class AiClientFailure extends Schema.TaggedError<
  AiClientFailure,
  { readonly brand: unique symbol }
>()("AiClientFailure", {
  code: AiProviderErrorCode,
  message: Schema.String,
}) {}

export type LiveAiGenerateRequest = {
  readonly model: string;
  readonly prompt?: string;
  readonly aspectRatio?: AiAspectRatio;
  readonly outputFormat?: AiOutputFormat;
  readonly quality?: AiQuality;
  readonly resolution?: AiResolution;
  readonly background?: AiBackground;
  readonly seed?: number;
  readonly frameCount?: number;
  readonly frameDurationMs?: number;
  readonly inputReferences?: readonly string[];
};

const unavailableHostState: AiHostState = {
  hostAvailable: false,
  configured: false,
  source: "none",
  encryptionAvailable: false,
};

function isAbortFailure(error: Error | DOMException): boolean {
  return error.name === "AbortError";
}

function readJsonText(response: Response): Effect.Effect<string, AiClientFailure> {
  return Effect.tryPromise({
    try: () => response.text(),
    catch: () =>
      new AiClientFailure({
        code: "MalformedResponse",
        message: "Could not read host response.",
      }),
  });
}

/** Query whether a local Draftroom host is running and has an OpenRouter key configured. */
export const getHostAiStatus = Effect.fn("ai.getStatus")(
  function* (): Effect.fn.Return<AiHostState> {
    return yield* Effect.tryPromise({
      try: async () => {
        const response = await fetch("/api/ai/status", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });

        if (!response.ok) return unavailableHostState;
        const contentType = response.headers.get("content-type") ?? "";

        if (!contentType.includes("application/json")) return unavailableHostState;

        const parsed = decodeKeyStatus(await response.text());

        if (Option.isNone(parsed)) return unavailableHostState;

        return { hostAvailable: true as const, ...parsed.value };
      },
      catch: () => unavailableHostState,
    }).pipe(Effect.orElseSucceed(() => unavailableHostState));
  },
);

/** Post a user-entered OpenRouter key once to the local host. Never persists in browser state. */
export const setHostAiKey = Effect.fn("ai.setKey")(function* (
  key: string,
): Effect.fn.Return<AiHostState, AiClientFailure> {
  const response = yield* Effect.tryPromise({
    try: () =>
      fetch("/api/ai/key", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      }),
    catch: () =>
      new AiClientFailure({
        code: "Unavailable",
        message: "No local Draftroom host is available to store an API key.",
      }),
  });

  if (response.status === 404) {
    return yield* new AiClientFailure({
      code: "Unavailable",
      message: "Live AI models require the Draftroom desktop app or local dev host.",
    });
  }

  const rawText = yield* readJsonText(response);

  if (!response.ok) {
    const err = decodeErrorEnvelope(rawText);

    return yield* new AiClientFailure({
      code: Option.isSome(err) && err.value.code !== undefined ? err.value.code : "ServerError",
      message:
        Option.isSome(err) && err.value.message !== undefined
          ? err.value.message
          : "Could not save the OpenRouter API key.",
    });
  }

  const status = decodeKeyStatus(rawText);

  if (Option.isNone(status)) {
    return yield* new AiClientFailure({
      code: "MalformedResponse",
      message: "Could not read key status from the host.",
    });
  }

  return { hostAvailable: true, ...status.value };
});

/** Remove any user-entered OpenRouter key from the local host. */
export const clearHostAiKey = Effect.fn("ai.clearKey")(function* (): Effect.fn.Return<
  AiHostState,
  AiClientFailure
> {
  const response = yield* Effect.tryPromise({
    try: () =>
      fetch("/api/ai/key", {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
      }),
    catch: () =>
      new AiClientFailure({
        code: "Unavailable",
        message: "Could not reach the local Draftroom host.",
      }),
  });

  if (!response.ok) {
    return yield* new AiClientFailure({
      code: "ServerError",
      message: "Could not remove the OpenRouter API key.",
    });
  }

  const rawText = yield* readJsonText(response);
  const status = decodeKeyStatus(rawText);

  if (Option.isNone(status)) {
    return yield* new AiClientFailure({
      code: "MalformedResponse",
      message: "Could not read key status from the host.",
    });
  }

  return { hostAvailable: true, ...status.value };
});

/** Fetch curated model availability from the local host (falls back to built-in catalog offline). */
export const fetchAiCatalog = Effect.fn("ai.fetchCatalog")(
  function* (): Effect.fn.Return<AiCatalogStatus> {
    return yield* Effect.tryPromise({
      try: async () => {
        const response = await fetch("/api/ai/models", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });

        if (!response.ok) return resolveCuratedCatalog(null);
        const contentType = response.headers.get("content-type") ?? "";

        if (!contentType.includes("application/json")) return resolveCuratedCatalog(null);
        const decoded = decodeCatalog(await response.text());

        return Option.isSome(decoded) ? decoded.value : resolveCuratedCatalog(null);
      },
      catch: () => resolveCuratedCatalog(null),
    }).pipe(Effect.orElseSucceed(() => resolveCuratedCatalog(null)));
  },
);

/** Verify browser decodability and real dimensions of a raster data URL returned by the host. */
function verifyBrowserImageDimensions(
  dataUrl: string,
  fallbackWidth: number,
  fallbackHeight: number,
): Effect.Effect<{ readonly width: number; readonly height: number }, AiClientFailure> {
  if (!Predicate.isFunction(globalThis.Image)) {
    return Effect.succeed({ width: fallbackWidth, height: fallbackHeight });
  }

  return Effect.tryPromise({
    try: async () => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const width = img.naturalWidth > 0 ? img.naturalWidth : fallbackWidth;
      const height = img.naturalHeight > 0 ? img.naturalHeight : fallbackHeight;

      return { width, height };
    },
    catch: () =>
      new AiClientFailure({
        code: "MalformedResponse",
        message: "The browser could not decode the generated image.",
      }),
  });
}

/**
 * Call the local host's `/api/ai/generate` endpoint once. Never retries a paid request.
 * Aborts immediately when `signal` is triggered.
 */
export const generateLiveAiArtwork = Effect.fn("ai.generate")(function* (
  request: LiveAiGenerateRequest,
  signal?: AbortSignal,
): Effect.fn.Return<LiveAiOutput, AiClientFailure> {
  if (signal?.aborted === true) {
    return yield* new AiClientFailure({ code: "Cancelled", message: "Generation cancelled." });
  }

  const response = yield* Effect.tryPromise({
    try: () =>
      fetch("/api/ai/generate", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
        ...(signal !== undefined && { signal }),
      }),
    catch: (error) => {
      if (
        signal?.aborted === true ||
        ((error instanceof Error || error instanceof DOMException) && isAbortFailure(error))
      ) {
        return new AiClientFailure({ code: "Cancelled", message: "Generation cancelled." });
      }

      return new AiClientFailure({
        code: "Unavailable",
        message: "Could not reach the local Draftroom host.",
      });
    },
  });

  if (
    response.status === 404 &&
    !(response.headers.get("content-type") ?? "").includes("application/json")
  ) {
    return yield* new AiClientFailure({
      code: "Unavailable",
      message: "Live AI models require the Draftroom desktop app or local dev host.",
    });
  }

  const rawText = yield* Effect.tryPromise({
    try: () => response.text(),
    catch: (error) => {
      if (
        signal?.aborted === true ||
        ((error instanceof Error || error instanceof DOMException) && isAbortFailure(error))
      ) {
        return new AiClientFailure({ code: "Cancelled", message: "Generation cancelled." });
      }

      return new AiClientFailure({
        code: "MalformedResponse",
        message: "The provider returned an unreadable response.",
      });
    },
  });

  if (!response.ok) {
    const err = decodeErrorEnvelope(rawText);

    return yield* new AiClientFailure({
      code: Option.isSome(err) && err.value.code !== undefined ? err.value.code : "ServerError",
      message:
        Option.isSome(err) && err.value.message !== undefined
          ? err.value.message
          : "Generation failed.",
    });
  }

  const output = decodeGenerateSuccess(rawText);

  if (Option.isNone(output)) {
    return yield* new AiClientFailure({
      code: "MalformedResponse",
      message: "The provider returned an unreadable image response.",
    });
  }

  if (output.value.kind === "svg") return output.value;

  const dims = yield* verifyBrowserImageDimensions(
    output.value.dataUrl,
    output.value.width,
    output.value.height,
  );

  return {
    ...output.value,
    width: dims.width,
    height: dims.height,
  };
});
