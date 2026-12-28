import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { readDesign } from "@draftroom/core";
import { chooseLayer, expectItems, menuItem, pick } from "./menu.ts";

const card =
  '<article layer-name="Card" style="display:flex;gap:16px;padding:24px;width:360px;height:140px;background:#163744;border-radius:16px"><p layer-name="Heading" style="font-size:28px;color:#e9f6e9">Bulletin</p></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

async function addCard(page: Page) {
  await field(page, "Open file").setInputFiles({
    name: "card.html",
    mimeType: "text/html",
    buffer: Buffer.from(card),
  });
  await expect(page.locator('[data-name="Card"]')).toBeVisible();
}

test("copies all token types, aliases, modes and overrides between files with conflict resolution and single undo", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await button(page, "New document").click();
  await addCard(page);

  // Create color token, number variable, typography token, theme mode, per-mode override, and alias in File A.
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Surface");
  await button(page, "Save token").click();

  await button(page, "Create number variable").click();
  await field(page, "Number variable name").fill("Gap");
  await button(page, "Save variable").click();

  await chooseLayer(page, button(page, "Heading"), "Theme");
  await button(page, "Create typography token").click();
  await field(page, "Typography token name").fill("Title");
  await button(page, "Save token").click();

  await chooseLayer(page, button(page, "Card"), "Theme");
  await button(page, "Create theme mode").click();
  await field(page, "Theme mode name").fill("Night");
  await button(page, "Save mode").click();
  const nightMode = await field(page, "Frame mode").inputValue();

  await button(page, "Edit color token").click();
  await field(page, "Token hex").fill("#0f172a");
  await field(page, "Token hex").press("Enter");
  await button(page, "Save token").click();

  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Canvas Tint");
  await button(page, "Save token").click();
  await button(page, "Edit color token").click();
  await field(page, "Alias of").selectOption({ label: "Surface" });
  await button(page, "Save token").click();
  await field(page, "Document mode").selectOption(nightMode);

  // Copy theme from File A.
  await button(page, "Copy theme").click();
  await expect(page.getByRole("status")).toContainText("Copied theme");

  // Open File B with a pre-existing conflicting "Surface" token and "Night" mode.
  await button(page, "New document").click();
  await addCard(page);
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Surface");
  await button(page, "Save token").click();
  await button(page, "Create theme mode").click();
  await field(page, "Theme mode name").fill("Night");
  await button(page, "Save mode").click();

  const beforePaste = await saved(page);

  // Paste theme into File B.
  await button(page, "Paste theme").click();
  await expect(page.getByRole("status")).toContainText("Pasted theme");
  await expect(page.getByRole("status")).toContainText("1 renamed");

  const afterPaste = await saved(page);
  // Existing "Night" mode was reused (not duplicated).
  expect(afterPaste.themeModes?.length).toBe(1);
  // Existing "Surface" preserved, incoming renamed to "Surface 2", alias "Canvas Tint" points to "Surface 2".
  expect(afterPaste.colorTokens?.map((t) => t.name)).toEqual([
    "Surface",
    "Surface 2",
    "Canvas Tint",
  ]);
  const pastedSurface = afterPaste.colorTokens?.[1];
  const pastedAlias = afterPaste.colorTokens?.[2];
  expect(pastedAlias?.alias).toBe(pastedSurface?.id);
  expect(pastedSurface?.overrides?.[0]?.value).toBe("#0f172a");
  expect(pastedSurface?.overrides?.[0]?.modeId).toBe(afterPaste.themeModes?.[0]?.id);
  expect(afterPaste.numberVariables?.map((v) => v.name)).toEqual(["Gap"]);
  expect(afterPaste.typographyTokens?.map((t) => t.name)).toEqual(["Title"]);

  // Bind the pasted alias token on Card to verify the per-mode Night override applies immediately.
  await button(page, "Fill token").click();
  await page.getByRole("menuitem", { name: "Canvas Tint" }).click();
  await expect(page.locator('[data-name="Card"]')).toHaveCSS("background-color", "rgb(15, 23, 42)");
  await button(page, "Copy theme").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("theme-copy-pasted.png") });

  // Undo binding, then one Undo removes the entire theme paste atomically.
  await button(page, "Undo").click();
  await expect(page.locator('[data-name="Card"]')).toHaveCSS("background-color", "rgb(22, 55, 68)");
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(beforePaste);

  // Redo restores the full pasted theme in one step.
  await button(page, "Redo").click();
  expect(await saved(page)).toEqual(afterPaste);

  // Untrusted clipboard text is rejected without altering the document.
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      'Draftroom theme v1\n{"colorTokens":[{"id":"x","name":"X","value":"red"}]}',
    ),
  );
  await button(page, "Paste theme").click();
  await expect(page.getByRole("status")).toContainText("valid Draftroom theme");
  expect(await saved(page)).toEqual(afterPaste);
});

test("canvas, page, and main menus copy and paste themes and respect viewer mode", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await button(page, "New document").click();

  const canvasBox = await page.getByTestId("canvas").boundingBox();

  if (canvasBox === null) throw new Error("Expected canvas bounds");

  // With no theme yet, Copy theme is disabled in canvas, page, and main menus.
  await page.mouse.click(canvasBox.x + 80, canvasBox.y + 180, { button: "right" });
  await expect(menuItem(page, "Copy theme")).toHaveAttribute("aria-disabled", "true");
  await expect(menuItem(page, "Paste theme")).not.toHaveAttribute("aria-disabled");
  await page.keyboard.press("Escape");

  await button(page, "Switch to Canvas").click({ button: "right" });
  await expect(menuItem(page, "Copy theme")).toHaveAttribute("aria-disabled", "true");
  await expect(menuItem(page, "Paste theme")).not.toHaveAttribute("aria-disabled");
  await page.keyboard.press("Escape");

  // Create a token and copy the theme from the canvas right-click menu.
  await addCard(page);
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Harbor");
  await button(page, "Save token").click();

  await page.mouse.click(canvasBox.x + 80, canvasBox.y + 420, { button: "right" });
  await expect(menuItem(page, "Copy theme")).not.toHaveAttribute("aria-disabled");
  await page.screenshot({ path: info.outputPath("theme-canvas-menu-1484x1066.png") });
  await pick(page, "Copy theme");
  await expect(page.getByRole("status")).toContainText("Copied theme");

  // Paste the copied theme into a new document via the page right-click menu.
  await button(page, "New document").click();
  const emptyBefore = await saved(page);
  await button(page, "Switch to Canvas").click({ button: "right" });
  await page.screenshot({ path: info.outputPath("theme-page-menu-1484x1066.png") });
  await pick(page, "Paste theme");
  await expect(page.getByRole("status")).toContainText("Pasted theme");
  expect((await saved(page)).colorTokens?.map((token) => token.name)).toEqual(["Harbor"]);

  // Undo reverts the theme paste in one step.
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(emptyBefore);

  // Paste again via Main menu > Theme > Paste theme, then copy via Page menu.
  await button(page, "Main menu").click();
  await menuItem(page, "Theme").click();
  await expectItems(page, "Theme", ["Copy theme", "Paste theme"]);
  await page.screenshot({ path: info.outputPath("theme-main-menu-1484x1066.png") });
  await menuItem(page, "Paste theme").click();
  await expect(page.getByRole("status")).toContainText("Pasted theme");
  expect((await saved(page)).colorTokens?.map((token) => token.name)).toEqual(["Harbor"]);

  await button(page, "Switch to Canvas").click({ button: "right" });
  await expect(menuItem(page, "Copy theme")).not.toHaveAttribute("aria-disabled");
  await pick(page, "Copy theme");
  await expect(page.getByRole("status")).toContainText("Copied theme");

  // Viewer mode exposes Copy theme (no Paste theme) in canvas, page, and main menus.
  await page.goto("/?mode=view");
  await expect(page.locator(".viewer-bar")).toBeVisible();
  await button(page, "Switch to Canvas").click({ button: "right" });
  await expectItems(page, "Page menu", ["Copy link", "Copy theme"]);
  await page.keyboard.press("Escape");

  await button(page, "Main menu").click();
  await menuItem(page, "Theme").click();
  await expectItems(page, "Theme", ["Copy theme"]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
});
