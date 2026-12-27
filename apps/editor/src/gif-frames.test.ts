import { describe, expect, it } from "vitest";
import { encode } from "effect/encoding/Base64";
import { encodeGif } from "./gif-encoder.ts";
import { LayerId, newLayer } from "@draftroom/core";
import {
  decodeAnimatedGif,
  decodeGifBytesPure,
  gifFrameAtTime,
  hasMovingGif,
} from "./gif-frames.ts";

const palette = [
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#ffff00",
  "#ff00ff",
  "#00ffff",
  "#ffffff",
  "#000000",
] as const;

const filled = (frames: number) => {
  const bytes = encodeGif({
    width: 40,
    height: 40,
    frames,
    delay: 100,
    palette,
    render: (index) => new Uint8Array(1600).map((_value, pixel) => (pixel + index) % 8),
  });

  return {
    ...newLayer(LayerId.make("gif"), "Text", { x: 0, y: 0, width: 40, height: 40 }),
    fill: {
      kind: "image" as const,
      src: "data:image/gif;base64," + encode(bytes),
      width: 40,
      height: 40,
      fit: "fill" as const,
    },
  };
};

describe("gif-frames", () => {
  it("decodes multi-frame GIF89a bytes and selects the exact frame for each timestamp", async () => {
    const bytes = encodeGif({
      width: 8,
      height: 6,
      frames: 3,
      delay: 100,
      palette,
      render: (index) => new Uint8Array(48).fill(index),
    });

    const timeline = decodeGifBytesPure(bytes);
    expect(timeline).toBeDefined();
    expect(timeline?.frames.length).toBe(3);
    expect(timeline?.totalDurationMs).toBe(300);
    expect(timeline?.loopCount).toBe(0);

    const dataUrl = "data:image/gif;base64," + encode(bytes);
    const decoded = await decodeAnimatedGif(dataUrl);
    expect(decoded?.frames.length).toBe(3);

    if (decoded === undefined) throw new Error("Expected decoded GIF timeline");

    const f0 = gifFrameAtTime(decoded, 0);
    const f1 = gifFrameAtTime(decoded, 150);
    const f2 = gifFrameAtTime(decoded, 250);
    const fWrap = gifFrameAtTime(decoded, 450);

    expect(f0.startsWith("data:image/png;base64,")).toBe(true);
    expect(f0).not.toBe(f1);
    expect(f1).not.toBe(f2);
    expect(fWrap).toBe(f1);
  });

  it("tells a moving GIF fill from a still one", () => {
    expect(hasMovingGif([filled(1)])).toBe(false);
    expect(hasMovingGif([filled(2)])).toBe(true);
    expect(hasMovingGif([{ ...filled(2), fillEnabled: false }])).toBe(false);
  });

  it("returns undefined for static single-frame GIFs and invalid bytes", () => {
    const single = encodeGif({
      width: 4,
      height: 4,
      frames: 1,
      delay: 100,
      palette,
      render: () => new Uint8Array(16).fill(0),
    });

    expect(decodeGifBytesPure(single)).toBeUndefined();
    expect(decodeGifBytesPure(new Uint8Array([0, 1, 2, 3]))).toBeUndefined();
  });
});
