import type { KeyboardEvent } from "react";
import { matchCommand } from "./commands.ts";

/** The editor also uses Enter and Space for the selected layers, so they must stop at the button. */
export function stopActivationKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
}

const modifierKeys = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);

/** Commands of these groups look around or write a file. They never change the selected layers. */
const viewGroups = new Set(["Navigation", "Panels", "Zoom", "View", "Export"]);

const passingCommands = new Set(["undo", "redo", "download"]);

/** New, Open and Save belong to the desktop app and to the browser. */
const fileKeys = new Set(["n", "o", "s"]);

/**
 * Keep keys pressed in a panel away from the selected canvas layers. Undo, tools, view and file
 * commands still reach the editor.
 */
export function stopLayerKeys(event: KeyboardEvent<HTMLElement>): void {
  if (modifierKeys.has(event.key)) return;

  if ((event.ctrlKey || event.metaKey) && fileKeys.has(event.key.toLowerCase())) return;
  const command = matchCommand(event.nativeEvent, () => true)?.command;

  if (
    command === undefined ||
    !(
      viewGroups.has(command.group) ||
      passingCommands.has(command.id) ||
      command.id.startsWith("tool-")
    )
  )
    event.stopPropagation();
}
