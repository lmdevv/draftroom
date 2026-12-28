/** Drawings whose parts are used more often than this are left out. */
const mostParts = 20_000;

/** A browser builds a used part again, with everything around it, which takes longer than a new one. */
const usedPart = 5;

/** Milliseconds that a filter takes for a megapixel, measured with the software renderer. */
const filterTimes: ReadonlyMap<string, number> = new Map([
  ["feGaussianBlur", 15],
  ["feDropShadow", 20],
  ["feMorphology", 25],
  ["feConvolveMatrix", 60],
  ["feDiffuseLighting", 30],
  ["feSpecularLighting", 30],
  ["feDisplacementMap", 10],
  ["feTurbulence", 40],
]);

const otherFilter = 3;

const references = /url\(\s*["']?#([^"')\s]+)/g;

type Work = { readonly parts: number; readonly filters: number };

const nothing: Work = { parts: 0, filters: 0 };

const plus = (a: Work, b: Work): Work => ({
  parts: Math.min(a.parts + b.parts, mostParts * 2),
  filters: a.filters + b.filters,
});

function filterTime(element: Element): number {
  const time = filterTimes.get(element.localName) ?? otherFilter;
  const octaves = Number(element.getAttribute("numOctaves") ?? 1);
  const order = Number.parseFloat(element.getAttribute("order") ?? "3");

  if (element.localName === "feTurbulence") return time * Math.min(9, Math.max(1, octaves));

  return element.localName === "feConvolveMatrix" ? (time * Math.max(9, order ** 2)) / 9 : time;
}

/** Parts that an element draws through its references, such as a symbol, a pattern or a marker. */
function idsIn(element: Element): readonly string[] {
  const link =
    element.getAttribute("href") ??
    element.getAttributeNS("http://www.w3.org/1999/xlink", "href") ??
    "";

  return [
    ...(link.startsWith("#") ? [link.slice(1)] : []),
    ...Array.from(element.attributes).flatMap(({ value }) =>
      value.includes("url(") ? Array.from(value.matchAll(references), ([, id = ""]) => id) : [],
    ),
  ];
}

/** Corners of a path, each of which can hold a marker. */
const cornersOf = (element: Element) =>
  Math.max(
    1,
    ((element.getAttribute("d") ?? "").length + (element.getAttribute("points") ?? "").length) / 4,
  );

const tooMuch: Work = { parts: mostParts * 2, filters: 0 };

/**
 * Count what a browser draws for the elements under a root. References to other parts multiply
 * their content, so ten short lines can stand for millions of shapes. Every part is counted once
 * and then multiplied, which takes time in proportion to the markup.
 */
function countWork(root: ParentNode): (top: Element) => Work {
  const byId = new Map<string, Element>();
  const sheetIds = new Set<string>();

  for (const element of root.querySelectorAll("*")) {
    const id = element.getAttribute("id");

    if (id !== null && !byId.has(id)) byId.set(id, element);

    if (element.localName === "style")
      for (const [, name = ""] of element.textContent.matchAll(references)) sheetIds.add(name);
  }

  const known = new Map<Element, Work>();
  const open = new Set<Element>();
  const circular = new Set<Element>();

  const partsOf = (ids: Iterable<string>) =>
    Array.from(ids).flatMap((id) => {
      const part = byId.get(id);

      // A gradient costs no more than a plain color.
      return part === undefined || part.localName.endsWith("Gradient") ? [] : [part];
    });

  /** A list instead of a recursion, because markup can be nested thousands of times. */
  const measure = (top: Element, sheet: Work): Work => {
    const waiting: Element[] = [top];

    for (let element = waiting.at(-1); element !== undefined; element = waiting.at(-1)) {
      const used = known.has(element) ? [] : partsOf(idsIn(element));
      const parts = known.has(element) ? [] : [...element.children, ...used];

      if (!open.has(element) && used.some((part) => part === element || open.has(part)))
        circular.add(element);
      const missing = parts.filter((part) => !known.has(part) && !open.has(part));

      if (missing.length > 0) {
        open.add(element);

        for (const part of missing) waiting.push(part);
        continue;
      }

      waiting.pop();

      if (known.has(element)) continue;
      const filter = element.localName.startsWith("fe");
      let total: Work = { parts: filter ? 0 : 1, filters: filter ? filterTime(element) : 0 };

      for (const child of element.children) total = plus(total, known.get(child) ?? nothing);

      for (const part of used) {
        const work = known.get(part) ?? nothing;
        const times = part.localName === "marker" ? cornersOf(element) : 1;

        total = plus(total, {
          parts: work.parts * usedPart * times,
          filters: work.filters * times,
        });
      }

      // A style sheet can give its paint to any shape. A part that draws itself never ends.
      if (circular.has(element)) known.set(element, tooMuch);
      else
        known.set(element, element.childElementCount === 0 && !filter ? plus(total, sheet) : total);
      open.delete(element);
    }

    return known.get(top) ?? nothing;
  };

  let sheet = nothing;

  for (const part of partsOf(sheetIds)) {
    const { parts, filters } = measure(part, nothing);
    sheet = { parts: Math.max(sheet.parts, parts), filters: Math.max(sheet.filters, filters) };
  }

  known.clear();

  return (top) => measure(top, sheet);
}

function workOf(root: ParentNode): Work {
  const measure = countWork(root);

  return Array.from(root.children, measure).reduce(plus, nothing);
}

/** Drawings of a page that together take a browser too long. The first ones may stay. */
export function heavyDrawings(page: ParentNode): readonly Element[] {
  const measure = countWork(page);
  let left = mostParts * 3;

  return Array.from(page.querySelectorAll("svg")).filter((drawing) => {
    if (drawing.parentElement?.closest("svg") != null) return false;
    const { parts } = measure(drawing);

    if (parts > mostParts || parts > left) return true;
    left -= parts;

    return false;
  });
}

/** Whether a browser can draw everything under an element without a noticeable wait. */
export const isLightDrawing = (root: ParentNode) => workOf(root).parts <= mostParts;

/** Estimated milliseconds that a drawing of this size takes. */
export function drawingTime(
  root: ParentNode,
  { width, height }: { readonly width: number; readonly height: number },
): number {
  const { parts, filters } = workOf(root);

  return parts / 50 + (filters * width * height) / 1_000_000;
}
