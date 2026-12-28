import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect } from "effect";
import { activePage, LayerId, newLayer, readDesign, type Sheet } from "@draftroom/core";

const title = {
  ...newLayer(LayerId.make("label"), "Text", { x: 0, y: 0, width: 440, height: 70 }),
  name: "Notice",
  text: "See tide at noon",
  fontSize: 32,
};

const sheet: Sheet = { version: 1, name: "Harbour", layers: [title] };

const url = "https://example.org/tides?month=5&day=2";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const canvas = (page: Page) => page.locator('[data-name="Notice"] .copy').first();

async function edit(page: Page) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "harbour.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await button(page, "Notice").click();
  await page.keyboard.press("Enter");
  const field = page.getByLabel("Edit on canvas");
  await expect(field).toBeFocused();

  return field;
}

async function select(field: Locator, start: number, end = start) {
  await field.evaluate(
    (element, offsets) => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing text editor");
      element.focus();
      element.setSelectionRange(offsets.start, offsets.end);
    },
    { start, end },
  );
  await expect(field.page().getByRole("toolbar", { name: "Format selected text" })).toHaveCount(
    start === end ? 0 : 1,
  );
}

async function download(page: Page, format: string) {
  await page.getByLabel("Export format").selectOption(format);
  const extension = format === "tailwind" ? "tsx" : format;
  const pending = page.waitForEvent("download");
  await button(page, "Download " + extension.toUpperCase()).click();
  const path = test.info().outputPath(format + "." + extension);
  const file = await pending;
  await file.saveAs(path);

  return { file, path };
}

async function downloadSource(page: Page, format: "tsx" | "tailwind") {
  const { file } = await download(page, format);

  return text(await file.createReadStream());
}

async function checkCopy(copy: Locator) {
  await expect(copy).toHaveText("See tide at noon");
  const parts = copy.locator(":scope > *");
  await expect(parts).toHaveText(["See ", "tide", " at ", "noon"]);
  await expect(parts.nth(0)).toHaveCSS("font-weight", "400");
  await expect(parts.nth(1)).toHaveCSS("font-weight", "635");
  await expect(parts.nth(1)).toHaveCSS("font-style", "italic");
  await expect(parts.nth(1)).toHaveCSS("color", "rgb(203, 40, 50)");
  await expect(parts.nth(1)).toHaveCSS("text-decoration-line", "underline");
  await expect(parts.nth(2)).toHaveCSS("font-style", "normal");
  await expect(parts.nth(2)).toHaveCSS("text-decoration-line", "none");
  await expect(copy.locator("a")).toHaveAttribute("href", url);
  await expect(copy.locator("a")).toHaveAttribute("rel", "noopener noreferrer");
}

test("formats a selection, edits its edges and commits the entire session once", async ({
  page,
}, info) => {
  const field = await edit(page);
  const copy = canvas(page);
  const toolbar = page.getByRole("toolbar", { name: "Format selected text" });
  await select(field, 4, 8);
  await field.press("Control+b");
  await expect(copy.locator("span").nth(1)).toHaveCSS("font-weight", "700");
  await field.press("Meta+i");
  await field.press("Control+Shift+s");
  await expect(copy.locator("span").nth(1)).toHaveCSS("text-decoration-line", "line-through");
  // The two lines replace each other, as in Paper.
  await field.press("Control+u");
  await expect(copy.locator("span").nth(1)).toHaveCSS("text-decoration-line", "underline");
  await toolbar.getByLabel("Range weight").fill("635");
  await toolbar.getByLabel("Range color", { exact: true }).click();
  await page.getByLabel("Color value", { exact: true }).fill("#cb2832");
  await page.getByLabel("Color value", { exact: true }).press("Enter");
  await page.keyboard.press("Escape");
  await field.focus();
  await page.screenshot({ path: info.outputPath("format-selection.png") });
  const styled = copy.locator("span").nth(1);

  await select(field, 6);
  await field.press("x");
  await expect(styled).toHaveText("tixde");
  await field.press("Backspace");
  await expect(styled).toHaveText("tide");
  await select(field, 4);
  await field.press("y");
  await expect(styled).toHaveText("tide");
  await expect(copy.locator("span").first()).toHaveText("See y");
  await field.press("Backspace");
  await select(field, 8);
  await field.press("z");
  await expect(styled).toHaveText("tide");
  await expect(copy.locator("span").last()).toHaveText("z at noon");
  await field.press("Backspace");
  await select(field, 12, 16);
  const link = toolbar.getByLabel("Link URL");
  await link.fill("javascript:alert(1)");
  await link.press("Enter");
  await expect(copy.locator("a")).toHaveCount(0);
  await expect(link).toBeFocused();
  await link.fill(url);
  await button(page, "Apply link").click();
  await expect(field).toBeFocused();
  await field.press("Escape");
  await checkCopy(copy);
  await page.keyboard.press("Control+z");
  await expect(copy).toHaveText(title.text);
  await expect(copy.locator("*")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await checkCopy(copy);
  await page.reload();
  await checkCopy(copy);
  await page.screenshot({ path: info.outputPath("mixed-copy.png") });

  await button(page, "Notice").click();
  const { path: html } = await download(page, "html");
  const inline = await downloadSource(page, "tsx");
  const tailwind = await downloadSource(page, "tailwind");

  for (const source of [inline, tailwind]) {
    expect(source).toContain('<a href="' + url + '" rel="noopener noreferrer"');
    expect(source).toContain(">tide<");
    expect(source).toContain("{' '}at{' '}");
  }

  expect(inline).toContain("fontWeight: 635");
  expect(inline).toContain("fontStyle: 'italic'");
  expect(inline).toContain("color: '#CB2832'");
  expect(tailwind).toContain("font-[635]");
  expect(tailwind).toContain("text-[#CB2832]");
  expect(tailwind).toContain("underline");

  const offline = await page
    .context()
    .browser()
    ?.newPage({ offline: true, javaScriptEnabled: false });

  if (!offline) throw new Error("Missing offline browser");

  try {
    await offline.goto(pathToFileURL(html).href);
    await offline.evaluate(() => document.fonts.ready);
    await checkCopy(offline.locator("p > span"));
    expect(
      await offline.evaluate(() =>
        Array.from(document.fonts).some(
          (face) => face.style === "italic" && face.status === "loaded",
        ),
      ),
    ).toBe(true);
  } finally {
    await offline.close();
  }

  await button(page, "New document").click();
  await page.getByLabel("Open file").setInputFiles(html);
  await checkCopy(canvas(page));
});

test("copies and pastes a clipped range with its formatting and preserves the PNG color", async ({
  page,
}) => {
  const field = await edit(page);
  await select(field, 4, 8);
  await button(page, "Strikethrough").click();
  await page.getByLabel("Range color", { exact: true }).click();
  await page.getByLabel("Color value", { exact: true }).fill("#cb2832");
  await page.getByLabel("Color value", { exact: true }).press("Enter");
  await page.keyboard.press("Escape");
  await select(field, 5, 8);
  await field.press("ControlOrMeta+c");
  await select(field, 12, 16);
  await field.press("ControlOrMeta+v");
  await expect(field).toHaveValue("See tide at ide");
  await field.press("Control+Enter");
  const copy = canvas(page);
  await expect(copy.locator("span").last()).toHaveText("ide");
  await expect(copy.locator("span").last()).toHaveCSS("text-decoration-line", "line-through");
  await expect(copy.locator("span").last()).toHaveCSS("color", "rgb(203, 40, 50)");
  const { path } = await download(page, "png");
  const image = await page.context().newPage();

  try {
    await image.goto(pathToFileURL(path).href);

    const redPixels = await image.locator("img").evaluate(async (node) => {
      if (!(node instanceof HTMLImageElement)) throw new Error("Missing PNG");
      await node.decode();
      const surface = new OffscreenCanvas(node.naturalWidth, node.naturalHeight);
      const context = surface.getContext("2d");

      if (!context) throw new Error("Missing 2D context");
      context.drawImage(node, 0, 0);
      const pixels = context.getImageData(0, 0, surface.width, surface.height).data;
      let count = 0;

      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] === 203 && pixels[i + 1] === 40 && pixels[i + 2] === 50) count++;

      return count;
    });

    expect(redPixels).toBeGreaterThan(20);
  } finally {
    await image.close();
  }
});

test("imports nested inline styles and strips unsafe anchors without dropping their text", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  await page.getByLabel("Open file").setInputFiles({
    name: "notice.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<p layer-name="Notice">  High <b>tide <i>now</i></b><br><a href="data:text/html,x">Harbour</a> <a href="#map">map</a> </p>',
    ),
  });
  const copy = canvas(page);
  await expect(copy).toHaveText("High tide now\nHarbour map");
  await expect(copy.locator("a")).toHaveCount(1);
  await expect(copy.locator("a")).toHaveAttribute("href", "#map");
  await expect(copy.getByText("now")).toHaveCSS("font-weight", "800");
  await expect(copy.getByText("now")).toHaveCSS("font-style", "italic");
});

test("keeps toolbar state, focus and keyboard isolation in sync across control transitions", async ({
  page,
}) => {
  const field = await edit(page);
  const copy = canvas(page);
  const toolbar = page.getByRole("toolbar", { name: "Format selected text" });

  // Moving focus from the color picker back to the textarea syncs the toolbar with the actual selection.
  await select(field, 4, 8);
  await toolbar.getByLabel("Range color", { exact: true }).click();
  await page.getByLabel("Color value", { exact: true }).fill("#cb2832");
  await page.getByLabel("Color value", { exact: true }).press("Enter");
  await page.keyboard.press("Escape");
  await expect(field).toHaveCSS("caret-color", "rgb(34, 34, 42)");
  await field.evaluate((element) => {
    if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing text editor");
    element.setSelectionRange(6, 6);
    element.focus();
  });
  await expect(toolbar).toHaveCount(0);

  // Clicking into the textarea from the color picker collapses the selection and hides the toolbar.
  await select(field, 4, 8);
  await toolbar.getByLabel("Range color", { exact: true }).click();
  await page.getByLabel("Color value", { exact: true }).fill("#1155aa");
  await page.getByLabel("Color value", { exact: true }).press("Enter");
  await page.keyboard.press("Escape");
  const box = await field.boundingBox();

  if (!box) throw new Error("Missing textarea bounds");
  await page.mouse.click(box.x + 40, box.y + 18);
  await expect(field).toBeFocused();
  await expect(toolbar).toHaveCount(0);

  // Escaping an invalid link draft restores the committed link value instead of leaving stale input.
  await select(field, 12, 16);
  const link = toolbar.getByLabel("Link URL");
  await link.fill("javascript:alert(1)");
  await link.press("Enter");
  await link.press("Escape");
  await expect(field).toBeFocused();
  await expect(link).toHaveValue("");

  // Typing digits sequentially in Range weight after Bold keeps focus and avoids canvas opacity shortcuts.
  await select(field, 4, 8);
  await field.press("Control+b");
  const weightInput = toolbar.getByLabel("Range weight");
  await weightInput.click();
  await weightInput.press("ControlOrMeta+a");
  await weightInput.pressSequentially("635");
  await expect(weightInput).toBeFocused();
  await expect(weightInput).toHaveValue("635");
  await expect(copy.locator("span").nth(1)).toHaveCSS("font-weight", "635");
  await expect(page.locator('[data-name="Notice"]')).toHaveCSS("opacity", "1");

  // Pressing Backspace while focused on a toolbar button keeps the layer and editor open.
  const boldButton = toolbar.getByRole("button", { name: "Bold", exact: true });
  await boldButton.focus();
  await page.keyboard.press("Backspace");
  await expect(page.locator('[data-name="Notice"]')).toHaveCount(1);
  await expect(field).toBeVisible();
});

test("round trips explicit weights alongside bold overrides through HTML and saved JSON", async ({
  page,
}) => {
  const runs = [
    { start: 0, end: 3, bold: true, weight: 720 },
    { start: 4, end: 8, bold: false, weight: 400 },
    { start: 12, end: 16, bold: true },
  ];

  const source = { ...sheet, layers: [{ ...title, runs }] };
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "weights.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(source)),
  });
  await button(page, "Notice").click();
  const { path: html } = await download(page, "html");
  await button(page, "New document").click();
  await page.getByLabel("Open file").setInputFiles(html);
  await expect(canvas(page)).toHaveText(title.text);
  const pending = page.waitForEvent("download");
  await button(page, "Download document").click();
  const file = await pending;
  const json = await text(await file.createReadStream());
  const restored = activePage(await Effect.runPromise(readDesign(json)));
  expect(restored.layers[0]?.runs).toEqual(runs);
});

test("undo in the open editor goes back one burst, and leaving makes one step in the file", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "steps.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...sheet, layers: [title] })),
  });
  await canvas(page).dblclick();
  const field = page.getByLabel("Edit on canvas");
  await expect(field).toBeFocused();
  await field.press("End");
  await field.pressSequentially(" one");
  await page.waitForTimeout(1100);
  await field.pressSequentially(" two");
  await expect(field).toHaveValue(title.text + " one two");

  await field.press("ControlOrMeta+a");
  await field.press("ControlOrMeta+Shift+x");
  const strike = button(page, "Strikethrough");
  await expect(strike).toHaveAttribute("aria-pressed", "true");

  // Formatting is a step too, and the selection it was made on comes back.
  await field.press("ControlOrMeta+z");
  await expect(strike).toHaveAttribute("aria-pressed", "false");
  await expect(field).toHaveValue(title.text + " one two");
  await field.press("ControlOrMeta+z");
  await expect(field).toHaveValue(title.text + " one");
  await expect(field).toHaveJSProperty("selectionStart", title.text.length + 4);
  await field.press("ControlOrMeta+z");
  await expect(field).toHaveValue(title.text);
  await field.press("ControlOrMeta+z");
  await expect(field).toHaveValue(title.text);

  await field.press("ControlOrMeta+Shift+z");
  await field.press("Control+y");
  await expect(field).toHaveValue(title.text + " one two");
  await field.press("Escape");
  await expect(canvas(page)).toHaveText(title.text + " one two");
  await button(page, "Undo").click();
  await expect(canvas(page)).toHaveText(title.text);
  await button(page, "Redo").click();
  await expect(canvas(page)).toHaveText(title.text + " one two");
});
