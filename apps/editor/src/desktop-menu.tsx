import { type DesignFile } from "@draftroom/core";
import type { useDesktop } from "./desktop-bridge.ts";
import type { DesktopCommand } from "./desktop-protocol.ts";
import "./desktop.css";

type Desktop = NonNullable<ReturnType<typeof useDesktop>>;

const menuCommands: readonly (typeof DesktopCommand.Type)[] = [
  "New",
  "Open",
  "Save",
  "Save As",
  "Undo",
  "Redo",
  "Zoom In",
  "Zoom Out",
  "Zoom Reset",
  "Dashboard",
];

/** Chromium supplies the platform popup, keyboard navigation and native focus behavior. */
export function DesktopMenu({ desktop, design }: { desktop: Desktop; design: DesignFile }) {
  const available = new Set<string>(desktop.families);
  const missing = new Set<string>();

  for (const page of design.pages) {
    for (const layer of page.layers) {
      const family = layer.typography?.family;

      if (family?.startsWith("local:") === true && !available.has(family))
        missing.add(family.slice(6));
    }
  }

  return (
    <>
      <select
        aria-label="Draftroom menu"
        className="brand desktop-menu"
        value=""
        disabled={!desktop.ready}
        onChange={(event) => {
          const value = event.currentTarget.value;
          event.currentTarget.blur();
          const command = menuCommands.find((item) => item === value);

          if (command) desktop.command(command);
          else if (desktop.recent.includes(value)) desktop.open(value);
        }}
      >
        <option value="" disabled>
          Draftroom
        </option>
        {menuCommands.map((command) => (
          <option key={command}>{command}</option>
        ))}
        {desktop.recent.length > 0 && (
          <optgroup label="Open recent">
            {desktop.recent.map((path) => (
              <option key={path}>{path}</option>
            ))}
          </optgroup>
        )}
      </select>
      <div className="desktop-notices">
        {desktop.error && (
          <div role="alert">
            {desktop.error}
            <button onClick={desktop.dismiss}>Dismiss</button>
          </div>
        )}
        {desktop.conflict && (
          <div role="alert">
            This file changed on disk.
            <button onClick={() => desktop.open(desktop.path)}>Reload</button>
            <button onClick={desktop.keep}>Keep mine</button>
          </div>
        )}
        {missing.size > 0 && (
          <output>Missing font · {[...missing].join(", ")}. Using sans-serif.</output>
        )}
      </div>
    </>
  );
}
