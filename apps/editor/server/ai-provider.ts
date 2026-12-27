import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Option, Predicate, Redacted, Schema } from "effect";
import type { Plugin } from "vite";
import {
  AiAspectRatio,
  AiBackground,
  AiOutputFormat,
  AiQuality,
  AiResolution,
  buildOpenRouterImageRequest,
  capabilitiesForModel,
  decodeOpenRouterCatalog,
  extractSafeLimitSource,
  isValidModelId,
  mapProviderHttpError,
  resolveCuratedCatalog,
  verifyProviderImageBytes,
  type AiCatalogStatus,
  type OpenRouterCatalogModel,
} from "../src/ai-models.ts";

/** Fixed production OpenRouter API v1 base URL; replaceable only by constructor option in tests. */
const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/** Same-origin host endpoints for OpenRouter key management, catalog lookup, and generation. */
export const aiStatusPath = "/api/ai/status";

export const aiKeyPath = "/api/ai/key";

export const aiModelsPath = "/api/ai/models";

export const aiGeneratePath = "/api/ai/generate";

const aiRoutePaths = new Set([aiStatusPath, aiKeyPath, aiModelsPath, aiGeneratePath]);

/** Return true when `rawUrl` targets one of the local AI provider routes. */
export function isAiProviderPath(rawUrl: string | undefined): boolean {
  if (rawUrl === undefined) return false;
  const pathname = rawUrl.split("?")[0] ?? "";

  return aiRoutePaths.has(pathname);
}

const defaultKeyBodyBytes = 16 * 1024;

const defaultGenerateBodyBytes = 20 * 1024 * 1024;

const defaultResponseBodyBytes = 24 * 1024 * 1024;

const defaultCatalogBodyBytes = 2 * 1024 * 1024;

const defaultGenerateTimeoutMs = 120_000;

const defaultModelsTimeoutMs = 10_000;

const defaultCatalogTtlMs = 5 * 60 * 1000;

export type AiKeyStorageMode = "env" | "encrypted" | "memory" | "none";

/** Public status summary exposed to the page; never includes any part of the key. */
export const AiKeyStatusSchema = Schema.Struct({
  configured: Schema.Boolean,
  source: Schema.Literals(["env", "encrypted", "memory", "none"]),
  encryptionAvailable: Schema.Boolean,
  persistenceWarning: Schema.optionalKey(Schema.String),
});

export type AiKeyStatus = typeof AiKeyStatusSchema.Type;

/** Typed failure for persisting or removing a provider key. */
export class AiKeyStoreError extends Schema.TaggedError<
  AiKeyStoreError,
  { readonly brand: unique symbol }
>()("AiKeyStoreError", { message: Schema.String }) {}

/** Host-side API key store that keeps raw secrets wrapped in `Effect.Redacted`. */
export interface AiKeyStore {
  readonly getKey: () => Redacted.Redacted | undefined;
  readonly getStatus: () => AiKeyStatus;
  readonly setKey: (key: Redacted.Redacted) => Effect.Effect<AiKeyStatus, AiKeyStoreError>;
  readonly clearKey: Effect.Effect<AiKeyStatus, AiKeyStoreError>;
}

/** Fetch implementation injectable in unit and integration tests. */
export type AiProviderFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Injectable options for the same-origin OpenRouter host handler. */
export type AiProviderOptions = {
  readonly keyStore?: AiKeyStore;
  /** Test-only override for the upstream OpenRouter `/api/v1` base URL. */
  readonly baseUrl?: string;
  readonly fetch?: AiProviderFetch;
  readonly timeoutMs?: number;
  readonly modelsTimeoutMs?: number;
  readonly maxRequestBytes?: number;
  readonly maxResponseBytes?: number;
  readonly maxCatalogBytes?: number;
  readonly catalogTtlMs?: number;
};

/** Read `OPENROUTER_API_KEY` from process environment wrapped in `Redacted`, if non-empty. */
export function readEnvOpenRouterKey(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Redacted.Redacted | undefined {
  const raw = env.OPENROUTER_API_KEY;

  if (raw === undefined) return undefined;
  const trimmed = raw.trim();

  return trimmed.length > 0 ? Redacted.make(trimmed) : undefined;
}

/**
 * In-memory key store used by the Vite dev host (never writes keys to disk).
 * Falls back to `OPENROUTER_API_KEY` when no session key is entered.
 */
export function createMemoryAiKeyStore(options?: {
  readonly envKey?: Redacted.Redacted | undefined;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): AiKeyStore {
  const envKey =
    options !== undefined && "envKey" in options
      ? options.envKey
      : readEnvOpenRouterKey(options?.env);

  let sessionKey: Redacted.Redacted | undefined;

  function status(): AiKeyStatus {
    if (sessionKey !== undefined) {
      return {
        configured: true,
        source: "memory",
        encryptionAvailable: false,
        persistenceWarning:
          "Development host keeps your OpenRouter key in memory for this session only.",
      };
    }

    if (envKey !== undefined) {
      return {
        configured: true,
        source: "env",
        encryptionAvailable: false,
      };
    }

    return {
      configured: false,
      source: "none",
      encryptionAvailable: false,
    };
  }

  return {
    getKey: () => sessionKey ?? envKey,
    getStatus: status,
    setKey: (key) =>
      Effect.sync(() => {
        sessionKey = key;

        return status();
      }),
    clearKey: Effect.sync(() => {
      sessionKey = undefined;

      return status();
    }),
  };
}

const DataImageUrl = Schema.String.check(
  Schema.makeFilter((value) => {
    if (!/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) {
      return false;
    }

    const payload = value.slice(value.indexOf(",") + 1);

    return payload.length > 0 && payload.length % 4 === 0;
  }),
);

const SetKeyBody = Schema.fromJsonString(
  Schema.Struct({
    key: Schema.NonEmptyString.check(
      Schema.makeFilter((value) => {
        const trimmed = value.trim();

        return trimmed.length > 0 && trimmed.length <= 4096 && !/[\s\r\n\0]/.test(trimmed);
      }),
    ),
  }),
);

const decodeSetKeyBody = Schema.decodeUnknownOption(SetKeyBody, { onExcessProperty: "error" });

const GenerateBody = Schema.fromJsonString(
  Schema.Struct({
    model: Schema.NonEmptyString.check(Schema.makeFilter(isValidModelId)),
    prompt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8000))),
    aspectRatio: Schema.optionalKey(AiAspectRatio),
    outputFormat: Schema.optionalKey(AiOutputFormat),
    quality: Schema.optionalKey(AiQuality),
    resolution: Schema.optionalKey(AiResolution),
    background: Schema.optionalKey(AiBackground),
    seed: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4294967295 })),
    ),
    frameCount: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 64 }))),
    frameDurationMs: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 2000 })),
    ),
    inputReferences: Schema.optionalKey(Schema.Array(DataImageUrl).check(Schema.isMaxLength(16))),
  }),
);

const decodeGenerateBody = Schema.decodeUnknownOption(GenerateBody, { onExcessProperty: "error" });

const OpenRouterSuccessBody = Schema.Struct({
  data: Schema.NonEmptyArray(
    Schema.Struct({
      b64_json: Schema.optionalKey(Schema.String),
      media_type: Schema.optionalKey(Schema.String),
    }),
  ),
});

const decodeOpenRouterSuccess = Schema.decodeUnknownOption(
  Schema.fromJsonString(OpenRouterSuccessBody),
);

function parseBaseUrl(raw: string | undefined): string {
  const candidate = raw ?? DEFAULT_OPENROUTER_BASE_URL;
  const parsed = new URL(candidate);

  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    throw new Error("Invalid OpenRouter base URL.");
  }

  return parsed.toString().replace(/\/+$/, "");
}

function sameOriginGuard(req: IncomingMessage, allowSecFetchOnlyForGet: boolean): boolean {
  const host = req.headers.host;
  const origin = req.headers.origin;
  const secFetchSite = req.headers["sec-fetch-site"];

  if (host === undefined || host.length === 0 || /[\s/@]/.test(host)) return false;

  if (secFetchSite !== undefined && secFetchSite !== "same-origin") return false;

  if (origin !== undefined) {
    return origin === "http://" + host || origin === "https://" + host;
  }

  return allowSecFetchOnlyForGet && secFetchSite === "same-origin";
}

type BodyReadResult =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "too-large" }
  | { readonly kind: "error" };

function readBoundedBody(req: IncomingMessage, maxBytes: number): Promise<BodyReadResult> {
  const declared = req.headers["content-length"];

  if (Predicate.isString(declared)) {
    const length = Number.parseInt(declared, 10);

    if (Number.isFinite(length) && length > maxBytes) {
      req.resume();

      return Promise.resolve({ kind: "too-large" });
    }
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (result: BodyReadResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.byteLength;

      if (total > maxBytes) {
        req.pause();
        finish({ kind: "too-large" });

        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () =>
      finish({ kind: "ok", text: Buffer.concat(chunks, total).toString("utf8") }),
    );
    req.on("error", () => finish({ kind: "error" }));
  });
}

type StreamReadResult =
  | { readonly kind: "ok"; readonly bytes: Uint8Array }
  | { readonly kind: "too-large" }
  | { readonly kind: "error" };

async function readBoundedResponse(
  response: Response,
  maxBytes: number,
): Promise<StreamReadResult> {
  const declared = response.headers.get("content-length");

  if (declared !== null) {
    const parsed = Number.parseInt(declared, 10);

    if (Number.isFinite(parsed) && parsed > maxBytes) {
      await response.body?.cancel().catch(() => undefined);

      return { kind: "too-large" };
    }
  }

  const stream = response.body;

  if (stream === null) {
    return { kind: "ok", bytes: new Uint8Array(0) };
  }

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  async function pump(): Promise<StreamReadResult> {
    const { done, value } = await reader.read();

    if (done) {
      const merged = new Uint8Array(total);
      let offset = 0;

      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }

      return { kind: "ok", bytes: merged };
    }

    total += value.byteLength;

    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);

      return { kind: "too-large" };
    }

    chunks.push(value);

    return pump();
  }

  try {
    return await pump();
  } catch {
    return { kind: "error" };
  }
}

type JsonResponseBody =
  | AiKeyStatus
  | AiCatalogStatus
  | { readonly code: string; readonly message: string }
  | { readonly kind: "svg"; readonly mediaType: "image/svg+xml"; readonly svg: string }
  | {
      readonly kind: "raster";
      readonly mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
      readonly dataUrl: string;
      readonly width: number;
      readonly height: number;
    };

function sendJson(res: ServerResponse, status: number, payload: JsonResponseBody): void {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(payload);
  res
    .writeHead(status, {
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(body, "utf8")),
    })
    .end(body);
}

function isNamedAbort(error: Error | DOMException): boolean {
  return error.name === "AbortError" || error.name === "TimeoutError";
}

function decodeStrictBase64(raw: string): Buffer | undefined {
  const stripped = raw.replace(/\s+/g, "");

  if (stripped.length === 0 || stripped.length % 4 !== 0) return undefined;

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)) return undefined;

  return Buffer.from(stripped, "base64");
}

/**
 * Create a same-origin HTTP handler for `/api/ai/{status,key,models,generate}`.
 * Keeps API keys strictly on the host wrapped in `Effect.Redacted`, enforces same-origin,
 * Host, method, body-size, timeout, and redirect guards, and never echoes upstream errors.
 */
export function createAiProviderHandler(options: AiProviderOptions = {}) {
  const baseUrl = parseBaseUrl(options.baseUrl);
  const keyStore = options.keyStore ?? createMemoryAiKeyStore();
  const fetchImpl: AiProviderFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? defaultGenerateTimeoutMs;
  const modelsTimeoutMs = options.modelsTimeoutMs ?? defaultModelsTimeoutMs;
  const maxRequestBytes = options.maxRequestBytes ?? defaultGenerateBodyBytes;
  const maxResponseBytes = options.maxResponseBytes ?? defaultResponseBodyBytes;
  const maxCatalogBytes = options.maxCatalogBytes ?? defaultCatalogBodyBytes;
  const catalogTtlMs = options.catalogTtlMs ?? defaultCatalogTtlMs;

  let cachedCatalog:
    | {
        readonly fetchedAt: number;
        readonly status: AiCatalogStatus;
        readonly extraModels: ReadonlyMap<string, OpenRouterCatalogModel>;
      }
    | undefined;

  async function fetchCatalog(forceRefresh: boolean): Promise<{
    readonly status: AiCatalogStatus;
    readonly extraModels: ReadonlyMap<string, OpenRouterCatalogModel>;
  }> {
    if (
      !forceRefresh &&
      cachedCatalog !== undefined &&
      Date.now() - cachedCatalog.fetchedAt < catalogTtlMs
    ) {
      return { status: cachedCatalog.status, extraModels: cachedCatalog.extraModels };
    }

    try {
      const response = await fetchImpl(baseUrl + "/images/models", {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(modelsTimeoutMs),
      });

      if (!response.ok) {
        return { status: resolveCuratedCatalog(null), extraModels: new Map() };
      }

      const body = await readBoundedResponse(response, maxCatalogBytes);

      if (body.kind !== "ok") {
        return { status: resolveCuratedCatalog(null), extraModels: new Map() };
      }

      const jsonText = new TextDecoder("utf-8").decode(body.bytes);
      let parsedJson: unknown;

      try {
        parsedJson = JSON.parse(jsonText);
      } catch {
        return { status: resolveCuratedCatalog(null), extraModels: new Map() };
      }

      const decoded = decodeOpenRouterCatalog(parsedJson);

      if (Option.isNone(decoded)) {
        return { status: resolveCuratedCatalog(null), extraModels: new Map() };
      }

      const status = resolveCuratedCatalog(decoded.value.data);
      const extraModels = new Map<string, OpenRouterCatalogModel>();

      for (const item of decoded.value.data) extraModels.set(item.id, item);

      cachedCatalog = { fetchedAt: Date.now(), status, extraModels };

      return { status, extraModels };
    } catch {
      return { status: resolveCuratedCatalog(null), extraModels: new Map() };
    }
  }

  async function handleSetKey(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBoundedBody(req, defaultKeyBodyBytes);

    if (body.kind === "too-large") {
      sendJson(res, 413, { code: "PayloadTooLarge", message: "Request body is too large." });

      return;
    }

    if (body.kind !== "ok") {
      sendJson(res, 400, { code: "BadRequest", message: "Enter a valid OpenRouter API key." });

      return;
    }

    const parsed = decodeSetKeyBody(body.text);

    if (Option.isNone(parsed)) {
      sendJson(res, 400, { code: "BadRequest", message: "Enter a valid OpenRouter API key." });

      return;
    }

    const redacted = Redacted.make(parsed.value.key.trim());

    await Effect.runPromise(
      keyStore.setKey(redacted).pipe(
        Effect.match({
          onFailure: (error) => sendJson(res, 500, { code: "ServerError", message: error.message }),
          onSuccess: (status) => sendJson(res, 200, status),
        }),
      ),
    );
  }

  async function handleClearKey(res: ServerResponse): Promise<void> {
    await Effect.runPromise(
      keyStore.clearKey.pipe(
        Effect.match({
          onFailure: (error) => sendJson(res, 500, { code: "ServerError", message: error.message }),
          onSuccess: (status) => sendJson(res, 200, status),
        }),
      ),
    );
  }

  async function handleModels(res: ServerResponse): Promise<void> {
    const { status } = await fetchCatalog(false);
    sendJson(res, 200, status);
  }

  async function handleGenerate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const key = keyStore.getKey();

    if (key === undefined) {
      sendJson(res, 401, {
        code: "NoKey",
        message: "Connect an OpenRouter API key before generating.",
      });

      return;
    }

    const body = await readBoundedBody(req, maxRequestBytes);

    if (body.kind === "too-large") {
      sendJson(res, 413, {
        code: "PayloadTooLarge",
        message: "Reference artwork exceeds the maximum request size.",
      });

      return;
    }

    if (body.kind !== "ok") {
      sendJson(res, 400, { code: "BadRequest", message: "Malformed generation request." });

      return;
    }

    const parsed = decodeGenerateBody(body.text);

    if (Option.isNone(parsed)) {
      sendJson(res, 400, { code: "BadRequest", message: "Invalid generation parameters." });

      return;
    }

    const input = parsed.value;

    let caps = capabilitiesForModel(
      input.model,
      cachedCatalog?.status ?? null,
      cachedCatalog?.extraModels,
    );

    if (caps === undefined) {
      const refreshed = await fetchCatalog(false);
      caps = capabilitiesForModel(input.model, refreshed.status, refreshed.extraModels);
    }

    // If catalog has been loaded and marks a curated model unavailable, fail cleanly before spending.
    const catalogEntry = cachedCatalog?.status.models.find((entry) => entry.id === input.model);

    if (cachedCatalog?.status.reachable === true && catalogEntry?.available === false) {
      sendJson(res, 404, {
        code: "NotFound",
        message: "That model is currently unavailable on OpenRouter.",
      });

      return;
    }

    const effectiveCaps = caps ?? {
      id: input.model,
      acceptsText: true,
      supportedParameters: {
        aspect_ratio: {
          type: "enum",
          values: ["1:1", "3:2", "4:3", "16:9", "2:3", "3:4", "9:16"],
        },
        output_format: { type: "enum", values: ["png", "jpeg", "webp", "gif", "svg"] },
        input_references: { type: "range", min: 0, max: 16 },
      },
    };

    const built = buildOpenRouterImageRequest(input, effectiveCaps);

    if (!built.ok) {
      sendJson(res, 400, { code: "BadRequest", message: built.reason });

      return;
    }

    const controller = new AbortController();
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = AbortSignal.any([controller.signal, timeoutSignal]);

    const onClientClose = () => {
      if (!res.writableEnded) controller.abort();
    };

    res.once("close", onClientClose);

    try {
      const upstream = await fetchImpl(baseUrl + "/images", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + Redacted.value(key),
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Title": "Draftroom",
        },
        body: JSON.stringify(built.payload),
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: combinedSignal,
      });

      if (!upstream.ok) {
        // Read only a small slice to extract allowlisted limit_source; never echo upstream text.
        const errBody = await readBoundedResponse(upstream, 64 * 1024);

        const errText = errBody.kind === "ok" ? new TextDecoder("utf-8").decode(errBody.bytes) : "";

        const mapped = mapProviderHttpError(upstream.status, extractSafeLimitSource(errText));
        sendJson(res, mapped.status, { code: mapped.code, message: mapped.message });

        return;
      }

      const responseBody = await readBoundedResponse(upstream, maxResponseBytes);

      if (responseBody.kind === "too-large") {
        sendJson(res, 502, {
          code: "MalformedResponse",
          message: "The generated image exceeded the maximum supported size.",
        });

        return;
      }

      if (responseBody.kind !== "ok") {
        sendJson(res, 502, {
          code: "MalformedResponse",
          message: "Could not read the generated image from the provider.",
        });

        return;
      }

      const rawJson = new TextDecoder("utf-8").decode(responseBody.bytes);
      const decoded = decodeOpenRouterSuccess(rawJson);

      if (Option.isNone(decoded)) {
        sendJson(res, 502, {
          code: "MalformedResponse",
          message: "The provider returned an unreadable image response.",
        });

        return;
      }

      const first = decoded.value.data[0];
      const b64 = first.b64_json;

      if (!Predicate.isString(b64) || b64.trim().length === 0) {
        sendJson(res, 502, {
          code: "MalformedResponse",
          message: "The provider response did not include inline image bytes.",
        });

        return;
      }

      const bytes = decodeStrictBase64(b64);

      if (bytes === undefined) {
        sendJson(res, 502, {
          code: "MalformedResponse",
          message: "The provider returned malformed base64 image data.",
        });

        return;
      }

      let expectedKind: "svg" | "gif" | "raster" = "raster";

      if (built.payload.output_format === "svg") expectedKind = "svg";
      else if (built.payload.output_format === "gif") expectedKind = "gif";

      const verified = verifyProviderImageBytes(bytes, expectedKind);

      if (verified === undefined) {
        sendJson(res, 502, {
          code: "MalformedResponse",
          message: "The provider returned an invalid or oversized image file.",
        });

        return;
      }

      if (verified.kind === "svg") {
        sendJson(res, 200, {
          kind: "svg",
          mediaType: verified.mediaType,
          svg: verified.svg,
        });

        return;
      }

      sendJson(res, 200, {
        kind: "raster",
        mediaType: verified.mediaType,
        dataUrl: "data:" + verified.mediaType + ";base64," + bytes.toString("base64"),
        width: verified.width,
        height: verified.height,
      });
    } catch (error) {
      if (timeoutSignal.aborted) {
        sendJson(res, 504, {
          code: "Timeout",
          message: "The request timed out before the provider finished.",
        });

        return;
      }

      if (
        controller.signal.aborted ||
        ((error instanceof Error || error instanceof DOMException) && isNamedAbort(error))
      ) {
        sendJson(res, 499, { code: "Cancelled", message: "Generation cancelled." });

        return;
      }

      sendJson(res, 502, {
        code: "ServerError",
        message: "Could not reach OpenRouter. Check your connection and try again.",
      });
    } finally {
      res.off("close", onClientClose);
    }
  }

  return (req: IncomingMessage, res: ServerResponse): void => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");

    const pathname = (req.url ?? "").split("?")[0] ?? "";
    const isGet = req.method === "GET";

    if (!sameOriginGuard(req, isGet)) {
      sendJson(res, 403, { code: "Forbidden", message: "Forbidden" });

      return;
    }

    if (pathname === aiStatusPath) {
      if (req.method !== "GET") {
        res.writeHead(405, { Allow: "GET" }).end();

        return;
      }

      sendJson(res, 200, keyStore.getStatus());

      return;
    }

    if (pathname === aiModelsPath) {
      if (req.method !== "GET") {
        res.writeHead(405, { Allow: "GET" }).end();

        return;
      }

      void handleModels(res);

      return;
    }

    if (pathname === aiKeyPath) {
      if (req.method === "POST") {
        void handleSetKey(req, res);

        return;
      }

      if (req.method === "DELETE") {
        void handleClearKey(res);

        return;
      }

      res.writeHead(405, { Allow: "POST, DELETE" }).end();

      return;
    }

    if (pathname === aiGeneratePath) {
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" }).end();

        return;
      }

      void handleGenerate(req, res);

      return;
    }

    res.writeHead(404).end();
  };
}

/** Mount the same-origin OpenRouter AI provider endpoints in the local Vite dev server. */
export function aiProviderProxy(options: AiProviderOptions = {}): Plugin {
  const handle = createAiProviderHandler(options);

  return {
    name: "draftroom-ai-provider",
    apply: "serve",
    configureServer(vite) {
      vite.middlewares.use((req, res, next) => {
        if (!isAiProviderPath(req.url)) return next();
        handle(req, res);
      });
    },
  };
}
