import type { WebSnapshotRect } from "@draftroom/core";

/** The part of a transform that turns and sizes a box. Its place already shows in the page. */
export type Linear = {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
};

/**
 * How the space of an element relates to the screen. `turn` holds the rotations and mirrorings,
 * `scale` the sizes. Layers can be turned but not scaled, so a scale goes into every size.
 */
export type Space = {
  readonly turn: Linear;
  readonly scale: number;
  /** Size of a pixel of this document in the snapshot. Differs from one inside a scaled frame. */
  readonly pixel: number;
  /** Middle of the box on the screen. */
  readonly screenX: number;
  readonly screenY: number;
  /** Middle of the box in the snapshot. */
  readonly x: number;
  readonly y: number;
};

type Point = { readonly x: number; readonly y: number };

/** Transform of one element, split into what a layer can do and what it cannot. */
export type Turn = {
  readonly turn: Linear;
  readonly scale: number;
  readonly rotation: number;
  readonly flipX: boolean;
  /** Skewed, stretched or three-dimensional. */
  readonly unsupported: boolean;
};

export const upright: Linear = { a: 1, b: 0, c: 0, d: 1 };

/** A page can name any size, and calculations with huge ones end in no number at all. */
const farthest = 1e7;

export function round(value: number): number {
  if (Number.isNaN(value)) return 0;
  const rounded = Math.round(Math.min(farthest, Math.max(-farthest, value)) * 100) / 100;

  return Object.is(rounded, -0) ? 0 : rounded;
}

export function multiply(m: Linear, n: Linear): Linear {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
  };
}

/** The inverse of a rotation or a mirroring is its transpose. */
const undo = ({ a, b, c, d }: Linear): Linear => ({ a, b: c, c: b, d });

const apply = ({ a, b, c, d }: Linear, { x, y }: Point): Point => ({
  x: a * x + c * y,
  y: b * x + d * y,
});

const none: Turn = { turn: upright, scale: 1, rotation: 0, flipX: false, unsupported: false };

const tolerance = 1e-3;

const plain = (value: string) => value === "" || value === "none";

/** Split the transform of an element. `scale` and `rotate` are properties of their own. */
export function readTurn(style: CSSStyleDeclaration): Turn {
  const { transform } = style;
  const rotate = style.getPropertyValue("rotate");
  const scale = style.getPropertyValue("scale");

  if (plain(transform) && plain(rotate) && plain(scale)) return none;
  const matrix = new DOMMatrix(plain(transform) ? undefined : transform);
  const angle = /^(-?[\d.]+(?:e-?\d+)?)deg$/.exec(rotate)?.[1];
  const factors = plain(scale) ? [1] : scale.split(" ").map(Number);
  const flat = matrix.is2D && (plain(rotate) || angle !== undefined) && factors.length <= 2;
  const turned = (Number(angle ?? 0) * Math.PI) / 180;
  const [scaleX = 1, scaleY = scaleX] = factors;

  const total = multiply(
    multiply(
      { a: Math.cos(turned), b: Math.sin(turned), c: -Math.sin(turned), d: Math.cos(turned) },
      { a: scaleX, b: 0, c: 0, d: scaleY },
    ),
    matrix,
  );

  const size = Math.hypot(total.a, total.b);
  const other = Math.hypot(total.c, total.d);

  const even =
    size > tolerance &&
    Math.abs(size - other) < tolerance * size * 2 &&
    Math.abs(total.a * total.c + total.b * total.d) < tolerance * size * size * 2;

  if (!flat || !even) {
    const stretched = Math.abs(total.b) < tolerance && Math.abs(total.c) < tolerance;

    return { ...none, scale: flat && stretched && other > 0 ? other : 1, unsupported: true };
  }

  const turn = {
    a: total.a / size,
    b: total.b / size,
    c: total.c / size,
    d: total.d / size,
  };

  const flipX = turn.a * turn.d - turn.b * turn.c < 0;

  const rotation = round(
    (Math.atan2(flipX ? -turn.b : turn.b, flipX ? -turn.a : turn.a) * 180) / Math.PI,
  );

  return {
    turn,
    scale: size,
    rotation: rotation === -180 ? 180 : rotation,
    flipX,
    unsupported: false,
  };
}

const isUpright = ({ a, b, c, d }: Linear) =>
  Math.abs(a - 1) < tolerance &&
  Math.abs(d - 1) < tolerance &&
  Math.abs(b) < tolerance &&
  Math.abs(c) < tolerance;

/** Screen box moved into the space of its parent. `size` is the box before any turn. */
export function placeBox(
  box: DOMRect,
  parent: Space,
  size: { readonly width: number; readonly height: number } = {
    width: box.width * parent.pixel,
    height: box.height * parent.pixel,
  },
): WebSnapshotRect {
  const middle = apply(undo(parent.turn), {
    x: (box.x + box.width / 2 - parent.screenX) * parent.pixel,
    y: (box.y + box.height / 2 - parent.screenY) * parent.pixel,
  });

  return {
    x: round(parent.x + middle.x - size.width / 2),
    y: round(parent.y + middle.y - size.height / 2),
    width: round(size.width),
    height: round(size.height),
  };
}

/** Space inside an element, for the places of its children. */
export function enter(parent: Space, own: Turn, box: DOMRect, rect: WebSnapshotRect): Space {
  return {
    turn: isUpright(own.turn) ? parent.turn : multiply(parent.turn, own.turn),
    scale: parent.scale * own.scale,
    pixel: parent.pixel,
    screenX: box.x + box.width / 2,
    screenY: box.y + box.height / 2,
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  };
}

export const isTurned = (turn: Linear) => !isUpright(turn);

/**
 * Size of a line of text before it was turned. The screen only gives the box around the turned
 * line, and the height of the letters is known from the font.
 */
export function unturnedSize(box: DOMRect, turn: Linear, height: number) {
  const across = Math.abs(turn.a);
  const along = Math.abs(turn.b);

  const width =
    across >= along
      ? (box.width - height * along) / across
      : (box.height - height * across) / along;

  return { width: Math.max(1, width), height };
}
