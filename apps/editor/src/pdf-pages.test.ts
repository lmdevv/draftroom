import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { Effect, Exit, Predicate, Schema } from "effect";
import { Base64 } from "effect/encoding";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
} from "pdf-lib";
import { mergeVectorPdfPages, PdfPages, writePdfPages } from "./pdf-pages.ts";

// Original 2 × 2 RGBA fixture with alpha values 0, 128, 255 and 64 in scan order.
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP4zwAE/xkaQOR/LhE5BwAtygT5NV7aVgAAAABJRU5ErkJggg==";

const decodePages = Schema.decodeUnknownEffect(PdfPages);

async function inspectPageImage(document: PDFDocument, pageIndex: number) {
  const page = document.getPages()[pageIndex];

  if (page === undefined) throw new Error(`Missing page ${String(pageIndex)}`);

  const resources = page.node.Resources();
  const xObjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);

  if (xObjects === undefined) throw new Error("Missing XObject dictionary");

  const entries = xObjects.entries();
  expect(entries).toHaveLength(1);
  const entry = entries[0];

  if (entry === undefined) throw new Error("Missing image entry");

  const imageStream = document.context.lookup(entry[1], PDFStream);

  if (!(imageStream instanceof PDFRawStream)) throw new Error("Expected PDFRawStream image");

  const filter = imageStream.dict.get(PDFName.of("Filter"));
  const widthObj = imageStream.dict.lookup(PDFName.of("Width"), PDFNumber);
  const heightObj = imageStream.dict.lookup(PDFName.of("Height"), PDFNumber);
  const rgb = new Uint8Array(inflateSync(imageStream.contents));

  const smaskRef = imageStream.dict.get(PDFName.of("SMask"));
  let alpha: Uint8Array | undefined;

  if (smaskRef !== undefined) {
    const smaskStream = document.context.lookup(smaskRef, PDFStream);

    if (!(smaskStream instanceof PDFRawStream)) throw new Error("Expected PDFRawStream SMask");

    expect(smaskStream.dict.get(PDFName.of("Filter"))).toBe(PDFName.of("FlateDecode"));
    alpha = new Uint8Array(inflateSync(smaskStream.contents));
  }

  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];

  const operators = streams
    .map((ref) => {
      const stream = document.context.lookup(ref, PDFStream);

      if (!(stream instanceof PDFRawStream)) throw new Error("Missing PDF content stream");

      return new TextDecoder().decode(inflateSync(stream.contents));
    })
    .join("\n");

  return {
    size: page.getSize(),
    filter,
    pixelWidth: widthObj.asNumber(),
    pixelHeight: heightObj.asNumber(),
    rgb,
    alpha,
    operators,
  };
}

describe("writePdfPages", () => {
  it("converts CSS dimensions via 72/96 independent of PNG pixel resolution and draws full-bleed", async () => {
    const pages = await Effect.runPromise(decodePages([{ width: 100.5, height: 50.25, png }]));

    const base64 = await Effect.runPromise(writePdfPages(pages));

    expect(base64.startsWith("data:")).toBe(false);
    expect(base64).not.toMatch(/\s/);

    const bytes = Buffer.from(base64, "base64");
    expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(bytes.subarray(-5).toString("ascii")).toBe("%%EOF");

    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(1);

    const image = await inspectPageImage(document, 0);
    expect(image.size.width).toBeCloseTo(100.5 * (72 / 96), 6);
    expect(image.size.height).toBeCloseTo(50.25 * (72 / 96), 6);
    expect(image.pixelWidth).toBe(2);
    expect(image.pixelHeight).toBe(2);
    expect(image.operators).toContain("75.375 0 0 37.6875 0 0 cm");
    expect(Array.from(image.rgb)).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255, 10, 20, 30]);
    expect(Array.from(image.alpha ?? [])).toEqual([0, 128, 255, 64]);
  });

  it("rejects empty and malformed page inputs via Effect Schema", async () => {
    const validPng = png;
    const nonPngBase64 = Base64.encode("not a png image");

    const invalidInputs = [
      [],
      null,
      undefined,
      {},
      [{ width: 0, height: 100, png: validPng }],
      [{ width: -10, height: 100, png: validPng }],
      [{ width: 100, height: 0, png: validPng }],
      [{ width: Number.NaN, height: 100, png: validPng }],
      [{ width: Number.POSITIVE_INFINITY, height: 100, png: validPng }],
      [{ width: 100, height: Number.NEGATIVE_INFINITY, png: validPng }],
      [{ width: 100, height: 100, png: "" }],
      [{ width: 100, height: 100, png: `data:image/png;base64,${validPng}` }],
      [{ width: 100, height: 100, png: `${validPng}\n` }],
      [{ width: 100, height: 100, png: "!!!!" }],
      [{ width: 100, height: 100, png: nonPngBase64 }],
    ];

    const exits = await Promise.all(
      invalidInputs.map((input) => Effect.runPromiseExit(decodePages(input))),
    );

    for (const exit of exits) {
      expect(Exit.isFailure(exit)).toBe(true);
    }
  });

  it("returns a typed failure without leaking exceptions when PNG bytes are corrupted", async () => {
    const truncatedPng = Base64.encode(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]),
    );

    const pages = await Effect.runPromise(
      decodePages([{ width: 96, height: 96, png: truncatedPng }]),
    );

    const error = await Effect.runPromise(Effect.flip(writePdfPages(pages)));
    expect(Predicate.isTagged("PdfWriteFailure")(error)).toBe(true);
  });

  it("merges multi-page vector PDFs losslessly while preserving distinct page sizes", async () => {
    const first = await PDFDocument.create();
    first.addPage([180, 108]);
    const second = await PDFDocument.create();
    second.addPage([210, 126]);
    second.addPage([50, 50]);

    const mergedBase64 = await Effect.runPromise(
      mergeVectorPdfPages([await first.save(), await second.save()]),
    );

    const merged = await PDFDocument.load(Buffer.from(mergedBase64, "base64"));
    expect(merged.getPageCount()).toBe(2);
    expect(merged.getPages().map((page) => page.getSize())).toEqual([
      { width: 180, height: 108 },
      { width: 210, height: 126 },
    ]);
  });
});
