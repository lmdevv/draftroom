import { join } from "node:path";
import { Redacted } from "effect";
import type { ArtworkEncryption } from "./artwork-key.ts";
import { atomicWrite, readText, removeFile } from "./disk.ts";

/** Protected OS keyring store for an optional desktop Figma personal access token. */
export interface FigmaTokenStore {
  readonly isAvailable: () => Promise<boolean>;
  readonly read: () => Promise<Redacted.Redacted | undefined>;
  readonly write: (token: Redacted.Redacted) => Promise<boolean>;
  readonly remove: () => Promise<void>;
}

/**
 * Keep encrypted Figma token bytes in the private desktop profile, separate from settings,
 * documents, recovery files, and shared rooms. Uses the same OS keyring requirement as the
 * artwork key (rejecting plaintext Linux backends).
 */
export function figmaTokenStore(directory: string, storage: ArtworkEncryption): FigmaTokenStore {
  const path = join(directory, "figma-token.enc");

  async function isAvailable(): Promise<boolean> {
    if (!(await storage.isAsyncEncryptionAvailable().catch(() => false))) return false;

    if (process.platform !== "linux") return true;
    const backend = storage.getSelectedStorageBackend();

    return backend !== "basic_text" && backend !== "unknown";
  }

  return {
    isAvailable,
    async read() {
      const raw = await readText(path);

      if (raw === null) return undefined;

      if (!(await isAvailable())) return undefined;

      try {
        const value = await storage.decryptStringAsync(Buffer.from(raw, "base64"));

        if (!/^[!-~]{1,1024}$/.test(value.result)) return undefined;

        return Redacted.make(value.result);
      } catch {
        return undefined;
      }
    },
    async write(token) {
      if (!(await isAvailable())) return false;
      const secret = Redacted.value(token).trim();

      if (!/^[!-~]{1,1024}$/.test(secret)) return false;

      const encrypted = await storage.encryptStringAsync(secret).catch(() => undefined);

      if (!encrypted) return false;
      await atomicWrite(path, encrypted.toString("base64"));

      return true;
    },
    remove: () => removeFile(path),
  };
}
