import { app } from "electron";
import { Effect, Option, Predicate } from "effect";
import type { ArtworkEncryption } from "./artwork-key.ts";
import { startElectronApp } from "./electron-app.ts";
import type { DialogProvider, SaveFileSelection, UnsavedCloseChoice } from "./dialogs.ts";
import type { TabContextMenuItem } from "./menu-template.ts";

type ContextMenuSnapshotItem = {
  readonly label: string;
  readonly enabled: boolean;
};

type QueuedSaveSelection =
  | string
  | (SaveFileSelection & { readonly delayMs?: number })
  | { readonly path: null; readonly delayMs?: number }
  | null;

type QueuedUnsavedClose =
  | UnsavedCloseChoice
  | { readonly choice: UnsavedCloseChoice; readonly delayMs?: number };

type TestHarness = {
  readonly queueOpen: (path: string | null) => void;
  readonly queueFolder: (path: string | null) => void;
  readonly queueSave: (selection: QueuedSaveSelection) => void;
  readonly queueConfirm: (answer: boolean) => void;
  readonly queueUnsavedClose: (choice: QueuedUnsavedClose) => void;
  readonly externalUrls: () => readonly string[];
  readonly infoDialogs: () => readonly {
    readonly title: string;
    readonly message: string;
    readonly detail: string;
  }[];
  readonly confirmDialogs: () => readonly {
    readonly message: string;
    readonly detail?: string;
  }[];
  readonly lastContextMenu: () => readonly ContextMenuSnapshotItem[];
  readonly clickContextMenu: (label: string) => boolean;
};

declare global {
  var draftroomTestHarness: TestHarness | undefined;
}

const openQueue: (string | null)[] = [];

const folderQueue: (string | null)[] = [];

const saveQueue: QueuedSaveSelection[] = [];

const confirmQueue: boolean[] = process.env.DRAFTROOM_TEST_CONFIRM_STARTUP === "1" ? [true] : [];

/** A held question stays open until the test answers it, as a real dialog does. */
const holdConfirm = process.env.DRAFTROOM_TEST_HOLD_CONFIRM === "1";

const heldConfirms: ((answer: boolean) => void)[] = [];

const unsavedCloseQueue: QueuedUnsavedClose[] = [];

const externalUrls: string[] = [];

const infoDialogs: {
  readonly title: string;
  readonly message: string;
  readonly detail: string;
}[] = [];

const confirmDialogs: {
  readonly message: string;
  readonly detail?: string;
}[] = [];

let currentContextMenu: readonly TabContextMenuItem[] = [];

globalThis.draftroomTestHarness = {
  queueOpen(path) {
    openQueue.push(path);
  },
  queueFolder(path) {
    folderQueue.push(path);
  },
  queueSave(selection) {
    saveQueue.push(selection);
  },
  queueConfirm(answer) {
    const held = heldConfirms.shift();

    if (held === undefined) confirmQueue.push(answer);
    else held(answer);
  },
  queueUnsavedClose(choice) {
    unsavedCloseQueue.push(choice);
  },
  externalUrls() {
    return [...externalUrls];
  },
  infoDialogs() {
    return [...infoDialogs];
  },
  confirmDialogs() {
    return [...confirmDialogs];
  },
  lastContextMenu() {
    return currentContextMenu.flatMap((item) =>
      item.type === "normal" ? [{ label: item.label, enabled: item.enabled }] : [],
    );
  },
  clickContextMenu(label) {
    const match = currentContextMenu.find((item) => item.type === "normal" && item.label === label);

    if (match === undefined || match.type !== "normal" || !match.enabled) return false;
    match.onClick();

    return true;
  },
};

const dialogs: DialogProvider = {
  openFile: () =>
    Effect.sync(() => {
      const next = openQueue.shift();

      return Predicate.isString(next) && next.length > 0 ? Option.some(next) : Option.none();
    }),
  saveFile: () =>
    Effect.promise(async () => {
      const next = saveQueue.shift();

      if (next === null || next === undefined) return Option.none();

      if (Predicate.isString(next)) return Option.some({ path: next, overwrite: true });

      if (next.delayMs !== undefined && next.delayMs > 0) {
        await new Promise((done) => setTimeout(done, next.delayMs));
      }

      if (next.path === null) return Option.none();

      return Option.some({ path: next.path, overwrite: next.overwrite });
    }),
  chooseFolder: () => Effect.sync(() => Option.fromNullishOr(folderQueue.shift())),
  confirm: (_parent, options) =>
    Effect.promise(async () => {
      confirmDialogs.push({
        message: options.message,
        ...(options.detail !== undefined && { detail: options.detail }),
      });

      const answer = confirmQueue.shift();

      if (answer !== undefined || !holdConfirm) return answer === true;

      return await new Promise<boolean>((done) => {
        heldConfirms.push(done);
      });
    }),
  confirmUnsavedClose: () =>
    Effect.promise(async () => {
      const next = unsavedCloseQueue.shift();

      if (next === undefined) return "cancel" as const;

      if (Predicate.isString(next)) return next;

      if (next.delayMs !== undefined && next.delayMs > 0) {
        await new Promise((done) => setTimeout(done, next.delayMs));
      }

      return next.choice;
    }),
  showInfo: (_parent, options) =>
    Effect.sync(() => {
      infoDialogs.push({
        title: options.title,
        message: options.message,
        detail: options.detail,
      });
    }),
};

function testKeyringOverride(): ArtworkEncryption | undefined {
  const mode = process.env.DRAFTROOM_TEST_KEYRING;

  if (mode === "1") {
    return {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => "gnome_libsecret",
      encryptStringAsync: async (value) => Buffer.from("test-sealed:" + value, "utf8"),
      decryptStringAsync: async (bytes) => {
        const text = bytes.toString("utf8");

        if (!text.startsWith("test-sealed:")) throw new Error("Invalid test ciphertext");

        return { result: text.slice("test-sealed:".length), shouldReEncrypt: false };
      },
    };
  }

  if (mode === "0") {
    return {
      isAsyncEncryptionAvailable: async () => false,
      getSelectedStorageBackend: () => "basic_text",
      encryptStringAsync: async () => {
        throw new Error("Keyring unavailable");
      },
      decryptStringAsync: async () => {
        throw new Error("Keyring unavailable");
      },
    };
  }

  return undefined;
}

async function boot() {
  const artworkEncryption = testKeyringOverride();
  const figmaBaseUrl = process.env.DRAFTROOM_TEST_FIGMA_URL;

  try {
    await startElectronApp({
      dialogs,
      openExternal: (url) => {
        externalUrls.push(url);

        return Promise.resolve();
      },
      popupMenu: (_win, items) => {
        currentContextMenu = items;
      },
      ...(artworkEncryption !== undefined && { artworkEncryption }),
      ...(figmaBaseUrl !== undefined && figmaBaseUrl.length > 0 && { figmaBaseUrl }),
    });
  } catch (error) {
    process.stderr.write(
      (error instanceof Error ? error.message : "Failed to start Draftroom test app.") + "\n",
    );
    app.exit(1);
  }
}

void boot();
