import { Predicate } from "effect";
import { clampVectorizeOptions, vectorizePixels, type VectorizeResult } from "./vectorize-core.ts";

type VectorizeWorkerResponse =
  | { readonly ok: true; readonly result: VectorizeResult }
  | { readonly ok: false; readonly reason: string };

function reply(response: VectorizeWorkerResponse) {
  globalThis.postMessage(response, { transfer: [] });
}

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  const value = event.data;

  if (
    !Predicate.isObject(value) ||
    !Predicate.hasProperty(value, "rgba") ||
    !(value.rgba instanceof ArrayBuffer) ||
    !Predicate.hasProperty(value, "width") ||
    !Predicate.isNumber(value.width) ||
    !Predicate.hasProperty(value, "height") ||
    !Predicate.isNumber(value.height) ||
    !Predicate.hasProperty(value, "options") ||
    !Predicate.isObject(value.options)
  ) {
    reply({ ok: false, reason: "Invalid vectorize payload" });

    return;
  }

  const rawOpts = value.options;

  const colors =
    Predicate.hasProperty(rawOpts, "colors") && Predicate.isNumber(rawOpts.colors)
      ? rawOpts.colors
      : undefined;

  const detail =
    Predicate.hasProperty(rawOpts, "detail") && Predicate.isNumber(rawOpts.detail)
      ? rawOpts.detail
      : undefined;

  const ignoreBackground =
    Predicate.hasProperty(rawOpts, "ignoreBackground") &&
    Predicate.isBoolean(rawOpts.ignoreBackground)
      ? rawOpts.ignoreBackground
      : undefined;

  const maxPoints =
    Predicate.hasProperty(rawOpts, "maxPoints") && Predicate.isNumber(rawOpts.maxPoints)
      ? rawOpts.maxPoints
      : undefined;

  const options = clampVectorizeOptions({
    ...(colors !== undefined && { colors }),
    ...(detail !== undefined && { detail }),
    ...(ignoreBackground !== undefined && { ignoreBackground }),
    ...(maxPoints !== undefined && { maxPoints }),
  });

  try {
    const pixels = new Uint8ClampedArray(value.rgba);
    const result = vectorizePixels(pixels, value.width, value.height, options);
    reply({ ok: true, result });
  } catch {
    reply({ ok: false, reason: "Vectorization failed" });
  }
});

globalThis.addEventListener("messageerror", () => {
  reply({ ok: false, reason: "Vectorization message failed" });
});
