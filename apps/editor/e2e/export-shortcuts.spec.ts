import { expect, test, type Page } from "@playwright/test";
import { defaultShaderFill, LayerId, newLayer, type Sheet } from "@draftroom/core";
import { encodeGif } from "../src/gif-encoder.ts";
import { savedText } from "./menu.ts";

const sail = {
  ...newLayer(LayerId.make("sail"), "Frame", { x: 0, y: 0, width: 160, height: 120 }),
  name: "Sail",
  fill: "#ffffff",
};

const wave = {
  ...newLayer(
    LayerId.make("wave"),
    "Rectangle",
    { x: 10, y: 10, width: 140, height: 100 },
    sail.id,
  ),
  name: "Wave",
  fill: { ...defaultShaderFill("mesh-gradient"), speed: 3 },
};

const buoy = {
  ...newLayer(LayerId.make("buoy"), "Rectangle", { x: 220, y: 0, width: 80, height: 80 }),
  name: "Buoy",
  fill: "#e2694a",
};

const label = {
  ...newLayer(LayerId.make("label"), "Text", { x: 220, y: 110, width: 160, height: 40 }),
  name: "Label",
  text: "Open sea",
};

const sheet: Sheet = { version: 1, name: "Regatta", layers: [sail, wave, buoy, label] };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const status = (page: Page) => page.locator("output.status");

async function open(page: Page, document = sheet) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "regatta.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await expect(button(page, "Label")).toBeVisible();
}

async function pressForFile(page: Page, keys: string) {
  const pending = page.waitForEvent("download");
  await page.keyboard.press(keys);

  return (await pending).suggestedFilename();
}

test("Shift+Command+E shows the export settings, then repeats the saved ones", async ({
  page,
}, info) => {
  await open(page);
  await page.keyboard.press("Control+Shift+e");
  await expect(status(page)).toHaveText("Select a layer to export it.");

  await button(page, "Buoy").click();
  // The section opens even when the interface is hidden.
  await page.keyboard.press("Period");
  await page.keyboard.press("Meta+Shift+e");
  const format = page.getByLabel("Export format");
  await expect(format).toBeFocused();
  await expect(format).toBeInViewport();
  await page.screenshot({ path: info.outputPath("export-opened.png") });

  const saved = await savedText(page);
  await format.selectOption("webp");
  await page.getByLabel("Export scale").selectOption("3");
  const first = page.waitForEvent("download");
  await button(page, "Download WebP").click();
  expect((await first).suggestedFilename()).toBe("Buoy.webp");
  await expect(page.getByRole("region", { name: "Export" })).toContainText(
    "exports WebP · 3× again",
  );
  await format.selectOption("png");
  await button(page, "Buoy").click();
  expect(await pressForFile(page, "Control+Shift+e")).toBe("Buoy.webp");

  // Settings belong to this browser, not to the document.
  expect(await savedText(page)).toBe(saved);
  await page.reload();
  await button(page, "Buoy").click();
  expect(await pressForFile(page, "Meta+Shift+e")).toBe("Buoy.webp");

  await button(page, "Label").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Control+Shift+e");
  await expect(status(page)).toHaveText("Export each of these layers once to choose its settings.");
  await button(page, "Label").click();
  const picture = page.waitForEvent("download");
  await button(page, "Download PNG").click();
  await picture;
  await button(page, "Buoy").click({ modifiers: ["ControlOrMeta"] });
  const files: string[] = [];
  page.on("download", (file) => files.push(file.suggestedFilename()));
  await page.keyboard.press("Control+Shift+e");
  await expect.poll(() => files.toSorted()).toEqual(["Buoy.webp", "Label.png"]);
});

test("Option+Command+R starts a video of an animated frame and explains why others have none", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Control+Alt+r");
  await expect(status(page)).toHaveText("Select one animated layer to export a video.");
  await button(page, "Buoy").click();
  await page.keyboard.press("Meta+Alt+r");
  await expect(status(page)).toHaveText("Buoy has no animated shader or GIF to export as a video.");

  await button(page, "Sail").click();
  const saved = await savedText(page);
  const pending = page.waitForEvent("download", { timeout: 45_000 });
  await page.keyboard.press("Control+Alt+r");
  await expect(page.getByLabel("Export format")).toHaveValue("mp4");
  await expect(button(page, "Cancel video export")).toBeVisible();
  expect((await pending).suggestedFilename()).toBe("Sail.mp4");
  expect(await savedText(page)).toBe(saved);
});

test("Option+Command+R keeps aligning text to the right", async ({ page }) => {
  await open(page);
  await button(page, "Label").click();
  await page.keyboard.press("Control+Alt+r");
  await expect(page.locator(".camera").getByText("Open sea")).toHaveCSS("text-align", "right");
});

test("Option+Command+R exports text that is filled with a moving GIF", async ({ page }) => {
  const gif = encodeGif({
    width: 8,
    height: 8,
    frames: 2,
    delay: 200,
    // The encoder writes a table of exactly eight colors.
    palette: [
      "#e02424",
      "#1d4ed8",
      "#000000",
      "#000000",
      "#000000",
      "#000000",
      "#000000",
      "#000000",
    ],
    render: (index) => new Uint8Array(64).fill(index),
  });

  const src = "data:image/gif;base64," + Buffer.from(gif).toString("base64");
  const fill = { kind: "image", src, width: 8, height: 8, fit: "fill" } as const;
  await open(page, { version: 1, name: "Flicker", layers: [{ ...label, fill }] });
  await button(page, "Label").click();
  const pending = page.waitForEvent("download", { timeout: 45_000 });
  await page.keyboard.press("Control+Alt+r");
  expect((await pending).suggestedFilename()).toBe("Label.mp4");
  await expect(page.locator(".camera").getByText("Open sea")).toHaveCSS("text-align", "left");
});

test("a failed export is not saved for the shortcut", async ({ page }) => {
  await open(page);
  await button(page, "Buoy").click();
  await page.getByLabel("Export width").fill("90000");
  await page.getByLabel("Export width").press("Enter");
  await button(page, "Download PNG").click();
  await expect(status(page)).toHaveText("Image too large. Reduce the scale or layer size.");
  await expect(page.getByRole("region", { name: "Export" })).not.toContainText("again");
});

test("export shortcuts do nothing while text is edited", async ({ page }) => {
  await open(page);
  await page.locator('[data-id="label"]').dblclick();
  await expect(page.getByLabel("Edit on canvas")).toBeFocused();
  await page.keyboard.press("Control+Shift+e");
  await page.keyboard.press("Control+Alt+r");
  await expect(page.getByLabel("Edit on canvas")).toBeFocused();
  await expect(status(page)).not.toContainText("Select");
});
