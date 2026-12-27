import { join } from "node:path";
import { Effect, Option, Redacted, Schema, Semaphore } from "effect";
import {
  AiKeyStoreError,
  readEnvOpenRouterKey,
  type AiKeyStatus,
  type AiKeyStore,
} from "@draftroom/editor/server/ai-provider";
import { atomicWrite, prepareDirectory, readText, removeFile } from "./disk.ts";

/** Subset of Electron's `safeStorage` API injected by the desktop shell or faked in tests. */
export interface SafeStorageAdapter {
  readonly isEncryptionAvailable: () => boolean;
  readonly encryptString: (plainText: string) => Uint8Array;
  readonly decryptString: (encrypted: Buffer) => string;
}

const EncryptedKeyRecord = Schema.Struct({
  version: Schema.Literal(1),
  cipher: Schema.NonEmptyString,
});

const decodeEncryptedRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(EncryptedKeyRecord),
  { onExcessProperty: "error" },
);

const keyFilename = "openrouter-key.enc";

const unencryptedSessionWarning =
  "OS encryption is unavailable. Your OpenRouter key is kept in memory for this session only and was not saved to disk.";

/**
 * Create a desktop OpenRouter key store backed by Electron `safeStorage` inside the private
 * profile directory. Refuses to write plaintext to disk when OS encryption is unavailable.
 */
export const createDesktopAiKeyStore = Effect.fn("desktop.aiKeyStore")(function* (options: {
  readonly directory: string;
  readonly safeStorage?: SafeStorageAdapter | undefined;
  readonly envKey?: Redacted.Redacted | undefined;
  readonly env?: Readonly<Record<string, string | undefined>>;
}) {
  const keyPath = join(options.directory, keyFilename);

  const envKey = "envKey" in options ? options.envKey : readEnvOpenRouterKey(options.env);

  const storage = options.safeStorage;
  const canEncrypt = (): boolean => storage?.isEncryptionAvailable() === true;

  let storedKey: Redacted.Redacted | undefined;
  let storedEncrypted = false;
  let loadWarning: string | undefined;

  // Attempt to load an existing encrypted key on startup without ever crashing desktop boot.
  const raw = yield* Effect.tryPromise({
    try: () => readText(keyPath),
    catch: () => null,
  });

  if (raw !== null) {
    if (!canEncrypt() || storage === undefined) {
      loadWarning =
        "A saved OpenRouter key could not be unlocked because OS encryption is currently unavailable.";
    } else {
      const parsed = decodeEncryptedRecord(raw);

      if (Option.isSome(parsed)) {
        const decrypted = yield* Effect.try({
          try: () => storage.decryptString(Buffer.from(parsed.value.cipher, "base64")).trim(),
          catch: () => "decrypt-failed" as const,
        }).pipe(Effect.option);

        if (Option.isSome(decrypted) && decrypted.value.length > 0) {
          storedKey = Redacted.make(decrypted.value);
          storedEncrypted = true;
        } else {
          loadWarning =
            "Saved OpenRouter key could not be decrypted. Enter a key again to replace it.";
        }
      } else {
        loadWarning = "Saved OpenRouter key file is unreadable. Enter a key again to replace it.";
      }
    }
  }

  const lock = Semaphore.makeUnsafe(1);

  function getStatus(): AiKeyStatus {
    const encryptionAvailable = canEncrypt();

    if (storedKey !== undefined) {
      return {
        configured: true,
        source: storedEncrypted ? "encrypted" : "memory",
        encryptionAvailable,
        ...(!storedEncrypted && { persistenceWarning: unencryptedSessionWarning }),
      };
    }

    if (envKey !== undefined) {
      return {
        configured: true,
        source: "env",
        encryptionAvailable,
        ...(loadWarning !== undefined && { persistenceWarning: loadWarning }),
      };
    }

    return {
      configured: false,
      source: "none",
      encryptionAvailable,
      ...(loadWarning !== undefined && { persistenceWarning: loadWarning }),
    };
  }

  const store: AiKeyStore = {
    getKey: () => storedKey ?? envKey,
    getStatus,
    setKey: (key) =>
      lock.withPermit(
        Effect.gen(function* () {
          if (storage !== undefined && canEncrypt()) {
            const encrypted = yield* Effect.try({
              try: () => Buffer.from(storage.encryptString(Redacted.value(key))).toString("base64"),
              catch: () =>
                new AiKeyStoreError({
                  message: "Could not encrypt the OpenRouter API key with OS storage.",
                }),
            });

            yield* Effect.tryPromise({
              try: async () => {
                await prepareDirectory(options.directory);
                await atomicWrite(keyPath, JSON.stringify({ version: 1, cipher: encrypted }));
              },
              catch: () =>
                new AiKeyStoreError({
                  message: "Could not save the encrypted OpenRouter API key.",
                }),
            });

            storedKey = key;
            storedEncrypted = true;
            loadWarning = undefined;

            return getStatus();
          }

          // Refuse to write plaintext to disk when encryption is unavailable; keep in memory only.
          storedKey = key;
          storedEncrypted = false;
          loadWarning = undefined;

          return getStatus();
        }),
      ),
    clearKey: lock.withPermit(
      Effect.gen(function* () {
        yield* Effect.tryPromise({
          try: () => removeFile(keyPath),
          catch: () =>
            new AiKeyStoreError({
              message: "Could not remove the saved OpenRouter API key.",
            }),
        });

        storedKey = undefined;
        storedEncrypted = false;
        loadWarning = undefined;

        return getStatus();
      }),
    ),
  };

  return store;
});
