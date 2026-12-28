import { Predicate } from "effect";
import { svgNamespace } from "./clean-svg.ts";

const elementNode = 1;

const textNode = 3;

const fragmentNode = 11;

let nodeTypeProperty: PropertyDescriptor | undefined;

/**
 * Read from the prototype, not from the node. A form control named `nodeType` or `style` replaces
 * that property of its form, and a page can use this to break or to steer a capture.
 */
function nodeType(node: Node): number {
  nodeTypeProperty ??= Object.getOwnPropertyDescriptor(Node.prototype, "nodeType");
  const value: unknown = nodeTypeProperty?.get?.call(node);

  return Predicate.isNumber(value) ? value : 0;
}

export function isElement(node: Node): node is Element {
  return nodeType(node) === elementNode;
}

export function isText(node: Node): node is Text {
  return nodeType(node) === textNode;
}

/** Forms are the only elements whose own properties a page can replace with markup. */
function isForm(element: Element): boolean {
  return Element.prototype.matches.call(element, "form");
}

export function localName(element: Element): string {
  return isForm(element) ? "form" : element.localName;
}

export function isSvg(element: Element): boolean {
  return !isForm(element) && element.namespaceURI === svgNamespace;
}

export function isHtml(element: Element): element is HTMLElement {
  return isForm(element) || element.namespaceURI === "http://www.w3.org/1999/xhtml";
}

export function attribute(element: Element, name: string): string | undefined {
  const value = Element.prototype.getAttribute.call(element, name)?.trim();

  return value === undefined || value === "" ? undefined : value;
}

export function boxOf(element: Element): DOMRect {
  return Element.prototype.getBoundingClientRect.call(element);
}

/** Boxes of an inline element, one per line. */
export function lineBoxesOf(element: Element): readonly DOMRect[] {
  return Array.from(Element.prototype.getClientRects.call(element));
}

function shadowRootOf(element: Element): ShadowRoot | null {
  return isForm(element) ? null : element.shadowRoot;
}

/** Type guards compare names, because a frame has its own copy of every class. */
export function isImage(element: Element): element is HTMLImageElement {
  return isHtml(element) && localName(element) === "img";
}

export function isInput(element: Element): element is HTMLInputElement {
  return isHtml(element) && localName(element) === "input";
}

export function isTextArea(element: Element): element is HTMLTextAreaElement {
  return isHtml(element) && localName(element) === "textarea";
}

export function isSelect(element: Element): element is HTMLSelectElement {
  return isHtml(element) && localName(element) === "select";
}

function isSlot(element: Element): element is HTMLSlotElement {
  return isHtml(element) && localName(element) === "slot";
}

export function isFrame(element: Element): element is HTMLIFrameElement {
  return isHtml(element) && localName(element) === "iframe";
}

/** Moves through a tree without asking the nodes themselves for their neighbors. */
const walk = (root: Node) => Document.prototype.createTreeWalker.call(document, root);

/** Children as they are drawn, which is through shadow roots and slots. */
export function drawnChildren(node: Node): Node[] {
  let source = node;

  if (isElement(node)) {
    if (isSlot(node)) {
      const assigned = node.assignedNodes({ flatten: true });

      if (assigned.length > 0) return assigned;
    }

    source = shadowRootOf(node) ?? node;
  }

  const walker = walk(source);
  const children: Node[] = [];

  for (let child = walker.firstChild(); child !== null; child = walker.nextSibling())
    children.push(child);

  return children;
}

/** Parent as it is drawn, or nothing at the root of the document. */
export function drawnParent(element: Element): Element | undefined {
  const slot = isForm(element) ? null : element.assignedSlot;

  if (slot !== null) return slot;
  const root = Node.prototype.getRootNode.call(element);
  const walker = walk(root);
  walker.currentNode = element;
  const parent = walker.parentNode();

  if (parent !== null && isElement(parent)) return parent;

  return nodeType(root) === fragmentNode && "host" in root && isHost(root.host)
    ? root.host
    : undefined;
}

function isHost(value: unknown): value is Element {
  return Predicate.isObject(value) && "attachShadow" in value;
}

/** `document.body` can be replaced by an element with that name. A selector cannot. */
export function bodyOf(doc: Document): Element | null {
  return Document.prototype.querySelector.call(doc, ":root > body, :root > frameset");
}

export function rootOf(doc: Document): Element | null {
  return Document.prototype.querySelector.call(doc, ":root");
}

/** The document and window inside a frame of the same site, or nothing for any other frame. */
export function frameContent(
  frame: HTMLIFrameElement,
): { readonly doc: Document; readonly win: Window } | undefined {
  try {
    const { contentDocument: doc, contentWindow: win } = frame;

    return doc === null || win === null ? undefined : { doc, win };
  } catch {
    return undefined;
  }
}
