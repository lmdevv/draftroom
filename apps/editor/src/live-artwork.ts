import { Effect, Option, Redacted, Schema } from "effect";
import { ImageFill, type LayerId } from "@draftroom/core";
import { artworkProvider, ArtworkFailure, prepareArtwork, type Preview } from "./generate-image.ts";
import {
  Connection,
  Generated,
  Failure,
  artworkPath,
  fitsArtwork,
  cutout,
  type Generation,
  type Ratio,
} from "./openrouter-protocol.ts";
import { desktopKey } from "./desktop-access.ts";
import { defaults, type Artwork } from "./artwork.ts";

/** Stable public errors shared across the host and the editor. */
export const problems = {
  invalid: "Check the prompt, model and reference image.",
  ratio: "This model does not support the chosen aspect ratio. Choose another ratio or model.",
  unavailable: "This model is unavailable. Choose another model.",
  missing: "Connect an OpenRouter key first.",
  unauthorized: "OpenRouter rejected this key. Check your settings.",
  credits: "Check your OpenRouter credit balance or spending budget.",
  denied: "Check the key’s permissions and spending limit.",
  unrouted:
    "Your OpenRouter account allows no provider for this model. Choose another model, or check your OpenRouter privacy settings.",
  large: "The image is too large. Try a smaller image.",
  limited: "Too many requests. Wait before submitting again.",
  busy: "The provider is busy. Try again later.",
  timeout: "The request timed out. Check OpenRouter activity before resubmitting.",
  provider: "The image provider is unavailable. Try again later.",
  malformed: "The provider returned an unreadable image.",
  storage: "Could not access the saved key. Check your desktop keyring.",
  offline: "Start Draftroom desktop or the local development server to connect.",
} as const;

function failure(code: keyof typeof problems) {
  return new ArtworkFailure({ reason: problems[code], code });
}

const submit = Effect.fn("artwork.submit")(function* (body: string) {
  if (
    (!import.meta.env.DEV && desktopKey === undefined) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
  )
    return yield* failure("offline");

  const result = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(artworkPath, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          // The desktop host refuses callers that do not know its session credential.
          ...(desktopKey && { Authorization: "Bearer " + Redacted.value(desktopKey) }),
        },
        body,
        signal,
        redirect: "error",
        mode: "same-origin",
        cache: "no-store",
      });

      return { ok: response.ok, text: await response.text() };
    },
    catch: () => failure("offline"),
  });

  if (!result.ok) {
    const parsed = Schema.decodeOption(Schema.fromJsonString(Failure))(result.text);

    return yield* failure(Option.isSome(parsed) ? parsed.value.error : "offline");
  }

  return result.text;
});

/** The only credential handoff. The returned state contains no key material. */
export const connection = Effect.fn("artwork.connection")(function* (
  action: "status" | "remove" | Redacted.Redacted,
): Effect.fn.Return<Connection, ArtworkFailure> {
  const payload = Redacted.isRedacted(action)
    ? { action: "connect", key: Redacted.value(action) }
    : { action };

  const text = yield* submit(JSON.stringify(payload));

  return yield* Schema.decodeEffect(Schema.fromJsonString(Connection))(text).pipe(
    Effect.mapError(() => failure("offline")),
  );
});

const liveSource = Effect.fn("artwork.liveSource")(function* (request: Generation) {
  const raw = yield* submit(JSON.stringify({ action: "generate", request }));

  const { source } = yield* Schema.decodeEffect(Schema.fromJsonString(Generated))(raw).pipe(
    Effect.mapError(() => failure("malformed")),
  );

  if (request.format === "svg") return source;

  if (!Schema.is(ImageFill.fields.src)(source)) return yield* failure("malformed");

  const image = yield* Effect.tryPromise({
    try: async () => {
      const element = new Image();
      element.src = source;
      await element.decode();

      return element;
    },
    catch: () => failure("malformed"),
  });

  if (!fitsArtwork(image.naturalWidth, image.naturalHeight)) return yield* failure("large");

  return yield* Schema.decodeEffect(ImageFill)({
    kind: "image",
    src: source,
    width: image.naturalWidth,
    height: image.naturalHeight,
    fit: "cover",
  }).pipe(Effect.mapError(() => failure("malformed")));
});

type LiveInput = {
  readonly model: Generation["model"];
  /** Leave undefined to accept the model's own shape. */
  readonly ratio?: Ratio | undefined;
  readonly reference?: { readonly url: string; readonly text: string } | undefined;
};

/** Validate settings before charging. Use the same native layer import path as offline previews. */
export function liveArtwork(
  input: Artwork,
  options: LiveInput,
  fresh: () => LayerId,
): Effect.Effect<Preview, ArtworkFailure> {
  const { model, ratio, reference } = options;
  const text = reference?.text ?? "";
  const prompt = input.prompt.trim() + (text === "" ? "" : "\n\nSelected text\n" + text);

  if (prompt.length > 4096)
    return Effect.fail(new ArtworkFailure({ reason: "Select less text for the reference." }));

  const request: Generation = {
    model,
    ...(ratio !== undefined && { ratio }),
    prompt: model === cutout ? "" : prompt,
    format: input.format,
    ...(reference !== undefined && { reference: reference.url }),
  };

  return prepareArtwork(input, fresh).pipe(
    Effect.provideService(artworkProvider, { generate: () => liveSource(request) }),
  );
}

/** Hold a pack until every call settles, keeping each failure beside its model. */
export const liveBatch = Effect.fn("artwork.batch")(function* (
  models: readonly Generation["model"][],
  settings: Pick<Artwork, "prompt" | "format">,
  options: Omit<LiveInput, "model">,
  fresh: () => LayerId,
) {
  const results = yield* Effect.forEach(
    models,
    (model) =>
      liveArtwork({ ...defaults, ...settings }, { ...options, model }, fresh).pipe(
        Effect.match({
          onFailure: ({ reason }) => ({ model, reason }),
          onSuccess: (preview) => ({ model, preview }),
        }),
      ),
    { concurrency: 4 },
  );

  return {
    previews: results.flatMap((result) => ("preview" in result ? [result.preview] : [])),
    failures: results.flatMap((result) => ("reason" in result ? [result] : [])),
  };
});
