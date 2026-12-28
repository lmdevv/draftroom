import { describe, expect, it } from "vitest";
import { createWebmMuxer } from "./webm-muxer.ts";

function containsAscii(bytes: Uint8Array, text: string): boolean {
  const needle = Array.from(text, (ch) => ch.charCodeAt(0));

  for (let i = 0; i <= bytes.length - needle.length; i += 1) {
    let match = true;

    for (let j = 0; j < needle.length; j += 1) {
      if (bytes[i + j] !== needle[j]) {
        match = false;
        break;
      }
    }

    if (match) return true;
  }

  return false;
}

function countOccurrences(bytes: Uint8Array, pattern: readonly number[]): number {
  let count = 0;

  for (let i = 0; i <= bytes.length - pattern.length; i += 1) {
    let match = true;

    for (let j = 0; j < pattern.length; j += 1) {
      if (bytes[i + j] !== pattern[j]) {
        match = false;
        break;
      }
    }

    if (match) count += 1;
  }

  return count;
}

describe("webm-muxer", () => {
  it("writes EBML header, webm doctype, video track metadata, and SimpleBlock clusters", () => {
    const muxer = createWebmMuxer({
      codec: "vp9",
      width: 320,
      height: 180,
      fps: 30,
    });

    muxer.addSample({
      data: Uint8Array.from([0x82, 0x49, 0x83, 0x42]),
      timestampMs: 0,
      durationMs: 33.33,
      isKeyframe: true,
    });
    muxer.addSample({
      data: Uint8Array.from([0x86, 0x01, 0x02, 0x03]),
      timestampMs: 33.33,
      durationMs: 33.33,
      isKeyframe: false,
    });

    const bytes = muxer.finalizeBytes();

    // EBML header magic 0x1A 0x45 0xDF 0xA3
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(containsAscii(bytes, "webm")).toBe(true);
    expect(containsAscii(bytes, "V_VP9")).toBe(true);
    expect(containsAscii(bytes, "Draftroom")).toBe(true);
    // Segment ID 0x18 0x53 0x80 0x67 and one Cluster ID 0x1F 0x43 0xB6 0x75
    expect(countOccurrences(bytes, [0x18, 0x53, 0x80, 0x67])).toBe(1);
    expect(countOccurrences(bytes, [0x1f, 0x43, 0xb6, 0x75])).toBe(1);

    const blob = muxer.finalizeBlob();
    expect(blob.type).toBe("video/webm");
    expect(blob.size).toBe(bytes.byteLength);
  });

  it("splits long timelines into multiple clusters and encodes VP8/AV1 codec IDs", () => {
    const vp8 = createWebmMuxer({ codec: "vp8", width: 120, height: 80, fps: 10 });
    vp8.addSample({
      data: Uint8Array.from([1, 2, 3]),
      timestampMs: 0,
      durationMs: 100,
      isKeyframe: true,
    });
    vp8.addSample({
      data: Uint8Array.from([4, 5, 6]),
      timestampMs: 35_000,
      durationMs: 100,
      isKeyframe: false,
    });
    const vp8Bytes = vp8.finalizeBytes();
    expect(containsAscii(vp8Bytes, "V_VP8")).toBe(true);
    expect(countOccurrences(vp8Bytes, [0x1f, 0x43, 0xb6, 0x75])).toBe(2);

    const av1 = createWebmMuxer({ codec: "av1", width: 120, height: 80, fps: 10 });
    av1.setDescription(Uint8Array.from([0x81, 0x04, 0x0c, 0x00]));
    av1.addSample({
      data: Uint8Array.from([9, 8, 7]),
      timestampMs: 0,
      durationMs: 100,
      isKeyframe: true,
    });
    expect(containsAscii(av1.finalizeBytes(), "V_AV1")).toBe(true);
  });
});
