# Gap audit

Started on 2026-12-26 by Claude Opus 5.6, using Paper's web editor in Chrome 159 on macOS. Each item was seen in Paper, then looked for in Draftroom's source. The audit is not finished, so `manualReview` stays pending.

## Added to the inventory

| Scenario                        | Seen in Paper                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| `input.hotkeys-dialog`          | Ctrl+Shift+? opens a searchable list of shortcuts                                  |
| `canvas.context-menu`           | Right-click on a layer or empty canvas opens a menu of commands                    |
| `documents.panel-tabs`          | The left panel has Design, Components and Theme tabs on Option+1, 2 and 3          |
| `canvas.multi-inspector`        | Several selected layers share an inspector that shows mixed values                 |
| `canvas.size-label`             | The selected layer's size appears below it                                         |
| `canvas.navigation-preferences` | Right-click to pan, zoom that centers the selection, and quieter agent animations  |
| `rendering.shape-switch`        | A rectangle can become an ellipse and back                                         |
| `rendering.image-tools`         | An image offers color extraction and background removal                            |
| `rendering.shadow-types`        | A shadow can follow the box or the drawn shape                                     |
| `text.layout-settings`          | Text has automatic line height, wrapping modes, vertical alignment and filler text |
| `output.export-shortcuts`       | Shift+Command+E exports. Option+Command+R exports video                            |
| `history.selection-steps`       | Selection changes are undo steps and quick edits merge. The owner chose not to     |

## Smaller differences in existing scenarios

- `artboards.presets-and-creation`: Paper also has presentation, smartwatch and paper sizes. Draftroom now has these groups, with common sizes instead of measured ones.
- `documents.cover-and-icons`: Paper sets a layer as the file's cover from its menu.
- `rendering.box-shadows`: a new shadow in Paper is 0, 2, 3, 0 with black at 20%. Draftroom now uses the same values.
- `import.generate-images`: Paper offers seven aspect ratios. Draftroom's live artwork now offers seven. Its offline generator has three presets and custom sizes.
- `styles.theme-modes`: Paper offers a starter theme. Draftroom now offers its own.
- `text.underline-shortcut`: Command+Shift+S strikes text through in Draftroom's browser version. In the desktop app it is Save As.
- `documents.layer-hierarchy`: Draftroom listed layers from front to back. It now lists them from back to front, as Paper does.

## Checked and present

Both editors list 30 shaders. Draftroom also has cursor chat, file duplication, video export, a **Copy as** menu for one layer on right-click and one opacity field for mixed selections.

## Audited on 2026-12-27 (live Paper web editor + MCP)

See [components and overrides](comparisons/2026-12-27-components-and-overrides.md) and [MCP and UI panels](comparisons/2026-12-27-mcp-and-ui-panels.md) for measured details.

- **Component instance overrides (`components.instance-overrides`):** Paper allows instances to override border, corner radius, outline, shadows, filters, and padding/layout in addition to text, fill, visibility, typography, and opacity. Draftroom currently restricts overrides to text, fill, visibility, type style, and opacity.
- **Component editing (`components.create-and-instantiate`):** Paper's Components tab shows `"Ask your agents to create components to get started."` when empty, exposes `Rename` and `Delete` on right-click, and inserts an instance on double-click; definitions are authored via `write_jsx_component`.
- **Theme panel (`styles.color-and-type-tokens`, `styles.spacing-and-radius-variables`):** Paper's Theme tab exposes 11 Tailwind v4 token categories in 3 groups (`Color`, `Opacity`, `Radius`; `Spacing`, `Container`, `Breakpoint`; `Font family`, `Font weight`, `Font size`, `Line height`, `Letter spacing`) plus `"Use starter theme"`.
- **Main menu (`canvas.context-menu`):** Paper also has **`Open links in desktop app`** and **`Open in desktop app`**.
- **Paper MCP tools (`mcp.*`):** Paper exposes 49 live tools (35 shared names with Draftroom's 47). Missing in Draftroom: `write_jsx`, `duplicate_nodes`, `export`, `export_jsx`, `export_jsx_component`, `get_fill_image`, `list_comment_thread_authors`, `get_guide`, `open_file`, unified `*_resources` naming, and batch `familyNames: string[]` on `get_font_family_info`.
- **Share dialog (single-user inspection):** Exposes two link-access modes (`Only team members can access`, `Anyone with the link can access`), `Copy link`, email `Invite`, and member roles.

Closed since: the instance overrides, the 11 token types and the MCP tools above.

## Canvas, layout, selection and text

Measured on 2026-12-27 and fixed the same day. See [canvas](comparisons/2026-12-27-canvas.md) and [layout and drawing](comparisons/2026-12-27-layout-and-drawing.md) for the results and the remaining differences.

## Inspector panels

Every settings button and menu in the inspector was opened on 2026-12-27 for a rectangle, a frame, a stack and a text layer. Paper's video export needs a paid plan and was not opened.

The three gaps found here are closed: gradient mixing, midpoints, radial sizes and even spacing, a list of exports saved with a layer, and baseline alignment.

New layout guides now start like Paper's. An image fill shows a sample picture until one is chosen, and a button adds a border one side at a time.

Present in both: blend modes, line styles, shadow types, shape switch, corners, padding for each side, sizing modes, space between, wrapping, frame size groups, guide types, and the image formats and copy commands.

Found in a second pass on the same day. A blend mode for each fill, hiding one border side, relative widths and heights, and a pin that stretches in proportion are done. The [text, sizing and inspector report](comparisons/2026-12-27-text-sizing-and-inspector.md) has the details.

Closed since: `Detach instance` and `Reset instance` in the layer menu, `Duplicate file` in the main menu, and `Zoom using number keys`. That setting was off when it was measured again. With it on, 0, 1 and 2 zoom to 100%, everything and the selection, and digits no longer set the opacity.

## Paper's public notes

On 2026-12-27 every statement in Paper's build log and docs was checked against Draftroom: 631 claims. 464 work the same, 47 work differently, 43 are missing, 30 cannot be judged without the Paper app and 17 do not apply. The checks used existing tests and short scripts in Chromium. 26 of the matches rest on reading the code only.

Missing, in the order in which a person would notice:

- a browser extension that copies an element of a web page
- text editing that survives a change of tab, and selection outlines that hide while nudging or undoing
- side panels that can be resized, a Recents view and folder menus in the dashboard
- color tokens for borders, outlines, shadows, text strokes, underlines, gradient stops and the page color
- a size of its own for an instance, and fills, borders and shadows for a whole SVG
- the modifier keys that keep children in place on resize and keep a layer absolute on drop
- several frames in one PDF from the export panel
- a placeholder while a picture loads, and loosely written colors in color fields
- the pen that continues a path, half pixel points, and M for Move
- update checks and installers for Windows, macOS, Deb and RPM
- negative gaps from Figma, `.ttc` fonts, font hints and axis previews

Kept as they are: components are drawn on the canvas instead of written as JSX, Recraft stands in for a vector model that OpenRouter does not offer, Command+W closes a tab, and HEIC pictures need the system's decoder.

## Not yet audited

- **Font menu dropdown** (opening `Font family` / `Font style` in Chrome waits on the native `local-fonts` permission prompt; `Features` and `Formatting` popovers were audited).
- **Sharing with two people** (live 2-account concurrent presence/editing/role check).
- **Desktop app's menus after sign-in** (`Paper.app` 0.5.19 is installed on macOS, not yet launched and inspected).
