import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { test, expect, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const paper = {
  ...newLayer(LayerId.make("card"), "Frame", { x: -200, y: -140, width: 400, height: 280 }),
  name: "Card",
  fill: "#fcf6e9",
};

const label = {
  ...newLayer(
    LayerId.make("label"),
    "Rectangle",
    { x: 40, y: 48, width: 100, height: 60 },
    paper.id,
  ),
  name: "Label",
  fill: "#187869",
  radius: 6,
};

const tag = { ...label, id: LayerId.make("tag"), name: "Tag", x: 222.5, y: 48, fill: "#ee9867" };

const footer = {
  ...label,
  id: LayerId.make("footer"),
  name: "Foot",
  y: 180,
  width: 280,
  fill: "#172d38",
};

const sheet: Sheet = { version: 1, name: "Bunting", layers: [paper, label, tag, footer] };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const guides = (page: Page) => page.getByRole("img", { name: "Layer measurements" });

async function open(page: Page, sample = sheet) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "bunting.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sample)),
  });
  await button(page, "Label").click();
  await page.keyboard.press("Shift+1");
}

test("Alt measures gaps and parent insets without changing the document or selection", async ({
  page,
}, info) => {
  await open(page);
  const snapshot = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const before = await snapshot();
  const target = page.locator('[data-id="tag"]');
  const overlay = guides(page);
  await target.hover();
  await expect(overlay).toHaveCount(0);
  await page.keyboard.down("Alt");
  await expect(overlay.locator("text")).toHaveText(["82.5"]);
  await expect(overlay).toHaveAccessibleDescription("Horizontal 82.5 px");
  await page.screenshot({ path: info.outputPath("measure-gap.png") });
  await page.locator('[data-id="footer"]').hover();
  // Beside each other, the edges that do not line up are measured too.
  await expect(overlay.locator("text")).toHaveText(["180", "72"]);
  await page.locator('[data-id="card"]').hover({ position: { x: 12, y: 12 } });
  await expect(overlay.locator("text")).toHaveCount(4);
  expect((await overlay.locator("text").allTextContents()).toSorted()).toEqual([
    "172",
    "260",
    "40",
    "48",
  ]);
  await page.screenshot({ path: info.outputPath("measure-parent.png") });
  await page.locator('[data-id="label"]').hover();
  await expect(overlay).toHaveCount(0);
  await target.hover();
  await expect(overlay).toBeVisible();
  await page.keyboard.up("Alt");
  await expect(overlay).toHaveCount(0);
  await expect(button(page, "Label")).toHaveAttribute("aria-pressed", "true");
  expect(await snapshot()).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("rotated children keep document units at fractional zoom and stop measuring on blur", async ({
  page,
}, info) => {
  await open(page, { ...sheet, layers: [{ ...paper, rotation: 90 }, label, tag, footer] });
  await button(page, "Actual size").click();
  await zoomBy(page, 1.25);
  await expect(button(page, "Actual size")).toHaveText("125%");
  const target = page.locator('[data-id="tag"]');
  const overlay = guides(page);
  await page.keyboard.down("Alt");
  await target.hover();
  await expect(overlay.locator("text")).toHaveText(["82.5"]);

  const length = await overlay.locator("line").evaluate((line) => {
    if (!(line instanceof SVGLineElement)) throw new Error("Missing guide");

    return line.getTotalLength();
  });

  expect(length).toBeCloseTo(82.5 * 1.25, 1);
  await page.screenshot({ path: info.outputPath("measure-rotation.png") });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(overlay).toHaveCount(0);
  await page.keyboard.up("Alt");
  await page.getByLabel("x", { exact: true }).focus();
  await target.hover();
  await page.keyboard.down("Alt");
  await expect(overlay).toHaveCount(0);
  await page.keyboard.up("Alt");
});

test("measure the whole selection and clear on exit, zoom or a pointer gesture", async ({
  page,
}) => {
  await open(page, { ...sheet, layers: [paper, label, { ...tag, y: 84 }, footer] });
  await button(page, "Tag").click({ modifiers: ["ControlOrMeta"] });
  const overlay = guides(page);
  const foot = page.locator('[data-id="footer"]');
  await foot.hover();
  await page.keyboard.down("Alt");
  await expect(overlay.locator("text")).toHaveText(["2.5", "36"]);
  await page.locator('[data-id="card"]').hover({ position: { x: 10, y: 10 } });
  await expect(overlay.locator("text")).toHaveCount(4);
  expect((await overlay.locator("text").allTextContents()).toSorted()).toEqual([
    "136",
    "40",
    "48",
    "77.5",
  ]);
  await button(page, "Tag").hover();
  await expect(overlay).toHaveCount(0);
  await foot.hover();
  await expect(overlay).toBeVisible();
  await page.keyboard.down("z");
  await expect(overlay).toHaveCount(0);
  await page.keyboard.up("z");
  await expect(overlay).toBeVisible();
  await page.mouse.down();
  await expect(overlay).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("scrolling a frame updates the gap to an outside layer while Alt stays held", async ({
  page,
}) => {
  const edge = { ...tag, parent: null, x: -160, y: 190 };
  const spacer = { ...footer, y: 450 };
  await open(page, { ...sheet, layers: [{ ...paper, overflow: "scroll" }, label, spacer, edge] });
  await page.locator('[data-id="tag"]').hover();
  await page.keyboard.down("Alt");
  const labels = guides(page).locator("text");
  await expect(labels).toHaveText(["222"]);
  await page.locator('[data-id="card"] > .contents').evaluate((element) => {
    element.scrollTop = 30;
  });
  await expect(labels).toHaveText(["252"]);
  await page.keyboard.up("Alt");
});
