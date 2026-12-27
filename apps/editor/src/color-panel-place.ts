/** A rectangle in the window. */
export type Box = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

type Size = { readonly width: number; readonly height: number };

type Point = { readonly left: number; readonly top: number };

/** What the picker is placed by. */
export type PanelSurroundings = {
  readonly view: Size;
  /** The swatch that opened the picker. */
  readonly anchor?: Box;
  /** The side panel that holds the swatch, and the side of the window it is on. */
  readonly panel?: { readonly side: "left" | "right"; readonly box: Box };
  /** The things that must stay visible for a swatch on the canvas, with the edited one first. */
  readonly avoid: readonly Box[];
};

const margin = 8;

const gap = 10;

function overlap(left: Box, right: Box): number {
  const width =
    Math.min(left.left + left.width, right.left + right.width) - Math.max(left.left, right.left);

  const height =
    Math.min(left.top + left.height, right.top + right.height) - Math.max(left.top, right.top);

  return Math.max(0, width) * Math.max(0, height);
}

/** Place the picker beside its side panel, or where it hides the least of what is being edited. */
export function placePanel(size: Size, { view, anchor, panel, avoid }: PanelSurroundings): Point {
  const inside = ({ left, top }: Point): Point => ({
    left: Math.round(Math.max(margin, Math.min(left, view.width - size.width - margin))),
    top: Math.round(Math.max(margin, Math.min(top, view.height - size.height - margin))),
  });

  if (panel !== undefined) {
    return inside({
      left:
        panel.side === "right"
          ? panel.box.left - size.width - gap
          : panel.box.left + panel.box.width + gap,
      top: (anchor?.top ?? panel.box.top + 48) - 12,
    });
  }

  const start = anchor ?? { left: view.width - size.width, top: 60, width: 0, height: 0 };
  const edited = avoid[0] ?? start;
  const middle = start.left + (start.width - size.width) / 2;

  const spots: readonly Point[] = [
    { left: edited.left + edited.width + gap, top: edited.top },
    { left: edited.left - size.width - gap, top: edited.top },
    { left: middle, top: edited.top + edited.height + gap },
    { left: middle, top: edited.top - size.height - gap },
    { left: middle, top: start.top + start.height + gap },
    { left: middle, top: start.top - size.height - gap },
    { left: view.width - size.width - margin, top: margin },
    { left: margin, top: margin },
    { left: view.width - size.width - margin, top: view.height - size.height - margin },
    { left: margin, top: view.height - size.height - margin },
  ].map(inside);

  const hidden = (spot: Point) =>
    avoid.reduce((sum, box) => sum + overlap({ ...spot, ...size }, box), 0);

  return spots.reduce((best, spot) => (hidden(spot) < hidden(best) ? spot : best));
}
