/** Height in CSS pixels reserved for the native-feeling top tab strip. */
export const TAB_BAR_HEIGHT = 38;

/** Minimal accessible tab strip document served from the loopback host under strict CSP. */
export const shellHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Draftroom</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #eceef2;
      --border: #d5d9e2;
      --tab-bg: transparent;
      --tab-hover: #e1e5ed;
      --tab-active: #ffffff;
      --fg: #2b303a;
      --muted: #677082;
      --accent: #2563eb;
      --drop: #2563eb;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #1c1e24;
        --border: #2e323c;
        --tab-bg: transparent;
        --tab-hover: #262933;
        --tab-active: #2c303b;
        --fg: #e7eaf0;
        --muted: #98a2b3;
        --accent: #60a5fa;
        --drop: #60a5fa;
      }
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12px;
      background: var(--bg);
      color: var(--fg);
      user-select: none;
    }
    .tabbar {
      display: flex;
      align-items: stretch;
      height: ${String(TAB_BAR_HEIGHT)}px;
      padding: 5px 8px 0;
      gap: 4px;
      border-bottom: 1px solid var(--border);
      background: var(--bg);
      overflow-x: auto;
      scrollbar-width: none;
    }
    .tabbar::-webkit-scrollbar { display: none; }
    .tabs {
      display: flex;
      align-items: stretch;
      gap: 4px;
      min-width: 0;
      flex: 1 1 auto;
    }
    .tab {
      position: relative;
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 96px;
      max-width: 220px;
      padding: 0 8px 0 10px;
      border: 1px solid transparent;
      border-bottom: 0;
      border-radius: 7px 7px 0 0;
      background: var(--tab-bg);
      color: var(--muted);
      cursor: default;
      flex: 0 1 180px;
    }
    .tab:hover { background: var(--tab-hover); color: var(--fg); }
    .tab[aria-selected="true"] {
      background: var(--tab-active);
      border-color: var(--border);
      color: var(--fg);
      font-weight: 500;
    }
    .tab.drag-over {
      box-shadow: inset 2px 0 0 0 var(--drop);
    }
    .tab-dirty {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--accent);
      flex: 0 0 auto;
    }
    .tab-title {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tab-rename {
      flex: 1 1 auto;
      min-width: 48px;
      height: 22px;
      padding: 0 4px;
      border: 1px solid var(--accent);
      border-radius: 4px;
      background: var(--tab-active);
      color: var(--fg);
      font: inherit;
      outline: none;
    }
    .tab-close, .tab-new {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      padding: 0;
    }
    .tab-close {
      width: 18px;
      height: 18px;
      font-size: 14px;
      line-height: 1;
      flex: 0 0 auto;
    }
    .tab-close:hover, .tab-new:hover {
      background: var(--tab-hover);
      color: var(--fg);
    }
    .tab-new {
      width: 26px;
      height: 26px;
      align-self: center;
      margin-bottom: 4px;
      font-size: 16px;
      line-height: 1;
      flex: 0 0 auto;
    }
  </style>
</head>
<body>
  <div class="tabbar" role="navigation" aria-label="Window tabs">
    <div id="tabs" class="tabs" role="tablist" aria-label="Open documents"></div>
    <button id="new-tab" class="tab-new" type="button" aria-label="New tab" title="New Tab">+</button>
  </div>
  <script src="/shell.js"></script>
</body>
</html>`;

/** External same-origin script driving the tab strip over the sandboxed preload bridge. */
export const shellScript = `(() => {
  const api = window.draftroomShell;
  if (!api) return;
  const list = document.getElementById("tabs");
  const newButton = document.getElementById("new-tab");
  if (!list || !newButton) return;

  let releasing;
  let currentTabs = [];
  let renamingTabId = null;
  let draggedTabId = null;
  // Replacing the pressed tab would cancel its drag, so changes wait until the pointer lets go.
  let pressed = false;
  let stale = false;
  let drawn = "";

  function content() {
    return JSON.stringify([currentTabs, renamingTabId]);
  }

  // A tab that loads reports the same state again. Rebuilding for it would replace a tab that is
  // about to be pressed, or that has the keyboard focus.
  function refresh() {
    if (pressed) stale = true;
    else if (content() !== drawn) render();
  }

  function release() {
    pressed = false;
    if (!stale) return;
    stale = false;
    refresh();
  }

  list.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    // The end of the click before, still waiting on a busy page, must not end this press too.
    clearTimeout(releasing);
    pressed = true;
  });
  // The click that follows still needs the old tab.
  window.addEventListener("pointerup", () => {
    clearTimeout(releasing);
    releasing = setTimeout(release);
  });
  window.addEventListener("pointercancel", () => {
    // Starting a drag cancels the pointer. That drag ends with its own event.
    if (!draggedTabId) release();
  });
  // The window can miss a release, for example when it loses focus.
  window.addEventListener("pointermove", (event) => {
    if (!pressed || event.buttons !== 0) return;
    draggedTabId = null;
    release();
  });
  window.addEventListener("dragend", () => {
    draggedTabId = null;
    release();
  });

  function commitRename(tabId, rawValue) {
    const trimmed = rawValue.trim();
    renamingTabId = null;
    if (trimmed.length > 0) {
      api.sendAction({ _tag: "RenameTab", tabId, name: trimmed });
    }
    refresh();
  }

  function render() {
    drawn = content();
    list.textContent = "";
    currentTabs.forEach((tab) => {
      const item = document.createElement("div");
      item.className = "tab";
      item.setAttribute("role", "tab");
      item.setAttribute("aria-selected", tab.active ? "true" : "false");
      item.setAttribute("tabindex", tab.active ? "0" : "-1");
      item.dataset.tabId = tab.id;
      item.dataset.dirty = tab.dirty ? "true" : "false";
      item.title = tab.path || tab.title;
      item.draggable = renamingTabId !== tab.id;

      item.addEventListener("click", (event) => {
        if (event.target instanceof HTMLElement && event.target.closest(".tab-close, .tab-rename")) {
          return;
        }
        api.sendAction({ _tag: "SelectTab", tabId: tab.id });
      });

      item.addEventListener("dblclick", (event) => {
        if (event.target instanceof HTMLElement && event.target.closest(".tab-close")) return;
        renamingTabId = tab.id;
        render();
      });

      item.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        api.sendAction({ _tag: "ContextMenu", tabId: tab.id });
      });

      item.addEventListener("dragstart", (event) => {
        draggedTabId = tab.id;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", tab.id);
        }
      });

      item.addEventListener("dragover", (event) => {
        if (!draggedTabId || draggedTabId === tab.id) return;
        event.preventDefault();
        item.classList.add("drag-over");
      });

      item.addEventListener("dragleave", () => {
        item.classList.remove("drag-over");
      });

      item.addEventListener("drop", (event) => {
        event.preventDefault();
        item.classList.remove("drag-over");
        const sourceId = draggedTabId || (event.dataTransfer ? event.dataTransfer.getData("text/plain") : "");
        draggedTabId = null;
        if (sourceId && sourceId !== tab.id) {
          const targetIndex = currentTabs.findIndex((item) => item.id === tab.id);
          if (targetIndex >= 0) api.sendAction({ _tag: "ReorderTab", tabId: sourceId, targetIndex });
        }
      });

      if (tab.dirty) {
        const dot = document.createElement("span");
        dot.className = "tab-dirty";
        dot.setAttribute("aria-label", "Unsaved changes");
        item.appendChild(dot);
      }

      if (renamingTabId === tab.id) {
        const input = document.createElement("input");
        input.className = "tab-rename";
        input.type = "text";
        input.value = tab.title;
        input.setAttribute("aria-label", "Rename tab");
        let finished = false;
        const finish = (apply) => {
          if (finished) return;
          finished = true;
          if (apply) commitRename(tab.id, input.value);
          else {
            renamingTabId = null;
            render();
          }
        };
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            finish(true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            finish(false);
          }
        });
        input.addEventListener("blur", () => finish(true));
        item.appendChild(input);
        queueMicrotask(() => {
          input.focus();
          input.select();
        });
      } else {
        const label = document.createElement("span");
        label.className = "tab-title";
        label.textContent = tab.title || "Untitled";
        item.appendChild(label);
      }

      const close = document.createElement("button");
      close.className = "tab-close";
      close.type = "button";
      close.textContent = "×";
      close.setAttribute("aria-label", "Close " + (tab.title || "Untitled"));
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        api.sendAction({ _tag: "CloseTab", tabId: tab.id });
      });
      item.appendChild(close);
      list.appendChild(item);
    });
  }

  newButton.addEventListener("click", () => {
    api.sendAction({ _tag: "NewTab" });
  });

  api.onState((state) => {
    currentTabs = state.tabs;
    if (renamingTabId && !currentTabs.some((item) => item.id === renamingTabId)) {
      renamingTabId = null;
    }
    if (renamingTabId && list.querySelector(".tab-rename") !== null) {
      return;
    }
    refresh();
  });

  api.onStartRename((tabId) => {
    renamingTabId = tabId;
    render();
  });

  window.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement) return;
    const isMac = api.platform === "darwin";
    const primary = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const key = event.key.toLowerCase();

    if (event.ctrlKey && !event.metaKey && !event.altKey && (key === "tab" || event.code === "Tab")) {
      event.preventDefault();
      api.sendShortcut(event.shiftKey ? "previous-tab" : "next-tab");
      return;
    }

    if (primary && event.altKey && !event.shiftKey) {
      if (event.code === "ArrowRight") {
        event.preventDefault();
        api.sendShortcut("next-tab");
      } else if (event.code === "ArrowLeft") {
        event.preventDefault();
        api.sendShortcut("previous-tab");
      }
      return;
    }

    if (!primary || event.altKey) return;

    if (event.shiftKey) {
      if (event.code === "KeyT") { event.preventDefault(); api.sendShortcut("reopen-closed-tab"); }
      else if (event.code === "KeyN") { event.preventDefault(); api.sendShortcut("new-window"); }
      else if (event.code === "KeyW") { event.preventDefault(); api.sendShortcut("close-window"); }
      else if (event.code === "KeyD") { event.preventDefault(); api.sendShortcut("dashboard"); }
      else if (event.code === "KeyR") { event.preventDefault(); api.sendShortcut("force-reload"); }
      return;
    }

    if (event.code === "KeyT") { event.preventDefault(); api.sendShortcut("new-tab"); }
    else if (event.code === "KeyW") { event.preventDefault(); api.sendShortcut("close-tab"); }
    else if (event.code === "KeyN") { event.preventDefault(); api.sendShortcut("new-file"); }
    else if (event.code === "KeyL") { event.preventDefault(); api.sendShortcut("copy-link"); }
    else if (event.code === "KeyR") { event.preventDefault(); api.sendShortcut("reload"); }
    else if (/^Digit[1-9]$/.test(event.code)) {
      event.preventDefault();
      api.sendShortcut("tab-" + event.code.slice(5));
    }
  });

  api.sendAction({ _tag: "Ready" });
})();`;
