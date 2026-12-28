import {
  boxOf,
  drawnChildren,
  drawnParent,
  frameContent,
  isElement,
  isFrame,
} from "@draftroom/page-snapshot";

const silent = new Set(["script", "style", "noscript", "head", "link", "meta", "template"]);

type Origin = { readonly x: number; readonly y: number; readonly scale: number };

const topOrigin: Origin = { x: 0, y: 0, scale: 1 };

const viewOf = (element: Element) => element.ownerDocument.defaultView;

const size = (value: string | undefined) => Number.parseFloat(value ?? "") || 0;

/** Place of the content of a frame on the screen. A frame may be shown smaller or larger. */
function insideFrame(frame: HTMLIFrameElement, around: Origin): Origin {
  const box = boxOf(frame);
  const scale = frame.offsetWidth > 0 ? box.width / frame.offsetWidth : 1;
  const css = viewOf(frame)?.getComputedStyle(frame);

  return {
    x:
      around.x +
      (box.x + (size(css?.borderLeftWidth) + size(css?.paddingLeft)) * scale) * around.scale,
    y:
      around.y +
      (box.y + (size(css?.borderTopWidth) + size(css?.paddingTop)) * scale) * around.scale,
    scale: around.scale * scale,
  };
}

function originOf(element: Element): Origin {
  const frame = viewOf(element)?.frameElement;

  return frame === null || frame === undefined || !isFrame(frame)
    ? topOrigin
    : insideFrame(frame, originOf(frame));
}

/** Box of an element on the screen, also from within a frame. */
export function screenBox(element: Element) {
  const box = boxOf(element);
  const { x, y, scale } = originOf(element);

  return {
    left: x + box.left * scale,
    top: y + box.top * scale,
    width: box.width * scale,
    height: box.height * scale,
  };
}

/** Whether an element can be picked. */
export function isPickable(element: Element): boolean {
  if (silent.has(element.localName)) return false;
  const { width, height } = boxOf(element);
  const css = viewOf(element)?.getComputedStyle(element);

  return width > 0 && height > 0 && css?.display !== "none" && css?.visibility === "visible";
}

/** Deepest element at a point, through open shadow roots and frames of the same site. */
export function elementAt(
  doc: Document,
  x: number,
  y: number,
  ignored: Element,
): Element | undefined {
  let root: DocumentOrShadowRoot = doc;
  let origin = topOrigin;
  let found: Element | undefined;

  for (;;) {
    const hits = root.elementsFromPoint(
      (x - origin.x) / origin.scale,
      (y - origin.y) / origin.scale,
    );

    const hit = hits.find((element) => element !== ignored && isPickable(element));

    if (hit === undefined || hit === found) return found;
    found = hit;
    const content = isFrame(hit) ? frameContent(hit) : undefined;

    if (content !== undefined && isFrame(hit)) {
      origin = insideFrame(hit, origin);
      root = content.doc;
    } else if (hit.shadowRoot !== null) root = hit.shadowRoot;
    else return found;
  }
}

/** Element around another one, also across shadow roots and frames. */
export function outerElement(element: Element): Element | undefined {
  const outer = drawnParent(element);

  if (outer !== undefined && outer.localName !== "html") return outer;
  const frame = viewOf(element)?.frameElement;

  return frame === null ? undefined : frame;
}

/** First visible element inside another one. */
export function innerElement(element: Element): Element | undefined {
  const content = isFrame(element) ? frameContent(element) : undefined;

  if (content !== undefined) return content.doc.body;

  return drawnChildren(element).filter(isElement).find(isPickable);
}

/** Next visible element beside another one. */
export function siblingOf(element: Element, step: -1 | 1): Element | undefined {
  const outer = drawnParent(element);

  if (outer === undefined) return undefined;
  const siblings = drawnChildren(outer).filter(isElement).filter(isPickable);

  return siblings[siblings.indexOf(element) + step];
}
