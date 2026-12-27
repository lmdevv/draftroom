import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { addPage } from "./menu.ts";

function tile(name: string, x: number, fill: string, parent?: Layer) {
  const size = parent === undefined ? 240 : parent.width - x * 2;

  return {
    ...newLayer(
      LayerId.make(name),
      name === "Sun" ? "Ellipse" : "Frame",
      { x, y: parent === undefined ? 0 : x, width: size, height: size },
      parent?.id ?? null,
    ),
    name,
    fill,
  };
}

const dawn = tile("Dawn", 0, "#363567");

const sky = tile("Sky", 28, "#ed7361", dawn);

const dusk = { ...tile("Dusk", 260, "#21213a"), locked: true };

const layers = [
  dawn,
  sky,
  tile("Sun", 36, "#ffda78", sky),
  dusk,
  tile("Night", 52, "#8175ee", dusk),
];

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const rows = (page: Page) => page.locator(".row .item");

const expanded = ["Dawn", "Sky", "Sun", "Dusk", "Night"];

async function open(page: Page, name = "Solstice") {
  const sheet: Sheet = { name, version: 1, layers };
  await page.getByLabel("Open file").setInputFiles({
    name: name + ".json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(rows(page)).toHaveText(expanded);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await open(page);
});

test("collapse keeps the canvas selection and marks its nearest visible branch without a document edit", async ({
  page,
}, info) => {
  await button(page, "Sun").click();
  const bounds = page.locator(".bounds");
  await expect(bounds).toBeVisible();
  const position = await bounds.boundingBox();
  const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const before = await saved();
  await page.keyboard.press("Alt+l");
  await expect(rows(page)).toHaveText(["Dawn", "Dusk"]);
  await page.keyboard.press("Alt+l");
  await expect(button(page, "Dawn")).toHaveAccessibleDescription("Contains selection");
  await expect(button(page, "Dawn")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByLabel("Layer name")).toHaveValue("Sun");
  expect(await bounds.boundingBox()).toEqual(position);
  await page.screenshot({ path: info.outputPath("fold-closed.png") });
  await button(page, "Expand").first().click();
  await expect(rows(page)).toHaveText(["Dawn", "Sky", "Dusk"]);
  await expect(button(page, "Sky")).toHaveAccessibleDescription("Contains selection");
  await button(page, "Collapse all layers").click();
  await button(page, "Expand all layers").click();
  await expect(rows(page)).toHaveText(expanded);
  await expect(button(page, "Sun")).toHaveAttribute("aria-pressed", "true");
  expect(await saved()).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("folds belong to a page and expire when another file reuses its IDs", async ({ page }) => {
  await button(page, "Collapse all layers").click();
  await addPage(page);
  await expect(rows(page)).toHaveCount(0);
  await expect(button(page, "Expand all layers")).toHaveCount(0);
  await button(page, "Switch to Canvas").click();
  await expect(rows(page)).toHaveText(["Dawn", "Dusk"]);
  await open(page, "Equinox");
});

test("rename a folded child inline, save on Escape or Enter, undo, redo and reload", async ({
  page,
}, info) => {
  await button(page, "Sun").click();
  await page.keyboard.press("Alt+l");
  await expect(rows(page)).toHaveText(["Dawn", "Dusk"]);
  await page.keyboard.press("Control+r");
  const input = page.getByLabel("Rename layer");
  await expect(input).toBeFocused();
  // Mod+R unfolds Dawn and Sky for Sun, leaving unrelated Dusk folded.
  await expect(rows(page)).toHaveCount(4);
  await page.keyboard.type("Sunrise");
  await expect(input).toHaveValue("Sunrise");
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(button(page, "Sunrise")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Undo").click();
  await expect(button(page, "Sun")).toBeVisible();
  await page.keyboard.press("Meta+r");
  await expect(input).toBeFocused();
  await input.fill("  Noon  ");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(page.getByLabel("Layer name")).toHaveValue("Noon");
  await expect(button(page, "Noon")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("fold-renamed.png") });
  await button(page, "Undo").click();
  await expect(button(page, "Sun")).toBeVisible();
  await button(page, "Redo").click();
  await page.reload();
  await expect(button(page, "Noon")).toBeVisible();
});

test("editing keeps its keyboard input, blank names cancel and blur commits the new name", async ({
  page,
}) => {
  await button(page, "Sun").click();
  const input = page.getByLabel("Layer name");
  await input.fill("   ");
  await input.press("Enter");
  await expect(input).toHaveValue("Sun");
  await input.fill("Twilight");
  await input.press("Alt+l");
  await expect(input).toBeFocused();
  await expect(rows(page)).toHaveText(expanded);
  await input.blur();
  await expect(button(page, "Twilight")).toBeVisible();
  await button(page, "Undo").click();
  await expect(button(page, "Sun")).toBeVisible();
});

test("rename leaves protected and mixed selections alone", async ({ page }) => {
  await button(page, "Night").click();
  await page.keyboard.press("Control+r");
  await expect(page.getByRole("heading", { name: "Protected layer" })).toBeVisible();
  await button(page, "Sun").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Control+r");
  await expect(button(page, "Night")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Sun")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Layer name")).not.toBeFocused();
  await expect(page.getByLabel("Rename layer")).toHaveCount(0);
});
