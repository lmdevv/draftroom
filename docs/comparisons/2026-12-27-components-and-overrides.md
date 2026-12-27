# Components and instance overrides in Paper and Draftroom, 2026-12-27

This comparison measures how Paper creates, displays, and overrides component instances against Draftroom's current implementation. Because material differences remain open, no scenario is marked verified from this report.

## Setup

- **Paper:** web editor at `app.paper.design` in Chrome on macOS via the `browse` extension and Paper MCP, on 2026-12-27. The web editor shows no version number.
- **Draftroom:** `main` at `057511a` (`packages/core/src/components.ts`, `apps/editor/src/editor-menus.tsx`, `apps/editor/src/component-controls.tsx`).
- **Fixture:** an original `AuditBadge` code component with `label?: string` (`"Badge"`) and `tone?: "mint" | "amber"` (`"mint"`), flex row layout, `8px 14px` padding, `#d9f5e8` / `#fef0c7` background, `12px` radius, `2px solid #1f2937` border, `0 2px 6px rgba(0,0,0,0.18)` shadow, `1` opacity, and a `BadgeLabel` `16px` `600` `#111827` text child. Placed as an instance inside an empty 360 × 240 artboard, then cleaned up afterward.
- **Actions:** inspect the empty and populated Components tab, place an instance, inspect its right-click context menu and inspector header, double-click the component entry in the Components tab, apply overrides via `update_styles` and `set_text_content` to the instance root and inner text child, read back `get_jsx`, `get_computed_styles`, and `get_tree_summary`, then delete the temporary component and artboard.

## Observed in Paper vs Draftroom

| Behavior                                 | Paper (measured 2026-12-27)                                                                                           | Draftroom (`057511a`)                                                                                                |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Empty Components tab                     | `"Ask your agents to create components to get started."` (no manual Create button in the tab)                         | Manual component creation from selected frame + Components tab listing                                               |
| Component list context menu              | `Rename`, `Delete`                                                                                                    | Create/select/manage in Components inspector                                                                         |
| Double-click component in Components tab | Inserts a new instance on the canvas with default props                                                               | Inserts or focuses component                                                                                         |
| Instance inspector header                | Component name, `Reset` button, `Detach instance` button, prop controls (`Label` text input, `Tone` segmented toggle) | Variant/prop controls, Detach and Reset in component controls                                                        |
| Instance layer context menu              | Includes `Detach instance` (`⌥⌘B`) and `Reset instance` alongside standard layer commands                             | Missing `Detach instance` (`⌥⌘B`) and `Reset instance` in [editor-menus.tsx](../../apps/editor/src/editor-menus.tsx) |
| Instance override: text & typography     | Stored on inner text node (`color`, `fontSize`, text content)                                                         | Supported (`text`, `type style`)                                                                                     |
| Instance override: fill & opacity        | Stored on instance (`opacity: 0.75`, fills)                                                                           | Supported (`fill`, `opacity`)                                                                                        |
| Instance override: visibility            | Deleting or hiding a rendered child stores an override                                                                | Supported (`visibility`)                                                                                             |
| Instance override: border                | Stored (`borderWidth: 4px`, `borderStyle: solid`, `borderColor: #DC2626`)                                             | **Missing** — follows main component                                                                                 |
| Instance override: corner radius         | Stored (`borderRadius: 24px`)                                                                                         | **Missing** — follows main component                                                                                 |
| Instance override: outline               | Stored (`outline: 2px solid #2563EB`)                                                                                 | **Missing** — follows main component                                                                                 |
| Instance override: shadows               | Stored (`boxShadow: #00000066 0px 6px 16px`)                                                                          | **Missing** — follows main component                                                                                 |
| Instance override: filters               | Stored (`filter: blur(2px)`)                                                                                          | **Missing** — follows main component                                                                                 |
| Instance override: layout/padding        | Stored (`paddingBlock: 16px`, `paddingInline: 24px`)                                                                  | **Missing** — follows main component                                                                                 |
| Unmodified sibling instance              | Keeps original defaults (`12px` radius, `2px` border, `100%` opacity, `"Badge"`)                                      | Same                                                                                                                 |

Since this comparison, instances can override all of these, and both commands are in the layer menu.

## Differences found that day

1. Expand Draftroom's `SlotOverrides` and component settlement in [components.ts](../../packages/core/src/components.ts) so instances can override `border`, `radius`, `outline`, `shadows`, `filters`, and `padding`/layout properties per layer, with `Reset` restoring them to the main component.
2. Add `Detach instance` (`⌥⌘B` / `Alt+Ctrl+B`) and `Reset instance` to Draftroom's layer context menu in [editor-menus.tsx](../../apps/editor/src/editor-menus.tsx) when an instance is selected.

## Not compared

Named JSX slots (`children` and custom slot props), nested component instances inside a component's code, and visual canvas-dragging of a component from the Components tab.
