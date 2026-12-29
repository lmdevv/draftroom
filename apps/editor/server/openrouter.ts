import type { IncomingMessage, ServerResponse } from "node:http";
import { Config, ConfigProvider, Effect, Option, Redacted, Semaphore, Schema } from "effect";
import type { Plugin } from "vite";
import {
  artworkPath,
  cutout,
  Failure,
  Generation,
  imagePack,
  Model,
  Ratio,
  supportsFormat,
  type Connection,
  type Generated,
} from "../src/openrouter-protocol.ts";
import { artworkSource, referenceSize } from "./artwork-bytes.ts";

type Secret = Redacted.Redacted;

/** Only the desktop host supplies encrypted persistence. */
export interface ArtworkKeyStore {
  readonly read: () => Promise<Secret | undefined>;
  readonly write: (key: Secret) => Promise<"session" | "encrypted">;
  readonly remove: () => Promise<void>;
}

type Options = {
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly store?: ArtworkKeyStore;
};

const Key = Schema.RedactedFromValue(Schema.String.check(Schema.isPattern(/^[!-~]{1,1024}$/)), {
  disallowEncode: true,
});

const decode = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ action: Schema.Literal("status") }),
      Schema.Struct({ action: Schema.Literal("connect"), key: Key }),
      Schema.Struct({ action: Schema.Literal("remove") }),
      Schema.Struct({ action: Schema.Literal("generate"), request: Generation }),
    ]),
  ),
  { onExcessProperty: "error" },
);

const choices = Schema.Struct({ values: Schema.Array(Schema.String) });

const limits = Schema.Struct({
  max: Schema.Finite,
  min_edge: Schema.optionalKey(Schema.Finite),
  max_edge: Schema.optionalKey(Schema.Finite),
  max_pixels: Schema.optionalKey(Schema.Finite),
});

const parameters = Schema.Struct({
  aspect_ratio: Schema.optionalKey(choices),
  output_format: Schema.optionalKey(choices),
  input_references: Schema.optionalKey(limits),
});

const catalogSchema = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String, supported_parameters: Schema.Unknown })),
});

const resultSchema = Schema.Struct({
  data: Schema.Tuple([
    Schema.Struct({
      b64_json: Schema.NonEmptyString,
      media_type: Schema.optionalKey(Schema.String),
    }),
  ]),
});

type Catalog = ReadonlyMap<string, typeof parameters.Type>;

type Code = typeof Failure.Type.error;

class ProviderFailure extends Schema.TaggedError<
  ProviderFailure,
  { readonly brand: unique symbol }
>()("ProviderFailure", { code: Failure.fields.error }) {}

function problem(code: Code) {
  return new ProviderFailure({ code });
}

function errorStatus(code: Code) {
  if (code === "large") return 413;

  return code === "invalid" || code === "ratio" ? 400 : 502;
}

function classify(status: number): Code {
  switch (status) {
    case 401:
      return "unauthorized";
    case 402:
      return "credits";
    case 403:
      return "denied";
    // The account's privacy or provider settings can exclude every provider of a listed model.
    case 404:
      return "unrouted";
    case 413:
      return "large";
    case 429:
      return "limited";
    case 408:
    case 504:
    case 524:
      return "timeout";
    case 529:
      return "busy";
    default:
      return status >= 500 || status < 400 ? "provider" : "invalid";
  }
}

// Fetch is the native transport in both Vite and Electron. Stop while streaming,
// before parsing JSON, including for chunked or compressed provider responses.
const upstream = Effect.fn("artwork.request")(function* (
  url: string,
  timeout: number,
  auth?: { key: Secret; body: string },
) {
  return yield* Effect.tryPromise({
    try: async (signal) => {
      const deadline = AbortSignal.timeout(timeout);
      const limit = auth ? 15 * 1024 * 1024 : 2 * 1024 * 1024;

      const response = await fetch(url, {
        method: auth ? "POST" : "GET",
        headers: auth
          ? {
              "Content-Type": "application/json",
              Authorization: "Bearer " + Redacted.value(auth.key),
            }
          : {},
        body: auth?.body ?? null,
        redirect: "manual",
        signal: AbortSignal.any([deadline, signal]),
      });

      const stream = response.body;

      if (!response.ok || Number(response.headers.get("content-length")) > limit) {
        await stream?.cancel();
        throw problem(response.ok ? "large" : classify(response.status));
      }

      if (!stream) throw problem("malformed");
      const reader = stream.getReader();
      const parts: Uint8Array[] = [];
      let size = 0;

      async function readChunk(): Promise<string> {
        const chunk = await reader.read();

        if (chunk.done) return Buffer.concat(parts, size).toString("utf8");
        size += chunk.value.byteLength;

        if (size > limit) {
          await reader.cancel();
          throw problem("large");
        }

        parts.push(chunk.value);

        return readChunk();
      }

      return readChunk();
    },
    catch: (error) =>
      error instanceof ProviderFailure
        ? error
        : problem(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "provider"),
  });
});

const modelList = Effect.fn("artwork.models")(function* (
  base: string,
): Effect.fn.Return<Catalog, ProviderFailure> {
  const raw = yield* upstream(base + "/images/models", 5000);

  const catalog = yield* Schema.decodeEffect(Schema.fromJsonString(catalogSchema))(raw).pipe(
    Effect.mapError(() => problem("malformed")),
  );

  const list = new Map<string, typeof parameters.Type>();

  for (const model of catalog.data) {
    if (!Schema.is(Model)(model.id)) continue;
    const supported = Schema.decodeUnknownOption(parameters)(model.supported_parameters);

    if (Option.isSome(supported)) list.set(model.id, supported.value);
  }

  return list;
});

// Keep the documented subset available during a public catalog outage.
const fallback: Catalog = new Map(
  Model.literals.map((model) => [
    model,
    {
      aspect_ratio: { values: Ratio.literals },
      output_format: {
        values: model === imagePack[0] ? ["gif"] : model.endsWith("-vector") ? ["svg"] : [],
      },
      input_references: { max: 1, min_edge: model.startsWith("recraft/") ? 256 : 1 },
    },
  ]),
);

function available(list: Catalog, model: Model, format: Generation["format"]) {
  const supported = list.get(model);

  if (!supported || !supportsFormat(model, format)) return false;

  if (model === cutout) return (supported.input_references?.max ?? 0) >= 1;

  return format === "png" || supported.output_format?.values.includes(format) === true;
}

function supportedRatios(list: Catalog, model: Model) {
  const values = list.get(model)?.aspect_ratio?.values;

  return Ratio.literals.filter((ratio) => values?.includes(ratio) === true);
}

const generate = Effect.fn("artwork.generate")(function* (
  request: Generation,
  list: Catalog,
  key: Secret,
  base: string,
  timeout: number,
) {
  const { model, format, prompt, reference, ratio } = request;
  const supported = list.get(model);

  if (!supported || !available(list, model, format)) return yield* problem("unavailable");

  if (model === cutout ? reference === undefined || prompt !== "" : prompt.trim() === "")
    return yield* problem("invalid");

  const aspect = model === cutout ? undefined : ratio;

  // Leaving the ratio out would bill the user for a shape they did not ask for.
  if (aspect !== undefined && !supportedRatios(list, model).includes(aspect))
    return yield* problem("ratio");

  if (reference !== undefined) {
    const size = referenceSize(reference);
    const refs = supported.input_references;

    if (
      !size ||
      !refs ||
      refs.max < 1 ||
      Math.min(size.width, size.height) < (refs.min_edge ?? 1) ||
      Math.max(size.width, size.height) > (refs.max_edge ?? Infinity) ||
      size.width * size.height > (refs.max_pixels ?? Infinity)
    )
      return yield* problem("invalid");
  }

  const body = JSON.stringify({
    model,
    response_format: "b64_json",
    prompt: model === cutout ? undefined : prompt,
    aspect_ratio: aspect,
    output_format: supported.output_format?.values.includes(format) === true ? format : undefined,
    input_references:
      reference !== undefined ? [{ type: "image_url", image_url: { url: reference } }] : undefined,
  });

  const response = yield* upstream(base + "/images", timeout, { body, key });

  const result = yield* Schema.decodeEffect(Schema.fromJsonString(resultSchema))(response).pipe(
    Effect.mapError(() => problem("malformed")),
  );

  const [item] = result.data;
  const bytes = Buffer.from(item.b64_json, "base64");

  if (bytes.toString("base64") !== item.b64_json || bytes.includes(Redacted.value(key)))
    return yield* problem("malformed");
  const source = artworkSource(bytes, format, item.media_type);

  if (source === undefined) return yield* problem("malformed");

  return { source };
});

type ConnectionState =
  | { storage: "none" }
  | { storage: Exclude<Connection["storage"], "none">; key: Secret };

function credentials(store: ArtworkKeyStore | undefined) {
  const env = Effect.runSync(
    Config.option(Config.Redacted("OPENROUTER_API_KEY")).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv()),
      Effect.orDie,
    ),
  );

  let current: ConnectionState | undefined =
    Option.isSome(env) && Redacted.value(env.value).trim() !== ""
      ? { storage: "environment", key: env.value }
      : undefined;

  const access = Effect.fn("artwork.credentials")(function* (
    action: "status" | "connect" | "remove",
    key?: Secret,
  ) {
    return yield* Effect.tryPromise({
      try: async (): Promise<ConnectionState> => {
        if (action === "remove") {
          // Disconnecting an environment or session key must not delete a different saved key.
          // Before the first successful read, the saved key is the one the user wants removed.
          if (current === undefined || current.storage === "encrypted") await store?.remove();
          current = { storage: "none" };
        } else if (key) {
          const storage = (await store?.write(key)) ?? "session";
          current = { storage, key };
        } else if (!current) {
          const saved = await store?.read();
          current = saved ? { storage: "encrypted", key: saved } : { storage: "none" };
        }

        return current;
      },
      catch: () => problem("storage"),
    });
  });

  const lock = Semaphore.makeUnsafe(1);

  return (action: "status" | "connect" | "remove", key?: Secret) =>
    lock.withPermits(1)(access(action, key));
}

function readBody(req: IncomingMessage) {
  return Effect.callback<string, ProviderFailure>((resume) => {
    const parts: Buffer[] = [];
    let size = 0;

    function read(chunk: Buffer) {
      size += chunk.length;

      if (size > 15 * 1024 * 1024) resume(Effect.fail(problem("large")));
      else parts.push(chunk);
    }

    function finish() {
      resume(Effect.succeed(Buffer.concat(parts).toString("utf8")));
    }

    function fail() {
      resume(Effect.fail(problem("invalid")));
    }

    req.on("data", read).once("end", finish).once("error", fail);

    return Effect.sync(() => {
      req.off("data", read).off("end", finish).off("error", fail);
    });
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.mapError((error) => (error instanceof ProviderFailure ? error : problem("timeout"))),
  );
}

function localRequest(req: IncomingMessage) {
  const { host, origin } = req.headers;
  const site = req.headers["sec-fetch-site"];

  return (
    host !== undefined &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) &&
    (origin === "http://" + host || origin === "https://" + host) &&
    (host.endsWith(":" + String(req.socket.localPort)) ||
      (req.socket.localPort === 80 && !host.includes(":"))) &&
    (site === undefined || site === "same-origin") &&
    ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")
  );
}

/** Construct once per host. Only tests substitute a loopback provider. */
export function createArtworkHandler(
  options: Options = {},
): (req: IncomingMessage, res: ServerResponse) => void {
  const base = options.baseUrl ?? "https://openrouter.ai/api/v1";

  if (options.baseUrl !== undefined && new URL(base).hostname !== "127.0.0.1")
    throw new Error("Provider test endpoints must be on loopback.");

  const catalog = Effect.runSync(
    Effect.cachedWithTTL(
      modelList(base).pipe(Effect.catchTag("ProviderFailure", () => Effect.succeed(fallback))),
      "5 minutes",
    ),
  );

  const access = credentials(options.store);

  const handle = Effect.fn("artwork.handle")(function* (
    req: IncomingMessage,
  ): Effect.fn.Return<Connection | typeof Generated.Type, ProviderFailure> {
    const raw = yield* readBody(req);
    const parsed = decode(raw);

    if (Option.isNone(parsed)) return yield* problem("invalid");
    const body = parsed.value;

    const state = yield* access(
      body.action === "generate" ? "status" : body.action,
      body.action === "connect" ? body.key : undefined,
    );

    if (body.action === "generate") {
      if (state.storage === "none") return yield* problem("missing");

      return yield* generate(
        body.request,
        yield* catalog,
        state.key,
        base,
        options.timeoutMs ?? 120000,
      );
    }

    const list = state.storage === "none" ? fallback : yield* catalog;

    return {
      storage: state.storage,
      available: Model.literals.filter((model) =>
        available(list, model, model.endsWith("-vector") ? "svg" : "png"),
      ),
      ratios: Object.fromEntries(
        Model.literals.map((model) => [model, supportedRatios(list, model)]),
      ),
      gif: available(list, imagePack[0], "gif"),
    };
  });

  return (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Content-Type", "application/json");

    if (!localRequest(req)) {
      res.writeHead(403).end();

      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();

      return;
    }

    if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
      res.writeHead(415).end();

      return;
    }

    const controller = new AbortController();
    res.once("close", () => controller.abort());
    void Effect.runPromise(
      handle(req).pipe(
        Effect.match({
          onSuccess: (data) => {
            res.end(JSON.stringify(data));
          },
          onFailure: ({ code }) => {
            res.writeHead(errorStatus(code)).end(JSON.stringify({ error: code }));
          },
        }),
      ),
      { signal: controller.signal },
    ).catch(() => {
      if (!res.destroyed) res.end('{"error":"provider"}');
    });
  };
}

/** Vite retains keys only until this server exits. */
export function localArtwork(): Plugin {
  return {
    name: "draftroom-artwork",
    apply: "serve",
    configureServer(vite) {
      const handle = createArtworkHandler();
      vite.middlewares.use((req, res, next) =>
        req.url === artworkPath ? handle(req, res) : next(),
      );
    },
  };
}

export { artworkPath };
