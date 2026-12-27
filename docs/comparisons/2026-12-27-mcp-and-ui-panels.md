# MCP tools, Theme panel, Font features, and menus in Paper and Draftroom, 2026-12-27

This comparison audits Paper's live MCP tool surface (49 tools) and editor panels (Theme, Font features, Formatting, Share dialog, Main menu, and Zoom menu) against Draftroom `main` (`057511a`). Material differences remain open, so no scenario is marked verified from this report.

## Setup

- **Paper:** web editor at `app.paper.design` in Chrome on macOS via the `browse` extension and live Paper MCP (`49` tools discovered), on 2026-12-27.
- **Draftroom:** `main` at `057511a` (`packages/core/src/mcp-protocol.ts`, `apps/editor/src/editor-menus.tsx`, `apps/editor/src/theme-controls.tsx`, `apps/editor/src/font-menu.tsx`).
- **Actions:** enumerate all 49 Paper MCP tool signatures and compare against Draftroom's 47 tools; call `get_font_family_info` on `["Inter", "Playfair Display", "NotARealFontXYZ"]`; inspect the Theme tab (`Create token` and `+` menus), `Features` and `Formatting` popovers on an existing `Inter` text layer, the `Share` dialog and its access dropdown, the top-left main menu, and the zoom menu.

## 1. MCP tools (49 in Paper, 47 in Draftroom, 35 shared names)

### Tools present in Paper only (14)

| Paper tool                                                                                                     | Notes vs Draftroom (`057511a`)                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `write_jsx`                                                                                                    | Replaces deprecated `write_html`; writes JSX including component instances and named `slot` targets (`mode: "insert-children" \| "replace"`). Draftroom only exposes `write_html`.                                                                                                                   |
| `duplicate_nodes`                                                                                              | Deep-clones nodes with optional `parentId` and auto-positions duplicated artboards in blank space. Missing in Draftroom.                                                                                                                                                                             |
| `export`                                                                                                       | Exports nodes as image/video (`avif`, `jpg`, `mp4`, `pdf`, `png`, `svg`, `webm`, `webp`, `scale`, `durationSeconds`, `pdfQuality`, `pdfResampling`, or `"nodes-with-exports-only"`). Missing in Draftroom (which has `get_screenshot` and `export_combined_pdf`).                                    |
| `export_jsx`                                                                                                   | Clean codebase JSX export without internal node IDs (distinct from editing-oriented `get_jsx`). Missing in Draftroom.                                                                                                                                                                                |
| `export_jsx_component`                                                                                         | Clean codebase component export without internal `$id` attributes (distinct from `get_jsx_component`). Missing in Draftroom.                                                                                                                                                                         |
| `get_fill_image`                                                                                               | Returns a node's image fill at original full resolution. Missing in Draftroom.                                                                                                                                                                                                                       |
| `list_comment_thread_authors`                                                                                  | Lists all comment thread authors in a file with user ID, display name, activity counts, and last activity time. Missing in Draftroom.                                                                                                                                                                |
| `get_guide`                                                                                                    | Returns topic guides (`paper-mcp-instructions`, `components/using`, `components/creating`, `components/extracting`, `components/breaking-changes`, `components/shaders`, `figma-import`, `image-generation`, `mobile-status-bar`). Missing in Draftroom.                                             |
| `list_resources`, `rename_resource`, `move_resources`, `archive_resources`, `unarchive_resources`, `open_file` | Paper unifies files and folders into resource tools plus `open_file`. Draftroom splits these into 9 separate file/folder tools (`list_files`, `rename_file`, `rename_folder`, `move_file`, `move_folder`, `archive_file`, `archive_folder`, `restore_file`, `restore_folder`) and lacks `open_file`. |

### Parameter difference measured in shared tool

- `get_font_family_info` in Paper accepts **`familyNames: string[]`** (batch lookup) and returns `{ fontsPerFamily, errors }` with variable axes (`wght`, `opsz`) and named weights for upright and italic styles. Draftroom's `get_font_family_info` accepts a single **`family: string`**.

## 2. Theme panel

- Paper's `Theme` tab shows token count, search button, `+` menu, and empty-state buttons `"Create token"` and `"Use starter theme"`.
- Both `+` and `"Create token"` present **11 Tailwind v4 token types in 3 groups**:
  1. `Color` (`--color-*`), `Opacity` (`--opacity-*`), `Radius` (`--radius-*`)
  2. `Spacing` (`--spacing-*`), `Container` (`--container-*`), `Breakpoint` (`--breakpoint-*`)
  3. `Font family` (`--font-*`), `Font weight` (`--font-weight-*`), `Font size` (`--text-*`), `Line height` (`--leading-*`), `Letter spacing` (`--tracking-*`)
- Draftroom currently groups tokens into Color tokens, Typography tokens, and Number variables rather than all 11 individual Tailwind v4 token categories.

## 3. Text inspector: Features, Formatting, and Font menu

- **Features popover:** Live `"Lorem ipsum"` preview plus grouped OpenType `Off | On` toggles read from the active font (`Numbers`, `Stylistic sets`, `Character variants`, `Case and position`, `Ligatures`, `Fractions`, `Spacing`).
- **Formatting popover:** Live `"Lorem ipsum"` preview plus `Alignment` (4 options), `Case` (None / `AA` / `aa` / `Aa`), `Wrap` (`Normal` dropdown), `Keep words` (`Off | On`), and `Truncation` (`Off | On`). Matches Draftroom's Formatting panel closely.
- **Font family / Font style dropdown:** Clicking `Font family` or `Font style` in Paper triggers Chrome's native `local-fonts` permission prompt behind a dimmed `.bg-dialog-backdrop`. Because `local-fonts` remained in `"prompt"` state during this unattended check, the open family list itself was not inspected yet.

## 4. Share dialog, Main menu, and Zoom menu

- **Share dialog:** Access selector with two options (`Only team members can access`, `Anyone with the link can access`), `Copy link`, `Enter an email` + `Invite`, team access row (`Anyone at <Team> can access`), and member list with role (`owner`). Multi-user live sharing with two accounts was not tested yet.
- **Main menu:** `Back to dashboard` (`⇧⌘D`), view toggles (`Show pixel grid`, `Snap to pixel`, `Layout guides`, `Multiplayer cursors`, `Reduce agent animations`, `Use deep selection`, `Right click to pan`), `Open links in desktop app`, `Nudge settings…`, `Hotkeys…` (`⌃⇧?`), `Duplicate file`, and `Open in desktop app`. Draftroom's main menu omits `Duplicate file`, `Open links in desktop app`, and `Open in desktop app`.
- **Zoom menu:** `Zoom in` (`+`), `Zoom out` (`−`), `Zoom to 100%` (`⇧0`), `Zoom to fit` (`⇧1`), `Zoom to selection` (`⇧2`), `Zoom centers selection`, **`Zoom using number keys`** (checked by default), `Invert zoom direction`, `Scroll wheel zooms`, `Right click to pan`, view toggles, and `Show comments` (`⇧C`). Draftroom's zoom menu omits **`Zoom using number keys`**.
