import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, newShadow, type Layer, type Shadow, type Sheet } from "@draftroom/core";
import { comparePixels } from "./compare-pixels.ts";
import { button, enable, invoke } from "./mcp-client.ts";
import { decodeMcpPdfResponse } from "./pdf-schema.ts";
import { renderPdfPagePng, writePdfArtifact } from "./pdf-verify.ts";

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

const status = (page: Page) => page.locator("output.status");

const board = {
  ...newLayer(LayerId.make("quay"), "Frame", { x: 0, y: 0, width: 480, height: 320 }),
  name: "Quay",
  fill: "#ffffff",
};

const cast: Shadow = {
  inset: false,
  visible: true,
  x: 12,
  y: 14,
  blur: 0,
  spread: 9,
  color: "#0000ff",
  opacity: 1,
};

const child = (name: string, kind: Layer["kind"], x: number, y: number, w: number, h: number) => ({
  ...newLayer(LayerId.make(name.toLowerCase()), kind, { x, y, width: w, height: h }, board.id),
  name,
});

const sign: Layer = {
  ...child("Sign", "Text", 30, 24, 160, 60),
  text: "HH",
  bold: true,
  fontSize: 48,
  fill: "#ff0000",
  shadows: [cast],
};

/** A triangle: its box has a large empty corner at the top right. */
const sail: Layer = {
  ...child("Sail", "Path", 260, 24, 120, 90),
  fill: "#ff0000",
  fillEnabled: true,
  shadows: [cast],
  path: {
    width: 120,
    height: 90,
    closed: true,
    nodes: [
      { x: 0, y: 0 },
      { x: 120, y: 90 },
      { x: 0, y: 90 },
    ],
  },
};

async function openSheet(page: Page, layers: readonly Layer[]) {
  const sheet: Sheet = { version: 1, name: "Quay", layers };
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "quay.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(layer(page, "Quay")).toBeVisible();
}

async function openMarkup(page: Page, markup: string) {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "quay.html",
    mimeType: "text/html",
    buffer: Buffer.from(markup),
  });
  await expect(layer(page, "Quay")).toBeVisible();
}

async function chooseType(page: Page, type: "Box shadow" | "Drop shadow") {
  await button(page, "Shadow settings").click();
  await page
    .getByRole("menu", { name: "Shadow type" })
    .getByRole("menuitemradio", { name: new RegExp("^" + type) })
    .click();
}

async function edit(page: Page, name: string, value: string) {
  await field(page, name).fill(value);
  await field(page, name).press("Enter");
}

/** Screenshot of the artboard with nothing selected or hovered. */
async function stage(page: Page) {
  // Each press moves the selection to the parent, then clears it.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Layer name", { exact: true })).toHaveCount(0);
  await page.mouse.move(2, 2);

  return layer(page, "Quay").screenshot({ path: test.info().outputPath("canvas.png") });
}

/** The canvas smooths diagonal and round edges a little differently, with or without a shadow. */
async function matchesCanvas(page: Page, exported: Buffer, canvas: Buffer) {
  const difference = await page.evaluate(
    async ([a, b]) => {
      const surface = document.createElement("canvas");
      const ctx = surface.getContext("2d");

      if (!ctx) throw new Error("Missing canvas");

      const pixels = async (data: string) => {
        const img = new Image();
        img.src = "data:image/png;base64," + data;
        await img.decode();
        surface.width = img.width;
        surface.height = img.height;
        ctx.drawImage(img, 0, 0);

        return ctx.getImageData(0, 0, img.width, img.height).data;
      };

      const first = await pixels(a);
      const second = await pixels(b);
      const gaps = first.map((value, index) => Math.abs(value - (second[index] ?? 0)));

      return {
        same: first.length === second.length,
        largest: gaps.reduce((most, gap) => Math.max(most, gap), 0),
        channels: gaps.filter((gap) => gap > 2).length,
      };
    },
    [exported.toString("base64"), canvas.toString("base64")] as const,
  );

  expect(difference.same).toBe(true);
  expect(difference.largest).toBeLessThanOrEqual(32);
  // Under half a percent of the artboard's channels, all on edges.
  expect(difference.channels).toBeLessThan(480 * 320 * 4 * 0.005);
}

/** Count pixels of the blue shadow within a rectangle of an image. */
async function blue(
  page: Page,
  image: Buffer,
  area: { x: number; y: number; width: number; height: number },
) {
  return page.evaluate(
    async ({ data, box }) => {
      const img = new Image();
      img.src = "data:image/png;base64," + data;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Missing canvas");
      ctx.drawImage(img, 0, 0);
      const { data: pixels } = ctx.getImageData(box.x, box.y, box.width, box.height);
      let count = 0;

      for (let at = 0; at < pixels.length; at += 4)
        if ((pixels[at] ?? 255) < 40 && (pixels[at + 1] ?? 255) < 40 && (pixels[at + 2] ?? 0) > 200)
          count += 1;

      return count;
    },
    { data: image.toString("base64"), box: area },
  );
}

async function save(page: Page, action: string, filename: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();
  const path = test.info().outputPath(filename);
  await (await pending).saveAs(path);

  return path;
}

test("a new shadow is soft, small and black at 20 percent", async ({ page }) => {
  await openSheet(page, [board, { ...child("Tile", "Rectangle", 40, 40, 120, 80) }]);
  await button(page, "Tile").click();
  await button(page, "Add shadow").click();

  await expect(field(page, "Shadow 1 X")).toHaveValue("0");
  await expect(field(page, "Shadow 1 Y")).toHaveValue("2");
  await expect(field(page, "Shadow 1 Blur")).toHaveValue("3");
  await expect(field(page, "Shadow 1 Spread")).toHaveValue("0");
  await expect(field(page, "Shadow 1 hex")).toHaveValue("#000000");
  await expect(field(page, "Shadow 1 opacity")).toHaveValue("20");
  await expect(layer(page, "Tile")).toHaveCSS("box-shadow", "rgba(0, 0, 0, 0.2) 0px 2px 3px 0px");
});

test("the type menu switches a text shadow from its box to its letters, keeps spread, and undoes", async ({
  page,
}, info) => {
  await openSheet(page, [board, sign]);
  const box = { x: 0, y: 0, width: 230, height: 130 };
  const boxed = await blue(page, await stage(page), box);
  await button(page, "Sign").click();
  await expect(field(page, "Shadow 1 Spread")).toHaveValue("9");
  await chooseType(page, "Drop shadow");
  await expect(layer(page, "Sign")).toHaveCSS("box-shadow", "none");
  await expect(layer(page, "Sign")).toHaveCSS(
    "filter",
    "drop-shadow(rgb(0, 0, 255) 12px 14px 0px)",
  );
  await expect(field(page, "Shadow 1 Spread")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("drop-shadow-inspector.png") });
  const dropped = await stage(page);
  const letters = await blue(page, dropped, box);
  // The box shadow fills an area; the drop shadow only covers the offset letters.
  expect(letters).toBeGreaterThan(200);
  expect(letters).toBeLessThan(boxed / 3);
  // The gap to the right of the letters stays clear, although it is inside the layer's box.
  expect(await blue(page, dropped, { x: 130, y: 30, width: 60, height: 50 })).toBe(0);

  await button(page, "Undo").click();
  await expect(layer(page, "Sign")).toHaveCSS("box-shadow", "rgb(0, 0, 255) 12px 14px 0px 9px");
  await button(page, "Redo").click();
  await page.reload();
  await expect(layer(page, "Sign")).toHaveCSS(
    "filter",
    "drop-shadow(rgb(0, 0, 255) 12px 14px 0px)",
  );
  await button(page, "Sign").click();
  await chooseType(page, "Box shadow");
  await expect(field(page, "Shadow 1 Spread")).toHaveValue("9");
  await expect(layer(page, "Sign")).toHaveCSS("box-shadow", "rgb(0, 0, 255) 12px 14px 0px 9px");
});

test("a drop shadow follows a vector outline, and a path takes one from its first shadow", async ({
  page,
}) => {
  await openSheet(page, [board, { ...sail, shadows: [] }]);
  await button(page, "Sail").click();
  await button(page, "Add shadow").click();
  await expect(field(page, "Shadow 1 type").locator("option:checked")).toHaveText("Drop shadow");
  await edit(page, "Shadow 1 X", "12");
  await edit(page, "Shadow 1 Y", "14");
  await edit(page, "Shadow 1 Blur", "0");
  await edit(page, "Shadow 1 opacity", "100");
  await field(page, "Shadow 1 hex").fill("#0000ff");
  await field(page, "Shadow 1 hex").press("Enter");
  await expect(layer(page, "Sail")).toHaveCSS(
    "filter",
    "drop-shadow(rgb(0, 0, 255) 12px 14px 0px)",
  );
  const image = await stage(page);
  expect(await blue(page, image, { x: 275, y: 115, width: 110, height: 12 })).toBeGreaterThan(900);
  // The empty corner of the triangle's box has no shadow.
  expect(await blue(page, image, { x: 340, y: 24, width: 60, height: 40 })).toBe(0);
});

/** A disc on a transparent PNG, as a data URL. */
async function disc(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 80;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#d8452e";
    ctx.beginPath();
    ctx.arc(40, 40, 30, 0, Math.PI * 2);
    ctx.fill();

    return canvas.toDataURL("image/png");
  });
}

const item = (name: string, style: string) =>
  '<div layer-name="' + name + '" style="position:absolute;' + style + '"></div>';

test("both types match native CSS on the canvas and in PNG, HTML and SVG exports", async ({
  page,
  browser,
}, info) => {
  await page.goto("/");

  const markup =
    '<article layer-name="Quay" style="position:relative;width:480px;height:320px;overflow:hidden;background:#f4ead6">' +
    '<div layer-name="Buoy" style="position:absolute;left:24px;top:24px;width:80px;height:80px;background:url(' +
    (await disc(page)) +
    ') 0 0/80px 80px no-repeat;filter:drop-shadow(10px 12px 3px rgba(20,40,120,.7))"></div>' +
    item(
      "Crate",
      "left:150px;top:30px;width:110px;height:70px;border-radius:14px;background:#5aa389;box-shadow:inset 3px 4px 6px rgba(255,255,255,.6),8px 10px 12px 2px rgba(60,30,10,.5)",
    ) +
    item(
      "Lamp",
      "left:310px;top:30px;width:110px;height:70px;border-radius:14px;background:#e0a63a;box-shadow:inset 0 0 10px 2px rgba(120,20,20,.7);filter:drop-shadow(6px 8px 4px rgba(20,20,90,.8)) drop-shadow(-6px -4px 2px rgba(180,20,90,.5)) hue-rotate(80deg) blur(1px)",
    ) +
    '<div layer-name="Hoist" style="position:absolute;left:30px;top:180px;width:150px;height:90px;filter:drop-shadow(8px 9px 2px rgba(0,0,0,.6))">' +
    item("Hook", "left:10px;top:8px;width:40px;height:40px;border-radius:50%;background:#28536b") +
    item("Hold", "left:84px;top:40px;width:44px;height:36px;background:#c2948a") +
    "</div></article>";

  await openMarkup(page, markup);
  await expect(status(page)).not.toContainText("omitted");
  await expect(layer(page, "Buoy")).toHaveCSS("box-shadow", "none");
  await button(page, "Lamp").click();
  await expect(field(page, "Shadow 1 type").locator("option:checked")).toHaveText("Drop shadow");
  await expect(
    page.getByRole("group", { name: "Shadow 3", exact: true }).getByText("Inner shadow"),
  ).toBeAttached();
  const offline = await browser.newPage({ offline: true });

  try {
    await offline.setContent("<style>body{margin:0}</style>" + markup);

    const reference = await offline
      .locator("article")
      .screenshot({ path: info.outputPath("shadow-types-css.png") });

    const compare = (image: Buffer) => comparePixels(page, reference, image, 480, 320);
    await matchesCanvas(page, reference, await stage(page));
    await button(page, "Quay").click();
    const html = await save(page, "Export HTML", "quay.html");
    await offline.goto(pathToFileURL(html).href);
    await compare(await offline.locator("main").screenshot());
    await field(page, "Export scale").selectOption("1");
    const png = await save(page, "Download PNG", "quay.png");
    await compare(await readFile(png));
    await field(page, "Export format").selectOption("svg");
    const svg = await save(page, "Download SVG", "quay.svg");
    await offline.goto(pathToFileURL(svg).href);
    await expect(offline.locator("parsererror")).toHaveCount(0);
    await compare(
      await offline
        .locator("svg")
        .first()
        .screenshot({
          path: info.outputPath("shadow-types-svg.png"),
        }),
    );

    // The exported page opens again with the same shadow types.
    await openMarkup(page, await readFile(html, "utf8"));
    await expect(layer(page, "Buoy")).toHaveCSS("filter", /^drop-shadow\(/);
    await expect(layer(page, "Crate")).toHaveCSS("filter", "none");
    await matchesCanvas(page, reference, await stage(page));
  } finally {
    await offline.close();
  }
});

test("text and vector drop shadows export the same pixels to PNG, HTML and SVG", async ({
  page,
  browser,
}, info) => {
  const soft = { ...cast, blur: 4, spread: 0, opacity: 0.6 };
  await openSheet(page, [
    board,
    { ...sign, shadows: [soft], shadowType: "drop" },
    { ...sail, shadows: [soft], shadowType: "drop" },
  ]);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const canvas = await stage(page);
  const offline = await browser.newPage({ offline: true });

  try {
    await button(page, "Quay").click();
    await offline.goto(pathToFileURL(await save(page, "Export HTML", "quay.html")).href);
    await offline.evaluate(() => document.fonts.ready.then(() => true));
    const reference = await offline.locator("main").screenshot();
    await matchesCanvas(page, reference, canvas);
    const compare = (image: Buffer) => comparePixels(page, reference, image, 480, 320);
    await field(page, "Export scale").selectOption("1");
    await compare(await readFile(await save(page, "Download PNG", "quay.png")));
    await field(page, "Export format").selectOption("svg");
    await offline.goto(pathToFileURL(await save(page, "Download SVG", "quay.svg")).href);
    const svg = offline.locator("svg").first();
    await compare(await svg.screenshot({ path: info.outputPath("text-path-svg.png") }));
  } finally {
    await offline.close();
  }
});

test("agents set and read a drop shadow, and the PDF keeps its look with a warning", async ({
  page,
}, info) => {
  await openSheet(page, [board, { ...sign, shadows: [] }]);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const { client } = await enable(page, true);

  try {
    await invoke(client, "update_styles", {
      updates: [
        {
          nodeIds: [sign.id],
          styles: { filter: "drop-shadow(12px 14px 0 #0000ff) saturate(1.5)" },
        },
      ],
    });
    await expect(layer(page, "Sign")).toHaveCSS(
      "filter",
      "drop-shadow(rgb(0, 0, 255) 12px 14px 0px) saturate(1.5)",
    );
    expect(await invoke(client, "get_computed_styles", { nodeIds: [sign.id] })).toMatchObject({
      nodes: [
        {
          styles: {
            boxShadow: "none",
            filter: "drop-shadow(rgb(0, 0, 255) 12px 14px 0px) saturate(1.5)",
          },
        },
      ],
    });
    await button(page, "Sign").click();
    await expect(field(page, "Shadow 1 type").locator("option:checked")).toHaveText("Drop shadow");

    const response = await client.callTool({
      name: "export_combined_pdf",
      arguments: { nodeIds: [board.id], quality: "high" },
    });

    expect(response.isError).toBe(false);
    expect(response.structuredContent).toMatchObject({
      mode: "vector",
      warnings: [expect.stringContaining("Drop shadow on “Sign” exported as an image.")],
    });
    const pdf = info.outputPath("quay.pdf");
    const { resource } = decodeMcpPdfResponse(response).content[0];
    await writePdfArtifact(pdf, Buffer.from(resource.blob, "base64"));
    const printed = await readFile(renderPdfPagePng(pdf, 1, info.outputPath("quay-pdf"), 96));
    const letters = { x: 0, y: 0, width: 230, height: 130 };
    const drawn = await blue(page, await stage(page), letters);
    const inPdf = await blue(page, printed, letters);
    expect(Math.abs(inPdf - drawn)).toBeLessThan(drawn * 0.15);
    // Nothing but the letters casts a shadow.
    expect(await blue(page, printed, { x: 130, y: 30, width: 60, height: 50 })).toBe(0);
  } finally {
    await client.close();
  }
});

test("copied styles carry the shadow type", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const tile = { ...child("Tile", "Rectangle", 40, 180, 120, 80), shadows: [newShadow] };
  await openSheet(page, [board, { ...sign, shadowType: "drop" }, tile]);
  await button(page, "Sign").click();
  await button(page, "Copy styles").click();
  await expect(status(page)).toHaveText("Copied styles");
  await button(page, "Tile").click();
  await button(page, "Paste styles").click();
  await expect(layer(page, "Tile")).toHaveCSS(
    "filter",
    "drop-shadow(rgb(0, 0, 255) 12px 14px 0px)",
  );
  await expect(layer(page, "Tile")).toHaveCSS("box-shadow", "none");
});
