export const inline = new Set([
  "A",
  "ABBR",
  "B",
  "BDI",
  "BDO",
  "BR",
  "CITE",
  "CODE",
  "DATA",
  "DEL",
  "DFN",
  "EM",
  "I",
  "INS",
  "KBD",
  "LABEL",
  "MARK",
  "Q",
  "S",
  "SAMP",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "TIME",
  "U",
  "VAR",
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
  "CAPTION",
  "COL",
  "COLGROUP",
  "DD",
  "DETAILS",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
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
  "LEGEND",
  "LI",
  "MAIN",
  "METER",
  "NAV",
  "OL",
  "OPTGROUP",
  "OPTION",
  "P",
  "PRE",
  "PROGRESS",
  "SECTION",
  "SELECT",
  "SUMMARY",
  "TABLE",
  "TBODY",
  "TD",
  "TEXTAREA",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

export function isImportTag(tag: string) {
  return inline.has(tag) || blocks.has(tag);
}

/** Attributes that React spells in another way than HTML. */
export const reactAttributes: ReadonlyMap<string, string> = new Map([
  ["defaultValue", "value"],
  ["defaultChecked", "checked"],
  ["autoComplete", "autocomplete"],
  ["htmlFor", "for"],
  ["colSpan", "colspan"],
  ["rowSpan", "rowspan"],
  ["cellPadding", "cellpadding"],
  ["cellSpacing", "cellspacing"],
  ["vAlign", "valign"],
  ["bgColor", "bgcolor"],
]);

/** Attributes of tables that change what a browser draws, as emails use them. */
export const tableAttributes = [
  "cellpadding",
  "cellspacing",
  "border",
  "align",
  "valign",
  "bgcolor",
  "width",
  "height",
] as const;

/**
 * Starts HTML that was converted from copied code. There, every declaration is explicit, so an
 * empty box or a missing size means exactly what CSS says.
 */
export const codeMarker = "<!--copied-code-->";

/** Says that the markup had Tailwind classes, which take away the styles of the browser. */
export const resetMarker = "<!--tailwind-reset-->";

/** Add the marker to markup with elements that look different without the styles of the browser. */
export function markReset(html: string): string {
  return /<(?:a|button|h[1-6]|img|input|ol|select|svg|table|textarea|ul)\b/.test(html)
    ? html + resetMarker
    : html;
}

/** Declarations that name variables, saved while the style of the element holds plain values. */
export const variablesAttribute = "data-draftroom-variables";

/** Lists the utility classes and attributes of an element that no layer can hold. */
export const ignoredAttribute = "data-draftroom-ignored";

/** Stands where the code would compute some of its content. */
export const omittedTag = "x-draftroom-omitted";
