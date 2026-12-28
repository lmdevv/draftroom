import { isElement, localName } from "./dom.ts";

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
