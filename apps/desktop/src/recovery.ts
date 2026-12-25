import { readDesign } from "@draftroom/core";
import { Effect, Option, Schema } from "effect";
import { join } from "node:path";
import { atomicWrite, listFiles, prepareDirectory, readText, removeFile } from "./disk.ts";
import { disk } from "./window-state.ts";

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

const decodeRecovery = Schema.decodeUnknownOption(Schema.fromJsonString(RecoverySnapshot), {
  onExcessProperty: "error",
});

function recoveryFilePath(directory: string, tabId: string): string {
  const safe = tabId.replaceAll(/[^\w-]/g, "_");

  return join(directory, safe + ".json");
}

/** Manage per-tab crash-recovery copies isolated under `<profile>/recovery`. */
export function createRecoveryStore(profileDirectory: string) {
  const directory = join(profileDirectory, "recovery");

  const save = Effect.fn("recovery.save")(function* (record: RecoveryRecord) {
    yield* disk("Cannot prepare recovery directory.", () => prepareDirectory(directory));
    const target = recoveryFilePath(directory, record.tabId);
    yield* disk("Cannot write recovery snapshot.", () =>
      atomicWrite(target, JSON.stringify(record)),
    );
  });

  const remove = Effect.fn("recovery.remove")(function* (tabId: string) {
    yield* disk("Cannot remove recovery snapshot.", () =>
      removeFile(recoveryFilePath(directory, tabId)),
    );
  });

  const list = Effect.fn("recovery.list")(function* () {
    const files = yield* disk("Cannot read recovery directory.", () => listFiles(directory));
    const records: RecoveryRecord[] = [];

    for (const file of files) {
      if (!file.endsWith(".json")) continue;

      const raw = yield* disk("Cannot read recovery file.", () => readText(file)).pipe(
        Effect.orElseSucceed(() => null),
      );

      if (raw === null) continue;
      const decoded = decodeRecovery(raw);

      if (Option.isNone(decoded)) continue;
      const validDesign = yield* Effect.option(readDesign(decoded.value.source));

      if (Option.isNone(validDesign)) continue;
      records.push(decoded.value);
    }

    records.sort((a, b) => a.savedAt - b.savedAt);

    return records;
  });

  const clearAll = Effect.fn("recovery.clearAll")(function* () {
    const files = yield* disk("Cannot read recovery directory.", () => listFiles(directory));
    yield* Effect.forEach(files, (file) =>
      disk("Cannot remove recovery file.", () => removeFile(file)),
    );
  });

  return { save, remove, list, clearAll };
}
