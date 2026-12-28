import { LayerId, newLayer, PageId, ToolCall } from "@draftroom/core";
import { Effect, Predicate, Schema } from "effect";
import { expect, it } from "vitest";
import { indexScene } from "./geometry.ts";
import { checkExportSize, exportNodesForMcp } from "./mcp-export.ts";

it("routes webm exports through the browser video encoder and reports clear browser errors", async () => {
  const layer = newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 120, height: 80 });
  const scene = indexScene({ version: 1, name: "Video", layers: [layer] });

  const err = await Effect.runPromise(
    exportNodesForMcp([{ node: layer, scene, pageId: PageId.make("canvas") }], {
      nodeId: layer.id,
      format: "webm",
    }).pipe(Effect.flip),
  );

  expect(Predicate.isTagged(err, "VideoExportFailure")).toBe(true);

  if (Predicate.isTagged(err, "VideoExportFailure")) {
    expect(err.reason).toBe("UnsupportedBrowser");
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

it("takes saved rows or a format, never both", () => {
  const accepts = Schema.is(ToolCall);
  const call = (args: Schema.JsonObject) => accepts({ name: "export", arguments: args });

  expect(call({ savedExports: true })).toBe(true);
  expect(call({ savedExports: true, nodeId: "card" })).toBe(true);
  expect(call({ savedExports: true, nodeIds: ["card", "photo"] })).toBe(true);
  expect(call({ format: "png", nodeId: "card" })).toBe(true);

  expect(call({ savedExports: true, nodeId: "card", format: "png" })).toBe(false);
  expect(call({ savedExports: true, scale: 2 })).toBe(false);
  expect(call({ savedExports: false, nodeId: "card" })).toBe(false);
  expect(call({ format: "png" })).toBe(false);
  expect(call({ nodeId: "card" })).toBe(false);
});

it("says how to save rows when the file has none", async () => {
  const err = await Effect.runPromise(
    exportNodesForMcp([], { savedExports: true }).pipe(Effect.flip),
  );

  expect(err).toMatchObject({ code: "NoSavedExports" });
  expect(err.message).toContain("set_exports");
});
