/** Supported WebCodecs video codec families muxed into ISO-BMFF MP4. */
export type Mp4VideoCodec = "avc" | "vp9" | "av1";

/** Configuration for a single-track ISO-BMFF video muxer. */
export type Mp4MuxerConfig = {
  readonly codec: Mp4VideoCodec;
  readonly codecString: string;
  readonly width: number;
  readonly height: number;
  readonly timescale?: number;
  readonly description?: Uint8Array;
};

/** One encoded video sample appended in presentation order. */
type Mp4SampleInput = {
  readonly data: Uint8Array;
  readonly durationTicks: number;
  readonly isKeyframe: boolean;
};

/** Single-track fast-start ISO-BMFF MP4 muxer holding only encoded chunk payloads. */
export type Mp4Muxer = {
  readonly addSample: (sample: Mp4SampleInput) => void;
  readonly setDescription: (description: Uint8Array) => void;
  readonly finalizeBlob: () => Blob;
  readonly finalizeBytes: () => Uint8Array;
};

const defaultTimescale = 90_000;

function asciiBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);

  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;

  return bytes;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;

  for (const part of parts) total += part.byteLength;

  const out = new Uint8Array(total);
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }

  return out;
}

function u16(value: number): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value & 0xffff, false);

  return out;
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, false);

  return out;
}

function u64(value: number): Uint8Array {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  const hi = Math.floor(value / 0x100000000);
  const lo = value >>> 0;
  view.setUint32(0, hi >>> 0, false);
  view.setUint32(4, lo, false);

  return out;
}

function box(type: string, payload: readonly Uint8Array[]): Uint8Array {
  let payloadSize = 0;

  for (const part of payload) payloadSize += part.byteLength;

  const size = 8 + payloadSize;
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size >>> 0, false);
  out.set(asciiBytes(type), 4);
  let offset = 8;

  for (const part of payload) {
    out.set(part, offset);
    offset += part.byteLength;
  }

  return out;
}

function fullBox(
  type: string,
  version: number,
  flags: number,
  payload: readonly Uint8Array[],
): Uint8Array {
  const header = new Uint8Array(4);
  header[0] = version & 0xff;
  header[1] = (flags >>> 16) & 0xff;
  header[2] = (flags >>> 8) & 0xff;
  header[3] = flags & 0xff;

  return box(type, [header, ...payload]);
}

function identityMatrix(): Uint8Array {
  return concatBytes([
    u32(0x00010000),
    u32(0),
    u32(0),
    u32(0),
    u32(0x00010000),
    u32(0),
    u32(0),
    u32(0),
    u32(0x40000000),
  ]);
}

function buildFtyp(codec: Mp4VideoCodec): Uint8Array {
  let brands: readonly string[];

  switch (codec) {
    case "avc":
      brands = ["isom", "iso2", "avc1", "mp41"];
      break;
    case "vp9":
      brands = ["isom", "iso2", "mp41"];
      break;
    case "av1":
      brands = ["isom", "iso2", "av01", "mp41"];
      break;
  }

  return box("ftyp", [
    asciiBytes("isom"),
    u32(0x00000200),
    ...brands.map((brand) => asciiBytes(brand)),
  ]);
}

function buildMvhd(timescale: number, duration: number): Uint8Array {
  const use64 = duration > 0xffffffff;

  if (use64) {
    return fullBox("mvhd", 1, 0, [
      u64(0),
      u64(0),
      u32(timescale),
      u64(duration),
      u32(0x00010000), // rate 1.0
      u16(0x0100), // volume 1.0
      new Uint8Array(10),
      identityMatrix(),
      new Uint8Array(24),
      u32(2), // next_track_ID
    ]);
  }

  return fullBox("mvhd", 0, 0, [
    u32(0),
    u32(0),
    u32(timescale),
    u32(duration),
    u32(0x00010000),
    u16(0x0100),
    new Uint8Array(10),
    identityMatrix(),
    new Uint8Array(24),
    u32(2),
  ]);
}

function buildTkhd(width: number, height: number, duration: number): Uint8Array {
  const use64 = duration > 0xffffffff;
  const flags = 0x000003; // track_enabled | track_in_movie

  if (use64) {
    return fullBox("tkhd", 1, flags, [
      u64(0),
      u64(0),
      u32(1), // track_ID
      u32(0),
      u64(duration),
      new Uint8Array(8),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      identityMatrix(),
      u32((width & 0xffff) << 16),
      u32((height & 0xffff) << 16),
    ]);
  }

  return fullBox("tkhd", 0, flags, [
    u32(0),
    u32(0),
    u32(1),
    u32(0),
    u32(duration),
    new Uint8Array(8),
    u16(0),
    u16(0),
    u16(0),
    u16(0),
    identityMatrix(),
    u32((width & 0xffff) << 16),
    u32((height & 0xffff) << 16),
  ]);
}

function buildMdhd(timescale: number, duration: number): Uint8Array {
  const use64 = duration > 0xffffffff;

  if (use64) {
    return fullBox("mdhd", 1, 0, [
      u64(0),
      u64(0),
      u32(timescale),
      u64(duration),
      u16(0x55c4), // und
      u16(0),
    ]);
  }

  return fullBox("mdhd", 0, 0, [
    u32(0),
    u32(0),
    u32(timescale),
    u32(duration),
    u16(0x55c4),
    u16(0),
  ]);
}

function buildHdlr(): Uint8Array {
  return fullBox("hdlr", 0, 0, [
    u32(0),
    asciiBytes("vide"),
    new Uint8Array(12),
    asciiBytes("VideoHandler\0"),
  ]);
}

function buildVmhd(): Uint8Array {
  return fullBox("vmhd", 0, 1, [u16(0), u16(0), u16(0), u16(0)]);
}

function buildDinf(): Uint8Array {
  const urlBox = fullBox("url ", 0, 1, []);
  const dref = fullBox("dref", 0, 0, [u32(1), urlBox]);

  return box("dinf", [dref]);
}

function buildVpcc(codecString: string): Uint8Array {
  // vp09.PP.LL.DD -> profile, level, bitDepth
  const parts = codecString.split(".");
  const profile = Number.parseInt(parts[1] ?? "0", 10);
  const level = Number.parseInt(parts[2] ?? "41", 10);
  const bitDepth = Number.parseInt(parts[3] ?? "8", 10);

  const safeProfile = Number.isFinite(profile) ? profile : 0;
  const safeLevel = Number.isFinite(level) ? level : 41;
  const safeDepth = Number.isFinite(bitDepth) ? bitDepth : 8;
  // chromaSubsampling = 1 (4:2:0 co-located), videoFullRangeFlag = 0 (TV range)
  const packed = ((safeDepth & 0x0f) << 4) | (1 << 1);

  return fullBox("vpcC", 1, 0, [new Uint8Array([safeProfile, safeLevel, packed, 1, 1, 1]), u16(0)]);
}

function buildAv1c(codecString: string, description: Uint8Array | undefined): Uint8Array {
  if (description !== undefined && description.byteLength >= 4) return box("av1C", [description]);

  // av01.P.LLT.DD
  const parts = codecString.split(".");
  const profile = Number.parseInt(parts[1] ?? "0", 10);
  const levelToken = parts[2] ?? "08M";
  const level = Number.parseInt(levelToken.slice(0, 2), 10);
  const tier = levelToken.endsWith("H") ? 1 : 0;
  const safeProfile = Number.isFinite(profile) ? profile & 0x07 : 0;
  const safeLevel = Number.isFinite(level) ? level & 0x1f : 8;

  return box("av1C", [
    new Uint8Array([0x81, (safeProfile << 5) | safeLevel, (tier << 7) | 0x0c, 0x00]),
  ]);
}

function buildStsd(
  codec: Mp4VideoCodec,
  codecString: string,
  width: number,
  height: number,
  description: Uint8Array | undefined,
): Uint8Array {
  let sampleType: string;
  let configBox: Uint8Array;

  switch (codec) {
    case "avc":
      sampleType = "avc1";
      configBox = box("avcC", [description ?? new Uint8Array(0)]);
      break;
    case "vp9":
      sampleType = "vp09";
      configBox =
        description !== undefined && description.byteLength >= 8
          ? box("vpcC", [description])
          : buildVpcc(codecString);
      break;
    case "av1":
      sampleType = "av01";
      configBox = buildAv1c(codecString, description);
      break;
  }

  const pasp = box("pasp", [u32(1), u32(1)]);
  const colr = box("colr", [asciiBytes("nclx"), u16(1), u16(1), u16(1), new Uint8Array([0])]);

  const compressorName = new Uint8Array(32);

  const visualEntry = box(sampleType, [
    new Uint8Array(6), // reserved
    u16(1), // data_reference_index
    u16(0), // pre_defined
    u16(0), // reserved
    new Uint8Array(12), // pre_defined
    u16(width),
    u16(height),
    u32(0x00480000), // horizresolution 72 dpi
    u32(0x00480000), // vertresolution 72 dpi
    u32(0), // reserved
    u16(1), // frame_count
    compressorName,
    u16(0x0018), // depth 24
    u16(0xffff), // pre_defined -1
    configBox,
    pasp,
    colr,
  ]);

  return fullBox("stsd", 0, 0, [u32(1), visualEntry]);
}

function buildStts(durations: readonly number[]): Uint8Array {
  const runs: { count: number; delta: number }[] = [];

  for (const raw of durations) {
    const delta = Math.max(1, Math.round(raw));
    const prev = runs[runs.length - 1];

    if (prev !== undefined && prev.delta === delta) prev.count += 1;
    else runs.push({ count: 1, delta });
  }

  const out = new Uint8Array(4 + runs.length * 8);
  const view = new DataView(out.buffer);
  view.setUint32(0, runs.length, false);

  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i];

    if (run === undefined) continue;
    view.setUint32(4 + i * 8, run.count, false);
    view.setUint32(8 + i * 8, run.delta, false);
  }

  return fullBox("stts", 0, 0, [out]);
}

function buildStss(keyframes: readonly number[]): Uint8Array {
  const out = new Uint8Array(4 + keyframes.length * 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, keyframes.length, false);

  for (let i = 0; i < keyframes.length; i += 1) {
    view.setUint32(4 + i * 4, keyframes[i] ?? 1, false);
  }

  return fullBox("stss", 0, 0, [out]);
}

function buildStsc(sampleCount: number): Uint8Array {
  if (sampleCount === 0) return fullBox("stsc", 0, 0, [u32(0)]);

  return fullBox("stsc", 0, 0, [u32(1), u32(1), u32(sampleCount), u32(1)]);
}

function buildStsz(sizes: readonly number[]): Uint8Array {
  const out = new Uint8Array(8 + sizes.length * 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0, false); // variable sample size
  view.setUint32(4, sizes.length, false);

  for (let i = 0; i < sizes.length; i += 1) {
    view.setUint32(8 + i * 4, sizes[i] ?? 0, false);
  }

  return fullBox("stsz", 0, 0, [out]);
}

function buildStco(chunkOffset: number, use64: boolean): Uint8Array {
  if (use64) return fullBox("co64", 0, 0, [u32(1), u64(chunkOffset)]);

  return fullBox("stco", 0, 0, [u32(1), u32(chunkOffset)]);
}

function buildMoov(
  config: Mp4MuxerConfig,
  timescale: number,
  totalDuration: number,
  description: Uint8Array | undefined,
  durations: readonly number[],
  keyframes: readonly number[],
  sizes: readonly number[],
  mdatDataOffset: number,
  use64Offset: boolean,
): Uint8Array {
  const stblChildren: Uint8Array[] = [
    buildStsd(config.codec, config.codecString, config.width, config.height, description),
    buildStts(durations),
  ];

  if (keyframes.length > 0 && keyframes.length < sizes.length) {
    stblChildren.push(buildStss(keyframes));
  }

  stblChildren.push(
    buildStsc(sizes.length),
    buildStsz(sizes),
    buildStco(mdatDataOffset, use64Offset),
  );

  const stbl = box("stbl", stblChildren);
  const minf = box("minf", [buildVmhd(), buildDinf(), stbl]);
  const mdia = box("mdia", [buildMdhd(timescale, totalDuration), buildHdlr(), minf]);
  const trak = box("trak", [buildTkhd(config.width, config.height, totalDuration), mdia]);

  return box("moov", [buildMvhd(timescale, totalDuration), trak]);
}

function buildMdatHeader(payloadByteLength: number): Uint8Array {
  const boxSize = 8 + payloadByteLength;

  if (boxSize <= 0xffffffff) {
    const header = new Uint8Array(8);
    new DataView(header.buffer).setUint32(0, boxSize >>> 0, false);
    header.set(asciiBytes("mdat"), 4);

    return header;
  }

  const header = new Uint8Array(16);
  new DataView(header.buffer).setUint32(0, 1, false);
  header.set(asciiBytes("mdat"), 4);
  header.set(u64(16 + payloadByteLength), 8);

  return header;
}

/** Create a fast-start (`ftyp` + `moov` + `mdat`) single-track ISO-BMFF MP4 muxer. */
export function createMp4Muxer(config: Mp4MuxerConfig): Mp4Muxer {
  const timescale = config.timescale ?? defaultTimescale;
  const chunks: Uint8Array[] = [];
  const sizes: number[] = [];
  const durations: number[] = [];
  const keyframes: number[] = [];
  let description: Uint8Array | undefined = config.description;
  let totalPayloadBytes = 0;
  let totalDuration = 0;

  function buildParts(): readonly Uint8Array[] {
    const ftyp = buildFtyp(config.codec);
    const mdatHeader = buildMdatHeader(totalPayloadBytes);

    const probeMoov = buildMoov(
      config,
      timescale,
      totalDuration,
      description,
      durations,
      keyframes,
      sizes,
      0,
      false,
    );

    const offset32 = ftyp.byteLength + probeMoov.byteLength + mdatHeader.byteLength;
    const use64 = offset32 > 0xffffffff;

    const finalOffset = use64 ? offset32 + 4 : offset32;

    const moov = buildMoov(
      config,
      timescale,
      totalDuration,
      description,
      durations,
      keyframes,
      sizes,
      finalOffset,
      use64,
    );

    return [ftyp, moov, mdatHeader, ...chunks];
  }

  return {
    addSample(sample: Mp4SampleInput) {
      const duration = Math.max(1, Math.round(sample.durationTicks));
      chunks.push(sample.data);
      sizes.push(sample.data.byteLength);
      durations.push(duration);
      totalPayloadBytes += sample.data.byteLength;
      totalDuration += duration;

      if (sample.isKeyframe) keyframes.push(chunks.length);
    },
    setDescription(next: Uint8Array) {
      if (next.byteLength > 0) description = next;
    },
    finalizeBlob() {
      const parts = buildParts().map((part) => {
        const buffer = new ArrayBuffer(part.byteLength);
        new Uint8Array(buffer).set(part);

        return buffer;
      });

      return new Blob(parts, { type: "video/mp4" });
    },
    finalizeBytes() {
      return concatBytes(buildParts());
    },
  };
}
