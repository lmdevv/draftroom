import { Option, Predicate, Schema } from "effect";

/** Seven standard aspect ratios supported by the floating creation bar and OpenRouter models. */
export const aiAspectRatios = ["1:1", "3:2", "4:3", "16:9", "2:3", "3:4", "9:16"] as const;

export const AiAspectRatio = Schema.Literals(aiAspectRatios);

export type AiAspectRatio = typeof AiAspectRatio.Type;

/** Output formats accepted by OpenRouter image and vector models. */
export const AiOutputFormat = Schema.Literals(["png", "jpeg", "webp", "gif", "svg"]);

export type AiOutputFormat = typeof AiOutputFormat.Type;

export const AiQuality = Schema.Literals(["auto", "low", "medium", "high", "xhigh", "max"]);

export type AiQuality = typeof AiQuality.Type;

export const AiResolution = Schema.Literals([
  "512",
  "768",
  "1K",
  "1.5K",
  "2K",
  "2.5K",
  "3.5K",
  "4K",
  "8K",
]);

export type AiResolution = typeof AiResolution.Type;

export const AiBackground = Schema.Literals(["auto", "transparent", "opaque"]);

export type AiBackground = typeof AiBackground.Type;

/** Capability descriptor matching OpenRouter's `GET /api/v1/images/models` schema. */
const ParameterDescriptor = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("enum"),
    values: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("range"),
    min: Schema.Finite,
    max: Schema.Finite,
    min_edge: Schema.optionalKey(Schema.Finite),
    max_edge: Schema.optionalKey(Schema.Finite),
    max_pixels: Schema.optionalKey(Schema.Finite),
  }),
  Schema.Struct({
    type: Schema.Literal("boolean"),
  }),
]);

type ParameterDescriptor = typeof ParameterDescriptor.Type;

const SupportedParameters = Schema.Record(Schema.String, ParameterDescriptor);

type SupportedParameters = typeof SupportedParameters.Type;

const OpenRouterCatalogModel = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.optionalKey(Schema.String),
  architecture: Schema.optionalKey(
    Schema.Struct({
      input_modalities: Schema.optionalKey(Schema.Array(Schema.String)),
      output_modalities: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
  supported_parameters: Schema.optionalKey(SupportedParameters),
});

export type OpenRouterCatalogModel = typeof OpenRouterCatalogModel.Type;

/** Public OpenRouter `GET /api/v1/images/models` response envelope. */
const OpenRouterCatalogResponse = Schema.Struct({
  data: Schema.Array(OpenRouterCatalogModel),
});

export const decodeOpenRouterCatalog = Schema.decodeUnknownOption(OpenRouterCatalogResponse);

/** Capability snapshot for one underlying OpenRouter model ID. */
export type ModelCapabilities = {
  readonly id: string;
  readonly acceptsText: boolean;
  readonly supportedParameters: SupportedParameters;
};

/** Built-in capability snapshots from OpenRouter's public image catalog, used when offline. */
const defaultOpenAiParams: SupportedParameters = {
  aspect_ratio: {
    type: "enum",
    values: [
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "16:9",
      "9:16",
      "21:9",
      "auto",
      "4:5",
      "5:4",
      "2:1",
      "1:2",
      "3:1",
      "1:3",
    ],
  },
  output_format: { type: "enum", values: ["png", "jpeg", "webp", "gif"] },
  quality: { type: "enum", values: ["auto", "low", "medium", "high", "xhigh", "max"] },
  background: { type: "enum", values: ["auto", "transparent", "opaque"] },
  n: { type: "range", min: 1, max: 10 },
  input_references: { type: "range", min: 0, max: 16 },
  output_compression: { type: "range", min: 0, max: 100 },
};

const defaultRecraftRasterParams: SupportedParameters = {
  aspect_ratio: {
    type: "enum",
    values: ["1:1", "2:1", "1:2", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "auto"],
  },
  n: { type: "range", min: 1, max: 6 },
  input_references: { type: "range", min: 0, max: 1, min_edge: 256 },
};

const defaultRecraftVectorParams: SupportedParameters = {
  ...defaultRecraftRasterParams,
  output_format: { type: "enum", values: ["svg"] },
};

export type AspectBox = { readonly width: number; readonly height: number };

export const defaultModelCapabilities = {
  "openai/gpt-image-2.6-flare": {
    id: "openai/gpt-image-2.6-flare",
    acceptsText: true,
    supportedParameters: defaultOpenAiParams,
  },
  "openai/gpt-image-2.6-sunburst": {
    id: "openai/gpt-image-2.6-sunburst",
    acceptsText: true,
    supportedParameters: defaultOpenAiParams,
  },
  "google/gemini-nano-banana-3": {
    id: "google/gemini-nano-banana-3",
    acceptsText: true,
    supportedParameters: {
      resolution: { type: "enum", values: ["1K", "2K", "4K", "8K"] },
      aspect_ratio: {
        type: "enum",
        values: [
          "1:1",
          "1:4",
          "1:8",
          "2:3",
          "3:2",
          "3:4",
          "4:1",
          "4:3",
          "4:5",
          "5:4",
          "8:1",
          "9:16",
          "16:9",
          "21:9",
        ],
      },
      background: { type: "enum", values: ["auto", "transparent", "opaque"] },
      n: { type: "range", min: 1, max: 1 },
      input_references: { type: "range", min: 0, max: 14 },
    },
  },
  "x-ai/grok-imagine-image-2.0": {
    id: "x-ai/grok-imagine-image-2.0",
    acceptsText: true,
    supportedParameters: {
      resolution: { type: "enum", values: ["1K", "2K"] },
      aspect_ratio: {
        type: "enum",
        values: [
          "1:1",
          "3:4",
          "4:3",
          "9:16",
          "16:9",
          "2:3",
          "3:2",
          "9:19.5",
          "19.5:9",
          "9:20",
          "20:9",
          "1:2",
          "2:1",
          "auto",
          "21:9",
          "5:2",
        ],
      },
      quality: { type: "enum", values: ["low", "medium", "auto"] },
      n: { type: "range", min: 1, max: 10 },
      input_references: { type: "range", min: 0, max: 5 },
    },
  },
  "bytedance-seed/seedream-4.5": {
    id: "bytedance-seed/seedream-4.5",
    acceptsText: true,
    supportedParameters: {
      resolution: { type: "enum", values: ["1K", "2K", "4K"] },
      aspect_ratio: {
        type: "enum",
        values: [
          "1:1",
          "1:2",
          "2:1",
          "2:3",
          "3:2",
          "3:4",
          "4:3",
          "4:5",
          "5:4",
          "9:16",
          "16:9",
          "9:19.5",
          "19.5:9",
          "9:20",
          "20:9",
          "9:21",
          "21:9",
          "auto",
        ],
      },
      n: { type: "range", min: 1, max: 10 },
      input_references: { type: "range", min: 0, max: 14 },
      seed: { type: "boolean" },
    },
  },
  "black-forest-labs/flux.2-pro": {
    id: "black-forest-labs/flux.2-pro",
    acceptsText: true,
    supportedParameters: {
      aspect_ratio: {
        type: "enum",
        values: ["1:1", "4:3", "3:4", "4:5", "3:2", "2:3", "16:9", "9:16", "21:9", "auto"],
      },
      output_format: { type: "enum", values: ["png", "jpeg"] },
      n: { type: "range", min: 1, max: 1 },
      input_references: { type: "range", min: 0, max: 8 },
      seed: { type: "boolean" },
    },
  },
  "recraft/recraft-v4.1": {
    id: "recraft/recraft-v4.1",
    acceptsText: true,
    supportedParameters: defaultRecraftRasterParams,
  },
  "google/gemini-3-pro-image": {
    id: "google/gemini-3-pro-image",
    acceptsText: true,
    supportedParameters: {
      resolution: { type: "enum", values: ["1K", "2K", "4K"] },
      aspect_ratio: {
        type: "enum",
        values: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"],
      },
      n: { type: "range", min: 1, max: 1 },
      input_references: { type: "range", min: 0, max: 14 },
    },
  },
  "recraft/recraft-v4.1-vector": {
    id: "recraft/recraft-v4.1-vector",
    acceptsText: true,
    supportedParameters: defaultRecraftVectorParams,
  },
  "recraft/recraft-v4.1-pro-vector": {
    id: "recraft/recraft-v4.1-pro-vector",
    acceptsText: true,
    supportedParameters: defaultRecraftVectorParams,
  },
  "recraft/remove-background": {
    id: "recraft/remove-background",
    acceptsText: false,
    supportedParameters: {
      n: { type: "range", min: 1, max: 1 },
      input_references: { type: "range", min: 1, max: 1, min_edge: 256 },
    },
  },
} satisfies Record<string, ModelCapabilities>;

const defaultCapabilitiesMap: ReadonlyMap<string, ModelCapabilities> = new Map(
  Object.entries(defaultModelCapabilities),
);

/** Four-model default comparison pack. */
const defaultPackModelIds = [
  "openai/gpt-image-2.6-flare",
  "google/gemini-nano-banana-3",
  "x-ai/grok-imagine-image-2.0",
  "bytedance-seed/seedream-4.5",
] as const;

export const removeBackgroundModelId = "recraft/remove-background";

export type AiSingleModelChoice = {
  readonly key: string;
  readonly kind: "image" | "gif" | "svg";
  readonly label: string;
  readonly hint: string;
  readonly modelId: string;
  readonly outputFormat?: AiOutputFormat;
};

export type AiModelChoice =
  | {
      readonly key: "pack";
      readonly kind: "pack";
      readonly label: string;
      readonly hint: string;
      readonly modelIds: readonly string[];
    }
  | AiSingleModelChoice;

/** Curated image choices shown in the Create image bar (4-model pack is default). */
export const curatedImageChoices: readonly AiModelChoice[] = [
  {
    key: "pack",
    kind: "pack",
    label: "4-Model Pack",
    hint: "Run Flare, Nano Banana 3, Grok Imagine, and Seedream 4.5 together",
    modelIds: defaultPackModelIds,
  },
  {
    key: "openai/gpt-image-2.6-flare",
    kind: "image",
    label: "GPT Image 2.6 Flare",
    hint: "Fast everyday generation and reference editing",
    modelId: "openai/gpt-image-2.6-flare",
  },
  {
    key: "openai/gpt-image-2.6-sunburst",
    kind: "image",
    label: "GPT Image 2.6 Sunburst",
    hint: "Highest detail for dense scenes and typography",
    modelId: "openai/gpt-image-2.6-sunburst",
  },
  {
    key: "openai/gpt-image-2.6-flare:gif",
    kind: "gif",
    label: "GPT Image 2.6 GIF",
    hint: "Short looping animation from a prompt or reference",
    modelId: "openai/gpt-image-2.6-flare",
    outputFormat: "gif",
  },
  {
    key: "google/gemini-nano-banana-3",
    kind: "image",
    label: "Nano Banana 3",
    hint: "Strong multimodal prompt and reference fidelity",
    modelId: "google/gemini-nano-banana-3",
  },
  {
    key: "x-ai/grok-imagine-image-2.0",
    kind: "image",
    label: "Grok Imagine 2.0",
    hint: "Expressive lighting and bold compositions",
    modelId: "x-ai/grok-imagine-image-2.0",
  },
  {
    key: "bytedance-seed/seedream-4.5",
    kind: "image",
    label: "Seedream 4.5",
    hint: "Consistent subjects and photorealistic framing",
    modelId: "bytedance-seed/seedream-4.5",
  },
  {
    key: "black-forest-labs/flux.2-pro",
    kind: "image",
    label: "FLUX.2 Pro",
    hint: "Crisp textures and stable studio lighting",
    modelId: "black-forest-labs/flux.2-pro",
  },
  {
    key: "recraft/recraft-v4.1",
    kind: "image",
    label: "Recraft V4.1",
    hint: "Design-ready illustrations and graphic scenes",
    modelId: "recraft/recraft-v4.1",
  },
  {
    key: "google/gemini-3-pro-image",
    kind: "image",
    label: "Nano Banana Pro",
    hint: "Multimodal reasoning for complex visual layouts",
    modelId: "google/gemini-3-pro-image",
  },
];

/** Curated SVG choices shown in the Create SVG bar. */
export const curatedSvgChoices: readonly AiSingleModelChoice[] = [
  {
    key: "recraft/recraft-v4.1-vector",
    kind: "svg",
    label: "Recraft V4.1 Vector",
    hint: "Clean editable SVG illustrations and icons",
    modelId: "recraft/recraft-v4.1-vector",
    outputFormat: "svg",
  },
  {
    key: "recraft/recraft-v4.1-pro-vector",
    kind: "svg",
    label: "Recraft V4.1 Pro Vector",
    hint: "Higher-detail vector artwork and brand graphics",
    modelId: "recraft/recraft-v4.1-pro-vector",
    outputFormat: "svg",
  },
];

/** Look up a short human-readable label for an underlying model ID. */
export function modelDisplayName(modelId: string): string {
  for (const choice of curatedImageChoices) {
    if (choice.kind === "image" && choice.modelId === modelId) return choice.label;
  }

  for (const choice of curatedSvgChoices) {
    if (choice.modelId === modelId) return choice.label;
  }

  if (modelId === removeBackgroundModelId) return "Recraft Remove Background";

  return modelId;
}

/** Per-model catalog status returned by `GET /api/ai/models`. */
const CatalogModelEntry = Schema.Struct({
  id: Schema.NonEmptyString,
  available: Schema.Boolean,
  acceptsText: Schema.Boolean,
  supportedParameters: SupportedParameters,
});

type CatalogModelEntry = typeof CatalogModelEntry.Type;

export const AiCatalogStatus = Schema.Struct({
  reachable: Schema.Boolean,
  models: Schema.Array(CatalogModelEntry),
});

export type AiCatalogStatus = typeof AiCatalogStatus.Type;

/** Reconcile curated models against a live OpenRouter catalog (or fall back when unreachable). */
export function resolveCuratedCatalog(
  liveModels: readonly OpenRouterCatalogModel[] | null,
): AiCatalogStatus {
  if (liveModels === null) {
    return {
      reachable: false,
      models: Object.values(defaultModelCapabilities).map((caps) => ({
        id: caps.id,
        available: true,
        acceptsText: caps.acceptsText,
        supportedParameters: caps.supportedParameters,
      })),
    };
  }

  const byId = new Map<string, OpenRouterCatalogModel>();

  for (const entry of liveModels) byId.set(entry.id, entry);

  const models: CatalogModelEntry[] = [];

  for (const caps of Object.values(defaultModelCapabilities)) {
    const live = byId.get(caps.id);

    if (live === undefined) {
      models.push({
        id: caps.id,
        available: false,
        acceptsText: caps.acceptsText,
        supportedParameters: caps.supportedParameters,
      });
    } else {
      const inputs = live.architecture?.input_modalities;
      const acceptsText = inputs !== undefined ? inputs.includes("text") : caps.acceptsText;

      models.push({
        id: caps.id,
        available: true,
        acceptsText,
        supportedParameters: live.supported_parameters ?? caps.supportedParameters,
      });
    }
  }

  return { reachable: true, models };
}

/** Extract capabilities for any OpenRouter model ID from a resolved catalog or live list. */
export function capabilitiesForModel(
  modelId: string,
  catalog: AiCatalogStatus | null,
  extraLiveModels?: ReadonlyMap<string, OpenRouterCatalogModel>,
): ModelCapabilities | undefined {
  const fromCatalog = catalog?.models.find((entry) => entry.id === modelId);

  if (fromCatalog !== undefined) {
    return {
      id: fromCatalog.id,
      acceptsText: fromCatalog.acceptsText,
      supportedParameters: fromCatalog.supportedParameters,
    };
  }

  const extra = extraLiveModels?.get(modelId);

  if (extra !== undefined) {
    const inputs = extra.architecture?.input_modalities;

    return {
      id: extra.id,
      acceptsText: inputs !== undefined ? inputs.includes("text") : true,
      supportedParameters: extra.supported_parameters ?? {},
    };
  }

  return defaultCapabilitiesMap.get(modelId);
}

/** Input to `buildOpenRouterImageRequest` before capability filtering. */
export type OpenRouterRequestInput = {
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

type OpenRouterImagePayload = {
  readonly model: string;
  readonly response_format: "b64_json";
  readonly prompt?: string;
  readonly aspect_ratio?: string;
  readonly output_format?: AiOutputFormat;
  readonly quality?: AiQuality;
  readonly resolution?: AiResolution;
  readonly background?: AiBackground;
  readonly seed?: number;
  readonly frame_count?: number;
  readonly frame_duration_ms?: number;
  readonly input_references?: readonly {
    readonly type: "image_url";
    readonly image_url: { readonly url: string };
  }[];
};

export type BuildRequestResult =
  | { readonly ok: true; readonly payload: OpenRouterImagePayload }
  | { readonly ok: false; readonly reason: string };

function supportsEnum(params: SupportedParameters, key: string, value: string): boolean {
  const descriptor = params[key];

  return descriptor?.type === "enum" && descriptor.values.includes(value);
}

/**
 * Construct an OpenRouter `POST /api/v1/images` body containing only parameters supported
 * by the target model, always requesting inline `b64_json` rather than signed URLs.
 */
export function buildOpenRouterImageRequest(
  input: OpenRouterRequestInput,
  capabilities: ModelCapabilities,
): BuildRequestResult {
  const params = capabilities.supportedParameters;

  const refsInput = input.inputReferences ?? [];
  const refDescriptor = params.input_references;
  let promptValue: string | undefined;

  if (capabilities.acceptsText) {
    const trimmed = input.prompt?.trim() ?? "";

    if (trimmed.length === 0) {
      return { ok: false, reason: "Enter a prompt before generating." };
    }

    promptValue = trimmed;
  }

  let outputFormatValue: AiOutputFormat | undefined;

  if (input.outputFormat !== undefined) {
    if (supportsEnum(params, "output_format", input.outputFormat)) {
      outputFormatValue = input.outputFormat;
    } else if (input.outputFormat === "gif" || input.outputFormat === "svg") {
      return {
        ok: false,
        reason: `This model does not support ${input.outputFormat.toUpperCase()} output.`,
      };
    }
  }

  let inputReferencesValue: OpenRouterImagePayload["input_references"];

  if (refDescriptor?.type === "range") {
    const minRefs = Math.max(0, Math.floor(refDescriptor.min));
    const maxRefs = Math.max(0, Math.floor(refDescriptor.max));

    if (refsInput.length < minRefs) {
      return {
        ok: false,
        reason: "Select an image layer first for this model.",
      };
    }

    if (maxRefs > 0 && refsInput.length > 0) {
      inputReferencesValue = refsInput.slice(0, maxRefs).map((url) => ({
        type: "image_url" as const,
        image_url: { url },
      }));
    }
  }

  const aspectRatioValue =
    input.aspectRatio !== undefined && supportsEnum(params, "aspect_ratio", input.aspectRatio)
      ? input.aspectRatio
      : undefined;

  const frameCountValue =
    outputFormatValue === "gif" &&
    input.frameCount !== undefined &&
    Number.isInteger(input.frameCount) &&
    input.frameCount >= 2 &&
    input.frameCount <= 64
      ? input.frameCount
      : undefined;

  const frameDurationMsValue =
    outputFormatValue === "gif" &&
    input.frameDurationMs !== undefined &&
    Number.isInteger(input.frameDurationMs) &&
    input.frameDurationMs >= 20 &&
    input.frameDurationMs <= 2000
      ? input.frameDurationMs
      : undefined;

  const qualityValue =
    input.quality !== undefined && supportsEnum(params, "quality", input.quality)
      ? input.quality
      : undefined;

  const resolutionValue =
    input.resolution !== undefined && supportsEnum(params, "resolution", input.resolution)
      ? input.resolution
      : undefined;

  const backgroundValue =
    input.background !== undefined && supportsEnum(params, "background", input.background)
      ? input.background
      : undefined;

  const seedValue =
    input.seed !== undefined &&
    Number.isInteger(input.seed) &&
    input.seed >= 0 &&
    params.seed?.type === "boolean"
      ? input.seed
      : undefined;

  const payload: OpenRouterImagePayload = {
    model: input.model,
    response_format: "b64_json",
    ...(promptValue !== undefined && { prompt: promptValue }),
    ...(aspectRatioValue !== undefined && { aspect_ratio: aspectRatioValue }),
    ...(outputFormatValue !== undefined && { output_format: outputFormatValue }),
    ...(frameCountValue !== undefined && { frame_count: frameCountValue }),
    ...(frameDurationMsValue !== undefined && { frame_duration_ms: frameDurationMsValue }),
    ...(qualityValue !== undefined && { quality: qualityValue }),
    ...(resolutionValue !== undefined && { resolution: resolutionValue }),
    ...(backgroundValue !== undefined && { background: backgroundValue }),
    ...(seedValue !== undefined && { seed: seedValue }),
    ...(inputReferencesValue !== undefined && { input_references: inputReferencesValue }),
  };

  return { ok: true, payload };
}

/** Normalized host/provider error codes surfaced to the editor UI without upstream raw text. */
export const AiProviderErrorCode = Schema.Literals([
  "NoKey",
  "Unauthorized",
  "PaymentRequired",
  "InFlightBudget",
  "Forbidden",
  "BadRequest",
  "NotFound",
  "PayloadTooLarge",
  "RateLimited",
  "Timeout",
  "Overloaded",
  "ServerError",
  "MalformedResponse",
  "Cancelled",
  "Unavailable",
]);

export type AiProviderErrorCode = typeof AiProviderErrorCode.Type;

export type MappedProviderError = {
  readonly code: AiProviderErrorCode;
  readonly status: number;
  readonly message: string;
};

/**
 * Map an HTTP status code (and safe allowlisted OpenRouter `limit_source` tag) to a short,
 * plain user message. Never echoes raw upstream error bodies or headers.
 */
export function mapProviderHttpError(status: number, limitSource?: string): MappedProviderError {
  if (status === 401) {
    return {
      code: "Unauthorized",
      status: 401,
      message: "Invalid or expired OpenRouter API key. Update your key in AI settings.",
    };
  }

  if (status === 402) {
    if (limitSource === "openrouter_in_flight_budget") {
      return {
        code: "InFlightBudget",
        status: 402,
        message: "OpenRouter in-flight spending limit reached. Wait a moment and try again.",
      };
    }

    return {
      code: "PaymentRequired",
      status: 402,
      message: "Insufficient OpenRouter credits to complete this generation.",
    };
  }

  if (status === 403) {
    return {
      code: "Forbidden",
      status: 403,
      message:
        limitSource === "openrouter_key_limit"
          ? "This OpenRouter API key has reached its spending limit."
          : "This OpenRouter API key does not have permission for that request.",
    };
  }

  if (status === 400) {
    return {
      code: "BadRequest",
      status: 400,
      message: "The model rejected the request parameters.",
    };
  }

  if (status === 404) {
    return {
      code: "NotFound",
      status: 404,
      message: "That model is currently unavailable on OpenRouter.",
    };
  }

  if (status === 413) {
    return {
      code: "PayloadTooLarge",
      status: 413,
      message: "The reference artwork is too large for the provider.",
    };
  }

  if (status === 429) {
    return {
      code: "RateLimited",
      status: 429,
      message: "OpenRouter rate limit reached. Wait a moment and try again.",
    };
  }

  if (status === 524) {
    return {
      code: "Timeout",
      status: 504,
      message: "The provider timed out before finishing the image.",
    };
  }

  if (status === 529) {
    return {
      code: "Overloaded",
      status: 503,
      message: "The model provider is temporarily overloaded. Try again shortly.",
    };
  }

  if (status >= 500 && status <= 599) {
    return {
      code: "ServerError",
      status: 502,
      message: "The model provider returned a server error.",
    };
  }

  return {
    code: "MalformedResponse",
    status: 502,
    message: "The provider returned an unexpected response.",
  };
}

const SafeErrorMetadata = Schema.Struct({
  error: Schema.optionalKey(
    Schema.Struct({
      metadata: Schema.optionalKey(
        Schema.Struct({
          limit_source: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
});

const decodeSafeErrorMetadata = Schema.decodeUnknownOption(
  Schema.fromJsonString(SafeErrorMetadata),
);

const allowedLimitSources = new Set([
  "openrouter_in_flight_budget",
  "openrouter_credits",
  "openrouter_key_limit",
]);

/** Extract only allowlisted `limit_source` tags from an error body; discard all freeform text. */
export function extractSafeLimitSource(rawBody: string): string | undefined {
  const parsed = decodeSafeErrorMetadata(rawBody);

  if (Option.isNone(parsed)) return undefined;
  const source = parsed.value.error?.metadata?.limit_source;

  return source !== undefined && allowedLimitSources.has(source) ? source : undefined;
}

/** Maximum decoded raster bytes accepted from a live provider (16 MiB). */
const maxAiRasterBytes = 16 * 1024 * 1024;

/** Maximum decoded SVG bytes accepted from a live provider (2 MiB). */
const maxAiSvgBytes = 2 * 1024 * 1024;

/** Maximum single image edge in pixels accepted from a live provider. */
const maxAiImageDimension = 8192;

/** Maximum total pixel count accepted from a live provider (32 MP). */
const maxAiImagePixels = 32 * 1024 * 1024;

export type VerifiedImageBytes =
  | {
      readonly kind: "raster";
      readonly mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: "svg";
      readonly mediaType: "image/svg+xml";
      readonly svg: string;
    };

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) >>> 0) +
    ((bytes[offset + 1] ?? 0) << 16) +
    ((bytes[offset + 2] ?? 0) << 8) +
    (bytes[offset + 3] ?? 0)
  );
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24) return undefined;

  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52)
    return undefined;

  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);

  return width > 0 && height > 0 ? { width, height } : undefined;
}

function parseGifDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 10) return undefined;
  const width = readUint16LE(bytes, 6);
  const height = readUint16LE(bytes, 8);

  return width > 0 && height > 0 ? { width, height } : undefined;
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  let offset = 2;

  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) return undefined;

    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;

    if (offset >= bytes.length) return undefined;
    const marker = bytes[offset] ?? 0;
    offset += 1;

    // Standalone markers without length field
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7))
      continue;

    if (offset + 1 >= bytes.length) return undefined;
    const segmentLength = readUint16BE(bytes, offset);

    if (segmentLength < 2 || offset + segmentLength > bytes.length) return undefined;

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof) {
      if (segmentLength < 7) return undefined;
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);

      return width > 0 && height > 0 ? { width, height } : undefined;
    }

    offset += segmentLength;
  }

  return undefined;
}

function parseWebpDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 30) return undefined;
  const tag = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);

  if (tag === "VP8X") {
    const width = 1 + ((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16));
    const height = 1 + ((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16));

    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  if (tag === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    const width = readUint16LE(bytes, 26) & 0x3fff;
    const height = readUint16LE(bytes, 28) & 0x3fff;

    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  if (tag === "VP8L" && bytes[20] === 0x2f) {
    const b0 = bytes[21] ?? 0;
    const b1 = bytes[22] ?? 0;
    const b2 = bytes[23] ?? 0;
    const b3 = bytes[24] ?? 0;
    const width = 1 + (b0 | ((b1 & 0x3f) << 8));
    const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));

    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  return undefined;
}

function isSvgText(text: string): boolean {
  if (text.includes("\0")) return false;
  let markup = text.trimStart().replace(/^<\?xml\b[^>]*>\s*/i, "");

  while (markup.startsWith("<!--")) {
    const end = markup.indexOf("-->", 4);

    if (end < 0) return false;
    markup = markup.slice(end + 3).trimStart();
  }

  return /^<svg(?:\s|\/?>)/i.test(markup);
}

/**
 * Verify provider image bytes by magic number, enforce size and pixel bounds, and extract
 * true intrinsic dimensions from the binary header.
 */
export function verifyProviderImageBytes(
  bytes: Uint8Array,
  expectedKind: "raster" | "gif" | "svg",
): VerifiedImageBytes | undefined {
  if (bytes.byteLength === 0) return undefined;

  if (expectedKind === "svg") {
    if (bytes.byteLength > maxAiSvgBytes) return undefined;

    let text: string;

    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return undefined;
    }

    if (!isSvgText(text)) return undefined;

    return { kind: "svg", mediaType: "image/svg+xml", svg: text };
  }

  if (bytes.byteLength > maxAiRasterBytes) return undefined;

  let mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif" | undefined;
  let dims: { width: number; height: number } | undefined;

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    mediaType = "image/png";
    dims = parsePngDimensions(bytes);
  } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mediaType = "image/jpeg";
    dims = parseJpegDimensions(bytes);
  } else if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    mediaType = "image/gif";
    dims = parseGifDimensions(bytes);
  } else if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    mediaType = "image/webp";
    dims = parseWebpDimensions(bytes);
  }

  if (mediaType === undefined || dims === undefined) return undefined;

  if (expectedKind === "gif" && mediaType !== "image/gif") return undefined;

  if (
    dims.width < 1 ||
    dims.height < 1 ||
    dims.width > maxAiImageDimension ||
    dims.height > maxAiImageDimension ||
    dims.width * dims.height > maxAiImagePixels
  ) {
    return undefined;
  }

  return { kind: "raster", mediaType, width: dims.width, height: dims.height };
}

/** Compute a clean default canvas placement box matching an aspect ratio (used for placeholders). */
export function aspectRatioBox(ratio: AiAspectRatio, base = 512): AspectBox {
  const [rawW, rawH] = ratio.split(":");
  const w = Number(rawW);
  const h = Number(rawH);

  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { width: base, height: base };
  }

  if (w >= h) {
    return { width: base, height: Math.max(16, Math.round((base * h) / w)) };
  }

  return { width: Math.max(16, Math.round((base * w) / h)), height: base };
}

/** Check whether a value is a non-empty valid `author/slug` OpenRouter model identifier. */
export function isValidModelId(value: string): boolean {
  return Predicate.isString(value) && /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i.test(value);
}
