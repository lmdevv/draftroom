import {
  IpcCommandPayload,
  IpcConfirmPayload,
  IpcDialogPathPayload,
  IpcExportFinishedPayload,
  IpcOpenExternalPayload,
  IpcPrepareCollabServerPayload,
  IpcPrintPdfPayload,
  IpcRemoveCollabServerPayload,
  IpcRoomStatePayload,
  IpcSaveResultPayload,
  IpcShellActionPayload,
  IpcShellShortcutPayload,
  IpcSnapshotPayload,
  IpcTabStatePayload,
} from "@draftroom/editor/desktop-protocol";
import { Schema } from "effect";
import { isAbsolute, normalize, resolve } from "node:path";

/** Decode a renderer-to-main command IPC payload with excess properties rejected. */
export const decodeCommandPayload = Schema.decodeUnknownEffect(IpcCommandPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main external link IPC payload with excess properties rejected. */
export const decodeOpenExternalPayload = Schema.decodeUnknownEffect(IpcOpenExternalPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main file dialog options payload with excess properties rejected. */
export const decodeDialogPathPayload = Schema.decodeUnknownEffect(IpcDialogPathPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main confirmation dialog payload with excess properties rejected. */
export const decodeConfirmPayload = Schema.decodeUnknownEffect(IpcConfirmPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main end of a batch export. */
export const decodeExportFinished = Schema.decodeUnknownOption(IpcExportFinishedPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main tab state sync payload with excess properties rejected. */
export const decodeTabStatePayload = Schema.decodeUnknownEffect(IpcTabStatePayload, {
  onExcessProperty: "error",
});

/** Decode a tab-bar chrome action IPC payload with excess properties rejected. */
export const decodeShellActionPayload = Schema.decodeUnknownEffect(IpcShellActionPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main shell shortcut IPC payload with excess properties rejected. */
export const decodeShellShortcutPayload = Schema.decodeUnknownEffect(IpcShellShortcutPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main vector PDF print payload with excess properties rejected. */
export const decodePrintPdfPayload = Schema.decodeUnknownEffect(IpcPrintPdfPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main reload/recovery snapshot payload with excess properties rejected. */
export const decodeSnapshotPayload = Schema.decodeUnknownEffect(IpcSnapshotPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main save settlement payload with excess properties rejected. */
export const decodeSaveResultPayload = Schema.decodeUnknownEffect(IpcSaveResultPayload, {
  onExcessProperty: "error",
});

/** Decode a renderer-to-main collaboration server approval/prepare payload. */
export const decodePrepareCollabServerPayload = Schema.decodeUnknownEffect(
  IpcPrepareCollabServerPayload,
  { onExcessProperty: "error" },
);

/** Decode a renderer-to-main collaboration server removal payload. */
export const decodeRemoveCollabServerPayload = Schema.decodeUnknownEffect(
  IpcRemoveCollabServerPayload,
  { onExcessProperty: "error" },
);

/** Decode a renderer-to-main tab room state synchronization payload. */
export const decodeRoomStatePayload = Schema.decodeUnknownEffect(IpcRoomStatePayload, {
  onExcessProperty: "error",
});

/** Ensure chosen save paths carry the `.draftroom` suffix. */
export function ensureDraftroomExtension(filePath: string): string {
  return /\.draftroom$/i.test(filePath) ? filePath : filePath + ".draftroom";
}

/** Extract unique `.draftroom` document paths from CLI argv, resolving relative paths against `cwd`. */
export function extractDocumentPaths(argv: readonly string[], cwd: string): readonly string[] {
  const seen = new Set<string>();
  const results: string[] = [];

  for (let index = 1; index < argv.length; index++) {
    const raw = argv[index];

    if (
      raw === undefined ||
      raw.length === 0 ||
      raw.startsWith("-") ||
      raw.includes("\0") ||
      raw.includes("://") ||
      /^draftroom:/i.test(raw) ||
      !/\.draftroom$/i.test(raw)
    )
      continue;

    const full = isAbsolute(raw) ? normalize(raw) : resolve(cwd, raw);

    if (seen.has(full)) continue;
    seen.add(full);
    results.push(full);
  }

  return results;
}

/** Extract unique `draftroom:` protocol URL arguments from launch or `second-instance` argv. */
export function extractProtocolUrls(argv: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const results: string[] = [];

  for (let index = 1; index < argv.length; index++) {
    const raw = argv[index];

    if (
      raw === undefined ||
      raw.length === 0 ||
      raw.startsWith("-") ||
      raw.includes("\0") ||
      !/^draftroom:/i.test(raw)
    ) {
      continue;
    }

    if (seen.has(raw)) continue;
    seen.add(raw);
    results.push(raw);
  }

  return results;
}

/** Targets extracted from launch or `second-instance` CLI arguments. */
export type LaunchArgTargets = {
  readonly paths: readonly string[];
  readonly urls: readonly string[];
};

/** Separate `.draftroom` document paths from `draftroom://` protocol links in CLI arguments. */
export function extractLaunchTargets(argv: readonly string[], cwd: string): LaunchArgTargets {
  return {
    paths: extractDocumentPaths(argv, cwd),
    urls: extractProtocolUrls(argv),
  };
}

/** Policy result for a navigation or `window.open` target URL. */
export type NavigationDecision = "allow" | "external" | "deny";

/**
 * Allow documented one-click MCP install protocol links (VS Code and Cursor) without opening
 * arbitrary editor file/command URLs.
 */
function isAllowedMcpInstallLink(target: URL): boolean {
  if (target.protocol === "vscode:" && target.pathname === "mcp/install") {
    return target.search.length > 1;
  }

  if (
    target.protocol === "cursor:" &&
    target.hostname === "anysphere.cursor-deeplink" &&
    target.pathname === "/mcp/install"
  ) {
    return target.search.length > 1;
  }

  return false;
}

/**
 * Restrict in-app navigation to the exact loopback app origin.
 * External `http:` and `https:` URLs and documented MCP install deeplinks open via the OS;
 * all other schemes are denied.
 */
export function navigationDecision(rawUrl: string, appOrigin: string): NavigationDecision {
  let target: URL;
  let origin: URL;

  try {
    target = new URL(rawUrl);
    origin = new URL(appOrigin);
  } catch {
    return "deny";
  }

  if (target.protocol === "http:" && target.origin === origin.origin) return "allow";

  if (target.protocol === "http:" || target.protocol === "https:") return "external";

  if (isAllowedMcpInstallLink(target)) return "external";

  return "deny";
}
