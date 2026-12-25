import { Menu } from "electron";
import { buildApplicationMenuTemplate, type AppMenuHandlers } from "./menu-template.ts";

/** Install the native application menu. */
export function installApplicationMenu(handlers: AppMenuHandlers): Menu {
  const menu = Menu.buildFromTemplate(buildApplicationMenuTemplate(handlers));
  Menu.setApplicationMenu(menu);

  return menu;
}
