import { join } from "node:path";
import { Redacted } from "effect";
import { expect, it } from "vitest";
import { artworkKeyStore, type ArtworkEncryption } from "./artwork-key.ts";
import { readText } from "./disk.ts";
import { fixture } from "./host-fixture.ts";

it("reopens the encrypted credential from the private profile and removes it", async () => {
  const temp = await fixture();
  const key = Redacted.make(crypto.randomUUID());
  const encrypted = Buffer.from(crypto.randomUUID());

  const storage: ArtworkEncryption = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptStringAsync: async (value) => {
      expect(value === Redacted.value(key)).toBe(true);

      return encrypted;
    },
    decryptStringAsync: async (bytes) => {
      expect(bytes.equals(encrypted)).toBe(true);

      return { result: Redacted.value(key), shouldReEncrypt: false };
    },
  };

  try {
    const first = artworkKeyStore(temp.root, storage);
    expect(await first.read()).toBeUndefined();
    expect(await first.write(key)).toBe("encrypted");
    expect(
      (await readText(join(temp.root, "openrouter.enc"))) === encrypted.toString("base64"),
    ).toBe(true);
    const next = artworkKeyStore(temp.root, storage);
    const saved = await next.read();
    expect(saved !== undefined && Redacted.value(saved) === Redacted.value(key)).toBe(true);
    expect(JSON.stringify(saved).includes(Redacted.value(key))).toBe(false);
    await next.remove();
    expect(await first.read()).toBeUndefined();

    const unavailable = artworkKeyStore(temp.root, {
      ...storage,
      isAsyncEncryptionAvailable: async () => false,
    });

    expect(await unavailable.write(key)).toBe("session");

    if (process.platform === "linux") {
      const basic = artworkKeyStore(temp.root, {
        ...storage,
        getSelectedStorageBackend: () => "basic_text",
      });

      expect(await basic.write(key)).toBe("session");
    }

    expect(await readText(join(temp.root, "openrouter.enc"))).toBeNull();
  } finally {
    await temp.remove();
  }
});
