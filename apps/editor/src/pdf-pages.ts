import { Effect, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { PDFDocument } from "pdf-lib";

// CSS pixels are defined at 96 DPI and PDF user space units at 72 points per inch.
const pointsPerCssPixel = 72 / 96;

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

class PdfWriteFailure extends Schema.TaggedError<
  PdfWriteFailure,
  { readonly brand: unique symbol }
>()("PdfWriteFailure", {}) {}

const positiveCssDimension = Schema.Finite.check(Schema.isGreaterThan(0));

// Reject CR/LF before decoding because Effect's base64 decoder strips line breaks.
const rawPngBytes = Schema.NonEmptyString.check(
  Schema.makeFilter((value) => !value.includes("\n") && !value.includes("\r")),
)
  .pipe(Schema.decodeTo(Schema.Uint8ArrayFromBase64))
  .check(
    Schema.makeFilter((bytes) => pngSignature.every((value, index) => bytes[index] === value)),
  );

const pdfPage = Schema.Struct({
  width: positiveCssDimension,
  height: positiveCssDimension,
  png: rawPngBytes,
});

/** Validated non-empty page sequence with positive CSS dimensions and raw PNG bytes. */
export const PdfPages = Schema.NonEmptyArray(pdfPage);

/** Render full bleed at the measured size regardless of the image resolution. */
export const writePdfPages = Effect.fn("pdf.writePages")(function* (pages: typeof PdfPages.Type) {
  return yield* Effect.tryPromise({
    try: async () => {
      const document = await PDFDocument.create();

      const embedded = await Promise.all(
        pages.map(async (page) => ({ page, image: await document.embedPng(page.png) })),
      );

      for (const { page, image } of embedded) {
        const width = page.width * pointsPerCssPixel;
        const height = page.height * pointsPerCssPixel;
        const sheet = document.addPage([width, height]);
        sheet.drawImage(image, { x: 0, y: 0, width, height });
      }

      return await document.saveAsBase64();
    },
    catch: () => new PdfWriteFailure(),
  });
});

/** Combine single-page vector PDFs losslessly, keeping page 0 of each printed artboard. */
export const mergeVectorPdfPages = Effect.fn("pdf.mergeVectorPages")(function* (
  pageBuffers: readonly Uint8Array[],
) {
  return yield* Effect.tryPromise({
    try: async () => {
      if (pageBuffers.length === 0) throw new Error("Empty PDF page sequence");

      const firstBuffer = pageBuffers[0];

      if (pageBuffers.length === 1 && firstBuffer !== undefined) {
        const single = await PDFDocument.load(firstBuffer);

        if (single.getPageCount() === 1) return Base64.encode(firstBuffer);
      }

      const merged = await PDFDocument.create();

      const loadSequentially = async (index: number): Promise<void> => {
        const raw = pageBuffers[index];

        if (raw === undefined) return;
        const source = await PDFDocument.load(raw);
        const [copied] = await merged.copyPages(source, [0]);

        if (copied !== undefined) merged.addPage(copied);
        await loadSequentially(index + 1);
      };

      await loadSequentially(0);

      return await merged.saveAsBase64();
    },
    catch: () => new PdfWriteFailure(),
  });
});
