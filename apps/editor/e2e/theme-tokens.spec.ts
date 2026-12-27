import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import {
  LayerId,
  newLayer,
  NumberVariableId,
  PageId,
  readDesign,
  type DesignFile,
} from "@draftroom/core";
import { showTab } from "./menu.ts";

const boardHtml =
  '<article layer-name="Card" style="display:flex;flex-direction:column;gap:12px;padding:16px;width:400px;height:260px;background:#f3f4f6;border-radius:10px"><div layer-name="Badge" style="width:120px;height:60px;background:#2563eb;border-radius:6px"></div><p layer-name="Heading" style="font-size:20px;color:#111827">Design tokens</p></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const panel = (page: Page, name: string) => page.getByRole("tabpanel", { name, exact: true });

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

async function openBoard(page: Page) {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "card.html",
    mimeType: "text/html",
    buffer: Buffer.from(boardHtml),
  });
  await expect(page.locator('[data-name="Card"]')).toBeVisible();
}

async function openTokenKind(page: Page, trigger: "create" | "plus", kind: string) {
  await button(page, trigger === "create" ? "Create token" : "Add token").click();
  const menu = page.getByRole("menu", { name: "Token kinds" });
  await expect(menu).toBeVisible();
  await menu.locator('[data-menu-item="' + kind + '"]').click();
}

async function setNumberField(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

async function createToken(
  page: Page,
  trigger: "create" | "plus",
  kind: string,
  name: string,
  fillValue: () => Promise<void>,
) {
  await openTokenKind(page, trigger, kind);
  await field(page, "Token name").fill(name);
  await fillValue();
  await button(page, "Save token").click();
  await expect(field(page, "Token name")).toHaveCount(0);
}

test("creates all 11 token kinds from the menu, binds every bindable kind, follows edits, undoes, and reloads", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await openBoard(page);
  await showTab(page, "Theme");

  // Empty state: "No tokens", Create token, Use starter theme, Search, and + button.
  await expect(page.getByTestId("token-count")).toHaveText("No tokens");
  await expect(button(page, "Create token")).toBeVisible();
  await expect(button(page, "Use starter theme")).toBeVisible();
  await expect(button(page, "Search tokens")).toBeVisible();
  await expect(button(page, "Add token")).toBeVisible();
  await page.screenshot({ path: info.outputPath("theme-panel-empty.png") });

  // Open menu from "Create token" and verify 3 groups and all 11 Tailwind v4 kinds.
  await button(page, "Create token").click();
  const menu = page.getByRole("menu", { name: "Token kinds" });
  await expect(menu).toBeVisible();
  await expect(menu.locator("fieldset")).toHaveCount(3);
  await expect(menu.getByRole("menuitem")).toHaveCount(11);
  await page.screenshot({ path: info.outputPath("theme-panel-menu.png") });

  // 1. Color (--color-*)
  await menu.locator('[data-menu-item="color"]').click();
  await field(page, "Token name").fill("accent");
  await field(page, "Token value color").fill("#1f7a5a");
  await button(page, "Save token").click();

  // 2. Opacity (--opacity-*)
  await createToken(page, "plus", "opacity", "muted", () =>
    setNumberField(page, "Token value", "60"),
  );

  // 3. Radius (--radius-*)
  await createToken(page, "plus", "radius", "card", () =>
    setNumberField(page, "Token value", "16"),
  );

  // 4. Spacing (--spacing-*)
  await createToken(page, "plus", "spacing", "room", () =>
    setNumberField(page, "Token value", "24"),
  );

  // 5. Container (--container-*)
  await createToken(page, "plus", "container", "narrow", () =>
    setNumberField(page, "Token value", "360"),
  );

  // 6. Breakpoint (--breakpoint-*)
  await createToken(page, "plus", "breakpoint", "tablet", () =>
    setNumberField(page, "Token value", "768"),
  );

  // 7. Font family (--font-*) picked using the app's existing FontMenu
  await createToken(page, "plus", "fontFamily", "serif", async () => {
    await button(page, "Font family").click();
    await page.getByRole("combobox", { name: "Search fonts" }).fill("Source Serif");
    await page
      .locator('[role="menuitemradio"][data-family="Source Serif 4 Variable"]')
      .first()
      .click();
  });

  // 8. Font weight (--font-weight-*)
  await createToken(page, "plus", "fontWeight", "strong", () =>
    setNumberField(page, "Token value", "700"),
  );

  // 9. Font size (--text-*)
  await createToken(page, "plus", "fontSize", "headline", () =>
    setNumberField(page, "Token value", "28"),
  );

  // 10. Line height (--leading-*)
  await createToken(page, "plus", "lineHeight", "relaxed", async () => {
    await field(page, "Token value").fill("1.6");
  });

  // 11. Letter spacing (--tracking-*)
  await createToken(page, "plus", "letterSpacing", "wide", async () => {
    await field(page, "Token value").fill("4%");
  });

  await expect(page.getByTestId("token-count")).toHaveText("11 tokens");
  await page.screenshot({ path: info.outputPath("theme-panel-filled-11.png") });

  // Bind every bindable kind in the inspector.
  // Card (Frame): Color, Radius, Spacing (padding + gap), Container (width + minWidth).
  const card = page.locator('[data-name="Card"]');
  await showTab(page, "Design");
  await button(page, "Card").click();
  await field(page, "Fill token").selectOption({ label: "accent" });
  await field(page, "Radius token").selectOption({ label: "card · 16 px" });
  await field(page, "Padding token").selectOption({ label: "room · 24 px" });
  await field(page, "Gap token").selectOption({ label: "room · 24 px" });
  await field(page, "Width token").selectOption({ label: "narrow · 360 px" });
  await field(page, "Min width token").selectOption({ label: "narrow · 360 px" });

  await expect(card).toHaveCSS("background-color", "rgb(31, 122, 90)");
  await expect(card).toHaveCSS("border-radius", "16px");
  await expect(card.locator(":scope > .contents")).toHaveCSS("padding", "24px");
  await expect(card.locator(":scope > .contents")).toHaveCSS("row-gap", "24px");
  await expect(card).toHaveCSS("width", "360px");

  // Inspect CSS verifies Tailwind v4 prefixes on Card.
  await button(page, "Inspect CSS").click();
  const cardCss = await field(page, "Layer CSS").inputValue();
  expect(cardCss).toContain("var(--color-");
  expect(cardCss).toContain("var(--radius-");
  expect(cardCss).toContain("var(--spacing-");
  expect(cardCss).toContain("var(--container-");

  // Badge (Rectangle): Opacity (layer opacity + fill opacity).
  const badge = page.locator('[data-name="Badge"]');
  await button(page, "Badge").click();
  await field(page, "Layer opacity token").selectOption({ label: "muted · 60%" });
  await field(page, "Fill opacity token").selectOption({ label: "muted · 60%" });
  await expect(badge).toHaveCSS("opacity", "0.6");
  const badgeCss = await field(page, "Layer CSS").inputValue();
  expect(badgeCss).toContain("var(--opacity-");

  // Heading (Text): Font family, Font weight, Font size, Line height, Letter spacing.
  const heading = page.locator('[data-name="Heading"] .copy');
  await button(page, "Heading").click();
  await field(page, "Font family token").selectOption({ label: "serif · Source Serif 4" });
  await field(page, "Font weight token").selectOption({ label: "strong · 700" });
  await field(page, "Font size token").selectOption({ label: "headline · 28 px" });
  await field(page, "Line height token").selectOption({ label: "relaxed · 1.6" });
  await field(page, "Letter spacing token").selectOption({ label: "wide · 4%" });

  await expect(heading).toHaveCSS("font-family", /Source Serif 4/);
  await expect(heading).toHaveCSS("font-weight", "700");
  await expect(heading).toHaveCSS("font-size", "28px");
  const headingCss = await field(page, "Layer CSS").inputValue();
  expect(headingCss).toContain("var(--font-");
  expect(headingCss).toContain("var(--font-weight-");
  expect(headingCss).toContain("var(--text-");
  expect(headingCss).toContain("var(--leading-");
  expect(headingCss).toContain("var(--tracking-");

  // Edit tokens in Theme panel and verify bound layers follow in one undo step!
  await showTab(page, "Theme");

  // Color edit + single undo/redo (popover saves when closed)
  await panel(page, "Theme").locator('[data-token-kind="color"].theme-token-row').click();
  await field(page, "Token value color").fill("#c2410c");
  await button(page, "Close token editor").click();
  await expect(card).toHaveCSS("background-color", "rgb(194, 65, 12)");
  await button(page, "Undo").click();
  await expect(card).toHaveCSS("background-color", "rgb(31, 122, 90)");
  await button(page, "Redo").click();
  await expect(card).toHaveCSS("background-color", "rgb(194, 65, 12)");

  // Opacity edit
  await panel(page, "Theme").locator('[data-token-kind="opacity"].theme-token-row').click();
  await setNumberField(page, "Token value", "40");
  await button(page, "Close token editor").click();
  await expect(badge).toHaveCSS("opacity", "0.4");

  // Radius edit
  await panel(page, "Theme").locator('[data-token-kind="radius"].theme-token-row').click();
  await setNumberField(page, "Token value", "28");
  await button(page, "Close token editor").click();
  await expect(card).toHaveCSS("border-radius", "28px");

  // Spacing edit
  await panel(page, "Theme").locator('[data-token-kind="spacing"].theme-token-row').click();
  await setNumberField(page, "Token value", "32");
  await button(page, "Close token editor").click();
  await expect(card.locator(":scope > .contents")).toHaveCSS("padding", "32px");
  await expect(card.locator(":scope > .contents")).toHaveCSS("row-gap", "32px");

  // Container edit
  await panel(page, "Theme").locator('[data-token-kind="container"].theme-token-row').click();
  await setNumberField(page, "Token value", "420");
  await button(page, "Close token editor").click();
  await expect(card).toHaveCSS("width", "420px");

  // Font family, weight, size, line height, letter spacing edits
  await panel(page, "Theme").locator('[data-token-kind="fontFamily"].theme-token-row').click();
  await page
    .getByRole("dialog", { name: "Font family" })
    .getByRole("button", { name: "Font family", exact: true })
    .click();
  await page.getByRole("combobox", { name: "Search fonts" }).fill("JetBrains");
  await page
    .locator('[role="menuitemradio"][data-family="JetBrains Mono Variable"]')
    .first()
    .click();
  await button(page, "Close token editor").click();
  await expect(heading).toHaveCSS("font-family", /JetBrains Mono/);

  await panel(page, "Theme").locator('[data-token-kind="fontWeight"].theme-token-row').click();
  await setNumberField(page, "Token value", "500");
  await button(page, "Close token editor").click();
  await expect(heading).toHaveCSS("font-weight", "500");

  await panel(page, "Theme").locator('[data-token-kind="fontSize"].theme-token-row').click();
  await setNumberField(page, "Token value", "34");
  await button(page, "Close token editor").click();
  await expect(heading).toHaveCSS("font-size", "34px");

  await panel(page, "Theme").locator('[data-token-kind="lineHeight"].theme-token-row').click();
  await field(page, "Token value").fill("1.8");
  await button(page, "Close token editor").click();

  await panel(page, "Theme").locator('[data-token-kind="letterSpacing"].theme-token-row').click();
  await field(page, "Token value").fill("2px");
  await button(page, "Close token editor").click();
  await expect(heading).toHaveCSS("letter-spacing", "2px");

  // Delete in-use opacity token: Badge keeps visible opacity 0.4, undo restores it.
  await panel(page, "Theme").locator('[data-token-kind="opacity"].theme-token-row').click();
  await button(page, "Delete token").click();
  await expect(badge).toHaveCSS("opacity", "0.4");
  await expect(page.getByTestId("token-count")).toHaveText("10 tokens");
  await button(page, "Undo").click();
  await expect(page.getByTestId("token-count")).toHaveText("11 tokens");

  // Reload and verify all 11 tokens and bound layer appearance persist.
  const beforeReload = await saved(page);
  await page.reload();
  await showTab(page, "Theme");
  await expect(page.getByTestId("token-count")).toHaveText("11 tokens");
  expect(await saved(page)).toEqual(beforeReload);
  await expect(card).toHaveCSS("background-color", "rgb(194, 65, 12)");
  await expect(card).toHaveCSS("border-radius", "28px");
  await expect(card).toHaveCSS("width", "420px");
  await expect(badge).toHaveCSS("opacity", "0.4");
  await expect(heading).toHaveCSS("font-size", "34px");
});

test("starter theme fills all 11 kinds without overwriting user tokens, search filters, and legacy number variables can change kind", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await openBoard(page);
  await showTab(page, "Theme");

  // Create custom colliding tokens before running Use starter theme.
  await createToken(page, "create", "color", "blue-500", async () => {
    await field(page, "Token value color").fill("#ff0055");
  });
  await createToken(page, "plus", "radius", "md", () => setNumberField(page, "Token value", "44"));
  await expect(page.getByTestId("token-count")).toHaveText("2 tokens");

  // Apply starter theme via the + menu.
  await button(page, "Add token").click();
  await page.getByRole("menuitem", { name: "Use starter theme" }).click();

  const afterStarter = await saved(page);
  // Existing user tokens were preserved without overwriting.
  expect(afterStarter.colorTokens?.find((t) => t.name === "blue-500")?.value).toBe("#ff0055");
  expect(afterStarter.themeTokens?.find((t) => t.kind === "radius" && t.name === "md")?.value).toBe(
    44,
  );
  expect((afterStarter.colorTokens?.length ?? 0) + (afterStarter.themeTokens?.length ?? 0)).toBe(
    84,
  );

  await page.screenshot({ path: info.outputPath("theme-panel-starter.png") });

  // Search filters across kinds and updates the match badge.
  await button(page, "Search tokens").click();
  await field(page, "Filter tokens").fill("breakpoint");
  await expect(panel(page, "Theme").locator('[data-token-group="breakpoint"]')).toBeVisible();
  await expect(panel(page, "Theme").locator('[data-token-group="color"]')).toHaveCount(0);
  await expect(page.getByTestId("token-count")).toContainText("5 / 84");
  await button(page, "Clear search").click();
  await button(page, "Close search").click();
  await expect(panel(page, "Theme").locator('[data-token-group="color"]')).toBeVisible();

  // Single Undo removes the entire starter theme addition while keeping the 2 user tokens.
  await button(page, "Undo").click();
  await expect(page.getByTestId("token-count")).toHaveText("2 tokens");

  // Open an old v2 file with an untyped number variable bound to padding: no kind guessed, user can convert it.
  const pageId = PageId.make("canvas");
  const frameId = LayerId.make("legacy-card");
  const numId = NumberVariableId.make("legacy-pad");

  const legacyFile: DesignFile = {
    version: 2,
    name: "Legacy Doc",
    activePageId: pageId,
    numberVariables: [{ id: numId, name: "Card pad", value: 20 }],
    pages: [
      {
        id: pageId,
        name: "Canvas",
        layers: [
          {
            ...newLayer(frameId, "Frame", { x: 0, y: 0, width: 320, height: 180 }),
            name: "Legacy Card",
            layout: { direction: "row", gap: 12, padding: 20, align: "start", justify: "start" },
            numberBindings: { padding: numId },
          },
        ],
      },
    ],
  };

  await field(page, "Open file").setInputFiles({
    name: "legacy.draftroom.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(legacyFile)),
  });
  await expect(
    panel(page, "Theme").locator('[data-token-kind="number"].theme-token-row'),
  ).toBeVisible();
  expect((await saved(page)).themeTokens).toBeUndefined();

  // Convert legacy number variable to Spacing in the Theme panel.
  await panel(page, "Theme").locator('[data-token-kind="number"].theme-token-row').click();
  await field(page, "Token kind").selectOption("spacing");
  await button(page, "Close token editor").click();

  await expect(
    panel(page, "Theme").locator('[data-token-kind="number"].theme-token-row'),
  ).toHaveCount(0);
  await expect(
    panel(page, "Theme").locator('[data-token-kind="spacing"].theme-token-row'),
  ).toBeVisible();
  const converted = await saved(page);
  expect(converted.numberVariables).toBeUndefined();
  expect(converted.themeTokens?.[0]).toMatchObject({
    kind: "spacing",
    name: "Card pad",
    value: 20,
  });
  expect(converted.pages[0].layers[0]?.tokenBindings?.padding).toBe(converted.themeTokens?.[0]?.id);
});
