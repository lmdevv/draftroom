import { join } from "node:path";
import { Effect, Exit, Redacted, Scope } from "effect";
import { describe, expect, it } from "vitest";
import { createDesktopAiKeyStore, type SafeStorageAdapter } from "./ai-key-store.ts";
import { atomicWrite, lstatPath, readText } from "./disk.ts";
import { startDesktop } from "./host.ts";
import { fixture } from "./host-fixture.ts";

function fakeSafeStorage(available: boolean): SafeStorageAdapter {
  const prefix = "ENC-V1:";

  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) =>
      Buffer.from(prefix + Buffer.from(plainText, "utf8").toString("hex"), "utf8"),
    decryptString: (encrypted: Buffer) => {
      const text = encrypted.toString("utf8");

      if (!text.startsWith(prefix)) throw new Error("Bad ciphertext");

      return Buffer.from(text.slice(prefix.length), "hex").toString("utf8");
    },
  };
}

describe("createDesktopAiKeyStore", () => {
  const secret = "sk-or-v1-desktop-secret-12345";

  it("encrypts the key with safeStorage in the profile folder and restores it across restarts", async () => {
    const temp = await fixture();

    try {
      const storage = fakeSafeStorage(true);

      const first = await Effect.runPromise(
        createDesktopAiKeyStore({ directory: temp.root, safeStorage: storage, envKey: undefined }),
      );

      expect(first.getStatus()).toEqual({
        configured: false,
        source: "none",
        encryptionAvailable: true,
      });

      const afterSet = await Effect.runPromise(first.setKey(Redacted.make(secret)));
      expect(afterSet).toEqual({
        configured: true,
        source: "encrypted",
        encryptionAvailable: true,
      });

      const keyPath = join(temp.root, "openrouter-key.enc");
      const rawFile = await readText(keyPath);
      expect(rawFile).not.toBeNull();
      expect(rawFile).not.toContain(secret);
      const info = await lstatPath(keyPath);
      expect(info).not.toBeNull();

      if (info !== null) expect(info.mode & 0o777).toBe(0o600);

      // Restart with a fresh store instance reads and decrypts the persisted key
      const second = await Effect.runPromise(
        createDesktopAiKeyStore({ directory: temp.root, safeStorage: storage, envKey: undefined }),
      );

      expect(second.getStatus()).toEqual({
        configured: true,
        source: "encrypted",
        encryptionAvailable: true,
      });
      const restored = second.getKey();
      expect(restored).toBeDefined();

      if (restored !== undefined) expect(Redacted.value(restored)).toBe(secret);

      // Removing clears memory and deletes the encrypted file
      const afterClear = await Effect.runPromise(second.clearKey);
      expect(afterClear).toEqual({
        configured: false,
        source: "none",
        encryptionAvailable: true,
      });
      expect(await readText(keyPath)).toBeNull();
    } finally {
      await temp.remove();
    }
  });

  it("refuses to write plaintext when safeStorage encryption is unavailable and keeps key in memory only", async () => {
    const temp = await fixture();

    try {
      const storage = fakeSafeStorage(false);

      const store = await Effect.runPromise(
        createDesktopAiKeyStore({ directory: temp.root, safeStorage: storage, envKey: undefined }),
      );

      const status = await Effect.runPromise(store.setKey(Redacted.make(secret)));
      expect(status.configured).toBe(true);
      expect(status.source).toBe("memory");
      expect(status.encryptionAvailable).toBe(false);
      expect(status.persistenceWarning).toMatch(/memory|not saved/i);

      // Verify NO file was written to disk
      expect(await readText(join(temp.root, "openrouter-key.enc"))).toBeNull();
      const loaded = store.getKey();
      expect(loaded !== undefined ? Redacted.value(loaded) : undefined).toBe(secret);
    } finally {
      await temp.remove();
    }
  });

  it("handles corrupt encrypted files without crashing startup and integrates with desktop host", async () => {
    const temp = await fixture();

    try {
      await atomicWrite(join(temp.root, "openrouter-key.enc"), "{corrupt");
      const storage = fakeSafeStorage(true);
      const seenAuth: string[] = [];

      const scope = Scope.makeUnsafe();

      const host = await Effect.runPromise(
        Scope.provide(
          startDesktop(temp.root, temp.dist, {
            preferredPort: 0,
            safeStorage: storage,
            aiProvider: {
              fetch: async (url, init) => {
                const headers = new Headers(init?.headers);
                const auth = headers.get("Authorization");

                if (auth !== null) seenAuth.push(auth);

                if (url.endsWith("/images/models")) {
                  return new Response(JSON.stringify({ data: [] }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                  });
                }

                return new Response(
                  JSON.stringify({
                    created: 1,
                    data: [
                      {
                        b64_json:
                          "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP4z8DwHwyZGBgYGBgAAgAB/wL+9m0AAAAASUVORK5CYII=",
                        media_type: "image/png",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                );
              },
            },
          }),
          scope,
        ),
      );

      try {
        const origin = host.origin;

        // Status reports corrupt file warning cleanly
        const initialStatus = await fetch(origin + "/api/ai/status", {
          headers: { origin },
        });

        expect(initialStatus.status).toBe(200);
        expect(await initialStatus.json()).toMatchObject({
          configured: false,
          source: "none",
          encryptionAvailable: true,
        });

        // Cross-origin rejected
        expect(
          (
            await fetch(origin + "/api/ai/key", {
              method: "POST",
              headers: { origin: "https://evil.example", "Content-Type": "application/json" },
              body: JSON.stringify({ key: secret }),
            })
          ).status,
        ).toBe(403);

        // Same-origin sets encrypted key and calls fixed https://openrouter.ai/api/v1/images
        const setRes = await fetch(origin + "/api/ai/key", {
          method: "POST",
          headers: { origin, "Content-Type": "application/json" },
          body: JSON.stringify({ key: secret }),
        });

        expect(setRes.status).toBe(200);
        expect(await setRes.json()).toMatchObject({ configured: true, source: "encrypted" });

        const genRes = await fetch(origin + "/api/ai/generate", {
          method: "POST",
          headers: { origin, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "openai/gpt-image-2.6-flare",
            prompt: "Harbor lighthouse",
          }),
        });

        expect(genRes.status).toBe(200);
        expect(seenAuth).toEqual(["Bearer " + secret]);
        expect(await genRes.json()).toMatchObject({
          kind: "raster",
          mediaType: "image/png",
          width: 2,
          height: 2,
        });
      } finally {
        await Effect.runPromise(Scope.close(scope, Exit.void));
      }
    } finally {
      await temp.remove();
    }
  });
});
