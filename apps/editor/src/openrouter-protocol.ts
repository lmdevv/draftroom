import { Schema } from "effect";

/** Only this same-origin route accepts artwork or credentials from the editor. */
export const artworkPath = "/api/artwork";

/** A pack is four independent, billable requests. */
export const imagePack = [
  "openai/gpt-image-2.6-flare",
  "google/gemini-nano-banana-3",
  "x-ai/grok-imagine-image-2.0",
  "bytedance-seed/seedream-4.5",
] as const;

/** Image-only tool that requires exactly one reference. */
export const cutout = "recraft/remove-background";

/** The host also checks this allowlist for requests from MCP. */
export const Model = Schema.Literals([
  ...imagePack,
  "openai/gpt-image-2.6-sunburst",
  "black-forest-labs/flux.2-pro",
  "recraft/recraft-v4.1",
  "google/gemini-3-pro-image",
  "recraft/recraft-v4.1-vector",
  "recraft/recraft-v4.1-pro-vector",
  cutout,
]);

/** A curated OpenRouter image model slug. */
export type Model = typeof Model.Type;

/** Common ratios across the curated image and vector models. */
export const Ratio = Schema.Literals(["1:1", "3:2", "4:3", "16:9", "2:3", "3:4", "9:16"]);

/** One of the offered image shapes, as width to height. */
export type Ratio = typeof Ratio.Type;

/** The reference is a flattened PNG. The server never fetches remote URLs. */
export const Generation = Schema.Struct({
  model: Model,
  format: Schema.Literals(["png", "gif", "svg"]),
  /** Omit to accept the model's own shape. The host refuses a ratio that the model lacks. */
  ratio: Schema.optionalKey(Ratio),
  prompt: Schema.String.check(Schema.isMaxLength(4096)),
  reference: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/)),
  ),
});

/** One model call, after rendering any selected artwork. */
export type Generation = typeof Generation.Type;

/** Return only availability, supported shapes and retention, never the credential. */
export const Connection = Schema.Struct({
  storage: Schema.Literals(["none", "session", "encrypted", "environment"]),
  available: Schema.Array(Model),
  /** Supported ratios by model ID. */
  ratios: Schema.Record(Schema.String, Schema.Array(Ratio)),
  gif: Schema.Boolean,
});

/** Safe for transient UI state. */
export type Connection = typeof Connection.Type;

/** Only allowlisted codes can reach the UI, even from a misconfigured host. */
export const Failure = Schema.Struct({
  error: Schema.Literals([
    "invalid",
    "ratio",
    "unavailable",
    "missing",
    "unauthorized",
    "credits",
    "denied",
    "unrouted",
    "large",
    "limited",
    "busy",
    "timeout",
    "provider",
    "malformed",
    "storage",
    "offline",
  ]),
});

/** Successful generation returns either SVG markup or an embedded raster. */
export const Generated = Schema.Struct({ source: Schema.NonEmptyString });

/** Check format compatibility before a billable request. */
export function supportsFormat(model: Model, format: Generation["format"]): boolean {
  if (format === "gif") return model === imagePack[0];

  return model.endsWith("-vector") === (format === "svg");
}

/** Limit intrinsic surfaces before decoding and again after browser layout. */
export function fitsArtwork(width: number, height: number): boolean {
  return width > 0 && height > 0 && width <= 16384 && height <= 16384 && width * height <= 16777216;
}

/** The ratios that every available model of a choice supports, so none is billed for another shape. */
export function sharedRatios(
  { available, ratios }: Connection,
  models: readonly Model[],
): readonly Ratio[] {
  const billed = models.filter((model) => available.includes(model));

  return Ratio.literals.filter((ratio) =>
    billed.every((model) => ratios[model]?.includes(ratio) === true),
  );
}
