import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  shell,
  WebContentsView,
  type Rectangle,
  type WebContents,
} from "electron";
import { Effect, Exit, Option, Redacted, Schema, Scope } from "effect";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  desktopIpcChannels,
  IpcShellActionPayload,
  WindowBounds,
  type DesktopCommand,
  type IpcShellShortcut,
} from "@draftroom/editor/desktop-protocol";
import { electronDialogs, type DialogProvider } from "./dialogs.ts";
import { startDesktop } from "./host.ts";
import {
  decodeCommandPayload,
  decodeConfirmPayload,
  decodeDialogPathPayload,
  decodeOpenExternalPayload,
  decodePrintPdfPayload,
  decodeShellActionPayload,
  decodeShellShortcutPayload,
  decodeTabStatePayload,
  ensureDraftroomExtension,
  navigationDecision,
} from "./ipc.ts";
import { installApplicationMenu } from "./menu.ts";
import {
  buildTabContextMenuItems,
  toElectronContextMenuTemplate,
  type TabContextMenuItem,
} from "./menu-template.ts";
import { TAB_BAR_HEIGHT } from "./shell-html.ts";
import { printPdfPages } from "./pdf-print.ts";
import {
  adjacentTabId,
  matchShellShortcut,
  nextActiveTabAfterClose,
  pushClosedTab,
  reorderTabIds,
  tabIdForDigit,
  targetTabIdsForClose,
  type ClosedTabRecord,
  type TabCloseScope,
} from "./tabs.ts";

export type ElectronAppOptions = {
  readonly profileDirectory?: string;
  readonly editorDist?: string;
  readonly dialogs?: DialogProvider;
  readonly openExternal?: (url: string) => Promise<void>;
  readonly popupMenu?: (win: BrowserWindow, items: readonly TabContextMenuItem[]) => void;
};

type TabEntry = {
  readonly id: string;
  readonly webContentsId: number;
  readonly view: WebContentsView;
  window: DesktopWindow;
  title: string;
  path: string;
  dirty: boolean;
  hasSelection: boolean;
  readonly dirtyWaiters: Set<(dirty: boolean) => void>;
};

type DesktopWindow = {
  readonly win: BrowserWindow;
  tabs: TabEntry[];
  activeTabId: string;
  forceClose: boolean;
  closingPrompt: boolean;
  saveTimer: ReturnType<typeof setTimeout> | undefined;
};

const docsUrl = "https://github.com/draftroom/draftroom";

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

function tabLink(tab: TabEntry): string {
  if (tab.path.length > 0) return pathToFileURL(tab.path).href;

  return "draftroom://tab/" + tab.id;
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

  // Keep Chromium profile data inside the Draftroom profile directory.
  app.setPath("userData", join(profileDirectory, "electron"));

  await app.whenReady();

  const scope = Scope.makeUnsafe();

  const host = await Effect.runPromise(
    Scope.provide(startDesktop(profileDirectory, editorDist), scope),
  );

  const windows = new Set<DesktopWindow>();
  const tabsByWebContentsId = new Map<number, TabEntry>();
  const windowsByWebContentsId = new Map<number, DesktopWindow>();
  let closedTabs: readonly ClosedTabRecord[] = [];
  let lastFocusedWindow: DesktopWindow | undefined;
  let closed = false;
  let closingHost = false;
  let quitting = false;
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

  app.on("before-quit", (event) => {
    quitting = true;

    for (const dw of windows) {
      dw.forceClose = true;

      if (dw.saveTimer !== undefined) {
        clearTimeout(dw.saveTimer);
        dw.saveTimer = undefined;
      }

      if (!dw.win.isDestroyed() && !dw.win.isMinimized() && !dw.win.isMaximized()) {
        const next = parseBounds(dw.win.getBounds());

        if (next !== undefined) void queueBoundsSave(next);
      }
    }

    if (!closed && !closingHost) {
      closingHost = true;
      event.preventDefault();
      void pendingBoundsSave
        .then(() => shutdown())
        .finally(() => {
          app.exit(0);
        });
    }
  });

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

  function handleReload(dw: DesktopWindow | undefined, force: boolean, fromAccelerator: boolean) {
    const tab = activeTabOf(dw);

    if (tab === undefined || tab.view.webContents.isDestroyed()) return;

    if (fromAccelerator && tab.hasSelection) {
      dispatchCommandToTab(tab, force ? "PasteReplace" : "RenameSelection");

      return;
    }

    if (force) tab.view.webContents.reloadIgnoringCache();
    else tab.view.webContents.reload();
  }

  function runIpcShortcut(dw: DesktopWindow, action: typeof IpcShellShortcut.Type) {
    switch (action) {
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

      case "new-window":
        void createWindow({ offset: true });
        break;
      case "close-window":
        void requestCloseWindow(dw);
        break;
      case "dashboard":
        dispatchCommandToTab(activeTabOf(dw), "Dashboard");
        break;
      case "reload":
        handleReload(dw, false, true);
        break;
      case "force-reload":
        handleReload(dw, true, true);
        break;
      case "tab-1":
      case "tab-2":
      case "tab-3":
      case "tab-4":
      case "tab-5":
      case "tab-6":
      case "tab-7":
      case "tab-8":
      case "tab-9": {
        const digitMap = {
          "tab-1": 1,
          "tab-2": 2,
          "tab-3": 3,
          "tab-4": 4,
          "tab-5": 5,
          "tab-6": 6,
          "tab-7": 7,
          "tab-8": 8,
          "tab-9": 9,
        } as const;

        const target = tabIdForDigit(
          dw.tabs.map((item) => item.id),
          digitMap[action],
        );

        if (target !== undefined) activateTab(dw, target);
        break;
      }
    }
  }

  function attachShortcuts(contents: WebContents, resolveWindow: () => DesktopWindow | undefined) {
    contents.on("before-input-event", (event, input) => {
      const action = matchShellShortcut(input, process.platform);

      if (action === undefined) return;
      const dw = resolveWindow();

      if (dw === undefined) return;
      event.preventDefault();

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
          void createWindow();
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
    });
  }

  function waitForClean(tab: TabEntry, timeoutMs = 15000): Promise<boolean> {
    if (!tab.dirty) return Promise.resolve(true);

    return new Promise((done) => {
      const timer = setTimeout(() => {
        tab.dirtyWaiters.delete(listener);
        done(!tab.dirty);
      }, timeoutMs);

      const listener = (dirty: boolean) => {
        if (!dirty) {
          clearTimeout(timer);
          tab.dirtyWaiters.delete(listener);
          done(true);
        }
      };

      tab.dirtyWaiters.add(listener);
    });
  }

  async function saveTabBeforeClose(tab: TabEntry): Promise<boolean> {
    if (!tab.dirty) return true;
    const saved = waitForClean(tab);
    dispatchCommandToTab(tab, "Save");

    return await saved;
  }

  function destroyTab(tab: TabEntry) {
    tabsByWebContentsId.delete(tab.webContentsId);
    host.disposeTab(tab.id);

    if (!tab.window.win.isDestroyed()) {
      tab.window.win.contentView.removeChildView(tab.view);
    }

    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close({ waitForBeforeUnload: false });
    }
  }

  async function closeTabs(dw: DesktopWindow, targetIds: readonly string[]): Promise<boolean> {
    const targets = targetIds.flatMap((id) => {
      const match = dw.tabs.find((item) => item.id === id);

      return match !== undefined ? [match] : [];
    });

    if (targets.length === 0) return true;

    const approved: TabEntry[] = [];

    const confirmSequentially = async (index: number): Promise<boolean> => {
      const tab = targets[index];

      if (tab === undefined) return true;

      if (tab.dirty) {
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

  async function requestCloseWindow(dw: DesktopWindow): Promise<boolean> {
    if (dw.win.isDestroyed() || dw.closingPrompt) return false;
    const dirtyTabs = dw.tabs.filter((tab) => tab.dirty);

    if (dirtyTabs.length > 0) {
      dw.closingPrompt = true;

      try {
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

        if (choice === "save") {
          const saveSequentially = async (index: number): Promise<boolean> => {
            const tab = dirtyTabs[index];

            if (tab === undefined) return true;
            activateTab(dw, tab.id, false);
            const didSave = await saveTabBeforeClose(tab);

            if (!didSave) return false;

            return await saveSequentially(index + 1);
          };

          if (!(await saveSequentially(0))) return false;
        }
      } finally {
        dw.closingPrompt = false;
      }
    }

    dw.forceClose = true;

    if (!dw.win.isDestroyed()) dw.win.close();

    return true;
  }

  async function createTab(
    dw: DesktopWindow,
    optionsForTab?: { readonly openPath?: string; readonly activate?: boolean },
  ): Promise<TabEntry> {
    const tabId = crypto.randomUUID();

    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false,
        preload: join(import.meta.dirname, "preload.cjs"),
      },
    });

    const entry: TabEntry = {
      id: tabId,
      webContentsId: view.webContents.id,
      view,
      window: dw,
      title: "Untitled",
      path: "",
      dirty: false,
      hasSelection: false,
      dirtyWaiters: new Set(),
    };

    tabsByWebContentsId.set(entry.webContentsId, entry);
    dw.tabs.push(entry);
    dw.win.contentView.addChildView(view);
    attachShortcuts(view.webContents, () => entry.window);

    if (optionsForTab?.openPath !== undefined && optionsForTab.openPath.length > 0) {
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

    const closeWithScope = (closeScope: TabCloseScope) => {
      const targets = targetTabIdsForClose(
        dw.tabs.map((item) => item.id),
        tab.id,
        closeScope,
      );

      void closeTabs(dw, targets);
    };

    const items = buildTabContextMenuItems({
      canCloseOthers: others.length > 0,
      canCloseRight: right.length > 0,
      canMoveToNewWindow: dw.tabs.length > 1,
      onRename: () => {
        if (!dw.win.isDestroyed()) {
          dw.win.webContents.send(desktopIpcChannels.shellStartRename, tab.id);
        }
      },
      onReload: () => {
        if (!tab.view.webContents.isDestroyed()) tab.view.webContents.reload();
      },
      onCopyLink: () => {
        void clipboard.writeText(tabLink(tab));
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
    readonly openPath?: string;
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

      if (!dw.forceClose && !quitting && dw.tabs.some((tab) => tab.dirty)) {
        event.preventDefault();
        void requestCloseWindow(dw);

        return;
      }

      if (!quitting) {
        for (const tab of dw.tabs) destroyTab(tab);
        dw.tabs = [];
      }
    });
    win.on("closed", () => {
      for (const tab of dw.tabs) {
        tabsByWebContentsId.delete(tab.webContentsId);
        host.disposeTab(tab.id);
      }

      dw.tabs = [];
      windowsByWebContentsId.delete(winContentsId);
      windows.delete(dw);

      if (lastFocusedWindow === dw) lastFocusedWindow = Array.from(windows)[0];
    });

    await win.loadURL(Redacted.value(host.shellUrl()));

    if (init?.existingTab !== undefined) {
      const moved = init.existingTab;
      moved.window = dw;
      dw.tabs.push(moved);
      dw.activeTabId = moved.id;
      win.contentView.addChildView(moved.view);
      layoutWindow(dw);
      pushShellState(dw);
    } else {
      await createTab(dw, init?.openPath !== undefined ? { openPath: init.openPath } : undefined);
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
        else void createWindow({ openPath: filePath });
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

        if (dw === undefined) return;

        const next = adjacentTabId(
          dw.tabs.map((item) => item.id),
          dw.activeTabId,
          1,
        );

        if (next !== undefined) activateTab(dw, next);
      },
      onPreviousTab: () => {
        const dw = focusedDesktopWindow();

        if (dw === undefined) return;

        const prev = adjacentTabId(
          dw.tabs.map((item) => item.id),
          dw.activeTabId,
          -1,
        );

        if (prev !== undefined) activateTab(dw, prev);
      },
      onMoveTabToNewWindow: () => {
        const dw = focusedDesktopWindow();

        if (dw !== undefined) void moveTabToNewWindow(dw, dw.activeTabId);
      },
      onOpenDocs: () => {
        void openExternal(docsUrl);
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
    ipcMain.removeAllListeners(desktopIpcChannels.tabState);
    ipcMain.removeAllListeners(desktopIpcChannels.shellAction);
    ipcMain.removeAllListeners(desktopIpcChannels.shellShortcut);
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

  ipcMain.on(desktopIpcChannels.tabState, (event, payload: Schema.Json) => {
    if (navigationDecision(event.sender.getURL(), host.origin) !== "allow") return;
    const tab = tabsByWebContentsId.get(event.sender.id);

    if (tab === undefined) return;

    Effect.runFork(
      decodeTabStatePayload(payload).pipe(
        Effect.tap((next) =>
          Effect.sync(() => {
            tab.title = next.title.length > 0 ? next.title : "Untitled";
            tab.path = next.path;
            tab.dirty = next.dirty;
            tab.hasSelection = next.hasSelection;

            for (const waiter of tab.dirtyWaiters) waiter(tab.dirty);
            pushShellState(tab.window);
          }),
        ),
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
        Effect.tap(({ action }) => Effect.sync(() => runIpcShortcut(dw, action))),
        Effect.catchTag("SchemaError", () => Effect.void),
      ),
    );
  });

  app.on("activate", () => {
    if (windows.size === 0) void createWindow();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  app.on("will-quit", (event) => {
    if (closed) return;
    event.preventDefault();
    void shutdown().finally(() => app.quit());
  });

  refreshMenu();
  await createWindow();
}
