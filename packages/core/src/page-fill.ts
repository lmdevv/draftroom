import { Schema } from "effect";
import { Color } from "./color.ts";
import { ColorTokenId } from "./token-ids.ts";

const pageOpacity = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

/** Optional per-page canvas background color and opacity. */
export const PageFill = Schema.Struct({
  color: Color,
  colorToken: Schema.optionalKey(ColorTokenId),
  opacity: pageOpacity,
});

/** Validated per-page canvas background fill. */
export type PageFill = typeof PageFill.Type;

/** Paper's default page background fill when none is stored on a page. */
export const defaultPageFill: PageFill = { color: "#eeeeee", opacity: 1 };

/** Equivalence check for comparing two page fill definitions. */
export const samePageFill = Schema.toEquivalence(PageFill);

/** Resolve the editable fill shown in the inspector, falling back to Paper's default. */
export function pageFillOf(fill: PageFill | undefined): PageFill {
  return fill ?? defaultPageFill;
}
