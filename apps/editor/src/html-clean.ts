import { inline, isCloneTag, isImportTag, isInstanceTag, isSlotTag } from "./html-tags.ts";

/** Elements that only describe the page. Nothing is lost without them. */
const silentTags = new Set(["STYLE", "TITLE", "META", "LINK", "BASE", "HEAD", "WBR", "TEMPLATE"]);

/** Elements that run, load or draw something. A browser does not show their content as text. */
const unsupportedTags = new Set([
  "APPLET",
  "AUDIO",
  "CANVAS",
  "DATALIST",
  "EMBED",
  "FRAME",
  "FRAMESET",
  "IFRAME",
  "MAP",
  "MATH",
  "NOSCRIPT",
  "OBJECT",
  "PORTAL",
  "RP",
  "SCRIPT",
  "VIDEO",
]);

/** Whether an element stays out of the document together with everything in it. */
export const isLeftOut = (tag: string): boolean => silentTags.has(tag) || unsupportedTags.has(tag);

const replaced = new Set(["BUTTON", "IMG", "INPUT", "METER", "PROGRESS", "SELECT", "TEXTAREA"]);

/** Old elements that only stand for a style. */
const oldTags: ReadonlyMap<string, readonly (readonly [string, string])[]> = new Map([
  ["BIG", [["font-size", "larger"]]],
  ["CENTER", [["text-align", "center"]]],
  ["STRIKE", [["text-decoration-line", "line-through"]]],
  ["TT", [["font-family", "monospace"]]],
]);

const blockTags = new Set(["CENTER", "DIALOG", "HGROUP", "SEARCH"]);

const oldSizes = ["10px", "13px", "16px", "18px", "24px", "32px", "48px"] as const;

const passwordDots = "••••••••";

/** Whether an element takes part in the lines around it. */
export function isInlineLevel(element: Element): boolean {
  if (element instanceof SVGSVGElement)
    return element.style.display === "" || element.style.display.startsWith("inline");

  if (!(element instanceof HTMLElement)) return false;
  const { display } = element.style;

  if (display !== "") return display.startsWith("inline") || display === "contents";

  return inline.has(element.tagName) || replaced.has(element.tagName);
}

/** Whether an element leaves the flow, so that the text around it does not notice it. */
export function isLifted({ style }: HTMLElement | SVGElement): boolean {
  return style.position === "absolute" || style.position === "fixed";
}

/** Whether an element draws nothing, so that the text around it does not notice it. */
export const isUnseen = (element: Element): boolean =>
  element.hasAttribute("hidden") ||
  (element instanceof HTMLElement && element.style.display === "none");

/** Whether a node stands in the lines of its parent or draws nothing between them. */
export const flowsInLines = (node: Node): boolean =>
  node instanceof Text || (node instanceof Element && (isInlineLevel(node) || isUnseen(node)));

const secretName =
  /passw|passcode|passphrase|\bpwd\b|secret|one-time-code|\botp\b|\bcvc\b|\bcvv\b|cc-csc/i;

/** Whether a field holds a secret, also while a button of the page shows it as plain text. */
function isSecret(field: HTMLInputElement): boolean {
  const type = (field.getAttribute("type") ?? "").toLowerCase();

  if (type === "password") return true;

  return (
    ["", "number", "tel", "text"].includes(type) &&
    ["autocomplete", "name", "id"].some((name) => secretName.test(field.getAttribute(name) ?? ""))
  );
}

/**
 * Show a password field without its password. The number of dots never follows its length. A field
 * with a hint shows the hint, and an empty field stays empty.
 */
export function maskPasswords(root: ParentNode): void {
  for (const field of root.querySelectorAll("input")) {
    if (!isSecret(field)) continue;
    field.setAttribute("type", "text");

    const empty = (field.getAttribute("value") ?? "") === "";
    const hinted = (field.getAttribute("placeholder") ?? "").trim() !== "";

    if (empty || hinted) field.removeAttribute("value");
    else field.setAttribute("value", passwordDots);
  }
}

/** JSX writes the content of a text area and the choice of a list as a value. */
function applyValues(root: ParentNode): void {
  for (const area of root.querySelectorAll("textarea[value]"))
    area.textContent = area.getAttribute("value");

  for (const list of root.querySelectorAll("select[value]")) {
    const value = list.getAttribute("value");

    const chosen = Array.from(list.querySelectorAll("option")).find(
      (option) => (option.getAttribute("value") ?? option.textContent.trim()) === value,
    );

    chosen?.setAttribute("selected", "");
  }
}

/** A page shows these after a click. Until then they are there, but nobody sees them. */
function hideClosed(root: DocumentFragment): void {
  for (const element of root.querySelectorAll("dialog:not([open]),[popover]"))
    if (element.parentNode !== root || root.childElementCount > 1)
      element.toggleAttribute("hidden", true);
}

function rename(element: HTMLElement, tag: "div" | "span"): HTMLElement {
  const next = element.ownerDocument.createElement(tag);

  for (const { name, value } of element.attributes)
    if (/^[a-z][a-z0-9-]*$/.test(name) && !name.startsWith("on")) next.setAttribute(name, value);

  for (const [property, value] of oldTags.get(element.tagName) ?? [])
    if (next.style.getPropertyValue(property) === "") next.style.setProperty(property, value);

  if (element.tagName === "FONT") {
    const color = element.getAttribute("color");
    const face = element.getAttribute("face");
    const size = oldSizes[Number(element.getAttribute("size")) - 1];

    if (color !== null && next.style.color === "") next.style.color = color;

    if (face !== null && next.style.fontFamily === "") next.style.fontFamily = face;

    if (size !== undefined && next.style.fontSize === "") next.style.fontSize = size;
  }

  next.append(...element.childNodes);
  element.replaceWith(next);

  return next;
}

const isReference = (tag: string) => isCloneTag(tag) || isInstanceTag(tag) || isSlotTag(tag);

/**
 * Leave only elements that can become layers. An unknown element is a box around its content, as in
 * a browser, so its words stay. An inline element around a block becomes a block itself.
 *
 * @returns Whether something visible was left out.
 */
export function cleanMarkup(root: DocumentFragment, code: boolean): boolean {
  let skipped = false;
  maskPasswords(root);
  hideClosed(root);

  if (code) applyValues(root);

  for (const element of Array.from(root.querySelectorAll("*"))) {
    if (!root.contains(element) || element instanceof SVGElement) continue;
    const tag = element.tagName;

    // A browser never draws a hidden field, so its value stays out without a message.
    const hiddenField = element instanceof HTMLInputElement && element.type === "hidden";

    // The browser draws a shadow root, but parsed markup only has its template.
    if (tag === "TEMPLATE" && element.matches("[shadowrootmode],[shadowroot]")) skipped = true;

    if (hiddenField || silentTags.has(tag)) {
      element.remove();
      continue;
    }

    if (unsupportedTags.has(tag) || !(element instanceof HTMLElement)) {
      skipped = true;
      element.remove();
      continue;
    }

    if (isImportTag(tag)) continue;

    // An icon element without content is drawn by its page, so nothing of it can be shown.
    if (element.childNodes.length === 0 && element.style.length === 0) {
      if (tag.includes("-")) skipped = true;
      element.remove();
      continue;
    }

    rename(element, blockTags.has(tag) ? "div" : "span");
  }

  const comments = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const found: Node[] = [];

  while (comments.nextNode() !== null) found.push(comments.currentNode);

  for (const comment of found) comment.parentNode?.removeChild(comment);
  root.normalize();

  // The importer reads these from the element itself. An outer element comes before an inner one.
  for (const element of root.querySelectorAll<HTMLElement>(code ? '[dir="rtl"]' : "*")) {
    if (!(element instanceof HTMLElement)) continue;
    const { parentElement: parent, style } = element;
    const direction = style.direction || (element.getAttribute("dir") ?? "").toLowerCase();

    if (direction === "rtl") {
      style.direction = "rtl";

      if (["", "start"].includes(style.textAlign)) style.textAlign = "right";
    }

    if (code) continue;
    const written = parent?.style.whiteSpace ?? "";
    const kept = written === "" && parent?.tagName === "PRE" ? "pre" : written;

    if (kept.startsWith("pre") && style.whiteSpace === "" && !isInlineLevel(element))
      style.whiteSpace = kept;
  }

  if (code) return skipped;

  // From the inside out, so a block makes blocks of all the inline elements around it.
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("*")).toReversed()) {
    const { parentElement: parent } = element;

    if (parent === null || element instanceof SVGElement || isInlineLevel(element)) continue;

    if (isLifted(element) || isReference(element.tagName) || isReference(parent.tagName)) continue;

    if (inline.has(parent.tagName) && ["", "inline"].includes(parent.style.display))
      parent.style.display = "block";
  }

  return skipped;
}
