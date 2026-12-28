import { LayerId, newLayer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Schema } from "effect";
import { button, enable, invoke } from "./mcp-client.ts";

const samplePngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const samplePngDataUrl = "data:image/png;base64," + samplePngBase64;

const createdNodes = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        parent: Schema.NullOr(Schema.NonEmptyString),
        geometry: Schema.Struct({
          x: Schema.Finite,
          y: Schema.Finite,
          width: Schema.Finite,
          height: Schema.Finite,
        }),
      }),
    ),
  }),
);

const createdComponent = Schema.decodeUnknownSync(
  Schema.Struct({
    componentId: Schema.NonEmptyString,
    nodeId: Schema.NonEmptyString,
  }),
);

const duplicateResult = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        parent: Schema.NullOr(Schema.NonEmptyString),
        geometry: Schema.Struct({
          x: Schema.Finite,
          y: Schema.Finite,
          width: Schema.Finite,
          height: Schema.Finite,
        }),
      }),
    ),
    duplicates: Schema.Array(
      Schema.Struct({
        sourceId: Schema.NonEmptyString,
        nodeId: Schema.NonEmptyString,
      }),
    ),
  }),
);

const jsxOutput = Schema.decodeUnknownSync(Schema.Struct({ jsx: Schema.NonEmptyString }));

function saved(page: Page) {
  return page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
}

async function openFixture(page: Page) {
  const board = {
    ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 320, height: 220 }),
    name: "Board",
    fill: "#f8fafc",
  };

  const slot = {
    ...newLayer(
      LayerId.make("slot-body"),
      "Frame",
      { x: 16, y: 16, width: 288, height: 120 },
      LayerId.make("board"),
    ),
    name: "BodySlot",
    fill: "#e2e8f0",
  };

  const photo = {
    ...newLayer(
      LayerId.make("photo"),
      "Rectangle",
      { x: 16, y: 148, width: 80, height: 56 },
      LayerId.make("board"),
    ),
    name: "Photo",
    fill: {
      kind: "image" as const,
      src: samplePngDataUrl,
      width: 2,
      height: 2,
      fit: "cover" as const,
    },
  };

  const locked = {
    ...newLayer(
      LayerId.make("locked-box"),
      "Rectangle",
      { x: 120, y: 148, width: 60, height: 56 },
      LayerId.make("board"),
    ),
    name: "Locked",
    fill: "#ef4444",
    locked: true,
  };

  const hidden = {
    ...newLayer(
      LayerId.make("hidden-box"),
      "Rectangle",
      { x: 200, y: 148, width: 60, height: 56 },
      LayerId.make("board"),
    ),
    name: "Hidden",
    fill: "#10b981",
    hidden: true,
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "studio.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        version: 1,
        name: "Studio",
        layers: [board, slot, photo, locked, hidden],
      }),
    ),
  });
  await expect(button(page, "Board")).toBeVisible();
}

test("read-only connection serves get_guide, batch get_font_family_info, get_fill_image, export, export_jsx, and list_comment_thread_authors", async ({
  page,
}) => {
  await openFixture(page);

  // Add a comment on the canvas so list_comment_thread_authors has real author activity.
  await page.keyboard.press("c");
  const boardEl = page.locator('[data-id="board"]');
  const box = await boardEl.boundingBox();

  if (box === null) throw new Error("Missing board box");
  await page.mouse.click(box.x + 40, box.y + 40);
  await page.getByPlaceholder(/comment/i).fill("Check contrast");
  await page.getByRole("button", { name: /^Post$/i }).click();
  await page.keyboard.press("Escape");

  const { client } = await enable(page, false);

  try {
    await page.keyboard.press("Escape");

    // 1. get_guide (success + failure)
    const guide = await invoke(client, "get_guide", { topic: "paper-mcp-instructions" });
    expect(guide).toMatchObject({
      topic: "paper-mcp-instructions",
      content: expect.stringContaining("write_jsx"),
    });

    const badGuide = await client.callTool({
      name: "get_guide",
      arguments: { topic: "nonexistent-topic" },
    });

    expect(badGuide.isError).toBe(true);

    // 2. get_font_family_info batch (success + failure)
    const batchFonts = await invoke(client, "get_font_family_info", {
      familyNames: ["Inter", "Playfair Display", "NotARealFontXYZ"],
    });

    expect(batchFonts).toMatchObject({
      localFontsChecked: false,
      fontsPerFamily: {
        Inter: { family: "Inter Variable", source: "web" },
        "Playfair Display": { family: "Playfair Display", source: "google" },
      },
      errors: {
        NotARealFontXYZ: { code: "FontNotFound" },
      },
    });

    const badFontArgs = await client.callTool({
      name: "get_font_family_info",
      arguments: { family: "Inter", familyNames: ["Inter"] },
    });

    expect(badFontArgs.isError).toBe(true);

    // 3. get_fill_image (success + failure)
    const fillReply = await client.callTool({
      name: "get_fill_image",
      arguments: { nodeId: "photo" },
    });

    expect(fillReply.isError).toBe(false);
    expect(fillReply.structuredContent).toMatchObject({
      nodeId: "photo",
      mimeType: "image/png",
      width: 2,
      height: 2,
    });
    expect(fillReply.content).toEqual([
      { type: "image", mimeType: "image/png", data: samplePngBase64 },
    ]);

    const nonImageFill = await client.callTool({
      name: "get_fill_image",
      arguments: { nodeId: "board" },
    });

    expect(nonImageFill.isError).toBe(true);
    expect(nonImageFill.structuredContent).toMatchObject({ code: "NoImageFill" });

    // 4. list_comment_thread_authors (success + failure)
    const authors = await invoke(client, "list_comment_thread_authors", {});
    expect(authors).toMatchObject({
      untrustedUserContent: true,
      total: 1,
      authors: [
        expect.objectContaining({
          threadCount: 1,
          messageCount: 1,
          openThreadCount: 1,
        }),
      ],
    });

    const badAuthors = await client.callTool({
      name: "list_comment_thread_authors",
      arguments: { status: "bogus" },
    });

    expect(badAuthors.isError).toBe(true);

    // 5. export_jsx vs get_jsx (clean output without internal IDs or editor attributes)
    const rawJsx = jsxOutput(await invoke(client, "get_jsx", { nodeId: "board" })).jsx;

    const cleanJsx = jsxOutput(
      await invoke(client, "export_jsx", { nodeId: "board", styles: "tailwind" }),
    ).jsx;

    expect(rawJsx).toContain('id={"board"}');
    expect(rawJsx).toContain('layer-name={"Board"}');
    expect(cleanJsx).not.toContain('id={"board"}');
    expect(cleanJsx).not.toContain("layer-name=");
    expect(cleanJsx).not.toContain("data-paper-locked");
    expect(cleanJsx).toContain("className=");

    const hiddenJsx = await client.callTool({
      name: "export_jsx",
      arguments: { nodeId: "hidden-box" },
    });

    expect(hiddenJsx.isError).toBe(true);
    expect(hiddenJsx.structuredContent).toMatchObject({ code: "NodeHidden" });

    // 6. export (png, jpg, webp, svg, pdf, multi-node, webm refusal, path refusal)
    const pngExport = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "png", scale: 2 },
    });

    expect(pngExport.isError).toBe(false);
    expect(pngExport.structuredContent).toMatchObject({
      format: "png",
      mimeType: "image/png",
      exports: [expect.objectContaining({ nodeId: "board", width: 640, height: 440 })],
    });
    expect(pngExport.content).toEqual([
      expect.objectContaining({ type: "image", mimeType: "image/png" }),
    ]);

    const jpgExport = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "jpg", scale: 1 },
    });

    expect(jpgExport.isError).toBe(false);
    expect(jpgExport.content).toEqual([
      expect.objectContaining({ type: "image", mimeType: "image/jpeg" }),
    ]);

    const svgExport = await client.callTool({
      name: "export",
      arguments: { nodeId: "photo", format: "svg" },
    });

    expect(svgExport.isError).toBe(false);
    expect(svgExport.content).toEqual([
      expect.objectContaining({
        type: "resource",
        resource: expect.objectContaining({ mimeType: "image/svg+xml" }),
      }),
    ]);

    const pdfExport = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "pdf", pdfQuality: "low", pdfResampling: false },
    });

    expect(pdfExport.isError).toBe(false);
    expect(pdfExport.structuredContent).toMatchObject({
      format: "pdf",
      mimeType: "application/pdf",
      exports: [
        expect.objectContaining({
          nodeId: "board",
          pdfQuality: "low",
          pdfResampling: false,
        }),
      ],
    });
    expect(pdfExport.content).toEqual([
      expect.objectContaining({
        type: "resource",
        resource: expect.objectContaining({ mimeType: "application/pdf" }),
      }),
    ]);

    const multiExport = await client.callTool({
      name: "export",
      arguments: { nodeIds: ["board", "photo"], format: "webp", scale: 1 },
    });

    expect(multiExport.isError).toBe(false);
    expect(multiExport.content).toHaveLength(2);

    const webmExport = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "webm", durationSeconds: 0.5, fps: 10 },
    });

    expect(webmExport.isError, JSON.stringify(webmExport.structuredContent)).toBe(false);
    expect(webmExport.structuredContent).toMatchObject({
      format: "webm",
      mimeType: "video/webm",
    });

    const pathRefusal = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "png", path: "/tmp/should-not-write.png" },
    });

    expect(pathRefusal.isError).toBe(true);
    expect(pathRefusal.structuredContent).toEqual({ code: "InvalidArguments" });

    // Edit tools are refused on read-only connections.
    const writeBlocked = await client.callTool({
      name: "write_jsx",
      arguments: { targetNodeId: "board", mode: "insert-children", jsx: "<div>No</div>" },
    });

    expect(writeBlocked.isError).toBe(true);

    const dupBlocked = await client.callTool({
      name: "duplicate_nodes",
      arguments: { nodeIds: ["board"] },
    });

    expect(dupBlocked.isError).toBe(true);
  } finally {
    await client.close();
  }
});

test("editing connection supports write_jsx (components and named slots), export_jsx_component, and duplicate_nodes with single-step undo", async ({
  page,
}) => {
  await openFixture(page);
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    // Create a reusable component first so write_jsx can instantiate it and export_jsx_component can export it cleanly.
    const badge = createdComponent(
      await invoke(client, "write_jsx_component", {
        name: "Status Badge",
        jsx: `<div layer-name="Status Badge" style={{ display: "flex", alignItems: "center", width: 140, height: 36, padding: 8, gap: 6, backgroundColor: "#143547", borderRadius: 18 }}>
          <div layer-name="Dot" style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: "#22c55e" }} />
          <p layer-name="Label" style={{ flex: 1, height: 20, fontSize: 14, color: "#ffffff" }}>Ready</p>
        </div>`,
        props: [
          { kind: "text", name: "label", slotName: "Label" },
          { kind: "boolean", name: "showDot", slotName: "Dot" },
        ],
      }),
    );

    const exportedComp = await invoke(client, "export_jsx_component", {
      componentId: badge.componentId,
      styles: "inline",
    });

    expect(exportedComp).toMatchObject({
      componentId: badge.componentId,
      componentName: "StatusBadge",
    });
    const compCode = jsxOutput(exportedComp).jsx;
    expect(compCode).toContain("export default function StatusBadge");
    expect(compCode).not.toContain("layer-name=");

    const notComp = await client.callTool({
      name: "export_jsx_component",
      arguments: { nodeId: "photo" },
    });

    expect(notComp.isError).toBe(true);
    expect(notComp.structuredContent).toMatchObject({ code: "NotAComponent" });

    // write_jsx inserting a component instance into a named slot target in one undo step.
    const beforeWrite = await saved(page);

    const inserted = createdNodes(
      await invoke(client, "write_jsx", {
        targetNodeId: "board",
        slot: "BodySlot",
        mode: "insert-children",
        jsx: `<StatusBadge layer-name="Live Badge" label="Deployed" showDot={false} />`,
      }),
    );

    expect(inserted.nodes[0]).toMatchObject({
      parent: "slot-body",
      name: "Live Badge",
    });
    await expect(page.locator('[data-name="Live Badge"]')).toContainText("Deployed");

    // Invalid slot or unknown component fails atomically without changing saved state.
    const afterInsert = await saved(page);

    const missingSlot = await client.callTool({
      name: "write_jsx",
      arguments: {
        targetNodeId: "board",
        slot: "MissingSlot",
        mode: "insert-children",
        jsx: "<div>Nope</div>",
      },
    });

    expect(missingSlot.isError).toBe(true);
    expect(await saved(page)).toBe(afterInsert);

    const unknownComponent = await client.callTool({
      name: "write_jsx",
      arguments: {
        targetNodeId: "board",
        mode: "insert-children",
        jsx: "<UnknownWidget />",
      },
    });

    expect(unknownComponent.isError).toBe(true);
    expect(await saved(page)).toBe(afterInsert);

    // Single undo reverts the entire write_jsx insertion.
    await button(page, "Undo").click();
    await expect.poll(() => saved(page)).toBe(beforeWrite);

    // duplicate_nodes places copied artboards in blank space in one undo step.
    const beforeDup = await saved(page);

    const dupBoard = duplicateResult(
      await invoke(client, "duplicate_nodes", { nodeIds: ["board"] }),
    );

    expect(dupBoard.duplicates).toHaveLength(1);
    const copiedBoard = dupBoard.nodes.find((n) => n.id === dupBoard.duplicates[0]?.nodeId);
    expect(copiedBoard).toBeDefined();
    expect(copiedBoard?.parent).toBeNull();
    // Original board is at x=0..320 and Status Badge is to its right; copied board must be in blank space!
    expect(copiedBoard?.geometry.x).toBeGreaterThanOrEqual(360);

    // Duplicating a locked layer fails atomically and leaves saved document untouched.
    const afterDup = await saved(page);

    const dupLocked = await client.callTool({
      name: "duplicate_nodes",
      arguments: { nodeIds: ["locked-box"] },
    });

    expect(dupLocked.isError).toBe(true);
    expect(dupLocked.structuredContent).toMatchObject({ code: "InvalidEdit" });
    expect(await saved(page)).toBe(afterDup);

    // Single undo removes the entire duplicated artboard tree.
    await button(page, "Undo").click();
    await expect.poll(() => saved(page)).toBe(beforeDup);

    // duplicate_nodes with explicit parentId clones into the target frame.
    const dupIntoSlot = duplicateResult(
      await invoke(client, "duplicate_nodes", {
        nodeIds: ["photo"],
        parentId: "slot-body",
      }),
    );

    expect(dupIntoSlot.nodes[0]).toMatchObject({ parent: "slot-body", name: "Photo" });
  } finally {
    await client.close();
  }
});

test("files connection supports list_resources, rename_resource, move_resources, archive_resources, unarchive_resources, and open_file", async ({
  page,
}) => {
  await openFixture(page);
  const { client } = await enable(page, "files");

  try {
    await page.keyboard.press("Escape");

    const folder = Schema.decodeUnknownSync(Schema.Struct({ folderId: Schema.NonEmptyString }))(
      await invoke(client, "create_folder", { name: "Sprint" }),
    );

    const createdFile = Schema.decodeUnknownSync(Schema.Struct({ fileId: Schema.NonEmptyString }))(
      await invoke(client, "create_file", { name: "Spec" }),
    );

    await invoke(client, "move_resources", {
      resourceIds: [createdFile.fileId],
      parentId: folder.folderId,
    });

    await invoke(client, "rename_resource", {
      resourceId: createdFile.fileId,
      name: "Spec v2",
    });

    const inFolder = await invoke(client, "list_resources", {
      folderId: folder.folderId,
      kind: "file",
    });

    expect(inFolder).toMatchObject({
      resources: [
        expect.objectContaining({
          id: createdFile.fileId,
          kind: "file",
          name: "Spec v2",
          parentId: folder.folderId,
        }),
      ],
    });

    await invoke(client, "archive_resources", {
      resourceIds: [folder.folderId, createdFile.fileId],
    });

    const openArchived = await client.callTool({
      name: "open_file",
      arguments: { fileId: createdFile.fileId },
    });

    expect(openArchived.isError).toBe(true);
    expect(openArchived.structuredContent).toEqual({ code: "Archived" });

    await invoke(client, "unarchive_resources", {
      resourceIds: [createdFile.fileId, folder.folderId],
    });

    const opened = await invoke(client, "open_file", { fileId: createdFile.fileId });
    expect(opened).toMatchObject({
      fileId: createdFile.fileId,
      name: "Spec v2",
      opened: true,
      alreadyOpen: false,
    });
    await expect(page.getByLabel("Document name")).toHaveValue("Spec v2");
  } finally {
    await client.close();
  }
});
