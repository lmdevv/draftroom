import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import {
  ColorTokenId,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  ThemeTokenId,
  type ColorToken,
  type DesignFile,
  type ThemeToken,
} from "@draftroom/core";
import { showTab } from "./menu.ts";

const viewport = { width: 1484, height: 1066 };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const themePanel = (page: Page) => page.getByRole("tabpanel", { name: "Theme", exact: true });

const tokenRow = (page: Page, name: string) =>
  themePanel(page).locator(".theme-token-row", {
    has: page.locator(".theme-token-name", { hasText: new RegExp("^" + name + "$") }),
  });

const mod = process.platform === "darwin" ? "Meta" : "Control";

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

async function openDesign(page: Page, design: DesignFile) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "theme-tab.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await expect(page.locator('[data-id="board"]')).toBeVisible();
}

function makeBoardDoc(extra: Partial<DesignFile> = {}): DesignFile {
  const canvas = PageId.make("canvas");
  const board = LayerId.make("board");
  const pill = LayerId.make("pill");

  return {
    version: 2,
    name: "Theme Tab",
    activePageId: canvas,
    pages: [
      {
        id: canvas,
        name: "Canvas",
        layers: [
          {
            ...newLayer(board, "Frame", { x: 80, y: 80, width: 420, height: 240 }),
            name: "Board",
            fill: "#f8fafc",
            radius: 12,
          },
          {
            ...newLayer(pill, "Rectangle", { x: 24, y: 24, width: 140, height: 56 }, board),
            name: "Pill",
            fill: "#3b82f6",
            radius: 8,
          },
        ],
      },
    ],
    ...extra,
  };
}

test("empty state, 84-token starter theme, search, foldable groups, popover save-on-close, and context menu at 1484x1066", async ({
  page,
}, info) => {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await button(page, "New document").click();
  await showTab(page, "Theme");

  // 1. Empty state screenshot
  await expect(page.getByTestId("token-count")).toHaveText("No tokens");
  await expect(themePanel(page).getByRole("heading", { name: "Theme tokens" })).toBeVisible();
  await expect(
    themePanel(page).getByText("Create tokens to get started, or explore the starter theme."),
  ).toBeVisible();
  await expect(button(page, "Create token")).toBeVisible();
  await expect(button(page, "Use starter theme")).toBeVisible();
  await page.screenshot({ path: info.outputPath("theme-tab-empty.png") });

  // 2. Starter theme (84 tokens) screenshot
  await button(page, "Use starter theme").click();
  await expect(page.getByTestId("token-count")).toHaveText("84 tokens");

  // Verify 28px row height and that colors show no value on the right
  const firstColorRow = themePanel(page)
    .locator('[data-token-kind="color"].theme-token-row')
    .first();

  await expect(firstColorRow).toBeVisible();
  const rowBox = await firstColorRow.boundingBox();
  expect(rowBox?.height).toBe(28);
  await expect(firstColorRow.locator(".theme-token-value")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("theme-tab-starter.png") });

  // Folding and unfolding the Color group
  const colorGroup = themePanel(page).locator('[data-token-group="color"]');
  await expect(colorGroup).toHaveAttribute("aria-expanded", "true");
  await colorGroup.click();
  await expect(colorGroup).toHaveAttribute("aria-expanded", "false");
  await expect(themePanel(page).locator('[data-token-kind="color"].theme-token-row')).toHaveCount(
    0,
  );
  await colorGroup.click();
  await expect(colorGroup).toHaveAttribute("aria-expanded", "true");

  // 3. Search screenshot (magnifier turns row into search field, "No matches found" when empty)
  await button(page, "Search tokens").click();
  await field(page, "Filter tokens").fill("blue");
  await expect(page.getByTestId("token-count")).toHaveText("11 / 84");
  await page.screenshot({ path: info.outputPath("theme-tab-search.png") });

  await field(page, "Filter tokens").fill("not-a-real-token-xyz");
  await expect(themePanel(page).getByText("No matches found")).toBeVisible();
  await themePanel(page)
    .locator(".theme-tokens-search-inline")
    .getByRole("button", { name: "Clear search" })
    .click();
  await button(page, "Close search").click();
  await expect(page.getByTestId("token-count")).toHaveText("84 tokens");

  // 4. Small editing window next to row screenshot + save-on-close + zero history when unchanged
  const beforeUnchanged = await saved(page);

  const blue500 = themePanel(page)
    .locator('[data-token-kind="color"].theme-token-row')
    .filter({ hasText: "blue-500" });

  await blue500.click();
  const dialog = page.getByRole("dialog", { name: "Color" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("token-popover-swatch")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Duplicate token" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Delete token" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("theme-tab-popover.png") });

  // Closing without changes adds NOTHING to undo history (Undo would revert starter theme, not a no-op edit)
  await button(page, "Close token editor").click();
  await expect(dialog).toHaveCount(0);
  expect(await saved(page)).toEqual(beforeUnchanged);

  // Edit name & close by clicking outside -> saves in 1 history entry
  await blue500.click();
  await field(page, "Token name").fill("brand-blue");
  await page.mouse.click(900, 500);
  await expect(dialog).toHaveCount(0);
  expect((await saved(page)).colorTokens?.some((t) => t.name === "brand-blue")).toBe(true);
  await button(page, "Undo").click();
  expect((await saved(page)).colorTokens?.some((t) => t.name === "blue-500")).toBe(true);

  // Duplicate button inside editing window header works in 1 undo step
  await blue500.click();
  await button(page, "Duplicate token").click();
  await expect(page.getByTestId("token-count")).toHaveText("85 tokens");
  await button(page, "Undo").click();
  await expect(page.getByTestId("token-count")).toHaveText("84 tokens");

  // 5. Right-click context menu screenshot
  await blue500.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Token actions" });
  await expect(menu).toBeVisible();

  await Promise.all(
    [
      "Cut",
      "Copy",
      "Paste",
      "Paste over",
      "Duplicate",
      "Select all",
      "Move up",
      "Move down",
      "Move first",
      "Move last",
      "Delete",
    ].map((label) =>
      expect(menu.getByRole("menuitem", { name: label, exact: true })).toBeVisible(),
    ),
  );

  await page.screenshot({ path: info.outputPath("theme-tab-context-menu.png") });
  await page.keyboard.press("Escape");
});

test("multi-select, keyboard shortcuts and reorder stay isolated from canvas selection and persist on reload", async ({
  page,
}) => {
  await page.setViewportSize(viewport);

  const doc = makeBoardDoc({
    colorTokens: [
      { id: ColorTokenId.make("c1"), name: "alpha", value: "#ef4444" },
      { id: ColorTokenId.make("c2"), name: "beta", value: "#22c55e" },
      { id: ColorTokenId.make("c3"), name: "gamma", value: "#3b82f6" },
    ],
    themeTokens: [
      { id: ThemeTokenId.make("r1"), kind: "radius", name: "sm", value: 4 },
      { id: ThemeTokenId.make("r2"), kind: "radius", name: "lg", value: 16 },
    ],
  });

  await openDesign(page, doc);

  // Select Pill on canvas so any leaked Delete/Arrow/Bracket shortcut would alter it!
  await page.locator('[data-id="pill"]').click();
  const pillBefore = (await saved(page)).pages[0].layers.find((l) => l.name === "Pill");

  await showTab(page, "Theme");
  const rows = themePanel(page).locator(".theme-token-row");
  await expect(rows).toHaveCount(5);

  // Focus first row and navigate with ArrowDown without opening popover or nudging Pill
  await rows.nth(0).focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.nth(1)).toHaveAttribute("aria-pressed", "true");

  // Move beta up with Mod+[ -> order becomes [beta, alpha, gamma]
  await page.keyboard.press(mod + "+[");
  expect((await saved(page)).colorTokens?.map((t) => t.name)).toEqual(["beta", "alpha", "gamma"]);

  // Move beta last with ] -> order becomes [alpha, gamma, beta]
  await page.keyboard.press("]");
  expect((await saved(page)).colorTokens?.map((t) => t.name)).toEqual(["alpha", "gamma", "beta"]);

  // Move beta first with [ -> order becomes [beta, alpha, gamma]
  await page.keyboard.press("[");
  expect((await saved(page)).colorTokens?.map((t) => t.name)).toEqual(["beta", "alpha", "gamma"]);

  // Move beta down with Mod+] -> order becomes [alpha, beta, gamma]
  await page.keyboard.press(mod + "+]");
  expect((await saved(page)).colorTokens?.map((t) => t.name)).toEqual(["alpha", "beta", "gamma"]);

  // Shift+click selects contiguous range across rows, Mod+click toggles one row
  await rows.nth(0).click({ modifiers: ["Shift"] });
  await expect(rows.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(rows.nth(1)).toHaveAttribute("aria-pressed", "true");
  await rows.nth(2).click({ modifiers: [mod] });
  await expect(rows.nth(2)).toHaveAttribute("aria-pressed", "true");

  // Duplicate 3 selected colors in 1 undo step with Mod+D
  await page.keyboard.press(mod + "+d");
  await expect(page.getByTestId("token-count")).toHaveText("8 tokens");
  await button(page, "Undo").click();
  await expect(page.getByTestId("token-count")).toHaveText("5 tokens");

  // Delete focused row with Backspace -> deletes token, NOT Pill on canvas!
  await rows.nth(0).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("token-count")).toHaveText("4 tokens");
  const afterAll = await saved(page);
  expect(afterAll.pages[0].layers.find((l) => l.name === "Pill")).toEqual(pillBefore);

  // Reload confirms order and deletion survived persistence
  await page.reload();
  await showTab(page, "Theme");
  await expect(page.getByTestId("token-count")).toHaveText("4 tokens");
  expect((await saved(page)).colorTokens?.map((t) => t.name)).toEqual(["alpha", "gamma"]);

  // Command+A while searching selects only the matched rows
  await button(page, "Search tokens").click();
  await field(page, "Filter tokens").fill("radius");
  await themePanel(page).locator(".theme-token-row").first().focus();
  await page.keyboard.press(mod + "+a");
  await expect(themePanel(page).locator('.theme-token-row[aria-pressed="true"]')).toHaveCount(2);
});

test("copy, cut, paste into tab and onto canvas, paste over, hostile refusal, and plain text preservation", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize(viewport);

  const c1 = ColorTokenId.make("c1");
  const r1 = ThemeTokenId.make("r1");

  const baseDoc = makeBoardDoc({
    colorTokens: [
      { id: c1, name: "blue-500", value: "#3b82f6" },
      { id: ColorTokenId.make("c2"), name: "gray-500", value: "#6b7280" },
    ],
    themeTokens: [{ id: r1, kind: "radius", name: "md", value: 8 }],
  });

  // Bind Pill to c1 and r1 so Paste over proves layer propagation
  const [boardLayer, pillLayer] = baseDoc.pages[0].layers;

  const doc: DesignFile = {
    ...baseDoc,
    pages: [
      {
        ...baseDoc.pages[0],
        layers: [
          ...(boardLayer === undefined ? [] : [boardLayer]),
          ...(pillLayer === undefined
            ? []
            : [{ ...pillLayer, fillToken: c1, tokenBindings: { radius: r1 } }]),
        ],
      },
    ],
  };

  await openDesign(page, doc);
  await showTab(page, "Theme");

  // Select all tokens and Copy via context menu -> clipboard has Tailwind CSS 4 variables
  await tokenRow(page, "blue-500").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Select all" }).click();
  await tokenRow(page, "blue-500").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy" }).click();

  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("--color-blue-500: #3b82f6;");
  expect(copied).toContain("--color-gray-500: #6b7280;");
  expect(copied).toContain("--radius-md: 8px;");

  // Open a fresh file and paste directly onto the canvas -> adds all 3 tokens in 1 undo step
  await button(page, "New document").click();
  await showTab(page, "Theme");
  await expect(page.getByTestId("token-count")).toHaveText("No tokens");
  await page.locator("main").click({ position: { x: 400, y: 300 } });
  await page.keyboard.press(mod + "+v");
  await expect(page.getByTestId("token-count")).toHaveText("3 tokens");

  // Paste again -> colliding names get unique names
  await page.keyboard.press(mod + "+v");
  await expect(page.getByTestId("token-count")).toHaveText("6 tokens");
  expect((await saved(page)).colorTokens?.map((t) => t.name)).toContain("blue-500 2");

  // Single undo removes the second paste atomically
  await button(page, "Undo").click();
  await expect(page.getByTestId("token-count")).toHaveText("3 tokens");

  // Paste @theme block -> adds tokens
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      "@theme {\n  --spacing-card: 24px;\n  --breakpoint-wide: 1200px;\n}",
    ),
  );
  await tokenRow(page, "blue-500").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Paste", exact: true }).click();
  await expect(page.getByTestId("token-count")).toHaveText("5 tokens");

  // Paste over on bound doc replaces values where type matches and updates canvas Pill
  await openDesign(page, doc);
  await showTab(page, "Theme");
  await page.evaluate(() =>
    navigator.clipboard.writeText("--color-next: #16a34a;\n--radius-next: 20px;"),
  );
  await tokenRow(page, "blue-500").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Select all" }).click();
  await tokenRow(page, "blue-500").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Paste over" }).click();

  await expect(page.locator('[data-id="pill"]')).toHaveCSS("background-color", "rgb(22, 163, 74)");
  await expect(page.locator('[data-id="pill"]')).toHaveCSS("border-radius", "20px");

  // Cut removes all 3 currently selected tokens and copies them to clipboard in 1 undo step
  await tokenRow(page, "gray-500").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Cut", exact: true }).click();
  await expect(page.getByTestId("token-count")).toHaveText("No tokens");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("--color-gray-500:");
  await button(page, "Undo").click();
  await expect(page.getByTestId("token-count")).toHaveText("3 tokens");

  // Hostile inputs (url(), script, unknown type) are refused with a visible notice
  const beforeHostile = await saved(page);

  async function expectHostileRefused(payload: string) {
    await page.evaluate((text) => navigator.clipboard.writeText(text), payload);
    await tokenRow(page, "blue-500").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Paste", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Refused pasted tokens");
    expect(await saved(page)).toEqual(beforeHostile);
  }

  await expectHostileRefused("--color-evil: url(https://evil.test/x.png);");
  await expectHostileRefused(":root { --color-a: #fff; } <script>alert(1)</script>");
  await expectHostileRefused("--unknown-foo: 12px;");

  // Plain text that only mentions a CSS variable still pastes onto the canvas as a text layer
  await page.evaluate(() =>
    navigator.clipboard.writeText("Use --color-blue-500 for primary buttons"),
  );
  await page.locator("main").click({ position: { x: 400, y: 300 } });
  await page.keyboard.press(mod + "+v");
  await expect(
    page.getByTestId("canvas").getByText("Use --color-blue-500 for primary buttons"),
  ).toBeVisible();
});

test("view-only role allows browsing, searching and copying tokens but blocks all edits", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize(viewport);

  const doc = makeBoardDoc({
    colorTokens: [
      { id: ColorTokenId.make("c1"), name: "blue-500", value: "#3b82f6" },
      { id: ColorTokenId.make("c2"), name: "gray-500", value: "#6b7280" },
    ],
    themeTokens: [{ id: ThemeTokenId.make("r1"), kind: "radius", name: "md", value: 8 }],
  });

  // Save document into localStorage first, then reopen in view-only mode
  await openDesign(page, doc);
  const before = await saved(page);

  await page.goto("/?mode=view");
  await expect(page.locator(".viewer-bar")).toBeVisible();
  await showTab(page, "Theme");

  await expect(page.getByTestId("token-count")).toHaveText("3 tokens");
  await expect(button(page, "Add token")).toHaveCount(0);

  // Search works in view-only mode
  await button(page, "Search tokens").click();
  await field(page, "Filter tokens").fill("blue");
  await expect(page.getByTestId("token-count")).toHaveText("1 / 3");
  await button(page, "Clear search").click();
  await button(page, "Close search").click();

  // Clicking a row selects it without opening the editing window
  await tokenRow(page, "blue-500").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Copy works via context menu; mutating actions are disabled
  await tokenRow(page, "blue-500").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Token actions" });
  await expect(menu.getByRole("menuitem", { name: "Cut" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(menu.getByRole("menuitem", { name: "Delete" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await menu.getByRole("menuitem", { name: "Copy" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "--color-blue-500: #3b82f6;",
  );

  // Mutating keyboard shortcuts do nothing
  await tokenRow(page, "blue-500").focus();
  await page.keyboard.press("Backspace");
  await page.keyboard.press(mod + "+d");
  await page.keyboard.press("]");
  await expect(page.getByTestId("token-count")).toHaveText("3 tokens");
  expect(await saved(page)).toEqual(before);
});

test("1,000 tokens scroll and search smoothly via virtualization", async ({ page }) => {
  await page.setViewportSize(viewport);

  const colors: ColorToken[] = [];
  const typed: ThemeToken[] = [];

  for (let i = 0; i < 500; i += 1) {
    colors.push({
      id: ColorTokenId.make("c-" + String(i)),
      name: "swatch-" + String(i),
      value: "#" + i.toString(16).padStart(6, "0"),
    });
  }

  for (let i = 0; i < 500; i += 1) {
    typed.push({
      id: ThemeTokenId.make("s-" + String(i)),
      kind: "spacing",
      name: "space-" + String(i),
      value: i * 2,
    });
  }

  await openDesign(page, makeBoardDoc({ colorTokens: colors, themeTokens: typed }));
  await showTab(page, "Theme");

  await expect(page.getByTestId("token-count")).toHaveText("1000 tokens");

  // Virtualization keeps mounted DOM rows small even with 1,000 tokens
  const mountedCount = await themePanel(page).locator(".theme-token-row").count();
  expect(mountedCount).toBeGreaterThan(5);
  expect(mountedCount).toBeLessThan(80);

  // Scroll to bottom and verify last token renders
  const scrollBox = themePanel(page).locator(".theme-token-scroll");
  await scrollBox.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(tokenRow(page, "space-499")).toBeVisible();

  // Search filters immediately
  await button(page, "Search tokens").click();
  await field(page, "Filter tokens").fill("space-499");
  await expect(page.getByTestId("token-count")).toHaveText("1 / 1000");
  await expect(tokenRow(page, "space-499")).toBeVisible();
});
