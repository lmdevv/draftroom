import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { LayerId, PageId, newLayer, type DesignFile } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Schema } from "effect";
import {
  PDFDocument,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
} from "pdf-lib";
import { button, enable, invoke } from "./mcp-client.ts";

function card(name: string, index: number, fill: string, ink: string) {
  const id = LayerId.make(name);
  const width = 240 + index * 20;
  const height = 144 + index * 12;
  const x = (index % 2) * 340;
  const y = Math.floor(index / 2) * 220;

  return [
    { ...newLayer(id, "Frame", { x, y, width, height }), name, fill },
    {
      ...newLayer(
        LayerId.make(name + "-sun"),
        "Ellipse",
        { x: width - 64, y: 18, width: 46, height: 46 },
        id,
      ),
      fill: ink,
    },
    {
      ...newLayer(
        LayerId.make(name + "-label"),
        "Text",
        { x: 18, y: 17, width: 135, height: 24 },
        id,
      ),
      fill: ink,
      text: "ATLAS   /   0" + String(index + 1),
      bold: true,
      fontSize: 13,
    },
    {
      ...newLayer(
        LayerId.make(name + "-title"),
        "Text",
        { x: 16, y: height - 76, width: width - 32, height: 66 },
        id,
      ),
      fill: ink,
      text: name,
      bold: true,
      fontSize: 54,
    },
  ];
}

async function openAtlas(page: Page) {
  const active = PageId.make("land");

  const file: DesignFile = {
    version: 2,
    name: "Atlas",
    activePageId: active,
    pages: [
      {
        name: "Land",
        id: active,
        layers: [
          ...card("Berry", 3, "#883745", "#ffd6c2"),
          ...card("Sky", 2, "#153367", "#a6cefc"),
          ...card("Sage", 1, "#cce7b5", "#184537"),
          ...card("Elm", 0, "#173e31", "#ffe6a6"),
        ],
      },
      {
        name: "Sea",
        id: PageId.make("sea"),
        layers: [
          ...card("Cove", 0, "#38cbc5", "#123438"),
          {
            ...newLayer(LayerId.make("hidden"), "Frame", { x: 500, y: 0, width: 220, height: 144 }),
            hidden: true,
          },
          {
            ...newLayer(LayerId.make("large"), "Frame", {
              x: 0,
              y: 300,
              width: 6200,
              height: 6200,
            }),
          },
        ],
      },
    ],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "atlas.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(button(page, "Elm")).toBeVisible();
}

const readPdf = Schema.decodeUnknownSync(
  Schema.Struct({
    isError: Schema.Literal(false),
    content: Schema.Tuple([
      Schema.Struct({
        type: Schema.Literal("resource"),
        resource: Schema.Struct({
          mimeType: Schema.Literal("application/pdf"),
          uri: Schema.String,
          blob: Schema.NonEmptyString,
        }),
      }),
    ]),
  }),
);

const elm = { width: 240, height: 144, fill: "173e31", ink: "ffe6a6" };

const sage = { width: 260, height: 156, fill: "cce7b5", ink: "184537" };

const sky = { width: 280, height: 168, fill: "153367", ink: "a6cefc" };

const berry = { width: 300, height: 180, fill: "883745", ink: "ffd6c2" };

const cove = { width: 240, height: 144, fill: "38cbc5", ink: "123438" };

async function verifyPages(
  result: Awaited<ReturnType<Client["callTool"]>>,
  expected: readonly (typeof elm)[],
  scale: number,
) {
  const { resource } = readPdf(result).content[0];
  expect(resource.uri).toMatch(/\.pdf$/);
  const bytes = Buffer.from(resource.blob, "base64");
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPages().map((item) => item.getSize())).toEqual(
    expected.map(({ width, height }) => ({ width: width * 0.75, height: height * 0.75 })),
  );

  const images = pdf.getPages().map((item) => {
    const resources = item.node.Resources()?.lookup(PDFName.of("XObject"), PDFDict);
    const key = resources?.keys()[0];

    if (!resources || !key) throw new Error("Missing page artwork");
    const image = resources.lookup(key);

    if (!(image instanceof PDFRawStream)) throw new Error("Missing image stream");

    const width = image.dict.lookup(PDFName.of("Width"), PDFNumber).asNumber();
    const height = image.dict.lookup(PDFName.of("Height"), PDFNumber).asNumber();
    const pixels = Buffer.from(decodePDFRawStream(image).decode());
    const center = (41 * scale * width + width - 41 * scale) * 3;

    return {
      width,
      height,
      fill: pixels.toString("hex", 0, 3),
      ink: pixels.toString("hex", center, center + 3),
    };
  });

  expect(images).toEqual(
    expected.map(({ width, height, fill, ink }) => ({
      width: width * scale,
      height: height * scale,
      fill,
      ink,
    })),
  );

  return bytes;
}

const name = "export_combined_pdf";

test("Atlas combines two rows in canvas order and preserves request order across pages", async ({
  page,
}, info) => {
  await openAtlas(page);
  await button(page, "Sage").click();
  await button(page, "Elm").click({ modifiers: ["Shift"] });
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    const manifest = (await client.listTools()).tools.find((item) => item.name === name);
    expect(manifest?.annotations?.readOnlyHint).toBe(true);
    const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
    const before = await saved();
    const view = await invoke(client, "get_selection");
    await page.screenshot({ path: info.outputPath("atlas-canvas.png") });
    const nodeIds = ["Sage", "Elm", "Berry", "Sky"];
    const result = await client.callTool({ name, arguments: { nodeIds, scale: 2 } });
    expect(result.structuredContent).toMatchObject({
      pages: ["Elm", "Sage", "Sky", "Berry"].map((nodeId) => ({ nodeId, pageId: "land" })),
      order: "canvas",
      scale: 2,
    });

    const bytes = await verifyPages(result, [elm, sage, sky, berry], 2);

    await info.attach("atlas.pdf", { body: bytes, contentType: "application/pdf" });

    const requested = await client.callTool({
      name,
      arguments: { nodeIds: ["Cove", ...nodeIds], order: "request" },
    });

    expect(requested.structuredContent).toMatchObject({
      pages: [{ nodeId: "Cove", pageId: "sea" }, ...nodeIds.map((nodeId) => ({ nodeId }))],
      order: "request",
      scale: 1,
    });

    const alternate = await verifyPages(requested, [cove, sage, elm, berry, sky], 1);

    await info.attach("atlas-request.pdf", { body: alternate, contentType: "application/pdf" });
    const selected = await client.callTool({ name, arguments: {} });
    expect(selected.structuredContent).toMatchObject({
      pages: [{ nodeId: "Elm" }, { nodeId: "Sage" }],
    });
    await verifyPages(selected, [elm, sage], 1);
    expect(await invoke(client, "get_selection")).toEqual(view);
    expect(await saved()).toBe(before);
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("Atlas returns no partial PDF for invalid, hidden or oversized artboards", async ({
  page,
}) => {
  await openAtlas(page);
  const { client } = await enable(page);

  try {
    const reject = async (args: Schema.JsonObject, code: string) => {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).toBe(true);
      expect(response.structuredContent).toMatchObject({ code });
      expect(response.content).toEqual([expect.objectContaining({ type: "text" })]);
      await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
    };

    await reject({}, "NoArtboards");
    await reject({ nodeIds: [] }, "InvalidArguments");
    await reject({ nodeIds: ["Elm"], scale: 0 }, "InvalidArguments");
    await reject({ nodeIds: ["Elm", "Elm"] }, "DuplicateArtboard");
    await reject({ nodeIds: ["Elm", "unknown"] }, "NodeNotFound");
    await reject({ nodeIds: ["Elm", "Cove-sun"] }, "NotArtboard");
    await reject({ nodeIds: ["Elm", "hidden"] }, "NodeHidden");
    await reject({ nodeIds: ["Elm", "large"] }, "PdfTooLarge");
    await page.context().route("**/pdf-worker.ts*", (route) => route.abort(), { times: 1 });
    await reject({ nodeIds: ["Cove"] }, "PdfFailed");
    await verifyPages(
      await client.callTool({ name, arguments: { nodeIds: ["Cove"], scale: 3 } }),
      [cove],
      3,
    );
  } finally {
    await client.close();
  }
});
