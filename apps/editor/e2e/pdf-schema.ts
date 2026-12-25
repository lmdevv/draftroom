import { Schema } from "effect";

/** Decode an MCP `export_combined_pdf` tool response into its validated PDF resource envelope. */
export const decodeMcpPdfResponse = Schema.decodeUnknownSync(
  Schema.Struct({
    isError: Schema.Literal(false),
    content: Schema.Tuple([
      Schema.Struct({
        type: Schema.Literal("resource"),
        resource: Schema.Struct({
          mimeType: Schema.Literal("application/pdf"),
          uri: Schema.String,
          blob: Schema.NonEmptyString,
        }),
      }),
    ]),
  }),
);
