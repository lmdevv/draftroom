type Animation = {
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly delay: number;
  readonly palette: readonly [string, string, string, string, string, string, string, string];
  readonly render: (index: number) => Uint8Array;
};

// Three-bit pixels reserve 8 for clear and 9 for the end of the image.
function compress(pixels: Uint8Array) {
  const bytes: number[] = [];
  const dict = new Map<number, number>();

  let bits = 0,
    pending = 0,
    size = 4,
    next = 10;

  function emit(code: number) {
    pending |= code << bits;
    bits += size;

    while (bits >= 8) {
      bytes.push(pending & 255);
      bits -= 8;
      pending >>>= 8;
    }

    // The decoder learns the preceding phrase only after reading this code.
    if (next === 1 << size && size < 12) size++;
  }

  emit(8);
  let prefix = pixels[0] ?? 0;

  for (let i = 1; i < pixels.length; i++) {
    const pixel = pixels[i] ?? 0;
    const key = prefix * 8 + pixel;
    const match = dict.get(key);

    if (match !== undefined) {
      prefix = match;
      continue;
    }

    emit(prefix);

    if (next < 4096) dict.set(key, next++);
    else {
      emit(8);
      dict.clear();
      next = 10;
      size = 4;
    }

    prefix = pixel;
  }

  emit(prefix);
  emit(9);

  if (bits > 0) bytes.push(pending & 255);

  return bytes;
}

/** Write opaque full-screen frames with a shared eight-color RGB table and infinite loop. */
export function encodeGif({
  width,
  height,
  frames,
  delay,
  palette,
  render,
}: Animation): Uint8Array {
  const bytes: number[] = [];
  const word = (value: number) => bytes.push(value & 255, value >>> 8);
  const ascii = (value: string) => bytes.push(...new TextEncoder().encode(value));
  ascii("GIF89a");
  word(width);
  word(height);
  bytes.push(0xf2, 0, 0);

  for (const color of palette) {
    const rgb = Number.parseInt(color.slice(1), 16);
    bytes.push(rgb >>> 16, (rgb >>> 8) & 255, rgb & 255);
  }

  bytes.push(0x21, 0xff, 11);
  ascii("NETSCAPE2.0");
  bytes.push(3, 1, 0, 0, 0);

  for (let frame = 0; frame < frames; frame++) {
    bytes.push(0x21, 0xf9, 4, 4);
    word(delay / 10);
    bytes.push(0, 0, 0x2c);
    word(0);
    word(0);
    word(width);
    word(height);
    bytes.push(0, 3);
    const data = compress(render(frame));

    for (let start = 0; start < data.length; start += 255) {
      const block = data.slice(start, start + 255);
      bytes.push(block.length, ...block);
    }

    bytes.push(0);
  }

  bytes.push(0x3b);

  return Uint8Array.from(bytes);
}
