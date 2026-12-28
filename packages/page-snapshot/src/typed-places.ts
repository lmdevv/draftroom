import {
  drawnParent,
  frameAround,
  isContentEditable,
  isHtml,
  isInput,
  isSelect,
  isTextArea,
  localName,
} from "./dom.ts";

/** Editors and widgets that draw what a person typed or chose outside of a form field. */
const editors = [
  '[contenteditable]:not([contenteditable="false" i])',
  '[role~="textbox" i]',
  '[role~="searchbox" i]',
  ".CodeMirror",
  ".cm-editor",
  ".monaco-editor",
  ".ace_editor",
  ".ProseMirror",
  ".ql-container",
  ".ql-editor",
  ".public-DraftEditor-content",
  ".ck-editor__editable",
  "[data-lexical-editor]",
  "[data-slate-editor]",
  "trix-editor",
].join(", ");

const widgets = [
  editors,
  '[role~="combobox" i]',
  '[role~="spinbutton" i]',
  "[data-input-otp-container]",
  ".select2-selection__rendered",
  ".ant-select-selection-item",
  ".choices__inner",
  ".ts-control",
  ".vs__selected",
  '[class*="singleValue" i]',
  '[class*="single-value" i]',
  '[class*="multiValue" i]',
  '[class*="multi-value" i]',
].join(", ");

const fields = 'input:not([type="hidden" i]), textarea, select';

/** Input types that hold a text of the visitor. The others hold a choice or a label of the page. */
const wordless = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

const holdsText = fields + ", " + editors;

/** Selector for everything that {@link isTypedSource} may accept. Design mode shows on the body. */
export const typedSources = holdsText + ", body";

/** Whether an element holds a text that a person typed. */
export const isTypedSource = (element: Element) =>
  Element.prototype.matches.call(element, holdsText) ||
  (isHtml(element) && localName(element) === "body" && isContentEditable(element));

const isClear = (color: string) => color === "transparent" || /[,/]\s*0(?:\.0+)?%?\)$/.test(color);

/**
 * Widgets such as code boxes lay a field that nobody sees over boxes that show its text. The boxes
 * hold the typed text, so the element around both is a place for typing.
 */
function drawnBeside(field: Element): Element | undefined {
  if (!isInput(field) && !isTextArea(field)) return undefined;

  if (field.value === "" || (isInput(field) && wordless.has(field.type))) return undefined;
  const css = field.ownerDocument.defaultView?.getComputedStyle(field);

  if (css === undefined || !["absolute", "fixed"].includes(css.position)) return undefined;

  if (Number(css.opacity) > 0.05 && !isClear(css.color) && !isClear(css.webkitTextFillColor))
    return undefined;

  return drawnParent(field);
}

/** `-webkit-user-modify` makes an element editable without any attribute. */
const isEditableByStyle = (element: Element) =>
  (
    element.ownerDocument.defaultView
      ?.getComputedStyle(element)
      .getPropertyValue("-webkit-user-modify") ?? ""
  ).startsWith("read-write");

/** Elements of a page that show the text of a field beside them. */
export function placesBeside(sources: readonly Element[]): ReadonlySet<Element> {
  return new Set(sources.flatMap((source) => drawnBeside(source) ?? []));
}

/**
 * Whether a person types or chooses inside this element. The browser knows every way to make an
 * element editable, such as design mode or a style. Only widgets that draw a text themselves have
 * to be known by name.
 */
export function isTypedPlace(element: Element, beside: ReadonlySet<Element>): boolean {
  if (isInput(element) || isTextArea(element) || isSelect(element)) return false;

  return (
    Element.prototype.matches.call(element, widgets) ||
    beside.has(element) ||
    (isHtml(element) && isContentEditable(element)) ||
    isEditableByStyle(element)
  );
}

/** Whether an element stands in a place for typing, through shadow roots and frames. */
export function isInTypedPlace(element: Element, beside: ReadonlySet<Element>): boolean {
  for (
    let outer: Element | undefined = element;
    outer !== undefined;
    outer = drawnParent(outer) ?? frameAround(outer)
  )
    if (isTypedPlace(outer, beside)) return true;

  return false;
}

/** Shorter texts are in every page by chance. */
const shortest = 3;

/** A longer line is found by its parts, so that no part is a slow thing to look for. */
const longestPart = 80;

const mostParts = 200;

function textsOf(source: Element): readonly string[] {
  if (isSelect(source)) {
    const { options, selectedIndex } = source;

    // The first option stands in the copy anyway.
    return selectedIndex > 0 ? [options[selectedIndex]?.label ?? ""] : [];
  }

  if (isInput(source)) return wordless.has(source.type) ? [] : [source.value];

  if (isTextArea(source)) return source.value.split("\n", mostParts);
  const walker = Document.prototype.createTreeWalker.call(document, source, NodeFilter.SHOW_TEXT);
  const texts: string[] = [];

  while (texts.length < mostParts && walker.nextNode() !== null)
    texts.push(walker.currentNode.nodeValue ?? "");

  return texts;
}

/** Texts that fields and editors hold now, cut into parts that can be looked for. */
export function typedValues(sources: readonly Element[]): readonly string[] {
  const parts = new Set<string>();

  for (const source of sources)
    for (const text of textsOf(source)) {
      const line = text.trim().replace(/\s+/g, " ");

      for (let from = 0; from < line.length && parts.size < mostParts; from += longestPart) {
        const part = line.slice(from, from + longestPart).trim();

        if (part.length >= shortest) parts.add(part);
      }
    }

  return Array.from(parts);
}
