import { pixels } from "@draftroom/core";
import { isInlineLevel } from "./html-clean.ts";
import { inline, referenceSelector } from "./html-tags.ts";

type Piece =
  | { readonly kind: "icon"; readonly element: SVGSVGElement }
  | { readonly kind: "text"; readonly node: Text }
  | { readonly kind: "space" | "break" };

/** Parts of running text in reading order, or undefined when anything else is among them. */
function piecesOf(element: HTMLElement): readonly Piece[] | undefined {
  const pieces: Piece[] = [];

  function walk(parent: HTMLElement): boolean {
    for (const child of parent.childNodes) {
      if (child instanceof Text)
        pieces.push(child.data.trim() === "" ? { kind: "space" } : { kind: "text", node: child });
      else if (child instanceof SVGSVGElement) pieces.push({ kind: "icon", element: child });
      else if (child instanceof HTMLElement) {
        if (
          !inline.has(child.tagName) ||
          child.matches(referenceSelector) ||
          !isInlineLevel(child) ||
          child.matches("[hidden], [data-paper-locked], [data-draftroom-locked]")
        )
          return false;

        if (child.tagName === "BR") pieces.push({ kind: "break" });
        else if (!walk(child)) return false;
      } else if (child instanceof Element) return false;
    }

    return true;
  }

  return walk(element) ? pieces : undefined;
}

const floats = (icon: SVGSVGElement) => icon.style.position === "absolute";

const margin = (value: string) => pixels(value) ?? 0;

/** Space that a line of text leaves between an icon and the label next to it. */
function gapBetween(
  pieces: readonly Piece[],
  icon: number,
  label: number,
  { element, fontSize }: { readonly element: HTMLElement; readonly fontSize: number },
): number {
  const from = pieces[icon];
  const to = pieces[label];

  if (from?.kind !== "icon" || to?.kind !== "text") return 0;
  const before = icon < label;
  const outer = to.node.parentElement === element ? undefined : to.node.parentElement?.style;
  const between = pieces.slice(Math.min(icon, label) + 1, Math.max(icon, label));

  const spaced =
    between.some((piece) => piece.kind === "space") || (before ? /^\s/ : /\s$/).test(to.node.data);

  return (
    margin(before ? from.element.style.marginRight : from.element.style.marginLeft) +
    margin((before ? outer?.marginLeft : outer?.marginRight) ?? "") +
    (spaced ? Math.round(fontSize / 4) : 0)
  );
}

/**
 * Prepare drawings that stand in a line of text, because a text layer cannot hold one. Icons at the
 * ends of a single label become its neighbors in a centered row. Icons between words are left out,
 * so the words stay one text. Returns whether any drawing was left out.
 */
export function arrangeDrawings(element: HTMLElement, fontSize: number): boolean {
  if (element.querySelector("svg") === null) return false;
  const pieces = piecesOf(element);

  if (pieces === undefined) return false;
  const first = pieces.findIndex((piece) => piece.kind === "text");
  const last = pieces.findLastIndex((piece) => piece.kind === "text");

  const icons = pieces.flatMap((piece, index) =>
    piece.kind === "icon" ? [{ index, icon: piece.element }] : [],
  );

  // Without words there is nothing to line up, and a drawing in a plain box already works.
  if (first < 0 && icons.every(({ icon }) => icon.parentElement === element)) return false;
  const apart = icons.filter(({ icon }) => floats(icon));
  const inFlow = icons.filter(({ icon }) => !floats(icon));
  const running = inFlow.some(({ index }) => index > first && index < last);

  for (const { icon } of icons) icon.remove();

  if (running && apart.length === 0) return true;
  const address = element.tagName === "A" ? element.getAttribute("href") : null;
  // A box has no address of its own, so the words of a link keep it.
  const label = element.ownerDocument.createElement(address === null ? "span" : "a");

  if (address !== null) label.setAttribute("href", address);
  label.append(...element.childNodes);
  const kept = running ? [] : inFlow;
  const leading = kept.filter(({ index }) => first < 0 || index < first);
  const trailing = kept.filter(({ index }) => first >= 0 && index > last);

  element.append(
    ...[...apart, ...leading].map(({ icon }) => icon),
    ...(first < 0 ? [] : [label]),
    ...trailing.map(({ icon }) => icon),
  );

  const start = leading.at(-1)?.index ?? first;
  const end = trailing[0]?.index ?? last;

  const stacked =
    first >= 0 &&
    [...pieces.slice(start, first), ...pieces.slice(last, end)].some(
      (piece) => piece.kind === "break",
    );

  const { style } = element;
  const align = style.textAlign || (element.tagName === "BUTTON" ? "center" : "start");
  const packed = align === "center" ? "center" : /^(?:right|end)$/.test(align) ? "end" : "start";

  const gap = Math.max(
    gapBetween(pieces, start, first, { element, fontSize }),
    gapBetween(pieces, end, last, { element, fontSize }),
  );

  style.display = "flex";
  style.flexDirection = stacked ? "column" : "row";
  style.alignItems = stacked ? packed : "center";
  style.justifyContent = stacked ? "start" : packed;
  style.setProperty(stacked ? "row-gap" : "column-gap", String(gap) + "px");

  // In a box of a given width the label still wraps in the room beside its icon.
  if (!stacked && style.width !== "" && packed === "start") label.style.flexGrow = "1";

  return running;
}
