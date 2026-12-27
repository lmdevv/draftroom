import { expect, test, type Page } from "@playwright/test";
import { ColorTokenId, type DesignFile } from "@draftroom/core";
import { inOrder } from "./mcp-client.ts";
import { showTab } from "./menu.ts";
import {
  button,
  colorNames,
  fewTokens,
  field,
  makeBoardDoc,
  mod,
  openDesign,
  saved,
  themePanel,
  tokenAction,
  tokenRow,
  tokenWindow,
  viewport,
} from "./theme-tab-fixture.ts";

test.use({ viewport, permissions: ["clipboard-read", "clipboard-write"] });

/** Open a file with a selected canvas layer, which every leaked key would change. */
async function start(page: Page, tokens: Partial<DesignFile> = fewTokens) {
  await openDesign(page, makeBoardDoc(tokens));
  await page.locator('[data-id="pill"]').click();
  await showTab(page, "Theme");
}

/** Keys that edit the selected layer when they reach the canvas. */
const layerKeys = [
  "ArrowLeft",
  "ArrowRight",
  "Shift+ArrowRight",
  mod + "+ArrowRight",
  "5",
  mod + "+g",
  "Alt+Shift+Period",
  "Shift+KeyA",
  mod + "+Shift+BracketRight",
  mod + "+x",
  "Backspace",
  "Backspace",
  "Delete",
  mod + "+Backspace",
];

/** Press all of them. Tokens may go, the canvas stays. */
async function expectCanvasSafe(page: Page) {
  const { pages } = await saved(page);

  await inOrder(layerKeys, async (key) => {
    await page.keyboard.press(key);
    expect((await saved(page)).pages, key).toEqual(pages);
  });
}

test.describe("keys after token work never reach the selected layer", () => {
  test("on a row", async ({ page }) => {
    await start(page);
    await tokenRow(page, "alpha").focus();
    await expectCanvasSafe(page);
  });

  test("on a heading", async ({ page }) => {
    await start(page);
    await themePanel(page).locator('[data-token-group="color"]').click();
    await expectCanvasSafe(page);
    expect(await colorNames(page)).toEqual(["alpha", "beta", "gamma"]);
  });

  for (const [close, act] of [
    ["Enter", (page: Page) => page.keyboard.press("Enter")],
    ["Escape", (page: Page) => page.keyboard.press("Escape")],
    ["the close button", (page: Page) => button(page, "Close token editor").click()],
  ] as const)
    test("after closing the window with " + close, async ({ page }) => {
      await start(page);
      await tokenRow(page, "alpha").click();
      await field(page, "Token name").fill("omega");
      await act(page);
      await expect(tokenWindow(page)).toHaveCount(0);
      await expect(tokenRow(page, "omega")).toBeFocused();
      expect(await colorNames(page)).toEqual(["omega", "beta", "gamma"]);
      await expectCanvasSafe(page);
    });

  test("inside the window", async ({ page }) => {
    await start(page);
    await tokenRow(page, "alpha").click();
    await tokenWindow(page).getByTestId("token-popover-swatch").click();
    await expectCanvasSafe(page);
    await button(page, "Duplicate token").focus();
    await expectCanvasSafe(page);
    expect(await colorNames(page)).toEqual(["alpha", "beta", "gamma"]);
  });

  test("after Delete in the window", async ({ page }) => {
    await start(page);
    await tokenRow(page, "alpha").click();
    await button(page, "Delete token").click();
    await expect(tokenRow(page, "beta")).toBeFocused();
    await expectCanvasSafe(page);
  });

  test("after the last token is gone", async ({ page }) => {
    await start(page, { colorTokens: fewTokens.colorTokens.slice(0, 1) });
    await tokenRow(page, "alpha").focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Backspace");
    await expect(page.getByTestId("token-count")).toHaveText("No tokens");
    await expectCanvasSafe(page);
  });

  test("after Cut in the right-click menu", async ({ page }) => {
    await start(page);
    await tokenAction(page, "alpha", "Cut");
    await expect(page.getByTestId("token-count")).toHaveText("4 tokens");
    await expect(tokenRow(page, "beta")).toBeFocused();
    await expectCanvasSafe(page);
  });

  test("after the starter theme and after clearing a search", async ({ page }) => {
    await start(page, {});
    await button(page, "Use starter theme").click();
    await expect(page.getByTestId("token-count")).toHaveText("84 tokens");
    await expectCanvasSafe(page);
    await button(page, "Search tokens").click();
    await page.keyboard.press("Escape");
    await expectCanvasSafe(page);
  });

  test("on a row that moved or scrolled out of view", async ({ page }) => {
    const colorTokens = Array.from({ length: 100 }, (_, i) => ({
      id: ColorTokenId.make("k" + String(i)),
      name: "k" + String(i),
      value: "#112233",
    }));

    await start(page, { colorTokens });
    await tokenRow(page, "k0").focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("]");
    await expect.poll(async () => (await colorNames(page)).at(-1)).toBe("k1");
    // The row takes the view along to its new place.
    await expect(tokenRow(page, "k1")).toBeFocused();
    await expect(tokenRow(page, "k1")).toBeInViewport();
    await expect(tokenRow(page, "k0")).toHaveCount(0);

    await themePanel(page).locator(".theme-token-scroll").hover();
    await page.mouse.wheel(0, -4000);
    await expect(tokenRow(page, "k0")).toBeInViewport();
    await expect(tokenRow(page, "k1")).toBeFocused();
    await expect(tokenRow(page, "k1")).not.toBeInViewport();
    await expectCanvasSafe(page);
  });
});

test("the canvas gets its keys back after a click on it", async ({ page }) => {
  await start(page);
  await tokenRow(page, "alpha").focus();
  await page.locator('[data-id="pill"]').click();
  await page.keyboard.press("Backspace");
  await expect(page.locator('[data-id="pill"]')).toHaveCount(0);
  expect(await colorNames(page)).toEqual(["alpha", "beta", "gamma"]);
});

test("view commands and undo still work from the list", async ({ page }) => {
  await start(page);
  await tokenRow(page, "alpha").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Backspace");
  expect(await colorNames(page)).toEqual(["alpha", "gamma"]);
  await page.keyboard.press(mod + "+z");
  expect(await colorNames(page)).toEqual(["alpha", "beta", "gamma"]);
  await page.keyboard.press("Alt+1");
  await expect(page.getByRole("tab", { name: "Design", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("the keyboard opens the window, folds a heading and runs the window's buttons", async ({
  page,
}) => {
  await start(page);
  const heading = themePanel(page).locator('[data-token-group="color"]');
  await heading.focus();
  await page.keyboard.press("Enter");
  await expect(heading).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Space");
  await expect(heading).toHaveAttribute("aria-expanded", "true");

  // From the heading into the list, then into the window.
  await page.keyboard.press("ArrowDown");
  await tokenRow(page, "alpha").focus();
  await page.keyboard.press("Enter");
  await expect(field(page, "Token name")).toBeFocused();
  await page.keyboard.type("omega");
  await page.keyboard.press("Enter");
  await expect(tokenRow(page, "omega")).toBeFocused();

  await page.keyboard.press("Enter");
  await button(page, "Duplicate token").focus();
  await page.keyboard.press("Enter");
  await expect(tokenWindow(page)).toHaveCount(0);
  await expect(tokenRow(page, "omega 2")).toBeFocused();
  expect(await colorNames(page)).toContain("omega 2");
});
