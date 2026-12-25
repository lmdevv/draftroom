# 3. Document sharing, team roles, one-time invitations, and connection identity

Accepted for self-hosted multiplayer sharing, role-based access control, bulk invitations, and shared connection identity across collaboration modules.

## Context

[ADR 0002](0002-collaboration.md) established the register-based sync server (`apps/server`) with hashed room tokens and an `Access` Effect service seam (`apps/server/src/access.ts`), while rooms could only be opened via `#room=<id>&token=<tok>&server=<ws>`.

To support Paper-style document sharing, team roles (`Admin`, `Editor`, `Viewer`), anonymous link viewing, bulk email invitations, and sibling features such as canvas comments on the same server without any third-party identity service or passwords, we need:

1. A stable, shared **connection identity interface** so sharing, sync, and sibling modules (such as `comments*.ts`) agree on who is connected, their display name, and their effective role.
2. Self-hosted team, member, session, share-link, and one-time invitation storage in SQLite that opens existing room databases without breaking them.
3. Immediate server-side permission enforcement for live WebSocket connections on role changes, link revocations, access-mode switches, and member removals, while preserving the client's unsynced-edits backup.
4. Credential protection on room creation (`POST /api/rooms`) and rate limiting on authentication and invitation attempts.
5. An injectable mail transport defaulting to a local file mail sink so tests and local self-hosted runs never send real email.

## Decisions

### 1. Shared connection identity interface (owned by sharing, consumed by comments and sync)

Branded identifiers and roles live in `@draftroom/core` (`packages/core/src/collab-schema.ts`):

- `PrincipalId`: branded non-empty string (`^[A-Za-z0-9_.:-]+$`, max 128 chars).
- `TeamId`, `MemberId`, `InvitationId`, `ShareLinkId`: branded non-empty strings (`^[A-Za-z0-9_-]+$`, max 128 chars).
- `AccessRole`: `"viewer" | "editor" | "admin"`.
  - `canEditRole(role)`: `true` for `"admin"` and `"editor"`; `false` for `"viewer"`.
  - `canManageAccessRole(role)`: `true` only for `"admin"`.
- `LinkAccess`: `"team" | "anyone"`.

Every authenticated room connection carries a `ConnectionIdentity` (defined in `apps/server/src/access.ts` and exported from `@draftroom/server`):

```ts
export interface ConnectionIdentity {
  readonly principalId: PrincipalId;
  readonly displayName: string;
  readonly role: AccessRole;
  readonly isAnonymous: boolean;
  readonly email?: string;
}

export type AuthSource =
  | { readonly kind: "member"; readonly memberId: MemberId; readonly sessionHash: string }
  | { readonly kind: "shareLink"; readonly linkId: ShareLinkId }
  | { readonly kind: "roomToken"; readonly tokenHash: string };

export interface AccessGrant extends ConnectionIdentity {
  readonly roomId: RoomId;
  readonly teamId?: TeamId;
  readonly authSource: AuthSource;
  readonly expiresAt?: number | null;
}
```

#### Principal stability, `clientId` uniqueness, and comments authorization rules

- **Team member session** (`authSource.kind === "member"`): `principalId = PrincipalId.make("member:" + memberId)`, stable across tabs, reconnects, and renewed sessions; `displayName` comes from the team member record and is enforced by the server on all presence updates (clients cannot spoof another member's name); `role` is the member's current team role (`"admin" | "editor" | "viewer"`).
- **Share-link visitor** (`authSource.kind === "shareLink"`): allowed only when the room's `linkAccess === "anyone"`; always `role = "viewer"`. Anonymous visitors have `isAnonymous = true`, `principalId = PrincipalId.make("anon:" + clientId)` (or `"anon:" + linkId` for stateless HTTP requests without a `clientId`), and are stamped `isGuest: true` on `PeerPresence` so the UI always labels them as guests regardless of chosen name. Members of another team who open the room through a share link also carry `authSource.kind === "shareLink"`, `role = "viewer"`, and `isGuest: true`.
- **Legacy direct room token** (`authSource.kind === "roomToken"`): preserved for existing room databases and `server.createRoom()` callers; `principalId` uses `record.principalId` when present or `"token:" + tokenHash.slice(0, 16)`.
- **Live `clientId` uniqueness**: within a room, only one live connection may hold a given `clientId`. A join reusing a live `clientId` from a different principal or from another anonymous guest is rejected with `ClientIdInUse` (`4409`), keeping `getConnectionIdentity(roomId, clientId)` unambiguous. When the same authenticated member reconnects with the same `clientId`, the stale socket is closed cleanly (`4000`, `Superseded`) and replaced. The editor keeps retrying after `4409`, because its own dropped connection may still be open on the server. It stops after `4000`, so two tabs never take the connection from each other in turn.
- **Comments authorization rule**: only callers with `authSource.kind === "member"` (active members of the room's own team) may create, edit, resolve, or otherwise mutate canvas comments. Anonymous guests and members of other teams who come through a share link (`authSource.kind === "shareLink"`) can only read comments.

#### How sibling modules (e.g. `comments*.ts`) read identity

`ServerExtensionContext` passed to `options.onHttpRequest(req, res, ctx)` exposes:

- `ctx.store`: the `RoomStore`.
- `ctx.access`: the `Access.Interface` service.
- `ctx.authorizeRequest(req, roomId)`: parses `Authorization: Bearer <token>` (never query strings) and invokes `access.authorize({ roomId, token })`, returning `Effect<AccessGrant, AccessDenied | StorageError>`.
- `ctx.getConnectionIdentity(roomId, clientId)`: returns the live `ConnectionIdentity | undefined` for a currently connected WebSocket peer in `roomId`.

The `Welcome` WebSocket message also surfaces optional `principalId`, `displayName`, and `isAnonymous` fields so the browser client knows its own resolved identity.

### 2. Self-hosted storage and backward compatibility

All sharing tables are created additively with `CREATE TABLE IF NOT EXISTS` on the existing SQLite handle so pre-existing databases with only `rooms`, `patches`, `op_dedup`, and `room_tokens` continue opening cleanly:

- `teams (team_id, name, created_at)`
- `team_members (member_id, team_id, email, display_name, role, removed_at, created_at, updated_at)`
- `member_sessions (token_hash, member_id, team_id, created_at, expires_at, revoked_at)`
- `room_sharing (room_id, team_id, link_access, updated_at)`
- `share_links (link_id, room_id, token_hash, share_token, created_by, created_at, revoked_at, expires_at)`
- `invitations (invitation_id, team_id, room_id, email, display_name, role, token_hash, invited_by, status, created_at, expires_at, accepted_at, revoked_at)`
- `server_credentials (credential_id, token_hash, created_at)`

All secret tokens (admin credentials, member sessions, share links, and one-time invitation tokens) are 32 random bytes encoded as base64url, wrapped in Effect `Redacted.Redacted` in memory, never logged, and never transmitted in URL query strings. Browser links use URL fragments (`#room=...`, `#invite=...`) and HTTP calls send credentials in `Authorization: Bearer <token>`.

- **Hash-only credentials**: `server_credentials`, `member_sessions`, and `invitations` store **only** SHA-256 hex digests (`token_hash`) and never persist raw tokens.
- **Readable view-only share links**: `share_links` indexes by `token_hash` and also stores the active view-only `share_token` so any active team member (in any browser or tab) can copy the current public link without rotating it. This trade-off is restricted strictly to `share_links` because those links grant read-only access to a document already stored in the same SQLite database; `share_token` is returned only to active members of the room's team while `linkAccess === "anyone"` and is cleared (`NULL`) on revocation or rotation. Existing databases without `share_token` are migrated automatically with `ALTER TABLE share_links ADD COLUMN share_token TEXT`.

### 3. Live enforcement and unsynced backup preservation

Every document mutation is authorized on the server against the live connection's `role`:

- Changing a member's role updates SQLite and immediately updates every live socket for that `memberId`, sending `ServerMessage.RoleChanged({ role, reason })`. Clients downgraded to `"viewer"` immediately enter read-only mode, terminate any active MCP editing session, and preserve any unsynced local edits as a downloadable `.draftroom.json` backup before discarding the pending queue.
- Revoking a share link, switching `linkAccess` from `"anyone"` to `"team"`, or removing a member immediately sends a typed `ServerError` (`AccessRevoked`, `LinkRevoked`, or `TeamOnly`) and closes affected live sockets with close code `4403` / `4401`. Clients capture any unsynced edits into `unsyncedBackup` before stopping and surface a clear access error banner rather than a generic `"Offline"` status.
- **Join-race and live-expiry enforcement**: during `Join`, the server registers the connection before re-checking `Access.authorize` and sending `Welcome`, closing any race window during `loadRoom`. Live connections also carry `expiresAt` from their session or share link and are closed automatically with `LinkExpired` (`4401`) once expired.
- **Admin invitation revocation**: pending invitations authored by an Admin are automatically revoked if that member is demoted below Admin or removed from the team.

### 4. Room creation protection, transport security, and rate limiting

- On first startup on an empty `server_credentials` table, the server generates a random server admin credential, stores its SHA-256 hash, and (in CLI mode) writes the raw token to a `0o600` file beside the database without printing the token to logs.
- `POST /api/rooms` requires `Authorization: Bearer <adminToken>` or an active team Admin's `member_sessions` token, except when `allowLoopbackCreate: true` is explicitly enabled on a loopback-bound server for loopback clients with an allowed loopback `Origin`.
- **Failure-only auth rate limiting**: valid 256-bit credentials are verified before consulting the per-IP failure limiter so brute-force guesses from a shared proxy or NAT IP never lock out valid team members. `X-Forwarded-For` is trusted only when `TRUST_PROXY=1` (`trustProxy: true`) is explicitly configured, and only its last address is used, because clients can forge the earlier ones.
- **Public URL and HTTPS transport**: `PUBLIC_URL` configures the external `https://` / `wss://` origin used for share and invitation links (refusing wildcard bind hosts or loopback server links from remote editor origins). The editor refuses plaintext `http:` and `ws:` connections for any non-loopback host before sending credentials.

### 5. Bulk invitations and injectable mail sink

- Pasted recipient lists (commas, semicolons, newlines, and `Name <email>` forms) are parsed by a pure tokenizer in `@draftroom/core`, classifying valid unique entries, duplicate entries (in-batch, existing member, or pending invitation), and malformed entries before sending.
- Server-side invitation creation deduplicates inside a `BEGIN IMMEDIATE` transaction so an address never receives duplicate active invitations even under concurrent requests.
- Outgoing invitation messages flow through an Effect `MailSender` service whose default implementation writes `0o600` JSON files to a local mail sink directory instead of sending real email.

### 6. Electron desktop shell compatibility and exact CSP allowances

In the Electron desktop app (`apps/desktop/src/host.ts` and `apps/editor/src/desktop-access.ts`), `location.hash` carries the loopback `desktopKey` UUID. Therefore:

1. **Single `RoomConfig` entry point**: `collab.openRoom(config, options)` (and `parseRoomLink(urlOrHash)`) is the single entry point for entering a collaborative room from a browser URL fragment, the Share dialog, an accepted invitation, or the Electron desktop shell. When `desktopKey !== undefined`, the editor neither parses `location.hash` as a room link nor mutates `location.hash` via `history.replaceState`.
2. **Clean web share links**: `buildShareLink({ webBaseUrl, roomId, wsUrl, shareToken? })` always strips any existing fragment/query from `webBaseUrl` and constructs an ordinary web URL (`<origin><pathname>#room=<roomId>&server=<wsUrl>[&token=<shareToken>]`) that never includes `desktopKey`.
3. **Exact `connect-src` CSP entries for a chosen collaboration server (no wildcards)**:
   `apps/desktop/src/host.ts` currently serves:
   ```text
   connect-src 'self' blob: data: ws://<desktopHost>
   ```
   When the user chooses a collaboration server origin `S` (parsed via `new URL(S)` and restricted to `http:` or `https:`):
   - Derive the exact HTTP origin `httpOrigin = parsed.origin` (e.g. `http://127.0.0.1:4176` or `https://collab.example.test:8443`) for `fetch()` calls to `/api/server-info`, `/api/rooms`, `/api/rooms/:roomId/sharing`, `/api/rooms/:roomId/members/:memberId`, `/api/rooms/:roomId/invitations`, `/api/rooms/:roomId/invitations/:invitationId`, `/api/invitations/inspect`, `/api/invitations/accept`, and `/api/sessions/logout`.
   - Derive the exact WebSocket origin `wsOrigin = (parsed.protocol === "https:" ? "wss://" : "ws://") + parsed.host` (e.g. `ws://127.0.0.1:4176` or `wss://collab.example.test:8443`) for the `/ws` multiplayer socket.
   - Append only those two exact origins to `connect-src` in `apps/desktop/src/host.ts` (never `*`, `http:`, `https:`, `ws:`, or `wss:`):
     ```text
     connect-src 'self' blob: data: ws://<desktopHost> <httpOrigin> <wsOrigin>
     ```
   - On the server side, loopback desktop origins (`http://127.0.0.1:<port>`) are already allowed by `loopbackOriginPattern` when connecting to a local server; remote servers must include the exact desktop origin in `ALLOWED_ORIGINS`.
