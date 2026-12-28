import { useMemo } from "react";
import { type DesignFile } from "@draftroom/core";
import type { useDesktop } from "./desktop-bridge.ts";
import type { DesktopCommand } from "./desktop-protocol.ts";
import { missingLocalFonts } from "./local-faces.ts";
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
  const missing = useMemo(
    () => (desktop.fontsPending ? [] : missingLocalFonts(design.pages, desktop.families)),
    [design.pages, desktop.families, desktop.fontsPending],
  );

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
        {missing.length > 0 && (
          <div>
            <output>Missing font · {missing.join(", ")}. Using sans-serif.</output>
            <button
              onClick={() => {
                void desktop.refreshFonts();
              }}
            >
              Reload fonts
            </button>
          </div>
        )}
      </div>
    </>
  );
}
