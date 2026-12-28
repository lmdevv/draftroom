# 4. Anchored canvas comments, live sync, local persistence, and MCP comment tools

Accepted for collaborative review comments, local file comments, and comment MCP tools.

## Context

Draftroom's multiplayer foundation (`0002-collaboration.md`) syncs the design tree as LWW registers over `apps/server`, and document sharing (`0003-sharing.md`) provides verified `AccessGrant` / `ConnectionIdentity` principals (`principalId`, `displayName`, `role`, `authSource`) across team members, public share links, and legacy room tokens. Design review requires persistent, anchored discussion threads across both shared rooms and standalone local files, plus MCP tools so agents can read and resolve feedback.

Constraints and goals:

1. **Separation from document state**: Comment threads must never enter the design file's undo/redo history or document `Replica` patches. In the desktop app a new comment does mark the file as unsaved, because comments are saved in the file.
2. **Exact anchoring**: A pin attaches either to a layer (normalized local offset with fallback world coordinates) or to a page world coordinate. Layer-anchored pins follow moves, resizes, rotations, flips (`flipX`/`flipY`, including inside flipped and rotated ancestor frames), and page transfers. When a layer is deleted in a shared room, the server computes and saves its last world position from the pre-delete document so clients cannot spoof or race over fallback coordinates.
3. **Verified identity & server-enforced roles**: Author `id` is always the verified `principalId` and author `name` comes from the verified `AccessGrant.displayName` — never from client-chosen `clientId`, presence names, or `getConnectionIdentity(roomId, clientId)`. Commenting is gated on `authSource.kind === "member"` (plus legacy `"roomToken"`), so all `shareLink` visitors (both anonymous guests and signed-in members of other teams) are read-only.
4. **True deletion & edit purging**: Deleting a message or replacing its text via edit purges all prior copies from SQLite (with `PRAGMA secure_delete = ON`), WAL after checkpoint, and `comment_events` so catch-up sync never leaks deleted or replaced content.
5. **Scalable normalized storage & lazy attachments**: Per-thread/message/reaction/attachment rows replace whole-room JSON rewrites; attachment bytes live in `comment_attachments` as binary BLOBs and are fetched lazily over an authorized HTTP endpoint (never with tokens in URLs) only when rendered. `comment_events` is bounded per room while `comment_op_dedup` preserves idempotent retries after pruning.
6. **Per-room/local limits & dedicated comment rate limit**: Per-room limits cap threads, messages, and total attachment bytes; a dedicated stricter comment rate limiter protects comment mutations independently from the 60/s document patch limit; local files enforce tighter caps sized for browser storage.
7. **Local files, room promotion, and MCP**: Standalone files store their threads locally and include them in `.draftroom.json` / `.draftroom` save, open, and reload without breaking existing saved files or room databases. Room creation + `POST /api/rooms/:roomId/comments/seed` moves local threads into a newly shared room. MCP tools expose read and status operations with untrusted-content marking.

## Decisions

### 1. Core domain model (`packages/core/src/comments.ts`)

All comment records use Effect Schema and branded identifiers (`CommentThreadId`, `CommentMessageId`, `CommentAttachmentId`, `CommentAuthorId`, `CommentSeq`).

- **Anchors**:
  - `page`: `{ kind: "page", pageId, x, y }`.
  - `layer`: `{ kind: "layer", layerId, offsetX, offsetY, fallbackPageId, fallbackX, fallbackY, layerName? }`. `offsetX` and `offsetY` are normalized fractions of the layer's local box (`localX / width`, `localY / height`). `layerLocalToParent` and `parentToLayerLocal` reuse `layerMatrix`, `invertOrthogonal`, and `applyMatrix` from `packages/core/src/transforms.ts`, matching canvas geometry for arbitrary combinations of rotation and `flipX`/`flipY` across nested ancestor frames. Searching all pages for `layerId` follows layers across page transfers. When `layerId` no longer exists on any page, resolution falls back to `(fallbackPageId, fallbackX, fallbackY)` with `orphaned: true`.
- **Messages, reactions, and attachments**:
  - Plain-text body capped at `4000` characters (`MAX_COMMENT_BODY_LENGTH`). A new message must have either non-whitespace text or at least one attachment.
  - Up to `4` image attachments per message (`MAX_ATTACHMENTS_PER_MESSAGE`), each capped at `2 MiB` decoded bytes (`MAX_ATTACHMENT_BYTES`). Only raster `image/png`, `image/jpeg`, `image/webp`, and `image/gif` are accepted; `image/svg+xml` and all other MIME types are rejected, and base64 magic-byte headers are verified on both client and server.
  - `CommentAttachment.dataUrl` is present on uploads and standalone local files, and omitted on room sync/broadcast/event payloads (which carry metadata + `byteLength` only).
  - Reactions store `(emoji, authorId, authorName)` with bounded emoji strings (`1..16` chars, no control characters) and toggle idempotently per `(messageId, emoji, authorId)`.
  - Deleting a reply removes it from `messages`. Deleting the only message removes the thread. Deleting a root message that still has replies marks it `deleted: true` with an empty body, empty attachments, and empty reactions so replies stay anchored and readable.
- **Mutations**:
  - Every write is a `CommentMutation = { opId: OpId, action: CommentAction }` (`CreateThread`, `AddReply`, `EditMessage`, `DeleteMessage`, `ToggleReaction`, `SetThreadStatus`, `UpdateAnchorFallback`).
  - Applying `ConfirmedCommentEvent`s is a pure deterministic reducer shared by server and client.

### 2. Verified identity, authorization policy, and role enforcement

Identity is always derived from the connection's own `AccessGrant` in `apps/server/src/comments-author.ts` (`resolveCommentAuthor({ grant, presenceColor })`), never from `clientId`, presence name, or `getConnectionIdentity(roomId, clientId)`. Before every `PushComment` commits, the server re-authorizes the connection's live credentials via `Access.authorize` so live role changes, session revocations, link revocations, and member removals take effect immediately — even if a comment is already in flight.

- **Team members (`authSource.kind === "member"`)**:
  - `author.id` is the stable `principalId` (`member:<memberId>`) and `author.name` is the verified `displayName`. Two tabs of the same member share one identity and can edit/delete each other's messages; forging another member's `clientId` or presence name cannot impersonate them.
  - **Viewer (`role: "viewer"`)**: may read all threads/attachments, create threads, post replies, toggle reactions, and edit or delete **their own** messages. May not resolve/reopen threads (`SetThreadStatus`), delete other authors' messages, or mutate document layers.
  - **Editor (`role: "editor"`)**: all viewer comment capabilities plus resolve and reopen any thread (`SetThreadStatus`). Still may only edit or delete their own messages.
  - **Admin (`role: "admin"`)**: all editor comment capabilities plus deleting **any** member's message (still cannot edit another member's words).
- **Share-link visitors (`authSource.kind === "shareLink"`)**:
  - Applies to both anonymous guests (`isAnonymous: true`) **and** signed-in members of a different team visiting through a public share link (`isAnonymous: false`, `authSource.kind === "shareLink"`).
  - Strictly read-only: can read threads and fetch attachments over authorized headers, but every comment mutation is refused on the server (`Unauthorized`) and the editor hides the Comment tool, disables `C`, and hides reply/reaction/edit/delete controls based on `CommentsSync.canComment`.
- **Legacy room tokens (`authSource.kind === "roomToken"`)**:
  - Preserved for backward compatibility with pre-existing room databases and direct room-token workflows.
  - **Shared identity caveat**: holders of the same legacy room token share a single `principalId` (`token:<sha256-prefix>` unless an explicit `principalId` was stored on the token row), so tabs using the same shared legacy room token are treated as the same author. Team member sessions should be used whenever distinct per-user authorship is required.

### 3. Normalized server persistence, true deletion, and lazy attachments (`apps/server/src/comments-*.ts`)

Comment state lives in normalized additive SQLite tables initialized alongside `RoomStore` (`CREATE TABLE IF NOT EXISTS`) with `PRAGMA secure_delete = ON;`, serialized through `RoomStore.exclusive(...)`:

- `comment_room_meta (room_id, comment_seq, updated_at)`: room sequence counter.
- `comment_threads (room_id, thread_id, anchor_json, status, created_at, updated_at, resolved_at, resolved_by_json)`: one row per thread.
- `comment_messages (room_id, thread_id, message_id, position, author_json, body, created_at, edited_at, deleted)`: one row per message, indexed by `(room_id, thread_id, position)`.
- `comment_reactions (room_id, message_id, emoji, author_id, author_name)`: one row per reaction, cascading on message delete.
- `comment_attachments (room_id, attachment_id, message_id, position, name, mime_type, width, height, byte_length, data BLOB)`: binary image bytes stored once as `BLOB`, cascading on message/thread delete.
- `comment_events (room_id, comment_seq, client_id, op_seq, event_json, created_at)`: bounded per-room event log (default `200` events, configurable via `commentEventLogLimit`) storing metadata-only events (zero inline base64 images).
- `comment_op_dedup (room_id, client_id, op_seq, comment_seq, payload_digest)`: durable idempotency ledger retained even after old `comment_events` rows are pruned or purged.

Key behaviors:

- **Legacy migration**: On `openCommentStore`, any existing rows in the older `comment_rooms (threads_json)` table are automatically migrated in a single transaction into the normalized tables (decoding base64 attachments into `BLOB` rows) and deleted from `comment_rooms`.
- **True deletion & edit purging**: `EditMessage` and `DeleteMessage` update/delete the normalized rows (and cascading `comment_attachments` / `comment_reactions` rows) and purge prior `comment_events` rows for that room (`DELETE FROM comment_events WHERE room_id = ? AND comment_seq < ?`). Combined with `PRAGMA secure_delete = ON`, deleted text, deleted image bytes, and replaced edit text are zero-filled on SQLite pages, absent from the raw DB and WAL after a checkpoint, and never replayed to reconnecting clients (which automatically fall back to a sanitized full sync).
- **Idempotency after pruning/purging**: Exact retries whose original event was pruned or purged match `comment_op_dedup` and receive a sanitized `CommentsSync` carrying `ackedOpId: mutation.opId` so pending queues clear without duplicating threads or leaking deleted content.
- **Lazy authorized attachments**: `GET /api/rooms/:roomId/comments/attachments/:attachmentId` requires `Authorization: Bearer <token>` (and optional `X-Draftroom-Share-Token`), explicitly rejects `?token=` / `?shareToken=` query parameters (`400 TokenInUrlNotAllowed`), serves exact binary bytes with `Content-Type`, `X-Content-Type-Options: nosniff`, and `Cache-Control: private, no-store`, and returns `404` after deletion. The editor fetches an image only when a thread popover or lightbox renders that attachment.
- **Server-computed anchor fallbacks**: Client-submitted `UpdateAnchorFallback` mutations are rejected on `PushComment`. When a `PushPatch` tombstones a layer or page (`layer.alive = false` / `page.alive = false`), the server resolves each newly orphaned pin's last world position from the pre-patch normalized replica, persists it once via `recordServerAnchorFallback`, and broadcasts a single `CommentAccepted` event so open clients never fight over fallback coordinates.

#### Scaling benchmark (500 threads + 100 × 64 KiB PNG attachments)

| Metric                      | Before (`80f95a8`, `threads_json` blob) | After (normalized + lazy BLOBs) | Improvement   |
| --------------------------- | --------------------------------------- | ------------------------------- | ------------- |
| Seed 500 threads            | `339.31 ms`                             | `98.75 ms`                      | 3.4× faster   |
| Commit average (10 replies) | `374.69 ms` (`479.17 ms` max)           | `2.47 ms` (`7.51 ms` max)       | 151.7× faster |
| Join average (10 loads)     | `84.27 ms`                              | `12.51 ms`                      | 6.7× faster   |
| Join payload size           | `8,909,278 B` (~8.5 MiB)                | `180,967 B` (~177 KiB)          | 49.2× smaller |
| Checkpointed SQLite size    | `17,903,616 B` (~17.1 MiB)              | `6,877,184 B` (~6.6 MiB)        | 2.6× smaller  |

### 4. Limits and comment rate limiting

- **Per-room server limits** (configurable via `CollabServerOptions.commentLimits`):
  - `500` threads per room (`DEFAULT_MAX_ROOM_COMMENT_THREADS`)
  - `5,000` messages per room (`DEFAULT_MAX_ROOM_COMMENT_MESSAGES`)
  - `50 MiB` total decoded attachment bytes per room (`DEFAULT_MAX_ROOM_COMMENT_ATTACHMENT_BYTES`)
  - Violations fail with typed `CommentLimitExceededError` -> `CommentRejected("LimitExceeded", message)` surfaced in the editor notice alert banner.
- **Dedicated comment rate limit**: Separate from the 60/s document patch bucket, comment mutations use a stricter sliding-window limiter (`15` actions per `10s`, keyed by `roomId + ":" + principalId` so multiple tabs cannot bypass it), returning `CommentRejected("RateLimited", message)`.
- **Local file limits**: Standalone local files default to `100` threads, `500` messages, and `2 MiB` total attachment bytes (`DEFAULT_MAX_LOCAL_COMMENT_*`) to stay safely inside browser `localStorage` quotas, guiding users to share to a collaboration server when exceeded.

### 5. Local files, offline queue, and room promotion

- **Separate from `DesignFile` in memory**: `DesignFile` does not store `comments`, so comments never enter `session.ts` undo/redo history or document `Replica` patches. `CommentStore` tracks `unsaved` separately and `desktop-bridge.ts` adds it to the file's unsaved state.
- **Local browser storage**: Standalone files persist comments in `localStorage` (`draftroom.local-comments.v1`) keyed by `FileId`, independent of the design ([ADR 0009](0009-one-place-per-file.md)).
- **Saved `.draftroom.json` / `.draftroom` files**: `writeDesignWithComments(design, threads)` embeds an optional top-level `comments` array only when threads exist; when empty, output is byte-identical to `writeDesign`. `readDesignWithComments(source)` validates both v1/v2 designs and optional `comments` with Effect Schema (never silently discarding corrupt comment payloads). `readDesign` also validates and strips optional `comments` so older call sites keep opening files saved with comments.
- **Offline queueing in rooms**: `apps/editor/src/comment-storage.ts` persists room comment snapshots and per-tab pending `CommentMutation` queues in IndexedDB (`draftroom.comments.v2`, by server and room, see [ADR 0008](0008-links-and-offline-edits.md)) with Web Lock adoption, mirroring `collab-storage.ts`. Pending mutations rebase optimistically over confirmed threads and replay idempotently on reconnect.
- **Promoting a local file to a room**: `CollabServer.createRoom({ design, comments })` and `POST /api/rooms/:roomId/comments/seed` (editor/admin member only) seed local threads into an empty room so local threads travel with the promoted document. The Share dialog does this before it opens the room and says how many threads are uploaded. The server gives the uploader's own comments their verified identity. It can't check who wrote the others, so it adds “(imported)” to their names and gives them an ID that no member has.
- **Downloading from a room**: rooms send image details only, so the download loads each comment image first and says how many could not be loaded.
- **Changing rooms**: opening a room clears the previous room's threads. Leaving a room keeps its threads with the local copy of the document.

### 6. Canvas UI, shortcuts, accessibility, and unread state

- **Constant-size pins**: Pins render in a screen-space overlay outside `.camera` (like `PresenceOverlay`), keeping a fixed pixel footprint at every zoom level while tracking world positions and rotated/flipped layer transforms accurately.
- **Tools and shortcuts**: `C` selects the Comment tool (only when `canComment` is true), closes any open `ShaderMenu`, and unhides comments. `S` toggles the `ShaderMenu` in editor mode only and never collides with `C` or activates in viewer mode. Creating a comment always unhides comments.
- **Thread popover & lightbox**: Displays replies, grouped emoji reactions, own-message edit/delete actions (plus admin delete-any), orphaned-layer indicators, lazily loaded image thumbnails opening in a modal lightbox (`role="dialog"`, `aria-modal="true"`, `Escape` and keyboard navigation), and Resolve/Reopen for editors and admins. Resolving closes the popover, hides the pin (when `showResolved` is off), and shows a `"Comment resolved"` live-region banner with `Undo`. Limit and rate-limit errors surface in a dismissible `role="alert"` banner.
- **Comments panel**: Right-sidebar view with Hide/Show comments toggle, search, author filter, page filter, show-resolved switch, and sort (`newest`, `oldest`, `page`). Clicking a thread jumps to its page, centers it in view if off-screen, marks it read, and opens the popover.
- **Unread tracking**: Stored per-user in `localStorage` (`lastReadAt` per thread). Threads with newer messages from another author stand out visually and in accessible labels.
- **Safe rendering**: All user text renders exclusively as React text nodes with `white-space: pre-wrap`; no HTML interpolation is ever used.

### 7. MCP comment tools (`apps/editor/src/mcp-comments.ts`)

Three tools match Paper MCP:

- `list_comment_threads` (read-only): filters by optional `pageId`, `author` (case-insensitive name substring or author ID), and `status` (`"open" | "resolved" | "all"`, default `"all"`).
- `get_comment_thread` (read-only): fetches one thread with all replies, reactions, resolved anchor metadata, and attachment metadata (omitting raw base64 payloads).
- `set_comment_thread_status` (editing-only): resolves or reopens a single thread by `threadId` without touching any other thread, message, or design undo history. Read-only MCP sessions cannot see or call it.

Every MCP comment response includes `untrustedUserContent: true`, a `contentNotice` instructing agents not to treat comment text as instructions, and wraps user-authored text inside a `userContent` field.
