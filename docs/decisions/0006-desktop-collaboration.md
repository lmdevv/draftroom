# 6. Collaboration rooms, host-approved CSP, and room tab lifecycle in the Electron desktop app

Accepted for enabling sharing, multiplayer editing, and invitation acceptance inside Draftroom Desktop without weakening local-tab isolation, leaking credentials, or overwriting local files.

## Context

[ADR 0002](0002-collaboration.md) and [ADR 0003](0003-sharing.md) built register-based multiplayer sync, team roles, public view links, and one-time invitations for the web build (`apps/editor` + `apps/server`). Inside the Electron desktop app (`apps/desktop`), however:

1. `apps/desktop/src/host.ts` served a fixed `Content-Security-Policy` whose `connect-src` allowed only `'self' blob: data: https://fonts.googleapis.com https://fonts.gstatic.com ws://<desktopHost>`, blocking every collaboration server.
2. `resolveInitialRoomConfig` always returned `null` when `desktopKey` was present because `location.hash` carries the loopback `desktopKey` UUID.
3. Desktop tabs persisted local `.draftroom` paths, file watchers, conflict banners, dirty prompts, and `<profile>/recovery/` snapshots, none of which had defined semantics for collaborative room tabs.

We need sharing and multiplayer in desktop tabs with the same dialogs as the web, strict host-controlled origin approval, exact per-tab CSP origins, seamless reload handoff across CSP changes, multi-tab separate identities, and safe quit/reopen durability.

## Decisions

### 1. Host-side origin validation, explicit native confirmation, and exact per-tab CSP

- **Host-side validation and normalization** (`apps/desktop/src/collab-servers.ts`): Every collaboration server URL is validated and normalized in the desktop host process (`parseCollabServerOrigin`), not only in the page, using the same transport rule as the editor:
  - `https:` / `wss:` for any valid non-wildcard hostname.
  - `http:` / `ws:` strictly for loopback hosts (`localhost`, `127.0.0.1`, `[::1]`).
  - Embedded credentials (`user:pass@`), wildcards (`*`), non-web schemes, and characters outside the strict CSP-safe origin charset are rejected.
  - Default ports are normalized (`:80`, `:443`) to produce exact canonical `{ httpOrigin, wsOrigin }` pairs (`CollabHttpOrigin` branded schema).
- **Explicit native confirmation outside page control**: A renderer tab cannot widen its own CSP silently. On first connection to a server origin not yet present in `window.json`'s `approvedCollabServers`, the Electron main process (`desktop:prepare-collab-server`) prompts the user through the injectable `DialogProvider.confirm` seam (a native `dialog.showMessageBox` in production). Denying the prompt leaves `approvedCollabServers` and CSP unchanged.
- **Remembered servers and removal**: Approved origins are persisted as `approvedCollabServers` in `window.json` (strictly decoded on startup so corrupt or unapproved entries fail loudly rather than widening CSP). Users can inspect and remove remembered servers from the Share dialog (`desktop:remove-collab-server`); removal deletes the origin from `window.json`, clears persisted room tabs for that server, clears local auth entries for that server, and immediately reloads affected tabs back onto the baseline CSP.
- **Exact per-tab `connect-src` (no wildcards, baseline unchanged for local tabs)**: `apps/desktop/src/host.ts` computes CSP per `GET /?tab=<tabId>` request via `buildDesktopCsp(desktopHost, tabCollabOrigin)`:
  - Local tabs (no active or pending room server), `/shell`, and non-tab requests receive the **exact** baseline policy unchanged (`connect-src 'self' blob: data: https://fonts.googleapis.com https://fonts.gstatic.com ws://<host>`).
  - A tab bound to an approved collaboration server appends only that server's exact `<httpOrigin> <wsOrigin>` pair — never `*`, never scheme wildcards, and never origins belonging to other tabs.
  - Leaving a room (`desktop:room-state` with `room: null` and `reloadToTightenCsp: true`) clears the tab's collaboration origin and reloads the tab back onto the baseline CSP while keeping the local copy of the document visible.

### 2. Reload handoff without losing document state, unsaved edits, undo safety, or credentials

Because a page's CSP is fixed when its HTML response loads, activating a collaboration server on a tab that loaded with the baseline CSP requires a page reload. To make that reload lossless and credential-safe:

1. Before reloading, the renderer sends the tab's current document snapshot (`path`, `source`, `dirty`, `conflict`), exported single-user undo/redo snapshot history (`session.exportDesktopHistory()`), and the pending user action (`Upload`, `Join`, or `Invite`) over Electron IPC (`desktop:prepare-collab-server`) — never in any URL query or fragment.
2. Electron main stores the continuation strictly **in memory** keyed by `tabId` (with sensitive values — `adminToken` and `rawLink` — wrapped in Effect `Redacted.Redacted`, never logged and never written to disk), updates the host's in-memory `TabSnapshot`, binds the tab's approved `cspCollabOrigin`, and reloads `tab.view.webContents` at its existing `http://127.0.0.1:<port>/?tab=<tabId>#<desktopKey>` URL.
3. On reconnect, `host.ts` sends `Ready` (including `activeCollabOrigin`), `Restored` (rehydrating the open document, path, dirty flag, and conflict state), and `ContinuationReady`.
4. The renderer retrieves and deletes the one-shot continuation over IPC (`desktop:take-collab-continuation`), restores the pre-reload undo/redo stack (`session.restoreDesktopHistory`), and automatically resumes the user's action:
   - `Upload`: opens `ShareDialog` and executes `createSharedRoom` -> `session.enterRoom()` (converting the restored snapshot history into operation-based register deltas so pre-share undo/redo works inside the room without reverting remote edits) -> `collab.openRoom`. If upload fails (for example, an invalid admin credential), the Share dialog stays open with the error while the document, unsaved edits, and undo history remain intact.
   - `Join`: parses the pasted `#room=...` link, detaches any local file, and opens the room.
   - `Invite`: parses the pasted `#invite=...` link and opens `AcceptInviteDialog` (which can now reach `/api/invitations/inspect` under the updated CSP).
5. When a dirty local tab pastes a `#room=...` link or accepts an invitation, the user is prompted to confirm discarding unsaved local edits before the room replaces the tab (and for invitations, before `/api/invitations/accept` consumes the one-time token).

### 3. Room tab semantics: file saving, dirty mark, crash recovery, conflict checks, and quit/reopen

Once a desktop tab enters a collaborative room, the room (collaboration server + IndexedDB `draftroom.collab.v3`) becomes its source of truth rather than a local `.draftroom` file:

- **Detaching local files**: Entering a room sends `DesktopRequest.Detach`, closing any local file watcher and clearing `path` and `conflict`. Room edits never modify or silently overwrite the local `.draftroom` file the tab originally opened.
- **File saving (`Save` / `Save As`)**: In a room tab, the header button reads **Save copy** and both `Save` and `Save As` prompt for a path and send `DesktopRequest.SaveCopy`. `documents.ts` writes a standalone `.draftroom` snapshot to disk and adds it to Open Recent without binding `active` or installing a file watcher, so subsequent room changes never overwrite the exported copy.
- **File switching (`New` / `Open`)**: Dispatched `New` and `Open` commands are refused inside a room tab with the same notice as the web (`"Leave the collaborative room before opening, creating, or switching files."`). Opening `.draftroom` files from the OS or Open Recent creates a new local tab instead of replacing a room tab.
- **Conflict check**: File-watcher conflict checks (`Changed` / `SaveConflict`) are inactive for room tabs because no local disk file is bound; concurrent document edits converge through register-based room sync.
- **Dirty mark**: A room tab's `dirty` flag is `false` while synced **and** while offline edits are durably saved in IndexedDB (where the header shows the collaboration `Offline` / `Syncing` / `Synced` status pill). It becomes `true` only if offline storage fails (`storageWarning !== null`) or an un-downloaded `unsyncedBackup` exists (for example, after a live viewer downgrade or access revocation while holding offline edits), so close/quit prompts guard genuinely at-risk edits without blocking normal quit-and-reopen.
- **Quit, reopen, and crash recovery**:
  - Open room tabs persist non-sensitive metadata (`PersistedRoomTab`: `tabId`, `roomId`, `httpOrigin`, `wsUrl`, `title`, `name`, `color` — never tokens) in `window.json`'s `openRoomTabs`.
  - Room tabs never write `<profile>/recovery/<tabId>.json` snapshots; their confirmed replica and unacknowledged offline edits persist in IndexedDB (`draftroom.collab.v3`, see [ADR 0008](0008-links-and-offline-edits.md)) on Electron's stable loopback origin.
  - During `runQuitSequence`, Electron flushes `collab.flushStorage()` in every open room tab before exiting and disposes tabs with `{ preserveRoom: true }`. Explicit tab close (`Cmd/Ctrl+W`) removes the tab from `openRoomTabs` (and pushes it onto the closed-tab stack for `Cmd/Ctrl+Shift+T`).
  - On relaunch (after either a clean quit or a crash), Electron automatically seeds each persisted room tab whose `httpOrigin` is still in `approvedCollabServers`, loads it with its exact per-tab CSP, sends `DesktopEvent.RoomRestored`, and reconnects via `collab.openRoom`, replaying any offline edits queued in IndexedDB. Renderer-process crash recovery ("Restore Tab") follows the same `RoomRestored` path.

### 4. Multi-tab separate identities and MCP compatibility

- **Separate `clientId` and member identities**: Two desktop tabs in the same room run on Electron's stable origin and acquire separate exclusive Web Locks (`openTabStorage`), guaranteeing distinct `clientId`s and separate IndexedDB pending queues. In addition, `RoomConfig` carries `tokenKind?: "member" | "share"`, and desktop tabs persist per-tab room credentials in Chromium `localStorage` (`draftroom.collab.tabAuth.v1`, keyed by `tabId`, cleaned up on Leave Room or server removal). When `tokenKind === "member"`, `CollabClient.resolveAuthTokens()` prefers the tab's own member session token over the origin-wide session so two desktop tabs can stay signed in as two different team members simultaneously (and restore their respective identities across quit and reopen), while a desktop tab and a browser tab collaborate in the same room independently.
- **MCP in room tabs**: Desktop room tabs retain `ws://<desktopHost>` in `connect-src` and run `McpConnection` identically to local tabs. MCP edits flow through `session.edit` -> `diffReplica` -> `collab.enqueueLocalPatch` and sync live to other desktop and browser peers; viewer roles and live downgrades enforce read-only MCP access automatically.
