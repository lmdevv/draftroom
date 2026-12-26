import { Schema } from "effect";

/** Typed failure modes for HEIC and HEIF image decoding. */
export class HeicFailure extends Schema.TaggedError<
  HeicFailure,
  { readonly brand: unique symbol }
>()("HeicFailure", {
  code: Schema.Literals([
    "FileTooLarge",
    "ImageTooLarge",
    "Timeout",
    "DamagedFile",
    "SystemDecoderMissing",
  ]),
  reason: Schema.String,
}) {}

/** Build the failure for one code with the message shown to the user. */
export function heicFailure(code: HeicFailure["code"]): HeicFailure {
  switch (code) {
    case "FileTooLarge":
      return new HeicFailure({ code, reason: "HEIC image is too large (maximum 25 MB)." });
    case "ImageTooLarge":
      return new HeicFailure({
        code,
        reason: "HEIC image dimensions exceed the maximum supported size.",
      });
    case "Timeout":
      return new HeicFailure({ code, reason: "Timed out decoding HEIC image." });
    case "DamagedFile":
      return new HeicFailure({
        code,
        reason: "Could not decode HEIC image. The file appears damaged or unsupported.",
      });
    case "SystemDecoderMissing":
      return new HeicFailure({
        code,
        reason:
          "This browser can't open HEIC photos. Try Chrome on a Mac, or convert the photo to JPEG first.",
      });
  }

  return code satisfies never;
}
