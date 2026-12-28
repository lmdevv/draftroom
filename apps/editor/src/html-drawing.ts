import { cssFontFamily } from "./typography.ts";
import type { Typography } from "@draftroom/core";
import { isLifted } from "./html-clean.ts";
import { drawStatedGaps } from "./html-overlap.ts";
import { importedType } from "./import-type.ts";

/** Style properties that can move or size something. Nothing here can load an address. */
const measuredStyle =
  /^(?:-webkit-(?:appearance|line-clamp|border-(?:horizontal|vertical)-spacing)|accent-color|align-|appearance$|aspect-ratio$|background-color$|block-size$|border-(?!image)|box-sizing$|caption-side$|clear$|color$|color-scheme$|column-gap$|direction$|display$|empty-cells$|flex-|float$|font-|grid-|height$|hyphens$|inline-size$|justify-|left$|letter-spacing$|line-height$|list-style-(?:type|position)$|margin-|max-|min-|order$|overflow|padding-|position$|right$|row-gap$|tab-size$|table-layout$|text-|top$|bottom$|unicode-bidi$|vertical-align$|white-space|width$|word-|writing-mode$)/;

const measuredAttributes = [
  "align",
  "bgcolor",
  "border",
  "bordercolor",
  "cellpadding",
  "cellspacing",
  "checked",
  "cols",
  "colspan",
  "dir",
  "disabled",
  "height",
  "hidden",
  "high",
  "label",
  "low",
  "max",
  "min",
  "multiple",
  "nowrap",
  "open",
  "optimum",
  "placeholder",
  "reversed",
  "rows",
  "rowspan",
  "selected",
  "size",
  "span",
  "start",
  "type",
  "valign",
  "value",
  "width",
] as const;

const address = /url|image|src|attr|expression/i;

/** The markup of an agent has the box sizes of the canvas, and no margins but its own. */
const usualSheet = `
*{box-sizing:border-box}
blockquote,dl,fieldset,figure,form,h1,h2,h3,h4,h5,h6,hr,menu,ol,p,pre,ul{margin:0}
`;

/** What Tailwind takes away from the styles of the browser. */
const resetSheet = `
*{box-sizing:border-box;margin:0;padding:0;border:0 solid}
a{color:inherit;text-decoration:inherit}
h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}
ol,ul,menu{list-style:none}
table{text-indent:0;border-color:inherit;border-collapse:collapse}
button,input,select,textarea{font:inherit;letter-spacing:inherit;color:inherit;border-radius:0;background-color:transparent}
::placeholder{opacity:1;color:color-mix(in oklab,currentcolor 50%,transparent)}
`;

type Size = { readonly width: number; readonly height: number };

type DrawingOptions = {
  /** Room around the content, if it goes into a frame that has a size. */
  readonly width?: number;
  /** The markup comes from Tailwind, which resets the styles of the browser. */
  readonly reset: boolean;
  /** The markup is a part of a page, which keeps the styles of the browser. */
  readonly page: boolean;
  readonly pictureSize: (picture: HTMLImageElement) => Size | undefined;
};

/** Pasted markup as Chromium draws it. */
export type Drawing = {
  /** Whether something of a given width is around the markup. */
  readonly bounded: boolean;
  readonly css: (element: Element) => CSSStyleDeclaration | undefined;
  readonly pseudo: (element: Element, name: "::placeholder" | "::marker") => string | undefined;
  readonly box: (element: Element) => DOMRect | undefined;
  readonly boxes: (element: Element) => readonly DOMRect[];
  readonly text: (text: Text) => Text | undefined;
};

/** Stand in for a picture, which must not load. */
function pictureBox(
  element: HTMLImageElement | SVGSVGElement,
  copy: HTMLElement,
  options: DrawingOptions,
) {
  const known = element instanceof HTMLImageElement ? options.pictureSize(element) : undefined;
  const view = element instanceof SVGSVGElement ? element.viewBox.baseVal : null;
  const usual = known ?? (view !== null && view.width > 0 ? view : { width: 24, height: 24 });

  const attribute = (side: "width" | "height") =>
    Number.parseFloat(element.getAttribute(side) ?? "");

  const width = attribute("width");
  const height = attribute("height");
  const ratio = usual.width / usual.height;
  const wide = width > 0 ? width : height > 0 ? height * ratio : usual.width;
  const tall = height > 0 ? height : width > 0 ? width / ratio : usual.height;

  if (copy.style.display === "" || copy.style.display === "inline")
    copy.style.display = options.reset ? "block" : "inline-block";

  if (copy.style.width === "") copy.style.width = String(wide) + "px";

  if (copy.style.height === "") copy.style.height = String(tall) + "px";
}

function copyStyle(from: CSSStyleDeclaration, to: CSSStyleDeclaration) {
  for (const property of Array.from(from)) {
    const value = from.getPropertyValue(property);

    if (!measuredStyle.test(property) || address.test(value)) continue;
    to.setProperty(property, value);
  }
}

function familyOf(style: CSSStyleDeclaration): Typography["family"] | undefined {
  return ["", "inherit", "initial", "revert", "unset"].includes(style.fontFamily)
    ? undefined
    : importedType(style).typography.family;
}

/**
 * Draw a copy of the markup out of sight and read its places. The copy has new elements with
 * listed attributes and styles only, so nothing in it runs, loads or answers to a click.
 */
export function withDrawing<A>(
  root: HTMLElement,
  options: DrawingOptions,
  read: (drawing: Drawing) => A,
): A {
  const copies = new Map<Node, Node>();
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  host.style.cssText =
    "all:initial;position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none;contain:layout style";
  const shadow = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  const code = cssFontFamily("monospace");

  sheet.replaceSync(
    (options.reset ? resetSheet : options.page ? "" : usualSheet) +
      `code,kbd,pre,samp{font-family:${code};font-size:1em}`,
  );
  shadow.adoptedStyleSheets = [sheet];
  const page = document.createElement("div");
  page.style.width = options.width === undefined ? "max-content" : String(options.width) + "px";
  page.style.font = `400 16px/${options.reset ? "1.5" : "1.2"} ` + cssFontFamily("Inter Variable");
  page.style.color = "#22222a";
  page.style.overflowWrap = "break-word";
  shadow.append(page);

  const waiting: { readonly from: Node; readonly to: Node }[] = [{ from: root, to: page }];

  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    const { from, to } = next;

    if (from instanceof Text) {
      const copy = document.createTextNode(from.data);
      copies.set(from, copy);
      to.appendChild(copy);
      continue;
    }

    if (!(from instanceof HTMLElement || from instanceof SVGSVGElement)) continue;
    const picture = from instanceof HTMLImageElement || from instanceof SVGSVGElement;
    const copy = document.createElement(picture ? "span" : from.localName);
    copies.set(from, copy);
    copyStyle(from.style, copy.style);

    // The canvas has no viewport to fix something to.
    if (isLifted(from)) copy.style.position = "absolute";

    if (picture) pictureBox(from, copy, options);
    else {
      const family = familyOf(from.style);

      if (family !== undefined) copy.style.fontFamily = cssFontFamily(family);

      for (const name of measuredAttributes) {
        const value = from.getAttribute(name);

        if (value !== null) copy.setAttribute(name, value);
      }

      for (const child of Array.from(from.childNodes).toReversed())
        waiting.push({ from: child, to: copy });
    }

    // What it hides becomes hidden layers, which need places too.
    if (copy instanceof HTMLDetailsElement) copy.open = true;
    to.appendChild(copy);
  }

  drawStatedGaps(copies);
  document.body.append(host);

  const element = (from: Element) => {
    const copy = copies.get(from);

    return copy instanceof HTMLElement ? copy : undefined;
  };

  try {
    return read({
      bounded: options.width !== undefined,
      css: (from) => {
        const copy = element(from);

        return copy === undefined ? undefined : getComputedStyle(copy);
      },
      pseudo: (from, name) => {
        const copy = element(from);

        return copy === undefined ? undefined : getComputedStyle(copy, name).color;
      },
      box: (from) => element(from)?.getBoundingClientRect(),
      boxes: (from) => Array.from(element(from)?.getClientRects() ?? []),
      text: (from) => {
        const copy = copies.get(from);

        return copy instanceof Text ? copy : undefined;
      },
    });
  } finally {
    host.remove();
  }
}
