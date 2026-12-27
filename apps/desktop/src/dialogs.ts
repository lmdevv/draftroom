import { dialog, type BrowserWindow } from "electron";
import { Effect, Option } from "effect";
import { ensureDraftroomExtension } from "./ipc.ts";

type OpenFileDialogOptions = {
  readonly defaultPath?: string;
};

type SaveFileDialogOptions = {
  readonly defaultPath?: string;
};

export type SaveFileSelection = {
  readonly path: string;
  readonly overwrite: boolean;
};

type ConfirmDialogOptions = {
  readonly message: string;
  readonly detail?: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
};

export type UnsavedCloseChoice = "save" | "discard" | "cancel";

type UnsavedCloseDialogOptions = {
  readonly message: string;
  readonly detail?: string;
};

type InfoDialogOptions = {
  readonly title: string;
  readonly message: string;
  readonly detail: string;
};

/** OS file and confirmation dialog surface, injectable so automated tests can supply paths. */
export type DialogProvider = {
  readonly openFile: (
    parent: BrowserWindow | undefined,
    options: OpenFileDialogOptions,
  ) => Effect.Effect<Option.Option<string>>;
  readonly saveFile: (
    parent: BrowserWindow | undefined,
    options: SaveFileDialogOptions,
  ) => Effect.Effect<Option.Option<SaveFileSelection>>;
  /** The folder that receives every file of a batch export. */
  readonly chooseFolder: (
    parent: BrowserWindow | undefined,
  ) => Effect.Effect<Option.Option<string>>;
  readonly confirm: (
    parent: BrowserWindow | undefined,
    options: ConfirmDialogOptions,
  ) => Effect.Effect<boolean>;
  readonly confirmUnsavedClose: (
    parent: BrowserWindow | undefined,
    options: UnsavedCloseDialogOptions,
  ) => Effect.Effect<UnsavedCloseChoice>;
  readonly showInfo?: (
    parent: BrowserWindow | undefined,
    options: InfoDialogOptions,
  ) => Effect.Effect<void>;
};

const documentFilters = [{ name: "Draftroom Documents", extensions: ["draftroom"] }];

/** Native OS dialogs backed by Electron's `dialog` module. */
export function electronDialogs(): DialogProvider {
  return {
    openFile: (parent, options) =>
      Effect.tryPromise({
        try: async () => {
          const dialogOptions =
            options.defaultPath !== undefined && options.defaultPath.length > 0
              ? {
                  title: "Open Draftroom Document",
                  defaultPath: options.defaultPath,
                  properties: ["openFile" as const],
                  filters: documentFilters,
                }
              : {
                  title: "Open Draftroom Document",
                  properties: ["openFile" as const],
                  filters: documentFilters,
                };

          const result =
            parent !== undefined
              ? await dialog.showOpenDialog(parent, dialogOptions)
              : await dialog.showOpenDialog(dialogOptions);

          if (result.canceled) return Option.none();
          const chosen = result.filePaths[0];

          return chosen !== undefined && chosen.length > 0 ? Option.some(chosen) : Option.none();
        },
        catch: () => "DialogUnavailable" as const,
      }).pipe(Effect.orElseSucceed(() => Option.none())),

    saveFile: (parent, options) =>
      Effect.tryPromise({
        try: async () => {
          const dialogOptions =
            options.defaultPath !== undefined && options.defaultPath.length > 0
              ? {
                  title: "Save Draftroom Document",
                  defaultPath: options.defaultPath,
                  filters: documentFilters,
                }
              : {
                  title: "Save Draftroom Document",
                  defaultPath: "Untitled.draftroom",
                  filters: documentFilters,
                };

          const result =
            parent !== undefined
              ? await dialog.showSaveDialog(parent, dialogOptions)
              : await dialog.showSaveDialog(dialogOptions);

          if (result.canceled || result.filePath.length === 0) return Option.none();

          // OS save panels already confirm overwriting an existing path before returning it.
          return Option.some({
            path: ensureDraftroomExtension(result.filePath),
            overwrite: true,
          });
        },
        catch: () => "DialogUnavailable" as const,
      }).pipe(Effect.orElseSucceed(() => Option.none())),

    chooseFolder: (parent) =>
      Effect.tryPromise({
        try: async () => {
          const dialogOptions = {
            title: "Export Files",
            buttonLabel: "Export",
            properties: ["openDirectory" as const, "createDirectory" as const],
          };

          const result =
            parent !== undefined
              ? await dialog.showOpenDialog(parent, dialogOptions)
              : await dialog.showOpenDialog(dialogOptions);

          const chosen = result.canceled ? undefined : result.filePaths[0];

          return chosen !== undefined && chosen.length > 0 ? Option.some(chosen) : Option.none();
        },
        catch: () => "DialogUnavailable" as const,
      }).pipe(Effect.orElseSucceed(() => Option.none())),

    confirm: (parent, options) =>
      Effect.tryPromise({
        try: async () => {
          const boxOptions =
            options.detail !== undefined
              ? {
                  type: "warning" as const,
                  message: options.message,
                  detail: options.detail,
                  buttons: [options.cancelLabel ?? "Cancel", options.confirmLabel],
                  defaultId: 0,
                  cancelId: 0,
                }
              : {
                  type: "warning" as const,
                  message: options.message,
                  buttons: [options.cancelLabel ?? "Cancel", options.confirmLabel],
                  defaultId: 0,
                  cancelId: 0,
                };

          const result =
            parent !== undefined
              ? await dialog.showMessageBox(parent, boxOptions)
              : await dialog.showMessageBox(boxOptions);

          return result.response === 1;
        },
        catch: () => "DialogUnavailable" as const,
      }).pipe(Effect.orElseSucceed(() => false)),

    confirmUnsavedClose: (parent, options) =>
      Effect.tryPromise({
        try: async () => {
          const boxOptions =
            options.detail !== undefined
              ? {
                  type: "warning" as const,
                  message: options.message,
                  detail: options.detail,
                  buttons: ["Save", "Don’t Save", "Cancel"],
                  defaultId: 0,
                  cancelId: 2,
                }
              : {
                  type: "warning" as const,
                  message: options.message,
                  buttons: ["Save", "Don’t Save", "Cancel"],
                  defaultId: 0,
                  cancelId: 2,
                };

          const result =
            parent !== undefined
              ? await dialog.showMessageBox(parent, boxOptions)
              : await dialog.showMessageBox(boxOptions);

          if (result.response === 0) return "save" as const;

          if (result.response === 1) return "discard" as const;

          return "cancel" as const;
        },
        catch: () => "DialogUnavailable" as const,
      }).pipe(Effect.orElseSucceed(() => "cancel" as const)),

    showInfo: (parent, options) =>
      Effect.tryPromise({
        try: async () => {
          const boxOptions = {
            type: "info" as const,
            title: options.title,
            message: options.message,
            detail: options.detail,
            buttons: ["OK"],
          };

          if (parent !== undefined) await dialog.showMessageBox(parent, boxOptions);
          else await dialog.showMessageBox(boxOptions);
        },
        catch: () => "DialogUnavailable" as const,
      }).pipe(Effect.orElseSucceed(() => undefined)),
  };
}
