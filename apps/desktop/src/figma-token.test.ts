import { join } from "node:path";
import { Redacted } from "effect";
import { expect, it } from "vitest";
import type { ArtworkEncryption } from "./artwork-key.ts";
import { readText } from "./disk.ts";
import { figmaTokenStore } from "./figma-token.ts";
import { fixture, makeDir, writeFixture } from "./host-fixture.ts";

it("encrypts, reads and removes a remembered Figma token and refuses when protected storage is unavailable", async () => {
  const temp = await fixture();
  const token = Redacted.make("figd_test_keyring_token_12345");
  const sealed = Buffer.from("encrypted-bytes-opaque");

  const storage: ArtworkEncryption = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptStringAsync: async (value) => {
      expect(value).toBe(Redacted.value(token));

      return sealed;
    },
    decryptStringAsync: async (bytes) => {
      expect(bytes.equals(sealed)).toBe(true);

      return { result: Redacted.value(token), shouldReEncrypt: false };
    },
  };

  try {
    const store = figmaTokenStore(temp.root, storage);
    expect(await store.isAvailable()).toBe(true);
    expect(await store.read()).toBeUndefined();
    expect(await store.write(token)).toBe(true);

    const diskContent = await readText(join(temp.root, "figma-token.enc"));
    expect(diskContent).toBe(sealed.toString("base64"));
    expect(diskContent ?? "").not.toContain(Redacted.value(token));

    const reopened = figmaTokenStore(temp.root, storage);
    const loaded = await reopened.read();
    expect(loaded !== undefined && Redacted.value(loaded) === Redacted.value(token)).toBe(true);

    await reopened.remove();
    expect(await store.read()).toBeUndefined();
    expect(await readText(join(temp.root, "figma-token.enc"))).toBeNull();

    const unavailable = figmaTokenStore(temp.root, {
      ...storage,
      isAsyncEncryptionAvailable: async () => false,
    });

    expect(await unavailable.isAvailable()).toBe(false);
    expect(await unavailable.write(token)).toBe(false);

    if (process.platform === "linux") {
      const basic = figmaTokenStore(temp.root, {
        ...storage,
        getSelectedStorageBackend: () => "basic_text",
      });

      expect(await basic.isAvailable()).toBe(false);
      expect(await basic.write(token)).toBe(false);
    }

    expect(await readText(join(temp.root, "figma-token.enc"))).toBeNull();
  } finally {
    await temp.remove();
  }
});

it("still offers a damaged token for removal and tells when it cannot be removed", async () => {
  const temp = await fixture();
  const path = join(temp.root, "figma-token.enc");

  const store = figmaTokenStore(temp.root, {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptStringAsync: () => Promise.reject(new Error("The keyring is locked")),
    decryptStringAsync: () => Promise.reject(new Error("Not a token of this keyring")),
  });

  try {
    expect(await store.saved()).toBe(false);
    expect(await store.write(Redacted.make("figd_refused"))).toBe(false);
    expect(await store.saved()).toBe(false);

    await writeFixture(path, "damaged");
    expect(await store.read()).toBeUndefined();
    expect(await store.saved()).toBe(true);
    await store.remove();
    expect(await store.saved()).toBe(false);

    // A folder in place of the file can neither be read nor removed like a file.
    await makeDir(path);
    expect(await store.read()).toBeUndefined();
    expect(await store.saved()).toBe(true);
    await expect(store.remove()).rejects.toThrow();
    expect(await store.saved()).toBe(true);
  } finally {
    await temp.remove();
  }
});
