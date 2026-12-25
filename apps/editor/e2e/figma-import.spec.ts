import { expect, test, type Page } from "@playwright/test";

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
  await expect(field(page, "Document name")).toHaveValue("Untitled");
  await button(page, "Redo").click();
  await button(page, "Ferry ticket").click();
  await setNumber(page, "Gap", "12");
  await expect(route).toHaveCSS("width", "304px");
  await button(page, "Stamp").click();
  await setNumber(page, "width", "64");
  await expect(route).toHaveCSS("width", "296px");
  await field(page, "Color").fill("#f67855");
  await setNumber(page, "Border width", "5");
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
