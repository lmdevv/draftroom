/** @satisfies {Record<typeof import("@draftroom/editor/desktop-protocol").DesktopCommand.Type, string>} */
const commands = {
  New: "New",
  Open: "Open…",
  Save: "Save",
  "Save As": "Save As…",
  Undo: "Undo",
  Redo: "Redo",
  "Zoom In": "Zoom In",
  "Zoom Out": "Zoom Out",
  "Zoom Reset": "Actual Size",
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const [id, title] of Object.entries(commands)) {
      chrome.contextMenus.create({
        id,
        title,
        contexts: ["all"],
        documentUrlPatterns: ["http://127.0.0.1/*"],
      });
    }
  });
});

// activeTab grants access only after a menu click. The extension never handles file paths or tokens.
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const tabId = tab?.id;
  const command = String(info.menuItemId);

  if (tabId === undefined || !Object.hasOwn(commands, command)) return;
  void chrome.scripting.executeScript({
    target: { tabId },
    args: [command],
    func: (name) => document.dispatchEvent(new CustomEvent("draftroom-command", { detail: name })),
  });
});
