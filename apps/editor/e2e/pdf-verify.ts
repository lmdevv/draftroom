import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDict, type PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";

function resolvePopplerBinary(tool: "pdftotext" | "pdfinfo" | "pdftoppm" | "pdffonts"): string {
  try {
    execFileSync(tool, ["-v"], { stdio: "ignore" });

    return tool;
  } catch {
    // When running outside `nix develop` on NixOS, locate poppler-utils in /nix/store.
  }

  if (existsSync("/nix/store")) {
    const entries = readdirSync("/nix/store")
      .filter((entry) => entry.includes("poppler-utils"))
      .toSorted()
      .toReversed();

    for (const entry of entries) {
      const candidate = join("/nix/store", entry, "bin", tool);

      if (existsSync(candidate)) return candidate;
    }
  }

  return tool;
}

/** Write raw PDF bytes to a test artifact file. */
export async function writePdfArtifact(filePath: string, bytes: Uint8Array): Promise<void> {
  await writeFile(filePath, bytes);
}

/** Read raw PDF bytes from a downloaded test artifact file. */
export async function readPdfArtifact(filePath: string): Promise<Buffer> {
  return await readFile(filePath);
}

/** Extract selectable text from a PDF file using poppler `pdftotext`. */
export function extractPdfText(filePath: string): string {
  return execFileSync(resolvePopplerBinary("pdftotext"), [filePath, "-"], {
    encoding: "utf8",
  });
}

/** Inspect PDF metadata and page count using poppler `pdfinfo`. */
export function inspectPdfInfo(filePath: string): string {
  return execFileSync(resolvePopplerBinary("pdfinfo"), [filePath], {
    encoding: "utf8",
  });
}

/** Inspect embedded fonts inside a PDF file using poppler `pdffonts`. */
export function inspectPdfFonts(filePath: string): string {
  return execFileSync(resolvePopplerBinary("pdffonts"), [filePath], {
    encoding: "utf8",
  });
}

/** Render one 1-indexed PDF page to a PNG file using poppler `pdftoppm`. */
export function renderPdfPagePng(
  filePath: string,
  pageNumber: number,
  outputPrefix: string,
  dpi = 144,
): string {
  execFileSync(
    resolvePopplerBinary("pdftoppm"),
    [
      "-png",
      "-singlefile",
      "-r",
      String(dpi),
      "-f",
      String(pageNumber),
      "-l",
      String(pageNumber),
      filePath,
      outputPrefix,
    ],
    { stdio: "ignore" },
  );

  return outputPrefix + ".png";
}

/** Browser-executable scanline sharpness probe for rendered PDF PNGs. */
export async function measurePngScanline(options: {
  readonly dataUrl: string;
  readonly yRatio: number;
  readonly xStartRatio: number;
  readonly xEndRatio: number;
}): Promise<{
  readonly width: number;
  readonly height: number;
  readonly maxStep: number;
  readonly redSpan: number;
}> {
  const image = new Image();
  image.src = options.dataUrl;
  await image.decode();

  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");

  if (ctx === null) throw new Error("Missing 2D canvas context");
  ctx.drawImage(image, 0, 0);

  const y = Math.min(
    canvas.height - 1,
    Math.max(0, Math.round(options.yRatio * (canvas.height - 1))),
  );

  const x0 = Math.min(
    canvas.width - 1,
    Math.max(0, Math.round(options.xStartRatio * (canvas.width - 1))),
  );

  const x1 = Math.min(
    canvas.width - 1,
    Math.max(x0 + 1, Math.round(options.xEndRatio * (canvas.width - 1))),
  );

  const row = ctx.getImageData(x0, y, x1 - x0 + 1, 1).data;

  let maxStep = 0;
  let minRed = 255;
  let maxRed = 0;

  for (let index = 0; index < row.length; index += 4) {
    const r = row[index] ?? 0;
    const g = row[index + 1] ?? 0;
    const b = row[index + 2] ?? 0;

    if (r < minRed) minRed = r;

    if (r > maxRed) maxRed = r;

    if (index >= 4) {
      const pr = row[index - 4] ?? 0;
      const pg = row[index - 3] ?? 0;
      const pb = row[index - 2] ?? 0;
      const step = (Math.abs(r - pr) + Math.abs(g - pg) + Math.abs(b - pb)) / 3;

      if (step > maxStep) maxStep = step;
    }
  }

  return {
    width: canvas.width,
    height: canvas.height,
    maxStep,
    redSpan: maxRed - minRed,
  };
}

export type EmbeddedPdfImage = {
  readonly width: number;
  readonly height: number;
  readonly hasSoftMask: boolean;
  readonly filter: string;
};

function collectImagesFromResources(
  resources: PDFDict | undefined,
  seen: Set<unknown>,
  out: EmbeddedPdfImage[],
) {
  if (resources === undefined) return;
  const xObjects = resources.lookupMaybe(PDFName.of("XObject"), PDFDict);

  if (xObjects === undefined) return;

  for (const key of xObjects.keys()) {
    const entry = xObjects.lookup(key);

    if (!(entry instanceof PDFRawStream) || seen.has(entry)) continue;
    seen.add(entry);
    const subtype = entry.dict.lookup(PDFName.of("Subtype"));

    if (subtype === PDFName.of("Image")) {
      const width = entry.dict.lookupMaybe(PDFName.of("Width"), PDFNumber)?.asNumber() ?? 0;
      const height = entry.dict.lookupMaybe(PDFName.of("Height"), PDFNumber)?.asNumber() ?? 0;
      const hasSoftMask = entry.dict.has(PDFName.of("SMask"));
      const filterObj = entry.dict.lookup(PDFName.of("Filter"));
      const filter = filterObj !== undefined ? filterObj.toString() : "";
      out.push({ width, height, hasSoftMask, filter });
    } else if (subtype === PDFName.of("Form")) {
      const nestedResources = entry.dict.lookupMaybe(PDFName.of("Resources"), PDFDict);
      collectImagesFromResources(nestedResources, seen, out);
    }
  }
}

/** Collect every embedded image XObject (including nested Form XObjects) on each PDF page. */
export function collectPageImages(pdf: PDFDocument): readonly (readonly EmbeddedPdfImage[])[] {
  return pdf.getPages().map((page) => {
    const out: EmbeddedPdfImage[] = [];
    collectImagesFromResources(page.node.Resources(), new Set(), out);

    return out;
  });
}
