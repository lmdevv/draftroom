import { expect, test, type Page } from "@playwright/test";
import {
  ColorTokenId,
  PageId,
  TypographyTokenId,
  type DesignFile,
  type Typography,
} from "@draftroom/core";
import { enter, openPicker, picker, valueField } from "./color-picker-page.ts";
import { openFiles, showTab } from "./menu.ts";
import {
  button,
  colorNames,
  fewTokens,
  field,
  makeBoardDoc,
  mod,
  openDesign,
  saved,
  tokenAction,
  tokenRow,
  tokenWindow,
  viewport,
  writeClipboard,
} from "./theme-tab-fixture.ts";

test.use({ viewport, permissions: ["clipboard-read", "clipboard-write"] });

async function start(page: Page, tokens: Partial<DesignFile> = fewTokens) {
  await openDesign(page, makeBoardDoc(tokens));
  await showTab(page, "Theme");
}

const notice = (page: Page) => page.getByRole("status");

test("Escape saves like every other close, and closes an open font list first", async ({
  page,
}) => {
  await start(page);
  await tokenRow(page, "alpha").click();
  await field(page, "Token name").fill("omega");
  await page.keyboard.press("Escape");
  await expect(tokenWindow(page)).toHaveCount(0);
  expect(await colorNames(page)).toEqual(["omega", "beta", "gamma"]);
  await button(page, "Undo").click();
  expect(await colorNames(page)).toEqual(["alpha", "beta", "gamma"]);

  await tokenRow(page, "sans").click();
  await field(page, "Token name").fill("body");
  await button(page, "Font family").click();
  await expect(page.locator(".font-menu-popover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".font-menu-popover")).toHaveCount(0);
  await expect(tokenWindow(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tokenWindow(page)).toHaveCount(0);
  await expect(tokenRow(page, "body")).toBeFocused();
});

test("the font list opens in front of the window", async ({ page }) => {
  await start(page);
  await tokenRow(page, "sans").click();
  await button(page, "Font family").click();
  const search = page.getByPlaceholder("Search fonts…");
  await search.click();
  await search.fill("Source Serif");
  await page.locator(".font-menu-popover").getByText("Source Serif 4", { exact: true }).click();
  await expect(tokenWindow(page)).toContainText("Source Serif 4");
});

const alphaValue = async (page: Page) => (await saved(page)).colorTokens?.[0]?.value;

test("the color picker closes before its window, which saves the color once", async ({ page }) => {
  await start(page);
  await tokenRow(page, "alpha").click();
  await openPicker(page, "Token value color");
  await enter(valueField(page), "10B981");
  await expect(tokenWindow(page)).toBeVisible();
  expect(await alphaValue(page)).toBe("#ef4444");
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(button(page, "Token value color")).toBeFocused();

  await openPicker(page, "Token value color");
  await field(page, "Token name").click();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(tokenWindow(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tokenWindow(page)).toHaveCount(0);
  await expect(tokenRow(page, "alpha")).toBeFocused();
  expect(await alphaValue(page)).toBe("#10b981");
  await button(page, "Undo").click();
  expect(await alphaValue(page)).toBe("#ef4444");

  // A click on the canvas closes both, and saves a color that is still being typed.
  await tokenRow(page, "alpha").click();
  await openPicker(page, "Token value color");
  await valueField(page).fill("EE572D");
  await page.mouse.click(900, 900);
  await expect(picker(page)).toHaveCount(0);
  await expect(tokenWindow(page)).toHaveCount(0);
  await expect.poll(() => alphaValue(page)).toBe("#ee572d");
});

test("the color picker of the window samples the canvas", async ({ page }) => {
  await start(page);
  await tokenRow(page, "alpha").click();
  await openPicker(page, "Token value color");
  await button(page, "Sample color").click();
  const dropper = page.getByRole("dialog", { name: "Eyedropper" });
  await expect(dropper).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dropper).toHaveCount(0);
  await expect(picker(page)).toBeVisible();

  await button(page, "Sample color").click();
  await expect(page.locator(".eyedropper .sample-target")).toBeVisible();
  const box = await page.locator('[data-id="pill"]').boundingBox();

  if (box === null) throw new Error("Expected the pill on the canvas");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(dropper).toHaveCount(0);
  await expect(field(page, "Token value hex")).toHaveValue("#3b82f6");
  await button(page, "Close token editor").click();
  expect(await alphaValue(page)).toBe("#3b82f6");
});

test("an edit that cannot be saved keeps the window and its error", async ({ page }) => {
  await start(page);
  await tokenRow(page, "alpha").click();
  await field(page, "Token name").fill("beta");
  await tokenRow(page, "gamma").click();
  await expect(tokenWindow(page).getByRole("alert")).toBeVisible();
  await expect(field(page, "Token name")).toHaveValue("beta");
  await expect(field(page, "Token name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tokenWindow(page).getByRole("alert")).toBeVisible();
  await button(page, "Discard changes").click();
  await expect(tokenWindow(page)).toHaveCount(0);
  expect(await colorNames(page)).toEqual(["alpha", "beta", "gamma"]);

  // Correcting the name saves it.
  await tokenRow(page, "alpha").click();
  await field(page, "Token name").fill("beta");
  await page.keyboard.press("Enter");
  await field(page, "Token name").fill("delta");
  await tokenRow(page, "gamma").click();
  await expect(field(page, "Token name")).toHaveValue("gamma");
  expect(await colorNames(page)).toEqual(["delta", "beta", "gamma"]);
});

test("reload, another file and another page keep a pending edit", async ({ page }) => {
  await start(page);
  await tokenRow(page, "alpha").click();
  await field(page, "Token name").fill("omega");
  await page.reload();
  expect(await colorNames(page)).toEqual(["omega", "beta", "gamma"]);

  await showTab(page, "Theme");
  await tokenRow(page, "omega").click();
  await field(page, "Token name").fill("psi");
  // The file picker opens without a click on the page.
  await field(page, "Open file").setInputFiles({
    name: "other.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(makeBoardDoc({ name: "Other" }))),
  });
  await expect(page.getByTestId("token-count")).toHaveText("No tokens");
  await expect(tokenWindow(page)).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(tokenRow(page, "psi")).toBeVisible();
});

test("another page keeps a pending edit", async ({ page }) => {
  const doc = makeBoardDoc(fewTokens);

  await openDesign(page, {
    ...doc,
    pages: [doc.pages[0], { id: PageId.make("second"), name: "Second", layers: [] }],
  });
  await showTab(page, "Theme");
  await tokenRow(page, "alpha").click();
  await field(page, "Token name").fill("omega");
  await tokenWindow(page).getByTestId("token-popover-swatch").click();
  await page.keyboard.press("PageDown");
  await expect.poll(async () => (await saved(page)).activePageId).toBe("second");
  await button(page, "Close token editor").click();
  expect(await colorNames(page)).toEqual(["omega", "beta", "gamma"]);
});

for (const [place, key] of [
  ["the Design tab opens", "Alt+1"],
  ["the interface hides", "."],
  ["My files opens", mod + "+Shift+KeyD"],
] as const)
  test("the window saves and closes when " + place, async ({ page }) => {
    await start(page);
    await tokenRow(page, "alpha").click();
    await field(page, "Token name").fill("omega");
    await tokenWindow(page).getByTestId("token-popover-swatch").click();
    await page.keyboard.press(key);
    await expect(tokenWindow(page)).toHaveCount(0);
    expect(await colorNames(page)).toEqual(["omega", "beta", "gamma"]);
  });

test("an edit that cannot be saved says so when its panel goes", async ({ page }) => {
  await start(page);
  await tokenRow(page, "alpha").click();
  await field(page, "Token name").fill("beta");
  await tokenWindow(page).getByTestId("token-popover-swatch").click();
  await page.keyboard.press("Alt+1");
  await expect(tokenWindow(page)).toHaveCount(0);
  await expect(notice(page)).toContainText("“beta” was not saved.");
  expect(await colorNames(page)).toEqual(["alpha", "beta", "gamma"]);
});

for (const [way, close] of [
  ["Escape", (page: Page) => page.keyboard.press("Escape")],
  ["Enter", (page: Page) => page.keyboard.press("Enter")],
  ["the close button", (page: Page) => button(page, "Close token editor").click()],
  ["a click outside", (page: Page) => page.mouse.click(900, 700)],
  ["Duplicate", (page: Page) => button(page, "Duplicate token").click()],
  ["Delete", (page: Page) => button(page, "Delete token").click()],
] as const)
  test("the window of a deleted token closes with " + way, async ({ page }) => {
    await start(page, {});
    await button(page, "Create token").click();
    await page.getByRole("menuitem", { name: /^Color/ }).click();
    await field(page, "Token name").fill("alpha");
    await page.keyboard.press("Enter");
    await tokenRow(page, "alpha").click();
    await field(page, "Token name").fill("omega");
    // Undo takes the token away under the open window, as another person can.
    await tokenWindow(page).getByTestId("token-popover-swatch").click();
    await page.keyboard.press(mod + "+z");
    await expect(page.getByTestId("token-count")).toHaveText("No tokens");
    await field(page, "Token name").focus();
    await close(page);
    await expect(tokenWindow(page)).toHaveCount(0);
  });

test("cut and paste brings a type style back whole, and pasting over says what it skipped", async ({
  page,
}) => {
  const alpha = fewTokens.colorTokens[0];

  const typography: Typography = {
    family: "Source Serif 4 Variable",
    weight: 700,
    italic: true,
    lineHeight: "auto",
    letterSpacing: "0%",
    align: "center",
    transform: "uppercase",
    decoration: "none",
    overflow: "visible",
    lines: 3,
  };

  await start(page, {
    colorTokens: [
      alpha,
      { ...alpha, id: ColorTokenId.make("link"), name: "link", alias: alpha.id },
    ],
    typographyTokens: [
      {
        id: TypographyTokenId.make("h"),
        name: "Heading One",
        value: { fontSize: 20, typography },
      },
    ],
  });
  await tokenAction(page, "Heading One", "Cut");
  await expect(page.getByTestId("token-count")).toHaveText("2 tokens");
  await tokenAction(page, "alpha", "Paste");
  await expect(page.getByTestId("token-count")).toHaveText("3 tokens");
  const [style] = (await saved(page)).typographyTokens ?? [];
  expect(style?.name).toBe("Heading One");
  expect(style?.value).toEqual({ fontSize: 20, typography });

  const before = await saved(page);
  await writeClipboard(page, "--color-x: #00ff00");
  await tokenAction(page, "link", "Paste over");
  await expect(notice(page)).toHaveText("Nothing changed · 1 skipped: 1 linked to another token");
  expect(await saved(page)).toEqual(before);
  await tokenAction(page, "link", "Select all");
  await tokenAction(page, "link", "Paste over");
  await expect(notice(page)).toHaveText(
    "Updated 1 token · 2 skipped: 1 linked to another token, 1 of another type",
  );
});

test("ordinary text that starts with dashes becomes a text layer", async ({ page }) => {
  await start(page);
  const text = "--verbose: prints more output";
  await writeClipboard(page, text);
  await page.locator("main").click({ position: { x: 700, y: 600 } });
  await page.keyboard.press(mod + "+v");
  await expect(page.getByTestId("canvas").getByText(text)).toBeVisible();
  await expect(page.getByTestId("token-count")).toHaveText("5 tokens");
});

test("opening My files saves a pending edit", async ({ page }) => {
  await start(page, { colorTokens: [{ id: ColorTokenId.make("a"), name: "a", value: "#111111" }] });
  await tokenRow(page, "a").click();
  await field(page, "Token name").fill("edited");
  await openFiles(page);
  expect(await colorNames(page)).toEqual(["edited"]);
});

test("Enter in the window saves an edit and never drops a new token that was started", async ({
  page,
}) => {
  await start(page);
  const head = tokenWindow(page).locator(".theme-popover-head");
  const leaveField = () => field(page, "Token name").evaluate((element) => element.blur());

  await tokenRow(page, "alpha").click();
  await field(page, "Token name").fill("omega");
  const box = await head.boundingBox();

  if (box === null) throw new Error("Missing title");
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + box.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  await expect(field(page, "Token name")).toBeFocused();
  await leaveField();
  await page.keyboard.press("Enter");
  await expect(tokenWindow(page)).toHaveCount(0);
  expect(await colorNames(page)).toEqual(["omega", "beta", "gamma"]);

  await button(page, "Add token").click();
  await page.getByRole("menuitem", { name: "Color", exact: true }).click();
  await enter(field(page, "Token value hex"), "#123456");
  await leaveField();
  await page.keyboard.press("Enter");
  await expect(tokenWindow(page).getByRole("alert")).toContainText("Enter a token name");
  await expect(field(page, "Token value hex")).toHaveValue("#123456");
});
