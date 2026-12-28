import { maxWebSnapshotBytes, webSnapshotClipboardMarker } from "@draftroom/core";
import {
  getChromeApi,
  type ChromeExtensionApi,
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
): boolean {
  return (
    message.kind === "copy" &&
    sender.id === extensionId &&
    sender.tab !== undefined &&
    message.text.length <= maxWebSnapshotBytes &&
    message.text.startsWith(webSnapshotClipboardMarker)
  );
}

/** Write a snapshot to the clipboard in a page of the extension that only exists for this moment. */
export async function copySnapshot(api: ChromeExtensionApi, text: string): Promise<boolean> {
  // A worker that was stopped halfway can leave its page behind.
  await api.offscreen.closeDocument().catch(() => undefined);

  try {
    await api.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["CLIPBOARD"],
      justification: "Copy the picked part of the page without the page seeing it.",
    });
    const answer = await api.runtime.sendMessage({ kind: "write", text });

    return answer?.copied === true;
  } catch {
    return false;
  } finally {
    await api.offscreen.closeDocument().catch(() => undefined);
  }
}

const api = getChromeApi();

if (api !== undefined) {
  let last: Promise<boolean> = Promise.resolve(true);

  api.action.onClicked.addListener((tab) => {
    void activateSnapshotOnTab(api, tab);
  });

  api.runtime.onMessage.addListener((message, sender, answer) => {
    if (!isCopyRequest(message, sender, api.runtime.id)) return false;

    // Two tabs could copy at the same time, but there is only one page to write from.
    last = last.then(() => copySnapshot(api, message.text));
    void last.then((copied) => answer({ copied }));

    return true;
  });
}
