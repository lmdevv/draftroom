import { join } from "node:path";
import { Redacted } from "effect";
import type { SafeStorage } from "electron";
import type { ArtworkKeyStore } from "@draftroom/editor/server/openrouter";
import { atomicWrite, readText, removeFile } from "./disk.ts";

/** Desktop profile credentials require a real OS keyring, including on Linux. */
export type ArtworkEncryption = Pick<
  SafeStorage,
  | "isAsyncEncryptionAvailable"
  | "getSelectedStorageBackend"
  | "encryptStringAsync"
  | "decryptStringAsync"
>;

/** Keep encrypted bytes separate from settings, file recovery and shared rooms. */
export function artworkKeyStore(directory: string, storage: ArtworkEncryption): ArtworkKeyStore {
  const path = join(directory, "openrouter.enc");

  async function available() {
    if (!(await storage.isAsyncEncryptionAvailable().catch(() => false))) return false;

    if (process.platform !== "linux") return true;
    const backend = storage.getSelectedStorageBackend();

    return backend !== "basic_text" && backend !== "unknown";
  }

  return {
    async read() {
      const raw = await readText(path);

      if (raw === null) return undefined;

      if (!(await available())) throw new Error("Profile keyring unavailable.");
      const value = await storage.decryptStringAsync(Buffer.from(raw, "base64"));

      if (!/^[!-~]{1,1024}$/.test(value.result)) throw new Error("Cannot read encrypted key.");

      return Redacted.make(value.result);
    },
    async write(key) {
      if (!(await available())) return "session";

      const encrypted = await storage
        .encryptStringAsync(Redacted.value(key))
        .catch(() => undefined);

      if (!encrypted) return "session";
      await atomicWrite(path, encrypted.toString("base64"));

      return "encrypted";
    },
    remove: () => removeFile(path),
  };
}
