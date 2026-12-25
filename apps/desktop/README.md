# Draftroom desktop

Run `pnpm desktop` from the repository root with Node 24, pnpm and system Chromium installed. It builds the editor and launches a standalone window. Once built, `pnpm --filter @draftroom/desktop start` launches it offline. Set `DRAFTROOM_CHROMIUM` to a different executable or `DRAFTROOM_PROFILE` to override the default `~/.draftroom` directory.

Use the Draftroom menu or the Chromium context menu to open, save, undo, redo and zoom. Chromium builds that disable unpacked extensions still have the header menu and keyboard shortcuts. Open and Save As accept absolute paths. Save adds the `.draftroom` suffix when necessary. The desktop window remembers its size, position and twelve recent paths. Document edits stay in memory until you save. Closing a modified document prompts for confirmation.

If the file changes elsewhere, **Reload** reads the disk version and **Keep mine** keeps your edits pending until you save. If you need both versions, use **Save As** and choose a different path.

Installed fonts appear with a Local label in the typography picker. Files carry the family name only. Missing families use a sans-serif fallback. Linux uses Fontconfig where available. The fallback scans standard font directories and derives names from filenames.

Open **MCP** to grant a local client access and copy its setup. The bridge shares the editor's loopback listener. Each enabled client session has its own bearer token, revoked when the socket closes. File editing is opt-in and scoped to the open document. Desktop commands and filesystem paths are outside the MCP tool set.
