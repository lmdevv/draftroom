import { request as httpRequest } from "node:http";
import { Redacted, Schema } from "effect";
import { expect, it, vi } from "vitest";
import {
  Connection,
  Ratio,
  cutout,
  imagePack,
  sharedRatios,
  type Generation,
} from "../src/openrouter-protocol.ts";
import { artworkFixture, ratioless } from "./artwork-fixture.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";

const input = { model: imagePack[0], format: "png", ratio: "3:2", prompt: "Maple" };

const request = JSON.stringify({ action: "generate", request: input });

it("filters parameters, sends one inline reference and refuses missing or mismatched models", async () => {
  const server = await artworkFixture((_call, res) =>
    res.end(JSON.stringify({ data: [{ b64_json: png }] })),
  );

  try {
    const status = await server.post(
      JSON.stringify({ action: "connect", key: Redacted.value(server.secret) }),
    );

    const text = await status.text();
    expect(text.includes(Redacted.value(server.secret))).toBe(false);
    const connection = Schema.decodeSync(Schema.fromJsonString(Connection))(text);
    expect(connection.storage).toBe("session");
    expect(connection.available).not.toContain("google/gemini-3-pro-image");
    const reference = "data:image/png;base64," + png;
    await server.post(JSON.stringify({ action: "generate", request: { ...input, reference } }));
    await server.post(
      JSON.stringify({
        action: "generate",
        request: { ...input, model: imagePack[2], ratio: "1:1" },
      }),
    );
    expect(server.requests).toEqual([
      {
        model: imagePack[0],
        prompt: "Maple",
        response_format: "b64_json",
        aspect_ratio: "3:2",
        output_format: "png",
        input_references: [{ type: "image_url", image_url: { url: reference } }],
      },
      {
        model: imagePack[2],
        prompt: "Maple",
        response_format: "b64_json",
        aspect_ratio: "1:1",
      },
    ]);

    await Promise.all(
      [
        { model: "google/gemini-3-pro-image" },
        { model: cutout },
        { model: imagePack[1], format: "gif" },
        { model: "foo" },
        { reference: "https://example.org" },
        { baseUrl: "https://example.org" },
      ].map(async (changes) => {
        expect(
          (
            await server.post(
              JSON.stringify({ action: "generate", request: { ...input, ...changes } }),
            )
          ).ok,
        ).toBe(false);
      }),
    );

    await server.post('{"action":"remove"}');
    expect(await (await server.post(request)).json()).toEqual({ error: "missing" });
    expect(server.requests).toHaveLength(2);
  } finally {
    server.close();
  }
});

it("refuses an aspect ratio that the model lacks before sending a billable request", async () => {
  const server = await artworkFixture((_call, res) =>
    res.end(JSON.stringify({ data: [{ b64_json: png }] })),
  );

  const send = (changes: Pick<Generation, "model" | "ratio">) =>
    server.post(JSON.stringify({ action: "generate", request: { ...input, ...changes } }));

  try {
    const status = await server.post(
      JSON.stringify({ action: "connect", key: Redacted.value(server.secret) }),
    );

    const connection = Schema.decodeSync(Schema.fromJsonString(Connection))(await status.text());
    expect(connection.ratios[imagePack[2]]).toEqual(["1:1"]);
    expect(connection.ratios[ratioless]).toEqual([]);
    expect(sharedRatios(connection, imagePack)).toEqual(["1:1"]);
    expect(sharedRatios(connection, [imagePack[0]])).toEqual(Ratio.literals);
    // A model that cannot be called is never billed, so it does not limit the others.
    expect(sharedRatios(connection, [imagePack[0], "google/gemini-3-pro-image"])).toEqual(
      Ratio.literals,
    );

    const refusals = await Promise.all([
      send({ model: imagePack[2], ratio: "16:9" }),
      send({ model: ratioless, ratio: "1:1" }),
    ]);

    expect(refusals.map((refused) => refused.status)).toEqual([400, 400]);
    expect(await Promise.all(refusals.map((refused) => refused.json()))).toEqual([
      { error: "ratio" },
      { error: "ratio" },
    ]);

    expect(server.requests).toHaveLength(0);
    const own = { model: ratioless, format: "png", prompt: "Maple" };
    expect((await server.post(JSON.stringify({ action: "generate", request: own }))).ok).toBe(true);
    expect(server.requests).toEqual([
      { model: ratioless, prompt: "Maple", response_format: "b64_json" },
    ]);
  } finally {
    server.close();
  }
});

it("enforces local caller, origin, method, content type and streamed body limits", async () => {
  const server = await artworkFixture((_body, res) => res.end());

  try {
    expect((await fetch(server.url, { headers: { origin: server.origin } })).status).toBe(405);

    const forged = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(
        server.url,
        {
          method: "POST",
          headers: {
            host: "other.example",
            origin: "http://other.example",
            "content-type": "application/json",
          },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );

      req.on("error", reject);
      req.end(request);
    });

    expect(forged).toBe(403);

    await Promise.all(
      ["null", "https://example.org", "http://localhost:9999"].map(async (origin) => {
        expect((await server.post(request, { origin })).status).toBe(403);
      }),
    );

    expect((await server.post(request, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await server.post(request, { "content-type": "text/plain" })).status).toBe(415);
    expect((await server.post("x".repeat(15 * 1024 * 1024 + 1))).status).toBe(413);
    expect(server.requests).toHaveLength(0);
  } finally {
    server.close();
  }
});

it("classifies failures without retries, redirects or echoing sensitive upstream content", async () => {
  const payloads: string[] = [];

  const server = await artworkFixture((body, res) => {
    const status = Number(body.prompt);

    if (status === 5240) return;

    if (status < 100) res.end(JSON.stringify({ data: [{ b64_json: payloads[status] }] }));
    else
      res
        .writeHead(status, { Location: server.url })
        .end(JSON.stringify({ error: { message: Redacted.value(server.secret) } }));
  }, 750);

  try {
    await server.post(JSON.stringify({ action: "connect", key: Redacted.value(server.secret) }));

    const errors = new Map([
      [401, "unauthorized"],
      [402, "credits"],
      [403, "denied"],
      [404, "unrouted"],
      [413, "large"],
      [429, "limited"],
      [500, "provider"],
      [524, "timeout"],
      [529, "busy"],
      [307, "provider"],
      [5240, "timeout"],
    ]);

    const send = (code: number) =>
      server.post(
        JSON.stringify({ action: "generate", request: { ...input, prompt: String(code) } }),
      );

    await Promise.all(
      Array.from(errors, async ([code, error]) => {
        const raw = await (await send(code)).text();
        expect(raw.includes(Redacted.value(server.secret))).toBe(false);
        expect(raw).toBe(JSON.stringify({ error }));
      }),
    );

    const oversized = Buffer.from(png, "base64");
    oversized.writeUInt32BE(999999, 16);

    payloads.push(
      "bad",
      Buffer.from("plain text").toString("base64"),
      oversized.toString("base64"),
      Buffer.concat([
        Buffer.from(png, "base64"),
        Buffer.from(Redacted.value(server.secret)),
      ]).toString("base64"),
    );
    await Promise.all(
      payloads.map(async (_, i) => {
        expect(await (await send(i)).json()).toEqual({ error: "malformed" });
      }),
    );

    expect(server.requests).toHaveLength(errors.size + 4);
  } finally {
    server.close();
  }
});

it("keeps the host environment credential private and disconnects it for the session", async () => {
  const key = Redacted.make(crypto.randomUUID());
  vi.stubEnv("OPENROUTER_API_KEY", Redacted.value(key));

  try {
    const server = await artworkFixture((_call, res) => res.end());

    try {
      const raw = await (await server.post('{"action":"status"}')).text();
      expect(raw.includes(Redacted.value(key))).toBe(false);
      expect(Schema.decodeSync(Schema.fromJsonString(Connection))(raw).storage).toBe("environment");
      await server.post('{"action":"remove"}');
      expect(await (await server.post(request)).json()).toEqual({ error: "missing" });
      expect(server.requests).toHaveLength(0);
    } finally {
      server.close();
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

/** Holds one saved key. A write without a keyring keeps the new key in memory, as on desktop. */
function profile(read: () => Promise<Redacted.Redacted>) {
  let present = true;

  return {
    present: () => present,
    store: {
      read,
      write: async () => "session" as const,
      remove: async () => {
        present = false;
      },
    },
  };
}

it("removes only the saved key it is using", async () => {
  const saved = Redacted.make(crypto.randomUUID());

  const session = profile(async () => saved);
  const sessionHost = await artworkFixture((_call, res) => res.end(), undefined, session.store);

  try {
    await sessionHost.post(JSON.stringify({ action: "connect", key: crypto.randomUUID() }));
    expect(await (await sessionHost.post('{"action":"remove"}')).json()).toMatchObject({
      storage: "none",
    });
    expect(session.present()).toBe(true);
  } finally {
    sessionHost.close();
  }

  const unreadable = profile(() => Promise.reject(new Error("Keyring locked")));
  const lockedHost = await artworkFixture((_call, res) => res.end(), undefined, unreadable.store);

  try {
    expect(await (await lockedHost.post('{"action":"status"}')).json()).toEqual({
      error: "storage",
    });
    expect((await lockedHost.post('{"action":"remove"}')).ok).toBe(true);
    expect(unreadable.present()).toBe(false);
  } finally {
    lockedHost.close();
  }
});
