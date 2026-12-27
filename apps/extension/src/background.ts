import { getChromeApi, type ChromeExtensionApi, type ExtensionTab } from "./chrome-api.ts";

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

const runtime = getChromeApi();

if (runtime !== undefined) {
  runtime.action.onClicked.addListener((tab) => {
    void activateSnapshotOnTab(runtime, tab);
  });
}
