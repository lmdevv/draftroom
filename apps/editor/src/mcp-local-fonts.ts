import { Effect, Schema } from "effect";
import type { LocalFace } from "./mcp-fonts.ts";

export type FontAccess =
  | { readonly status: "off" | "requesting" | "unavailable" }
  | { readonly status: "shared"; readonly faces: readonly LocalFace[] };

const browser: Window & {
  queryLocalFonts?: () => Promise<readonly { readonly family: unknown; readonly style: unknown }[]>;
} = window;

const decodeFaces = Schema.decodeUnknownEffect(
  Schema.NonEmptyArray(Schema.Struct({ family: Schema.NonEmptyString, style: Schema.String })),
);

/** FontData exposes prototype getters and access to the font files. Keep only the two labels. */
export const requestLocalFaces = Effect.tryPromise({
  try: async () => {
    const fonts = await browser.queryLocalFonts?.();

    return fonts?.map(({ family, style }) => ({ family, style }));
  },
  catch: () => "FontAccessDenied" as const,
}).pipe(Effect.flatMap(decodeFaces));
