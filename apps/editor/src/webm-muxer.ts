/** Supported WebCodecs video codec families muxed into EBML/WebM. */
export type WebmVideoCodec = "vp9" | "vp8" | "av1";

/** Configuration for a single-track WebM video muxer. */
export type WebmMuxerConfig = {
  readonly codec: WebmVideoCodec;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly description?: Uint8Array;
};

/** One encoded video sample appended in presentation order. */
type WebmSampleInput = {
  readonly data: Uint8Array;
  readonly timestampMs: number;
  readonly durationMs: number;
  readonly isKeyframe: boolean;
};

/** Single-track EBML/WebM video muxer holding only encoded chunk payloads. */
export type WebmMuxer = {
  readonly addSample: (sample: WebmSampleInput) => void;
  readonly setDescription: (description: Uint8Array) => void;
  readonly finalizeBlob: () => Blob;
  readonly finalizeBytes: () => Uint8Array;
};

const timestampScaleNs = 1_000_000;

const maxClusterSpanMs = 30_000;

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

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);

  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;

  return out;
}

function ebmlId(id: number): Uint8Array {
  if (id <= 0xff) return Uint8Array.from([id]);

  if (id <= 0xffff) return Uint8Array.from([(id >>> 8) & 0xff, id & 0xff]);

  if (id <= 0xffffff) {
    return Uint8Array.from([(id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
  }

  return Uint8Array.from([(id >>> 24) & 0xff, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
}

function ebmlVintSize(size: number): Uint8Array {
  if (size < 0x7f) return Uint8Array.from([0x80 | size]);

  if (size < 0x3fff) return Uint8Array.from([0x40 | (size >>> 8), size & 0xff]);

  if (size < 0x1fffff) {
    return Uint8Array.from([0x20 | (size >>> 16), (size >>> 8) & 0xff, size & 0xff]);
  }

  if (size < 0x0fffffff) {
    return Uint8Array.from([
      0x10 | (size >>> 24),
      (size >>> 16) & 0xff,
      (size >>> 8) & 0xff,
      size & 0xff,
    ]);
  }

  const out = new Uint8Array(8);
  out[0] = 0x01;
  const hi = Math.floor(size / 0x100000000);
  const lo = size >>> 0;
  out[1] = (hi >>> 16) & 0xff;
  out[2] = (hi >>> 8) & 0xff;
  out[3] = hi & 0xff;
  out[4] = (lo >>> 24) & 0xff;
  out[5] = (lo >>> 16) & 0xff;
  out[6] = (lo >>> 8) & 0xff;
  out[7] = lo & 0xff;

  return out;
}

function ebmlElement(id: number, data: Uint8Array): Uint8Array {
  return concatBytes([ebmlId(id), ebmlVintSize(data.byteLength), data]);
}

function ebmlMaster(id: number, children: readonly Uint8Array[]): Uint8Array {
  return ebmlElement(id, concatBytes(children));
}

function ebmlUintBytes(value: number): Uint8Array {
  if (value === 0) return Uint8Array.from([0]);

  const bytes: number[] = [];
  let remaining = Math.floor(value);

  while (remaining > 0) {
    bytes.unshift(remaining % 256);
    remaining = Math.floor(remaining / 256);
  }

  return Uint8Array.from(bytes);
}

function ebmlUint(id: number, value: number): Uint8Array {
  return ebmlElement(id, ebmlUintBytes(value));
}

function ebmlFloat64(id: number, value: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setFloat64(0, value, false);

  return ebmlElement(id, out);
}

function ebmlString(id: number, value: string): Uint8Array {
  return ebmlElement(id, asciiBytes(value));
}

function webmCodecId(codec: WebmVideoCodec): string {
  switch (codec) {
    case "vp9":
      return "V_VP9";
    case "vp8":
      return "V_VP8";
    case "av1":
      return "V_AV1";
  }

  return codec satisfies never;
}

function simpleBlock(relativeTimestampMs: number, isKeyframe: boolean, data: Uint8Array) {
  const block = new Uint8Array(4 + data.byteLength);
  block[0] = 0x81; // Track 1 as EBML VINT
  const clamped = Math.max(-32768, Math.min(32767, Math.round(relativeTimestampMs)));
  new DataView(block.buffer).setInt16(1, clamped, false);
  block[3] = isKeyframe ? 0x80 : 0x00;
  block.set(data, 4);

  return ebmlElement(0xa3, block);
}

/** Create an in-memory single-track WebM muxer for VP9, VP8, or AV1 WebCodecs output. */
export function createWebmMuxer(config: WebmMuxerConfig): WebmMuxer {
  let codecPrivate: Uint8Array | undefined = config.description;
  const samples: WebmSampleInput[] = [];

  function finalizeBytes(): Uint8Array {
    const ebmlHeader = ebmlMaster(0x1a45dfa3, [
      ebmlUint(0x4286, 1), // EBMLVersion
      ebmlUint(0x42f7, 1), // EBMLReadVersion
      ebmlUint(0x42f2, 4), // EBMLMaxIDLength
      ebmlUint(0x42f3, 8), // EBMLMaxSizeLength
      ebmlString(0x4282, "webm"), // DocType
      ebmlUint(0x4287, 4), // DocTypeVersion
      ebmlUint(0x4285, 2), // DocTypeReadVersion
    ]);

    const lastSample = samples.at(-1);

    const totalDurationMs =
      lastSample === undefined ? 0 : Math.max(0, lastSample.timestampMs + lastSample.durationMs);

    const info = ebmlMaster(0x1549a966, [
      ebmlUint(0x2ad7b1, timestampScaleNs), // TimestampScale = 1ms
      ebmlString(0x4d80, "Draftroom"), // MuxingApp
      ebmlString(0x5741, "Draftroom"), // WritingApp
      ebmlFloat64(0x4489, totalDurationMs), // Duration in TimestampScale units
    ]);

    const video = ebmlMaster(0xe0, [
      ebmlUint(0xb0, config.width), // PixelWidth
      ebmlUint(0xba, config.height), // PixelHeight
    ]);

    const defaultDurationNs =
      config.fps > 0 ? Math.max(1, Math.round(1_000_000_000 / config.fps)) : 0;

    const trackEntryParts: Uint8Array[] = [
      ebmlUint(0xd7, 1), // TrackNumber
      ebmlUint(0x73c5, 1), // TrackUID
      ebmlUint(0x83, 1), // TrackType = video
      ebmlString(0x86, webmCodecId(config.codec)), // CodecID
      ...(defaultDurationNs > 0 ? [ebmlUint(0x23e383, defaultDurationNs)] : []),
      ...(codecPrivate !== undefined && codecPrivate.byteLength > 0
        ? [ebmlElement(0x63a2, codecPrivate)]
        : []),
      video,
    ];

    const tracks = ebmlMaster(0x1654ae6b, [ebmlMaster(0xae, trackEntryParts)]);

    const clusters: Uint8Array[] = [];
    let clusterTimestampMs = 0;
    let clusterBlocks: Uint8Array[] = [];

    const flushCluster = () => {
      if (clusterBlocks.length === 0) return;
      clusters.push(ebmlMaster(0x1f43b675, [ebmlUint(0xe7, clusterTimestampMs), ...clusterBlocks]));
      clusterBlocks = [];
    };

    for (const sample of samples) {
      const sampleMs = Math.max(0, Math.round(sample.timestampMs));

      const startsNewCluster =
        clusterBlocks.length === 0 ||
        (sample.isKeyframe && sampleMs > clusterTimestampMs) ||
        sampleMs - clusterTimestampMs > maxClusterSpanMs;

      if (startsNewCluster) {
        flushCluster();
        clusterTimestampMs = sampleMs;
      }

      clusterBlocks.push(
        simpleBlock(sampleMs - clusterTimestampMs, sample.isKeyframe, sample.data),
      );
    }

    flushCluster();

    const segment = ebmlMaster(0x18538067, [info, tracks, ...clusters]);

    return concatBytes([ebmlHeader, segment]);
  }

  return {
    addSample: (sample) => {
      samples.push(sample);
    },
    setDescription: (description) => {
      if (description.byteLength > 0) codecPrivate = description;
    },
    finalizeBytes,
    finalizeBlob: () => {
      const bytes = finalizeBytes();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);

      return new Blob([copy.buffer], { type: "video/webm" });
    },
  };
}
