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

/** The original viewport stays fixed while the layer is resized. */
export const VectorPath = Schema.Struct({
  width: extent,
  height: extent,
  closed: Schema.Boolean,
  nodes: Schema.Array(anchor).check(Schema.isMinLength(2)),
}).check(Schema.makeFilter((path) => !path.closed || path.nodes.length >= 3));

export type VectorPath = typeof VectorPath.Type;
