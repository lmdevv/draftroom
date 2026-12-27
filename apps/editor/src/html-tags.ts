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

/** Matches elements that stand for other layers, which plain text can never hold. */
export const referenceSelector = [...cloneTags, instanceTag].join(",").toLowerCase();

const blocks = new Set([
  ...cloneTags,
  instanceTag,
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
