import { maxWebSnapshotBytes, webSnapshotClipboardMarker } from "@draftroom/core";
import {
  getChromeApi,
  type ChromeExtensionApi,
  type CopyRequest,
  type ExtensionMessage,
  type ExtensionTab,
  type MessageSender,
} from "./chrome-api.ts";

const restrictedPrefixes = [
  "chrome://",
  "chrome-extension://",
  "edge://",
  "devtools://",
  "about:",
  "view-source:",
  "https://chromewebstore.google.com/",
  "https://chrome.google.com/webstore",
] as const;

/** True when Chromium forbids injecting content scripts into the given tab URL. */
export function isRestrictedTabUrl(url: string | undefined): boolean {
  if (url === undefined || url === "") return false;
  const lower = url.toLowerCase();

  return restrictedPrefixes.some((prefix) => lower.startsWith(prefix));
}

async function flashBadge(api: ChromeExtensionApi, tabId: number, text: string): Promise<void> {
  try {
    await api.action.setBadgeBackgroundColor({ tabId, color: "#dc2626" });
    await api.action.setBadgeText({ tabId, text });

    setTimeout(() => {
      void api.action.setBadgeText({ tabId, text: "" }).catch(() => undefined);
    }, 2500);
  } catch {
    // Ignore badge failures when the tab closes before cleanup.
  }
}

/** Inject or toggle the on-page Draftroom Snapshot picker inside the user-activated tab. */
export async function activateSnapshotOnTab(
  api: ChromeExtensionApi,
  tab: ExtensionTab,
): Promise<boolean> {
  if (tab.id === undefined) return false;

  if (isRestrictedTabUrl(tab.url)) {
    await flashBadge(api, tab.id, "!");

    return false;
  }

  try {
    await api.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });

    return true;
  } catch {
    await flashBadge(api, tab.id, "!");

    return false;
  }
}

/** Whether a message is a snapshot that the picker of this extension made. */
export function isCopyRequest(
  message: ExtensionMessage,
  sender: MessageSender,
  extensionId: string,
): message is CopyRequest {
  return (
    message.kind === "copy" &&
    sender.id === extensionId &&
    sender.tab !== undefined &&
    message.text.length <= maxWebSnapshotBytes &&
    message.text.startsWith(webSnapshotClipboardMarker)
  );
}

/**
 * Ask the page whether its picker still waits. Nobody answers when the tab was closed or went to
 * another page, and the picker says no after Escape.
 */
async function isWanted(
  api: ChromeExtensionApi,
  copy: number,
  { tab, documentId }: MessageSender,
): Promise<boolean> {
  if (tab?.id === undefined) return false;

  try {
    const answer = await api.tabs.sendMessage(
      tab.id,
      { kind: "still", copy },
      documentId === undefined ? {} : { documentId },
    );

    return answer?.wanted === true;
  } catch {
    return false;
  }
}

/**
 * How long the page of the extension stays after it wrote. The browser takes the text a little later
 * than it says so, and drops it when the page is gone by then.
 */
const takingTime = 1_000;

/** How a copy ended. Another one can start when the page of this one is `closed`. */
type SnapshotWrite = { readonly copied: boolean; readonly closed: Promise<void> };

/**
 * Write a snapshot to the clipboard in a page of the extension that only exists for this moment.
 * The page is asked last of all, because everything before takes time in which a person can cancel.
 */
export async function copySnapshot(
  api: ChromeExtensionApi,
  { text, copy }: CopyRequest,
  sender: MessageSender,
): Promise<SnapshotWrite> {
  const close = () => api.offscreen.closeDocument().catch(() => undefined);

  // A worker that was stopped halfway can leave its page behind.
  await close();

  try {
    await api.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["CLIPBOARD"],
      justification: "Copy the picked part of the page without the page seeing it.",
    });

    if (await isWanted(api, copy, sender)) {
      const answer = await api.runtime.sendMessage({ kind: "write", text });

      if (answer?.copied === true)
        return {
          copied: true,
          closed: new Promise((resolve) => setTimeout(resolve, takingTime)).then(close),
        };
    }
  } catch {
    // The page could not be opened, or it did not answer.
  }

  return { copied: false, closed: close() };
}

const api = getChromeApi();

if (api !== undefined) {
  let closed: Promise<void> = Promise.resolve();

  api.action.onClicked.addListener((tab) => {
    void activateSnapshotOnTab(api, tab);
  });

  api.runtime.onMessage.addListener((message, sender, answer) => {
    if (message.kind === "unable" && sender.id === api.runtime.id && sender.tab?.id !== undefined)
      void flashBadge(api, sender.tab.id, "!");

    if (!isCopyRequest(message, sender, api.runtime.id)) return false;

    // Two tabs could copy at the same time, but there is only one page to write from.
    const write = closed.then(() => copySnapshot(api, message, sender));
    closed = write.then((done) => done.closed);
    // The page may be gone, and then nobody waits for the answer.
    void write.then(({ copied }) => answer({ copied })).catch(() => undefined);

    return true;
  });
}
