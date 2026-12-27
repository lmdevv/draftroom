/** Narrow subset of the Chromium MV3 Tab object read by the background service worker. */
export type ExtensionTab = {
  readonly id?: number;
  readonly url?: string;
};

/** Minimal MV3 Chrome extension surface used by the Draftroom Snapshot service worker. */
export type ChromeExtensionApi = {
  readonly action: {
    readonly onClicked: {
      readonly addListener: (listener: (tab: ExtensionTab) => void) => void;
    };
    readonly setBadgeText: (details: {
      readonly tabId: number;
      readonly text: string;
    }) => Promise<void>;
    readonly setBadgeBackgroundColor: (details: {
      readonly tabId: number;
      readonly color: string;
    }) => Promise<void>;
  };
  readonly scripting: {
    readonly executeScript: (injection: {
      readonly target: { readonly tabId: number };
      readonly files: readonly string[];
    }) => Promise<readonly { readonly frameId?: number }[]>;
  };
};

declare global {
  var chrome: ChromeExtensionApi | undefined;
}

/** Return the MV3 Chrome extension runtime API when running inside a Chromium extension worker. */
export function getChromeApi(): ChromeExtensionApi | undefined {
  return globalThis.chrome;
}
