import type { Linear } from "./geometry.ts";

export type TextLine = { readonly start: number; readonly box: DOMRect };

function join(first: DOMRect, second: DOMRect): DOMRect {
  const x = Math.min(first.left, second.left);
  const y = Math.min(first.top, second.top);

  return new DOMRect(
    x,
    y,
    Math.max(first.right, second.right) - x,
    Math.max(first.bottom, second.bottom) - y,
  );
}

/** Several pieces stand on one line when their middles do, seen along the direction of the text. */
function joinLines(rects: Iterable<DOMRect>, turn: Linear): DOMRect[] {
  const lines: { box: DOMRect; middle: number }[] = [];

  for (const box of rects) {
    if (box.width <= 0 || box.height <= 0) continue;
    const middle = turn.c * (box.x + box.width / 2) + turn.d * (box.y + box.height / 2);
    const last = lines.at(-1);

    if (last !== undefined && Math.abs(last.middle - middle) < Math.min(box.height, box.width) / 2)
      last.box = join(last.box, box);
    else lines.push({ box, middle });
  }

  return lines.map(({ box }) => box);
}

let shared: Range | undefined;

/**
 * The one range that measures and copies texts. A browser updates every range that exists on each
 * change of its document, so a new one for each text makes a long page slow.
 */
export function textRange(): Range {
  shared ??= new Range();

  return shared;
}

/** Width of the space in front of the first letter. At the start of a line it has none. */
export function leadingSpace(node: Text, from: number, to: number): number {
  const spaces = /^\s*/.exec(node.data.slice(from, to))?.[0].length ?? 0;

  if (spaces === 0 || spaces === to - from) return 0;
  const range = textRange();
  range.setStart(node, from);
  range.setEnd(node, from + spaces);

  return Math.max(0, ...Array.from(range.getClientRects(), ({ width }) => width));
}

/** Width of the space behind the last letter, which a page only draws in front of other content. */
export function trailingSpace(node: Text, from: number, to: number): number {
  const spaces = /\s*$/.exec(node.data.slice(from, to))?.[0].length ?? 0;

  if (spaces === 0 || spaces === to - from) return 0;
  const range = textRange();
  range.setStart(node, to - spaces);
  range.setEnd(node, to);

  return Math.max(0, ...Array.from(range.getClientRects(), ({ width }) => width));
}

/**
 * Find the lines of a text and the character each one starts with. The browser only tells the
 * boxes, so each start is found by asking for shorter and shorter parts of the text. A part never
 * reaches past the next line, which keeps a long text fast.
 *
 * @param most - Lines beyond this number are left out.
 */
export function textLines(
  node: Text,
  { length, turn, most }: { readonly length: number; readonly turn: Linear; readonly most: number },
): readonly TextLine[] {
  const range = textRange();

  const linesOf = (from: number, to: number) => {
    range.setStart(node, from);
    range.setEnd(node, to);

    return joinLines(range.getClientRects(), turn);
  };

  const boxes = linesOf(0, length);
  const lines: TextLine[] = [];
  const usual = Math.max(1, Math.ceil(length / Math.max(1, boxes.length)));
  let start = 0;

  for (const [index, box] of boxes.slice(0, most).entries()) {
    if (index > 0) {
      let before = start;
      let step = usual;
      let after = Math.min(length, start + step);

      while (after < length && linesOf(start, after).length < 2) {
        before = after;
        step *= 2;
        after = Math.min(length, after + step);
      }

      while (after - before > 1) {
        const middle = Math.floor((before + after) / 2);

        if (linesOf(start, middle).length < 2) before = middle;
        else after = middle;
      }

      start = after - 1;
    }

    lines.push({ start, box });
  }

  return lines;
}
