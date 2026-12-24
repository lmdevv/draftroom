# Progress

## Browser canvas

The first working slice supports an editable poster, new documents, nested frames, rectangles, ellipses, text, pan and zoom, selection, dragging, one corner resize handle, numeric properties, layer order, lock and visibility, duplication, undo, redo, autosave and JSON files. The editor stores one document and keeps up to 100 undo steps in memory.

Run `pnpm check` for reproducible checks. See [browser tests](../apps/editor/e2e/editor.spec.ts) and [core tests](../packages/core/src/editor.test.ts). No side-by-side parity comparisons are complete.

## Inline text

Double-click a text layer or select it and press Enter. A plain-text editor opens in the transformed layer. Escape, Ctrl or Command with Enter, and clicking elsewhere commit the edit as a single history entry. The browser test exercises focus, clipboard paste, exit and undo.

## History and regression coverage

An Effect SubscriptionRef publishes immutable history snapshots. Browser checks now include multi-layer movement, switching temporarily to the hand tool, wheel and middle-button pan, zoom limits and malformed file imports. The inventory still requires reference comparison for every implemented workflow.

## Frame layout

Freeform frames can switch to a horizontal or vertical stack. CSS flexbox controls spacing, alignment and justification. Drag a child to preview its new slot, then release to reorder its entire subtree in one undo step. Switching back to freeform restores stored positions. Frames support hidden, visible and scrolling overflow. The [browser tests](../apps/editor/e2e/flow.spec.ts) cover reflow, undo, clipping, hit testing, scroll and saved positions. Reference notes confirm freeform defaults and layout modes. Direct comparison remains open.

## Next

Add absolute positioning within stacks and pinning when a frame resizes. Preserve current flow settings and cover toggling and undo. Follow with sizing modes, selection, HTML import and export, and MCP access to the document.
