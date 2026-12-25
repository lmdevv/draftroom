import { Effect, Predicate } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGoogleFontCache } from "./google-fonts-cache.ts";
import { GoogleFontLoadError, loadGoogleFontFace } from "./google-fonts-loader.ts";

const offlineFetch: typeof fetch = () => Promise.reject(new Error("Offline"));

type StoredRecord = {
  readonly url: string;
  readonly bytes?: Uint8Array;
};

type BackingStores = Map<string, Map<string, StoredRecord>>;

type MockIdbRequest<T> = {
  result: T | undefined;
  readonly addEventListener: (type: string, cb: () => void) => void;
};

function makeMockRequest<T>(run: () => T): MockIdbRequest<T> {
  const listeners = new Map<string, (() => void)[]>();

  const req: MockIdbRequest<T> = {
    result: undefined,
    addEventListener(type: string, cb: () => void) {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    },
  };

  queueMicrotask(() => {
    try {
      req.result = run();

      for (const cb of listeners.get("success") ?? []) cb();
    } catch {
      for (const cb of listeners.get("error") ?? []) cb();
    }
  });

  return req;
}

/** Minimal in-memory IndexedDB shim preserving stores across simulated reloads. */
function installMockIndexedDb(backing: BackingStores) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");

  function makeDb() {
    return {
      objectStoreNames: {
        contains: (name: string) => backing.has(name),
      },
      createObjectStore: (name: string) => {
        if (!backing.has(name)) backing.set(name, new Map());
      },
      transaction: (storeNames: string | readonly string[]) => {
        const listeners = new Map<string, (() => void)[]>();
        const allowed = Predicate.isString(storeNames) ? [storeNames] : storeNames;
        let scheduled = false;

        function scheduleComplete() {
          if (scheduled) return;
          scheduled = true;

          queueMicrotask(() => {
            for (const cb of listeners.get("complete") ?? []) cb();
          });
        }

        return {
          addEventListener(type: string, cb: () => void) {
            const list = listeners.get(type) ?? [];
            list.push(cb);
            listeners.set(type, list);
          },
          objectStore: (name: string) => {
            if (!allowed.includes(name)) throw new Error("Store not in transaction: " + name);
            let store = backing.get(name);

            if (store === undefined) {
              store = new Map();
              backing.set(name, store);
            }

            const target = store;

            return {
              get: (key: string) => makeMockRequest(() => target.get(key)),
              getAll: () => makeMockRequest(() => Array.from(target.values())),
              put: (value: StoredRecord) => {
                target.set(value.url, value);
                scheduleComplete();
              },
              delete: (key: string) => {
                target.delete(key);
                scheduleComplete();
              },
              clear: () => {
                target.clear();
                scheduleComplete();
              },
            };
          },
        };
      },
    };
  }

  const fakeIdb = {
    open: () => {
      const listeners = new Map<string, (() => void)[]>();
      const db = makeDb();

      const req = {
        result: db,
        addEventListener(type: string, cb: () => void) {
          const list = listeners.get(type) ?? [];
          list.push(cb);
          listeners.set(type, list);
        },
      };

      queueMicrotask(() => {
        for (const cb of listeners.get("upgradeneeded") ?? []) cb();

        for (const cb of listeners.get("success") ?? []) cb();
      });

      return req;
    },
  };

  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: fakeIdb,
  });

  return () => {
    if (descriptor !== undefined) {
      Object.defineProperty(globalThis, "indexedDB", descriptor);
    } else {
      Reflect.deleteProperty(globalThis, "indexedDB");
    }
  };
}

describe("Google Fonts bounded cache and privacy loader", () => {
  let restoreIdb: (() => void) | undefined;

  afterEach(() => {
    restoreIdb?.();
    restoreIdb = undefined;
  });

  it("enforces the byte limit across reloads and evicts stale stylesheets from IndexedDB", async () => {
    const backing: BackingStores = new Map();
    restoreIdb = installMockIndexedDb(backing);

    const limit = 1150;
    const first = createGoogleFontCache({ maxBytes: limit, persistent: true });

    await Effect.runPromise(
      first.putStylesheet({
        url: "http://127.0.0.1:9000/css2?family=Alpha",
        accessedAt: 100,
        faces: [
          {
            family: "Alpha",
            style: "normal",
            weight: "400",
            url: "http://127.0.0.1:9000/alpha.woff2",
          },
        ],
      }),
    );

    await Effect.runPromise(
      first.putFace({
        url: "http://127.0.0.1:9000/alpha.woff2",
        family: "Alpha",
        style: "normal",
        weight: "400",
        bytes: new Uint8Array(400),
        accessedAt: 100,
      }),
    );

    await Effect.runPromise(
      first.putStylesheet({
        url: "http://127.0.0.1:9000/css2?family=Beta",
        accessedAt: 200,
        faces: [
          {
            family: "Beta",
            style: "normal",
            weight: "400",
            url: "http://127.0.0.1:9000/beta.woff2",
          },
        ],
      }),
    );

    await Effect.runPromise(
      first.putFace({
        url: "http://127.0.0.1:9000/beta.woff2",
        family: "Beta",
        style: "normal",
        weight: "400",
        bytes: new Uint8Array(300),
        accessedAt: 200,
      }),
    );

    // Simulate a page reload by constructing a brand-new cache against the same IndexedDB stores.
    const reloaded = createGoogleFontCache({ maxBytes: limit, persistent: true });

    await Effect.runPromise(
      reloaded.putStylesheet({
        url: "http://127.0.0.1:9000/css2?family=Gamma",
        accessedAt: 300,
        faces: [
          {
            family: "Gamma",
            style: "normal",
            weight: "400",
            url: "http://127.0.0.1:9000/gamma.woff2",
          },
        ],
      }),
    );

    await Effect.runPromise(
      reloaded.putFace({
        url: "http://127.0.0.1:9000/gamma.woff2",
        family: "Gamma",
        style: "normal",
        weight: "400",
        bytes: new Uint8Array(450),
        accessedAt: 300,
      }),
    );

    const storedFaces = backing.get("faces") ?? new Map<string, StoredRecord>();
    const storedSheets = backing.get("stylesheets") ?? new Map<string, StoredRecord>();

    let persistedFaceBytes = 0;

    for (const entry of storedFaces.values()) {
      if (entry.bytes !== undefined) persistedFaceBytes += entry.bytes.byteLength;
    }

    let persistedSheetBytes = 0;

    for (const entry of storedSheets.values()) {
      persistedSheetBytes += new TextEncoder().encode(JSON.stringify(entry)).byteLength;
    }

    expect(persistedFaceBytes + persistedSheetBytes).toBeLessThanOrEqual(limit);
    expect(reloaded.totalBytes()).toBeLessThanOrEqual(limit);
    expect(storedFaces.has("http://127.0.0.1:9000/alpha.woff2")).toBe(false);
    expect(storedSheets.has("http://127.0.0.1:9000/css2?family=Alpha")).toBe(false);
    expect(storedFaces.has("http://127.0.0.1:9000/gamma.woff2")).toBe(true);
    expect(storedSheets.has("http://127.0.0.1:9000/css2?family=Gamma")).toBe(true);
  });

  it("does not rewrite a font on every read just to record its last use", async () => {
    const backing: BackingStores = new Map();
    restoreIdb = installMockIndexedDb(backing);
    const cache = createGoogleFontCache({ persistent: true });
    const url = "http://127.0.0.1:9000/alpha.woff2";

    await Effect.runPromise(
      cache.putFace({
        url,
        family: "Alpha",
        style: "normal",
        weight: "400",
        bytes: new Uint8Array(400),
        accessedAt: 100,
      }),
    );

    const store = backing.get("faces");

    if (store === undefined) throw new Error("Expected a saved font");
    const writes = vi.spyOn(store, "set");

    await Effect.runPromise(cache.getFace(url));
    expect(writes).toHaveBeenCalledTimes(1);
    await Effect.runPromise(cache.getFace(url));
    await Effect.runPromise(cache.getFace(url));
    expect(writes).toHaveBeenCalledTimes(1);
  });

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
