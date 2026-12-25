import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDict, type PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";

function resolvePopplerBinary(tool: "pdftotext" | "pdfinfo"): string {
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
