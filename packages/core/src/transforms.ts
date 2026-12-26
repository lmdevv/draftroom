export type Matrix2D = {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
};

export type LayerTransform = {
  readonly rotation: number;
  readonly flipX?: boolean;
  readonly flipY?: boolean;
};

export type ParsedLayerTransform = {
  readonly rotation: number;
  readonly flipX: boolean;
  readonly flipY: boolean;
};

/** Identity 2x2 linear transform. */
export const identityMatrix: Matrix2D = { a: 1, b: 0, c: 0, d: 1 };

const ANGLE_EPSILON = 1e-9;

function cleanZero(value: number): number {
  return Math.abs(value) < ANGLE_EPSILON ? 0 : value;
}

function cleanAngle(degrees: number): number {
  const nearest = Math.round(degrees);

  if (Math.abs(degrees - nearest) < ANGLE_EPSILON) return cleanZero(nearest);

  return cleanZero(Number(degrees.toFixed(6)));
}

/** Normalize an angle produced by discrete turns or flips into `[0, 360)`. */
export function normalizeAngle(degrees: number): number {
  const wrapped = ((degrees % 360) + 360) % 360;
  const cleaned = cleanAngle(wrapped);

  return cleaned === 360 ? 0 : cleaned;
}

/** Build the 2x2 linear matrix for CSS `rotate(Rdeg) scale(sx, sy)` around the box center. */
export function layerMatrix(layer: LayerTransform): Matrix2D {
  const sx = layer.flipX === true ? -1 : 1;
  const sy = layer.flipY === true ? -1 : 1;
  const radians = (layer.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  return {
    a: cleanZero(sx * cos),
    b: cleanZero(sx * sin),
    c: cleanZero(-sy * sin),
    d: cleanZero(sy * cos),
  };
}

/** Inverse of an orthogonal (rotation + optional reflection) 2x2 matrix is its transpose. */
export function invertOrthogonal(matrix: Matrix2D): Matrix2D {
  return { a: matrix.a, b: matrix.c, c: matrix.b, d: matrix.d };
}

/** Multiply two 2x2 linear transforms (`left * right`). */
export function mulMatrix(left: Matrix2D, right: Matrix2D): Matrix2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
  };
}

/** Apply a 2x2 linear transform to a 2D vector. */
export function applyMatrix(matrix: Matrix2D, point: { readonly x: number; readonly y: number }) {
  return {
    x: matrix.a * point.x + matrix.c * point.y,
    y: matrix.b * point.x + matrix.d * point.y,
  };
}

/** Signed determinant (+1 for pure rotation, -1 for odd number of reflections). */
export function matrixDeterminant(matrix: Matrix2D): number {
  return matrix.a * matrix.d - matrix.b * matrix.c;
}

/** Decompose an orthogonal 2x2 matrix into rotation and reflection flags. */
export function decomposeOrthogonal(matrix: Matrix2D): ParsedLayerTransform {
  const det = matrixDeterminant(matrix);

  if (det >= 0) {
    const rotation = cleanAngle((Math.atan2(matrix.b, matrix.a) * 180) / Math.PI);

    return { rotation, flipX: false, flipY: false };
  }

  // Prefer flipY over 180deg + flipX when the transform is an exact vertical reflection.
  if (Math.abs(matrix.a - 1) < 1e-6 && Math.abs(matrix.d + 1) < 1e-6 && Math.abs(matrix.b) < 1e-6) {
    return { rotation: 0, flipX: false, flipY: true };
  }

  const rotation = cleanAngle((Math.atan2(-matrix.b, -matrix.a) * 180) / Math.PI);

  return { rotation, flipX: true, flipY: false };
}

/** Format CSS `transform` preserving legacy `"rotate(Rdeg)"` when unflipped. */
export function layerTransformCss(layer: LayerTransform): string {
  const rotate = "rotate(" + String(layer.rotation) + "deg)";
  const flipX = layer.flipX === true;
  const flipY = layer.flipY === true;

  if (!flipX && !flipY) return rotate;

  return rotate + " scale(" + (flipX ? "-1" : "1") + ", " + (flipY ? "-1" : "1") + ")";
}

/** Counter-flip CSS transform used to keep selection overlays unmirrored on flipped layers. */
export function layerFlipCss(layer: Pick<LayerTransform, "flipX" | "flipY">): string | undefined {
  const flipX = layer.flipX === true;
  const flipY = layer.flipY === true;

  if (!flipX && !flipY) return undefined;

  return "scale(" + (flipX ? "-1" : "1") + ", " + (flipY ? "-1" : "1") + ")";
}

/** Format an SVG `transform` attribute matching CSS `rotate(Rdeg) scale(sx, sy)` around center. */
export function layerSvgTransform(
  layer: LayerTransform & { readonly width: number; readonly height: number },
  x: number,
  y: number,
): string {
  const cx = layer.width / 2;
  const cy = layer.height / 2;
  const flipX = layer.flipX === true;
  const flipY = layer.flipY === true;

  if (!flipX && !flipY) {
    return "translate(" + [x, y].join(" ") + ") rotate(" + [layer.rotation, cx, cy].join(" ") + ")";
  }

  return (
    "translate(" +
    [x, y].join(" ") +
    ") translate(" +
    [cx, cy].join(" ") +
    ") rotate(" +
    String(layer.rotation) +
    ") scale(" +
    [flipX ? -1 : 1, flipY ? -1 : 1].join(" ") +
    ") translate(" +
    [-cx, -cy].join(" ") +
    ")"
  );
}

function parseAngle(raw: string): number | undefined {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(deg|rad|turn|grad)?$/i.exec(raw.trim());

  if (match?.[1] === undefined) return undefined;
  const value = Number.parseFloat(match[1]);

  if (!Number.isFinite(value)) return undefined;
  const unit = (match[2] ?? "deg").toLowerCase();

  switch (unit) {
    case "deg":
      return value;
    case "rad":
      return (value * 180) / Math.PI;
    case "turn":
      return value * 360;
    case "grad":
      return value * 0.9;
    default:
      return undefined;
  }
}

function parseUnitScale(raw: string): 1 | -1 | undefined {
  const value = Number.parseFloat(raw.trim());

  if (!Number.isFinite(value)) return undefined;

  if (Math.abs(value - 1) < 1e-6) return 1;

  if (Math.abs(value + 1) < 1e-6) return -1;

  return undefined;
}

const directPattern = /^rotate\(\s*([^)]+?)\s*\)(?:\s+scale\(\s*([^,)]+?)\s*,\s*([^)]+?)\s*\))?$/i;

const fnPattern = /([a-zA-Z]+)\(([^)]*)\)/g;

/** Parse CSS `transform` strings containing orthogonal `rotate`, `scale`, `scaleX`, `scaleY`, or `matrix`. */
export function parseLayerTransformCss(raw: string): ParsedLayerTransform | undefined {
  const trimmed = raw.trim();

  if (trimmed === "" || trimmed.toLowerCase() === "none")
    return { rotation: 0, flipX: false, flipY: false };

  // Preserve exact rotation + flipX/flipY representation from our own serialized CSS.
  const direct = directPattern.exec(trimmed);

  if (direct?.[1] !== undefined) {
    const rotation = parseAngle(direct[1]);

    if (rotation !== undefined) {
      if (direct[2] === undefined)
        return { rotation: cleanAngle(rotation), flipX: false, flipY: false };
      const sx = parseUnitScale(direct[2]);
      const sy = direct[3] === undefined ? undefined : parseUnitScale(direct[3]);

      if (sx !== undefined && sy !== undefined) {
        return { rotation: cleanAngle(rotation), flipX: sx === -1, flipY: sy === -1 };
      }
    }
  }

  let matrix = identityMatrix;
  let consumed = 0;

  for (const match of trimmed.matchAll(fnPattern)) {
    const full = match[0];
    const name = match[1]?.toLowerCase();
    const argsRaw = match[2] ?? "";
    const start = match.index;

    if (trimmed.slice(consumed, start).trim() !== "") return undefined;
    consumed = start + full.length;

    const args = argsRaw
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");

    if (name === "rotate" && args.length === 1 && args[0] !== undefined) {
      const deg = parseAngle(args[0]);

      if (deg === undefined) return undefined;
      matrix = mulMatrix(matrix, layerMatrix({ rotation: deg }));
    } else if (
      name === "scale" &&
      (args.length === 1 || args.length === 2) &&
      args[0] !== undefined
    ) {
      const sx = parseUnitScale(args[0]);
      const sy = args[1] === undefined ? sx : parseUnitScale(args[1]);

      if (sx === undefined || sy === undefined) return undefined;
      matrix = mulMatrix(matrix, { a: sx, b: 0, c: 0, d: sy });
    } else if (name === "scalex" && args.length === 1 && args[0] !== undefined) {
      const sx = parseUnitScale(args[0]);

      if (sx === undefined) return undefined;
      matrix = mulMatrix(matrix, { a: sx, b: 0, c: 0, d: 1 });
    } else if (name === "scaley" && args.length === 1 && args[0] !== undefined) {
      const sy = parseUnitScale(args[0]);

      if (sy === undefined) return undefined;
      matrix = mulMatrix(matrix, { a: 1, b: 0, c: 0, d: sy });
    } else if (name === "matrix" && args.length === 6) {
      const nums = args.map((item) => Number.parseFloat(item));

      if (nums.some((n) => !Number.isFinite(n))) return undefined;
      const [a = 1, b = 0, c = 0, d = 1] = nums;
      const col1 = Math.hypot(a, b);
      const col2 = Math.hypot(c, d);
      const dot = a * c + b * d;

      if (Math.abs(col1 - 1) > 1e-4 || Math.abs(col2 - 1) > 1e-4 || Math.abs(dot) > 1e-4)
        return undefined;
      matrix = mulMatrix(matrix, { a, b, c, d });
    } else {
      return undefined;
    }
  }

  if (consumed === 0 || trimmed.slice(consumed).trim() !== "") return undefined;

  return decomposeOrthogonal(matrix);
}

const horizontalOrigins: ReadonlyMap<string, number> = new Map([
  ["left", 0],
  ["center", 0.5],
  ["right", 1],
]);

const verticalOrigins: ReadonlyMap<string, number> = new Map([
  ["top", 0],
  ["center", 0.5],
  ["bottom", 1],
]);

function originOffset(
  token: string,
  length: number,
  keywords: ReadonlyMap<string, number>,
): number | undefined {
  const share = keywords.get(token);

  if (share !== undefined) return share * length;
  const value = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(px|%)?$/.exec(token);

  if (value?.[1] === undefined) return undefined;
  const amount = Number(value[1]);

  if (value[2] === "%") return (amount / 100) * length;

  return value[2] === "px" || amount === 0 ? amount : undefined;
}

/**
 * Layers always turn and flip about their center. Returns how far to move a box whose CSS uses
 * another `transform-origin` so it lands in the same place, or `undefined` for an origin that
 * cannot be resolved to pixels.
 */
export function transformOriginShift(
  origin: string,
  size: { readonly width: number; readonly height: number },
  transform: LayerTransform,
): { readonly x: number; readonly y: number } | undefined {
  const still = { x: 0, y: 0 };
  const matrix = layerMatrix(transform);
  const unmoved = applyMatrix(matrix, { x: 1, y: 2 });

  if (Math.abs(unmoved.x - 1) < 1e-9 && Math.abs(unmoved.y - 2) < 1e-9) return still;
  const tokens = origin.trim().toLowerCase().split(/\s+/);
  const [first = "", second] = tokens;

  if (first === "") return still;
  const swapped = first === "top" || first === "bottom" || second === "left" || second === "right";
  const x = originOffset(swapped ? (second ?? "center") : first, size.width, horizontalOrigins);
  const y = originOffset(swapped ? first : (second ?? "center"), size.height, verticalOrigins);

  if (x === undefined || y === undefined) return undefined;
  const fromCenter = { x: x - size.width / 2, y: y - size.height / 2 };
  const turned = applyMatrix(matrix, fromCenter);

  return { x: tidy(fromCenter.x - turned.x), y: tidy(fromCenter.y - turned.y) };
}

/** Drop floating-point noise from sine and cosine, including negative zero. */
function tidy(value: number): number {
  return Math.round(value * 1000) / 1000 + 0;
}
