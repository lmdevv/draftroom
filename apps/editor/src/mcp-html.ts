import { Effect } from "effect";
import type { DesignFile, Layer, LayerId } from "@draftroom/core";
import { importHtml } from "./import-html.ts";
import { failedImagesText, resolveHtmlRemoteImages } from "./import-remote-images.ts";
import { reject } from "./mcp-pages.ts";

/** The local MCP bridge closes an edit after ten seconds. */
const imageDeadlineMs = 7_000;

/** Import agent markup whole. Omitted markup or a missing image rejects the edit. */
export const importMcpHtml = Effect.fn("mcp.importHtml")(function* (
  html: string,
  fresh: () => LayerId,
  file: DesignFile,
  parent?: Layer,
  allowContentSlots?: boolean,
) {
  const images = yield* resolveHtmlRemoteImages(html, imageDeadlineMs);

  const imported = yield* importHtml(html, { x: 0, y: 0 }, fresh, file, {
    images,
    ...(parent !== undefined && { parent }),
    ...(allowContentSlots === true && { allowContentSlots: true }),
  });

  if (imported.skipped) return yield* reject(["Unsupported markup", ...imported.notes].join(". "));

  if (imported.failedImages.length > 0)
    return yield* reject(failedImagesText(imported.failedImages));

  return imported;
});
