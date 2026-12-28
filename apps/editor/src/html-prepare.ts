import { hasPageBox, settlePageBoxes } from "./html-boxes.ts";
import { withDrawing } from "./html-drawing.ts";
import { bakeLooks, type ControlNotes } from "./html-look.ts";
import { splitParagraphs, type RowNotes } from "./html-rows.ts";
import { hasOwnBoxLook } from "./import-inline-flow.ts";
import { isInlineLevel, isLifted } from "./html-clean.ts";
import { inline } from "./html-tags.ts";

const drawnTags = "button,input,meter,ol,progress,select,table,textarea,ul";

const picturesInText = ":is(p,span,a,label,li,td,th,h1,h2,h3,h4,h5,h6,div) > :is(svg,img)";

type PrepareOptions = {
  readonly width: number | undefined;
  readonly reset: boolean;
  /** Whether box sizes and margins count as a browser draws them on a page. */
  readonly page: boolean;
  /** Whether the markup follows the rules of a page, where a block is as wide as its parent. */
  readonly blocks: boolean;
  readonly pictureSize: (
    picture: HTMLImageElement,
  ) => { readonly width: number; readonly height: number } | undefined;
};

const isPlainBlock = (element: HTMLElement) =>
  !isInlineLevel(element) &&
  ["", "block", "flow-root", "list-item"].includes(element.style.display) &&
  !["DETAILS", "FIELDSET", "TABLE", "TBODY", "TFOOT", "THEAD", "TR"].includes(element.tagName);

const isAuto = (value: string) => value === "" || value === "auto";

/** Whether the element is a block without a width of its own in a block. */
function fillsBlock(element: HTMLElement): boolean {
  const { parentElement: parent, style, tagName } = element;

  if (!(element instanceof HTMLElement) || parent === null || !isPlainBlock(parent)) return false;

  return (
    !isInlineLevel(element) &&
    !isLifted(element) &&
    !["CAPTION", "LEGEND", "TABLE"].includes(tagName) &&
    ["", "block", "flex", "flow-root", "grid", "list-item"].includes(style.display) &&
    isAuto(style.width) &&
    ["", "none"].includes(style.cssFloat) &&
    style.marginLeft !== "auto" &&
    style.marginRight !== "auto"
  );
}

/** What the importer has to know about prepared markup besides its styles. */
export type PreparedNotes = Pick<RowNotes, "fills"> &
  ControlNotes & {
    /** Elements with a least height that their content passes. */
    readonly outgrown: WeakSet<Element>;
    readonly split: () => boolean;
  };

/**
 * Rewrite the parts of the markup that only a browser can lay out: lines with boxes in them,
 * controls, lists and tables. They become plain rows, columns and grids with their styles written
 * out, so everything after this reads one kind of markup. Other markup is not drawn at all.
 */
export function prepareMarkup(root: HTMLElement, options: PrepareOptions): PreparedNotes {
  let split = false;

  const notes = {
    fills: new WeakSet<Element>(),
    sizes: new WeakMap<Element, { readonly width: number; readonly height: number }>(),
    hints: new WeakMap<Element, string>(),
    arrows: new WeakSet<Element>(),
    bare: new WeakSet<Element>(),
    outgrown: new WeakSet<Element>(),
    split: () => {
      split = true;
    },
  };

  const all = Array.from(root.querySelectorAll<HTMLElement>("*"));

  for (const element of all) if (options.blocks && fillsBlock(element)) notes.fills.add(element);
  const usual = { color: "#000000", opacity: 1 };

  const boxed = (element: Element) =>
    element instanceof HTMLElement &&
    inline.has(element.tagName) &&
    hasOwnBoxLook(element, { fontSize: 16, rootFontSize: 16 }, usual);

  if (
    !(options.page && [root, ...all].some(hasPageBox)) &&
    !root.matches(drawnTags) &&
    root.querySelector(drawnTags) === null &&
    root.querySelector(picturesInText) === null &&
    !all.some(boxed)
  )
    return { ...notes, split: () => split };

  // Tailwind gives a page this line height, and code that has it does not repeat it.
  if (options.reset && root.style.lineHeight === "") root.style.lineHeight = "1.5";

  // Only a box can hold rows. An inline element at the top has nothing around it that could.
  if (inline.has(root.tagName) && root.style.display === "" && all.some(boxed))
    root.style.display = "inline-block";

  const elements = [root, ...all].filter(
    (element) => element instanceof HTMLElement && element.closest("svg") === null,
  );

  const { width, blocks: _blocks, ...rest } = options;

  withDrawing(root, { ...rest, ...(width !== undefined && { width }) }, (drawing) => {
    if (options.page) notes.outgrown = settlePageBoxes(elements, root, drawing);
    splitParagraphs(elements, drawing, notes);
    bakeLooks(elements, drawing, notes);
  });

  return { ...notes, split: () => split };
}
