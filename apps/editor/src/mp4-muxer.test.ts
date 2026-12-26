import { describe, expect, it } from "vitest";
import { createMp4Muxer } from "./mp4-muxer.ts";

function findTopLevelBoxes(
  bytes: Uint8Array,
): readonly { readonly type: string; readonly size: number; readonly offset: number }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: { readonly type: string; readonly size: number; readonly offset: number }[] = [];
  let offset = 0;

  while (offset + 8 <= bytes.length) {
    const size = view.getUint32(offset, false);

    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    );

    if (size < 8) break;
    boxes.push({ type, size, offset });
    offset += size;
  }

  return boxes;
}

function findAscii(bytes: Uint8Array, needle: string): number {
  const target = Array.from(needle, (ch) => ch.charCodeAt(0));

  for (let i = 0; i <= bytes.length - target.length; i += 1) {
    let match = true;

    for (let j = 0; j < target.length; j += 1) {
      if (bytes[i + j] !== target[j]) {
        match = false;
        break;
      }
    }

    if (match) return i;
  }

  return -1;
}

describe("mp4-muxer", () => {
  it("writes fast-start ftyp, moov, and mdat boxes for AVC with exact stco offset and duration", () => {
    const avcc = new Uint8Array([
      1, 0x64, 0x00, 0x1f, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x1f,
    ]);

    const muxer = createMp4Muxer({
      codec: "avc",
      codecString: "avc1.64001f",
      width: 320,
      height: 240,
      timescale: 90_000,
    });

    muxer.setDescription(avcc);
    muxer.addSample({
      data: new Uint8Array([0, 0, 0, 2, 0x65, 0x88]),
      durationTicks: 3000,
      isKeyframe: true,
    });
    muxer.addSample({
      data: new Uint8Array([0, 0, 0, 2, 0x41, 0x9a]),
      durationTicks: 3000,
      isKeyframe: false,
    });
    muxer.addSample({
      data: new Uint8Array([0, 0, 0, 2, 0x41, 0x9b]),
      durationTicks: 3000,
      isKeyframe: false,
    });

    const bytes = muxer.finalizeBytes();
    const top = findTopLevelBoxes(bytes);
    expect(top.map((item) => item.type)).toEqual(["ftyp", "moov", "mdat"]);

    const mdat = top[2];
    expect(mdat?.size).toBe(8 + 6 + 6 + 6);

    const stcoPos = findAscii(bytes, "stco");
    expect(stcoPos).toBeGreaterThan(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunkOffset = view.getUint32(stcoPos + 12, false);
    expect(chunkOffset).toBe((mdat?.offset ?? 0) + 8);

    // Check mvhd duration (version 0: +4 type, +4 ver/flags, +8 create/mod, +4 timescale, +4 duration)
    const mvhdPos = findAscii(bytes, "mvhd");
    expect(mvhdPos).toBeGreaterThan(0);
    expect(view.getUint32(mvhdPos + 16, false)).toBe(90_000);
    expect(view.getUint32(mvhdPos + 20, false)).toBe(9000);

    expect(findAscii(bytes, "avc1")).toBeGreaterThan(0);
    expect(findAscii(bytes, "avcC")).toBeGreaterThan(0);
    expect(findAscii(bytes, "stss")).toBeGreaterThan(0);

    const blob = muxer.finalizeBlob();
    expect(blob.type).toBe("video/mp4");
    expect(blob.size).toBe(bytes.byteLength);
  });

  it("writes vp09/vpcC and av01/av1C boxes for fallback codecs", () => {
    const vp9 = createMp4Muxer({
      codec: "vp9",
      codecString: "vp09.00.41.08",
      width: 640,
      height: 1280,
    });

    vp9.addSample({ data: new Uint8Array([1, 2, 3, 4]), durationTicks: 3000, isKeyframe: true });
    const vp9Bytes = vp9.finalizeBytes();
    expect(findAscii(vp9Bytes, "vp09")).toBeGreaterThan(0);
    expect(findAscii(vp9Bytes, "vpcC")).toBeGreaterThan(0);

    const av1 = createMp4Muxer({
      codec: "av1",
      codecString: "av01.0.08M.08",
      width: 320,
      height: 240,
    });

    av1.addSample({ data: new Uint8Array([5, 6, 7, 8]), durationTicks: 3000, isKeyframe: true });
    const av1Bytes = av1.finalizeBytes();
    expect(findAscii(av1Bytes, "av01")).toBeGreaterThan(0);
    expect(findAscii(av1Bytes, "av1C")).toBeGreaterThan(0);
  });
});
