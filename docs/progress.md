# Progress

## Browser canvas

The first working slice supports an editable poster, new documents, nested frames, rectangles, ellipses, text, pan and zoom, selection, dragging, one corner resize handle, numeric properties, layer order, lock and visibility, duplication, undo, redo, autosave and JSON files. The editor stores one document and keeps up to 100 undo steps in memory.

Run `pnpm check` for reproducible checks. See [browser tests](../apps/editor/e2e/editor.spec.ts) and [core tests](../packages/core/src/editor.test.ts). No side-by-side parity comparisons are complete.

## Inline text

Double-click a text layer or select it and press Enter. A plain-text editor opens in the transformed layer. Escape, Ctrl or Command with Enter, and clicking elsewhere commit the edit as a single history entry. The browser test exercises focus, clipboard paste, exit and undo.

## History and regression coverage

An Effect SubscriptionRef publishes immutable history snapshots. Browser checks now include multi-layer movement, switching temporarily to the hand tool, wheel and middle-button pan, zoom limits and malformed file imports. The inventory still requires reference comparison for every implemented workflow.

## Next

Prioritize layout inside frames. Add opt-in row and column layouts with padding and gap, preserve freeform documents and test how edits affect child positions and history. Follow with selection, HTML import and export, and MCP access to the document. Audit the inventory against reference behavior throughout.
