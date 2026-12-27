import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { LayerId, newLayer, readDesign, type Sheet } from "@draftroom/core";
import { menuItem, pick, savedText } from "./menu.ts";

const crates = Array.from({ length: 40 }, (_, index) => ({
  ...newLayer(LayerId.make("crate-" + String(index)), "Rectangle", {
    x: (index % 8) * 70,
    y: Math.floor(index / 8) * 70,
    width: 50,
    height: 50,
  }),
  name: "Crate " + String(index),
}));

const note = {
  ...newLayer(LayerId.make("note"), "Text", { x: 0, y: 420, width: 200, height: 40 }),
  name: "Note",
  text: "Cargo",
};

const dock = {
  ...newLayer(LayerId.make("dock"), "Frame", { x: 620, y: 0, width: 200, height: 200 }),
  name: "Dock",
};

const sheet: Sheet = { version: 1, name: "Harbour", layers: [...crates, note, dock] };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

const panel = (page: Page, name: string) =>
  page.getByRole("tabpanel", { name, exact: true, includeHidden: true });

async function open(page: Page) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "harbour.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Dock")).toBeVisible();
}

test("tabs switch by click, keys and arrows, and keep their scroll and the selection", async ({
  page,
}, info) => {
  await open(page);
  await expect(tab(page, "Design")).toHaveAttribute("aria-selected", "true");
  await button(page, "Crate 39").click();
  const saved = await savedText(page);
  const scrolled = () => panel(page, "Design").evaluate((element) => element.scrollTop);
  const before = await scrolled();
  expect(before).toBeGreaterThan(300);
  await page.screenshot({ path: info.outputPath("design-tab.png") });

  await tab(page, "Components").click();
  await expect(panel(page, "Components")).toBeVisible();
  await expect(button(page, "Crate 39")).toBeHidden();
  await expect(panel(page, "Components")).toContainText("No components yet");
  await expect(page.getByLabel("Layer name")).toHaveValue("Crate 39");
  await page.screenshot({ path: info.outputPath("components-tab.png") });

  await page.keyboard.press("Alt+3");
  await expect(tab(page, "Theme")).toHaveAttribute("aria-selected", "true");
  await expect(panel(page, "Theme")).toContainText("Theme tokens");
  await page.screenshot({ path: info.outputPath("theme-tab.png") });
  await page.keyboard.press("Alt+2");
  await expect(tab(page, "Components")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+1");
  await expect(button(page, "Crate 39")).toBeVisible();
  expect(await scrolled()).toBe(before);
  await expect(button(page, "Crate 39")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".bounds")).toBeVisible();
  expect(await savedText(page)).toBe(saved);

  await tab(page, "Design").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, "Theme")).toBeFocused();
  await expect(tab(page, "Theme")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "Design")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(tab(page, "Theme")).toBeFocused();
  // The arrows moved between tabs, not the selected layer.
  expect(await savedText(page)).toBe(saved);
});

test("the tab keys do nothing while text is edited", async ({ page }) => {
  await open(page);
  await page.locator('[data-id="note"]').dblclick();
  const editing = page.getByLabel("Edit on canvas");
  await expect(editing).toBeFocused();
  await page.keyboard.press("Alt+2");
  await page.keyboard.press("Alt+3");
  await expect(tab(page, "Design")).toHaveAttribute("aria-selected", "true");
  await expect(editing).toBeFocused();
  await page.keyboard.press("Escape");

  await page.getByLabel("Layer name").focus();
  await page.keyboard.press("Alt+2");
  await expect(tab(page, "Design")).toHaveAttribute("aria-selected", "true");
  await page.getByLabel("Layer name").blur();
  await page.keyboard.press("Alt+2");
  await expect(tab(page, "Components")).toHaveAttribute("aria-selected", "true");
});

test("Components turns a frame into a component and Theme starts with a small set of tokens", async ({
  page,
}, info) => {
  await open(page);
  const saved = await savedText(page);
  await button(page, "Dock").click();
  await tab(page, "Components").click();
  await button(page, "Create component").click();
  await expect(panel(page, "Components")).toContainText("Main component");
  await button(page, "Undo").click();
  await expect.poll(() => savedText(page)).toBe(saved);

  await tab(page, "Theme").click();
  await button(page, "Use starter theme").click();
  await expect(panel(page, "Theme")).toContainText("84 tokens");
  await expect(panel(page, "Theme")).toContainText("gray-50");
  await page.screenshot({ path: info.outputPath("starter-theme.png") });
  const raw = await savedText(page);
  const design = await Effect.runPromise(readDesign(raw ?? ""));
  expect(design.colorTokens).toHaveLength(22);
  expect(design.themeTokens).toHaveLength(62);

  await button(page, "Undo").click();
  await expect.poll(() => savedText(page)).toBe(saved);
  await expect(button(page, "Use starter theme")).toBeVisible();
});

test("small windows open Components and Theme over the canvas", async ({ page }, info) => {
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto("/");
  await expect(button(page, "Zoom options")).toBeVisible();
  await expect(tab(page, "Design")).toBeHidden();
  await button(page, "Zoom options").click();
  await pick(page, "Left panel", "Theme");
  await expect(menuItem(page, "Theme")).toHaveCount(0);
  await expect(button(page, "Use starter theme")).toBeVisible();
  await page.screenshot({ path: info.outputPath("small-window.png") });
  await tab(page, "Design").click();
  await expect(tab(page, "Design")).toBeHidden();
});

test("viewers see Design and Theme tabs without Components and cannot edit tokens", async ({
  page,
}) => {
  await page.goto("/?mode=view");
  await expect(page.locator(".viewer-bar")).toBeVisible();
  await expect(tab(page, "Design")).toBeVisible();
  await expect(tab(page, "Theme")).toBeVisible();
  await expect(tab(page, "Components")).toHaveCount(0);
  await expect(button(page, "FORMA")).toBeVisible();
  await tab(page, "Theme").click();
  await expect(button(page, "Add token")).toHaveCount(0);
  await expect(button(page, "Use starter theme")).toHaveCount(0);
});
