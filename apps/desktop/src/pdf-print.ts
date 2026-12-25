import { BrowserWindow } from "electron";
import { Effect, Schema } from "effect";
import type { IpcPrintPdfPage } from "@draftroom/editor/desktop-protocol";
import { mergeVectorPdfPages } from "@draftroom/editor/pdf-pages";

class PdfPrintError extends Schema.TaggedError<PdfPrintError, { readonly brand: unique symbol }>()(
  "PdfPrintError",
  {
    message: Schema.String,
  },
) {}

/** Handle for a single-use HTML print document served from the local desktop host. */
export type PrintDocumentRegistration = {
  readonly url: string;
  readonly dispose: () => void;
};

const waitForFontsAndPaint =
  "document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))";

const cssPixelsPerInch = 96;

/**
 * Print standalone HTML artboards to vector PDF pages via a sandboxed hidden BrowserWindow.
 * Text stays selectable and shapes remain vector; multi-page results are merged losslessly.
 */
export const printPdfPages = Effect.fn("desktop.printPdfPages")(function* (
  pages: readonly (typeof IpcPrintPdfPage.Type)[],
  registerDocument: (html: string) => PrintDocumentRegistration,
) {
  const first = pages[0];

  if (first === undefined) {
    return yield* new PdfPrintError({ message: "No PDF pages provided." });
  }

  const buffers = yield* Effect.tryPromise({
    try: async () => {
      const win = new BrowserWindow({
        show: false,
        width: Math.max(1, Math.ceil(first.width)),
        height: Math.max(1, Math.ceil(first.height)),
        useContentSize: true,
        webPreferences: {
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webSecurity: true,
          backgroundThrottling: false,
        },
      });

      const results: Uint8Array[] = [];

      const renderSequentially = async (index: number): Promise<void> => {
        const page = pages[index];

        if (page === undefined) return;
        const registered = registerDocument(page.html);

        try {
          win.setContentSize(
            Math.max(1, Math.ceil(page.width)),
            Math.max(1, Math.ceil(page.height)),
          );
          await win.loadURL(registered.url);
          await win.webContents.executeJavaScript(waitForFontsAndPaint, true);

          const pdf = await win.webContents.printToPDF({
            printBackground: true,
            preferCSSPageSize: true,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            pageSize: {
              width: page.width / cssPixelsPerInch,
              height: page.height / cssPixelsPerInch,
            },
          });

          results.push(new Uint8Array(pdf));
        } finally {
          registered.dispose();
        }

        await renderSequentially(index + 1);
      };

      try {
        await renderSequentially(0);
      } finally {
        if (!win.isDestroyed()) win.destroy();
      }

      return results;
    },
    catch: () => new PdfPrintError({ message: "Electron printToPDF failed." }),
  });

  return yield* mergeVectorPdfPages(buffers).pipe(
    Effect.mapError(() => new PdfPrintError({ message: "Could not assemble vector PDF pages." })),
  );
});
