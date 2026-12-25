import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { googleFamilyOf, LayerId, newLayer, typographyOf, type Layer } from "@draftroom/core";
import { googleFontCache } from "./google-fonts-cache.ts";
import { embedGoogleFaces, type GoogleExportFace } from "./google-fonts-export.ts";
import { collectPageGoogleFonts, loadGoogleFontFace } from "./google-fonts-loader.ts";
import { isGoogleFontsEnabled } from "./preferences.ts";

function withMockStorage<T>(
  entries: readonly (readonly [string, string])[],
  run: () => Promise<T>,
): Promise<T> {
  const storage = new Map<string, string>(entries);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
  });

  return run().finally(() => {
    if (descriptor !== undefined) {
      Object.defineProperty(globalThis, "localStorage", descriptor);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
}

describe("Google Fonts export privacy", () => {
  const originalFetch = globalThis.fetch;

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    await Effect.runPromise(googleFontCache.clear());
  });

  it("reads the shared JSON boolean preference and makes zero requests when disabled", async () => {
    await withMockStorage([["draftroom.google-fonts.v1", "false"]], async () => {
      expect(isGoogleFontsEnabled()).toBe(false);

      const requested: string[] = [];

      globalThis.fetch = (input) => {
        const url =
          input instanceof URL ? input.href : input instanceof Request ? input.url : input;

        requested.push(url);

        return Promise.reject(new Error("Network disabled: " + url));
      };

      const faces = new Map<string, GoogleExportFace>([
        ["lora|normal|400", { family: "Lora", style: "normal", weight: 400, text: "Hello world" }],
      ]);

      const embedded = await Effect.runPromise(embedGoogleFaces(faces));
      expect(requested).toEqual([]);
      expect(embedded).toEqual({ fonts: [], missing: ["Lora"] });
    });

    await withMockStorage([["draftroom.google-fonts.v1", "true"]], async () => {
      expect(isGoogleFontsEnabled()).toBe(true);
    });

    await withMockStorage([], async () => {
      expect(isGoogleFontsEnabled()).toBe(true);
    });
  });

  it("never embeds a menu preview face and embeds distinct 400 and 700 weights of a static family", async () => {
    const previewBytes = Uint8Array.from([0x77, 0x4f, 0x46, 0x32, 0xaa, 0xaa]);
    const weight400Bytes = Uint8Array.from([0x77, 0x4f, 0x46, 0x32, 0x40, 0x00]);
    const weight700Bytes = Uint8Array.from([0x77, 0x4f, 0x46, 0x32, 0x70, 0x00]);
    const base = "http://127.0.0.1:4321";

    const fakeFetch: typeof fetch = async (input) => {
      const url = input instanceof URL ? input.href : input instanceof Request ? input.url : input;

      if (url.includes("/css2?") && url.includes("&text=")) {
        return new Response(
          `@font-face { font-family: 'Ubuntu'; font-style: normal; font-weight: 400; src: url(${base}/ubuntu-preview.woff2) format('woff2'); }`,
          { status: 200, headers: { "content-type": "text/css" } },
        );
      }

      if (url.includes("/css2?") && url.includes(":wght@700")) {
        return new Response(
          `@font-face { font-family: 'Ubuntu'; font-style: normal; font-weight: 700; src: url(${base}/ubuntu-700.woff2) format('woff2'); unicode-range: U+0000-00FF; }`,
          { status: 200, headers: { "content-type": "text/css" } },
        );
      }

      if (url.includes("/css2?")) {
        return new Response(
          `@font-face { font-family: 'Ubuntu'; font-style: normal; font-weight: 400; src: url(${base}/ubuntu-400.woff2) format('woff2'); unicode-range: U+0000-00FF; }`,
          { status: 200, headers: { "content-type": "text/css" } },
        );
      }

      if (url.endsWith("/ubuntu-preview.woff2")) return new Response(previewBytes, { status: 200 });

      if (url.endsWith("/ubuntu-700.woff2")) return new Response(weight700Bytes, { status: 200 });

      if (url.endsWith("/ubuntu-400.woff2")) return new Response(weight400Bytes, { status: 200 });

      return new Response("Not found", { status: 404 });
    };

    globalThis.fetch = fakeFetch;

    // 1. Load a menu preview for Ubuntu (&text=Ubuntu) into the shared cache.
    await Effect.runPromise(
      loadGoogleFontFace({
        family: "Ubuntu",
        italic: false,
        weight: 400,
        previewText: "Ubuntu",
        text: "Ubuntu",
        enabled: true,
        baseUrl: base,
        fetchFn: fakeFetch,
      }),
    );

    expect(googleFontCache.cachedFaceBytes("Ubuntu", "normal")).toBeUndefined();

    // 2. Export Ubuntu at both 400 and 700 using letters absent from "Ubuntu".
    const faces = new Map<string, GoogleExportFace>([
      ["ubuntu|normal|400", { family: "Ubuntu", style: "normal", weight: 400, text: "Zebra 987" }],
      ["ubuntu|normal|700", { family: "Ubuntu", style: "normal", weight: 700, text: "Zebra 987" }],
    ]);

    const embedded = await Effect.runPromise(embedGoogleFaces(faces, { baseUrl: base }));
    expect(embedded.missing).toEqual([]);
    const css = embedded.fonts.map((item) => item.css).join("\n");

    const previewB64 = Buffer.from(previewBytes).toString("base64");
    const w400B64 = Buffer.from(weight400Bytes).toString("base64");
    const w700B64 = Buffer.from(weight700Bytes).toString("base64");

    expect(css).not.toContain(previewB64);
    expect(css).toContain(w400B64);
    expect(css).toContain(w700B64);
    expect(css).toContain("font-weight: 400;");
    expect(css).toContain("font-weight: 700;");
  });

  it("collects bold and explicit-weight text runs even when italic does not change", () => {
    const ubuntu = googleFamilyOf("Ubuntu");

    if (ubuntu === undefined) throw new Error("Expected GoogleFamily");

    const base = newLayer(LayerId.make("weighted"), "Text", {
      x: 0,
      y: 0,
      width: 200,
      height: 40,
    });

    const layer: Layer = {
      ...base,
      text: "Hello bold heavy",
      typography: { ...typographyOf(base), family: ubuntu, weight: 400, italic: false },
      runs: [
        { start: 6, end: 10, bold: true },
        { start: 11, end: 16, weight: 700 },
      ],
    };

    const requests = collectPageGoogleFonts([layer]);
    const weights = requests.map((item) => item.weight).toSorted((a, b) => a - b);
    expect(weights).toEqual([400, 700, 800]);
  });

  it("reports missing Google font families when loading fails or Google Fonts are disabled", async () => {
    const base = "http://127.0.0.1:4322";

    globalThis.fetch = () => Promise.resolve(new Response("Offline", { status: 503 }));

    const faces = new Map<string, GoogleExportFace>([
      ["lora|normal|400", { family: "Lora", style: "normal", weight: 400, text: "Hello" }],
      ["ubuntu|normal|700", { family: "Ubuntu", style: "normal", weight: 700, text: "Bold" }],
    ]);

    const offlineResult = await Effect.runPromise(embedGoogleFaces(faces, { baseUrl: base }));
    expect(offlineResult).toEqual({ fonts: [], missing: ["Lora", "Ubuntu"] });

    await withMockStorage([["draftroom.google-fonts.v1", "false"]], async () => {
      const disabledResult = await Effect.runPromise(embedGoogleFaces(faces, { baseUrl: base }));
      expect(disabledResult).toEqual({ fonts: [], missing: ["Lora", "Ubuntu"] });
    });
  });

  it("omits license comments when exporting a family absent from the catalog", async () => {
    const faceBytes = Uint8Array.from([0x77, 0x4f, 0x46, 0x32, 0x01, 0x02]);
    const base = "http://127.0.0.1:4323";

    globalThis.fetch = async (input) => {
      const url = input instanceof URL ? input.href : input instanceof Request ? input.url : input;

      if (url.includes("/css2?")) {
        return new Response(
          `@font-face { font-family: 'Uncatalogued Specimen'; font-style: normal; font-weight: 400; src: url(${base}/uncatalogued.woff2) format('woff2'); unicode-range: U+0000-00FF; }`,
          { status: 200, headers: { "content-type": "text/css" } },
        );
      }

      return new Response(faceBytes, { status: 200 });
    };

    const faces = new Map<string, GoogleExportFace>([
      [
        "uncatalogued specimen|normal|400",
        { family: "Uncatalogued Specimen", style: "normal", weight: 400, text: "Hello" },
      ],
    ]);

    const result = await Effect.runPromise(embedGoogleFaces(faces, { baseUrl: base }));
    expect(result.missing).toEqual([]);
    expect(result.fonts).toHaveLength(1);
    expect(result.fonts[0]?.license).toBe("");
  });
});
