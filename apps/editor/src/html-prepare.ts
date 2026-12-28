import { hasPageBox, settlePageBoxes } from "./html-boxes.ts";
import { withDrawing } from "./html-drawing.ts";
import { linkWords } from "./html-links.ts";
import { bakeLooks, hasWords, wrapInline, type ControlNotes } from "./html-look.ts";
import { splitParagraphs, type RowNotes } from "./html-rows.ts";
import { hasOwnBoxLook } from "./import-inline-flow.ts";
import { flowsInLines, isInlineLevel, isLifted, isUnseen } from "./html-clean.ts";
import { inline } from "./html-tags.ts";

const drawnTags = "button,fieldset,input,meter,ol,progress,select,table,textarea,ul";

const picturesInText = ":is(p,span,a,label,li,td,th,h1,h2,h3,h4,h5,h6,div) > :is(svg,img)";

type PrepareOptions = {
  readonly width: number | undefined;
  readonly reset: boolean;
  /** Whether box sizes and margins count as a browser draws them on a page. */
  readonly page: boolean;
  readonly pictureSize: (
    picture: HTMLImageElement,
  ) => { readonly width: number; readonly height: number } | undefined;
};

const isPlainBlock = (element: HTMLElement) =>
  !isInlineLevel(element) &&
  ["", "block", "flow-root", "list-item"].includes(element.style.display) &&
  !["FIELDSET", "TABLE", "TBODY", "TFOOT", "THEAD", "TR"].includes(element.tagName);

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

const tableParts = new Set(["TABLE", "TBODY", "TFOOT", "THEAD", "TR"]);

/** Whether words stand directly beside blocks, where a browser gives them lines of their own. */
function mixesBlocks(element: HTMLElement): boolean {
  if (!["", "block", "flow-root", "inline-block", "list-item"].includes(element.style.display))
    return false;

  if (isInlineLevel(element) && element.style.display === "") return false;

  if (tableParts.has(element.tagName)) return false;
  const children = Array.from(element.childNodes);

  return (
    children.some(
      (child) =>
        child instanceof HTMLElement &&
        !flowsInLines(child) &&
        !isLifted(child) &&
        child.tagName !== "SUMMARY",
    ) && children.some(hasWords)
  );
}

const areaName = /^[a-z_][\w-]*$/i;

/** Write the named areas of a grid as line numbers, which is how a document places a child. */
function placeAreas(grid: HTMLElement): void {
  const rows = Array.from(grid.style.gridTemplateAreas.matchAll(/"([^"]*)"/g), ([, row = ""]) =>
    row.trim().split(/\s+/),
  );

  for (const { style } of grid.querySelectorAll<HTMLElement>(":scope > *")) {
    const name = style.gridRowStart;

    if (!areaName.test(name) || name === "auto" || name === "span") continue;
    const row = rows.findIndex((names) => names.includes(name));
    const names = rows[row];

    if (names === undefined) continue;
    const across = names.filter((other) => other === name).length;
    const down = rows.filter((others) => others.includes(name)).length;
    style.gridRow = `${String(row + 1)} / span ${String(down)}`;
    style.gridColumn = `${String(names.indexOf(name) + 1)} / span ${String(across)}`;
  }

  grid.style.gridTemplateAreas = "";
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
    wraps: new WeakSet<Element>(),
    sizes: new WeakMap<Element, { readonly width: number; readonly height: number }>(),
    hints: new WeakMap<Element, string>(),
    arrows: new WeakSet<Element>(),
    bare: new WeakSet<Element>(),
    outgrown: new WeakSet<Element>(),
    split: () => {
      split = true;
    },
  };

  linkWords(root);

  for (const element of [root, ...root.querySelectorAll<HTMLElement>('[style*="grid"]')])
    if (element.style.gridTemplateAreas !== "") placeAreas(element);

  for (const element of [root, ...root.querySelectorAll<HTMLElement>("*")])
    if (element instanceof HTMLElement && mixesBlocks(element)) wrapInline(element, notes, true);
  const all = Array.from(root.querySelectorAll<HTMLElement>("*"));

  for (const element of all) if (fillsBlock(element)) notes.fills.add(element);
  const usual = { color: "#000000", opacity: 1 };

  const boxed = (element: Element) =>
    element instanceof HTMLElement &&
    inline.has(element.tagName) &&
    (isUnseen(element) || hasOwnBoxLook(element, { fontSize: 16, rootFontSize: 16 }, usual));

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

  const { width, ...rest } = options;

  withDrawing(root, { ...rest, ...(width !== undefined && { width }) }, (drawing) => {
    if (options.page) notes.outgrown = settlePageBoxes(elements, root, drawing);
    splitParagraphs(elements, drawing, notes);

    for (const element of elements)
      if (notes.wraps.has(element) && Array.from(element.children).every(isInlineLevel))
        wrapInline(element, notes);
    bakeLooks(elements, drawing, notes);
  });

  return { ...notes, split: () => split };
}
