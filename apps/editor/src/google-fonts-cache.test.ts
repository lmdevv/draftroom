import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { createGoogleFontCache } from "./google-fonts-cache.ts";
import { GoogleFontLoadError, loadGoogleFontFace } from "./google-fonts-loader.ts";

const offlineFetch: typeof fetch = () => Promise.reject(new Error("Offline"));

describe("Google Fonts bounded cache and privacy loader", () => {
  it("evicts least-recently-accessed faces when exceeding the byte limit", async () => {
    const cache = createGoogleFontCache({ maxBytes: 10, persistent: false });

    await Effect.runPromise(
      cache.putFace({
        url: "http://127.0.0.1:9000/a.woff2",
        family: "Alpha",
        style: "normal",
        weight: "400",
        bytes: new Uint8Array([1, 2, 3, 4, 5]),
        accessedAt: 100,
      }),
    );

    await Effect.runPromise(
      cache.putFace({
        url: "http://127.0.0.1:9000/b.woff2",
        family: "Beta",
        style: "normal",
        weight: "400",
        bytes: new Uint8Array([6, 7, 8, 9, 10]),
        accessedAt: 200,
      }),
    );

    expect(cache.totalBytes()).toBe(10);

    // Touch Alpha so Beta becomes least-recently-used.
    expect(await Effect.runPromise(cache.getFace("http://127.0.0.1:9000/a.woff2"))).toBeDefined();

    await Effect.runPromise(
      cache.putFace({
        url: "http://127.0.0.1:9000/c.woff2",
        family: "Gamma",
        style: "normal",
        weight: "400",
        bytes: new Uint8Array([11, 12, 13, 14]),
        accessedAt: Date.now() + 1000,
      }),
    );

    expect(cache.totalBytes()).toBe(9);
    expect(await Effect.runPromise(cache.getFace("http://127.0.0.1:9000/b.woff2"))).toBeUndefined();
    expect(await Effect.runPromise(cache.getFace("http://127.0.0.1:9000/a.woff2"))).toBeDefined();
    expect(cache.cachedFaceBytes("Gamma", "normal")?.byteLength).toBe(4);
  });

  it("enforces no-referrer + omit credentials, prefers local fonts, respects disabled toggle and reuses cache offline", async () => {
    const cache = createGoogleFontCache({ maxBytes: 1024 * 1024, persistent: false });
    const seen: { url: string; init: RequestInit | undefined }[] = [];

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = input instanceof URL ? input.href : input instanceof Request ? input.url : input;
      seen.push({ url, init });

      if (url.includes("/css2?")) {
        return new Response(
          `@font-face { font-family: 'Lora'; font-style: normal; font-weight: 400 700; src: url(http://127.0.0.1:4321/lora.woff2) format('woff2'); unicode-range: U+0000-00FF; }`,
          { status: 200, headers: { "content-type": "text/css" } },
        );
      }

      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "content-type": "font/woff2" },
      });
    };

    // 1. Local copy preferred -> zero network calls.
    const localSource = await Effect.runPromise(
      loadGoogleFontFace({
        family: "Lora",
        italic: false,
        weight: 400,
        text: "Hello",
        enabled: true,
        localFamilies: ["local:Lora"],
        baseUrl: "http://127.0.0.1:4321",
        cache,
        fetchFn: fakeFetch,
      }),
    );

    expect(localSource).toBe("local");
    expect(seen).toHaveLength(0);

    // 2. Disabled preference -> zero network calls and typed error.
    const disabledError = await Effect.runPromise(
      Effect.flip(
        loadGoogleFontFace({
          family: "Lora",
          italic: false,
          weight: 400,
          text: "Hello",
          enabled: false,
          localFamilies: [],
          baseUrl: "http://127.0.0.1:4321",
          cache,
          fetchFn: fakeFetch,
        }),
      ),
    );

    expect(disabledError).toBeInstanceOf(GoogleFontLoadError);
    expect(disabledError.disabled).toBe(true);
    expect(seen).toHaveLength(0);

    // 3. Enabled -> fetches CSS + woff2 with no-referrer and credentials: omit.
    const fetchedSource = await Effect.runPromise(
      loadGoogleFontFace({
        family: "Lora",
        italic: false,
        weight: 400,
        text: "Hello",
        enabled: true,
        localFamilies: [],
        baseUrl: "http://127.0.0.1:4321",
        cache,
        fetchFn: fakeFetch,
      }),
    );

    expect(fetchedSource).toBe("google");
    expect(seen).toHaveLength(2);

    for (const call of seen) {
      expect(call.init?.referrerPolicy).toBe("no-referrer");
      expect(call.init?.credentials).toBe("omit");
    }

    // 4. Subsequent offline load reuses cache without hitting network.
    const cachedSource = await Effect.runPromise(
      loadGoogleFontFace({
        family: "Lora",
        italic: false,
        weight: 400,
        text: "Hello",
        enabled: true,
        localFamilies: [],
        baseUrl: "http://127.0.0.1:4321",
        cache,
        fetchFn: offlineFetch,
      }),
    );

    expect(cachedSource).toBe("cache");
  });
});
