import { join } from "node:path";
import { Redacted } from "effect";
import { expect, it } from "vitest";
import type { ArtworkEncryption } from "./artwork-key.ts";
import { readText } from "./disk.ts";
import { figmaTokenStore } from "./figma-token.ts";
import { fixture } from "./host-fixture.ts";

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
