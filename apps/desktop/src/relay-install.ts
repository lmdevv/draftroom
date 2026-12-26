import { join, resolve } from "node:path";
import { Effect } from "effect";
import { atomicCopyFile, atomicWrite, chmodPath, prepareDirectory } from "./disk.ts";
import { locateNodeBinary } from "./system.ts";
import { disk, type DiskError } from "./window-state.ts";

/** Inputs controlling how the per-profile `draftroom` CLI launcher is generated. */
export type RelayCliInstallOptions = {
  readonly profileDirectory: string;
  readonly relayBundleSource: string;
  readonly nodeBinary?: string | undefined;
  readonly appBinary?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
};

/** Installed launcher paths ready to register in MCP agent configurations. */
export type InstalledRelayCli = {
  readonly cliPath: string;
  readonly bundlePath: string;
};

function singleQuoteSh(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

function buildPosixLauncherScript(options: {
  readonly nodeBinary?: string | undefined;
  readonly appBinary?: string | undefined;
}): string {
  const pinnedNode =
    options.nodeBinary !== undefined && options.nodeBinary.length > 0
      ? singleQuoteSh(options.nodeBinary)
      : "''";

  const pinnedApp =
    options.appBinary !== undefined && options.appBinary.length > 0
      ? singleQuoteSh(options.appBinary)
      : "''";

  return [
    "#!/bin/sh",
    "set -eu",
    'SELF="$0"',
    'case "$SELF" in',
    '  */*) SCRIPT_DIR="${SELF%/*}" ;;',
    '  *) SCRIPT_DIR="." ;;',
    "esac",
    'SCRIPT_DIR="$(CDPATH= cd -- "${SCRIPT_DIR:-/}" && pwd)"',
    'PROFILE_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"',
    'RELAY="$SCRIPT_DIR/mcp-relay.mjs"',
    'export DRAFTROOM_PROFILE="${DRAFTROOM_PROFILE:-$PROFILE_DIR}"',
    "PINNED_NODE=" + pinnedNode,
    "PINNED_APP=" + pinnedApp,
    "",
    'if [ -n "${DRAFTROOM_NODE:-}" ] && [ -x "${DRAFTROOM_NODE}" ]; then',
    '  exec "${DRAFTROOM_NODE}" "$RELAY" "$@"',
    "fi",
    "",
    'if [ -n "$PINNED_NODE" ] && [ -x "$PINNED_NODE" ]; then',
    '  exec "$PINNED_NODE" "$RELAY" "$@"',
    "fi",
    "",
    'if PATH_NODE="$(command -v node 2>/dev/null || true)" && [ -n "$PATH_NODE" ] && [ -x "$PATH_NODE" ]; then',
    '  exec "$PATH_NODE" "$RELAY" "$@"',
    "fi",
    "",
    "for CANDIDATE in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do",
    '  if [ -x "$CANDIDATE" ]; then',
    '    exec "$CANDIDATE" "$RELAY" "$@"',
    "  fi",
    "done",
    "",
    'if [ -n "$PINNED_APP" ] && [ -x "$PINNED_APP" ]; then',
    '  ELECTRON_RUN_AS_NODE=1 exec "$PINNED_APP" "$RELAY" "$@"',
    "fi",
    "",
    'echo "Draftroom MCP relay requires Node.js on PATH or an installed Draftroom app." >&2',
    "exit 127",
    "",
  ].join("\n");
}

function buildWindowsLauncherScript(options: {
  readonly nodeBinary?: string | undefined;
  readonly appBinary?: string | undefined;
}): string {
  const pinnedNode = options.nodeBinary ?? "";
  const pinnedApp = options.appBinary ?? "";

  return [
    "@echo off",
    "setlocal",
    'set "SCRIPT_DIR=%~dp0"',
    'if "%SCRIPT_DIR:~-1%"=="\\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"',
    'for %%I in ("%SCRIPT_DIR%\\..") do set "PROFILE_DIR=%%~fI"',
    'if not defined DRAFTROOM_PROFILE set "DRAFTROOM_PROFILE=%PROFILE_DIR%"',
    'set "RELAY=%SCRIPT_DIR%\\mcp-relay.mjs"',
    'if defined DRAFTROOM_NODE if exist "%DRAFTROOM_NODE%" ("%DRAFTROOM_NODE%" "%RELAY%" %* & exit /b %ERRORLEVEL%)',
    pinnedNode.length > 0
      ? 'if exist "' + pinnedNode + '" ("' + pinnedNode + '" "%RELAY%" %* & exit /b %ERRORLEVEL%)'
      : "",
    'where node >nul 2>nul && (node "%RELAY%" %* & exit /b %ERRORLEVEL%)',
    pinnedApp.length > 0
      ? 'if exist "' +
        pinnedApp +
        '" (set "ELECTRON_RUN_AS_NODE=1" & "' +
        pinnedApp +
        '" "%RELAY%" %* & exit /b %ERRORLEVEL%)'
      : "",
    "echo Draftroom MCP relay requires Node.js on PATH or an installed Draftroom app. 1>&2",
    "exit /b 127",
    "",
  ]
    .filter((line) => line.length > 0)
    .join("\r\n");
}

/** Detect an installed `node` binary so NixOS and macOS GUI agents can launch the relay without a full PATH. */
export async function detectNodeBinary(): Promise<string | undefined> {
  const override = process.env.DRAFTROOM_NODE;

  if (override !== undefined && override.length > 0) return override;

  if (!("electron" in process.versions)) return process.execPath;

  return await locateNodeBinary();
}

/** Detect the stable packaged app binary path (macOS `.app` binary or Linux `$APPIMAGE`) for no-Node fallback. */
export function detectPackagedAppBinary(isPackaged: boolean): string | undefined {
  if (!isPackaged) return undefined;

  const appImage = process.env.APPIMAGE;

  if (appImage !== undefined && appImage.length > 0) return appImage;

  return process.execPath;
}

/** Atomically install `<profile>/bin/mcp-relay.mjs` and `<profile>/bin/draftroom` for stdio MCP agents. */
export const installRelayCli: (
  options: RelayCliInstallOptions,
) => Effect.Effect<InstalledRelayCli, DiskError> = Effect.fn("relay.installCli")(function* (
  options: RelayCliInstallOptions,
) {
  const platform = options.platform ?? process.platform;
  const binDir = join(resolve(options.profileDirectory), "bin");
  const bundlePath = join(binDir, "mcp-relay.mjs");
  const cliPath = join(binDir, platform === "win32" ? "draftroom.cmd" : "draftroom");

  yield* disk("Cannot prepare Draftroom CLI directory.", () => prepareDirectory(binDir));

  yield* disk("Cannot install Draftroom MCP relay bundle.", () =>
    atomicCopyFile(options.relayBundleSource, bundlePath, 0o600),
  );

  const script =
    platform === "win32"
      ? buildWindowsLauncherScript({
          nodeBinary: options.nodeBinary,
          appBinary: options.appBinary,
        })
      : buildPosixLauncherScript({
          nodeBinary: options.nodeBinary,
          appBinary: options.appBinary,
        });

  yield* disk("Cannot write Draftroom CLI launcher.", async () => {
    await atomicWrite(cliPath, script);

    if (platform !== "win32") await chmodPath(cliPath, 0o700);
  });

  return { cliPath, bundlePath };
});
