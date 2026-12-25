import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { googleFontCache } from "./google-fonts-cache.ts";
import { embedGoogleFaces, type GoogleExportFace } from "./google-fonts-export.ts";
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
      expect(embedded).toEqual([]);
    });

    await withMockStorage([["draftroom.google-fonts.v1", "true"]], async () => {
      expect(isGoogleFontsEnabled()).toBe(true);
    });

    await withMockStorage([], async () => {
      expect(isGoogleFontsEnabled()).toBe(true);
    });
  });
});
