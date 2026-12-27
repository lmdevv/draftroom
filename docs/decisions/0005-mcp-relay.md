# 5. Command-line stdio MCP relay, consent model, and agent setup

Accepted for `mcp.stdio-relay`.

## Context

Draftroom Desktop serves a per-tab Streamable HTTP MCP bridge at `/mcp` that requires a random bearer token and an open desktop app. That model works while the editor is already open, but AI coding agents often start a session before the user launches Draftroom, or stay open across app restarts and port changes.

We need a `draftroom mcp` command speaking MCP over stdio that:

1. Starts quickly without Electron and answers `initialize`, `tools/list`, and server instructions even while Draftroom Desktop is closed, using the exact same tool definitions and instructions as the in-app HTTP bridge so the two cannot drift apart.
2. Reconnects automatically when Draftroom Desktop opens, closes, restarts, or binds a different loopback port, without ever launching the app on its own.
3. Preserves Draftroom's explicit user-consent model: installing the command into an agent configuration must never silently grant read or edit access to user files, and other local OS users or web pages must not be able to reach or forge relay requests.
4. Handles multiple open files, tabs, windows, and simultaneous agents predictably.
5. Provides confirmed, reversible, comment- and format-preserving "Add to \<agent\>" setup for agents with verified public config specifications, while keeping the existing Streamable HTTP `/mcp` endpoint intact.

## Decisions

### 1. Shared manifest and instructions (`apps/editor/src/mcp-manifest.ts`)

Both the HTTP bridge (`apps/editor/server/mcp.ts`) and the stdio relay (`apps/desktop/src/mcp-relay-server.ts`) import server metadata, server `instructions`, and JSON-Schema tool manifests derived directly from `tools`, `editTools`, and `fileTools` in `apps/editor/src/mcp-protocol.ts`.

- While Draftroom Desktop is closed or a relay session has read-only (or pending) access, `tools/list` advertises the read-only manifest.
- When the user approves file-scoped editing for that relay session, the desktop host pushes a capability update over the relay connection and the relay emits `notifications/tools/list_changed`, exposing the editable manifest.
- Whenever editing is revoked, a file changes, or the desktop app closes, the relay drops back to the read-only manifest and emits `notifications/tools/list_changed`.
- A dedicated parity test connects both a Streamable HTTP client and a stdio client and fails if `instructions` or `tools/list` diverge in either mode.

### 2. Local authentication and discovery (`<profile>/mcp-relay.json`)

The desktop profile directory (`~/.draftroom`, or `$DRAFTROOM_PROFILE`) is owned by the current OS user with mode `0o700`.

- Rather than a Unix domain socket under `<profile>` (which breaks when profile paths exceed the 104-byte macOS / 108-byte Linux `sun_path` limit, such as long paths or paths with spaces), the desktop host authenticates relays through a dedicated loopback WebSocket upgrade path (`/mcp/relay`) paired with an atomic, user-only discovery file `<profile>/mcp-relay.json` written with mode `0o600`.
- `<profile>/mcp-relay.json` contains `{ version: 1, instanceId, pid, port, secret, startedAt }`, where `secret` is a fresh 256-bit per-boot CSPRNG token (`crypto.randomBytes(32).toString("base64url")`).
- On shutdown, the desktop host deletes `mcp-relay.json` only if the file still carries its own `instanceId`, avoiding races with a newly launched instance.
- Before reading `mcp-relay.json`, the relay checks `lstat` on both `<profile>` and `<profile>/mcp-relay.json`: neither may be a symlink, both must be owned by the current OS user (`uid === process.getuid()` on POSIX), and neither may grant group or world access (`(mode & 0o077) === 0`). Otherwise the relay refuses to connect and logs a sanitized warning to `stderr`.
- On `/mcp/relay` upgrade, the desktop host enforces:
  1. Loopback peer address (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`).
  2. Exact `Host` header matching the bound `127.0.0.1:<port>`.
  3. **No `Origin` header** (`req.headers.origin === undefined`). Browsers always attach `Origin` on cross-origin requests and WebSocket upgrades, blocking web pages and renderer code from touching `/mcp/relay`.
  4. Exact path `/mcp/relay` with no query string (secrets are never accepted in URLs).
  5. `Authorization: Bearer <secret>` verified with `crypto.timingSafeEqual`.
- Secrets are wrapped in `Redacted.Redacted` from the boundary, unwrapped only at the WebSocket upgrade header, and never placed on the command line, in agent config files, in URLs, or in logs.
- `stdout` of `draftroom mcp` carries exclusively MCP JSON-RPC frames. All diagnostics go to `stderr`.

### 3. Consent model: first-time approval, read-only default, file-scoped edits

Installing `draftroom mcp` in an agent config grants zero file access on its own.

- Each connecting relay sends a `hello` frame containing a unique session ID and the MCP client's sanitized `clientInfo` (`name`, optional `version`).
- **First-time approval (read-only default):** An unrecognized agent starts in `pending` state. Its `initialize` and `tools/list` calls succeed, but any `tools/call` returns a structured `ApprovalRequired` error instructing the agent to ask the user to approve the connection in Draftroom's MCP panel. The MCP trigger button displays a pending-request indicator.
- **Remembered read-only trust:** When the user clicks **Approve read-only** for a named agent, Draftroom grants read-only access and records the sanitized client name in `<profile>/mcp-relay-trust.json` (mode `0o600`, Effect Schema decoded, revocable at any time). Across subsequent app restarts or port changes, that named agent reconnects in read-only mode without re-prompting. Anonymous clients (no `clientInfo.name`) are never remembered across restarts.
- **Separate per-file edit approval:** Edit access is never granted automatically and never persisted across restarts or file switches. Clicking **Allow edits to this file** in a tab's MCP panel upgrades that specific relay session to `editing`, bound strictly to `(tabId, fileToken)`.
  - Clicking **Switch to read-only** or **Disconnect** immediately revokes edit access (or closes the session) and pushes a capability update.
  - **Deny** and **Disconnect** last until Draftroom or the agent restarts. The relay sees the refusal, stops reconnecting to that running app and answers calls with `AccessDenied`.
  - Clicking **Forget** revokes remembered read-only trust for that agent name.
  - Inside the editor renderer, `McpConnection` still enforces the session's `mode` and `fileToken` before dispatching any edit call (defense in depth).

### 4. Multiple files, tabs, windows, and concurrent agents

- **Read-only routing:** Read-only calls route to the **active tab of the most recently focused window** (updated by `electron-app.ts` whenever window focus, active tab, or tab close changes). If no tab is open (for example on macOS with all windows closed), calls return a structured `NoOpenDocument` error.
- **Edit routing:** Editing is pinned to the specific `(tabId, fileToken)` where the user clicked **Allow edits to this file**.
  - Switching to another tab or focusing another window does **not** redirect edits to the newly focused file; the agent continues editing the approved background tab cleanly.
  - Opening a different file or creating a new file in that tab changes its `fileToken`, which automatically downgrades the relay session back to `read-only` and emits `notifications/tools/list_changed`.
  - Closing the pinned tab automatically downgrades the relay session back to `read-only` (following the remaining active tab if any) and emits `notifications/tools/list_changed`.
- **Concurrent agents:** Multiple relay processes may connect at once. Each has its own independent session ID, approval state, and optional edit-pinned `(tabId, fileToken)`. Approving edits for one agent never elevates another agent.

### 5. Lifecycle, reconnection, and in-flight call safety

- **App closed:** Calling any tool while Draftroom Desktop is not running returns `{ isError: true, structuredContent: { code: "AppNotRunning", message: "Draftroom Desktop is not running. Ask the user to open Draftroom, then try again." } }`. The relay never spawns Draftroom.
- **Reconnection:** The relay watches `<profile>` for `mcp-relay.json` changes with a bounded fallback poll, and also performs an on-demand discovery check when a tool call arrives while disconnected. Opening, closing, restarting, or changing the app's port seamlessly reconnects the relay without restarting the agent.
- **In-flight calls and no silent duplicate writes:** Every dispatched call carries a unique `callId` and is sent at most once. If the desktop app closes or disconnects while a call is in flight, the relay immediately settles the pending call with an error instead of hanging:
  - For edit tools: `OutcomeUnknown` ("Draftroom closed or disconnected while this edit was in flight. Check the document before repeating this edit."). The relay never automatically retries an edit.
  - For read tools: `AppDisconnected` ("Draftroom closed or disconnected before completing the request. Ask the user to open Draftroom and try again.").
- **Large payloads:** The relay WebSocket allows payloads up to 64 MiB so full-resolution screenshots, combined PDFs, and large node trees pass intact.
- **Agent exit:** When `stdin` closes or the relay receives `SIGINT`/`SIGTERM`, it closes its WebSocket cleanly and exits with code 0, causing the desktop app to immediately clear that agent's session and presence.

### 6. Packaging and launcher resolution (`draftroom mcp`)

The stdio relay is bundled into a standalone Node ESM file (`apps/desktop/dist/mcp-relay.mjs`) with zero Electron or native addon dependencies (`electron` and `oxc-parser` are excluded).

- In packaged builds (`electron-builder.yml`), `dist/mcp-relay.mjs` is shipped as an `extraResources` file outside `app.asar`.
- On startup, Draftroom Desktop atomically installs `<profile>/bin/mcp-relay.mjs` and an executable POSIX `/bin/sh` launcher `<profile>/bin/draftroom` (so the command remains available even after a Linux AppImage unmounts its temporary FUSE mount point).
- All paths in the launcher are double-quoted for spaces. The launcher resolves its runtime in order:
  1. `$DRAFTROOM_NODE` if set and executable.
  2. The recorded Node binary captured when Draftroom Desktop ran (important on NixOS and macOS GUI apps with minimal `PATH`).
  3. `node` on `PATH` (and standard macOS Homebrew/system locations).
  4. The recorded packaged app executable with `ELECTRON_RUN_AS_NODE=1` (macOS `Draftroom.app/Contents/MacOS/Draftroom` or Linux `$APPIMAGE`) as a no-Node-installed fallback.
- The launcher defaults `DRAFTROOM_PROFILE` to its parent `<profile>` directory unless already set in the environment.
- In a development checkout (including NixOS), `node apps/desktop/dist/mcp-relay.mjs mcp` and `<profile>/bin/draftroom mcp` both run without Electron.

### 7. Confirmed agent configuration writers

Agent configuration edits run exclusively in the Electron main process behind origin-checked IPC (`desktop:mcp-setup`), never over HTTP or WebSocket, and only after the user reviews a preview showing the exact file path and exact entry to be added or removed and explicitly confirms.

Supported agents are limited to those with verified public documentation:

| Agent             | Config path                                                                                                                                                                            | Format                                                             | Verified documentation                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Claude Code       | `~/.claude.json`                                                                                                                                                                       | JSON (`mcpServers.draftroom`)                                      | `https://code.claude.com/docs/en/mcp`                                   |
| Claude Desktop    | macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`, Linux: `~/.config/Claude/claude_desktop_config.json`, Windows: `%APPDATA%\Claude\claude_desktop_config.json` | JSON (`mcpServers.draftroom`)                                      | `https://modelcontextprotocol.io/docs/develop/connect-local-servers`    |
| Cursor            | `~/.cursor/mcp.json`                                                                                                                                                                   | JSON/JSONC (`mcpServers.draftroom`)                                | `https://cursor.com/docs/context/mcp`                                   |
| Codex             | `$CODEX_HOME/config.toml` or `~/.codex/config.toml`                                                                                                                                    | TOML (`[mcp_servers.draftroom]`)                                   | `https://developers.openai.com/codex/mcp`                               |
| VS Code / Copilot | `$COPILOT_HOME/mcp-config.json` or `~/.copilot/mcp-config.json`                                                                                                                        | JSON (`mcpServers.draftroom`, `type: "stdio"`)                     | `https://code.visualstudio.com/docs/agents/reference/mcp-configuration` |
| OpenCode          | `~/.config/opencode/opencode.jsonc` (if present) else `opencode.json`                                                                                                                  | JSON/JSONC (`mcp.servers.draftroom`, `type: "local"`)              | `https://opencode.ai/docs/mcp-servers`                                  |
| Antigravity       | `~/.gemini/config/mcp_config.json`                                                                                                                                                     | JSON (`mcpServers.draftroom`)                                      | `https://antigravity.google/docs/mcp`                                   |
| fx                | `~/.fx/mcp.json`                                                                                                                                                                       | JSON (`mcpServers.draftroom`, `type: "stdio"`, one `command` list) | `https://fx.sh/docs/capabilities/mcp`                                   |

- JSON/JSONC and TOML updates use offset-preserving surgical edits so existing comments, indentation, key ordering, trailing commas, and line endings remain intact.
- Before modifying an existing file, Draftroom writes a unique backup copy alongside it (`<file>.draftroom-backup-<timestamp>.bak` with `wx`) and writes the updated file atomically after re-parsing the output to confirm syntactic validity.
- A config that is a symbolic link is edited where the link points, and the link stays. Read-only files and broken links are refused, because another tool such as Nix usually manages them.
- An OpenCode file that names servers directly under `mcp` (version 1) keeps that layout.
- An fx file that still uses the older `mcp` key is refused, because fx does not accept both keys in one file.
- Unparseable or structurally conflicting config files are never modified; the error is surfaced to the user.
- Removing the `draftroom` entry restores the file cleanly without disturbing other entries or comments, also with preview, confirmation, and backup.
- For any other agent, the panel provides the copyable CLI command and a generic stdio JSON snippet.
