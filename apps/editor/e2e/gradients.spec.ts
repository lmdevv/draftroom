import { pathToFileURL } from "node:url";
import { test, expect, type Page } from "@playwright/test";

const sunrise = "linear-gradient(125deg,#183644 0%,rgba(222,80,54,0.7) 42%,#ffd680 100%)";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const art = (page: Page) => page.locator('[data-name="Dawn"]');

const background = (page: Page) =>
  art(page).evaluate((node) => getComputedStyle(node).backgroundImage);

async function open(page: Page, paint = sunrise, content = "") {
  const html =
    '<article layer-name="Dawn" style="position:relative;width:420px;height:240px;border-radius:32px;background:' +
    paint +
    '">' +
    content +
    "</article>";

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "dawn.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(art(page)).toBeVisible();
}

async function edit(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

test("Dawn imports editable stops, changes direction and restores the hidden fill", async ({
  page,
}, info) => {
  await open(page);
  expect(await background(page)).toContain("rgba(222, 80, 54, 0.7) 42%");
  await expect(field(page, "Gradient angle")).toHaveValue("125");
  await expect(field(page, "Stop 2 opacity")).toHaveValue("70");
  await edit(page, "Gradient angle", "90");
  await edit(page, "Stop 2 position", "36");
  await edit(page, "Stop 2 opacity", "60");
  await field(page, "Stop 2 hex").fill("#fe5646");
  await field(page, "Stop 2 hex").press("Enter");
  expect(await background(page)).toContain("rgba(254, 86, 70, 0.6) 36%");
  await button(page, "Add gradient stop").click();
  await expect(field(page, "Stop 3 position")).toHaveValue("68");
  await expect(field(page, "Stop 3 opacity")).toHaveValue("80");
  await expect(field(page, "Stop 3 hex")).toHaveValue("#ffa66a");
  await button(page, "Reverse gradient").click();
  await expect(field(page, "Stop 3 position")).toHaveValue("64");
  await button(page, "Undo").click();
  await button(page, "Dawn").click();
  await expect(field(page, "Stop 3 position")).toHaveValue("68");
  await button(page, "Remove gradient stop 3").click();
  await page.locator(".gradient-editor").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("dawn-linear.png") });
  const paint = await background(page);
  await button(page, "Show fill").click();
  await expect(art(page)).toHaveCSS("background-image", "none");
  await page.reload();
  await button(page, "Dawn").click();
  await button(page, "Show fill").click();
  expect(await background(page)).toBe(paint);
  await page.keyboard.press("Shift+x");
  expect(await background(page)).toBe(paint);
});

test("convert solid fills and keep stop colors while changing radial and conic centers", async ({
  page,
}, info) => {
  await open(page, "#163045");
  const type = field(page, "Fill type");
  await type.selectOption("linear");
  await expect(field(page, "Mixing")).toHaveValue("oklab");
  await expect(field(page, "Stop 1 hex")).toHaveValue("#163045");
  await expect(button(page, "Remove gradient stop 1")).toBeDisabled();
  await field(page, "Stop 2 hex").fill("#fcc449");
  await field(page, "Stop 2 hex").press("Enter");
  await type.selectOption("radial");
  await expect(field(page, "Mixing")).toHaveValue("oklab");
  await expect(field(page, "Gradient radius H")).toHaveValue("50");
  await edit(page, "Gradient radius W", "40");
  await edit(page, "Gradient center X", "25");
  await edit(page, "Gradient center Y", "65");
  expect(await background(page)).toMatch(/radial-gradient\(.*40% 50%.*at 25% 65%/);
  expect(await background(page)).toContain("in oklab");
  await type.selectOption("conic");
  await expect(field(page, "Gradient angle")).toHaveValue("180");
  await expect(field(page, "Mixing")).toHaveValue("oklab");
  await edit(page, "Gradient angle", "35");
  expect(await background(page)).toMatch(/conic-gradient\(.*from 35deg at 25% 65%/);
  expect(await background(page)).toContain("in oklab");
  await page.setViewportSize({ width: 900, height: 780 });
  await page.locator(".gradient-editor").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("dawn-conic.png") });
  await type.selectOption("solid");
  await expect(field(page, "Fill hex")).toHaveValue("#163045");
  await expect(art(page)).toHaveCSS("background-image", "none");
  await button(page, "Undo").click();
  expect(await background(page)).toContain("conic-gradient(");
});

test("copying a gradient to text clips to editable glyphs and survives HTML import", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(
    page,
    "linear-gradient(to right,teal,red,orange)",
    '<p layer-name="Title" style="position:absolute;left:10px;top:60px;font-size:72px;font-weight:800;width:400px;height:120px">Aurora</p>',
  );
  await expect(field(page, "Stop 2 position")).toHaveValue("50");
  await button(page, "Copy styles").click();
  await expect(page.locator("output.status")).toHaveText("Copied styles");
  await button(page, "Show fill").click();
  await button(page, "Title").click();
  await button(page, "Paste styles").click();
  const title = page.locator('[data-name="Title"]');
  await expect(title).toHaveCSS("background-clip", "text");
  await expect(title).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await page.screenshot({ path: info.outputPath("dawn-text.png") });
  const pending = page.waitForEvent("download");
  await button(page, "Export HTML").click();
  const path = info.outputPath("title.html");
  await (await pending).saveAs(path);
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(path);
  await expect(title).toHaveAttribute("data-kind", "Text");
  await expect(title).toHaveCSS("background-clip", "text");
  await expect(field(page, "Gradient angle")).toHaveValue("90");
  await expect(title).toHaveText("Aurora");
});

test("downloaded PNG and offline HTML preserve clipping, alpha and color direction", async ({
  page,
  browser,
}, info) => {
  await open(page, "linear-gradient(90deg,#183644 25%,rgba(222,80,54,0.5) 75%)");
  const offline = await browser.newPage({ offline: true });

  try {
    const pending = page.waitForEvent("download");
    await button(page, "Download PNG").click();
    const path = info.outputPath("dawn.png");
    await (await pending).saveAs(path);
    await offline.goto(pathToFileURL(path).href);
    const image = offline.locator("img");

    const pixels = await image.evaluate(async (node) => {
      if (!(node instanceof HTMLImageElement)) throw new Error("Missing PNG");
      await node.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 420;
      canvas.height = 240;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Missing context");
      ctx.drawImage(node, 0, 0, 420, 240);
      const sample = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);

      return { corner: sample(0, 0), left: sample(80, 120), right: sample(340, 120) };
    });

    expect(pixels.corner[3]).toBe(0);
    expect(pixels.left).toEqual([24, 54, 68, 255]);
    expect(pixels.right[3]).toBe(128);
    expect(pixels.right[0]).toBeCloseTo(222, -1);
    await image.screenshot({ path: info.outputPath("dawn-png.png") });
    const next = page.waitForEvent("download");
    await button(page, "Export HTML").click();
    const html = info.outputPath("dawn.html");
    await (await next).saveAs(html);
    await offline.goto(pathToFileURL(html).href);
    await expect(offline.locator("main")).toHaveCSS("background-image", await background(page));
  } finally {
    await offline.close();
  }
});

test("radial and conic CSS keep off-center positions and coincident stops", async ({ page }) => {
  await open(page, "radial-gradient(circle at 25% 65%, #fff, #008 40%, #880 40%, transparent)");
  await expect(field(page, "Shape")).toHaveValue("circle");
  await expect(field(page, "Gradient center Y")).toHaveValue("65");
  await expect(field(page, "Stop 3 position")).toHaveValue("40");
  await expect(field(page, "Stop 4 opacity")).toHaveValue("0");
  await open(page, "conic-gradient(from 115deg at 60% 40%,#f00,teal,#f00)");
  await expect(field(page, "Gradient angle")).toHaveValue("115");
  await expect(field(page, "Gradient center X")).toHaveValue("60");
  await expect(field(page, "Stop 2 position")).toHaveValue("50");
});

test("unsupported gradient units and mixing methods report an omission and keep the underlying solid color", async ({
  page,
}) => {
  await open(page, "linear-gradient(red 2px,blue 120px) #abcdab");
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
  await expect(art(page)).toHaveCSS("background-color", "rgb(171, 205, 171)");
  await expect(field(page, "Fill type")).toHaveValue("solid");

  await open(page, "linear-gradient(in lab, #ff0000, #0000ff) #224466");
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
  await expect(art(page)).toHaveCSS("background-color", "rgb(34, 68, 102)");
  await expect(field(page, "Fill type")).toHaveValue("solid");
});

test("edits mixing, midpoint diamonds, rotate, distribute, and radial px import in one undo step per gesture", async ({
  page,
}, info) => {
  // 120x80 layer to verify exact Paper rotate geometry.
  const html =
    '<div layer-name="Dawn" style="width:120px;height:80px;background:linear-gradient(180deg in oklab, #ff2244 0%, 28.91%, #2266ff 100%)"></div>';

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "paper-grad.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(art(page)).toBeVisible();
  await expect(field(page, "Mixing")).toHaveValue("oklab");

  const midpoint = page.getByRole("slider", { name: "Midpoint 1" });
  await expect(midpoint).toHaveValue("28.91");

  // Capture panel screenshot showing Mixing, Rotate, Reverse, Distribute, and Midpoint diamond.
  await page.locator(".gradient-editor").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("gradient-panel-options.png") });

  // Keyboard-operate midpoint diamond and reset with Backspace.
  await midpoint.focus();
  await midpoint.press("ArrowRight");
  await expect(midpoint).toHaveValue("29.91");
  await midpoint.press("Shift+ArrowRight");
  await expect(midpoint).toHaveValue("34.91");
  await midpoint.press("Backspace");
  await expect(midpoint).toHaveValue("50");
  expect(await background(page)).not.toContain("50%");

  // Drag midpoint diamond across the bar -> commits in one history entry.
  const rampBox = await page.locator(".gradient-ramp").boundingBox();

  if (!rampBox) throw new Error("Missing ramp box");
  const midBox = await midpoint.boundingBox();

  if (!midBox) throw new Error("Missing midpoint box");
  await page.mouse.move(midBox.x + midBox.width / 2, midBox.y + midBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(rampBox.x + rampBox.width * 0.25, midBox.y + midBox.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  const draggedVal = Number(await midpoint.inputValue());
  expect(draggedVal).toBeGreaterThan(22);
  expect(draggedVal).toBeLessThan(28);
  await button(page, "Undo").click();
  await button(page, "Dawn").click();
  await expect(midpoint).toHaveValue("50");
  await button(page, "Redo").click();
  await button(page, "Dawn").click();
  await expect(midpoint).toHaveValue(String(draggedVal));

  // Switch Mixing to Nearest hue (in oklch) and verify reload persistence.
  await field(page, "Mixing").selectOption("oklch");
  expect(await background(page)).toContain("in oklch");
  await page.reload();
  await button(page, "Dawn").click();
  await expect(field(page, "Mixing")).toHaveValue("oklch");

  // Rotate quarter turn on 120x80: 180deg -> 90deg with stops scaled to 16.67%..83.33%.
  await button(page, "Rotate gradient").click();
  await expect(field(page, "Gradient angle")).toHaveValue("90");
  const pos1 = Number(await field(page, "Stop 1 position").inputValue());
  const pos2 = Number(await field(page, "Stop 2 position").inputValue());
  expect(pos1).toBeCloseTo(16.67, 1);
  expect(pos2).toBeCloseTo(83.33, 1);

  // Add stop twice (4 stops) and Distribute colors -> 0, 33.33, 66.67, 100 and no hints.
  await button(page, "Add gradient stop").click();
  await button(page, "Add gradient stop").click();
  await button(page, "Distribute colors").click();
  await expect(field(page, "Stop 1 position")).toHaveValue("0");
  await expect(field(page, "Stop 2 position")).toHaveValue("33.33");
  await expect(field(page, "Stop 3 position")).toHaveValue("66.67");
  await expect(field(page, "Stop 4 position")).toHaveValue("100");
  await expect(page.getByRole("slider", { name: "Midpoint 1" })).toHaveValue("16.66");

  // Import radial gradient with pixel radii and verify conversion against the box size.
  const pxRadialHtml =
    '<div layer-name="Dawn" style="width:120px;height:80px;background:radial-gradient(40px 40px at 50% 50% in oklab, #ff0000 0%, 25%, #0000ff 100%)"></div>';

  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "px-radial.html",
    mimeType: "text/html",
    buffer: Buffer.from(pxRadialHtml),
  });
  await expect(field(page, "Mixing")).toHaveValue("oklab");
  expect(Number(await field(page, "Gradient radius W").inputValue())).toBeCloseTo(33.33, 1);
  await expect(field(page, "Gradient radius H")).toHaveValue("50");
  await expect(page.getByRole("slider", { name: "Midpoint 1" })).toHaveValue("25");
});

test("multi-selection edits mixing, midpoint, and distribute on all selected layers in one undo step", async ({
  page,
}) => {
  const grad = "linear-gradient(180deg in oklab, #ff3355 0%, 25%, #2255ff 100%)";

  const html =
    '<article layer-name="Pair" style="position:relative;width:300px;height:140px;background:#ffffff">' +
    '<div layer-name="CardA" style="position:absolute;left:10px;top:10px;width:120px;height:80px;background:' +
    grad +
    '"></div>' +
    '<div layer-name="CardB" style="position:absolute;left:150px;top:10px;width:120px;height:80px;background:' +
    grad +
    '"></div>' +
    "</article>";

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "pair.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await button(page, "CardA").click();
  await button(page, "CardB").click({ modifiers: ["ControlOrMeta"] });

  await expect(field(page, "Mixing")).toHaveValue("oklab");
  await field(page, "Mixing").selectOption("oklch");
  await expect(page.locator('[data-name="CardA"]')).toHaveCSS("background-image", /in oklch/);
  await expect(page.locator('[data-name="CardB"]')).toHaveCSS("background-image", /in oklch/);

  await button(page, "Distribute colors").click();
  await expect(page.locator('[data-name="CardA"]')).not.toHaveCSS("background-image", /25%/);
  await expect(page.locator('[data-name="CardB"]')).not.toHaveCSS("background-image", /25%/);

  await button(page, "Undo").click();
  await expect(page.locator('[data-name="CardA"]')).toHaveCSS("background-image", /25%/);
  await expect(page.locator('[data-name="CardB"]')).toHaveCSS("background-image", /25%/);
});

test("layers of different sizes each turn, and change to radial, by their own size", async ({
  page,
}, info) => {
  const grad = "linear-gradient(180deg in oklab, #ff3355 0%, #2255ff 100%)";

  const card = (name: string, left: number, width: number, height: number) =>
    `<div layer-name="${name}" style="position:absolute;left:${String(left)}px;top:10px;` +
    `width:${String(width)}px;height:${String(height)}px;background:${grad}"></div>`;

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "sizes.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<article layer-name="Pair" style="position:relative;width:300px;height:140px;background:#ffffff">' +
        card("Tall", 10, 80, 120) +
        card("Wide", 150, 120, 80) +
        "</article>",
    ),
  });

  const tall = page.locator('[data-name="Tall"]');
  const wide = page.locator('[data-name="Wide"]');
  await button(page, "Tall").click();
  await button(page, "Wide").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Rotate gradient").click();
  await expect(tall).toHaveCSS("background-image", /90deg in oklab, .* -25%, .* 125%/);
  await expect(wide).toHaveCSS("background-image", /90deg in oklab, .* 16\.6\d*%, .* 83\.3\d*%/);

  // The ramp shows the whole line, so no stop falls off its ends.
  await button(page, "Tall").click();
  await expect(field(page, "Stop 1 position")).toHaveValue("-25");
  await expect(page.locator(".gradient-ramp > span").first()).toHaveAttribute("style", /left: 0%/);
  await page.locator(".gradient-editor").screenshot({ path: info.outputPath("tall-ramp.png") });

  await button(page, "Undo").click();
  await button(page, "Tall").click();
  await button(page, "Wide").click({ modifiers: ["ControlOrMeta"] });
  await field(page, "Fill type").selectOption("radial");
  await expect(tall).toHaveCSS("background-image", /radial-gradient\(75% 50%/);
  await expect(wide).toHaveCSS("background-image", /radial-gradient\(33\.3\d*% 50%/);
});
