import {
  captureElement,
  captureFullPage,
  captureViewport,
  elementLabel,
  snapshotUiAttribute,
  type CaptureResult,
} from "./capture.ts";

/** Active picker session controller returned by {@link startPicker}. */
export type PickerSession = {
  readonly stop: () => void;
};

const pickerStyles = `
  :host {
    all: initial;
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    pointer-events: none;
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  .highlight {
    position: fixed;
    box-sizing: border-box;
    border: 2px solid #4f46e5;
    background: rgba(79, 70, 229, 0.1);
    border-radius: 3px;
    pointer-events: none;
    transition: left 40ms ease-out, top 40ms ease-out, width 40ms ease-out, height 40ms ease-out;
  }
  .badge {
    position: fixed;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 6px;
    background: #0f172a;
    color: #f8fafc;
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    box-shadow: 0 6px 18px rgba(15, 23, 42, 0.28);
    pointer-events: none;
    white-space: nowrap;
    max-width: 360px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .badge-size {
    color: #a5b4fc;
    font-variant-numeric: tabular-nums;
  }
  .toolbar {
    position: fixed;
    left: 50%;
    bottom: 18px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.94);
    color: #f8fafc;
    font-size: 12px;
    line-height: 16px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.36);
    border: 1px solid rgba(148, 163, 184, 0.24);
    pointer-events: auto;
    user-select: none;
  }
  .brand {
    font-weight: 600;
    color: #c7d2fe;
    padding-right: 4px;
  }
  .hint {
    color: #94a3b8;
    font-size: 11px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  button {
    all: unset;
    cursor: pointer;
    padding: 5px 9px;
    border-radius: 7px;
    background: rgba(255, 255, 255, 0.1);
    color: #f8fafc;
    font-size: 12px;
    font-weight: 500;
  }
  button:hover {
    background: rgba(129, 140, 248, 0.35);
  }
  button.primary {
    background: #4f46e5;
  }
  button.primary:hover {
    background: #6366f1;
  }
  .toast {
    position: fixed;
    right: 20px;
    bottom: 20px;
    max-width: 420px;
    padding: 12px 14px;
    border-radius: 10px;
    background: #0f172a;
    color: #f8fafc;
    font-size: 13px;
    line-height: 18px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.36);
    border: 1px solid rgba(129, 140, 248, 0.35);
    pointer-events: auto;
  }
  .toast-title {
    font-weight: 600;
    margin: 0 0 2px;
  }
  .toast-note {
    margin: 4px 0 0;
    color: #cbd5e1;
    font-size: 12px;
  }
  .toast-error {
    border-color: rgba(248, 113, 113, 0.5);
  }
`;

function isVisibleElement(el: Element, win: Window): boolean {
  if (el.hasAttribute(snapshotUiAttribute)) return false;
  const tag = el.tagName.toUpperCase();

  if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "HEAD") return false;
  const rect = el.getBoundingClientRect();

  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = win.getComputedStyle(el);

  return style.display !== "none" && style.visibility !== "hidden";
}

function firstVisibleChild(el: Element, win: Window): Element | undefined {
  for (const child of Array.from(el.children)) {
    if (isVisibleElement(child, win)) return child;
  }

  return undefined;
}

function adjacentVisibleSibling(el: Element, direction: -1 | 1, win: Window): Element | undefined {
  let cursor = direction < 0 ? el.previousElementSibling : el.nextElementSibling;

  while (cursor !== null) {
    if (isVisibleElement(cursor, win)) return cursor;
    cursor = direction < 0 ? cursor.previousElementSibling : cursor.nextElementSibling;
  }

  return undefined;
}

async function copyTextToClipboard(text: string, doc: Document, win: Window): Promise<boolean> {
  try {
    await win.navigator.clipboard.writeText(text);

    return true;
  } catch {
    // Fall back to execCommand when clipboard API requires a secure context or is denied.
  }

  const textarea = doc.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute(snapshotUiAttribute, "true");
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  doc.body.append(textarea);
  textarea.select();

  try {
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

function showToast(doc: Document, title: string, note: string | undefined, isError: boolean): void {
  const existing = doc.querySelector("[" + snapshotUiAttribute + '="toast"]');
  existing?.remove();

  const host = doc.createElement("div");
  host.setAttribute(snapshotUiAttribute, "toast");
  const shadow = host.attachShadow({ mode: "open" });

  const styleEl = doc.createElement("style");
  styleEl.textContent = pickerStyles;

  const toast = doc.createElement("div");
  toast.className = isError ? "toast toast-error" : "toast";
  toast.setAttribute("role", "status");

  const heading = doc.createElement("p");
  heading.className = "toast-title";
  heading.textContent = title;
  toast.append(heading);

  if (note !== undefined && note !== "") {
    const body = doc.createElement("p");
    body.className = "toast-note";
    body.textContent = note;
    toast.append(body);
  }

  shadow.append(styleEl, toast);
  doc.documentElement.append(host);

  setTimeout(() => {
    host.remove();
  }, 4500);
}

/**
 * Start the interactive on-page Draftroom Snapshot picker inside an isolated Shadow DOM overlay.
 * Hover highlights an element with its name and pixel size, Up/Down walk parent and child,
 * Enter or Click copies the element, Cmd/Ctrl+Enter captures the full page, and Escape exits.
 */
export function startPicker(doc: Document, win: Window, onFinished?: () => void): PickerSession {
  const host = doc.createElement("div");
  host.setAttribute(snapshotUiAttribute, "picker");
  const shadow = host.attachShadow({ mode: "open" });

  const styleEl = doc.createElement("style");
  styleEl.textContent = pickerStyles;

  const highlight = doc.createElement("div");
  highlight.className = "highlight";
  highlight.style.display = "none";

  const badge = doc.createElement("div");
  badge.className = "badge";
  badge.style.display = "none";
  const badgeName = doc.createElement("span");
  const badgeSize = doc.createElement("span");
  badgeSize.className = "badge-size";
  badge.append(badgeName, badgeSize);

  const toolbar = doc.createElement("div");
  toolbar.className = "toolbar";

  const brand = doc.createElement("span");
  brand.className = "brand";
  brand.textContent = "Draftroom Snapshot";

  const hint = doc.createElement("span");
  hint.className = "hint";
  hint.textContent = "Click / Enter capture · ↑↓ parent/child · ⌘↵ full page · Esc cancel";

  const actions = doc.createElement("div");
  actions.className = "actions";

  const visibleBtn = doc.createElement("button");
  visibleBtn.type = "button";
  visibleBtn.textContent = "Visible area";

  const fullPageBtn = doc.createElement("button");
  fullPageBtn.type = "button";
  fullPageBtn.className = "primary";
  fullPageBtn.textContent = "Full page";

  const cancelBtn = doc.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.textContent = "Cancel";

  actions.append(visibleBtn, fullPageBtn, cancelBtn);
  toolbar.append(brand, hint, actions);
  shadow.append(styleEl, highlight, badge, toolbar);
  doc.documentElement.append(host);

  let currentTarget: Element | undefined;
  let childTrail: Element[] = [];
  let active = true;

  function updateOverlay(target: Element | undefined): void {
    currentTarget = target;

    if (target === undefined) {
      highlight.style.display = "none";
      badge.style.display = "none";

      return;
    }

    const rect = target.getBoundingClientRect();
    highlight.style.display = "block";
    highlight.style.left = String(rect.left) + "px";
    highlight.style.top = String(rect.top) + "px";
    highlight.style.width = String(Math.max(1, rect.width)) + "px";
    highlight.style.height = String(Math.max(1, rect.height)) + "px";

    badgeName.textContent = elementLabel(target);
    badgeSize.textContent =
      String(Math.round(rect.width)) + " × " + String(Math.round(rect.height));
    badge.style.display = "inline-flex";

    const badgeTop =
      rect.top >= 34 ? rect.top - 30 : Math.min(win.innerHeight - 76, rect.bottom + 6);

    const badgeLeft = Math.max(8, Math.min(win.innerWidth - 220, rect.left));
    badge.style.left = String(badgeLeft) + "px";
    badge.style.top = String(Math.max(8, badgeTop)) + "px";
  }

  function isFromPickerUi(event: Event): boolean {
    const path = event.composedPath();

    return path.includes(host) || path.includes(toolbar);
  }

  function stop(): void {
    if (!active) return;
    active = false;
    win.removeEventListener("mousemove", handleMouseMove, true);
    win.removeEventListener("pointerdown", handlePointerBlock, true);
    win.removeEventListener("mousedown", handlePointerBlock, true);
    win.removeEventListener("mouseup", handlePointerBlock, true);
    win.removeEventListener("click", handleClick, true);
    win.removeEventListener("keydown", handleKeyDown, true);
    win.removeEventListener("scroll", handleViewportChange, true);
    win.removeEventListener("resize", handleViewportChange, true);
    host.remove();
    onFinished?.();
  }

  async function commitCapture(run: () => CaptureResult): Promise<void> {
    let result: CaptureResult;

    try {
      result = run();
    } catch {
      stop();
      showToast(
        doc,
        "Could not capture snapshot.",
        "The selected content could not be encoded.",
        true,
      );

      return;
    }

    const copied = await copyTextToClipboard(result.encoded, doc, win);
    stop();

    if (!copied) {
      showToast(
        doc,
        "Snapshot captured, but clipboard write was blocked.",
        "Click the page and try again, or allow clipboard access.",
        true,
      );

      return;
    }

    const omissionNote =
      result.omissions.length > 0
        ? "Could not capture: " + result.omissions.join(", ") + "."
        : "Press Cmd+V / Ctrl+V in Draftroom to paste editable layers.";

    showToast(
      doc,
      "Copied " +
        result.label +
        " (" +
        String(result.width) +
        " × " +
        String(result.height) +
        ") for Draftroom",
      omissionNote,
      false,
    );
  }

  function handleMouseMove(event: MouseEvent): void {
    if (!active || isFromPickerUi(event)) return;

    const hit = doc
      .elementsFromPoint(event.clientX, event.clientY)
      .find((el) => isVisibleElement(el, win));

    if (hit !== undefined && hit !== currentTarget) {
      childTrail = [];
      updateOverlay(hit);
    }
  }

  function handlePointerBlock(event: Event): void {
    if (!active || isFromPickerUi(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function handleClick(event: MouseEvent): void {
    if (!active || isFromPickerUi(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const target =
      currentTarget ??
      doc.elementsFromPoint(event.clientX, event.clientY).find((el) => isVisibleElement(el, win));

    if (target !== undefined) void commitCapture(() => captureElement(target));
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (!active) return;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      stop();

      return;
    }

    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      void commitCapture(() => captureFullPage(doc, win));

      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      const target = currentTarget;

      if (target !== undefined) void commitCapture(() => captureElement(target));

      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      if (currentTarget !== undefined && currentTarget.parentElement !== null) {
        const parent = currentTarget.parentElement;

        if (parent !== doc.documentElement) {
          childTrail.push(currentTarget);
          updateOverlay(parent);
        }
      }

      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      if (currentTarget !== undefined) {
        const nextChild = childTrail.pop() ?? firstVisibleChild(currentTarget, win);

        if (nextChild !== undefined) updateOverlay(nextChild);
      }

      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      if (currentTarget !== undefined) {
        const sibling = adjacentVisibleSibling(
          currentTarget,
          event.key === "ArrowLeft" ? -1 : 1,
          win,
        );

        if (sibling !== undefined) {
          childTrail = [];
          updateOverlay(sibling);
        }
      }
    }
  }

  function handleViewportChange(): void {
    if (active && currentTarget !== undefined) updateOverlay(currentTarget);
  }

  visibleBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void commitCapture(() => captureViewport(doc, win));
  });

  fullPageBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void commitCapture(() => captureFullPage(doc, win));
  });

  cancelBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    stop();
  });

  win.addEventListener("mousemove", handleMouseMove, true);
  win.addEventListener("pointerdown", handlePointerBlock, true);
  win.addEventListener("mousedown", handlePointerBlock, true);
  win.addEventListener("mouseup", handlePointerBlock, true);
  win.addEventListener("click", handleClick, true);
  win.addEventListener("keydown", handleKeyDown, true);
  win.addEventListener("scroll", handleViewportChange, true);
  win.addEventListener("resize", handleViewportChange, true);

  // Highlight a sensible initial target if the user immediately presses Arrow keys or Enter.
  const initialTarget = firstVisibleChild(doc.body, win) ?? doc.body;
  updateOverlay(initialTarget);

  return { stop };
}
