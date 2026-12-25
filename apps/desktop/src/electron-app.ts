import { app, BrowserWindow, ipcMain, shell, type Rectangle } from "electron";
import { Effect, Exit, Option, Redacted, Schema, Scope } from "effect";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { desktopIpcChannels, WindowBounds } from "@draftroom/editor/desktop-protocol";
import { electronDialogs, ensureDraftroomExtension, type DialogProvider } from "./dialogs.ts";
import { startDesktop } from "./host.ts";
import {
  decodeCommandPayload,
  decodeConfirmPayload,
  decodeDialogPathPayload,
  decodeOpenExternalPayload,
  navigationDecision,
} from "./ipc.ts";

export type ElectronAppOptions = {
  readonly profileDirectory?: string;
  readonly editorDist?: string;
  readonly dialogs?: DialogProvider;
  readonly openExternal?: (url: string) => Promise<void>;
};

function resolveProfileDirectory(override?: string): string {
  const fromEnv = process.env.DRAFTROOM_PROFILE;

  const target =
    override ??
    (fromEnv !== undefined && fromEnv.length > 0 ? fromEnv : join(homedir(), ".draftroom"));

  return resolve(target);
}

function resolveEditorDist(override?: string): string {
  if (override !== undefined) return resolve(override);

  if (app.isPackaged) return join(process.resourcesPath, "editor");

  return resolve(import.meta.dirname, "../../editor/dist");
}

function parseBounds(bounds: Rectangle): typeof WindowBounds.Type | undefined {
  return Option.getOrUndefined(
    Schema.decodeOption(WindowBounds)({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    }),
  );
}

/** Boot the Electron shell around the loopback desktop host and enforce security boundaries. */
export async function startElectronApp(options: ElectronAppOptions = {}): Promise<void> {
  const profileDirectory = resolveProfileDirectory(options.profileDirectory);
  const editorDist = resolveEditorDist(options.editorDist);
  const dialogs = options.dialogs ?? electronDialogs();
  const openExternal = options.openExternal ?? ((url: string) => shell.openExternal(url));

  // Keep Chromium profile data inside the Draftroom profile directory.
  app.setPath("userData", join(profileDirectory, "electron"));

  await app.whenReady();

  const scope = Scope.makeUnsafe();

  const host = await Effect.runPromise(
    Scope.provide(startDesktop(profileDirectory, editorDist), scope),
  );

  let closed = false;
  let quitting = false;

  app.on("before-quit", () => {
    quitting = true;
  });

  const shutdown = async () => {
    if (closed) return;
    closed = true;
    ipcMain.removeHandler(desktopIpcChannels.command);
    ipcMain.removeHandler(desktopIpcChannels.openExternal);
    ipcMain.removeHandler(desktopIpcChannels.chooseOpenFile);
    ipcMain.removeHandler(desktopIpcChannels.chooseSaveFile);
    ipcMain.removeHandler(desktopIpcChannels.confirm);
    await Effect.runPromise(Scope.close(scope, Exit.void));
  };

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => {
      event.preventDefault();
    });

    contents.on("will-navigate", (event, url) => {
      const decision = navigationDecision(url, host.origin);

      if (decision === "allow") return;
      event.preventDefault();

      if (decision === "external") void openExternal(url);
    });

    contents.setWindowOpenHandler(({ url }) => {
      if (navigationDecision(url, host.origin) === "external") void openExternal(url);

      return { action: "deny" };
    });
  });

  ipcMain.handle(desktopIpcChannels.command, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;

    await Effect.runPromise(
      decodeCommandPayload(payload).pipe(
        Effect.tap(({ command }) => Effect.sync(() => host.dispatch(command))),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.openExternal, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return false;

    return await Effect.runPromise(
      decodeOpenExternalPayload(payload).pipe(
        Effect.flatMap(({ url }) => {
          if (navigationDecision(url, host.origin) !== "external") return Effect.succeed(false);

          return Effect.tryPromise({
            try: async () => {
              await openExternal(url);

              return true;
            },
            catch: () => "OpenExternalFailed" as const,
          }).pipe(Effect.orElseSucceed(() => false));
        }),
        Effect.catchTag("SchemaError", () => Effect.succeed(false)),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.chooseOpenFile, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return null;
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;

    return await Effect.runPromise(
      decodeDialogPathPayload(payload).pipe(
        Effect.flatMap((decoded) => dialogs.openFile(parent, decoded)),
        Effect.map((chosen) => Option.getOrNull(chosen)),
        Effect.catchTag("SchemaError", () => Effect.succeed(null)),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.chooseSaveFile, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow")
      return { path: null, overwrite: false };
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;

    return await Effect.runPromise(
      decodeDialogPathPayload(payload).pipe(
        Effect.flatMap((decoded) => dialogs.saveFile(parent, decoded)),
        Effect.map((chosen) =>
          Option.isSome(chosen)
            ? {
                path: ensureDraftroomExtension(chosen.value.path),
                overwrite: chosen.value.overwrite,
              }
            : { path: null, overwrite: false },
        ),
        Effect.catchTag("SchemaError", () => Effect.succeed({ path: null, overwrite: false })),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.confirm, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return false;
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;

    return await Effect.runPromise(
      decodeConfirmPayload(payload).pipe(
        Effect.flatMap((decoded) => dialogs.confirm(parent, decoded)),
        Effect.catchTag("SchemaError", () => Effect.succeed(false)),
      ),
    );
  });

  const window = new BrowserWindow({
    x: host.bounds.x,
    y: host.bounds.y,
    width: host.bounds.width,
    height: host.bounds.height,
    minWidth: 640,
    minHeight: 420,
    title: "Draftroom",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      preload: join(import.meta.dirname, "preload.cjs"),
    },
  });

  window.webContents.on("will-prevent-unload", (event) => {
    if (quitting) event.preventDefault();
  });

  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  const persistBounds = () => {
    if (window.isDestroyed() || window.isMinimized() || window.isMaximized()) return;
    const next = parseBounds(window.getBounds());

    if (next === undefined) return;
    Effect.runFork(host.moveBounds(next).pipe(Effect.catchTag("DiskError", () => Effect.void)));
  };

  const schedulePersistBounds = () => {
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      persistBounds();
    }, 250);
  };

  window.on("move", schedulePersistBounds);
  window.on("resize", schedulePersistBounds);
  window.on("close", () => {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }

    persistBounds();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  app.on("will-quit", (event) => {
    if (closed) return;
    event.preventDefault();
    void shutdown().finally(() => app.exit(0));
  });

  await window.loadURL(Redacted.value(host.url));
}
