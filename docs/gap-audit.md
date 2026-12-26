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

## Not yet audited

Font menu, component editing, which properties a component instance can override, theme panel, sharing with two people, the desktop app's menus after sign-in, and Paper's MCP tools.
