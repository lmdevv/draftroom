import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const shoal =
  '<article layer-name="Shoal" style="width:340px;height:168px;background:#f7e9d0;border-top:10px solid #004650;border-right:4px dashed #b96442;border-bottom:6px double #004650;border-left:8px dotted #b96442;border-radius:16px"><p layer-name="Location" style="font-size:28px;color:#004650">Low water</p></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const frame = (page: Page) => page.locator('[data-name="Shoal"]');

async function open(page: Page, html = shoal) {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "shoal.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(frame(page)).toBeVisible();
}

async function change(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

async function save(page: Page, name: string, extension: string) {
  const pending = page.waitForEvent("download");
  await button(page, name).click();
  const output = test.info().outputPath("Shoal." + extension);
  await (await pending).saveAs(output);

  return output;
}

test("Shoal edits each imported side, links sides again and preserves paint through undo and reload", async ({
  page,
}, info) => {
  await open(page);
  const node = frame(page);
  await expect(node).toHaveCSS("border-top", "10px solid rgb(0, 70, 80)");
  await expect(node).toHaveCSS("border-right", "4px dashed rgb(185, 100, 66)");
  await expect(node).toHaveCSS("border-left", "8px dotted rgb(185, 100, 66)");
  await expect(node).toHaveCSS("border-bottom", "6px double rgb(0, 70, 80)");
  await expect(button(page, "Independent borders")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Edit right border").click();
  await expect(field(page, "Border style")).toHaveValue("dashed");
  await change(page, "Border width", "14");
  await field(page, "Border style").selectOption("solid");
  await field(page, "Border hex").fill("#c93d55");
  await field(page, "Border hex").press("Enter");
  await change(page, "Border opacity", "50");
  const right = "14px solid rgba(201, 61, 85, 0.5)";
  await expect(node).toHaveCSS("border-right", right);
  await expect(node).toHaveCSS("border-top", "10px solid rgb(0, 70, 80)");
  await field(page, "Border style").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("shoal-edited.png") });
  await button(page, "Independent borders").click();
  await expect(node).toHaveCSS("border", right);
  await button(page, "Undo").click();
  await button(page, "Shoal").click();
  await expect(node).toHaveCSS("border-top", "10px solid rgb(0, 70, 80)");
  await button(page, "Show border").click();
  await expect(node).toHaveCSS("border-right-width", "0px");
  await button(page, "Show border").click();
  await page.reload();
  await expect(node).toHaveCSS("border-right", right);
  await button(page, "Shoal").click();
  await button(page, "Edit left border").click();
  await change(page, "Border width", "0");
  await expect(node).toHaveCSS("border-left-width", "0px");
  await expect(node).toHaveCSS("border-right", right);
});

test("center and outside edges fit the original box, enclosing PNG, HTML, CSS and re-import", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 900, height: 760 });
  await open(page);
  const node = frame(page);
  const child = page.locator('[data-name="Location"]');
  const overlay = node.locator(":scope > [data-border]");
  const placement = field(page, "Border placement");

  const metrics = () =>
    node.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const content = el.querySelector(".contents")?.getBoundingClientRect();

      if (!content) throw new Error("Missing contents");

      return [
        rect.width,
        rect.height,
        content.x - rect.x,
        content.y - rect.y,
        content.width,
        content.height,
      ];
    });

  await expect(child).toBeVisible();
  await expect.poll(metrics).toEqual([340, 168, 8, 10, 328, 152]);
  await placement.selectOption("center");
  await expect.poll(metrics).toEqual([340, 168, 4, 5, 334, 160]);
  await expect(overlay).toHaveCSS("width", "346px");
  await expect(overlay).toHaveCSS("height", "176px");
  await placement.selectOption("outside");
  await expect.poll(metrics).toEqual([340, 168, 0, 0, 340, 168]);
  await expect(overlay).toHaveCSS("width", "352px");
  await expect(overlay).toHaveCSS("height", "184px");
  await button(page, "Undo").click();
  await button(page, "Shoal").click();
  await expect(placement).toHaveValue("center");
  await button(page, "Redo").click();
  await button(page, "Shoal").click();
  await expect(placement).toHaveValue("outside");
  await placement.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const caption = await page.locator("[data-artboard]").boundingBox();
  const paint = await overlay.boundingBox();

  if (!caption || !paint) throw new Error("Missing frame title or paint");
  expect(caption.y + caption.height).toBeLessThanOrEqual(paint.y);
  await expect(overlay).toHaveCSS("border-top-left-radius", "24px 26px");
  await page.screenshot({ path: info.outputPath("shoal-outside.png") });
  await field(page, "Export scale").selectOption("1");
  await expect(field(page, "Export width")).toHaveValue("352");
  await expect(field(page, "Export height")).toHaveValue("184");
  const png = await save(page, "Download PNG", "png");
  const output = await page.context().newPage();
  await output.goto(pathToFileURL(png).href);

  const result = await output.locator("img").evaluate(async (el) => {
    if (!(el instanceof HTMLImageElement)) throw new Error("Image missing");
    await el.decode();
    const canvas = document.createElement("canvas");
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(el, 0, 0);
    const sample = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);

    return [canvas.width, canvas.height, sample(174, 3), sample(174, 83), sample(174, 183)];
  });

  expect(result).toEqual([352, 184, [0, 70, 80, 255], [247, 233, 208, 255], [0, 70, 80, 255]]);
  await field(page, "Export format").selectOption("css");
  const css = await save(page, "Download CSS", "css");
  await output.goto("about:blank");
  await output.setContent('<div class="layer-shoal"></div>');
  await output.addStyleTag({ path: css });
  expect(
    await output
      .locator(".layer-shoal")
      .evaluate((el) => getComputedStyle(el, "::after").borderLeft),
  ).toBe("8px dotted rgb(185, 100, 66)");
  await page.setViewportSize({ width: 1440, height: 900 });
  const html = await save(page, "Export HTML", "html");
  await output.goto(pathToFileURL(html).href);
  await expect(output.locator("[data-draftroom-border]")).toHaveCSS(
    "border-right",
    "4px dashed rgb(185, 100, 66)",
  );
  await output.close();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(html);
  await expect(page.locator(".camera [data-id]")).toHaveCount(2);
  await expect(placement).toHaveValue("outside");
  await expect(overlay).toHaveCSS("border-left", "8px dotted rgb(185, 100, 66)");
  await expect(child).toHaveText("Low water");
});

test("a one-sided border survives splitting, hiding and rejoining", async ({ page }) => {
  await open(
    page,
    shoal.replace(/border-top:.*?border-radius/, "border-left:6px solid #214839;border-radius"),
  );
  const node = frame(page);
  await expect(node).toHaveCSS("border-top-width", "0px");
  await expect(node).toHaveCSS("border-left", "6px solid rgb(33, 72, 57)");
  await button(page, "Show border").click();
  await button(page, "Show border").click();
  await expect(node).toHaveCSS("border-top-width", "0px");
  await button(page, "Edit left border").click();
  await button(page, "Independent borders").click();
  await expect(node).toHaveCSS("border", "6px solid rgb(33, 72, 57)");
  await button(page, "Independent borders").click();
  await button(page, "Edit bottom border").click();
  await field(page, "Border style").selectOption("double");
  await expect(node).toHaveCSS("border-bottom", "6px double rgb(33, 72, 57)");
  await expect(node).toHaveCSS("border-left", "6px solid rgb(33, 72, 57)");
});

test("the add button gives a border one side at a time, each as one undo step", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "Rectangle").click();
  const canvas = await page.getByTestId("canvas").boundingBox();

  if (canvas === null) throw new Error("Expected a canvas");
  await page.mouse.move(canvas.x + 300, canvas.y + 200);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 420, canvas.y + 300, { steps: 4 });
  await page.mouse.up();
  const rectangle = page.getByTestId("canvas").locator("[data-id]").last();
  const add = button(page, "Add border side");
  await add.click();
  await expect(rectangle).toHaveCSS("border-width", "1px 0px 0px");
  await add.click();
  await expect(rectangle).toHaveCSS("border-width", "1px 0px");
  await expect(button(page, "Edit bottom border")).toHaveAttribute("aria-pressed", "true");
  await change(page, "Border width", "6");
  await expect(rectangle).toHaveCSS("border-width", "1px 0px 6px");
  await add.click();
  await expect(rectangle).toHaveCSS("border-width", "1px 0px 6px 1px");
  await page.screenshot({ path: info.outputPath("sides.png") });
  await button(page, "Undo").click();
  await expect(rectangle).toHaveCSS("border-width", "1px 0px 6px");
});

test("hiding one border side removes only its CSS, expands the content area, and restores on undo or show", async ({
  page,
}, info) => {
  await open(
    page,
    '<article layer-name="Shoal" style="width:340px;height:168px;background:#f7e9d0;border-top:10px solid #004650;border-bottom:6px double #004650;border-left:8px dotted #b96442;border-radius:16px"><p layer-name="Location" style="font-size:28px;color:#004650">Low water</p></article>',
  );
  const node = frame(page);

  const metrics = () =>
    node.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const content = el.querySelector(".contents")?.getBoundingClientRect();

      if (!content) throw new Error("Missing contents");

      return [
        Math.round(rect.width),
        Math.round(rect.height),
        Math.round(content.x - rect.x),
        Math.round(content.y - rect.y),
        Math.round(content.width),
        Math.round(content.height),
      ];
    });

  await expect.poll(metrics).toEqual([340, 168, 8, 10, 332, 152]);
  await expect(button(page, "Show top border")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Show bottom border")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Show left border")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Show right border")).toHaveCount(0);

  // Hide Top only: border-top disappears, Bottom and Left stay, content grows by 10px and shifts up by 10px.
  await button(page, "Show top border").click();
  await expect(button(page, "Show top border")).toHaveAttribute("aria-pressed", "false");
  await expect(node).toHaveCSS("border-top-width", "0px");
  await expect(node).toHaveCSS("border-top-style", "none");
  await expect(node).toHaveCSS("border-bottom", "6px double rgb(0, 70, 80)");
  await expect(node).toHaveCSS("border-left", "8px dotted rgb(185, 100, 66)");
  await expect.poll(metrics).toEqual([340, 168, 8, 0, 332, 162]);

  await button(page, "Show top border").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("border-side-hidden.png") });

  // Exported CSS omits border-top completely while keeping border-bottom and border-left.
  await field(page, "Export format").selectOption("css");
  const cssText = await readFile(await save(page, "Download CSS", "css"), "utf8");
  expect(cssText).not.toContain("border-top:");
  expect(cssText).toContain("border-bottom: 6px double #004650;");
  expect(cssText).toContain("border-left: 8px dotted #b96442;");

  // Undo restores Top in one step, including width, color, style, and content inset.
  await button(page, "Undo").click();
  await button(page, "Shoal").click();
  await expect(node).toHaveCSS("border-top", "10px solid rgb(0, 70, 80)");
  await expect.poll(metrics).toEqual([340, 168, 8, 10, 332, 152]);

  // Hide Top again and show it again via the button: width, color, and style are restored.
  await button(page, "Show top border").click();
  await expect(node).toHaveCSS("border-top-width", "0px");
  await button(page, "Show top border").click();
  await expect(node).toHaveCSS("border-top", "10px solid rgb(0, 70, 80)");
  await expect.poll(metrics).toEqual([340, 168, 8, 10, 332, 152]);

  // Remove button removes one side in one undo step; side menu reassigns a side.
  await button(page, "Remove left border").click();
  await expect(node).toHaveCSS("border-left-width", "0px");
  await expect(button(page, "Remove left border")).toHaveCount(0);
  await expect.poll(metrics).toEqual([340, 168, 0, 10, 340, 152]);

  await field(page, "Bottom border side").selectOption("right");
  await expect(node).toHaveCSS("border-bottom-width", "0px");
  await expect(node).toHaveCSS("border-right", "6px double rgb(0, 70, 80)");
  await button(page, "Undo").click();
  await button(page, "Shoal").click();
  await expect(node).toHaveCSS("border-bottom", "6px double rgb(0, 70, 80)");
});

test("a side width follows the number fields: Escape and Enter keep the entry as one undo step", async ({
  page,
}) => {
  await open(
    page,
    '<article layer-name="Shoal" style="width:340px;height:168px;background:#f7e9d0;border-top:10px solid #004650;border-left:9px solid #004650"></article>',
  );
  const node = frame(page);
  const left = field(page, "Left border width");

  const enter = async (text: string, key: string, width: string) => {
    await left.fill(text);
    await left.press(key);
    await expect(node).toHaveCSS("border-left-width", width);
    // One undo step brings back the width from the file.
    await button(page, "Undo").click();
    await button(page, "Shoal").click();
    await expect(node).toHaveCSS("border-left-width", "9px");
  };

  await enter("33", "Escape", "33px");
  await enter("4*3", "Enter", "12px");
  await enter("-5", "Tab", "0px");

  await left.press("ArrowUp");
  await expect(node).toHaveCSS("border-left-width", "10px");
  await left.fill("nonsense");
  await left.press("Enter");
  await expect(left).toHaveValue("10");

  // Enter and Space press the buttons of a side instead of acting on the canvas.
  await button(page, "Show left border").focus();
  await page.keyboard.press("Enter");
  await expect(node).toHaveCSS("border-left-width", "0px");
  await page.keyboard.press("Space");
  await expect(node).toHaveCSS("border-left-width", "10px");
});
