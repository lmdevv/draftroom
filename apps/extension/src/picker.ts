import { encodeWebSnapshot, type WebSnapshotDocument, type WebSnapshotMode } from "@draftroom/core";
import { elementLabel, measurePage, typedText } from "@draftroom/page-snapshot";
import { Effect, Match } from "effect";
import { pickerStyles } from "./picker-style.ts";
import {
  elementAt,
  innerElement,
  isPickable,
  outerElement,
  screenBox,
  siblingOf,
} from "./targets.ts";

/** Active picker session controller returned by {@link startPicker}. */
export type PickerSession = {
  readonly stop: () => void;
  /** Whether a person can see the picker. A page can remove or hide it. */
  readonly isShown: () => boolean;
};

/**
 * Puts a snapshot on the clipboard outside the page. `isWaiting` turns false when the person
 * cancels, and nothing may be written from then on.
 */
export type WriteSnapshot = (text: string, isWaiting: () => boolean) => Promise<boolean>;

/**
 * Longest time in milliseconds from the click to the clipboard. After that a person has gone on, and
 * a copy would replace something else. A page can hold the picker up for as long as it likes.
 */
const longestCopy = 10_000;

/** Time for reading the page, which leaves some for pictures and for writing. */
const longestReading = 6_000;

/** How long the message after a copy stays. It can have three sentences. */
const messageTime = 12_000;

const htmlNamespace = "http://www.w3.org/1999/xhtml";

/** A page can name an element `createElement`, which hides the method of its document. */
function create(doc: Document, tag: string, className: string, text = ""): HTMLElement {
  const element = Document.prototype.createElementNS.call(doc, htmlNamespace, tag);

  if (!(element instanceof HTMLElement)) throw new Error("No HTML elements on this page.");
  element.className = className;
  element.textContent = text;

  return element;
}

/** Everything outside an open modal dialog ignores the mouse, so the picker has to stand in it. */
function topElement(doc: Document): Element {
  const modal = Array.from(Document.prototype.querySelectorAll.call(doc, "dialog:modal")).at(-1);

  return modal ?? doc.documentElement;
}

/** Add an interface that the page can neither read nor restyle. */
function mount(doc: Document, ...content: readonly HTMLElement[]): HTMLElement {
  const host = create(doc, "div", "");
  host.setAttribute("data-draftroom-snapshot", "");
  host.setAttribute("popover", "manual");

  host.style.cssText =
    "all: initial !important; position: fixed !important; inset: 0 !important; width: 100% !important; " +
    "height: 100% !important; background: none !important; pointer-events: none !important; " +
    "z-index: 2147483647 !important";
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.append(create(doc, "style", "", pickerStyles), ...content);
  topElement(doc).append(host);
  host.showPopover();

  return host;
}

const hold = (event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

const isOver = (button: HTMLElement, { clientX, clientY }: MouseEvent) => {
  const { left, right, top, bottom } = button.getBoundingClientRect();

  return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
};

let toast: HTMLElement | undefined;

function showToast(doc: Document, title: string, note: string, failed = false): void {
  toast?.remove();
  const box = create(doc, "div", failed ? "toast error" : "toast");
  box.setAttribute("role", "status");
  box.append(create(doc, "p", "title", title));

  if (note !== "") box.append(create(doc, "p", "note", note));
  const host = mount(doc, box);
  toast = host;
  setTimeout(() => host.remove(), messageTime);
}

/** No tool can find every form in which a page shows a typed text, so the message does not say so. */
const typingNote =
  "Text in fields was not copied, but the copy can show how long it is. If the page shows your " +
  "text anywhere else, it may be copied. Check a copy of a private page before you share it.";

/** What the person should know about a snapshot before pasting it. */
function noteFor({ copied, omissions }: WebSnapshotDocument): string {
  const losses = omissions.filter((label) => label !== typedText);

  const parts = [
    ...(copied === undefined
      ? []
      : [
          "Copied the first " +
            String(copied.elements) +
            " of " +
            String(copied.total) +
            " elements. Pick a smaller part to get the rest.",
        ]),
    ...(losses.length === 0 ? [] : ["Not copied: " + losses.join(", ") + "."]),
    ...(losses.length === omissions.length ? [] : [typingNote]),
  ];

  return parts.length === 0 ? "Paste it in Draftroom to get editable layers." : parts.join(" ");
}

/**
 * Start picking on a page. Hover highlights an element, the arrow keys move to its parent, child and
 * neighbors, a click or Enter copies it, and Escape ends without a copy. Only events from the
 * person count, because a page can send events of its own.
 */
export function startPicker(
  doc: Document,
  win: Window,
  write: WriteSnapshot,
  onFinished?: () => void,
): PickerSession {
  toast?.remove();
  const cover = create(doc, "div", "cover");
  cover.tabIndex = -1;
  const highlight = create(doc, "div", "highlight");
  const badge = create(doc, "div", "badge");
  const badgeName = create(doc, "span", "");
  const badgeSize = create(doc, "span", "size");
  badge.append(badgeName, badgeSize);
  const toolbar = create(doc, "div", "toolbar");

  const hint = create(
    doc,
    "span",
    "hint",
    "Click to copy · Arrow keys change the element · Esc ends",
  );

  const visible = create(doc, "button", "", "Visible area");
  const page = create(doc, "button", "primary", "Full page");
  const cancel = create(doc, "button", "", "Cancel");
  toolbar.append(create(doc, "span", "brand", "Draftroom Snapshot"), hint, visible, page, cancel);
  const layer = create(doc, "div", "layer");
  layer.append(cover, highlight, badge, toolbar);
  const host = mount(doc, layer);
  const controller = new AbortController();
  let target: Element | undefined;
  /** The arrow keys chose the target, so a click keeps it until the mouse moves. */
  let walked = false;
  let trail: Element[] = [];
  let state: "picking" | "copying" | "ended" = "picking";
  /** When the person asked for the copy, on the clock of the events. */
  let asked = 0;
  const focused = doc.activeElement;

  // Keys go to the page inside a frame as long as the frame has the focus.
  if (focused !== null && focused.localName === "iframe") cover.focus({ preventScroll: true });

  const isLate = () => performance.now() - asked > longestCopy;
  const isCopying = () => state === "copying";
  const isWaiting = () => isCopying() && !isLate();
  const isShown = () => host.isConnected && host.checkVisibility();

  const draw = () => {
    const shown = target !== undefined;
    highlight.style.display = shown ? "block" : "none";
    badge.style.display = shown ? "flex" : "none";

    if (target === undefined) return;
    const { left, top, width, height } = screenBox(target);
    highlight.style.left = String(left) + "px";
    highlight.style.top = String(top) + "px";
    highlight.style.width = String(Math.max(1, width)) + "px";
    highlight.style.height = String(Math.max(1, height)) + "px";
    badgeName.textContent = elementLabel(target);
    badgeSize.textContent = String(Math.round(width)) + " × " + String(Math.round(height));
    const above = top >= 34 ? top - 30 : Math.min(win.innerHeight - 76, top + height + 6);
    badge.style.left = String(Math.max(8, Math.min(win.innerWidth - 220, left))) + "px";
    badge.style.top = String(Math.max(8, above)) + "px";
  };

  const stop = () => {
    if (state === "ended") return;
    state = "ended";
    controller.abort();
    host.remove();

    if (focused instanceof HTMLElement && focused.localName === "iframe")
      focused.focus({ preventScroll: true });
    onFinished?.();
  };

  /** Whether the page took the picker away. Its clicks and keys belong to the page again then. */
  const isGone = () => {
    if (isShown()) return false;
    stop();

    return true;
  };

  const fail = (title: string, note: string) => {
    stop();
    showToast(doc, title, note, true);
  };

  const copy = async ({ timeStamp }: Event, mode: WebSnapshotMode, element?: Element) => {
    if (state !== "picking") return;
    state = "copying";
    asked = timeStamp;
    layer.classList.add("busy");
    hint.textContent = "Copying…";

    // Show the message before the work starts.
    await new Promise((resolve) => setTimeout(resolve, 30));

    try {
      const snapshot = await measurePage(doc, win, {
        source: "live",
        mode,
        ignored: host,
        longest: longestReading,
        ...(element !== undefined && { element }),
      });

      if (snapshot === undefined) throw new Error("Nothing to copy.");
      const text = await Effect.runPromise(encodeWebSnapshot(snapshot));

      // The keys and clicks that came while the page was measured are only read now.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const copied = isWaiting() && (await write(text, isWaiting));

      if (!isCopying()) return;

      if (!copied) {
        if (isLate()) fail("Nothing copied", "The page took too long to answer. Try again.");
        else fail("Could not write to the clipboard", "Reload the page and try again.");

        return;
      }

      stop();

      const name =
        mode === "page"
          ? "the page"
          : mode === "viewport" || element === undefined
            ? "the visible area"
            : elementLabel(element);

      showToast(doc, "Copied " + name + " for Draftroom", noteFor(snapshot));
    } catch {
      if (isCopying()) fail("Could not copy this part", "Pick a smaller part of the page.");
    }
  };

  const isOurs = (event: Event) => event.composedPath()[0] === host;

  const aim = (event: MouseEvent) => elementAt(doc, event.clientX, event.clientY, host);

  const walk = (next: Element | undefined) => {
    if (next === undefined) return;
    target = next;
    walked = true;
    draw();
  };

  const pressKey = (event: KeyboardEvent) =>
    Match.value(event.key).pipe(
      Match.when("Enter", () => {
        if (event.metaKey || event.ctrlKey) void copy(event, "page");
        else if (target !== undefined) void copy(event, "element", target);
      }),
      Match.when("ArrowUp", () => {
        const outer = target === undefined ? undefined : outerElement(target);

        if (outer !== undefined && target !== undefined) trail.push(target);
        walk(outer);
      }),
      Match.when("ArrowDown", () =>
        walk(trail.pop() ?? (target === undefined ? undefined : innerElement(target))),
      ),
      Match.whenOr("ArrowLeft", "ArrowRight", (arrow) => {
        const next =
          target === undefined ? undefined : siblingOf(target, arrow === "ArrowLeft" ? -1 : 1);

        if (next !== undefined) trail = [];
        walk(next);
      }),
      Match.orElse(() => undefined),
    );

  const keys = new Set(["Escape", "Enter", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
  const options = { capture: true, signal: controller.signal } as const;

  const onPage = (names: readonly string[], listener: (event: Event) => void) => {
    for (const name of names)
      win.addEventListener(
        name,
        (event) => {
          if (!isGone()) listener(event);
        },
        options,
      );
  };

  // The page gets neither the click nor the parts that come before and after it.
  onPage(
    [
      "pointerdown",
      "pointerup",
      "pointercancel",
      "mousedown",
      "mouseup",
      "dblclick",
      "auxclick",
      "contextmenu",
      "touchstart",
      "touchend",
      "dragstart",
    ],
    (event) => {
      if (event.isTrusted) hold(event);
    },
  );

  win.addEventListener(
    "mousemove",
    (event) => {
      if (!event.isTrusted || isGone() || state !== "picking") return;
      const hit = isOver(toolbar, event) ? undefined : aim(event);

      if (hit === undefined || hit === target) return;
      target = hit;
      walked = false;
      trail = [];
      draw();
    },
    options,
  );

  win.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || isGone()) return;
      const ours = isOurs(event);
      hold(event);

      // Something of the page may lie over the picker, and a click on it says nothing.
      if (!ours || state !== "picking") return;

      if (isOver(visible, event)) void copy(event, "viewport");
      else if (isOver(page, event)) void copy(event, "page");
      else if (isOver(cancel, event)) stop();
      else if (!isOver(toolbar, event)) {
        const picked = walked && target?.isConnected === true ? target : aim(event);

        if (picked !== undefined && isPickable(picked)) void copy(event, "element", picked);
      }
    },
    options,
  );

  win.addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted || !keys.has(event.key) || isGone()) return;
      hold(event);

      if (event.key === "Escape") stop();

      if (state === "picking") pressKey(event);
    },
    options,
  );

  onPage(["keyup", "keypress"], (event) => {
    if (event instanceof KeyboardEvent && event.isTrusted && keys.has(event.key)) hold(event);
  });

  onPage(["scroll", "resize"], draw);
  win.addEventListener("pagehide", stop, options);

  // The page may take away the picker with everything around it.
  const observer = new MutationObserver(() => {
    if (!host.isConnected) stop();
  });

  observer.observe(doc, { childList: true, subtree: true });
  controller.signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  target = innerElement(doc.body) ?? doc.body;
  draw();

  return { stop, isShown };
}
