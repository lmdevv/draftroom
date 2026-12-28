import { round } from "@draftroom/page-snapshot";
import type { Drawing } from "./html-drawing.ts";

const px = (value: number) => String(round(value)) + "px";

const pixelsOf = (value: string) => Number.parseFloat(value) || 0;

const pixelLength = /^[\d.]+px$/;

/** A length or a percentage, but not a word such as `auto` or `max-content`. */
const length = /^(?:[\d.]|calc\(|min\(|max\(|clamp\()/;

const axes = [
  { size: "width", from: "left", to: "right" },
  { size: "height", from: "top", to: "bottom" },
] as const;

type Axis = (typeof axes)[number];

/** Margins that a page can set in another way than by the side. */
const margins = [
  { side: "margin-top", logical: "margin-block-start" },
  { side: "margin-right", logical: "margin-inline-end" },
  { side: "margin-bottom", logical: "margin-block-end" },
  { side: "margin-left", logical: "margin-inline-start" },
] as const;

/** Blocks to which Chromium gives a margin. */
const spaced = "blockquote,dd,dl,fieldset,figure,h1,h2,h3,h4,h5,h6,hr,menu,ol,p,pre,ul";

const sizedStyle = /(?:width|height|flex|flex-basis)\s*:/i;

const paddedStyle = /(?:padding|border)[\w-]*\s*:/i;

/** Whether a page may draw the element with a size or a margin that its own styles do not tell. */
export function hasPageBox(element: Element): boolean {
  const style = element.getAttribute("style") ?? "";

  return (
    element.matches(spaced) ||
    style.includes("min-height") ||
    (sizedStyle.test(style) && (paddedStyle.test(style) || element.matches("input,textarea")))
  );
}

/** Padding and border on both sides, which a content box does not count. */
function around(css: CSSStyleDeclaration, { from, to }: Axis): number {
  let total = 0;

  for (const side of [from, to])
    for (const name of [`padding-${side}`, `border-${side}-width`])
      total += pixelsOf(css.getPropertyValue(name));

  return total;
}

/** Write the size of the whole box, because a layer counts its padding and border as a part of it. */
function settleSize(element: HTMLElement, css: CSSStyleDeclaration, drawing: Drawing) {
  const box = drawing.box(element);

  if (box === undefined || css.boxSizing !== "content-box") return;

  if (css.display === "inline" || css.display === "none") return;
  const { style, parentElement: parent } = element;
  const stack = parent === null ? undefined : drawing.css(parent);

  const along =
    stack?.display.endsWith("flex") !== true
      ? undefined
      : stack.flexDirection.startsWith("column")
        ? "height"
        : "width";

  let padded = false;

  for (const axis of axes) {
    const { size } = axis;
    const extra = around(css, axis);

    if (extra === 0) continue;
    padded = true;
    const own = style.getPropertyValue(size);

    // A size in pixels stays the one of the page, also where a full row made the box narrower.
    if (pixelLength.test(own)) style.setProperty(size, px(pixelsOf(own) + extra));
    else if (length.test(own) || (own === "" && element.tagName === "IMG"))
      style.setProperty(size, px(box[size]));

    const basis = style.flexBasis;

    // Chromium adds up the pixels in it.
    if (size === along && length.test(basis)) style.flexBasis = `calc(${basis} + ${px(extra)})`;

    for (const name of [`min-${size}`, `max-${size}`]) {
      const limit = css.getPropertyValue(name);

      if (style.getPropertyValue(name) !== "" && pixelLength.test(limit) && limit !== "0px")
        style.setProperty(name, px(pixelsOf(limit) + extra));
    }
  }

  // The ratio of the page is the one of the content.
  if (padded && /^[\d.]/.test(css.aspectRatio) && box.width > 0 && box.height > 0)
    style.aspectRatio = `${String(round(box.width))} / ${String(round(box.height))}`;
}

/** Write the margins that come from the browser. */
function settleMargins({ style }: HTMLElement, css: CSSStyleDeclaration) {
  for (const { side, logical } of margins) {
    const drawn = css.getPropertyValue(side);

    if (
      pixelsOf(drawn) !== 0 &&
      style.getPropertyValue(side) + style.getPropertyValue(logical) === ""
    )
      style.setProperty(side, drawn);
  }
}

/**
 * Chromium draws the border of a field set through the middle of its legend. The border of a layer
 * is at its edge, so the upper half of the legend becomes room above it.
 */
export function settleFieldset(fieldset: HTMLElement, drawing: Drawing): void {
  const legend = Array.from(fieldset.children).find(({ tagName }) => tagName === "LEGEND");
  const css = drawing.css(fieldset);
  const box = drawing.box(fieldset);
  const high = legend === undefined ? undefined : drawing.box(legend)?.height;

  if (css === undefined || box === undefined || high === undefined) return;
  const above = Math.max(0, (high - pixelsOf(css.borderTopWidth)) / 2);

  if (legend === undefined || css.display !== "block" || above === 0) return;
  const before = fieldset.previousElementSibling;
  const upper = before === null ? undefined : drawing.box(before);
  const margin = upper === undefined ? pixelsOf(css.marginTop) : box.top - upper.bottom;
  fieldset.style.marginTop = px(Math.max(0, margin) + above);

  if (pixelLength.test(fieldset.style.height)) fieldset.style.height = px(box.height - above);

  // The browser draws a groove of two pixels, which becomes a line of one.
  const line = pixelsOf(css.borderTopWidth);
  const thinner = /border[\w-]*\s*:/i.test(fieldset.getAttribute("style") ?? "") ? 0 : line - 1;
  const paddings = [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft];
  fieldset.style.padding = paddings.map((side) => px(pixelsOf(side) + thinner)).join(" ");
  fieldset.style.rowGap = "0px";

  if (!(legend instanceof HTMLElement)) return;
  legend.style.marginTop = px(-pixelsOf(css.paddingTop) - (line + high) / 2);
  legend.style.marginBottom = css.paddingTop;
}

/**
 * Write the sizes and margins of a page as an importer reads them: a size counts the padding and
 * the border, and a block without a margin has none.
 *
 * @param root - Nothing is around it, so its own margin has no effect.
 * @returns Elements with a least height that their content passes, so that it changes nothing.
 */
export function settlePageBoxes(
  elements: readonly HTMLElement[],
  root: HTMLElement,
  drawing: Drawing,
): WeakSet<Element> {
  const outgrown = new WeakSet<Element>();

  for (const element of elements) {
    if (!hasPageBox(element)) continue;
    const css = drawing.css(element);

    if (css === undefined) continue;
    settleSize(element, css, drawing);

    if (element !== root) settleMargins(element, css);

    if (pixelsOf(element.style.minHeight) < (drawing.box(element)?.height ?? 0) - 0.01)
      outgrown.add(element);
  }

  return outgrown;
}
