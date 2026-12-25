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

export const cloneTag = "X-PAPER-CLONE";

const blocks = new Set([
  cloneTag,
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
