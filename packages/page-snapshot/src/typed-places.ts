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
import type { TypedTexts } from "./repeated-text.ts";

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

  if (field.value === "" || (isInput(field) && (wordless.has(field.type) || field.type === "file")))
    return undefined;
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

/**
 * Letters of all typed texts together that are looked for, which is a book of 300 pages. Of a page
 * with more nothing is known to be safe, and all of its words are hidden.
 */
const mostLetters = 600_000;

/** Lines of an editor, which can draw every word or letter in an element of its own. */
function linesOf(editor: Element): readonly string[] {
  const walker = Document.prototype.createTreeWalker.call(document, editor, NodeFilter.SHOW_TEXT);
  const view = editor.ownerDocument.defaultView;
  const inline = new Map<Element, boolean>();
  const lines: string[] = [];
  let around: Element | undefined;
  let letters = 0;

  const isInline = (element: Element) => {
    const known = inline.get(element) ?? view?.getComputedStyle(element).display === "inline";
    inline.set(element, known);

    return known;
  };

  while (letters <= mostLetters && walker.nextNode() !== null) {
    const text = walker.currentNode.nodeValue ?? "";
    let block = walker.currentNode.parentElement ?? editor;

    while (block !== editor && isInline(block)) block = block.parentElement ?? editor;

    if (block === around) lines.push((lines.pop() ?? "") + text);
    else lines.push(text);
    around = block;
    letters += text.length;
  }

  return lines;
}

/** Names of picked files, which a page often repeats without their ending. */
const fileNames = ({ files }: HTMLInputElement): readonly string[] =>
  Array.from(files ?? [], ({ name }) => name).flatMap((name) => [
    name,
    name.replace(/\.[^.]*$/, ""),
  ]);

function textsOf(source: Element): readonly string[] {
  if (isSelect(source)) {
    const { options, selectedIndex } = source;

    // The first option stands in the copy anyway.
    return selectedIndex > 0 ? [options[selectedIndex]?.label ?? ""] : [];
  }

  if (isInput(source)) {
    if (source.type === "file") return fileNames(source);

    return wordless.has(source.type) ? [] : [source.value];
  }

  return isTextArea(source) ? [source.value] : linesOf(source);
}

/** Whether a field or an editor holds something that a person typed or picked. */
export const isFilled = (source: Element) =>
  !isSelect(source) && textsOf(source).some((text) => text.trim() !== "");

/** Texts that fields and editors hold now. */
export function typedTexts(sources: readonly Element[]): TypedTexts {
  const texts = new Set<string>();
  let letters = 0;

  const add = (text: string) => {
    if (texts.has(text)) return;
    texts.add(text);
    letters += text.length;
  };

  for (const source of sources) {
    const lines = textsOf(source);
    add(lines.join("\n"));

    if (letters > mostLetters) return { texts: [], more: true };

    for (const line of lines) for (const part of line.split("\n")) add(part);
  }

  return { texts: Array.from(texts), more: false };
}
