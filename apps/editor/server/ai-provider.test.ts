import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Predicate, Redacted, Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aiGeneratePath,
  aiKeyPath,
  aiModelsPath,
  aiStatusPath,
  createAiProviderHandler,
  createMemoryAiKeyStore,
} from "./ai-provider.ts";

const samplePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP4z8DwHwyZGBgYGBgAAgAB/wL+9m0AAAAASUVORK5CYII=",
  "base64",
);

const sampleGif = Buffer.from(
  "R0lGODlhAgACAIABAP///wAAACH5BAEKAAEALAAAAAACAAIAAAICjF8AOw==",
  "base64",
);

const sampleSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#6346ed"/></svg>';

const secretKey = "sk-or-v1-test-secret-never-leak-99999";

const parseModelsResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      reachable: Schema.Boolean,
      models: Schema.Array(Schema.Struct({ id: Schema.String, available: Schema.Boolean })),
    }),
  ),
);

function startServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ readonly server: Server; readonly port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (address === null || Predicate.isString(address)) {
        reject(new Error("Missing port"));

        return;
      }

      resolve({ server, port: address.port });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

type FakeMode =
  | "png"
  | "gif"
  | "svg"
  | "url-only"
  | "bad-bytes"
  | "redirect"
  | "slow"
  | "malformed"
  | { readonly status: number; readonly body: string };

describe("createAiProviderHandler guards, redaction, and OpenRouter contract", () => {
  let fakeOpenRouter: { readonly server: Server; readonly port: number };
  let hostServer: { readonly server: Server; readonly port: number };
  let seenAuthHeaders: (string | undefined)[] = [];
  let seenPayloads: unknown[] = [];
  let nextMode: FakeMode = "png";

  beforeAll(async () => {
    fakeOpenRouter = await startServer((req, res) => {
      if (req.method === "GET" && req.url === "/api/v1/images/models") {
        seenAuthHeaders.push(req.headers.authorization);
        res.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            data: [
              {
                id: "openai/gpt-image-2.6-flare",
                architecture: { input_modalities: ["text", "image"] },
                supported_parameters: {
                  aspect_ratio: { type: "enum", values: ["1:1", "16:9"] },
                  output_format: { type: "enum", values: ["png", "gif"] },
                  input_references: { type: "range", min: 0, max: 16 },
                },
              },
              {
                id: "recraft/recraft-v4.1-vector",
                architecture: { input_modalities: ["text", "image"] },
                supported_parameters: {
                  aspect_ratio: { type: "enum", values: ["1:1", "4:3"] },
                  output_format: { type: "enum", values: ["svg"] },
                  input_references: { type: "range", min: 0, max: 1 },
                },
              },
            ],
          }),
        );

        return;
      }

      if (req.method === "POST" && req.url === "/api/v1/images") {
        seenAuthHeaders.push(req.headers.authorization);
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");

          try {
            seenPayloads.push(JSON.parse(text));
          } catch {
            seenPayloads.push(text);
          }

          if (nextMode === "redirect") {
            res
              .writeHead(302, {
                Location: "http://127.0.0.1:" + String(fakeOpenRouter.port) + "/other",
              })
              .end();

            return;
          }

          if (nextMode === "slow") {
            setTimeout(() => {
              if (!res.writableEnded) res.writeHead(200).end("{}");
            }, 600);

            return;
          }

          if (nextMode === "malformed") {
            res.writeHead(200, { "Content-Type": "application/json" }).end("{not-json");

            return;
          }

          if (nextMode === "url-only") {
            res.writeHead(200, { "Content-Type": "application/json" }).end(
              JSON.stringify({
                created: 1,
                data: [{ url: "https://storage.example/signed.png", media_type: "image/png" }],
              }),
            );

            return;
          }

          if (nextMode === "bad-bytes") {
            res.writeHead(200, { "Content-Type": "application/json" }).end(
              JSON.stringify({
                created: 1,
                data: [
                  {
                    b64_json: Buffer.from("<html>not-an-image</html>").toString("base64"),
                    media_type: "image/png",
                  },
                ],
              }),
            );

            return;
          }

          if (Predicate.isObject(nextMode)) {
            res
              .writeHead(nextMode.status, { "Content-Type": "application/json" })
              .end(nextMode.body);

            return;
          }

          type FakeImageItem = { readonly b64_json: string; readonly media_type: string };

          let payload: FakeImageItem;

          if (nextMode === "gif") {
            payload = { b64_json: sampleGif.toString("base64"), media_type: "image/gif" };
          } else if (nextMode === "svg") {
            payload = {
              b64_json: Buffer.from(sampleSvg, "utf8").toString("base64"),
              media_type: "image/svg+xml",
            };
          } else {
            payload = { b64_json: samplePng.toString("base64"), media_type: "image/png" };
          }

          res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify({ created: 1, data: [payload] }));
        });

        return;
      }

      res.writeHead(404).end();
    });

    const handler = createAiProviderHandler({
      keyStore: createMemoryAiKeyStore({ envKey: undefined }),
      baseUrl: "http://127.0.0.1:" + String(fakeOpenRouter.port) + "/api/v1",
      timeoutMs: 200,
      maxRequestBytes: 4096,
    });

    hostServer = await startServer(handler);
  });

  afterAll(async () => {
    await closeServer(hostServer.server);
    await closeServer(fakeOpenRouter.server);
  });

  const origin = () => "http://127.0.0.1:" + String(hostServer.port);

  it("enforces same-origin, Sec-Fetch-Site, method, and body-size guards", async () => {
    expect(
      (
        await fetch(origin() + aiKeyPath, {
          method: "POST",
          headers: { origin: "https://evil.example", "Content-Type": "application/json" },
          body: JSON.stringify({ key: secretKey }),
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await fetch(origin() + aiStatusPath, {
          headers: { origin: origin(), "Sec-Fetch-Site": "cross-site" },
        })
      ).status,
    ).toBe(403);

    expect((await fetch(origin() + aiStatusPath)).status).toBe(403);

    const wrongMethod = await fetch(origin() + aiStatusPath, {
      method: "POST",
      headers: { origin: origin() },
    });

    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toBe("GET");

    const setRes = await fetch(origin() + aiKeyPath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ key: secretKey }),
    });

    expect(setRes.status).toBe(200);

    const tooLarge = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "x".repeat(5000) }),
    });

    expect(tooLarge.status).toBe(413);

    const delRes = await fetch(origin() + aiKeyPath, {
      method: "DELETE",
      headers: { origin: origin() },
    });

    expect(delRes.status).toBe(200);
  });

  it("keeps the key redacted and never exposes it in status, errors, or catalog requests", async () => {
    seenAuthHeaders = [];
    seenPayloads = [];

    const before = await fetch(origin() + aiStatusPath, {
      headers: { "Sec-Fetch-Site": "same-origin" },
    });

    expect(before.status).toBe(200);
    expect(await before.json()).toMatchObject({ configured: false, source: "none" });

    const noKeyRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "sun" }),
    });

    expect(noKeyRes.status).toBe(401);

    const setRes = await fetch(origin() + aiKeyPath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ key: secretKey }),
    });

    const setText = await setRes.text();
    expect(setRes.status).toBe(200);
    expect(setText).not.toContain(secretKey);
    expect(JSON.parse(setText)).toMatchObject({ configured: true, source: "memory" });

    const modelsRes = await fetch(origin() + aiModelsPath, {
      headers: { origin: origin() },
    });

    expect(modelsRes.status).toBe(200);
    expect(seenAuthHeaders[0]).toBeUndefined();

    const modelsJson = parseModelsResponse(await modelsRes.text());

    expect(modelsJson.reachable).toBe(true);
    expect(modelsJson.models.find((m) => m.id === "openai/gpt-image-2.6-flare")?.available).toBe(
      true,
    );
    expect(modelsJson.models.find((m) => m.id === "black-forest-labs/flux.2-pro")?.available).toBe(
      false,
    );

    const unavailableRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "black-forest-labs/flux.2-pro", prompt: "chair" }),
    });

    expect(unavailableRes.status).toBe(404);
    expect(seenPayloads).toHaveLength(0);

    nextMode = {
      status: 401,
      body: JSON.stringify({ error: { message: "Invalid key " + secretKey } }),
    };

    const errRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "chair" }),
    });

    const errText = await errRes.text();
    expect(errRes.status).toBe(401);
    expect(errText).not.toContain(secretKey);
    expect(JSON.parse(errText)).toMatchObject({ code: "Unauthorized" });
  });

  it("verifies magic numbers, extracts real dimensions, and rejects redirects, timeouts, and URL-only responses", async () => {
    seenAuthHeaders = [];
    seenPayloads = [];

    nextMode = "png";

    const pngRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-image-2.6-flare",
        prompt: "Coral waves",
        aspectRatio: "16:9",
      }),
    });

    expect(pngRes.status).toBe(200);
    expect(seenAuthHeaders[0]).toBe("Bearer " + secretKey);
    expect(seenPayloads[0]).toEqual({
      model: "openai/gpt-image-2.6-flare",
      response_format: "b64_json",
      prompt: "Coral waves",
      aspect_ratio: "16:9",
    });
    expect(await pngRes.json()).toMatchObject({
      kind: "raster",
      mediaType: "image/png",
      width: 2,
      height: 2,
    });

    nextMode = "gif";

    const gifRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-image-2.6-flare",
        prompt: "Spinning star",
        outputFormat: "gif",
        frameCount: 8,
        frameDurationMs: 100,
      }),
    });

    expect(gifRes.status).toBe(200);
    expect(await gifRes.json()).toMatchObject({
      kind: "raster",
      mediaType: "image/gif",
      width: 2,
      height: 2,
    });

    nextMode = "svg";

    const svgRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "recraft/recraft-v4.1-vector",
        prompt: "Violet dot",
        outputFormat: "svg",
      }),
    });

    expect(svgRes.status).toBe(200);
    expect(await svgRes.json()).toEqual({
      kind: "svg",
      mediaType: "image/svg+xml",
      svg: sampleSvg,
    });

    nextMode = "url-only";

    const urlOnlyRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "x" }),
    });

    expect(urlOnlyRes.status).toBe(502);

    nextMode = "bad-bytes";

    const badBytesRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "x" }),
    });

    expect(badBytesRes.status).toBe(502);

    nextMode = "redirect";

    const redirectRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "x" }),
    });

    expect(redirectRes.status).toBe(502);

    nextMode = "slow";

    const slowRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "x" }),
    });

    expect(slowRes.status).toBe(504);

    nextMode = "malformed";

    const malformedRes = await fetch(origin() + aiGeneratePath, {
      method: "POST",
      headers: { origin: origin(), "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "x" }),
    });

    expect(malformedRes.status).toBe(502);

    const statusCases = [
      [402, "PaymentRequired"],
      [429, "RateLimited"],
      [524, "Timeout"],
      [529, "Overloaded"],
    ] as const;

    async function assertMappedError(status: number, expectedCode: string): Promise<void> {
      nextMode = { status, body: JSON.stringify({ error: { message: "secret " + secretKey } }) };

      const res = await fetch(origin() + aiGeneratePath, {
        method: "POST",
        headers: { origin: origin(), "Content-Type": "application/json" },
        body: JSON.stringify({ model: "openai/gpt-image-2.6-flare", prompt: "x" }),
      });

      const text = await res.text();
      expect(text).not.toContain(secretKey);
      expect(JSON.parse(text)).toMatchObject({ code: expectedCode });
    }

    await statusCases.reduce<Promise<void>>(
      (chain, [status, code]) => chain.then(() => assertMappedError(status, code)),
      Promise.resolve(),
    );
  });

  it("wraps env keys in Effect.Redacted", () => {
    const store = createMemoryAiKeyStore({ env: { OPENROUTER_API_KEY: "  " + secretKey + "  " } });
    expect(store.getStatus()).toMatchObject({ configured: true, source: "env" });
    const key = store.getKey();
    expect(key).toBeDefined();

    if (key === undefined) return;
    expect(JSON.stringify(key)).not.toContain(secretKey);
    expect(Redacted.value(key)).toBe(secretKey);
  });
});
