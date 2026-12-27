import { LayerId } from "@draftroom/core";
import { Effect, Predicate } from "effect";
import { expect, it } from "vitest";
import { checkExportSize, exportNodesForMcp } from "./mcp-export.ts";

it("refuses unsupported webm format with a clear typed UnsupportedFormat error", async () => {
  const err = await Effect.runPromise(
    exportNodesForMcp([], { nodeId: LayerId.make("card"), format: "webm" }).pipe(Effect.flip),
  );

  expect(Predicate.isTagged(err, "McpExportError")).toBe(true);

  if (Predicate.isTagged(err, "McpExportError")) {
    expect(err.code).toBe("UnsupportedFormat");
    expect(err.format).toBe("webm");
    expect(err.message).toContain("WebM");
    expect(err.message).toContain("mp4");
  }
});

it("enforces the output byte limit with a typed ExportTooLarge error", async () => {
  expect(Effect.runSync(Effect.isSuccess(checkExportSize("png", 1024, 2048)))).toBe(true);
  expect(Effect.runSync(Effect.isSuccess(checkExportSize("png", 2048, 2048)))).toBe(true);

  const err = await Effect.runPromise(checkExportSize("svg", 4096, 2048).pipe(Effect.flip));

  expect(Predicate.isTagged(err, "McpExportError")).toBe(true);

  if (Predicate.isTagged(err, "McpExportError")) {
    expect(err.code).toBe("ExportTooLarge");
    expect(err.format).toBe("svg");
    expect(err.maxBytes).toBe(2048);
    expect(err.actualBytes).toBe(4096);
  }
});
