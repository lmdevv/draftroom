# Progress

## Browser canvas

The first working slice supports an editable poster, new documents, nested frames, rectangles, ellipses, text, pan and zoom, selection, dragging, one corner resize handle, numeric properties, layer order, lock and visibility, duplication, undo, redo, autosave and JSON files. The editor stores one document and keeps up to 100 undo steps in memory.

Run `pnpm check` for reproducible checks. See [browser tests](../apps/editor/e2e/editor.spec.ts) and [core tests](../packages/core/src/editor.test.ts). No side-by-side parity comparisons are complete.

Next, add on-canvas text editing and exercise its focus and history transitions in Chromium. Then prioritize layout, viewport selection and export. Audit the inventory against reference behavior throughout.
