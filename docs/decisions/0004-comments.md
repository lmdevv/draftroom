# 4. Anchored canvas comments, live sync, local persistence, and MCP comment tools

Accepted for collaborative review comments, local file comments, and comment MCP tools.

## Context

Draftroom's multiplayer foundation (`0002-collaboration.md`) syncs the design tree as LWW registers over `apps/server` while keeping ephemeral presence outside undo history and document storage. Design review requires persistent, anchored discussion threads across both shared rooms and standalone local files, plus MCP tools so agents can read and resolve feedback.

Constraints and goals:

1. **Separation from document state**: Comment threads must never enter the design file's undo/redo history, dirty state, or document `Replica` patches.
2. **Exact anchoring**: A pin attaches either to a layer (normalized local offset with fallback world coordinates) or to a page world coordinate. Layer-anchored pins follow moves, resizes, rotations, and page transfers; if the target layer is deleted, the pin stays at its last known position and marks itself orphaned.
3. **Durable, idempotent room sync**: Live updates fan out to everyone in a room, offline comment mutations queue in IndexedDB with idempotent `OpId`s, and reconnects catch up without lost or duplicated messages.
4. **Local files and room promotion**: Standalone files store their threads locally and include them in `.draftroom.json` / `.draftroom` save, open, and reload without breaking existing saved files or room databases. Creating a room from a local file carries its threads into the room.
5. **Security and permissions**: Server-enforced authorization for roles and message ownership, strict limits and magic-byte validation for image attachments, safe plain-text rendering, and explicit untrusted-content marking in MCP output.
6. **Clean boundary with sharing/roles**: Author identity is resolved through one small `CommentAuthor` adapter backed by `clientId`, presence name/color, and `AccessGrant`, ready to be swapped in one place once accounts and invitations merge.

## Decisions

### 1. Core domain model (`packages/core/src/comments.ts`)

All comment records use Effect Schema and branded identifiers (`CommentThreadId`, `CommentMessageId`, `CommentAttachmentId`, `CommentAuthorId`, `CommentSeq`).

- **Anchors**:
  - `page`: `{ kind: "page", pageId, x, y }`.
  - `layer`: `{ kind: "layer", layerId, offsetX, offsetY, fallbackPageId, fallbackX, fallbackY, layerName? }`. `offsetX` and `offsetY` are normalized fractions of the layer's local box (`localX / width`, `localY / height`), so resizing scales the anchor proportionally and rotating/moving transforms it through the layer and ancestor chain back into world coordinates. Searching all pages for `layerId` ensures pins follow layers across page moves. When `layerId` no longer exists on any page, resolution falls back to `(fallbackPageId, fallbackX, fallbackY)` with `orphaned: true`.
- **Messages, reactions, and attachments**:
  - Plain-text body capped at `4000` characters (`MAX_COMMENT_BODY_LENGTH`). A new message must have either non-whitespace text or at least one attachment.
  - Up to `4` image attachments per message (`MAX_ATTACHMENTS_PER_MESSAGE`), each capped at `2 MiB` decoded bytes (`MAX_ATTACHMENT_BYTES`). Only raster `image/png`, `image/jpeg`, `image/webp`, and `image/gif` are accepted; `image/svg+xml` and all other MIME types are rejected, and base64 magic-byte headers are verified on both client and server.
  - Reactions store `(emoji, authorId, authorName)` with bounded emoji strings (`1..16` chars, no control characters) and toggle idempotently per `(messageId, emoji, authorId)`.
  - Deleting a reply removes it from `messages`. Deleting the only message removes the thread. Deleting a root message that still has replies marks it `deleted: true` with an empty body and no attachments so existing replies stay anchored and readable.
- **Mutations**:
  - Every write is a `CommentMutation = { opId: OpId, action: CommentAction }` (`CreateThread`, `AddReply`, `EditMessage`, `DeleteMessage`, `ToggleReaction`, `SetThreadStatus`, `UpdateAnchorFallback`).
  - Applying `ConfirmedCommentEvent`s is a pure deterministic reducer shared by server and client.

### 2. Authorization policy and viewer capabilities

Paper's public comments and sharing documentation pages returned HTTP 404 at design time, while Paper's build log and pricing page explicitly frame comments as a collaboration channel for teammates and agents alongside free viewer seats ("Viewer seats are always free", "Leave comments in your file to communicate with your teammates and your agents").

Draftroom therefore adopts the standard design-review policy for `AccessRole = "viewer" | "editor"`, enforced on the server in `apps/server/src/comments-author.ts` and `apps/server/src/comments-store.ts`:

- **Viewers (`role: "viewer"`) may**:
  - Read all comment threads, messages, reactions, and attachments.
  - Create comment threads, post replies, toggle reactions, and edit or delete **their own** messages.
  - Keep their comment-tool access without gaining any ability to mutate document layers (`PushPatch` remains editor-only).
- **Viewers may not**:
  - Resolve or reopen threads (`SetThreadStatus` requires `role === "editor"`). This prevents read-only reviewers from closing out design feedback or hiding teammates' open discussions.
  - Edit or delete any message authored by someone else.
- **Editors (`role: "editor"`) may**:
  - Perform all viewer comment actions plus resolve and reopen any thread.
  - Still may only edit or delete **their own** messages (`message.author.id === author.id`), preserving review integrity.

Authorization checks live in one server helper (`authorizeCommentAction`) consuming `CommentAuthor`, so adding a dedicated `commenter` role or workspace admin override after the sharing worker merges requires changing only that module.

### 3. Server persistence and WebSocket catch-up (`apps/server/src/comments-*.ts`)

Comment state lives in three additive SQLite tables initialized alongside the room store (`CREATE TABLE IF NOT EXISTS`), keeping existing room databases opening without migration steps:

- `comment_rooms (room_id, comment_seq, threads_json, updated_at)`: latest materialized thread list and room `CommentSeq`.
- `comment_events (room_id, comment_seq, client_id, op_seq, event_json, created_at)`: ordered event log for incremental reconnect catch-up.
- `comment_op_dedup (room_id, client_id, op_seq, comment_seq, payload_digest)`: idempotency ledger surviving retries. Exact retries return the previously committed `ConfirmedCommentEvent` without re-applying or re-broadcasting; conflicting payloads under a reused `OpId` fail with `InvalidComment`.

`RoomStore` exposes a single `serialize` helper around its existing SQLite connection semaphore so comment transactions never interleave with document patch transactions.

WebSocket protocol additions in `packages/core/src/collab-schema.ts` are minimal and backwards-compatible:

- `ClientMessage.Join` gains optional `lastCommentSeq?: CommentSeq`.
- `ClientMessage` adds `PushComment { mutation }` and `SyncComments { lastCommentSeq }`.
- `ServerMessage` adds `CommentsSync { selfAuthorId, commentSeq, threads, events }`, `CommentAccepted { event }`, and `CommentRejected { opId, reason }`.

On join or reconnect, the server sends `CommentsSync` immediately after `Welcome`: incremental `events` when `lastCommentSeq` is valid and behind `commentSeq`, or a full `threads` snapshot otherwise. Clients seeing a sequence gap request `SyncComments` to catch up without dropping events.

### 4. Local files, offline queue, and room promotion

- **Separate from `DesignFile` in memory**: `DesignFile` does not store `comments`, guaranteeing comments never enter `session.ts` undo/redo history, `desktop-bridge.ts` dirty state, or document `Replica` patches.
- **Local browser storage**: Standalone files persist comments in `localStorage` (`draftroom.local-comments.v1`) keyed by `FileId`, independent of `draftroom.document.v1`.
- **Saved `.draftroom.json` / `.draftroom` files**: `writeDesignWithComments(design, threads)` embeds an optional top-level `comments` array only when threads exist; when empty, output is byte-identical to `writeDesign`. `readDesignWithComments(source)` validates both v1/v2 designs and optional `comments` with Effect Schema (never silently discarding corrupt comment payloads). `readDesign` also validates and strips optional `comments` so older call sites keep opening files saved with comments.
- **Offline queueing in rooms**: `apps/editor/src/comment-storage.ts` persists room comment snapshots and per-tab pending `CommentMutation` queues in IndexedDB (`draftroom.comments.v1`) with Web Lock adoption, mirroring `collab-storage.ts`. Pending mutations rebase optimistically over confirmed threads and replay idempotently on reconnect.
- **Promoting a local file to a room**: `POST /api/rooms` and `CollabServer.createRoom` accept an optional `comments: readonly CommentThread[]` array and seed those threads into `comment_rooms` so local threads move seamlessly into the new shared room.

### 5. Canvas UI, accessibility, and unread state

- **Constant-size pins**: Pins render in a screen-space overlay outside `.camera` (like `PresenceOverlay`), keeping a fixed pixel footprint at every zoom level while tracking world positions and layer transforms accurately.
- **Tools and shortcuts**: `C` selects the Comment tool and unhides comments. Clicking the canvas opens an anchored composer (`Enter` submits, `Shift+Enter` newline, `Escape` cancels). Creating a comment always unhides comments.
- **Thread popover & lightbox**: Displays replies, grouped emoji reactions, own-message edit/delete actions, orphaned-layer indicators, image thumbnails opening in a modal lightbox (`role="dialog"`, `aria-modal="true"`, `Escape` and keyboard navigation), and Resolve/Reopen. Resolving closes the popover, hides the pin (when `showResolved` is off), and shows a `"Comment resolved"` live-region banner with `Undo`.
- **Comments panel**: Right-sidebar view with Hide/Show comments toggle, search, author filter, page filter, show-resolved switch, and sort (`newest`, `oldest`, `page`). Clicking a thread jumps to its page, centers it in view if off-screen, marks it read, and opens the popover.
- **Unread tracking**: Stored per-user in `localStorage` (`lastReadAt` per thread). Threads with newer messages from another author stand out visually and in accessible labels.
- **Safe rendering**: All user text renders exclusively as React text nodes with `white-space: pre-wrap`; no HTML interpolation is ever used.

### 6. MCP comment tools (`apps/editor/src/mcp-comments.ts`)

Three tools match Paper MCP:

- `list_comment_threads` (read-only): filters by optional `pageId`, `author` (case-insensitive name substring or author ID), and `status` (`"open" | "resolved" | "all"`, default `"all"`).
- `get_comment_thread` (read-only): fetches one thread with all replies, reactions, resolved anchor metadata, and attachment metadata (omitting raw base64 payloads).
- `set_comment_thread_status` (editing-only): resolves or reopens a single thread by `threadId` without touching any other thread, message, or design undo history. Read-only MCP sessions cannot see or call it.

Every MCP comment response includes `untrustedUserContent: true`, a `contentNotice` instructing agents not to treat comment text as instructions, and wraps user-authored text inside a `userContent` field.
