# 2. Register-based multiplayer sync, self-hosted server, and live presence

Accepted for multiplayer editing, offline merge, and live presence.

## Context

Draftroom's document model (`DesignFile` v2) is a validated multi-page tree of layers with tokens, theme modes, components, variants, instances, breakpoints, and responsive layout properties. Editing in the single-user editor produces immutable `DesignFile` revisions through `session.ts`, which previously stored full document snapshots in a bounded undo stack.

To support real-time multiplayer, offline merge on reconnect, and live collaborator presence without requiring any hosted service, we need:

1. Deterministic convergence of concurrent edits to a valid `DesignFile`.
2. Conflict-free survival of disjoint edits and distinct properties on the same layer.
3. Operation-based local undo that never reverts another collaborator's edits.
4. A self-hostable sync server with durable persistence and clean extension seams for upcoming comments, sharing roles, invitations, and comment MCP tools.
5. Ephemeral presence (cursors, selection highlights, avatars, viewport follow, cursor chat, and connected MCP agents) that never pollutes undo history or document storage.

## Decisions

### 1. Register-based shared document (not snapshots)

The shared state of a room is a `Replica`: a collection of last-writer-wins (LWW) registers keyed by stable entity identity.

- **Document metadata**: `name`, `themeMode`.
- **Pages** (`PageId`): `alive`, `name`, `icon`, `order`.
- **Dividers** (`DividerId`): `alive`, `order`. Pages and dividers share one fractional-index order space so reordering or inserting an entry updates only the moved entry's order key.
- **Theme modes** (`ThemeModeId`): `alive`, `name`, `order`.
- **Tokens** (`ColorTokenId`, `TypographyTokenId`, `NumberVariableId`): `alive`, `name`, `alias`, `value`, `overrides`, `order`.
- **Layers** (`LayerId`): `alive`, `pageId`, `parent`, `order`, plus one register per top-level `Layer` field.
- **Fills of a layer** (`FillId`): `alive`, `order`, plus one register per paint field. The document lists fills by position, so these IDs exist only in the replica (`collab-fills.ts`). A layer without stored IDs derives them from the positions of its fills. The layer's own `fill` fields and `layer.set` writes to them always mean the fill the layer started with, wherever it moved. Removed fills stay in the record as up to 16 tombstones per layer. They keep taking edits, so undoing a removal brings back the newest version. The undo also carries its own copy of the fill, with its color token and its role as the layer's own fill, for when the tombstone is gone. It restores that one fill (`leads` makes it the main fill again above a linked one) and never writes the whole list, so changes to the other fills stay. An edit that replaces the whole list, such as a pasted style, is one `layer.fill.replace` register write, so the last replacement wins as a whole. The room stores which replacement made the list. Undo restores the previous list only while that is still the current one or an equal one, and keeps the fills that others added since. A write to the whole `fillStack` from an older version is matched against the current fills and applied to each of them. An instance's fill override is still one register, and its opacity token is always written together with it.
- **Token links** (`collab-links.ts`): one `layer.link` register per property in `tokenBindings` and `numberBindings`, so links of different properties merge. The opacity token of a layer's own fill is stored with that fill instead, so it never moves to another one. Undo brings a link back only while the value it drives is still the one that the edit left. A write to a whole links field from an older version is still read.
- **Extra CSS of a layer** (property name): one register per declaration in `otherStyles` and one per on-off switch in `otherStylesDisabled` (`collab-styles.ts`). Adding a declaration that was absent always switches it on, and a switch for an absent declaration is ignored. A change that would exceed the limits of a layer is ignored too. Older apps write either field as a whole, which still works. An instance's override of its extra CSS is still one register.
- **Per-client state**: `activePageId`, `selection`, and `camera` are never represented in the replica and never synced.

Ordering uses lexicographical base-62 fractional indexing (`order-key.ts`). When diffing sibling or page lists, a longest-increasing-subsequence pass preserves stationary siblings' keys so reordering moves rewrite only the moved entries.

### 2. Total server order and optimistic client rebasing

A `SyncPatch` carries an `OpId` (`clientId` + monotonic `seq`) and an ordered list of register writes/unsets validated by Effect Schema.

- The server assigns every accepted patch a monotonically increasing `ServerSeq`. That total order is the conflict rule across all replicas.
- Clients apply local patches optimistically onto their local view, persist pending patches locally, and rebase remaining pending patches over each confirmed `ServerSeq` from the server.
- Resending an `OpId` is idempotent: the server records `(room_id, client_id, op_seq) -> (server_seq, patch digest)` in SQLite, kept across log compaction, and confirms an exact retry without applying it again. It keeps a digest, not a second copy, so embedded images are not stored twice.
- Room version 3 adds separate registers for extra CSS, and values that version 2 refuses: percentage sizes, Stretch pins with their shares, off switches for extra CSS and the opacity of a color on a part of a text. An older app that receives one of them asks for a reload and keeps its unsent edits.
- Room version 4 adds shader colors that follow a token. An older app gets the colors themselves, and its edits keep the links it was not shown (`older-app.ts`).
- Room version 5 adds placement styles (margins, `flex`, `order`, `z-index` and the like in `otherStyles`). An older app cannot keep them, so it leaves with a request to update and keeps its unsent edits. A newer app holds these styles back from an older server and sends them after its update.
- Room version 6 adds content slots (`contentSlot`, `contentSlotCleared`). They change which layers belong to a component, so an older app cannot edit such a room without damage. It leaves with a request to update, and its edits are never rejected, because a rejection makes an app forget them. It can join again when no slot is left. A filled slot also stores `contentSlotCleared`, so it stays empty when two people each delete one of its last two layers.
- Room version 7 adds color token links on borders (including single sides), outlines, shadows, text strokes, underlines, gradient stops, extra fills in a stack, text runs, and page fills. An older app is asked to update whenever a room uses the new links. A link on the main fill is not one of them, whichever fill that is. Links on deleted layers, pages and fills do not count either, so an older app can join again after they are gone.
- **The color beside a link is never read while the link exists.** Editing a token or switching a theme mode writes only the token or the mode, so it never overwrites what others change in a layer, and the color that a room stores next to a link can be out of date. Showing a document resolves every link. Comparing two versions ignores the stored color. Whoever ends a link writes the color that it showed:
  - A detachment, or a new color in place of a link, writes the color and the end of the link together. An undo treats the two as one value: it writes both back or neither, and it recognizes a fill by its link while it has one.
  - Deleting a color token sends only that. `applyPatch` ends every link to the token right there in the history, on layers, deleted layers, removed fills, overrides and page fills, with the color each one showed. An instance in another theme mode than its main component keeps its color as an override, as in a local file. Changes to layers later in the same patch apply on top. A link that arrives after its token is gone ends the same way (`collab-lost-links.ts`). So a room never stores a link to a deleted token. A deletion counts before a change of the theme modes in the same patch, because a link leaves the color that was shown.
  - **Undoing the deletion of a color token gives back links and nothing else.** The room notes beside each layer and page which links a deletion ended, with the token, the place and the color that was left (`ended`). The undo sends one short operation, `colorToken.alive` with `links`, and `applyPatch` gives a link back wherever its place still has that color. Everything else in the layer stays as people left it, also when they were offline. A place with a new color or another link keeps it.
    - Border sides, outlines, text strokes, underlines and named shader colors are found by name. A shadow, a gradient stop, a text run, a color in the list of a shader and an extra fill in an override have no name, so everything but their color describes them, for an extra fill also whether it is above or below the main one (`color-places.ts`). Equal ones pair up in their order while there are as many as before. One that changed is the former one it is most like. A place gets no link when it could also be a former place without one. A place that followed another token later only goes back to that one.
    - A color token that follows the deleted one (`alias`) works the same way. The room ends the alias, the token keeps the colors that it showed, and the undo gives the alias back unless someone changed that token since. So nobody sends or reads the colors beside an alias, and a recolor writes only the token it is about.
    - The deletion can make an instance store an override, or make one unnecessary (`kept`). The undo takes that back too, unless someone changed it.
    - Redoing is a deletion like any other: it leaves the colors that are shown at that moment. So a recolor or a mode switch in between stays.
    - The room forgets its notes about a token when the token returns. If someone else defines the same token anew, nothing gets linked to it. A room that lost the notes, because an older server keeps it, gets the links from the copy that the undo step carries.
  - Apps and servers from before version 7 do not know this rule. `explicitPatch` spells out what a deletion or its undo changes, for the patches that a server sends to such an app and for the ones that an app sends to such a server. Their own patches write the color of every link they end, so the server applies their token deletions last. Saved rooms from before the rule stored every color, so their remaining links to deleted tokens end with the stored one.
- Room version 8 adds component instance size overrides (`width`, `height`, `widthSizing`, `heightSizing`, and size variable or container token links in `overrides`) and the place of a resized layer inside an instance (`offsetX`, `offsetY`). Width and height are separate override registers so concurrent resizes of different axes merge without conflict. An older app is asked to update whenever a room holds live instance size overrides, and can join again once those instances are deleted.
- Room version 9 adds Fill, Border, Outline, Shadow, Corners, and token bindings on groups (`svgPanelsVersion`). A group stores these styles whatever it holds, and shows them only as an SVG, while it holds paths and nothing else. The optional `drawing: false` marks a filled group that is not a pen drawing. Older apps strip or ignore these values, so they are asked to update while a shown style, or a hidden one that they would lose, is in the room. A hidden border, outline or solid fill of an ordinary group does not lock them out, because they keep it.
- A client that sees a gap in `ServerSeq` rejoins instead of applying the later patch. A client ahead of a restored server receives a full snapshot.
- A client replaces its copy with a full snapshot when the server now reads a different room version than the one the copy came from. Servers before version 2 do not store fill IDs, so a kept copy could name the same fill differently from the server. Edits that wait to be sent and undo steps are renamed to the server's fill IDs (`collab-fill-names.ts`). Saved copies carry the version they came from; one without a version counts as version 1.

### 3. Deterministic normalization rules

`normalizeReplica` projects any `Replica` into a `DesignFile` guaranteed to pass `designSchema`:

- **Delete beats concurrent edit**: entity deletion sets `alive = false` (a tombstone). Concurrent field writes update field registers without flipping `alive`, so the entity stays deleted regardless of arrival order.
- **No lost children**: a layer whose parent frame is tombstoned goes to the nearest surviving frame that can hold it, or to the page root (`parent = null`) if none survives. It follows a frame that moved to another page. Layers on a deleted page reattach to the first surviving page's root. If all pages are concurrently deleted, a deterministic fallback page (`canvas` / `"Canvas"`) is synthesized.
- **Rescued layers keep their place**: `rescueLayer` in `components.ts` is the one rule for content whose slot or frame is gone, in a file and in a room. The layer lands right after the branch it came from, at the same place, turn and size on the page, and stays hidden if something around it was hidden. In a stack it is pinned to its place. An editor passes the boxes that the browser drew. A room has no browser and must give everyone the same result, so `stack-boxes.ts` works out the place from the saved sizes. A line that wraps counts as one line there, and a grid only tells where its content starts.
- **Cycle prevention**: when a patch sets `parent` on a layer, any parent write that introduces a cycle with the current parent graph is ignored, so of two concurrent moves that would form a cycle, the later one (higher `ServerSeq`) is ignored. `normalizeReplica` also breaks any residual cycle deterministically by `(parentSeq, id)`.
- **Dangling references**:
  - Deleted theme modes are stripped from document/layer `themeMode` and token `overrides`.
  - A token whose alias target was deleted keeps the colors that it showed; concurrent alias cycles are broken deterministically by ID.
  - Dangling typography and number variable bindings detach (a deleted color token took its links along when it was deleted); surviving bindings synchronize resolved layer values with the active mode.
  - Deleted component mains detach dependent variants and instances into ordinary layers via `propagateComponents`; concurrent component dependency cycles detach the cycle-closing instance; invalid variant axes or deleted variants fall back cleanly to the main frame.
- **Unique names**: duplicate case-insensitive names on theme modes, tokens, breakpoints, and component properties receive deterministic numeric suffixes (`" 2"`, `" 3"`, …) ordered by `(order, id)`.

### 4. Operation-based undo in rooms and exact snapshots standalone

Every document edit in `apps/editor/src/session.ts` flows through `record`.

- **Standalone (offline / outside a room)**: `record` stores exact `DesignFile` snapshots in the 100-entry history stack and never runs `diffReplica` or `normalizeReplica`, guaranteeing exact single-user undo fidelity.
- **Collaborative room**: `record` diffs `current.replica` against the next `DesignFile` to produce a `SyncPatch`, checks the encoded frame against the 64 MiB sync limit before enqueueing, and records per-register before/after deltas. Undo (and redo) builds a new patch that writes back only registers whose current value still equals the value the local edit wrote, never reverting another collaborator's edit. File switches (`New`, `Open`, library switches) are refused inside a room with a clear notice so local files cannot corrupt room sync state.

### 5. Per-tab identity, IndexedDB offline durability, and viewer downgrade safety

- Browser room state is stored in IndexedDB (`draftroom.collab.v3`, by server and room, see [ADR 0008](0008-links-and-offline-edits.md)) in two separate stores: `rooms` (last confirmed replica snapshot) and `tabs` (per-tab `clientId`, `nextOpSeq`, and `pending` queue), so `allocateOpId` and local edits never serialize the full confirmed replica.
- Each live tab acquires an exclusive Web Lock (`draftroom.collab.tab.<roomId>.<clientId>`). Opening a second tab or duplicating a tab sees the existing lock held and mints a fresh `clientId` and queue. Closing a tab releases its lock so a newly opened tab adopts any orphaned offline queue and replays it on reconnect.
- Storage failures surface a visible warning banner rather than silently dropping offline edits. If a client with unsynced offline edits reconnects as a `viewer` (or receives `Unauthorized`), the unsynced document is captured before clearing `pending` and offered as a `.draftroom.json` download.

### 6. Self-hostable Node + SQLite server (`apps/server`)

- Built as a standalone workspace package with zero hosted dependencies, using `ws` and Node's built-in `node:sqlite` (`DatabaseSync` in WAL mode with `synchronous = FULL`).
- Each accepted patch is decoded, applied against the active room's in-memory cached replica (updated only after `COMMIT`, evicted on failure or when the last client leaves), normalized, and validated against `designSchema` invariants before commit. Invalid patches or conflicting payloads submitted under an already-committed `OpId` are rejected with `InvalidPatch`.
- All rooms share one SQLite connection, so a semaphore keeps other work out of an open transaction.
- Storage errors (`InternalError`) close the WebSocket with code `1011` and abort queued messages on that socket so later patches cannot overtake the failed one before the client reconnects and replays in order.
- Per-socket patch rate limits apply back-pressure (pausing the socket and sleeping inside the serial queue) rather than dropping valid edits on burst reconnects.
- Post-Join payloads allow up to 64 MiB (for embedded raster images), while pre-Join frames are capped at 64 KiB.
- Periodic log compaction snapshots the normalized replica state into `rooms` and prunes compacted rows from `patches` while preserving `op_dedup` for idempotency.
- Binds to `127.0.0.1` by default, checks `Origin` on WebSocket upgrade, and never logs room tokens.
- Authorization is isolated behind an Effect `Access` service with roles `viewer` and `editor`, enforced on every patch on the server from day one, leaving a clean seam for accounts, share links, comments, and invitations.

### 7. Ephemeral presence

Presence messages (`name`, `color`, `kind: "user" | "mcp"`, `pageId`, world-space `cursor`, `selection`, `viewport`, and ephemeral `chat`) travel on a separate message channel, coalesced to ~30 Hz, stored outside `session.ts`, and never touch undo history, dirty state, or persistence. Silent or closed sockets are pruned promptly and broadcast `PeerLeft`.
