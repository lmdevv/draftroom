import { expect, test, type Page } from "@playwright/test";
import {
  buildFigmaClipboardHtml,
  encodeCommandsBlob,
  encodeVectorNetworkBlob,
} from "../src/figma-kiwi-fixture.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

const status = (page: Page) => page.locator("output.status");

const navy = { type: "SOLID", color: { r: 0.1, g: 0.2, b: 0.3, a: 1 } };

const orange = { type: "SOLID", color: { r: 1, g: 0.6, b: 0.2, a: 1 } };

const stamp = {
  type: "RECTANGLE",
  name: "Stamp",
  width: 56,
  height: 56,
  rectangleCornerRadii: [16, 8, 16, 8],
  fills: [orange],
  strokes: [navy],
  strokeAlign: "INSIDE",
  strokeWeight: 3,
};

const ticket = {
  type: "FRAME",
  name: "Ferry ticket",
  absoluteBoundingBox: { x: 120, y: 30, width: 470, height: 150 },
  layoutMode: "HORIZONTAL",
  itemSpacing: 20,
  paddingTop: 12,
  paddingRight: 26,
  paddingBottom: 14,
  paddingLeft: 24,
  counterAxisAlignItems: "CENTER",
  cornerRadius: 24,
  fills: [{ type: "SOLID", color: { r: 1, g: 0.96, b: 0.85 } }],
  effects: [{ type: "DROP_SHADOW" }],
  children: [
    stamp,
    {
      type: "FRAME",
      name: "Itinerary",
      width: 284,
      height: 86,
      layoutMode: "VERTICAL",
      itemSpacing: 6,
      layoutSizingHorizontal: "FILL",
      layoutSizingVertical: "HUG",
      children: [
        {
          type: "TEXT",
          name: "Destination",
          characters: "Cape Alder",
          width: 230,
          height: 42,
          style: {
            fontFamily: "Inter",
            fontSize: 32,
            fontWeight: 740,
            italic: true,
            letterSpacing: 0.5,
            lineHeightPx: 40,
            textAlignHorizontal: "LEFT",
          },
          fills: [navy],
        },
        {
          type: "RECTANGLE",
          name: "Route",
          width: 220,
          height: 8,
          layoutSizingHorizontal: "FILL",
          cornerRadius: 4,
          fills: [
            {
              type: "GRADIENT_LINEAR",
              gradientHandlePositions: [
                { x: 0, y: 0 },
                { x: 1, y: 0 },
              ],
              gradientStops: [
                { position: 0, color: navy.color },
                { position: 1, color: orange.color },
              ],
            },
          ],
        },
      ],
    },
    { type: "ELLIPSE", name: "Port", width: 36, height: 36, fills: [navy] },
  ],
};

const design = {
  name: "Crossing",
  document: {
    type: "DOCUMENT",
    children: [{ type: "CANVAS", name: "Ferries", children: [ticket] }],
  },
};

async function open(page: Page, source: string) {
  await field(page, "Open file").setInputFiles({
    name: "ferries.json",
    mimeType: "application/json",
    buffer: Buffer.from(source),
  });
}

async function paste(page: Page, html: string) {
  await page.evaluate((source) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", source);
    clipboardData.setData("text/plain", "<div>Unrelated preview</div>");
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, html);
}

function marker(content: string) {
  return (
    '<span data-metadata="<!--(figmeta)e30=(/figmeta)-->"></span><span data-buffer="<!--(figma)' +
    Buffer.from(content).toString("base64") +
    '(/figma)-->"></span>'
  );
}

async function setNumber(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
});

test("opens a REST export as one file change and reflows native layers after edits", async ({
  page,
}, info) => {
  await open(page, JSON.stringify(design));
  await expect(field(page, "Document name")).toHaveValue("Crossing");
  await expect(status(page)).toContainText("Figma import omitted effects");
  const card = layer(page, "Ferry ticket");
  const contents = card.locator(":scope > .contents");
  const title = layer(page, "Destination");
  const route = layer(page, "Route");
  const mark = layer(page, "Stamp");
  await expect(contents).toHaveCSS("padding", "12px 26px 14px 24px");
  await expect(contents).toHaveCSS("gap", "20px");
  await expect(card).toHaveCSS("border-radius", "24px");
  await expect(layer(page, "Itinerary").locator(":scope > .contents")).toHaveCSS(
    "flex-direction",
    "column",
  );
  await expect(layer(page, "Port")).toHaveAttribute("data-kind", "Ellipse");
  await expect(title).toHaveText("Cape Alder");
  await expect(title.locator(".copy")).toHaveCSS("font-weight", "740");
  await expect(title.locator(".copy")).toHaveCSS("font-style", "italic");
  await expect(mark).toHaveCSS("border", "3px solid rgb(26, 51, 77)");
  await expect(mark).toHaveCSS("border-radius", "16px 8px");
  await expect(route).toHaveCSS("background-image", /linear-gradient/);
  await expect(route).toHaveCSS("width", "288px");
  await open(
    page,
    JSON.stringify({ document: { ...ticket, children: [stamp, { ...stamp, width: "bad" }] } }),
  );
  await expect(status(page)).toHaveText("Invalid Figma data. No layers changed.");
  await expect(field(page, "Document name")).toHaveValue("Crossing");
  await expect(card).toHaveCount(1);
  await button(page, "Undo").click();
  await expect(card).toHaveCount(0);
  await expect(field(page, "Document name")).toHaveValue(/^[A-Z][a-z]+ [a-z]+$/);
  await button(page, "Redo").click();
  await button(page, "Ferry ticket").click();
  await setNumber(page, "Gap", "12");
  await expect(route).toHaveCSS("width", "304px");
  await button(page, "Stamp").click();
  await setNumber(page, "width", "64");
  await expect(route).toHaveCSS("width", "296px");
  await field(page, "Fill hex").fill("#f67855");
  await field(page, "Fill hex").press("Enter");
  await setNumber(page, "Border width", "5");
  await title.click({ modifiers: ["ControlOrMeta"] });
  await title.dblclick();
  await field(page, "Edit on canvas").fill("Cove Pier");
  await field(page, "Edit on canvas").press("Escape");
  await page.reload();
  await expect(title).toHaveText("Cove Pier");
  await expect(contents).toHaveCSS("padding", "12px 26px 14px 24px");
  await expect(mark).toHaveCSS("background-color", "rgb(246, 120, 85)");
  await expect(mark).toHaveCSS("border-top-width", "5px");
  await expect(route).toHaveCSS("width", "296px");
  await page.screenshot({ path: info.outputPath("crossing.png") });
  await button(page, "Ferry ticket").click();
  await setNumber(page, "Padding", "10");
  await expect(contents).toHaveCSS("padding", "10px");
});

test("pastes marked HTML as one editable branch and preserves redo after corrupt inputs", async ({
  page,
}, info) => {
  const pass = {
    ...ticket,
    name: "Departure",
    children: [
      stamp,
      {
        type: "VECTOR",
        name: "Sail",
        width: 64,
        height: 60,
        fillGeometry: [{ path: "M0 60L46 0V60Z" }],
        fills: [navy],
      },
      { type: "SLICE" },
    ],
  };

  await paste(page, marker(JSON.stringify({ nodes: [pass] })));
  const card = layer(page, "Departure");
  const sail = layer(page, "Sail");
  await expect(card.locator("[data-id]")).toHaveCount(2);
  await expect(sail.locator("path")).toHaveAttribute("fill", "#1a334d");
  await expect(status(page)).toContainText("effects, unsupported nodes");
  await page.keyboard.press("Control+z");
  await expect(card).toHaveCount(0);
  await paste(page, "<div>Preview</div><!--(figma)broken!(/figma)-->");
  await expect(status(page)).toHaveText("Invalid Figma data. No layers changed.");
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  await button(page, "Redo").click();
  await expect(card).toHaveCount(1);
  await button(page, "Sail").click();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-pen="node"]')).toHaveCount(3);
  const first = await page.locator('[data-pen="node"]').first().boundingBox();
  const box = await sail.boundingBox();

  if (!first || !box) throw new Error("Missing path bounds");
  expect(first.x + first.width / 2).toBeCloseTo(box.x);
  expect(first.y + first.height / 2).toBeCloseTo(box.y + box.height);
  await page.screenshot({ path: info.outputPath("sail.png") });
  const tip = page.locator('[data-pen="node"]').nth(1);
  await tip.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + 52, box.y + 8);
  await page.mouse.up();
  await expect(sail).toHaveCSS("width", "52px");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(sail).toHaveCSS("width", "52px");
  await expect(sail.locator("path")).toHaveAttribute("fill", "#1a334d");
});

test("imports SVG carried by a metadata marker through the editable SVG path", async ({ page }) => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"><path id="Flag" d="M0 0H30L0 40Z" fill="#158466"/></svg>';

  await paste(page, "<!--(figmeta)" + svg + "(/figmeta)-->");
  await expect(layer(page, "Flag").locator("path")).toHaveAttribute("fill", "#158466");
  await button(page, "Undo").click();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
});

const kiwiIdentity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };

const kiwiDoc = { guid: { sessionID: 0, localID: 0 }, type: "DOCUMENT", name: "Doc" };

const kiwiPage = {
  guid: { sessionID: 0, localID: 1 },
  parentIndex: { guid: kiwiDoc.guid, position: "!" },
  type: "CANVAS",
  name: "Page 1",
};

const kiwiInternal = {
  guid: { sessionID: 0, localID: 2 },
  parentIndex: { guid: kiwiDoc.guid, position: '"' },
  type: "CANVAS",
  name: "Internal Only Canvas",
  internalOnly: true,
};

const samplePngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("pastes binary fig-kiwi clipboard (zstd + worker) with instances, vectors, rich text, masks, effects, and single undo", async ({
  page,
}, info) => {
  const symGuid = { sessionID: 10, localID: 1 };
  const symLabel = { sessionID: 10, localID: 2 };
  const symSlot = { sessionID: 10, localID: 3 };
  const cardGuid = { sessionID: 10, localID: 10 };

  const triangleBlob = encodeCommandsBlob([
    { op: "M", x: 0, y: 24 },
    { op: "L", x: 14, y: 0 },
    { op: "L", x: 28, y: 24 },
    { op: "Z" },
  ]);

  const networkBlob = encodeVectorNetworkBlob({
    vertices: [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
      { x: 0, y: 20 },
    ],
    segments: [
      { start: 0, end: 1 },
      { start: 1, end: 2 },
      { start: 2, end: 3 },
      { start: 3, end: 0 },
    ],
    regions: [{ windingRule: "EVENODD", loops: [[0, 1, 2, 3]] }],
  });

  const html = buildFigmaClipboardHtml({
    messageCompression: "zstd",
    meta: { fileKey: "E2eFileKey1", pasteID: 101, dataType: "scene" },
    message: {
      type: "NODE_CHANGES",
      nodeChanges: [
        kiwiDoc,
        kiwiPage,
        kiwiInternal,
        {
          guid: symGuid,
          parentIndex: { guid: kiwiInternal.guid, position: "!" },
          type: "SYMBOL",
          name: "Pill",
          size: { x: 110, y: 32 },
          transform: kiwiIdentity,
          cornerRadius: 16,
          stackMode: "HORIZONTAL",
          stackSpacing: 6,
          fillPaints: [{ type: "SOLID", color: { r: 0.12, g: 0.3, b: 0.72, a: 1 }, visible: true }],
        },
        {
          guid: symLabel,
          parentIndex: { guid: symGuid, position: "a" },
          type: "TEXT",
          name: "PillLabel",
          size: { x: 70, y: 18 },
          transform: kiwiIdentity,
          fontName: { family: "Inter", style: "SemiBold", postscript: "Inter-SemiBold" },
          fontSize: 13,
          textData: { characters: "Original" },
          fillPaints: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 }, visible: true }],
        },
        {
          guid: symSlot,
          parentIndex: { guid: symGuid, position: "b" },
          type: "SLOT",
          name: "PillSlot",
          size: { x: 16, y: 16 },
          transform: kiwiIdentity,
          stackMode: "HORIZONTAL",
        },
        {
          guid: cardGuid,
          parentIndex: { guid: kiwiPage.guid, position: "!" },
          type: "FRAME",
          name: "KiwiCard",
          size: { x: 320, y: 220 },
          transform: kiwiIdentity,
          cornerRadius: 18,
          stackMode: "VERTICAL",
          stackWrap: "WRAP",
          stackSpacing: -6,
          stackCounterSpacing: 10,
          stackVerticalPadding: 14,
          stackHorizontalPadding: 16,
          fillPaints: [{ type: "SOLID", color: { r: 0.98, g: 0.98, b: 1, a: 1 }, visible: true }],
          strokePaints: [{ type: "SOLID", color: { r: 0.2, g: 0.2, b: 0.3, a: 1 }, visible: true }],
          strokeAlign: "INSIDE",
          borderStrokeWeightsIndependent: true,
          borderTopWeight: 2,
          borderRightWeight: 1,
          borderBottomWeight: 3,
          borderLeftWeight: 1,
          dashPattern: [5, 3],
          effects: [
            {
              type: "DROP_SHADOW",
              visible: true,
              color: { r: 0, g: 0, b: 0, a: 0.2 },
              offset: { x: 0, y: 8 },
              radius: 16,
              spread: 0,
            },
            { type: "GLASS", visible: true, radius: 12 },
            { type: "NOISE", visible: true },
          ],
        },
        {
          guid: { sessionID: 10, localID: 11 },
          parentIndex: { guid: cardGuid, position: "a" },
          type: "INSTANCE",
          name: "StatusPill",
          size: { x: 120, y: 32 },
          transform: kiwiIdentity,
          symbolData: {
            symbolID: symGuid,
            symbolOverrides: [
              { guidPath: { guids: [symLabel] }, textData: { characters: "Departed" } },
            ],
          },
        },
        {
          guid: { sessionID: 10, localID: 12 },
          parentIndex: { guid: cardGuid, position: "b" },
          type: "TEXT",
          name: "RichHeadline",
          size: { x: 240, y: 28 },
          transform: kiwiIdentity,
          fontName: { family: "Inter", style: "Regular", postscript: "Inter-Regular" },
          fontSize: 18,
          textTruncation: "ENDING",
          textData: {
            characters: "North Pier",
            characterStyleIDs: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
            styleOverrideTable: [
              {
                styleID: 1,
                fontName: { family: "Inter", style: "Bold", postscript: "Inter-Bold" },
                textDecoration: "UNDERLINE",
                fillPaints: [
                  { type: "SOLID", color: { r: 0.85, g: 0.2, b: 0.15, a: 1 }, visible: true },
                ],
              },
            ],
          },
          fillPaints: [{ type: "SOLID", color: { r: 0.1, g: 0.1, b: 0.15, a: 1 }, visible: true }],
        },
        {
          guid: { sessionID: 10, localID: 13 },
          parentIndex: { guid: cardGuid, position: "c" },
          type: "VECTOR",
          name: "Beacon",
          size: { x: 28, y: 24 },
          transform: kiwiIdentity,
          fillGeometry: [{ windingRule: "NONZERO", commandsBlob: 0 }],
          fillPaints: [{ type: "SOLID", color: { r: 0.9, g: 0.4, b: 0.1, a: 1 }, visible: true }],
        },
        {
          guid: { sessionID: 10, localID: 14 },
          parentIndex: { guid: cardGuid, position: "d" },
          type: "VECTOR",
          name: "NetBadge",
          size: { x: 20, y: 20 },
          transform: kiwiIdentity,
          vectorData: { vectorNetworkBlob: 1, normalizedSize: { x: 20, y: 20 } },
          fillPaints: [{ type: "SOLID", color: { r: 0.1, g: 0.55, b: 0.4, a: 1 }, visible: true }],
        },
        {
          guid: { sessionID: 10, localID: 15 },
          parentIndex: { guid: cardGuid, position: "e" },
          type: "RECTANGLE",
          name: "MaskShape",
          size: { x: 30, y: 30 },
          transform: kiwiIdentity,
          mask: true,
          fillPaints: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, visible: true }],
        },
        {
          guid: { sessionID: 10, localID: 16 },
          parentIndex: { guid: cardGuid, position: "f" },
          type: "ELLIPSE",
          name: "MaskedDot",
          size: { x: 30, y: 30 },
          transform: kiwiIdentity,
          fillPaints: [{ type: "SOLID", color: { r: 0.8, g: 0.2, b: 0.5, a: 1 }, visible: true }],
        },
      ],
      blobs: [{ bytes: triangleBlob }, { bytes: networkBlob }],
    },
  });

  await paste(page, html);
  const card = layer(page, "KiwiCard");
  await expect(card).toHaveCount(1);
  await expect(layer(page, "PillLabel")).toHaveText("Departed");
  await expect(layer(page, "PillSlot")).toHaveCount(1);
  await expect(layer(page, "RichHeadline")).toContainText("North Pier");
  await expect(layer(page, "Beacon").locator("path")).toHaveCount(1);
  await expect(layer(page, "NetBadge").locator("path")).toHaveCount(1);
  await expect(card).toHaveCSS("backdrop-filter", "blur(6px)");
  await expect(card).toHaveCSS("box-shadow", /rgba\(0, 0, 0, 0\.2\)/);

  // Mask and affected sibling arrive hidden and are not rendered on stage until shown again.
  await expect(layer(page, "MaskShape")).toHaveCount(0);
  await expect(layer(page, "MaskedDot")).toHaveCount(0);
  await expect(button(page, "MaskedDot")).toBeVisible();

  await expect(status(page)).not.toContainText("negative spacing");
  await expect(layer(page, "RichHeadline")).toHaveCSS("margin-top", "-6px");
  await expect(status(page)).toContainText("arbitrary dash lengths");
  await expect(status(page)).toContainText("glass effects");
  await expect(status(page)).toContainText("noise");
  await expect(status(page)).toContainText("masks");
  await page.screenshot({ path: info.outputPath("kiwi-card.png") });

  // One undo step removes the entire pasted branch; redo restores it.
  await page.keyboard.press("Control+z");
  await expect(card).toHaveCount(0);
  await button(page, "Redo").click();
  await expect(card).toHaveCount(1);
  await expect(layer(page, "PillLabel")).toHaveText("Departed");

  // Corrupt binary payload leaves existing document and undo history intact.
  const corruptBinary =
    '<span data-buffer="<!--(figma)' +
    Buffer.from("fig-kiwi\x0f\x00\x00\x00\xff\xff\xff\xff").toString("base64") +
    '(/figma)-->"></span>';

  await paste(page, corruptBinary);
  await expect(status(page)).toContainText("Truncated Figma archive");
  await expect(card).toHaveCount(1);
});

test("supports paste on top and paste to replace with binary fig-kiwi clipboard in one undo step", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  // Create a base frame via JSON paste so we have a target to paste on top of and replace.
  await paste(
    page,
    marker(
      JSON.stringify({
        nodes: [
          {
            type: "FRAME",
            name: "Board",
            width: 300,
            height: 200,
            fills: [{ type: "SOLID", color: { r: 0.95, g: 0.95, b: 0.95, a: 1 } }],
            children: [
              {
                type: "RECTANGLE",
                name: "TargetBox",
                x: 40,
                y: 40,
                width: 90,
                height: 60,
                fills: [navy],
              },
            ],
          },
        ],
      }),
    ),
  );

  await expect(layer(page, "TargetBox")).toHaveCount(1);

  const kiwiHtml = buildFigmaClipboardHtml({
    meta: { fileKey: "PasteAtKey", pasteID: 2, dataType: "scene" },
    message: {
      type: "NODE_CHANGES",
      nodeChanges: [
        kiwiDoc,
        kiwiPage,
        {
          guid: { sessionID: 20, localID: 1 },
          parentIndex: { guid: kiwiPage.guid, position: "!" },
          type: "FRAME",
          name: "FigmaBadge",
          size: { x: 84, y: 48 },
          transform: kiwiIdentity,
          cornerRadius: 12,
          fillPaints: [{ type: "SOLID", color: { r: 0.95, g: 0.5, b: 0.15, a: 1 }, visible: true }],
          effects: [{ type: "TEXTURE", visible: true }],
        },
      ],
    },
  });

  // Write raw Figma clipboard HTML via a copy event (the same path Figma uses, without Async Clipboard HTML sanitization).
  await page.evaluate((htmlSource) => {
    const onCopy = (event: ClipboardEvent) => {
      event.preventDefault();
      event.clipboardData?.setData("text/plain", "FigmaBadge");
      event.clipboardData?.setData("text/html", htmlSource);
    };

    document.addEventListener("copy", onCopy, { once: true });
    document.execCommand("copy");
  }, kiwiHtml);

  // Paste on top (Ctrl+Shift+V).
  await button(page, "TargetBox").click();
  await page.keyboard.press("Control+Shift+v");
  await expect(layer(page, "FigmaBadge")).toHaveCount(1);
  await expect(layer(page, "TargetBox")).toHaveCount(1);
  await expect(status(page)).toContainText("texture");

  // Single undo removes the overlaid paste.
  await button(page, "Undo").click();
  await expect(layer(page, "FigmaBadge")).toHaveCount(0);
  await expect(layer(page, "TargetBox")).toHaveCount(1);

  // Paste to replace (Ctrl+Shift+R).
  await button(page, "TargetBox").click();
  await page.keyboard.press("Control+Shift+r");
  await expect(layer(page, "FigmaBadge")).toHaveCount(1);
  await expect(layer(page, "TargetBox")).toHaveCount(0);
  await expect(status(page)).toContainText("texture");

  // Single undo restores the replaced target.
  await button(page, "Undo").click();
  await expect(layer(page, "TargetBox")).toHaveCount(1);
  await expect(layer(page, "FigmaBadge")).toHaveCount(0);
});

test("fetches missing Figma images via token dialog without persisting the token", async ({
  page,
}, info) => {
  const secretToken = "figd_e2e_memory_only_secret";
  const imageHashBytes = new Uint8Array([0x11, 0x22, 0x33, 0x44]);
  const imageHashHex = "11223344";
  let apiTokenSeen: string | null = null;
  let cdnTokenSeen: string | null = null;

  await page.route("https://api.figma.com/v1/files/PhotoFileKey/images", async (route) => {
    apiTokenSeen = await route.request().headerValue("x-figma-token");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        error: false,
        status: 200,
        meta: {
          images: {
            [imageHashHex]: "https://figma-images.example.test/assets/photo.png",
          },
        },
      }),
    });
  });

  await page.route("https://figma-images.example.test/assets/photo.png", async (route) => {
    cdnTokenSeen = await route.request().headerValue("x-figma-token");
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(samplePngBase64, "base64"),
    });
  });

  const html = buildFigmaClipboardHtml({
    meta: { fileKey: "PhotoFileKey", pasteID: 3, dataType: "scene" },
    message: {
      type: "NODE_CHANGES",
      nodeChanges: [
        kiwiDoc,
        kiwiPage,
        {
          guid: { sessionID: 30, localID: 1 },
          parentIndex: { guid: kiwiPage.guid, position: "!" },
          type: "RECTANGLE",
          name: "Harbor Photo",
          size: { x: 180, y: 120 },
          transform: kiwiIdentity,
          fillPaints: [
            {
              type: "IMAGE",
              image: { hash: imageHashBytes },
              imageScaleMode: "FIT",
              visible: true,
              opacity: 1,
            },
          ],
        },
      ],
    },
  });

  await paste(page, html);
  const photo = layer(page, "Harbor Photo");
  await expect(photo).toHaveCount(1);
  await expect(photo).toHaveCSS("width", "180px");
  await expect(photo).toHaveCSS("height", "120px");
  await expect(status(page)).toContainText("missing images (Harbor Photo)");
  await expect(button(page, "Fetch Figma images")).toBeVisible();

  await button(page, "Fetch Figma images").click();
  await expect(field(page, "Figma file key")).toHaveValue("PhotoFileKey");
  await field(page, "Figma personal access token").fill(secretToken);
  await button(page, "Fetch images").click();

  await expect(status(page)).toHaveText("Fetched 1 Figma image");
  await expect(button(page, "Fetch Figma images")).toHaveCount(0);
  await expect(photo).toHaveCSS("background-image", /data:image\/png;base64,/);
  await expect(photo).toHaveCSS("background-size", "contain");
  await page.screenshot({ path: info.outputPath("fetched-figma-image.png") });

  expect(apiTokenSeen).toBe(secretToken);
  expect(cdnTokenSeen).toBeNull();

  // Verify the secret token is never stored in localStorage, sessionStorage, or the URL.
  const leaked = await page.evaluate((token) => {
    const localDump = Object.values(localStorage).join("\n");
    const sessionDump = Object.values(sessionStorage).join("\n");

    return (
      localDump.includes(token) ||
      sessionDump.includes(token) ||
      window.location.href.includes(token)
    );
  }, secretToken);

  expect(leaked).toBe(false);

  // Undo reverts the fetched image fill cleanly in one step.
  await button(page, "Undo").click();
  await expect(photo).toHaveCSS("background-image", "none");
});

test("negative gap from Figma stays overlapping, editable in the Gap field, and identical in copied code", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await button(page, "New document").click();

  const stack = {
    type: "FRAME",
    name: "AvatarStack",
    width: 120,
    height: 48,
    layoutMode: "HORIZONTAL",
    layoutSizingHorizontal: "HUG",
    layoutSizingVertical: "HUG",
    itemSpacing: -12,
    padding: 4,
    fills: [{ type: "SOLID", color: { r: 0.96, g: 0.97, b: 0.99 } }],
    children: [
      {
        type: "ELLIPSE",
        name: "Avatar 1",
        width: 40,
        height: 40,
        fills: [{ type: "SOLID", color: { r: 0.94, g: 0.27, b: 0.27 } }],
      },
      {
        type: "ELLIPSE",
        name: "Avatar 2",
        width: 40,
        height: 40,
        fills: [{ type: "SOLID", color: { r: 0.23, g: 0.51, b: 0.96 } }],
      },
      {
        type: "ELLIPSE",
        name: "Avatar 3",
        width: 40,
        height: 40,
        fills: [{ type: "SOLID", color: { r: 0.06, g: 0.72, b: 0.51 } }],
      },
    ],
  };

  await paste(page, marker(JSON.stringify(stack)));
  await expect(status(page)).not.toContainText("negative spacing");

  const first = await layer(page, "Avatar 1").boundingBox();
  const second = await layer(page, "Avatar 2").boundingBox();
  const third = await layer(page, "Avatar 3").boundingBox();

  if (first === null || second === null || third === null) throw new Error("Missing avatars");
  // Each 40px avatar starts 28px after the previous (40 - 12 = 28).
  expect(Math.abs(second.x - first.x - 28)).toBeLessThanOrEqual(1);
  expect(Math.abs(third.x - second.x - 28)).toBeLessThanOrEqual(1);

  // Gap field shows -12 and edits both negative and positive values in one undo step.
  await expect(field(page, "Gap")).toHaveValue("-12");

  // Copy as React CSS and Tailwind both preserve the negative margin overlap.
  await page.keyboard.press("Alt+r");
  const reactCode = await page.evaluate(() => navigator.clipboard.readText());
  expect(reactCode).toContain("marginLeft: '-12px'");

  await page.keyboard.press("Alt+t");
  const tailwindCode = await page.evaluate(() => navigator.clipboard.readText());
  expect(tailwindCode).toContain("[margin-left:-12px]");

  // Edit Gap to -6, verify overlap updates, then edit to 8 and undo back in one step each.
  await field(page, "Gap").fill("-6");
  await field(page, "Gap").press("Enter");
  await expect(field(page, "Gap")).toHaveValue("-6");
  const secondAfterNeg = await layer(page, "Avatar 2").boundingBox();

  if (secondAfterNeg === null) throw new Error("Missing Avatar 2");
  expect(Math.abs(secondAfterNeg.x - first.x - 34)).toBeLessThanOrEqual(1);

  await field(page, "Gap").fill("8");
  await field(page, "Gap").press("Enter");
  await expect(field(page, "Gap")).toHaveValue("8");
  const secondAfterPos = await layer(page, "Avatar 2").boundingBox();

  if (secondAfterPos === null) throw new Error("Missing Avatar 2");
  expect(Math.abs(secondAfterPos.x - first.x - 48)).toBeLessThanOrEqual(1);

  await button(page, "Undo").click();
  await expect(field(page, "Gap")).toHaveValue("-6");
  await button(page, "Undo").click();
  await expect(field(page, "Gap")).toHaveValue("-12");

  // Survives reload.
  await page.reload();
  await button(page, "AvatarStack").click();
  await expect(field(page, "Gap")).toHaveValue("-12");
  await page.keyboard.press("Shift+1");
  await page.screenshot({ path: "test-results/shot-figma-negative-gap-1484x1066.png" });
});
