# 7. Remote MCP server on the self-hosted collaboration server

Accepted for serving Model Context Protocol (MCP) over Streamable HTTP (`/mcp`) directly from `apps/server`, with document-scoped agent credentials, live revocation, and OAuth 2.1 with PKCE `S256`.

## Context

[ADR 0002](0002-collaboration.md) established the register-based SQLite collaboration server (`apps/server`), and [ADR 0003](0003-sharing.md) added teams, members (`Admin`, `Editor`, `Viewer`), sessions, share links, and live access enforcement. Previously, MCP agents could only connect to a local browser tab or desktop window; closing the laptop or editor cut off the agent.

To let cloud or remote MCP agents read and edit a shared Draftroom document with no editor open—while ensuring revoking access stops the agent immediately—we need:

1. One shared MCP tool manifest, argument schema set, and server instructions shared across the local HTTP bridge, stdio relay, and remote collaboration server.
2. Honest server-side execution of pure document tools without an editor, paired with explicit typed errors for browser-only tools (never returning guessed geometry as if it were measured).
3. Agent edits flowing through the exact same collaboration patch pipeline as human edits, with idempotent retries, live broadcast, and ephemeral `kind: "mcp"` presence.
4. Document-scoped hashed agent credentials created and revoked from the Share dialog, plus OAuth 2.1 with PKCE `S256` and protected-resource metadata for agent-initiated sign-in.
5. Endpoint protections (`Origin`, body caps, shared auth rate limiter, session caps/cleanup, and non-leaking auth errors).

## Decisions

### 1. Single shared MCP manifest and Streamable HTTP transport (`/mcp`)

All MCP tool names, descriptions, annotations, Effect Schema argument codecs, `mcpServerInfo`, `mcpInstructions`, and `describeMcpToolSpec` live in one shared module: `packages/core/src/mcp-protocol.ts`.

- `apps/editor/src/mcp-manifest.ts` (used by the local Vite HTTP bridge and the desktop stdio relay) and `apps/server/src/mcp-http.ts` both build their `@modelcontextprotocol/sdk` `Tool` manifests directly from `@draftroom/core` using the repo-pinned `@modelcontextprotocol/sdk` (`1.32.3`).
- The collaboration server exposes `/mcp` over stateful Streamable HTTP (`StreamableHTTPServerTransport` with `Mcp-Session-Id`, supporting `POST`, `GET` SSE streams, and `DELETE`).
- Remote sessions are always scoped to one shared document (`roomId`) and expose either the read-only manifest (`viewer`) or the read + edit manifest (`editor`). Personal local-library `fileTools` are never exposed on the remote server.

### 2. Server-executable vs. browser-required tool split (no guessed geometry)

The server executes pure document-model tools directly against the room's normalized `DesignFile` and returns a clear typed error (`{ code: "BrowserRequired", tool, requires, message }`) for any tool that requires a browser renderer, CSS layout engine, DOM parser, or per-tab UI state. Tree and info tools explicitly report `measured: false, rendered: false` and return stored document geometry (`savedGeometry`) rather than guessing computed layout.

| Category | Tool                          | Runs on server?        | Notes / reason                                                                                                                                                                          |
| -------- | ----------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read     | `get_basic_info`              | Yes                    | Lists pages, roots, artboards, fonts, theme modes (`measured: false, rendered: false`).                                                                                                 |
| Read     | `get_tokens`                  | Yes                    | Returns all color tokens, number variables, typography tokens, and theme overrides.                                                                                                     |
| Read     | `find_nodes`                  | Yes                    | Searches names, text, saved styles, components, and token bindings across pages.                                                                                                        |
| Read     | `get_node_info`               | Yes                    | Returns saved properties, `savedGeometry`, `effectiveModeId`, and token bindings (`measured: false`).                                                                                   |
| Read     | `get_children`                | Yes                    | Lists direct children in painting order (`measured: false, rendered: false`).                                                                                                           |
| Read     | `get_tree_summary`            | Yes                    | Indented tree summary from stored document tree.                                                                                                                                        |
| Read     | `list_shaders`                | Yes                    | Pure lookup over `@draftroom/core` shader registry.                                                                                                                                     |
| Read     | `get_font_family_info`        | Yes                    | Checks bundled web fonts and CSS generics (`family` or batch `familyNames`, `localFontsChecked: false`).                                                                                |
| Read     | `get_guide`                   | Yes                    | Returns built-in Draftroom MCP workflow guides by topic.                                                                                                                                |
| Read     | `get_fill_image`              | Yes                    | Extracts an embedded full-resolution `ImageFill` from any layer directly from the document model.                                                                                       |
| Read     | `get_selection`               | No (`BrowserRequired`) | Selection and camera viewport are ephemeral per-tab state, never stored on the server.                                                                                                  |
| Read     | `get_computed_styles`         | No (`BrowserRequired`) | Requires a real browser CSS cascade and layout engine (`getComputedStyle`).                                                                                                             |
| Read     | `get_screenshot`              | No (`BrowserRequired`) | Requires a browser renderer (HTML/CSS/SVG/WebGL shaders to PNG).                                                                                                                        |
| Read     | `export`                      | No (`BrowserRequired`) | Requires browser raster, SVG, vector print-to-PDF, or WebCodecs MP4 rendering.                                                                                                          |
| Read     | `export_combined_pdf`         | No (`BrowserRequired`) | Requires browser raster/vector print-to-PDF rendering.                                                                                                                                  |
| Read     | `get_jsx`                     | No (`BrowserRequired`) | Uses DOM export (`renderBranch`) and browser-measured responsive/text layout.                                                                                                           |
| Read     | `export_jsx`                  | No (`BrowserRequired`) | Uses DOM export (`renderBranch`) and browser-measured responsive/text layout.                                                                                                           |
| Read     | `get_jsx_component`           | No (`BrowserRequired`) | Uses DOM export (`exportComponent`) and browser-measured layout.                                                                                                                        |
| Read     | `export_jsx_component`        | No (`BrowserRequired`) | Uses DOM export (`exportComponent`) and browser-measured layout.                                                                                                                        |
| Read     | `list_comment_threads`        | Yes                    | Reads the room's saved threads.                                                                                                                                                         |
| Read     | `get_comment_thread`          | Yes                    | Reads one saved thread with its replies.                                                                                                                                                |
| Read     | `list_comment_thread_authors` | Yes                    | Summarizes comment authors, counts, and latest activity across the room's saved threads.                                                                                                |
| Edit     | `set_comment_thread_status`   | Yes                    | Resolves or reopens a thread. The thread shows the agent's name.                                                                                                                        |
| Edit     | `create_tokens`               | Yes                    | Pure `@draftroom/core` token commands.                                                                                                                                                  |
| Edit     | `set_tokens`                  | Yes                    | Pure `@draftroom/core` token updates and deletions.                                                                                                                                     |
| Edit     | `create_page`                 | Yes                    | Pure `@draftroom/core` `changePage`.                                                                                                                                                    |
| Edit     | `update_pages`                | Yes                    | Pure `@draftroom/core` `updatePages`.                                                                                                                                                   |
| Edit     | `arrange_pages`               | Yes                    | Pure `@draftroom/core` `arrangePages`.                                                                                                                                                  |
| Edit     | `create_artboard`             | Yes (conditional)      | Pure when roots are fixed-size or `styles.left` is supplied; returns `BrowserRequired` rather than guessing auto-placement beside a responsive root.                                    |
| Edit     | `rename_nodes`                | Yes                    | Pure `@draftroom/core` `commit` change.                                                                                                                                                 |
| Edit     | `set_text_content`            | Yes                    | Pure escaped-HTML + `<br>` parser with entity decoding; rejects arbitrary tags.                                                                                                         |
| Edit     | `update_styles`               | Yes                    | Pure CSS style patch parser (size, position, colors, corners, outline, filters, transforms, typography); replies with `measured: false`.                                                |
| Edit     | `set_exports`                 | Yes                    | Pure `@draftroom/core` change of the saved export rows.                                                                                                                                 |
| Edit     | `move_nodes`                  | Yes (conditional)      | Pure for sibling reordering and free-positioned fixed reparenting; returns `BrowserRequired` when reparenting involves flow layout (`flex`/`grid`) or responsive (`hug`/`fill`) sizing. |
| Edit     | `delete_nodes`                | Yes                    | Pure `@draftroom/core` `descendants` + remove, enforcing protected-layer guards.                                                                                                        |
| Edit     | `set_shader_fill`             | Yes                    | Pure `@draftroom/core` shader fill creation and patching.                                                                                                                               |
| Edit     | `update_props`                | Yes                    | Pure `@draftroom/core` component variant switch and slot overrides.                                                                                                                     |
| Edit     | `reset_overrides`             | Yes                    | Pure `@draftroom/core` override reset.                                                                                                                                                  |
| Edit     | `set_component_link`          | Yes                    | Pure `@draftroom/core` component code link update.                                                                                                                                      |
| Edit     | `finish_working_on_nodes`     | Yes                    | Clears remote agent working-board presence without modifying document history.                                                                                                          |
| Edit     | `duplicate_nodes`             | Yes (conditional)      | Pure deep-cloning; returns `BrowserRequired` when auto-placing artboards beside responsive roots, or when copying a `fill`-sized layer into another container.                          |
| Edit     | `write_html`                  | No (`BrowserRequired`) | Requires browser DOM (`template`) and CSS parser (`CSSStyleDeclaration`) plus image decoding.                                                                                           |
| Edit     | `write_jsx`                   | No (`BrowserRequired`) | Requires browser DOM (`template`) and CSS parser (`CSSStyleDeclaration`) plus image decoding.                                                                                           |
| Edit     | `write_jsx_component`         | No (`BrowserRequired`) | Requires browser HTML/CSS parser (`importMcpHtml`).                                                                                                                                     |
| Edit     | `generate_image`              | No (`BrowserRequired`) | Requires browser `CanvasRenderingContext2D` / SVG `DOMParser`.                                                                                                                          |

#### Optional future headless browser worker (proposal, not included)

If a deployment requires server-side `get_screenshot`, `get_computed_styles`, `export`, `export_combined_pdf`, `get_jsx`, `export_jsx`, `get_jsx_component`, `export_jsx_component`, `write_html`, `write_jsx`, `write_jsx_component`, or `generate_image` while no editor is open, the recommended path is an opt-in, isolated headless Chromium worker pool behind an internal RPC boundary:

- **Operational cost**: ~250–400 MB image/disk footprint for Chromium and bundled fonts; ~150–300 MB baseline RAM per warm browser process plus 50–150 MB per concurrent page render; ~100–600 ms latency per render/layout request.
- **Security cost**: requires strict network egress blocking (preventing SSRF on embedded URLs), per-job memory/CPU timeouts, OS sandbox isolation, and process recycling on crashes.
- Leaving headless Chromium out of the default self-hosted collaboration server keeps the server lightweight (~40 MB RAM, Node + built-in SQLite only) while handling 31 of 44 canvas tools cleanly and truthfully.

### 3. Unified patch path, idempotency, and agent presence

- **Patch pipeline**: Mutating MCP tool calls serialize per room under an Effect `Semaphore`, load the room's current `Replica`, normalize it, run the pure planner, compute one `SyncPatch` via `diffReplica` using a per-credential `ClientId` (`mcp:<credentialId>`) and monotonically persisted `OperationSeq`, commit through `store.commitPatch` (assigning one `ServerSeq`, enforcing `designSchema` invariants and compaction), and broadcast `PatchAccepted` to all open WebSocket editors. Every tool call produces a single history step.
- **Idempotent retries (`mcp_idempotency`)**: Each mutating call derives an idempotency key from (in order) the `Idempotency-Key` HTTP header, `params._meta.idempotencyKey`, or `session:<Mcp-Session-Id>:req:<jsonrpcId>`. Each outcome and its canonical request digest are written to `mcp_idempotency` in the same SQLite transaction as the patch, so a crash cannot keep one without the other. Retrying the exact same call—even across reconnects or server restarts—returns the original committed result without applying a second patch; reusing a key with different arguments returns `IdempotencyConflict`.
- **Presence**: Connected remote MCP sessions are tracked per room in `server.ts`, included in `Welcome.peers`, broadcast as `PeerPresence` with `kind: "mcp"` on session init and edits, and removed via `PeerLeft` when the session closes (`DELETE /mcp`), times out, or is revoked.

### 4. Document-scoped agent credentials and live revocation

- Additive SQLite table `agent_credentials` stores only SHA-256 hashes of 256-bit random tokens (`drmcp_...`, wrapped in Effect `Redacted` in memory). Raw tokens are shown once on creation, never stored in SQLite or browser storage, never logged, and accepted only in the `Authorization: Bearer` header (never URL query strings).
- Editors and Admins manage credentials for a shared room via `GET/POST/DELETE /api/rooms/:roomId/agent-credentials` and the **Remote MCP agents** section in the Share dialog, choosing a name, a role (`viewer` or `editor`, never higher than their own and never `admin`), and an optional expiry. Listings include `lastUsedAt`, creator, expiry, and status.
- **Immediate enforcement**:
  - Revoking a credential (`DELETE`) sets `revoked_at`, immediately closes all open MCP transports and SSE streams for that credential, removes its presence (`PeerLeft`), and rejects the next call with `401`.
  - Removing the member who created a credential revokes all of that member's credentials, closes open streams, and rejects subsequent calls with `401`.
  - Lowering a member's role immediately closes open streams for credentials whose granted role exceeds the member's new role (or when downgraded below `editor`), and caps the credential's effective role to `min(grantedRole, creatorRole)` on every subsequent call.

### 5. OAuth 2.1 with PKCE `S256` and protected-resource metadata

To support MCP clients that discover authorization endpoints and sign the user in automatically:

- Unauthenticated `/mcp` requests return `401` with `WWW-Authenticate: Bearer resource_metadata="<publicUrl>/.well-known/oauth-protected-resource"`.
- `GET /.well-known/oauth-protected-resource` (RFC 9728) and `GET /.well-known/oauth-authorization-server` (RFC 8414) advertise the `/mcp` resource, `/oauth/authorize`, `/oauth/token`, `/oauth/register`, and `code_challenge_methods_supported: ["S256"]`.
- `POST /oauth/register` (RFC 7591) registers bounded public PKCE clients (`token_endpoint_auth_method: "none"`) and accepts only `https://` or loopback `http://` redirect URIs without fragments or wildcards.
- `GET` / `POST /oauth/authorize` verifies `client_id` and the exact `redirect_uri` before any redirect, requires PKCE `S256`, and shows an escaped consent page. The page names the client, the document, the role (capped at the member's role) and the host that will receive the access token. Anyone can register a client under any name, so the host is what a person can check.
- Members prove who they are with a **sign-in code** from the Share dialog. A code works once, expires after ten minutes and is held in memory. The page never asks for the member's own session token and sets no cookie. Browsers send cookies for `127.0.0.1` to every local port, so a cookie would also reach a local client's callback page.
- The page accepts forms only from itself (`Sec-Fetch-Site`, or `Origin` in older browsers). It sends `Referrer-Policy: same-origin`, because `no-referrer` makes browsers post `Origin: null`. Its content policy leaves out `form-action`, because browsers also apply that to the redirect back to the client.
- Registrations without a live credential are removed after an hour, so unused ones cannot fill the table and block new clients.
- `POST /oauth/token` atomically redeems single-use 60-second hashed authorization codes (`oauth_codes`), verifies PKCE `S256` with `timingSafeEqual`, revokes any issued credential on code replay, and mints a first-class row in `agent_credentials` so OAuth-issued tokens appear in the Share dialog and obey immediate revocation, member removal, and downgrade.

### 6. Endpoint protection

- **Origin checks**: Browser requests to `/mcp` with an `Origin` header not in `ALLOWED_ORIGINS` (or loopback by default) are rejected with `403`. Non-browser MCP clients without `Origin` are permitted with a valid `Authorization: Bearer` header.
- **Body limits**: `/mcp` enforces `maxMcpBodyBytes` (default 2 MiB -> `413`); OAuth endpoints enforce 16 KiB.
- **Shared rate limiting**: Failed authentications on `/mcp`, query-string credential attempts, OAuth registration, and failed OAuth sign-in/token exchanges share the server's `authLimiter` (`429` + `Retry-After`).
- **Session limits and cleanup**: Caps global (`maxMcpSessions`, default 64) and per-credential (`maxMcpSessionsPerCredential`, default 4) active sessions (`503`), and runs an `.unref()`ed cleanup interval that evicts idle or expired sessions and emits `PeerLeft`.
- **Non-leaking errors**: Invalid, revoked, expired, removed-member, and missing-room credentials all return the exact same `401 Unauthorized` response body so callers cannot probe whether a room exists.
