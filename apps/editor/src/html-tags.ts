export const inline = new Set([
  "A",
  "B",
  "BR",
  "CODE",
  "EM",
  "I",
  "LABEL",
  "MARK",
  "S",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "U",
]);

const cloneTags = new Set(["X-PAPER-CLONE", "X-DRAFTROOM-CLONE"]);

export function isCloneTag(tag: string) {
  return cloneTags.has(tag);
}

const instanceTag = "X-DRAFTROOM-INSTANCE";

export function isInstanceTag(tag: string) {
  return tag === instanceTag;
}

const slotTags = new Set(["X-DRAFTROOM-SLOT", "X-PAPER-SLOT"]);

export function isSlotTag(tag: string) {
  return slotTags.has(tag);
}

/** Matches elements that stand for other layers, which plain text can never hold. */
export const referenceSelector = [...cloneTags, instanceTag, ...slotTags].join(",").toLowerCase();

const blocks = new Set([
  ...cloneTags,
  instanceTag,
  ...slotTags,
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "BUTTON",
  "DIV",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "IMG",
  "INPUT",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "UL",
]);

export function isImportTag(tag: string) {
  return inline.has(tag) || blocks.has(tag);
}

/**
 * Starts HTML that was converted from copied code. There, every declaration is explicit, so an
 * empty box or a missing size means exactly what CSS says.
 */
export const codeMarker = "<!--copied-code-->";

/** Declarations that name variables, saved while the style of the element holds plain values. */
export const variablesAttribute = "data-draftroom-variables";

/** Lists the utility classes and attributes of an element that no layer can hold. */
export const ignoredAttribute = "data-draftroom-ignored";

/** Stands where the code would compute some of its content. */
export const omittedTag = "x-draftroom-omitted";
