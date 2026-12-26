import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Predicate, Redacted, Schema } from "effect";
import { Model, Ratio, cutout, imagePack, artworkPath } from "../src/openrouter-protocol.ts";
import { createArtworkHandler, type ArtworkKeyStore } from "./openrouter.ts";

const call = Schema.Struct({
  model: Schema.String,
  prompt: Schema.optionalKey(Schema.String),
  response_format: Schema.String,
  aspect_ratio: Schema.optionalKey(Schema.String),
  output_format: Schema.optionalKey(Schema.String),
  input_references: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        type: Schema.Literal("image_url"),
        image_url: Schema.Struct({ url: Schema.String }),
      }),
    ),
  ),
});

const parse = Schema.decodeSync(Schema.fromJsonString(call), { onExcessProperty: "error" });

async function listen(handle: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();

  if (address === null || Predicate.isString(address)) throw new Error("Test server missing");

  return {
    origin: "http://127.0.0.1:" + String(address.port),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Publishes no aspect ratios, so it always picks its own shape. */
export const ratioless = "black-forest-labs/flux.2-pro";

/** Two loopback HTTP servers exercise the real handler without sending credentials externally. */
export async function artworkFixture(
  reply: (body: typeof call.Type, res: ServerResponse) => void,
  timeoutMs = 5000,
  store?: ArtworkKeyStore,
) {
  const secret = Redacted.make(crypto.randomUUID());
  const requests: (typeof call.Type)[] = [];

  const upstream = await listen((req, res) => {
    res.setHeader("Content-Type", "application/json");

    if (
      req.method === "GET" &&
      req.url === "/api/v1/images/models" &&
      req.headers.authorization === undefined
    ) {
      const data = Model.literals.flatMap((id) =>
        id === "google/gemini-3-pro-image"
          ? []
          : [
              {
                id,
                supported_parameters: {
                  aspect_ratio:
                    id === cutout || id === ratioless
                      ? undefined
                      : { type: "enum", values: id === imagePack[2] ? ["1:1"] : Ratio.literals },
                  output_format:
                    id === imagePack[0]
                      ? { type: "enum", values: ["gif", "png"] }
                      : id.endsWith("-vector")
                        ? { type: "enum", values: ["svg"] }
                        : undefined,
                  input_references: {
                    type: "range",
                    min: id === cutout ? 1 : 0,
                    max: 1,
                    min_edge: id.startsWith("recraft/") ? 256 : 1,
                  },
                },
              },
            ],
      );

      res.end(JSON.stringify({ data }));

      return;
    }

    if (
      req.method !== "POST" ||
      req.url !== "/api/v1/images" ||
      req.headers.authorization !== "Bearer " + Redacted.value(secret)
    ) {
      res.writeHead(401).end();

      return;
    }

    const parts: Buffer[] = [];
    req.on("data", (chunk: Buffer) => parts.push(chunk));
    req.on("end", () => {
      const body = parse(Buffer.concat(parts).toString("utf8"));
      requests.push(body);
      reply(body, res);
    });
  });

  const host = await listen(
    createArtworkHandler({
      baseUrl: upstream.origin + "/api/v1",
      timeoutMs,
      ...(store && { store }),
    }),
  );

  const url = host.origin + artworkPath;

  function post(body: string, headers?: Record<string, string>) {
    return fetch(url, {
      method: "POST",
      headers: { origin: host.origin, "content-type": "application/json", ...headers },
      body,
    });
  }

  return {
    secret,
    requests,
    url,
    origin: host.origin,
    post,
    close: () => {
      host.close();
      upstream.close();
    },
  };
}
