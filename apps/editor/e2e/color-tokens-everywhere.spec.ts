import { expect, test, type Download, type Page } from "@playwright/test";
import { Effect } from "effect";
import {
  ColorTokenId,
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  ThemeModeId,
  typographyOf,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { showTab } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const canvasLayer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

const brandId = ColorTokenId.make("brand");

const accentId = ColorTokenId.make("accent");

const darkId = ThemeModeId.make("dark");

const textBase = newLayer(LayerId.make("headline"), "Text", {
  x: 420,
  y: 40,
  width: 260,
  height: 70,
});

const fixture: DesignFile = {
  ...fromSheet({
    version: 1,
    name: "TokensEverywhere",
    layers: [
      {
        ...newLayer(LayerId.make("card"), "Frame", { x: 40, y: 40, width: 320, height: 220 }),
        name: "Card",
        fill: "#f8fafc",
        fillStack: {
          above: [{ fill: "#38bdf8", fillEnabled: true, fillOpacity: 0.5 }],
          below: [],
        },
        border: { width: 3, color: "#0ea5e9", style: "solid" },
        outline: { width: 2, offset: 4, color: "#6366f1", style: "solid" },
        shadows: [
          {
            inset: false,
            visible: true,
            x: 0,
            y: 6,
            blur: 14,
            spread: 0,
            color: "#0f172a",
            opacity: 0.4,
          },
        ],
      },
      {
        ...newLayer(LayerId.make("chip"), "Rectangle", {
          x: 24,
          y: 24,
          width: 110,
          height: 60,
        }),
        parent: LayerId.make("card"),
        name: "Chip",
        fill: "#10b981",
      },
      {
        ...newLayer(LayerId.make("grad"), "Rectangle", { x: 40, y: 300, width: 220, height: 100 }),
        name: "Gradient",
        fill: {
          kind: "linear",
          angle: 90,
          stops: [
            { position: 0, color: "#f97316", opacity: 1 },
            { position: 1, color: "#ec4899", opacity: 1 },
          ],
        },
      },
      {
        ...textBase,
        name: "Headline",
        text: "Hello tokens",
        fontSize: 32,
        fill: "#1e293b",
        textStroke: { width: 1, color: "#334155", opacity: 1 },
        typography: {
          ...typographyOf(textBase),
          decoration: "underline",
          underline: { color: "#0284c7", thickness: 2, style: "solid" },
        },
      },
    ] satisfies readonly Layer[],
  }),
  themeModes: [{ id: darkId, name: "Dark" }],
  colorTokens: [
    {
      id: brandId,
      name: "Brand Blue",
      value: "#2563eb",
      overrides: [{ modeId: darkId, value: "#60a5fa" }],
    },
    {
      id: accentId,
      name: "Signal Coral",
      value: "#e11d48",
      overrides: [{ modeId: darkId, value: "#fb7185" }],
    },
  ],
};

async function readDownload(download: Download, savePath?: string): Promise<string> {
  if (savePath !== undefined) await download.saveAs(savePath);
  const stream = await download.createReadStream();

  return new Promise<string>((resolve, reject) => {
    const chunks: string[] = [];
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => chunks.push(chunk));
    stream.on("end", () => resolve(chunks.join("")));
    stream.on("error", reject);
  });
}

async function openFixture(page: Page) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "tokens-everywhere.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(button(page, "Card")).toBeVisible();
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

async function linkViaSearch(page: Page, controlLabel: string, query: string, optionName: string) {
  const trigger = button(page, controlLabel);
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const search = field(page, "Search color tokens");
  await expect(search).toBeFocused();
  await search.fill(query);
  await page.getByRole("menuitem", { name: optionName }).click();
}

async function createViaMenu(page: Page, controlLabel: string, tokenName: string) {
  const trigger = button(page, controlLabel);
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  await button(page, "Create color token").click();
  const input = field(page, "Color token name");
  await expect(input).toBeFocused();
  await input.fill(tokenName);
  await button(page, "Save token").click();
}

test("links, searches, creates, detaches (button and Backspace), and persists tokens on border, outline, shadow, extra fill, gradient stop, text stroke, underline, and page fill", async ({
  page,
}) => {
  await openFixture(page);

  // 1. Page fill token when nothing is selected.
  await page.keyboard.press("Escape");
  await linkViaSearch(page, "Page token", "Brand", "Brand Blue");
  await expect(button(page, "Page token")).toHaveAttribute("data-token-id", brandId);
  await page.screenshot({ path: "test-results/tokens-everywhere-page.png" });

  // 2. Card: extra solid fill, border (uniform + single side), outline, shadow.
  await button(page, "Card").click();

  // Extra solid fill (Fill 1 is the above fill in fillStack).
  await button(page, "Edit fill 1").click();
  await linkViaSearch(page, "Fill token", "Coral", "Signal Coral");
  await expect(button(page, "Fill token")).toHaveAttribute("data-token-id", accentId);

  // Border: open menu and screenshot the searchable token popover at 1484x1066.
  const borderTrigger = button(page, "Border token");
  await borderTrigger.scrollIntoViewIfNeeded();
  await borderTrigger.click();
  await expect(field(page, "Search color tokens")).toBeVisible();
  await page.screenshot({ path: "test-results/tokens-everywhere-menu.png" });
  await field(page, "Search color tokens").fill("Brand");
  await page.getByRole("menuitem", { name: "Brand Blue" }).click();
  await expect(borderTrigger).toHaveAttribute("data-token-id", brandId);
  await expect(canvasLayer(page, "Card")).toHaveCSS("border-top-color", "rgb(37, 99, 235)");

  // Outline: create a new color token directly from the outline color (#6366f1).
  await createViaMenu(page, "Outline token", "Indigo Ring");
  const outlineTrigger = button(page, "Outline token");
  await expect(outlineTrigger).toHaveAttribute("data-token-id", /^indigo-ring-/);
  const indigoId = await outlineTrigger.getAttribute("data-token-id");
  expect(indigoId).not.toBeNull();

  // Shadow 1: link via search, then verify inspector screenshot showing linked pills.
  await linkViaSearch(page, "Shadow 1 token", "Coral", "Signal Coral");
  await expect(button(page, "Shadow 1 token")).toHaveAttribute("data-token-id", accentId);
  await button(page, "Border token").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/tokens-everywhere-inspector.png" });

  // Detach Border token with Backspace on focused pill (TK-19), then undo to restore it.
  await borderTrigger.focus();
  await page.keyboard.press("Backspace");
  await expect(borderTrigger).not.toHaveAttribute("data-token-id");
  await expect(canvasLayer(page, "Card")).toHaveCSS("border-top-color", "rgb(37, 99, 235)");
  await button(page, "Undo").click();
  await expect(borderTrigger).toHaveAttribute("data-token-id", brandId);

  // Detach Shadow 1 token via Detach button (TK-17), then undo to restore it.
  await button(page, "Detach shadow 1 token").click();
  await expect(button(page, "Shadow 1 token")).not.toHaveAttribute("data-token-id");
  await button(page, "Undo").click();
  await expect(button(page, "Shadow 1 token")).toHaveAttribute("data-token-id", accentId);

  // Independent border side retains uniform link on Top and can link Bottom to another token.
  await button(page, "Independent borders").click();
  await expect(button(page, "Top border token")).toHaveAttribute("data-token-id", brandId);
  await button(page, "Edit bottom border").click();
  await linkViaSearch(page, "Bottom border token", "Coral", "Signal Coral");
  await expect(button(page, "Bottom border token")).toHaveAttribute("data-token-id", accentId);

  // 3. Gradient stop 1 linked to Brand Blue.
  await button(page, "Gradient").click();
  await linkViaSearch(page, "Stop 1 token", "Brand", "Brand Blue");
  await expect(button(page, "Stop 1 token")).toHaveAttribute("data-token-id", brandId);

  // 4. Headline: Text stroke + Underline linked to tokens.
  await button(page, "Headline").click();
  await linkViaSearch(page, "Text stroke token", "Coral", "Signal Coral");
  await expect(button(page, "Text stroke token")).toHaveAttribute("data-token-id", accentId);
  await linkViaSearch(page, "Underline token", "Brand", "Brand Blue");
  await expect(button(page, "Underline token")).toHaveAttribute("data-token-id", brandId);

  // 5. Switch document theme mode to Dark -> every linked surface updates immediately.
  await showTab(page, "Theme");
  await field(page, "Document mode").selectOption(darkId);
  await expect(canvasLayer(page, "Card")).toHaveCSS("border-top-color", "rgb(96, 165, 250)");
  await expect(canvasLayer(page, "Card")).toHaveCSS("border-bottom-color", "rgb(251, 113, 133)");
  await expect(canvasLayer(page, "Headline")).toHaveCSS(
    "-webkit-text-stroke-color",
    "rgb(251, 113, 133)",
  );

  // 6. Reload preserves every single color link and resolved Dark-mode color.
  await page.reload();
  const persisted = await saved(page);
  expect(persisted.pages[0].fill?.colorToken).toBe(brandId);
  expect(persisted.pages[0].fill?.color).toBe("#60a5fa");

  const card = persisted.pages[0].layers.find((item) => item.name === "Card");
  expect(card?.fillStack?.above[0]?.fillToken).toBe(accentId);
  expect(card?.border?.colorToken).toBe(brandId);
  expect(card?.border?.sides?.bottom.colorToken).toBe(accentId);
  expect(card?.outline?.colorToken).toBe(indigoId);
  expect(card?.shadows?.[0]?.colorToken).toBe(accentId);

  const grad = persisted.pages[0].layers.find((item) => item.name === "Gradient");
  expect(grad?.fill).toMatchObject({
    kind: "linear",
    stops: [{ color: "#60a5fa", colorToken: brandId }, { color: "#ec4899" }],
  });

  const headline = persisted.pages[0].layers.find((item) => item.name === "Headline");
  expect(headline?.textStroke?.colorToken).toBe(accentId);
  expect(headline?.typography?.underline?.colorToken).toBe(brandId);
});

test("supports tokens inside the floating color picker, Selection colors, and inline text runs", async ({
  page,
}) => {
  await openFixture(page);

  // 1. Floating color picker token control (open from Chip fill swatch).
  await button(page, "Chip").click();
  await button(page, "Color").click();
  const popover = page.getByRole("dialog", { name: "Fill color" });
  await expect(popover).toBeVisible();
  await popover.getByRole("button", { name: "Fill token", exact: true }).click();
  await page.screenshot({ path: "test-results/tokens-everywhere-picker.png" });
  await page.getByRole("menuitem", { name: "Brand Blue" }).click();
  await expect(popover.getByRole("button", { name: "Fill token", exact: true })).toHaveAttribute(
    "data-token-id",
    brandId,
  );
  await expect(canvasLayer(page, "Chip")).toHaveCSS("background-color", "rgb(37, 99, 235)");
  await page.keyboard.press("Escape");

  // 2. Selection colors: select Card (contains Chip) and link #0ea5e9 border via Selection colors.
  await button(page, "Card").click();
  const row = page.locator('[data-selection-color="#0ea5e9"]');
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Selection color #0EA5E9 token", exact: true }).click();
  await page.getByRole("menuitem", { name: "Signal Coral" }).click();
  await expect(canvasLayer(page, "Card")).toHaveCSS("border-top-color", "rgb(225, 29, 72)");
  await page.locator('[data-selection-color="#e11d48"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/tokens-everywhere-selection.png" });

  // 3. Inline text run token linking via range toolbar.
  await button(page, "Headline").click();
  await canvasLayer(page, "Headline").dblclick();
  const textarea = field(page, "Edit on canvas");
  await expect(textarea).toBeFocused();
  await textarea.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(0, 5));
  await textarea.dispatchEvent("select");

  const rangeToolbar = page.getByRole("toolbar", { name: "Format selected text" });
  await expect(rangeToolbar).toBeVisible();
  await rangeToolbar.getByRole("button", { name: "Range color token", exact: true }).click();
  await page.getByRole("menuitem", { name: "Signal Coral" }).click();
  await expect(
    rangeToolbar.getByRole("button", { name: "Range color token", exact: true }),
  ).toHaveAttribute("data-token-id", accentId);

  // Commit inline edit and verify the linked run persists and exports with var(--color-accent, ...).
  await textarea.focus();
  await page.keyboard.press("Escape");
  await expect(textarea).toHaveCount(0);

  const after = await saved(page);
  const headline = after.pages[0].layers.find((item) => item.name === "Headline");
  expect(headline?.runs).toEqual([{ start: 0, end: 5, color: "#e11d48", colorToken: accentId }]);

  // Verify HTML export contains CSS variable references for the linked run and border.
  await button(page, "Card").click();
  await field(page, "Export format").selectOption("html");
  const pendingHtml = page.waitForEvent("download");
  await button(page, "Download HTML").click();
  const html = await readDownload(await pendingHtml);
  expect(html).toContain("var(--color-accent, #e11d48)");
  expect(html).toContain("var(--color-brand, #2563eb)");

  // Verify React TSX export emits var(--color-*, fallback).
  await field(page, "Export format").selectOption("tsx");
  const pendingReact = page.waitForEvent("download");
  await button(page, "Download TSX").click();
  const tsx = await readDownload(await pendingReact, "test-results/tokens-everywhere-react.tsx");
  expect(tsx).toMatch(/var\(--color-accent, #e11d48\)/i);
  expect(tsx).toMatch(/var\(--color-brand, #2563eb\)/i);

  // Verify Tailwind TSX export also emits var(--color-*, fallback).
  await field(page, "Export format").selectOption("tailwind");
  const pendingTw = page.waitForEvent("download");
  await button(page, "Download TSX").click();
  const tw = await readDownload(await pendingTw, "test-results/tokens-everywhere-tailwind.tsx");
  expect(tw).toMatch(/border-\[var\(--color-accent,#e11d48\)\]/i);
  expect(tw).toMatch(/bg-\[var\(--color-brand,#2563eb\)\]/i);
});
