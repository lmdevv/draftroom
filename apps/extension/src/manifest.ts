/** Minimal Manifest V3 definition for the Draftroom Snapshot Chromium extension. */
export type ExtensionManifest = {
  readonly manifest_version: 3;
  readonly name: string;
  readonly short_name: string;
  readonly version: string;
  readonly description: string;
  readonly permissions: readonly ["activeTab", "scripting", "clipboardWrite"];
  readonly action: {
    readonly default_title: string;
    readonly default_icon: {
      readonly "16": string;
      readonly "32": string;
      readonly "48": string;
      readonly "128": string;
    };
  };
  readonly commands: {
    readonly _execute_action: {
      readonly suggested_key: {
        readonly default: string;
        readonly mac: string;
      };
      readonly description: string;
    };
  };
  readonly background: {
    readonly service_worker: string;
    readonly type: "module";
  };
  readonly icons: {
    readonly "16": string;
    readonly "32": string;
    readonly "48": string;
    readonly "128": string;
  };
  readonly content_security_policy: {
    readonly extension_pages: string;
  };
};

const iconPaths = {
  "16": "icons/icon-16.png",
  "32": "icons/icon-32.png",
  "48": "icons/icon-48.png",
  "128": "icons/icon-128.png",
} as const;

/** Build the Manifest V3 JSON object with minimal, user-activated permissions and zero host access. */
export function buildManifest(): ExtensionManifest {
  return {
    manifest_version: 3,
    name: "Draftroom Snapshot",
    short_name: "Draftroom",
    version: "0.1.0",
    description:
      "Capture any web element, visible viewport, or full page and paste it into Draftroom as editable layers.",
    permissions: ["activeTab", "scripting", "clipboardWrite"],
    action: {
      default_title: "Draftroom Snapshot (Shift+Cmd+P)",
      default_icon: iconPaths,
    },
    commands: {
      _execute_action: {
        suggested_key: {
          default: "Ctrl+Shift+P",
          mac: "Command+Shift+P",
        },
        description: "Start or stop Draftroom Snapshot element capture",
      },
    },
    background: {
      service_worker: "background.js",
      type: "module",
    },
    icons: iconPaths,
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'none'",
    },
  };
}
