import { Schema } from "effect";

const handle = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });

/** Tangent handles are offsets from an anchor in the original path coordinate space. */
const anchor = Schema.Struct({
  ...handle.fields,
  incoming: Schema.optionalKey(handle),
  outgoing: Schema.optionalKey(handle),
});

export type Anchor = typeof anchor.Type;

const extent = Schema.Finite.check(Schema.isGreaterThan(0));

const contour = Schema.Struct({
  closed: Schema.Boolean,
  nodes: Schema.Array(anchor).check(Schema.isMinLength(2)),
});

function validContour(value: typeof contour.Type) {
  return !value.closed || value.nodes.length >= 3;
}

/** Contours in a compound path share a viewport, fill rule and stroke. */
export const VectorPath = Schema.Struct({
  width: extent,
  height: extent,
  ...contour.fields,
  subpaths: Schema.optionalKey(Schema.Array(contour.check(Schema.makeFilter(validContour)))),
  fillRule: Schema.optionalKey(Schema.Literals(["evenodd", "nonzero"])),
  lineCap: Schema.optionalKey(Schema.Literals(["butt", "round", "square"])),
  lineJoin: Schema.optionalKey(Schema.Literals(["round", "bevel", "miter"])),
  vectorEffect: Schema.optionalKey(Schema.Literals(["none", "non-scaling-stroke"])),
}).check(Schema.makeFilter(validContour));

export type VectorPath = typeof VectorPath.Type;
