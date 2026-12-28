/** Narrow subset of the Chromium MV3 Tab object read by the background service worker. */
export type ExtensionTab = {
  readonly id?: number;
  readonly url?: string;
};

/** Request of the picker to put a snapshot on the clipboard. */
export type CopyRequest = {
  readonly kind: "copy";
  readonly text: string;
  /** Tells this copy apart from an earlier one of the same page. */
  readonly copy: number;
};

/** Question to a page whether the person still waits for its copy. */
type StillRequest = { readonly kind: "still"; readonly copy: number };

/** The page has no place for a picker, such as a drawing or a data file. */
type UnableRequest = { readonly kind: "unable" };

/** The same request on its way to the page that can write to the clipboard. */
type WriteRequest = { readonly kind: "write"; readonly text: string };

export type ExtensionMessage = CopyRequest | WriteRequest | StillRequest | UnableRequest;

export type CopyAnswer = { readonly copied: boolean };

export type StillAnswer = { readonly wanted: boolean };

export type MessageSender = {
  readonly id?: string;
  readonly tab?: ExtensionTab;
  /** Changes when the tab goes to another page. */
  readonly documentId?: string;
};

export type MessageListener = (
  message: ExtensionMessage,
  sender: MessageSender,
  answer: (value: CopyAnswer | StillAnswer) => void,
) => boolean;

/** Part of the extension API that every script of the extension has. */
type ChromeRuntimeApi = {
  readonly id: string;
  readonly sendMessage: (message: ExtensionMessage) => Promise<CopyAnswer | undefined>;
  readonly onMessage: {
    readonly addListener: (listener: MessageListener) => void;
    readonly removeListener: (listener: MessageListener) => void;
  };
};

/** Minimal MV3 Chrome extension surface used by the Draftroom Snapshot service worker. */
export type ChromeExtensionApi = {
  readonly runtime: ChromeRuntimeApi;
  /** Only the scripts that run in a page have this part. */
  readonly dom?: {
    readonly openOrClosedShadowRoot: (host: HTMLElement) => ShadowRoot | null;
  };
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
  readonly tabs: {
    readonly sendMessage: (
      tabId: number,
      message: StillRequest,
      options: { readonly documentId?: string },
    ) => Promise<StillAnswer | undefined>;
  };
  readonly scripting: {
    readonly executeScript: (injection: {
      readonly target: { readonly tabId: number };
      readonly files: readonly string[];
    }) => Promise<readonly { readonly frameId?: number }[]>;
  };
  readonly offscreen: {
    readonly createDocument: (options: {
      readonly url: string;
      readonly reasons: readonly ["CLIPBOARD"];
      readonly justification: string;
    }) => Promise<void>;
    readonly closeDocument: () => Promise<void>;
  };
};

declare global {
  var chrome: ChromeExtensionApi | undefined;
}

/** Return the MV3 Chrome extension runtime API when running inside a Chromium extension. */
export function getChromeApi(): ChromeExtensionApi | undefined {
  return globalThis.chrome;
}
