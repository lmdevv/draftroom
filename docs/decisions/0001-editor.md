# 1. Keep a serializable document separate from interaction state

Accepted for the browser prototype.

A document contains ordered layers. A child references a preceding frame by a branded ID. The schema verifies finite geometry, positive dimensions, unique IDs and valid ancestry on import and commit. Siblings paint in document order. A frame at the root has an artboard caption. A nested frame clips its children in its own coordinate system.

The editor renders the tree with DOM elements under a single camera transform. The pointer handler converts viewport coordinates into document coordinates and then into the parent's local space. Panning and zooming never change stored positions. Gestures can preview a command and publish it once on release. A text edit commits on blur. Undo retains a bounded list of document snapshots.

Effect owns parsing, validation, I/O failures and the parity checker. An Effect SubscriptionRef holds the current sheet, status and immutable history. React listens to its change stream. Failed imports preserve the active document and failed downloads produce a visible message. Pure geometry currently uses numeric points. Introduce distinct coordinate types as the transform API grows, and measure large scenes before changing reactive state or adding culling.

The first storage adapter writes one JSON document to local storage. A decode failure pauses writes so an unreadable original survives. Downloads are separate backups. Multiple documents, large assets, crash recovery and concurrent tabs require a different storage strategy. Test migrations with existing documents before replacing the adapter.
