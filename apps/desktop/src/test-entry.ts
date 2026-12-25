import { app } from "electron";
import { Effect, Option, Predicate } from "effect";
import { startElectronApp } from "./electron-app.ts";
import type { DialogProvider, SaveFileSelection, UnsavedCloseChoice } from "./dialogs.ts";

type TestHarness = {
  readonly queueOpen: (path: string | null) => void;
  readonly queueSave: (selection: string | SaveFileSelection | null) => void;
  readonly queueConfirm: (answer: boolean) => void;
  readonly queueUnsavedClose: (choice: UnsavedCloseChoice) => void;
  readonly externalUrls: () => readonly string[];
};

declare global {
  var draftroomTestHarness: TestHarness | undefined;
}

const openQueue: (string | null)[] = [];

const saveQueue: (string | SaveFileSelection | null)[] = [];

const confirmQueue: boolean[] = [];

const unsavedCloseQueue: UnsavedCloseChoice[] = [];

const externalUrls: string[] = [];

globalThis.draftroomTestHarness = {
  queueOpen(path) {
    openQueue.push(path);
  },
  queueSave(selection) {
    saveQueue.push(selection);
  },
  queueConfirm(answer) {
    confirmQueue.push(answer);
  },
  queueUnsavedClose(choice) {
    unsavedCloseQueue.push(choice);
  },
  externalUrls() {
    return [...externalUrls];
  },
};

const dialogs: DialogProvider = {
  openFile: () =>
    Effect.sync(() => {
      const next = openQueue.shift();

      return Predicate.isString(next) && next.length > 0 ? Option.some(next) : Option.none();
    }),
  saveFile: () =>
    Effect.sync(() => {
      const next = saveQueue.shift();

      if (next === null || next === undefined) return Option.none();

      if (Predicate.isString(next)) return Option.some({ path: next, overwrite: true });

      return Option.some(next);
    }),
  confirm: () => Effect.sync(() => confirmQueue.shift() === true),
  confirmUnsavedClose: () => Effect.sync(() => unsavedCloseQueue.shift() ?? "cancel"),
};

async function boot() {
  try {
    await startElectronApp({
      dialogs,
      openExternal: (url) => {
        externalUrls.push(url);

        return Promise.resolve();
      },
    });
  } catch (error) {
    process.stderr.write(
      (error instanceof Error ? error.message : "Failed to start Draftroom test app.") + "\n",
    );
    app.exit(1);
  }
}

void boot();
