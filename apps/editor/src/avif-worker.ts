import encode from "@jsquash/avif/encode.js";

function reply(bytes: ArrayBuffer | null) {
  globalThis.postMessage(bytes, { transfer: bytes === null ? [] : [bytes] });
}

async function encodeFrame(pixels: ImageData) {
  try {
    // Encode paint at interactive speed and keep the alpha plane lossless.
    const bytes = await encode(pixels, { speed: 8, quality: 85, qualityAlpha: 100 });
    reply(bytes);
  } catch {
    reply(null);
  }
}

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  const pixels = event.data;

  // The encoder reads the whole buffer, including any bytes outside a subarray.
  if (
    !(pixels instanceof ImageData) ||
    !(pixels.data instanceof Uint8ClampedArray) ||
    pixels.data.byteLength !== pixels.width * pixels.height * 4 ||
    pixels.data.buffer.byteLength !== pixels.data.byteLength
  ) {
    reply(null);

    return;
  }

  void encodeFrame(pixels);
});

globalThis.addEventListener("messageerror", () => reply(null));
