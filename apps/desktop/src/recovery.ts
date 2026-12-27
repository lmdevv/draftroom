import { readDesign } from "@draftroom/core";
import { TabFiles } from "@draftroom/editor/desktop-protocol";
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
  /** The other files of the tab. Files of earlier versions only have the open one. */
  files: Schema.optionalKey(TabFiles),
  /** Disk contents by path, as the tab last knew them, for the files that are not open. */
  baselines: Schema.optionalKey(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
});

export type RecoveryRecord = typeof RecoverySnapshot.Type;

/** Whether any file that is not open holds unsaved work. */
export function otherFilesDirty(files: TabFiles | undefined): boolean {
  return files?.files.some((file) => file.dirty) ?? false;
}

/** Whether a recovery file holds unsaved work, in the open file or in another one of the tab. */
export function holdsUnsavedWork(record: RecoveryRecord): boolean {
  return record.dirty || otherFilesDirty(record.files);
}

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
  /** The newest copy of each tab. Older ones that are still waiting are not worth writing. */
  const newest = new Map<string, RecoveryRecord>();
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

  const save = (record: RecoveryRecord): Effect.Effect<void, DiskError> => {
    newest.set(record.tabId, record);

    return enqueue(
      Effect.fn("recovery.save")(function* () {
        if (newest.get(record.tabId) !== record) return;
        newest.delete(record.tabId);
        yield* disk("Cannot prepare recovery directory.", () => prepareDirectory(directory));
        const target = recoveryFilePath(directory, record.tabId);
        yield* disk("Cannot write recovery snapshot.", () =>
          writeSnapshot(target, JSON.stringify(record)),
        );
      }),
    );
  };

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

          const sources = [
            decoded.value.source,
            ...(decoded.value.files?.files.map((item) => item.source) ?? []),
          ];

          const validDesign = yield* Effect.option(
            Effect.forEach(sources, (source) => readDesign(source), { discard: true }),
          );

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
