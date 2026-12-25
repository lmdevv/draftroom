import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  session,
  shell,
  WebContentsView,
  type Rectangle,
  type WebContents,
} from "electron";
import { Effect, Exit, Option, Redacted, Schema, Scope } from "effect";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  desktopIpcChannels,
  IpcShellActionPayload,
  WindowBounds,
  type DesktopCommand,
  type IpcSaveOutcome,
} from "@draftroom/editor/desktop-protocol";
import { electronDialogs, type DialogProvider } from "./dialogs.ts";
import { startDesktop } from "./host.ts";
import {
  decodeCommandPayload,
  decodeConfirmPayload,
  decodeDialogPathPayload,
  decodeOpenExternalPayload,
  decodePrintPdfPayload,
  decodeSaveResultPayload,
  decodeShellActionPayload,
  decodeShellShortcutPayload,
  decodeSnapshotPayload,
  decodeTabStatePayload,
  ensureDraftroomExtension,
  extractDocumentPaths,
  navigationDecision,
} from "./ipc.ts";
import { installApplicationMenu } from "./menu.ts";
import {
  buildTabContextMenuItems,
  toElectronContextMenuTemplate,
  type TabContextMenuItem,
} from "./menu-template.ts";
import { printPdfPages } from "./pdf-print.ts";
import { handleMcpSetupIpc, unauthorizedMcpSetupResponse } from "./mcp-setup-ipc.ts";
import { detectNodeBinary, detectPackagedAppBinary, installRelayCli } from "./relay-install.ts";
import type { RecoveryRecord, RecoveryScan } from "./recovery.ts";
import { TAB_BAR_HEIGHT } from "./shell-html.ts";
import {
  adjacentTabId,
  ipcShortcutToAction,
  matchShellShortcut,
  nextActiveTabAfterClose,
  pushClosedTab,
  reorderTabIds,
  tabIdForDigit,
  targetTabIdsForClose,
  type ClosedTabRecord,
  type ShellShortcutAction,
  type TabCloseScope,
} from "./tabs.ts";

export type ElectronAppOptions = {
  readonly profileDirectory?: string;
  readonly editorDist?: string;
  readonly dialogs?: DialogProvider;
  readonly openExternal?: (url: string) => Promise<void>;
  readonly popupMenu?: (win: BrowserWindow, items: readonly TabContextMenuItem[]) => void;
};

type SaveOutcome = typeof IpcSaveOutcome.Type;

type TabEntry = {
  readonly id: string;
  webContentsId: number;
  view: WebContentsView;
  window: DesktopWindow;
  title: string;
  path: string;
  dirty: boolean;
  dirtyRevision: number;
  hasSelection: boolean;
  readonly saveWaiters: Set<(outcome: SaveOutcome) => void>;
};

type DesktopWindow = {
  readonly win: BrowserWindow;
  tabs: TabEntry[];
  activeTabId: string;
  forceClose: boolean;
  closingPrompt: boolean;
  saveTimer: ReturnType<typeof setTimeout> | undefined;
};

const shortcutsHelpDetail = [
  "Cmd/Ctrl+N — New File",
  "Cmd/Ctrl+T — New Tab",
  "Cmd/Ctrl+W — Close Tab",
  "Cmd/Ctrl+Shift+T — Reopen Closed Tab",
  "Ctrl+Tab / Ctrl+Shift+Tab — Next / Previous Tab",
  "Cmd/Ctrl+Option+Right / Left — Next / Previous Tab",
  "Cmd/Ctrl+1..8 / Cmd/Ctrl+9 — Switch to Tab / Last Tab",
  "Cmd/Ctrl+Shift+N — New Window",
  "Cmd/Ctrl+Shift+W — Close Window",
  "Cmd/Ctrl+Shift+D — Dashboard",
  "Cmd/Ctrl+R — Reload (Renames selected layer)",
  "Cmd/Ctrl+Shift+R — Force Reload (Paste to replace when selected)",
].join("\n");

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

function tabLink(tab: TabEntry): string | undefined {
  return tab.path.length > 0 ? pathToFileURL(tab.path).href : undefined;
}

function makeTabView(): WebContentsView {
  return new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      preload: join(import.meta.dirname, "preload.cjs"),
    },
  });
}

/** Boot the multi-tab, multi-window Electron shell around the loopback desktop host. */
export async function startElectronApp(options: ElectronAppOptions = {}): Promise<void> {
  const profileDirectory = resolveProfileDirectory(options.profileDirectory);
  const editorDist = resolveEditorDist(options.editorDist);
  const dialogs = options.dialogs ?? electronDialogs();
  const openExternal = options.openExternal ?? ((url: string) => shell.openExternal(url));

  const popupMenu =
    options.popupMenu ??
    ((win: BrowserWindow, items: readonly TabContextMenuItem[]) => {
      Menu.buildFromTemplate(toElectronContextMenuTemplate(items)).popup({ window: win });
    });

  // Keep Chromium profile data and single-instance lock scoped to the Draftroom profile directory.
  app.setPath("userData", join(profileDirectory, "electron"));

  const gotSingleInstanceLock = app.requestSingleInstanceLock();

  if (!gotSingleInstanceLock) {
    app.exit(0);

    return;
  }

  const pendingOpenPaths: string[] = [...extractDocumentPaths(process.argv, process.cwd())];
  let handleExternalOpen: ((paths: readonly string[]) => void) | undefined;

  // Register macOS open-file before app.whenReady so launch-time file opens are captured.
  app.on("open-file", (event, filePath) => {
    event.preventDefault();

    if (!/\.draftroom$/i.test(filePath) || filePath.includes("\0")) return;

    if (handleExternalOpen !== undefined) handleExternalOpen([filePath]);
    else if (!pendingOpenPaths.includes(filePath)) pendingOpenPaths.push(filePath);
  });

  app.on("second-instance", (_event, argv, workingDirectory) => {
    const incoming = extractDocumentPaths(argv, workingDirectory);

    if (handleExternalOpen !== undefined) {
      handleExternalOpen(incoming);
    } else {
      for (const filePath of incoming) {
        if (!pendingOpenPaths.includes(filePath)) pendingOpenPaths.push(filePath);
      }
    }
  });

  await app.whenReady();

  const scope = Scope.makeUnsafe();
  const windows = new Set<DesktopWindow>();

  function findTabById(tabId: string): TabEntry | undefined {
    for (const dw of windows) {
      const match = dw.tabs.find((item) => item.id === tabId);

      if (match !== undefined) return match;
    }

    return undefined;
  }

  const relayBundleSource = app.isPackaged
    ? join(process.resourcesPath, "mcp-relay.mjs")
    : join(import.meta.dirname, "mcp-relay.mjs");

  const nodeBinary = await detectNodeBinary();
  const appBinary = detectPackagedAppBinary(app.isPackaged);

  const installedRelayCli = await Effect.runPromise(
    installRelayCli({
      profileDirectory,
      relayBundleSource,
      nodeBinary,
      appBinary,
    }).pipe(
      Effect.match({
        onFailure: () => undefined,
        onSuccess: (result) => result.cliPath,
      }),
    ),
  );

  const host = await Effect.runPromise(
    Scope.provide(
      startDesktop(profileDirectory, editorDist, {
        relayCliPath: installedRelayCli,
        onTabDirtyChange: (tabId, nextDirty) => {
          const tab = findTabById(tabId);

          if (tab === undefined) return;
          tab.dirty = nextDirty;

          if (nextDirty) tab.dirtyRevision += 1;
          pushShellState(tab.window);
        },
      }),
      scope,
    ),
  );

  const tabsByWebContentsId = new Map<number, TabEntry>();
  const windowsByWebContentsId = new Map<number, DesktopWindow>();
  const pendingReloadFlushes = new Map<string, () => void>();
  let closedTabs: readonly ClosedTabRecord[] = [];
  let lastFocusedWindow: DesktopWindow | undefined;
  let closed = false;
  let closingHost = false;
  let quitState: "idle" | "prompting" | "confirmed" = "idle";
  let pendingBoundsSave: Promise<void> = Promise.resolve();

  function queueBoundsSave(next: typeof WindowBounds.Type): Promise<void> {
    const previous = pendingBoundsSave;

    const run = async () => {
      await previous;
      await Effect.runPromise(
        host.moveBounds(next).pipe(Effect.catchTag("DiskError", () => Effect.void)),
      );
    };

    pendingBoundsSave = run();

    return pendingBoundsSave;
  }

  function focusWindow(dw: DesktopWindow) {
    if (dw.win.isDestroyed()) return;

    if (dw.win.isMinimized()) dw.win.restore();
    dw.win.show();
    dw.win.focus();
  }

  function resolveTabSaveWaiters(tab: TabEntry, outcome: SaveOutcome) {
    for (const resolveWaiter of tab.saveWaiters) resolveWaiter(outcome);
    tab.saveWaiters.clear();
  }

  function focusedDesktopWindow(): DesktopWindow | undefined {
    const focused = BrowserWindow.getFocusedWindow();

    if (focused !== null) {
      const match = windowsByWebContentsId.get(focused.webContents.id);

      if (match !== undefined) return match;
    }

    if (lastFocusedWindow !== undefined && !lastFocusedWindow.win.isDestroyed()) {
      return lastFocusedWindow;
    }

    return Array.from(windows)[0];
  }

  function activeTabOf(dw: DesktopWindow | undefined): TabEntry | undefined {
    if (dw === undefined) return undefined;

    return dw.tabs.find((item) => item.id === dw.activeTabId) ?? dw.tabs[0];
  }

  function layoutWindow(dw: DesktopWindow) {
    if (dw.win.isDestroyed()) return;
    const { width, height } = dw.win.getContentBounds();
    const contentWidth = Math.max(1, width);
    const contentHeight = Math.max(1, height - TAB_BAR_HEIGHT);

    for (const tab of dw.tabs) {
      tab.view.setBounds({
        x: 0,
        y: TAB_BAR_HEIGHT,
        width: contentWidth,
        height: contentHeight,
      });
      tab.view.setVisible(tab.id === dw.activeTabId);
    }
  }

  function syncRelayActiveTab() {
    host.setActiveTab(activeTabOf(focusedDesktopWindow())?.id ?? null);
  }

  function pushShellState(dw: DesktopWindow) {
    if (dw.win.isDestroyed()) return;

    const active = activeTabOf(dw);
    const title = active !== undefined ? (active.dirty ? "• " : "") + active.title : "Draftroom";
    dw.win.setTitle(title + " — Draftroom");

    dw.win.webContents.send(desktopIpcChannels.shellState, {
      tabs: dw.tabs.map((tab) => ({
        id: tab.id,
        title: tab.title,
        path: tab.path,
        dirty: tab.dirty,
        active: tab.id === dw.activeTabId,
      })),
      canReopenClosed: closedTabs.length > 0,
    });
    syncRelayActiveTab();
  }

  function activateTab(dw: DesktopWindow, tabId: string, focusEditor = true) {
    const target = dw.tabs.find((item) => item.id === tabId);

    if (target === undefined) return;
    dw.activeTabId = target.id;
    layoutWindow(dw);
    pushShellState(dw);

    if (focusEditor && !target.view.webContents.isDestroyed()) {
      target.view.webContents.focus();
    }
  }

  function dispatchCommandToTab(tab: TabEntry | undefined, command: typeof DesktopCommand.Type) {
    if (tab === undefined || tab.view.webContents.isDestroyed()) return;
    tab.view.webContents.send(desktopIpcChannels.command, command);
  }

  async function flushTabSnapshot(tab: TabEntry): Promise<void> {
    if (tab.view.webContents.isDestroyed()) return;
    const requestId = crypto.randomUUID();

    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        pendingReloadFlushes.delete(requestId);
        done();
      }, 400);

      pendingReloadFlushes.set(requestId, () => {
        clearTimeout(timer);
        pendingReloadFlushes.delete(requestId);
        done();
      });

      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.send(desktopIpcChannels.prepareReload, requestId);
      } else {
        clearTimeout(timer);
        pendingReloadFlushes.delete(requestId);
        done();
      }
    });
  }

  async function reloadTab(tab: TabEntry, force: boolean): Promise<void> {
    if (tab.view.webContents.isDestroyed()) return;
    await flushTabSnapshot(tab);

    if (tab.view.webContents.isDestroyed()) return;

    if (force) tab.view.webContents.reloadIgnoringCache();
    else tab.view.webContents.reload();
  }

  function handleReload(dw: DesktopWindow | undefined, force: boolean, fromAccelerator: boolean) {
    const tab = activeTabOf(dw);

    if (tab === undefined || tab.view.webContents.isDestroyed()) return;

    if (fromAccelerator && tab.hasSelection) {
      dispatchCommandToTab(tab, force ? "PasteReplace" : "RenameSelection");

      return;
    }

    void reloadTab(tab, force);
  }

  function dispatchShellShortcut(dw: DesktopWindow, action: ShellShortcutAction) {
    switch (action.kind) {
      case "new-file":
        dispatchCommandToTab(activeTabOf(dw), "New");
        break;
      case "new-tab":
        void createTab(dw);
        break;
      case "close-tab":
        void closeTabs(dw, [dw.activeTabId]);
        break;
      case "reopen-closed-tab":
        void reopenClosedTab(dw);
        break;
      case "next-tab": {
        const next = adjacentTabId(
          dw.tabs.map((item) => item.id),
          dw.activeTabId,
          1,
        );

        if (next !== undefined) activateTab(dw, next);
        break;
      }

      case "previous-tab": {
        const prev = adjacentTabId(
          dw.tabs.map((item) => item.id),
          dw.activeTabId,
          -1,
        );

        if (prev !== undefined) activateTab(dw, prev);
        break;
      }

      case "select-tab-digit": {
        const target = tabIdForDigit(
          dw.tabs.map((item) => item.id),
          action.digit,
        );

        if (target !== undefined) activateTab(dw, target);
        break;
      }

      case "new-window":
        void createWindow({ offset: true });
        break;
      case "close-window":
        void requestCloseWindow(dw);
        break;
      case "dashboard":
        dispatchCommandToTab(activeTabOf(dw), "Dashboard");
        break;
      case "reload-or-rename":
        handleReload(dw, false, true);
        break;
      case "force-reload-or-paste-replace":
        handleReload(dw, true, true);
        break;
    }
  }

  function attachShortcuts(contents: WebContents, resolveWindow: () => DesktopWindow | undefined) {
    contents.on("before-input-event", (event, input) => {
      const action = matchShellShortcut(input, process.platform);

      if (action === undefined) return;
      const dw = resolveWindow();

      if (dw === undefined) return;
      event.preventDefault();
      dispatchShellShortcut(dw, action);
    });
  }

  async function saveTabBeforeClose(tab: TabEntry): Promise<boolean> {
    if (!tab.dirty) return true;

    if (
      tab.view.webContents.isDestroyed() ||
      tab.view.webContents.isCrashed() ||
      !host.isTabConnected(tab.id)
    )
      return false;

    const settled = new Promise<SaveOutcome>((done) => {
      tab.saveWaiters.add(done);
    });

    dispatchCommandToTab(tab, "Save");
    const outcome = await settled;

    if (outcome === "saved") {
      tab.dirty = false;
      pushShellState(tab.window);

      return true;
    }

    if (outcome === "dirty") {
      tab.dirty = true;
      tab.dirtyRevision += 1;
      pushShellState(tab.window);

      return false;
    }

    return false;
  }

  function destroyTab(tab: TabEntry) {
    resolveTabSaveWaiters(tab, "failed");
    tabsByWebContentsId.delete(tab.webContentsId);
    host.disposeTab(tab.id);

    if (!tab.window.win.isDestroyed()) {
      tab.window.win.contentView.removeChildView(tab.view);
    }

    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close({ waitForBeforeUnload: false });
    }
  }

  async function closeTabs(
    dw: DesktopWindow,
    targetIds: readonly string[],
    optionsForClose?: { readonly skipUnsavedPrompt?: boolean },
  ): Promise<boolean> {
    const targets = targetIds.flatMap((id) => {
      const match = dw.tabs.find((item) => item.id === id);

      return match !== undefined ? [match] : [];
    });

    if (targets.length === 0) return true;

    const approved: TabEntry[] = [];

    const confirmSequentially = async (index: number): Promise<boolean> => {
      const tab = targets[index];

      if (tab === undefined) return true;

      if (tab.dirty && optionsForClose?.skipUnsavedPrompt !== true) {
        activateTab(dw, tab.id, false);

        const choice = await Effect.runPromise(
          dialogs.confirmUnsavedClose(dw.win, {
            message: "Do you want to save changes to " + tab.title + " before closing?",
            detail: "Your changes will be lost if you don’t save them.",
          }),
        );

        if (choice === "cancel") return false;

        if (choice === "save") {
          const didSave = await saveTabBeforeClose(tab);

          if (!didSave) return false;
        }
      }

      approved.push(tab);

      return await confirmSequentially(index + 1);
    };

    if (!(await confirmSequentially(0))) return false;

    const closingSet = new Set(approved.map((item) => item.id));
    const currentIds = dw.tabs.map((item) => item.id);
    const nextActive = nextActiveTabAfterClose(currentIds, closingSet, dw.activeTabId);

    for (const tab of approved) {
      closedTabs = pushClosedTab(closedTabs, { title: tab.title, path: tab.path });
      destroyTab(tab);
    }

    dw.tabs = dw.tabs.filter((item) => !closingSet.has(item.id));
    refreshMenu();

    if (dw.tabs.length === 0) {
      dw.forceClose = true;

      if (!dw.win.isDestroyed()) dw.win.close();

      return true;
    }

    if (nextActive !== undefined) activateTab(dw, nextActive);
    else pushShellState(dw);

    return true;
  }

  async function approveWindowDirtyTabs(
    dw: DesktopWindow,
    decidedRevisions?: Map<string, number>,
  ): Promise<boolean> {
    if (dw.win.isDestroyed()) return true;

    const dirtyTabs = dw.tabs.filter(
      (tab) => tab.dirty && decidedRevisions?.get(tab.id) !== tab.dirtyRevision,
    );

    if (dirtyTabs.length === 0) return true;
    focusWindow(dw);

    const message =
      dirtyTabs.length === 1
        ? "Do you want to save changes to " + (dirtyTabs[0]?.title ?? "Untitled") + "?"
        : "Save changes to " + String(dirtyTabs.length) + " modified tabs before closing?";

    const choice = await Effect.runPromise(
      dialogs.confirmUnsavedClose(dw.win, {
        message,
        detail: "Your changes will be lost if you close this window without saving.",
      }),
    );

    if (choice === "cancel") return false;

    if (choice === "discard") {
      for (const tab of dirtyTabs) {
        decidedRevisions?.set(tab.id, tab.dirtyRevision);
      }

      return true;
    }

    const saveSequentially = async (index: number): Promise<boolean> => {
      const tab = dirtyTabs[index];

      if (tab === undefined) return true;
      activateTab(dw, tab.id, false);
      const didSave = await saveTabBeforeClose(tab);

      if (!didSave) return false;

      return await saveSequentially(index + 1);
    };

    return await saveSequentially(0);
  }

  async function requestCloseWindow(dw: DesktopWindow): Promise<boolean> {
    if (dw.win.isDestroyed() || dw.closingPrompt) return false;
    dw.closingPrompt = true;

    try {
      if (!(await approveWindowDirtyTabs(dw))) return false;
    } finally {
      dw.closingPrompt = false;
    }

    dw.forceClose = true;

    if (!dw.win.isDestroyed()) dw.win.close();

    return true;
  }

  async function runQuitSequence(): Promise<void> {
    try {
      const decidedRevisions = new Map<string, number>();

      const approveUntilClean = async (): Promise<boolean> => {
        const openWindows = Array.from(windows);

        const approvePass = async (index: number): Promise<boolean> => {
          const dw = openWindows[index];

          if (dw === undefined) return true;

          if (dw.win.isDestroyed()) return await approvePass(index + 1);

          if (dw.saveTimer !== undefined) {
            clearTimeout(dw.saveTimer);
            dw.saveTimer = undefined;
          }

          if (!dw.win.isMinimized() && !dw.win.isMaximized()) {
            const next = parseBounds(dw.win.getBounds());

            if (next !== undefined) void queueBoundsSave(next);
          }

          dw.closingPrompt = true;

          try {
            if (!(await approveWindowDirtyTabs(dw, decidedRevisions))) return false;
          } finally {
            dw.closingPrompt = false;
          }

          return await approvePass(index + 1);
        };

        if (!(await approvePass(0))) return false;

        // Re-check all open windows in case a user or MCP edit dirtied a tab while a prompt was open.
        const hasUndecidedDirty = Array.from(windows).some(
          (dw) =>
            !dw.win.isDestroyed() &&
            dw.tabs.some((tab) => tab.dirty && decidedRevisions.get(tab.id) !== tab.dirtyRevision),
        );

        return hasUndecidedDirty ? await approveUntilClean() : true;
      };

      const approved = await approveUntilClean();

      if (!approved) {
        quitState = "idle";

        return;
      }

      quitState = "confirmed";

      for (const dw of windows) {
        dw.forceClose = true;

        for (const tab of dw.tabs) {
          host.disposeTab(tab.id);
        }
      }

      if (!closed && !closingHost) {
        closingHost = true;

        try {
          await pendingBoundsSave;
          await Effect.runPromise(host.flushRecoveries());
          await shutdown();
        } finally {
          app.exit(0);
        }
      }
    } catch {
      quitState = "idle";
    }
  }

  app.on("before-quit", (event) => {
    if (quitState === "confirmed") return;
    event.preventDefault();

    if (quitState === "prompting") return;
    quitState = "prompting";
    void runQuitSequence();
  });

  function wireTabView(entry: TabEntry, view: WebContentsView) {
    attachShortcuts(view.webContents, () => entry.window);

    view.webContents.on("destroyed", () => {
      resolveTabSaveWaiters(entry, "failed");
    });

    view.webContents.on("render-process-gone", (_event, details) => {
      resolveTabSaveWaiters(entry, "failed");

      if (
        details.reason === "clean-exit" ||
        quitState === "confirmed" ||
        closed ||
        entry.window.win.isDestroyed() ||
        !entry.window.tabs.includes(entry)
      ) {
        return;
      }

      const handleCrash = async () => {
        const restore = await Effect.runPromise(
          dialogs.confirm(entry.window.win, {
            message: "Tab “" + entry.title + "” stopped unexpectedly.",
            detail: "Restore your document and reload this tab?",
            confirmLabel: "Restore Tab",
            cancelLabel: "Close Tab",
          }),
        );

        if (entry.window.win.isDestroyed() || !entry.window.tabs.includes(entry)) return;

        if (!restore) {
          await closeTabs(entry.window, [entry.id], { skipUnsavedPrompt: true });

          return;
        }

        const oldView = entry.view;
        const oldId = entry.webContentsId;
        tabsByWebContentsId.delete(oldId);
        entry.window.win.contentView.removeChildView(oldView);

        if (!oldView.webContents.isDestroyed()) {
          oldView.webContents.close({ waitForBeforeUnload: false });
        }

        const freshView = makeTabView();
        entry.view = freshView;
        entry.webContentsId = freshView.webContents.id;
        tabsByWebContentsId.set(entry.webContentsId, entry);
        entry.window.win.contentView.addChildView(freshView);
        wireTabView(entry, freshView);
        layoutWindow(entry.window);
        await freshView.webContents.loadURL(Redacted.value(host.tabUrl(entry.id)));

        if (entry.window.activeTabId === entry.id && !freshView.webContents.isDestroyed()) {
          freshView.webContents.focus();
        }
      };

      void handleCrash();
    });
  }

  async function createTab(
    dw: DesktopWindow,
    optionsForTab?: {
      readonly openPath?: string;
      readonly recovery?: RecoveryRecord;
      readonly activate?: boolean;
    },
  ): Promise<TabEntry> {
    const tabId = optionsForTab?.recovery?.tabId ?? crypto.randomUUID();
    const view = makeTabView();

    const entry: TabEntry = {
      id: tabId,
      webContentsId: view.webContents.id,
      view,
      window: dw,
      title: optionsForTab?.recovery?.title ?? "Untitled",
      path: optionsForTab?.recovery?.path ?? "",
      dirty: optionsForTab?.recovery?.dirty ?? false,
      dirtyRevision: optionsForTab?.recovery?.dirty === true ? 1 : 0,
      hasSelection: false,
      saveWaiters: new Set(),
    };

    tabsByWebContentsId.set(entry.webContentsId, entry);
    dw.tabs.push(entry);
    dw.win.contentView.addChildView(view);
    wireTabView(entry, view);

    if (optionsForTab?.recovery !== undefined) {
      host.seedRecoveredTab(tabId, optionsForTab.recovery);
    } else if (optionsForTab?.openPath !== undefined && optionsForTab.openPath.length > 0) {
      host.openFileInTab(tabId, optionsForTab.openPath);
    }

    if (optionsForTab?.activate !== false) {
      dw.activeTabId = tabId;
    }

    layoutWindow(dw);
    pushShellState(dw);
    await view.webContents.loadURL(Redacted.value(host.tabUrl(tabId)));

    if (dw.activeTabId === tabId && !view.webContents.isDestroyed()) {
      view.webContents.focus();
    }

    return entry;
  }

  async function openPathsInApp(paths: readonly string[]): Promise<void> {
    const targetWindow = focusedDesktopWindow() ?? (await createWindow());

    focusWindow(targetWindow);

    if (paths.length === 0) return;

    const openSequentially = async (index: number): Promise<void> => {
      const filePath = paths[index];

      if (filePath === undefined) return;
      const existing = targetWindow.tabs.find((tab) => tab.path === filePath);

      if (existing !== undefined) {
        activateTab(targetWindow, existing.id);
      } else {
        const active = activeTabOf(targetWindow);

        if (
          active !== undefined &&
          targetWindow.tabs.length === 1 &&
          active.path.length === 0 &&
          !active.dirty
        ) {
          host.openFileInTab(active.id, filePath);
          activateTab(targetWindow, active.id);
        } else {
          await createTab(targetWindow, { openPath: filePath });
        }
      }

      await openSequentially(index + 1);
    };

    await openSequentially(0);
  }

  async function reopenClosedTab(dw: DesktopWindow): Promise<void> {
    const last = closedTabs.at(-1);

    if (last === undefined) return;
    closedTabs = closedTabs.slice(0, -1);
    refreshMenu();
    await createTab(dw, last.path.length > 0 ? { openPath: last.path } : undefined);
  }

  async function moveTabToNewWindow(dw: DesktopWindow, tabId: string): Promise<void> {
    const tab = dw.tabs.find((item) => item.id === tabId);

    if (tab === undefined || dw.tabs.length <= 1) return;

    const currentIds = dw.tabs.map((item) => item.id);
    const nextActive = nextActiveTabAfterClose(currentIds, new Set([tab.id]), dw.activeTabId);

    dw.win.contentView.removeChildView(tab.view);
    dw.tabs = dw.tabs.filter((item) => item.id !== tab.id);

    if (nextActive !== undefined) activateTab(dw, nextActive, false);
    else pushShellState(dw);

    const nextWindow = await createWindow({ existingTab: tab });
    activateTab(nextWindow, tab.id, true);
  }

  function showTabContextMenu(dw: DesktopWindow, tabId: string) {
    const tab = dw.tabs.find((item) => item.id === tabId);

    if (tab === undefined) return;
    const ids = dw.tabs.map((item) => item.id);
    const others = targetTabIdsForClose(ids, tab.id, "others");
    const right = targetTabIdsForClose(ids, tab.id, "right");
    const link = tabLink(tab);

    const closeWithScope = (closeScope: TabCloseScope) => {
      const targets = targetTabIdsForClose(
        dw.tabs.map((item) => item.id),
        tab.id,
        closeScope,
      );

      void closeTabs(dw, targets);
    };

    const items = buildTabContextMenuItems({
      canCopyLink: link !== undefined,
      canCloseOthers: others.length > 0,
      canCloseRight: right.length > 0,
      canMoveToNewWindow: dw.tabs.length > 1,
      onRename: () => {
        if (!dw.win.isDestroyed()) {
          dw.win.webContents.send(desktopIpcChannels.shellStartRename, tab.id);
        }
      },
      onReload: () => {
        void reloadTab(tab, false);
      },
      onCopyLink: () => {
        if (link !== undefined) void clipboard.writeText(link);
      },
      onMoveToNewWindow: () => {
        void moveTabToNewWindow(dw, tab.id);
      },
      onClose: () => closeWithScope("single"),
      onCloseOthers: () => closeWithScope("others"),
      onCloseRight: () => closeWithScope("right"),
    });

    popupMenu(dw.win, items);
  }

  async function createWindow(init?: {
    readonly existingTab?: TabEntry;
    readonly openPaths?: readonly string[];
    readonly recoveries?: readonly RecoveryRecord[];
    readonly offset?: boolean;
  }): Promise<DesktopWindow> {
    const baseBounds = host.bounds;
    const shift = init?.offset === true || windows.size > 0 ? 28 : 0;

    const win = new BrowserWindow({
      x: baseBounds.x + shift,
      y: baseBounds.y + shift,
      width: baseBounds.width,
      height: baseBounds.height,
      minWidth: 640,
      minHeight: 420,
      title: "Draftroom",
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        preload: join(import.meta.dirname, "preload-shell.cjs"),
      },
    });

    const dw: DesktopWindow = {
      win,
      tabs: [],
      activeTabId: "",
      forceClose: false,
      closingPrompt: false,
      saveTimer: undefined,
    };

    const winContentsId = win.webContents.id;
    windows.add(dw);
    windowsByWebContentsId.set(winContentsId, dw);
    lastFocusedWindow = dw;
    attachShortcuts(win.webContents, () => dw);

    const persistBounds = () => {
      if (win.isDestroyed() || win.isMinimized() || win.isMaximized()) return;
      const next = parseBounds(win.getBounds());

      if (next === undefined) return;
      void queueBoundsSave(next);
    };

    const schedulePersistBounds = () => {
      if (dw.saveTimer !== undefined) clearTimeout(dw.saveTimer);
      dw.saveTimer = setTimeout(() => {
        dw.saveTimer = undefined;
        persistBounds();
      }, 250);
    };

    win.on("focus", () => {
      lastFocusedWindow = dw;
      syncRelayActiveTab();
    });
    win.on("move", schedulePersistBounds);
    win.on("resize", () => {
      layoutWindow(dw);
      schedulePersistBounds();
    });
    win.on("close", (event) => {
      if (dw.saveTimer !== undefined) {
        clearTimeout(dw.saveTimer);
        dw.saveTimer = undefined;
      }

      persistBounds();

      if (!dw.forceClose && quitState !== "confirmed" && dw.tabs.some((tab) => tab.dirty)) {
        event.preventDefault();
        void requestCloseWindow(dw);

        return;
      }

      if (quitState !== "confirmed") {
        for (const tab of dw.tabs) destroyTab(tab);
        dw.tabs = [];
      }
    });
    win.on("closed", () => {
      for (const tab of dw.tabs) {
        resolveTabSaveWaiters(tab, "failed");
        tabsByWebContentsId.delete(tab.webContentsId);
        host.disposeTab(tab.id);
      }

      dw.tabs = [];
      windowsByWebContentsId.delete(winContentsId);
      windows.delete(dw);

      if (lastFocusedWindow === dw) lastFocusedWindow = Array.from(windows)[0];
      syncRelayActiveTab();
    });

    if (init?.existingTab !== undefined) {
      const moved = init.existingTab;
      moved.window = dw;
      dw.tabs.push(moved);
      dw.activeTabId = moved.id;
      win.contentView.addChildView(moved.view);
      layoutWindow(dw);
    }

    await win.loadURL(Redacted.value(host.shellUrl()));

    if (init?.existingTab !== undefined) {
      layoutWindow(dw);
      pushShellState(dw);
    } else if (init?.recoveries !== undefined && init.recoveries.length > 0) {
      const openRecoveredSequentially = async (index: number): Promise<void> => {
        const record = init.recoveries?.[index];

        if (record === undefined) return;
        await createTab(dw, { recovery: record, activate: index === 0 });
        await openRecoveredSequentially(index + 1);
      };

      await openRecoveredSequentially(0);
    } else if (init?.openPaths !== undefined && init.openPaths.length > 0) {
      const openSequentially = async (index: number): Promise<void> => {
        const filePath = init.openPaths?.[index];

        if (filePath === undefined) return;
        await createTab(dw, { openPath: filePath, activate: index === 0 });
        await openSequentially(index + 1);
      };

      await openSequentially(0);
    } else {
      await createTab(dw);
    }

    return dw;
  }

  function refreshMenu() {
    installApplicationMenu({
      isMac: process.platform === "darwin",
      recent: host.recent(),
      canReopenClosed: closedTabs.length > 0,
      onNewFile: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "New"),
      onNewTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void createTab(dw);
        else void createWindow();
      },
      onNewWindow: () => {
        void createWindow({ offset: true });
      },
      onOpen: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Open"),
      onOpenRecent: (filePath) => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void createTab(dw, { openPath: filePath });
        else void createWindow({ openPaths: [filePath] });
      },
      onSave: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Save"),
      onSaveAs: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Save As"),
      onCloseTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void closeTabs(dw, [dw.activeTabId]);
      },
      onReopenClosedTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void reopenClosedTab(dw);
      },
      onCloseWindow: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void requestCloseWindow(dw);
      },
      onUndo: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Undo"),
      onRedo: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Redo"),
      onDashboard: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Dashboard"),
      onReload: (fromAccelerator) => handleReload(focusedDesktopWindow(), false, fromAccelerator),
      onForceReload: (fromAccelerator) =>
        handleReload(focusedDesktopWindow(), true, fromAccelerator),
      onZoomIn: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Zoom In"),
      onZoomOut: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Zoom Out"),
      onZoomReset: () => dispatchCommandToTab(activeTabOf(focusedDesktopWindow()), "Zoom Reset"),
      onNextTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) dispatchShellShortcut(dw, { kind: "next-tab" });
      },
      onPreviousTab: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) dispatchShellShortcut(dw, { kind: "previous-tab" });
      },
      onMoveTabToNewWindow: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void moveTabToNewWindow(dw, dw.activeTabId);
      },
      onShowShortcuts: () => {
        const parent = focusedDesktopWindow()?.win;

        if (dialogs.showInfo !== undefined) {
          Effect.runFork(
            dialogs.showInfo(parent, {
              title: "Draftroom Keyboard Shortcuts",
              message: "Desktop Keyboard Shortcuts",
              detail: shortcutsHelpDetail,
            }),
          );
        }
      },
    });
  }

  const stopRecentUpdates = host.onRecentChange(() => refreshMenu());

  const shutdown = async () => {
    if (closed) return;
    closed = true;
    stopRecentUpdates();
    ipcMain.removeHandler(desktopIpcChannels.command);
    ipcMain.removeHandler(desktopIpcChannels.openExternal);
    ipcMain.removeHandler(desktopIpcChannels.chooseOpenFile);
    ipcMain.removeHandler(desktopIpcChannels.chooseSaveFile);
    ipcMain.removeHandler(desktopIpcChannels.confirm);
    ipcMain.removeHandler(desktopIpcChannels.printPdf);
    ipcMain.removeHandler(desktopIpcChannels.mcpSetup);
    ipcMain.removeAllListeners(desktopIpcChannels.tabState);
    ipcMain.removeAllListeners(desktopIpcChannels.shellAction);
    ipcMain.removeAllListeners(desktopIpcChannels.shellShortcut);
    ipcMain.removeAllListeners(desktopIpcChannels.snapshot);
    ipcMain.removeAllListeners(desktopIpcChannels.saveResult);
    await pendingBoundsSave;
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
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    await Effect.runPromise(
      decodeCommandPayload(payload).pipe(
        Effect.tap(({ command }) => Effect.sync(() => host.dispatchToTab(tab.id, command))),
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
    const tab = tabsByWebContentsId.get(event.sender.id);
    const parent = tab?.window.win ?? BrowserWindow.fromWebContents(event.sender) ?? undefined;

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
    const tab = tabsByWebContentsId.get(event.sender.id);
    const parent = tab?.window.win ?? BrowserWindow.fromWebContents(event.sender) ?? undefined;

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
    const tab = tabsByWebContentsId.get(event.sender.id);
    const parent = tab?.window.win ?? BrowserWindow.fromWebContents(event.sender) ?? undefined;

    return await Effect.runPromise(
      decodeConfirmPayload(payload).pipe(
        Effect.flatMap((decoded) => dialogs.confirm(parent, decoded)),
        Effect.catchTag("SchemaError", () => Effect.succeed(false)),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.printPdf, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return null;

    return await Effect.runPromise(
      decodePrintPdfPayload(payload).pipe(
        Effect.flatMap(({ pages }) => printPdfPages(pages, host.registerPrintDocument)),
        Effect.catchTags({
          SchemaError: () => Effect.succeed(null),
          PdfPrintError: () => Effect.succeed(null),
        }),
      ),
    );
  });

  ipcMain.handle(desktopIpcChannels.mcpSetup, async (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") {
      return unauthorizedMcpSetupResponse();
    }

    return await handleMcpSetupIpc(payload, installedRelayCli ?? "");
  });

  ipcMain.on(desktopIpcChannels.tabState, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    Effect.runFork(
      decodeTabStatePayload(payload).pipe(
        Effect.tap((next) =>
          Effect.sync(() => {
            const nextTitle = next.title.length > 0 ? next.title : "Untitled";

            if (next.dirty && (!tab.dirty || nextTitle !== tab.title || next.path !== tab.path)) {
              tab.dirtyRevision += 1;
            }

            tab.title = nextTitle;
            tab.path = next.path;
            tab.dirty = next.dirty;
            tab.hasSelection = next.hasSelection;
            pushShellState(tab.window);
          }),
        ),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.snapshot, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    Effect.runFork(
      decodeSnapshotPayload(payload).pipe(
        Effect.tap((next) =>
          Effect.sync(() => {
            if (next.dirty) tab.dirtyRevision += 1;
            host.updateTabSnapshot(tab.id, {
              title: tab.title,
              path: next.path,
              source: next.source,
              dirty: next.dirty,
              conflict: next.conflict,
            });

            if (next.requestId !== undefined) {
              pendingReloadFlushes.get(next.requestId)?.();
            }
          }),
        ),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.saveResult, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    Effect.runFork(
      decodeSaveResultPayload(payload).pipe(
        Effect.tap(({ outcome }) => Effect.sync(() => resolveTabSaveWaiters(tab, outcome))),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.shellAction, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const dw = windowsByWebContentsId.get(event.sender.id);

    if (dw === undefined) return;

    Effect.runFork(
      decodeShellActionPayload(payload).pipe(
        Effect.tap((action) =>
          Effect.sync(() => {
            IpcShellActionPayload.match(action, {
              Ready: () => pushShellState(dw),
              NewTab: () => {
                void createTab(dw);
              },
              SelectTab: ({ tabId }) => activateTab(dw, tabId),
              CloseTab: ({ tabId }) => {
                void closeTabs(dw, [tabId]);
              },
              ReorderTab: ({ tabId, targetIndex }) => {
                const orderedIds = reorderTabIds(
                  dw.tabs.map((item) => item.id),
                  tabId,
                  targetIndex,
                );

                const byId = new Map(dw.tabs.map((item) => [item.id, item]));
                dw.tabs = orderedIds.flatMap((id) => {
                  const item = byId.get(id);

                  return item !== undefined ? [item] : [];
                });
                pushShellState(dw);
              },
              RenameTab: ({ tabId, name }) => {
                const target = dw.tabs.find((item) => item.id === tabId);

                if (target !== undefined && !target.view.webContents.isDestroyed()) {
                  target.view.webContents.send(desktopIpcChannels.renameDocument, { name });
                }
              },
              ContextMenu: ({ tabId }) => showTabContextMenu(dw, tabId),
            });
          }),
        ),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  ipcMain.on(desktopIpcChannels.shellShortcut, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;

    const dw =
      windowsByWebContentsId.get(event.sender.id) ??
      tabsByWebContentsId.get(event.sender.id)?.window;

    if (dw === undefined) return;

    Effect.runFork(
      decodeShellShortcutPayload(payload).pipe(
        Effect.tap(({ action }) =>
          Effect.sync(() => dispatchShellShortcut(dw, ipcShortcutToAction(action))),
        ),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  app.on("activate", () => {
    if (windows.size === 0) void createWindow();
  });

  app.on("window-all-closed", () => {
    if (quitState === "idle") app.quit();
  });

  app.on("will-quit", (event) => {
    if (closed) return;
    event.preventDefault();
    void shutdown().finally(() => app.quit());
  });

  if (options.dialogs !== undefined) {
    session.defaultSession.on("will-download", (_event, item) => {
      const safeName = basename(item.getFilename() || "export");
      item.setSavePath(join(profileDirectory, "download-" + safeName));
    });
  }

  refreshMenu();

  const emptyScan: RecoveryScan = {
    records: [],
    unreadable: [],
    directory: join(profileDirectory, "recovery"),
  };

  const scanned = await Effect.runPromise(
    host.scanRecoveries().pipe(Effect.orElseSucceed(() => emptyScan)),
  );

  const recoveries = scanned.records;
  let restoredRecords: readonly RecoveryRecord[] = [];

  if (recoveries.length > 0) {
    const firstTitle = recoveries[0]?.title ?? "Untitled";

    const restoreApproved = await Effect.runPromise(
      dialogs.confirm(undefined, {
        message: "Restore unsaved work from the previous session?",
        detail:
          recoveries.length === 1
            ? "Found 1 unsaved tab (“" + firstTitle + "”). Your files on disk were not modified."
            : "Found " +
              String(recoveries.length) +
              " unsaved tabs. Your files on disk were not modified.",
        confirmLabel: "Restore",
        cancelLabel: "Discard",
      }),
    );

    if (restoreApproved) {
      restoredRecords = recoveries;
    } else {
      await Effect.runPromise(
        host
          .removeRecoveries(recoveries.map((record) => record.tabId))
          .pipe(Effect.catchTag("DiskError", () => Effect.void)),
      );
    }
  }

  if (scanned.unreadable.length > 0 && dialogs.showInfo !== undefined) {
    await Effect.runPromise(
      dialogs.showInfo(undefined, {
        title: "Unreadable Recovery Files Preserved",
        message:
          scanned.unreadable.length === 1
            ? "1 recovery file could not be read and was kept on disk."
            : String(scanned.unreadable.length) +
              " recovery files could not be read and were kept on disk.",
        detail:
          "Draftroom did not delete unreadable recovery data. Inspect or move these files in " +
          scanned.directory +
          ":\n" +
          scanned.unreadable.join("\n"),
      }),
    );
  }

  const launchPaths = pendingOpenPaths.splice(0);

  if (restoredRecords.length > 0) {
    const firstWindow = await createWindow({ recoveries: restoredRecords });

    if (launchPaths.length > 0) {
      const openLaunchSequentially = async (index: number): Promise<void> => {
        const filePath = launchPaths[index];

        if (filePath === undefined) return;
        await createTab(firstWindow, { openPath: filePath });
        await openLaunchSequentially(index + 1);
      };

      await openLaunchSequentially(0);
    }
  } else {
    await createWindow(launchPaths.length > 0 ? { openPaths: launchPaths } : undefined);
  }

  handleExternalOpen = (paths) => {
    void openPathsInApp(paths);
  };
}
