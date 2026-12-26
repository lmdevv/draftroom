import createLibheif from "libheif-js/libheif-wasm/libheif-bundle.mjs";

const maxHeicDimension = 16_384;

const maxHeicPixels = 16 * 1024 * 1024;

type WorkerFailureReason = "DamagedFile" | "ImageTooLarge";

type WorkerResponse =
  | {
      readonly ok: true;
      readonly width: number;
      readonly height: number;
      readonly rgba: ArrayBuffer;
    }
  | {
      readonly ok: false;
      readonly reason: WorkerFailureReason;
    };

function reply(response: WorkerResponse) {
  globalThis.postMessage(response, { transfer: response.ok ? [response.rgba] : [] });
}

async function decodeHeicBuffer(buffer: ArrayBuffer): Promise<void> {
  try {
    const libheif = createLibheif();
    const decoder = new libheif.HeifDecoder();
    const images = decoder.decode(new Uint8Array(buffer));

    if (images.length === 0) {
      reply({ ok: false, reason: "DamagedFile" });

      return;
    }

    const primary = images.find((entry) => entry.is_primary()) ?? images[0];

    if (primary === undefined) {
      reply({ ok: false, reason: "DamagedFile" });

      return;
    }

    try {
      // libheif applies ISOBMFF irot/imir transformations once during decode and reports final size.
      const width = primary.get_width();
      const height = primary.get_height();

      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        reply({ ok: false, reason: "DamagedFile" });

        return;
      }

      if (width > maxHeicDimension || height > maxHeicDimension || width * height > maxHeicPixels) {
        reply({ ok: false, reason: "ImageTooLarge" });

        return;
      }

      const rgba = new Uint8ClampedArray(width * height * 4);

      const rendered = await new Promise<boolean>((resolve) => {
        primary.display({ data: rgba, width, height }, (displayData) => {
          resolve(displayData !== null);
        });
      });

      if (!rendered) {
        reply({ ok: false, reason: "DamagedFile" });

        return;
      }

      reply({ ok: true, width, height, rgba: rgba.buffer });
    } finally {
      for (const entry of images) {
        try {
          entry.free();
        } catch {
          // Ignore cleanup errors on damaged handles.
        }
      }
    }
  } catch {
    reply({ ok: false, reason: "DamagedFile" });
  }
}

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  const data = event.data;

  if (!(data instanceof ArrayBuffer) || data.byteLength === 0) {
    reply({ ok: false, reason: "DamagedFile" });

    return;
  }

  void decodeHeicBuffer(data);
});

globalThis.addEventListener("messageerror", () => {
  reply({ ok: false, reason: "DamagedFile" });
});
