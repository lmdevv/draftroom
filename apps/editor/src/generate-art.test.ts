import { Effect, Schema } from "effect";
import { expect, it, assert } from "vitest";
import { ImageFill, LayerId, readDesign, writeDesign, fromSheet } from "@draftroom/core";
import { Artwork, artDirection, defaults } from "./artwork.ts";
import { generateSvg } from "./generate-svg.ts";
import { ArtworkFailure, artworkProvider, prepareArtwork } from "./generate-image.ts";
import { generateGif } from "./generate-gif.ts";
import { encodeGif } from "./gif-encoder.ts";
import { svgMarkup } from "./import-svg.ts";
import { parseContours } from "./svg-contours.ts";
import { EditCall, ReadCall } from "./mcp-protocol.ts";

const art = Artwork.make({
  ...defaults,
  prompt: "Violet star badge",
  width: 144,
  height: 96,
  frames: 5,
  delay: 120,
});

// Decode GIF codes independently, resolving the next-code special case from the previous string.
function decompress(data: Buffer, minimum: number) {
  const clear = 1 << minimum;
  const table = Array.from({ length: clear }, (_, i) => [i]);
  const output: number[] = [];
  let previous: number[] | undefined;
  let size = minimum + 1;
  let bit = 0;

  while (bit + size <= data.length * 8) {
    let code = 0;

    for (let i = 0; i < size; i++, bit++)
      code |= ((data.readUInt8(bit >> 3) >> (bit & 7)) & 1) << i;

    if (code === clear) {
      table.length = clear + 2;
      size = minimum + 1;
      previous = undefined;
      continue;
    }

    if (code === clear + 1) return Buffer.from(output);
    let phrase = table[code];

    if (code === table.length && previous && previous[0] !== undefined)
      phrase = [...previous, previous[0]];

    if (!phrase || phrase[0] === undefined) throw new Error("Invalid GIF code");
    output.push(...phrase);

    if (previous) {
      table.push([...previous, phrase[0]]);

      if (table.length === 1 << size && size < 12) size++;
    }

    previous = phrase;
  }

  throw new Error("Missing GIF end code");
}

function frames(bytes: Buffer, width: number, height: number, delay: number) {
  expect(bytes.toString("ascii", 0, 6)).toBe("GIF89a");
  expect(bytes.readUInt16LE(6)).toBe(width);
  expect(bytes.readUInt16LE(8)).toBe(height);
  let at = 13 + 3 * (2 << (bytes.readUInt8(10) & 7));
  expect(bytes.toString("ascii", at + 3, at + 14)).toBe("NETSCAPE2.0");
  expect(bytes.readUInt16LE(at + 16)).toBe(0);
  at += 19;
  const result: Buffer[] = [];

  while (bytes.readUInt8(at) !== 0x3b) {
    expect(bytes.readUInt16BE(at)).toBe(0x21f9);
    expect(bytes.readUInt16LE(at + 4)).toBe(delay / 10);
    expect(bytes.readUInt8(at + 8)).toBe(0x2c);
    expect(bytes.readUInt16LE(at + 13)).toBe(width);
    expect(bytes.readUInt16LE(at + 15)).toBe(height);
    const minimum = bytes.readUInt8(at + 18);
    at += 19;
    const blocks: Buffer[] = [];
    let length = bytes.readUInt8(at++);

    while (length > 0) {
      blocks.push(bytes.subarray(at, at + length));
      at += length;
      length = bytes.readUInt8(at++);
    }

    const frame = decompress(Buffer.concat(blocks), minimum);
    expect(frame.length).toBe(width * height);
    result.push(frame);
  }

  expect(at).toBe(bytes.length - 1);

  return result;
}

it("compresses an eight-color noisy raster across code-width changes and dictionary clears", () => {
  const { random, colors } = artDirection(art);
  const pixels = Buffer.from(Array.from({ length: 256 * 256 }, () => Math.floor(random() * 8)));

  const gif = encodeGif({
    ...art,
    width: 256,
    height: 256,
    frames: 2,
    palette: colors,
    render: () => pixels,
  });

  const decoded = frames(Buffer.from(gif), 256, 256, art.delay);
  expect(decoded.length).toBe(2);

  for (const frame of decoded) expect(frame.equals(pixels)).toBe(true);
});

it.each(["orbit", "ripple", "tide"] as const)(
  "decodes every frame of the %s loop with the requested timing",
  (motion) => {
    const request = { ...art, motion };
    const src = generateGif(request);
    expect(src).toBe(generateGif(request));
    expect(src).not.toBe(generateGif({ ...request, seed: 13 }));
    expect(Schema.is(ImageFill.fields.src)(src)).toBe(true);
    expect(Schema.is(ImageFill.fields.src)(src.replace("gif", "png"))).toBe(false);

    const decoded = frames(
      Buffer.from(src.slice(src.indexOf(",") + 1), "base64"),
      art.width,
      art.height,
      art.delay,
    );

    expect(decoded.length).toBe(art.frames);
    expect(new Set(decoded.map((frame) => frame.toString("base64"))).size).toBe(art.frames);
  },
);

it("keeps motion visible when the orbit has as many satellites as frames", () => {
  const request = { ...art, prompt: "Violet orbit", frames: 6 };
  const src = generateGif(request);

  const decoded = frames(
    Buffer.from(src.slice(src.indexOf(",") + 1), "base64"),
    request.width,
    request.height,
    request.delay,
  );

  expect(new Set(decoded.map((frame) => frame.toString("base64"))).size).toBe(request.frames);
});

it("round trips generated GIF paint through the saved document schema", () => {
  const result = Effect.runSync(
    prepareArtwork({ ...art, format: "gif" }, () => LayerId.make("loop")),
  );

  const file = fromSheet({ version: 1, name: "Loop", layers: result.layers });
  const serialized = Effect.runSync(writeDesign(file));
  expect(Effect.runSync(readDesign(serialized))).toEqual(file);
});

it.each([
  ["sunburst", "Sunburst"],
  ["coral waves", "Wave 1"],
  ["violet star badge", "Seal"],
  ["heart icon", "Heart"],
  ["geometric triangle pattern", "Triangle"],
  ["green circle", "Disc"],
])("produces seeded, importer-compatible %s artwork", (prompt, label) => {
  const request = { ...art, prompt: prompt + '"><script/>' };
  const xml = generateSvg(request);
  expect(svgMarkup(xml)).toBe(true);
  expect(xml).toContain('viewBox="0 0 144 96"');
  expect(xml).toContain('aria-label="' + label + '"');
  expect(xml).not.toContain("script");
  expect(xml).toBe(generateSvg(request));
  expect(xml).not.toBe(generateSvg({ ...request, seed: 42 }));

  for (const [, d] of xml.matchAll(/ d="([^"]+)"/g)) {
    assert.isDefined(d);
    expect(parseContours(d)?.[0]?.closed).toBe(true);
  }
});

it("rejects invalid requests before rendering and separates read and edit capabilities", () => {
  const name = "generate_image";
  const valid = { name, arguments: { prompt: "teal waves", seed: 0, format: "svg" } };
  expect(Schema.is(ReadCall)(valid)).toBe(false);
  expect(Schema.is(EditCall)(valid)).toBe(true);

  for (const invalid of [
    { prompt: "  " },
    { prompt: "a".repeat(601) },
    { seed: -1 },
    { format: "jpeg" },
    { width: 0 },
    { height: 11.5 },
    { width: 2049 },
  ]) {
    expect(Schema.is(EditCall)({ ...valid, arguments: { ...valid.arguments, ...invalid } })).toBe(
      false,
    );
  }

  for (const invalid of [
    { frames: 1 },
    { frames: 49 },
    { delay: 21 },
    { motion: "flash" },
    { width: 2048, height: 2048, frames: 5 },
  ]) {
    expect(Schema.is(Artwork)({ ...art, format: "gif", ...invalid })).toBe(false);
  }
});

function unexpectedId(): never {
  throw new Error("Unexpected layer allocation");
}

it("reports provider failures and refuses a mismatched or remote raster before assigning IDs", () => {
  const failure = new ArtworkFailure({ reason: "Renderer unavailable" });

  for (const response of [
    Effect.fail(failure),
    Effect.succeed("https://example.invalid/a.png"),
    Effect.succeed(generateGif(art)),
  ]) {
    const result = Effect.runSync(
      prepareArtwork(art, unexpectedId).pipe(
        Effect.provideService(artworkProvider, { generate: () => response }),
        Effect.flip,
      ),
    );

    expect(result).toBeInstanceOf(ArtworkFailure);
  }
});
