# Draftroom desktop

Draftroom Desktop runs the editor inside a sandboxed, context-isolated Electron shell backed by a loopback host for atomic document persistence, external-change conflict detection, system font discovery, MCP editing, and vector PDF printing.

## Running locally

From the repository root with Node 24 and pnpm installed:

```bash
pnpm desktop
```

This builds `@draftroom/editor` and `@draftroom/desktop` and launches Electron. Once built, `pnpm --filter @draftroom/desktop start` launches it directly without rebuilding.

- **macOS and standard Linux**: uses the npm `electron` binary downloaded during `pnpm install`.
- **NixOS**: the dynamically linked npm Electron binary cannot run as-is. Enter `nix develop` (from [flake.nix](../../flake.nix)), which provides `pkgs.electron`, `pkgs.poppler-utils`, and `pkgs.xvfb-run` and sets `ELECTRON_OVERRIDE_DIST_PATH="${pkgs.electron.dist}"` and `ELECTRON_SKIP_BINARY_DOWNLOAD=1`. You can also set `DRAFTROOM_ELECTRON` to a specific executable path.
- **Profile directory**: set `DRAFTROOM_PROFILE` to override the default `~/.draftroom` directory storing signed window bounds (`window.json`), crash-recovery snapshots (`recovery/`), and Chromium user data.
- **Stable loopback port**: defaults to `41790` (persisted in `window.json`, overridable via `DRAFTROOM_PORT`) so preferences and MCP endpoints survive restarts. If the port is occupied, Draftroom falls back to an available loopback port and warns the user without overwriting the saved port.
- **Single instance and file opening**: acquires a single-instance lock per profile. Second launches focus the running window and open any `.draftroom` paths passed via `argv` or macOS `open-file`.

## Windows, tabs, menus and shortcuts

Each window hosts a tab strip above independent `WebContentsView` editor sessions. Every tab owns its own document session and MCP target so local MCP clients can continue editing background tabs.

- **Native dialogs**: Open, Save, Save As, overwrite confirmation, external-change conflict resolution (**Reload** / **Keep mine**), and per-tab / per-window unsaved close prompts all use native OS dialogs (backed by an injectable `DialogProvider` interface for automated tests). Save appends `.draftroom` automatically when omitted and writes atomically via temporary file rename.
- **Native menus**: `File`, `Edit`, `View`, `Window`, and `Help` (in-app Keyboard Shortcuts), including recent documents (up to 12 paths) and `Reopen Closed Tab`.
- **Tab context menu**: Rename, Reload, Copy Link (disabled for untitled tabs), Move to New Window, Close, Close Others, Close to the Right. Tabs can also be reordered by dragging.
- **Reload, quit, and crash recovery**: quitting (`CmdOrCtrl+Q` or menu) prompts Save / Don't Save / Cancel per dirty window and aborts cleanly on Cancel; saving waits for the real dialog/write outcome without a timeout. Reloading (`CmdOrCtrl+R`, Force Reload, or tab menu Reload) preserves the document, path, dirty flag, and disk-conflict baseline. Per-tab recovery snapshots persist outside the renderer without overwriting user `.draftroom` files and offer restoration after a renderer crash or unexpected app termination.
- **Keyboard shortcuts**:
  - `CmdOrCtrl+N` — New File
  - `CmdOrCtrl+T` — New Tab
  - `CmdOrCtrl+W` — Close Tab
  - `CmdOrCtrl+Shift+T` — Reopen Closed Tab
  - `Ctrl+Tab` / `Ctrl+Shift+Tab` and `CmdOrCtrl+Option+Right` / `Left` — Next / Previous Tab
  - `CmdOrCtrl+1..8` / `CmdOrCtrl+9` — Switch to tab N / last tab
  - `CmdOrCtrl+Shift+N` — New Window
  - `CmdOrCtrl+Shift+W` — Close Window
  - `CmdOrCtrl+Shift+D` — Dashboard
  - `CmdOrCtrl+R` — Reload tab (renames the selected layer instead when the editor has a selection)
  - `CmdOrCtrl+Shift+R` — Force Reload tab (runs paste-to-replace instead when the editor has a selection)
- **Window bounds**: size and signed coordinates persist on move, resize, and shutdown and restore on restart.
- **Security**: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, typed preload bridges, Effect Schema IPC validation rejecting unknown fields, strict loopback CSP, and navigation/`window.open` restricted to the loopback app origin (external `http:`/`https:` links open in the OS browser). Remote HTML image fallback (`/api/fetch-image`, SSRF-hardened) and Figma missing-image manifest lookup (`/api/figma-images`, forwarding `X-Figma-Token` strictly to `https://api.figma.com` without storing or logging it) run through the same-origin loopback host so the page CSP stays locked down.

## Local fonts and MCP

Installed system fonts appear with a `Local` label in the typography picker and are served over the loopback host (`/fonts/<id>`). Open **MCP** in any tab to grant a local client access with a per-tab bearer token; desktop file paths and shell commands remain outside the MCP surface.

## Vector PDF export

Exporting a single selection from the inspector (`Export format → PDF`) or combining multiple artboards via the MCP `export_combined_pdf` tool (supporting `canvas` and `request` ordering) prints the standalone HTML export through Chromium's print-to-PDF engine at each artboard's exact CSS pixel size with backgrounds enabled, zero margins, and `document.fonts.ready` awaited. Multi-page exports are merged losslessly with `pdf-lib` so text stays selectable and vector shapes remain vector.

- **Quality presets**: `High` (2× page width, JPEG 0.92), `Medium` (1.5×, JPEG 0.80), and `Low` (1×, JPEG 0.60) downsample and re-encode only embedded raster images while preserving alpha transparency as PNG.
- **Plain-browser fallback**: when no desktop or local dev print host is available, PDF export falls back explicitly to the existing raster PDF worker and labels the mode in the inspector (`Raster PDF (browser fallback)`) and MCP output (`mode: "raster"`).

## Custom URL scheme (`draftroom://`)

Packaged builds register the `draftroom://` URL scheme via `protocols` in [electron-builder.yml](electron-builder.yml) (producing `CFBundleURLTypes` on macOS, `x-scheme-handler/draftroom` in the Linux `.desktop` entry, and Windows protocol registration) and call `app.setAsDefaultProtocolClient("draftroom")` only when `app.isPackaged` is `true`—never during local development runs or automated tests.

Incoming `draftroom://open#...` links are accepted through macOS `open-url` (registered before `app.whenReady()`), first-launch `argv`, and `second-instance` on Windows and Linux. Every link is parsed with Effect Schema, rejects non-room actions, credentials, query strings, unknown parameters, and invalid server URLs without touching open documents, requires explicit server approval before connecting, opens invitation links in the confirmation dialog rather than accepting them silently, and keeps tokens out of logs, window titles, recent files, and error dialogs.

Links open one at a time. [ADR 0008](../../docs/decisions/0008-links-and-offline-edits.md) describes the limits on repeated links, a link to a room that is already open, and signing in.

## Packaging

Packaging uses `electron-builder` configured in [electron-builder.yml](electron-builder.yml) with signing, publishing, and auto-update explicitly disabled:

```bash
pnpm build
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --filter @draftroom/desktop run package:linux  # AppImage
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --filter @draftroom/desktop run package:mac    # .app and .dmg
```

A manual `workflow_dispatch`-only GitHub Actions workflow in [.github/workflows/package-desktop.yml](../../.github/workflows/package-desktop.yml) builds both the Linux `AppImage` and macOS `.app` / `.dmg` bundles and uploads them as workflow artifacts.
