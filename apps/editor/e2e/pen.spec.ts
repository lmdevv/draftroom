import { pathToFileURL } from "node:url";
import { expect, test, type Page, type Locator } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page) => page.locator('[data-kind="Path"]');

const hull = (page: Page) => layer(page).locator("svg path");

const nodes = (page: Page) => page.locator('[data-pen="node"]');

async function rect(locator: Locator) {
  const box = await locator.boundingBox();

  if (!box) throw new Error("Expected visible path geometry");

  return box;
}

async function drag(page: Page, x: number, y: number, toX: number, toY: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(toX, toY, { steps: 7 });
  await page.mouse.up();
}

async function skiff(page: Page) {
  await page.keyboard.press("p");
  await expect(button(page, "Pen")).toHaveAttribute("aria-pressed", "true");

  await page.mouse.click(532, 406);
  await page.mouse.click(572, 462);
  await page.mouse.click(724, 462);
  await page.mouse.click(768, 406);
}

async function download(page: Page, action: string, filename: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();
  const path = test.info().outputPath(filename);
  await (await pending).saveAs(path);

  return path;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
});

test("Skiff cancels and completes an open path in one undo step, with stroke hit testing across zoom", async ({
  page,
}) => {
  await skiff(page);
  await page.keyboard.press("Backspace");
  await expect(nodes(page)).toHaveCount(3);
  // Escape finishes a path, as Enter does.
  await page.keyboard.press("Escape");
  await expect(hull(page)).toHaveAttribute("d", "M 0 0 L 40 56 L 192 56");
  await expect(hull(page)).toHaveAttribute("stroke-width", "1");
  await expect(hull(page)).toHaveAttribute("stroke", "#000000");
  await page.keyboard.press("Control+z");
  await expect(layer(page)).toHaveCount(0);
  await page.keyboard.press("p");
  await page.mouse.click(532, 406);
  await page.keyboard.press("Escape");
  await expect(layer(page)).toHaveCount(0);
  await skiff(page);
  await page.keyboard.press("Enter");
  await expect(hull(page)).toHaveAttribute("d", "M 0 0 L 40 56 L 192 56 L 236 0");
  await expect(hull(page)).toHaveAttribute("fill", "none");
  await page.keyboard.press("Control+z");
  await expect(layer(page)).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(layer(page)).toHaveCount(1);

  async function checkHits(zoom: number) {
    if (zoom !== 1) await zoomBy(page, 1.25);
    const box = await rect(layer(page));
    expect(box.width).toBeCloseTo(236 * zoom, 1);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(".bounds")).toHaveCount(0);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height);
    await expect(page.locator(".bounds")).toHaveCount(1);
  }

  await checkHits(1);
  await checkHits(1.25);
  await checkHits(1.5625);
});

test("close the hull, change paints and recover its native SVG after file and HTML downloads", async ({
  page,
}, info) => {
  await skiff(page);
  await page.mouse.click(532, 406);
  await expect(hull(page)).toHaveAttribute("d", /Z$/);
  // The drawing is selected. Its path has the paints.
  await button(page, "Path").click();
  await field(page, "Fill hex").fill("#13827b");
  await field(page, "Fill hex").press("Enter");
  await field(page, "Stroke hex").fill("#173745");
  await field(page, "Stroke hex").press("Enter");
  await field(page, "Stroke width").fill("6");
  await field(page, "Stroke width").press("Enter");
  await expect(hull(page)).toHaveAttribute("stroke-width", "6");
  await page.screenshot({ path: info.outputPath("skiff-closed.png") });
  const doc = await download(page, "Download document", "Skiff.json");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(doc);
  await expect(hull(page)).toHaveAttribute("fill", "#13827b");
  await hull(page).click();
  await field(page, "Export format").selectOption("svg");
  const svg = await download(page, "Download SVG", "Skiff.svg");
  const offline = await page.context().newPage();
  await offline.goto(pathToFileURL(svg).href);
  await expect(offline.locator("parsererror")).toHaveCount(0);
  await expect(offline.locator("svg").first()).toHaveAttribute("viewBox", "-3 -3 242 62");
  const vector = offline.locator("svg path").first();
  await expect(vector).toHaveAttribute("d", "M 0 0 L 40 56 L 192 56 L 236 0 Z");
  await expect(vector).toHaveAttribute("fill", "#13827b");
  await expect(vector).toHaveAttribute("stroke", "#173745");
  const html = await download(page, "Export HTML", "Skiff.html");
  await offline.goto(pathToFileURL(html).href);
  await expect(offline.locator("svg path")).toHaveAttribute("stroke-width", "6");
  await offline.close();
  await page.reload();
  await expect(hull(page)).toHaveAttribute("fill", "#13827b");
});

test("edit anchors, bend segments, and keep a smooth curve through insertion and undo", async ({
  page,
}, info) => {
  await skiff(page);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(nodes(page)).toHaveCount(4);
  await drag(page, 572, 462, 552, 474);
  await expect(hull(page)).toHaveAttribute("d", "M 0 0 L 20 68 L 192 56 L 236 0");
  await page.keyboard.press("Control+z");
  await expect(hull(page)).toHaveAttribute("d", "M 0 0 L 40 56 L 192 56 L 236 0");
  // Undo keeps the path selected and its points open.
  await expect(nodes(page)).toHaveCount(4);
  await drag(page, 648, 462, 648, 520);
  await expect(hull(page)).toHaveAttribute("d", /C/);
  const bent = await hull(page).getAttribute("d");
  await page.mouse.click(648, 520);
  await expect(nodes(page)).toHaveCount(5);
  const center = await rect(nodes(page).nth(2));
  expect(center.y + center.height / 2).toBeCloseTo(520, 1);
  await page.screenshot({ path: info.outputPath("skiff-curves.png") });
  await page.keyboard.press("Delete");
  await expect(nodes(page)).toHaveCount(4);
  await page.keyboard.press("Control+z");
  await expect(hull(page)).toHaveAttribute("d", /C.*C/);
  await page.keyboard.press("Control+z");
  await expect(hull(page)).toHaveAttribute("d", bent ?? "");
  await page.reload();
  await expect(hull(page)).toHaveAttribute("d", bent ?? "");
});

test("drag to create handles and adjust curvature independently without moving anchors", async ({
  page,
}, info) => {
  await button(page, "Pen").click();
  await page.mouse.click(480, 502);
  await drag(page, 650, 346, 724, 346);
  await page.mouse.click(820, 502);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await nodes(page).nth(1).click();
  const incoming = page.locator('[data-pen="incoming"]');
  await expect(incoming).toBeVisible();
  const before = await rect(incoming);
  await page.keyboard.down("Alt");
  await drag(page, 724, 346, 744, 380);
  await page.keyboard.up("Alt");
  expect(await rect(incoming)).toEqual(before);
  await expect(hull(page)).toHaveAttribute("d", /264 34/);
  await page.screenshot({ path: info.outputPath("skiff-handles.png") });
  await page.mouse.dblclick(650, 346);
  await expect(hull(page)).toHaveAttribute("d", /L 170 0 L/);
  await page.keyboard.press("Escape");
  await expect(nodes(page)).toHaveCount(0);
});

test("a rotated frame keeps its local path through a canceled drag, resizing and editing", async ({
  page,
}) => {
  await page.keyboard.press("f");
  await drag(page, 430, 220, 930, 720);
  await field(page, "rotation").fill("90");
  await field(page, "rotation").press("Enter");
  await skiff(page);
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-kind="Frame"] [data-kind="Path"]')).toHaveCount(1);
  await expect(hull(page)).toHaveAttribute("d", "M 0 236 L 56 196 L 56 44 L 0 0");
  await field(page, "height").fill("354");
  await field(page, "height").press("Enter");
  await expect(hull(page)).toHaveAttribute("d", "M 0 354 L 56 294 L 56 66 L 0 0");
  await field(page, "height").blur();
  await page.keyboard.press("Enter");
  const start = await rect(nodes(page).first());
  const end = await rect(nodes(page).last());
  expect(end.x - start.x).toBeCloseTo(354, 1);
  await page.mouse.move(start.x + 4, start.y + 4);
  await page.mouse.down();
  await page.mouse.move(start.x + 24, start.y - 16, { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await rect(nodes(page).first())).toEqual(start);
  await drag(page, start.x + 4, start.y + 4, start.x + 24, start.y - 16);
  const moved = await rect(nodes(page).first());
  expect(moved.x - start.x).toBeCloseTo(20, 1);
  expect(moved.y - start.y).toBeCloseTo(-20, 1);
  const untouched = await rect(nodes(page).last());
  expect(untouched.x).toBeCloseTo(end.x, 1);
  expect(untouched.y).toBeCloseTo(end.y, 1);
  await page.keyboard.press("Control+z");
  await expect(hull(page)).toHaveAttribute("d", "M 0 354 L 56 294 L 56 66 L 0 0");
  await page.keyboard.press("Control+z");
  await expect(hull(page)).toHaveAttribute("d", "M 0 236 L 56 196 L 56 44 L 0 0");
});

test("the raster retains a centered stroke, transparent corners and painted interior", async ({
  page,
}) => {
  await skiff(page);
  await page.mouse.click(532, 406);
  await button(page, "Path").click();
  await field(page, "Fill hex").fill("#13827b");
  await field(page, "Fill hex").press("Enter");
  await field(page, "Stroke hex").fill("#173745");
  await field(page, "Stroke hex").press("Enter");
  await field(page, "Stroke width").fill("6");
  await field(page, "Stroke width").press("Enter");
  await field(page, "Export scale").selectOption("1");
  const png = await download(page, "Download PNG", "hull.png");
  const image = await page.context().newPage();
  await image.goto(pathToFileURL(png).href);

  const pixels = await image.locator("img").evaluate(async (el) => {
    if (!(el instanceof HTMLImageElement)) throw new Error("Image missing");
    await el.decode();
    const canvas = document.createElement("canvas");
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const context = canvas.getContext("2d");

    if (!context) throw new Error("Canvas missing");
    context.drawImage(el, 0, 0);
    const pixel = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data);

    return [
      [canvas.width, canvas.height],
      pixel(120, 1),
      pixel(120, 30),
      pixel(5, 54),
      pixel(120, 60),
    ];
  });

  expect(pixels).toEqual([
    [242, 62],
    [23, 55, 69, 255],
    [19, 130, 123, 255],
    [0, 0, 0, 0],
    [23, 55, 69, 255],
  ]);
  await image.close();
});

test("painted curves keep their clip and path commands in SVG and copied React", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await skiff(page);
  await page.mouse.click(532, 406);
  await page.keyboard.press("Enter");
  await drag(page, 648, 462, 648, 520);
  await page.keyboard.press("Escape");
  const curve = await hull(page).getAttribute("d");

  if (curve === null) throw new Error("Missing path");
  expect(curve).toContain("C");
  await field(page, "Fill type").selectOption("linear");
  await expect(layer(page).locator("foreignObject div")).toHaveCSS(
    "background-image",
    /linear-gradient/,
  );
  await button(page, "Copy React").click();
  await expect(page.locator("output.status")).toHaveText("Copied React");
  const source = await page.evaluate(() => navigator.clipboard.readText());
  expect(source).not.toContain("strokeLinecap");
  expect(source).toContain("clipPath");
  expect(source).toContain(curve);
  await field(page, "Export format").selectOption("svg");
  const svg = await download(page, "Download SVG", "curved.svg");
  const output = await context.newPage();
  await output.goto(pathToFileURL(svg).href);
  await expect(output.locator("parsererror")).toHaveCount(0);
  await expect(output.locator("svg path").first()).toHaveAttribute("d", curve);
  await expect(output.locator("foreignObject")).toHaveCount(0);
  await expect(output.locator("linearGradient stop")).toHaveCount(2);
  await expect(output.locator("svg path")).toHaveAttribute("fill", /^url\(#/);
  await output.close();
});
