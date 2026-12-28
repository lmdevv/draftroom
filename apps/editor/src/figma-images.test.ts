import {
  fromSheet,
  LayerId,
  newLayer,
  writeDesign,
  type ImageFill,
  type Layer,
} from "@draftroom/core";
import { Effect, Predicate, Redacted, Result } from "effect";
import { describe, expect, it } from "vitest";
import {
  applyResolvedFigmaImages,
  clearSessionFigmaToken,
  fetchFigmaImages,
  getDesktopFigmaTokenStatus,
  getSessionFigmaToken,
  hasSessionFigmaToken,
  remapMissingFigmaImages,
  removeDesktopFigmaToken,
  setSessionFigmaToken,
  type FigmaFetchLike,
} from "./figma-images.ts";

const samplePngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const samplePngDataUrl = "data:image/png;base64," + samplePngBase64;

const fakeDecodeImage = (_file: File): Effect.Effect<ImageFill> =>
  Effect.succeed({
    kind: "image",
    src: samplePngDataUrl,
    width: 120,
    height: 80,
    fit: "cover",
  });

describe("figma missing-image fetcher", () => {
  it("fetches only from api.figma.com with X-Figma-Token and never forwards the token to image hosts", async () => {
    const requests: { readonly url: string; readonly tokenHeader: string | null }[] = [];
    const secret = "figd_super_secret_test_token_12345";

    const fakeFetch: FigmaFetchLike = async (url, init) => {
      const headers = new Headers(init?.headers);
      requests.push({ url, tokenHeader: headers.get("X-Figma-Token") });

      if (url === "https://api.figma.com/v1/files/FileKey42/images") {
        return new Response(
          JSON.stringify({
            error: false,
            status: 200,
            meta: {
              images: {
                hash1: "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/hash1.png",
                hashHttp: "http://insecure.example.com/bad.png",
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url === "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/hash1.png") {
        return new Response(Buffer.from(samplePngBase64, "base64"), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    const layerA = LayerId.make("layer-a");
    const layerB = LayerId.make("layer-b");

    const outcome = await Effect.runPromise(
      fetchFigmaImages({
        fileKey: "FileKey42",
        token: Redacted.make(secret),
        items: [
          {
            layerId: layerA,
            layerName: "Hero",
            imageRef: "hash1",
            fit: "contain",
            opacity: 0.85,
            visible: true,
          },
          {
            layerId: layerB,
            layerName: "Insecure",
            imageRef: "hashHttp",
            fit: "cover",
            opacity: 1,
            visible: true,
          },
        ],
        fetchImpl: fakeFetch,
        decodeImageFile: fakeDecodeImage,
      }),
    );

    expect(requests).toEqual([
      { url: "https://api.figma.com/v1/files/FileKey42/images", tokenHeader: secret },
      {
        url: "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/hash1.png",
        tokenHeader: null,
      },
    ]);

    expect(outcome.resolved.get(layerA)).toMatchObject({
      fill: { kind: "image", src: samplePngDataUrl, width: 120, height: 80, fit: "contain" },
      opacity: 0.85,
      visible: true,
    });

    // Non-HTTPS URL returned by the API is rejected without being fetched.
    expect(outcome.unresolved.map((item) => item.layerId)).toEqual([layerB]);

    // Apply resolved image to a DesignFile and ensure the token never appears in serialized output.
    const baseLayer = {
      ...newLayer(layerA, "Rectangle", { x: 0, y: 0, width: 120, height: 80 }),
      fillEnabled: false,
    };

    const design = fromSheet({ version: 1, name: "Test", layers: [baseLayer] });
    const applied = applyResolvedFigmaImages(design, outcome.resolved);
    expect(applied.appliedCount).toBe(1);
    const saved = Effect.runSync(writeDesign(applied.design));
    expect(saved).not.toContain(secret);
    expect(applied.design.pages[0].layers[0]).toMatchObject({
      fill: { kind: "image", fit: "contain" },
      fillEnabled: true,
      fillOpacity: 0.85,
    });
  });

  it("rejects unsafe file keys and auth failures without leaking tokens", async () => {
    const secret = "figd_never_leak_this";
    const token = Redacted.make(secret);
    let called = false;

    const badKey = await Effect.runPromise(
      Effect.result(
        fetchFigmaImages({
          fileKey: "../evil?token=1",
          token,
          items: [],
          fetchImpl: async () => {
            called = true;

            return new Response("", { status: 200 });
          },
        }),
      ),
    );

    expect(called).toBe(false);
    expect(Result.isFailure(badKey)).toBe(true);

    if (Result.isFailure(badKey)) {
      expect(badKey.failure.code).toBe("InvalidFileKey");
      expect(badKey.failure.reason).not.toContain(secret);
    }

    const unauthorized = await Effect.runPromise(
      Effect.result(
        fetchFigmaImages({
          fileKey: "ValidKey99",
          token,
          items: [],
          fetchImpl: async () => new Response("Forbidden", { status: 403 }),
        }),
      ),
    );

    expect(Result.isFailure(unauthorized)).toBe(true);

    if (Result.isFailure(unauthorized)) {
      expect(unauthorized.failure.code).toBe("Unauthorized");
      expect(unauthorized.failure.reason).not.toContain(secret);
    }
  });

  it("gives a downloaded image the blend mode of its Figma paint", () => {
    const box = { x: 0, y: 0, width: 80, height: 60 };
    const painted = newLayer(LayerId.make("painted"), "Rectangle", box);

    const empty: Layer = {
      ...newLayer(LayerId.make("empty"), "Rectangle", box),
      fillEnabled: false,
      fillBlendMode: "darken",
    };

    const image = {
      fill: { kind: "image", src: "data:image/png;base64,AAAA", width: 8, height: 8, fit: "cover" },
      opacity: 1,
      visible: true,
    } as const;

    const { design } = applyResolvedFigmaImages(
      fromSheet({ version: 1, name: "Images", layers: [painted, empty] }),
      new Map([
        [painted.id, { ...image, blendMode: "multiply" }],
        [empty.id, { ...image, blendMode: "screen" }],
      ]),
    );

    const [first, second] = design.pages[0].layers;
    expect(first?.fillStack?.above[0]?.fillBlendMode).toBe("multiply");
    expect(second?.fillBlendMode).toBe("screen");
  });

  it("remaps layer IDs and manages the in-memory session token cleanly", () => {
    clearSessionFigmaToken();
    expect(hasSessionFigmaToken()).toBe(false);
    expect(getSessionFigmaToken()).toBeNull();

    const stored = setSessionFigmaToken("  figd_memory_only  ");
    expect(hasSessionFigmaToken()).toBe(true);
    expect(stored).not.toBeNull();

    if (stored !== null) {
      expect(Redacted.value(stored)).toBe("figd_memory_only");
    }

    clearSessionFigmaToken();
    expect(hasSessionFigmaToken()).toBe(false);

    const a = newLayer(LayerId.make("old-1"), "Frame", { x: 0, y: 0, width: 10, height: 10 });
    const b = newLayer(LayerId.make("new-1"), "Frame", { x: 0, y: 0, width: 10, height: 10 });

    const remapped = remapMissingFigmaImages(
      [a],
      [b],
      [
        {
          layerId: a.id,
          layerName: "Card",
          imageRef: "abc",
          fit: "cover",
          opacity: 1,
          visible: true,
        },
      ],
    );

    expect(remapped[0]?.layerId).toBe(b.id);
  });

  it("routes manifest and image downloads through the desktop host proxy without forwarding token to /api/fetch-image", async () => {
    const calls: {
      readonly url: string;
      readonly method: string | undefined;
      readonly tokenHeader: string | null;
      readonly body: string | null;
    }[] = [];

    const secret = "figd_desktop_proxy_secret_777";

    const fakeFetch: FigmaFetchLike = async (url, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method,
        tokenHeader: headers.get("X-Figma-Token"),
        body: Predicate.isString(init?.body) ? init.body : null,
      });

      if (url === "/api/figma-images") {
        return new Response(
          JSON.stringify({
            error: false,
            status: 200,
            meta: {
              images: {
                hash1: "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/hash1.png",
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url === "/api/fetch-image") {
        return new Response(Buffer.from(samplePngBase64, "base64"), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    const layerA = LayerId.make("layer-proxy");

    const outcome = await Effect.runPromise(
      fetchFigmaImages({
        fileKey: "ProxyKey1",
        token: Redacted.make(secret),
        items: [
          {
            layerId: layerA,
            layerName: "ProxyHero",
            imageRef: "hash1",
            fit: "cover",
            opacity: 1,
            visible: true,
          },
        ],
        useHostProxy: true,
        fetchImpl: fakeFetch,
        decodeImageFile: fakeDecodeImage,
      }),
    );

    expect(calls).toEqual([
      {
        url: "/api/figma-images",
        method: "POST",
        tokenHeader: secret,
        body: JSON.stringify({ fileKey: "ProxyKey1" }),
      },
      {
        url: "/api/fetch-image",
        method: "POST",
        tokenHeader: null,
        body: JSON.stringify({
          url: "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/hash1.png",
        }),
      },
    ]);

    expect(outcome.resolved.get(layerA)?.fill.src).toBe(samplePngDataUrl);
    expect(outcome.unresolved).toEqual([]);
  });

  it("queries, uses, and deletes the desktop protected Figma token with session auth", async () => {
    const authKey = Redacted.make("desktop-session-key-1");

    const calls: {
      readonly url: string;
      readonly method: string | undefined;
      readonly auth: string | null;
      readonly tokenHeader: string | null;
      readonly body: string | null;
    }[] = [];

    const fakeFetch: FigmaFetchLike = async (url, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method,
        auth: headers.get("Authorization"),
        tokenHeader: headers.get("X-Figma-Token"),
        body: Predicate.isString(init?.body) ? init.body : null,
      });

      if (url === "/api/figma-token" && init?.method === "GET") {
        return new Response('{"available":true,"saved":true}', { status: 200 });
      }

      if (url === "/api/figma-token" && init?.method === "DELETE") {
        return new Response('{"available":true,"saved":false}', { status: 200 });
      }

      if (url === "/api/figma-images") {
        return new Response(
          JSON.stringify({
            error: false,
            status: 200,
            meta: { images: { h1: "https://figma-cdn.example/h1.png" } },
          }),
          { status: 200 },
        );
      }

      return new Response(Buffer.from(samplePngBase64, "base64"), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    };

    expect(await getDesktopFigmaTokenStatus({ fetchImpl: fakeFetch, authKey })).toEqual({
      available: true,
      saved: true,
    });

    const layerId = LayerId.make("saved-layer");

    const outcome = await Effect.runPromise(
      fetchFigmaImages({
        fileKey: "SavedKey",
        token: null,
        useSavedToken: true,
        useHostProxy: true,
        desktopAuthKey: authKey,
        items: [
          {
            layerId,
            layerName: "SavedHero",
            imageRef: "h1",
            fit: "cover",
            opacity: 1,
            visible: true,
          },
        ],
        fetchImpl: fakeFetch,
        decodeImageFile: fakeDecodeImage,
      }),
    );

    expect(outcome.resolved.get(layerId)?.fill.src).toBe(samplePngDataUrl);

    expect(await removeDesktopFigmaToken({ fetchImpl: fakeFetch, authKey })).toEqual({
      ok: true,
      status: { available: true, saved: false },
    });

    expect(calls[0]).toEqual({
      url: "/api/figma-token",
      method: "GET",
      auth: "Bearer desktop-session-key-1",
      tokenHeader: null,
      body: null,
    });
    expect(calls[1]).toEqual({
      url: "/api/figma-images",
      method: "POST",
      auth: "Bearer desktop-session-key-1",
      tokenHeader: null,
      body: JSON.stringify({ fileKey: "SavedKey", useSavedToken: true }),
    });
    expect(calls[3]).toEqual({
      url: "/api/figma-token",
      method: "DELETE",
      auth: "Bearer desktop-session-key-1",
      tokenHeader: null,
      body: null,
    });
  });

  it("reports a saved token that could not be removed, whatever went wrong", async () => {
    const authKey = Redacted.make("desktop-session-key-2");

    const answers: readonly FigmaFetchLike[] = [
      async () => new Response('{"available":true,"saved":true}', { status: 500 }),
      async () => new Response('{"available":true,"saved":true}', { status: 200 }),
      async () => new Response("not JSON", { status: 200 }),
      () => Promise.reject(new Error("offline")),
    ];

    const outcomes = await Promise.all(
      answers.map((fetchImpl) => removeDesktopFigmaToken({ fetchImpl, authKey })),
    );

    expect(outcomes.map((outcome) => outcome.ok)).toEqual([false, false, false, false]);
  });

  it("says whether the keyring took a token, and names a saved one that cannot be read", async () => {
    const request = {
      fileKey: "Key",
      useHostProxy: true,
      desktopAuthKey: Redacted.make("desktop-session-key-3"),
      items: [],
    };

    const remember = (headers: Readonly<Record<string, string>>) =>
      Effect.runPromise(
        fetchFigmaImages({
          ...request,
          token: Redacted.make("figd_fake"),
          rememberToken: true,
          fetchImpl: () => Promise.resolve(new Response('{"meta":{"images":{}}}', { headers })),
        }),
      );

    expect(await remember({ "X-Figma-Token-Saved": "true" })).toHaveProperty("tokenSaved", true);
    expect(await remember({ "X-Figma-Token-Saved": "false" })).toHaveProperty("tokenSaved", false);
    expect(await remember({})).toHaveProperty("tokenSaved", false);

    const unreadable = fetchFigmaImages({
      ...request,
      token: null,
      useSavedToken: true,
      fetchImpl: () => Promise.resolve(new Response('{"code":"MissingToken"}', { status: 401 })),
    });

    expect(await Effect.runPromise(Effect.flip(unreadable))).toMatchObject({
      code: "MissingToken",
    });
  });
});
