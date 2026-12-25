import { readDesign } from "@draftroom/core";
import { Effect, Option, Schema } from "effect";
import { basename, join } from "node:path";
import { atomicWrite, listFiles, prepareDirectory, readText, removeFile } from "./disk.ts";
import { disk, type DiskError } from "./window-state.ts";

/** The temporary name used by `atomicWrite`. */
const unfinishedWrite = /^\.[0-9a-f-]{36}\.tmp$/;

/** Persisted per-tab recovery snapshot kept in `<profile>/recovery/`, never overwriting user files. */
const RecoverySnapshot = Schema.Struct({
  tabId: Schema.NonEmptyString,
  title: Schema.String,
  path: Schema.String,
  source: Schema.String,
  dirty: Schema.Boolean,
  conflict: Schema.Boolean,
  diskBaseline: Schema.NullOr(Schema.String),
  savedAt: Schema.Finite,
});

export type RecoveryRecord = typeof RecoverySnapshot.Type;

/** Result of scanning `<profile>/recovery/`, preserving any unreadable files untouched. */
export type RecoveryScan = {
  readonly records: readonly RecoveryRecord[];
  readonly unreadable: readonly string[];
  readonly directory: string;
};

type RecoveryStoreOptions = {
  readonly writeFile?: (path: string, source: string) => Promise<void>;
  readonly removeFile?: (path: string) => Promise<void>;
};

const decodeRecovery = Schema.decodeUnknownOption(Schema.fromJsonString(RecoverySnapshot), {
  onExcessProperty: "error",
});

function recoveryFilePath(directory: string, tabId: string): string {
  const safe = tabId.replaceAll(/[^\w-]/g, "_");

  return join(directory, safe + ".json");
}

/** Manage per-tab crash-recovery copies isolated under `<profile>/recovery` in strict FIFO order. */
export function createRecoveryStore(profileDirectory: string, options: RecoveryStoreOptions = {}) {
  const directory = join(profileDirectory, "recovery");
  const writeSnapshot = options.writeFile ?? atomicWrite;
  const deleteSnapshot = options.removeFile ?? removeFile;
  let queue: Promise<void> = Promise.resolve();

  function enqueue<A>(task: () => Effect.Effect<A, DiskError>): Effect.Effect<A, DiskError> {
    return Effect.suspend(() => {
      const result = queue.then(() => Effect.runPromiseExit(task()));
      queue = result.then(
        () => undefined,
        () => undefined,
      );

      return Effect.promise(() => result).pipe(Effect.flatten);
    });
  }

  const save = (record: RecoveryRecord): Effect.Effect<void, DiskError> =>
    enqueue(
      Effect.fn("recovery.save")(function* () {
        yield* disk("Cannot prepare recovery directory.", () => prepareDirectory(directory));
        const target = recoveryFilePath(directory, record.tabId);
        yield* disk("Cannot write recovery snapshot.", () =>
          writeSnapshot(target, JSON.stringify(record)),
        );
      }),
    );

  const remove = (tabId: string): Effect.Effect<void, DiskError> =>
    enqueue(
      Effect.fn("recovery.remove")(function* () {
        yield* disk("Cannot remove recovery snapshot.", () =>
          deleteSnapshot(recoveryFilePath(directory, tabId)),
        );
      }),
    );

  const removeMany = (tabIds: readonly string[]): Effect.Effect<void, DiskError> =>
    enqueue(
      Effect.fn("recovery.removeMany")(function* () {
        for (const tabId of tabIds) {
          yield* disk("Cannot remove recovery snapshot.", () =>
            deleteSnapshot(recoveryFilePath(directory, tabId)),
          );
        }
      }),
    );

  const scan = (): Effect.Effect<RecoveryScan, DiskError> =>
    enqueue(
      Effect.fn("recovery.scan")(function* () {
        const files = yield* disk("Cannot read recovery directory.", () => listFiles(directory));
        const records: RecoveryRecord[] = [];
        const unreadable: string[] = [];

        for (const file of files) {
          // A killed save leaves its unfinished copy. The last complete recovery file is still there.
          if (unfinishedWrite.test(basename(file))) {
            yield* disk("Cannot remove unfinished recovery file.", () => removeFile(file));
            continue;
          }

          if (!file.endsWith(".json")) continue;

          const raw = yield* disk("Cannot read recovery file.", () => readText(file)).pipe(
            Effect.orElseSucceed(() => null),
          );

          if (raw === null) {
            unreadable.push(file);
            continue;
          }

          const decoded = decodeRecovery(raw);

          if (Option.isNone(decoded)) {
            unreadable.push(file);
            continue;
          }

          const validDesign = yield* Effect.option(readDesign(decoded.value.source));

          if (Option.isNone(validDesign)) {
            unreadable.push(file);
            continue;
          }

          records.push(decoded.value);
        }

        records.sort((a, b) => a.savedAt - b.savedAt);
        unreadable.sort();

        return { records, unreadable, directory };
      }),
    );

  const flush = (): Effect.Effect<void> => Effect.promise(() => queue);

  return { save, remove, removeMany, scan, flush };
}
