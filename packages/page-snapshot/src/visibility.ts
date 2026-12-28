import { boxOf, drawnParent, isElement, isShadowRoot, localName } from "./dom.ts";
import { alphaOf, faintest } from "./visibility-values.ts";

const colors = /(?:rgba?|hsla?|color|oklch|oklab|lch|lab)\([^)]*\)|#[0-9a-f]{3,8}\b/gi;

/** Opacity of an element with that of its filters. */
export function ownOpacity({ opacity, filter }: CSSStyleDeclaration): number {
  let total = Number(opacity);

  for (const [, value] of filter.matchAll(/\bopacity\(\s*([\d.e-]+)\s*\)/g)) total *= Number(value);

  return Number.isFinite(total) ? total : 1;
}

/** Whether a mask or a clip leaves nothing of an element. */
export function isMaskedAway({ clipPath, maskImage }: CSSStyleDeclaration): boolean {
  if (/^(?:circle\(0(?:px|%)?[ )]|ellipse\((?:0(?:px|%)? |\S+ 0(?:px|%)?[ )]))/.test(clipPath))
    return true;

  if (!maskImage.includes("gradient(") || /url\(|image-set\(/.test(maskImage)) return false;
  const found = maskImage.match(colors);

  return found !== null && found.every((color) => alphaOf(color) < faintest);
}

/** Whether the letters of a text have a color, an outline or a shadow. */
export function hasInk(css: CSSStyleDeclaration): boolean {
  return (
    alphaOf(css.webkitTextFillColor) >= faintest ||
    css.textShadow !== "none" ||
    (css.webkitTextStrokeWidth !== "0px" && alphaOf(css.webkitTextStrokeColor) >= faintest)
  );
}

const isAround = (outer: Element, element: Element): boolean => {
  for (let at: Element | undefined = element; at !== undefined; at = drawnParent(at))
    if (at === outer) return true;

  return false;
};

/** Whether a box stays where it is while a person scrolls, and lets nothing shine through. */
function isSolid(element: Element, win: Window): boolean {
  const own = win.getComputedStyle(element);

  if (alphaOf(own.backgroundColor) < 1 || own.clipPath !== "none" || own.maskImage !== "none")
    return false;

  for (let at: Element | undefined = element; at !== undefined; at = drawnParent(at)) {
    const css = win.getComputedStyle(at);

    if (["fixed", "sticky"].includes(css.position) || ownOpacity(css) < 1) return false;
  }

  return true;
}

/**
 * Whether one opaque box hides a text completely. The browser only answers for the visible part of
 * a page, and only for elements that react to the mouse.
 */
export function isCovered(
  parent: Element,
  text: DOMRect,
  { win, ignored }: { readonly win: Window; readonly ignored: Element | undefined },
): boolean {
  const x = text.x + text.width / 2;
  const y = text.y + text.height / 2;

  if (x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight) return false;
  const root = Node.prototype.getRootNode.call(parent);

  const hits = isShadowRoot(root)
    ? ShadowRoot.prototype.elementsFromPoint.call(root, x, y)
    : Document.prototype.elementsFromPoint.call(parent.ownerDocument, x, y);

  const top = hits.find((element) => element !== ignored);

  if (top === undefined || top === parent) return false;
  const box = boxOf(top);

  if (
    box.left > text.left + 0.5 ||
    box.top > text.top + 0.5 ||
    box.right < text.right - 0.5 ||
    box.bottom < text.bottom - 0.5
  )
    return false;

  // A text that ignores the mouse can lie over the box that was hit. Parents always lie behind it.
  return (
    win.getComputedStyle(parent).pointerEvents !== "none" &&
    !isAround(top, parent) &&
    isSolid(top, win)
  );
}

type Shown = { readonly css: CSSStyleDeclaration; readonly children: readonly Node[] };

/** Children that a page shows. Closed answers and unrendered parts still have a size. */
export function shownChildren(element: Element, { css, children }: Shown): readonly Node[] {
  if (css.getPropertyValue("content-visibility") === "hidden") return [];

  return localName(element) === "details" && !Element.prototype.hasAttribute.call(element, "open")
    ? children.filter(isElement)
    : children;
}

/** Whether the browser draws an element at all. `contents` has no box, but its children do. */
export function isRendered(element: Element, live: boolean): boolean {
  return (
    !("checkVisibility" in Element.prototype) ||
    Element.prototype.checkVisibility.call(element, { opacityProperty: live })
  );
}
