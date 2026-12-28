import type { WebSnapshotStyle } from "@draftroom/core";
import { typedStyle } from "./style.ts";

const toggles = 'input:is([type="checkbox" i], [type="radio" i])';

/** Elements that show a choice without a field of the browser. */
const chooser = ["checkbox", "radio", "switch", "option", "menuitemcheckbox", "menuitemradio"]
  .map((role) => `[role~="${role}" i]`)
  .join(", ");

const slider = '[role~="slider" i]';

const sliderParts = `${slider}, :has(> ${slider}), :has(> * > ${slider})`;

/** Selector for everything that makes {@link readChoices} necessary. */
export const choiceSources = [toggles, chooser, slider].join(", ");

/** Where the choices in the forms of a document change its look. */
export type Choices = {
  /** The look of this element tells what was chosen. */
  readonly shows: (element: Element) => boolean;
  /** This element comes or goes with a choice. */
  readonly appears: (element: Element) => boolean;
};

/** A choice that styles a whole area, such as a switch for dark colors, says little about a form. */
const largestArea = 60;

const longestSelector = 4_096;

/** Write a selector so that it matches whether or not something is chosen. */
const inAnyState = (selector: string) =>
  selector
    .replace(/:not\(\s*:(?:checked|indeterminate)\s*\)/gi, ":is(input, option)")
    .replace(/:(?:checked|indeterminate)\b/gi, ":is(input, option)")
    .replace(/::[\w-]+(?:\([^()]*\))?/g, "");

const readsChoice = /:(?:checked|indeterminate)\b/i;

const appearance = ["display", "visibility", "opacity"];

type Found = { readonly shows: string[]; readonly appears: string[]; unreadable: boolean };

/** A frame has classes of its own, so the names of its properties tell what a rule is. */
const isStyleRule = (rule: CSSRule): rule is CSSStyleRule =>
  "selectorText" in rule && "style" in rule;

const isImportRule = (rule: CSSRule): rule is CSSImportRule => "styleSheet" in rule;

const isGroup = (rule: CSSRule): rule is CSSGroupingRule => "cssRules" in rule;

function nested(selector: string, parent: string | undefined): string {
  if (parent === undefined) return selector;

  return selector.includes("&")
    ? selector.replaceAll("&", `:is(${parent})`)
    : `:is(${parent}) :is(${selector})`;
}

function readRules(rules: CSSRuleList, parent: string | undefined, found: Found): void {
  for (const rule of rules) {
    let selector = parent;

    if (isImportRule(rule) && rule.styleSheet !== null) readSheet(rule.styleSheet, found);

    if (isStyleRule(rule)) {
      selector = nested(rule.selectorText, parent);

      if (selector.length > longestSelector) {
        found.unreadable = true;
        continue;
      }

      if (readsChoice.test(selector)) {
        const relaxed = inAnyState(selector);
        found.shows.push(relaxed);

        if (appearance.some((name) => rule.style.getPropertyValue(name) !== ""))
          found.appears.push(relaxed);
      }
    }

    if (isGroup(rule)) readRules(rule.cssRules, selector, found);
  }
}

function readSheet(sheet: CSSStyleSheet, found: Found): void {
  try {
    readRules(sheet.cssRules, undefined, found);
  } catch {
    // A sheet from another site does not show its rules.
    found.unreadable = true;
  }
}

/** Without the rules of a page, everything that belongs to a check box may show its state. */
const beside = `${toggles} ~ *, label:has(${toggles})`;

/** Asked through the prototype, because a page can replace the methods of a form. */
const matches = (element: Element, selector: string) =>
  Element.prototype.matches.call(element, selector);

/** Read which elements of a document or shadow root change with a choice. */
export function readChoices(root: DocumentOrShadowRoot): Choices {
  const found: Found = { shows: [], appears: [], unreadable: false };

  for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) readSheet(sheet, found);

  // Unlike a plain list, `:is` leaves out the selectors that it does not know.
  const shows = `:is(${[...found.shows, ...(found.unreadable ? [beside] : [])].join(", ")})`;
  const appears = `:is(${found.appears.join(", ")})`;

  return {
    shows: (element) =>
      (matches(element, chooser) || matches(element, sliderParts) || matches(element, shows)) &&
      Element.prototype.getElementsByTagName.call(element, "*").length <= largestArea,
    appears: (element) => matches(element, appears),
  };
}

/** Color of a control whose own color would tell what was chosen. */
export const quiet = "rgb(148, 163, 184)";

/** The look of an element without anything that could tell a choice. */
export function neutralStyle(
  style: WebSnapshotStyle,
  around: WebSnapshotStyle,
  fill: string,
): WebSnapshotStyle {
  const { textTransform, textOverflow, fontFamily } = style;

  return {
    ...typedStyle(style, fontFamily),
    textTransform,
    textOverflow,
    fontWeight: around.fontWeight,
    fontStyle: around.fontStyle,
    color: around.color,
    webkitTextFillColor: around.webkitTextFillColor,
    backgroundColor: fill,
    borderTopColor: quiet,
    borderRightColor: quiet,
    borderBottomColor: quiet,
    borderLeftColor: quiet,
  };
}
