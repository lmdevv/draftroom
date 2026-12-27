import { Schema } from "effect";

/** The ID also forms the suffix of a CSS custom property. */
export const tokenId = Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/));

/** Branded identifier for a file-scoped color token. */
export const ColorTokenId = tokenId.pipe(Schema.brand("ColorTokenId"));

export type ColorTokenId = typeof ColorTokenId.Type;
