import type { MenuItemConstructorOptions } from "electron";
import { basename } from "node:path";

export type AppMenuHandlers = {
  readonly isMac: boolean;
  readonly recent: readonly string[];
  readonly canReopenClosed: boolean;
  readonly onNewFile: () => void;
  readonly onNewTab: () => void;
  readonly onNewWindow: () => void;
  readonly onOpen: () => void;
  readonly onOpenRecent: (filePath: string) => void;
  readonly onSave: () => void;
  readonly onSaveAs: () => void;
  readonly onCopyLink: () => void;
  readonly onCloseTab: () => void;
  readonly onReopenClosedTab: () => void;
  readonly onCloseWindow: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onDashboard: () => void;
  readonly onReload: (fromAccelerator: boolean) => void;
  readonly onForceReload: (fromAccelerator: boolean) => void;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onZoomReset: () => void;
  readonly onNextTab: () => void;
  readonly onPreviousTab: () => void;
  readonly onMoveTabToNewWindow: () => void;
  readonly onShowShortcuts: () => void;
};

/** Build the native File, Edit, View, Window, and Help menu template. */
export function buildApplicationMenuTemplate(
  handlers: AppMenuHandlers,
): MenuItemConstructorOptions[] {
  const recentSubmenu: MenuItemConstructorOptions[] =
    handlers.recent.length > 0
      ? handlers.recent.map((filePath) => ({
          label: basename(filePath) + " — " + filePath,
          click: () => handlers.onOpenRecent(filePath),
        }))
      : [{ label: "No Recent Documents", enabled: false }];

  const appMenu: MenuItemConstructorOptions[] = handlers.isMac
    ? [
        {
          label: "Draftroom",
          submenu: [
            { role: "about" },
            { type: "separator" },
            { role: "services" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
      ]
    : [];

  return [
    ...appMenu,
    {
      label: "File",
      submenu: [
        { label: "New File", accelerator: "CmdOrCtrl+N", click: () => handlers.onNewFile() },
        { label: "New Tab", accelerator: "CmdOrCtrl+T", click: () => handlers.onNewTab() },
        {
          label: "New Window",
          accelerator: "CmdOrCtrl+Shift+N",
          click: () => handlers.onNewWindow(),
        },
        { type: "separator" },
        { label: "Open…", accelerator: "CmdOrCtrl+O", click: () => handlers.onOpen() },
        { label: "Open Recent", submenu: recentSubmenu },
        { type: "separator" },
        { label: "Save", accelerator: "CmdOrCtrl+S", click: () => handlers.onSave() },
        {
          label: "Save As…",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => handlers.onSaveAs(),
        },
        {
          label: "Copy Link",
          accelerator: "CmdOrCtrl+L",
          click: () => handlers.onCopyLink(),
        },
        { type: "separator" },
        { label: "Close Tab", accelerator: "CmdOrCtrl+W", click: () => handlers.onCloseTab() },
        {
          label: "Reopen Closed Tab",
          accelerator: "CmdOrCtrl+Shift+T",
          enabled: handlers.canReopenClosed,
          click: () => handlers.onReopenClosedTab(),
        },
        {
          label: "Close Window",
          accelerator: "CmdOrCtrl+Shift+W",
          click: () => handlers.onCloseWindow(),
        },
        ...(handlers.isMac ? [] : ([{ type: "separator" }, { role: "quit" }] as const)),
      ],
    },
    {
      label: "Edit",
      submenu: [
        { label: "Undo", accelerator: "CmdOrCtrl+Z", click: () => handlers.onUndo() },
        { label: "Redo", accelerator: "CmdOrCtrl+Shift+Z", click: () => handlers.onRedo() },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Dashboard",
          accelerator: "CmdOrCtrl+Shift+D",
          click: () => handlers.onDashboard(),
        },
        { type: "separator" },
        {
          label: "Reload",
          accelerator: "CmdOrCtrl+R",
          click: (_item, _win, event) => handlers.onReload(event.triggeredByAccelerator === true),
        },
        {
          label: "Force Reload",
          accelerator: "CmdOrCtrl+Shift+R",
          click: (_item, _win, event) =>
            handlers.onForceReload(event.triggeredByAccelerator === true),
        },
        { type: "separator" },
        { label: "Zoom In", accelerator: "CmdOrCtrl+=", click: () => handlers.onZoomIn() },
        { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: () => handlers.onZoomOut() },
        { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: () => handlers.onZoomReset() },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        {
          label: "Next Tab",
          accelerator: "CmdOrCtrl+Alt+Right",
          click: () => handlers.onNextTab(),
        },
        {
          label: "Previous Tab",
          accelerator: "CmdOrCtrl+Alt+Left",
          click: () => handlers.onPreviousTab(),
        },
        {
          label: "Move Tab to New Window",
          click: () => handlers.onMoveTabToNewWindow(),
        },
        { type: "separator" },
        {
          label: "Close Window",
          accelerator: "CmdOrCtrl+Shift+W",
          click: () => handlers.onCloseWindow(),
        },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Keyboard Shortcuts",
          click: () => handlers.onShowShortcuts(),
        },
      ],
    },
  ];
}

export type TabContextMenuHandlers = {
  readonly canCopyLink: boolean;
  readonly canCloseOthers: boolean;
  readonly canCloseRight: boolean;
  readonly canMoveToNewWindow: boolean;
  readonly onRename: () => void;
  readonly onReload: () => void;
  readonly onCopyLink: () => void;
  readonly onMoveToNewWindow: () => void;
  readonly onClose: () => void;
  readonly onCloseOthers: () => void;
  readonly onCloseRight: () => void;
};

export type TabContextMenuItem =
  | { readonly type: "separator" }
  | {
      readonly type: "normal";
      readonly label: string;
      readonly enabled: boolean;
      readonly onClick: () => void;
    };

/** Build the native tab context menu items. */
export function buildTabContextMenuItems(
  handlers: TabContextMenuHandlers,
): readonly TabContextMenuItem[] {
  return [
    { type: "normal", label: "Rename", enabled: true, onClick: handlers.onRename },
    { type: "normal", label: "Reload", enabled: true, onClick: handlers.onReload },
    {
      type: "normal",
      label: "Copy Link",
      enabled: handlers.canCopyLink,
      onClick: handlers.onCopyLink,
    },
    {
      type: "normal",
      label: "Move to New Window",
      enabled: handlers.canMoveToNewWindow,
      onClick: handlers.onMoveToNewWindow,
    },
    { type: "separator" },
    { type: "normal", label: "Close", enabled: true, onClick: handlers.onClose },
    {
      type: "normal",
      label: "Close Others",
      enabled: handlers.canCloseOthers,
      onClick: handlers.onCloseOthers,
    },
    {
      type: "normal",
      label: "Close to the Right",
      enabled: handlers.canCloseRight,
      onClick: handlers.onCloseRight,
    },
  ];
}

/** Convert typed tab context menu items into Electron menu constructor options. */
export function toElectronContextMenuTemplate(
  items: readonly TabContextMenuItem[],
): MenuItemConstructorOptions[] {
  return items.map((item) =>
    item.type === "separator"
      ? { type: "separator" }
      : { label: item.label, enabled: item.enabled, click: () => item.onClick() },
  );
}
