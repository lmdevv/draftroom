import { text } from "node:stream/consumers";
import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";

const row: Layer = {
  ...newLayer(LayerId.make("row"), "Frame", { x: 40, y: 60, width: 420, height: 160 }),
  name: "Row",
  fill: "#ffffff",
  layout: { direction: "row", gap: 20, padding: 24, align: "center", justify: "start" },
};

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Rectangle", { x: 0, y: 0, width: 140, height: 90 }, row.id),
  name: "Card",
  fill: "#f8fafc",
  radius: 12,
  border: { width: 3, style: "solid", color: "#1d4ed8", placement: "inside" },
};

const sibling: Layer = {
  ...newLayer(LayerId.make("sibling"), "Rectangle", { x: 0, y: 0, width: 120, height: 90 }, row.id),
  name: "Sibling",
  fill: "#e2e8f0",
  radius: 12,
};

const fixture: Sheet = {
  version: 1,
  name: "Outline Fixture",
  layers: [row, card, sibling],
};

async function openSheet(page: Page, sheet: Sheet = fixture) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "outline.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(page.getByRole("button", { name: "Card", exact: true })).toBeVisible();
}

test("edits outline separately from border without affecting layout and survives export, import, style copy, and reload", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSheet(page);

  const cardEl = page.locator('[data-id="card"]');
  const siblingEl = page.locator('[data-id="sibling"]');
  const beforeCard = await cardEl.boundingBox();
  const beforeSibling = await siblingEl.boundingBox();

  if (!beforeCard || !beforeSibling) throw new Error("Missing layer boxes");

  await page.getByRole("button", { name: "Card", exact: true }).click();

  // Configure outline separately from the existing border.
  const width = page.getByLabel("Outline width", { exact: true });
  const style = page.getByLabel("Outline style", { exact: true });
  const hex = page.getByLabel("Outline hex", { exact: true });
  const opacity = page.getByLabel("Outline opacity", { exact: true });
  const offset = page.getByLabel("Outline offset", { exact: true });
  const toggle = page.getByRole("button", { name: "Show outline", exact: true });

  await width.fill("4");
  await width.press("Enter");
  await style.selectOption("dashed");
  await hex.fill("#e11d48");
  await hex.press("Enter");
  await opacity.fill("80");
  await opacity.press("Enter");
  await offset.fill("6");
  await offset.press("Enter");

  // Both border and outline render simultaneously.
  await expect(cardEl).toHaveCSS("border", "3px solid rgb(29, 78, 216)");
  await expect(cardEl).toHaveCSS("outline-width", "4px");
  await expect(cardEl).toHaveCSS("outline-style", "dashed");
  await expect(cardEl).toHaveCSS("outline-color", "rgba(225, 29, 72, 0.8)");
  await expect(cardEl).toHaveCSS("outline-offset", "6px");

  // Outline does NOT affect layout of the layer or its flex sibling.
  const afterCard = await cardEl.boundingBox();
  const afterSibling = await siblingEl.boundingBox();
  expect(afterCard).toEqual(beforeCard);
  expect(afterSibling).toEqual(beforeSibling);

  await offset.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("outline-and-border.png") });

  // Toggling outline visibility hides it while preserving settings, and toggling back restores it.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(cardEl).toHaveCSS("outline-style", "none");
  await expect(cardEl).toHaveCSS("border", "3px solid rgb(29, 78, 216)");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(cardEl).toHaveCSS("outline-width", "4px");
  await expect(cardEl).toHaveCSS("outline-style", "dashed");
  await expect(cardEl).toHaveCSS("outline-color", "rgba(225, 29, 72, 0.8)");
  await expect(cardEl).toHaveCSS("outline-offset", "6px");

  // Copy styles -> Paste styles onto Sibling copies both border and outline.
  await page.getByRole("button", { name: "Copy styles", exact: true }).click();
  await page.getByRole("button", { name: "Sibling", exact: true }).click();
  await page.getByRole("button", { name: "Paste styles", exact: true }).click();
  await expect(siblingEl).toHaveCSS("border", "3px solid rgb(29, 78, 216)");
  await expect(siblingEl).toHaveCSS("outline-width", "4px");
  await expect(siblingEl).toHaveCSS("outline-style", "dashed");
  await expect(siblingEl).toHaveCSS("outline-color", "rgba(225, 29, 72, 0.8)");
  await expect(siblingEl).toHaveCSS("outline-offset", "6px");

  // HTML export contains both border and outline, and HTML import restores both.
  await page.getByRole("button", { name: "Card", exact: true }).click();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export HTML", exact: true }).click(),
  ]);

  const html = await text(await download.createReadStream());
  expect(html).toContain("border: 3px solid");
  expect(html).toContain("outline:");
  expect(html).toContain("dashed");
  expect(html).toContain("outline-offset: 6px");

  await page.keyboard.press("Escape");
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      `<div layer-name="Imported Framed" style="width:110px;height:70px;background:#fef9c3;border:2px solid #0f766e;outline:3px dotted #9333ea;outline-offset:5px"></div>`,
    ),
  );
  await page.keyboard.press("Control+v");
  const imported = page.locator('[data-name="Imported Framed"]');
  await expect(imported).toBeVisible();
  await expect(imported).toHaveCSS("border", "2px solid rgb(15, 118, 110)");
  await expect(imported).toHaveCSS("outline-width", "3px");
  await expect(imported).toHaveCSS("outline-style", "dotted");
  await expect(imported).toHaveCSS("outline-color", "rgb(147, 51, 234)");
  await expect(imported).toHaveCSS("outline-offset", "5px");

  // Reload preserves border and outline on Card, Sibling, and Imported Framed.
  await page.reload();
  await expect(cardEl).toHaveCSS("border", "3px solid rgb(29, 78, 216)");
  await expect(cardEl).toHaveCSS("outline-width", "4px");
  await expect(cardEl).toHaveCSS("outline-style", "dashed");
  await expect(cardEl).toHaveCSS("outline-color", "rgba(225, 29, 72, 0.8)");
  await expect(cardEl).toHaveCSS("outline-offset", "6px");
  await expect(imported).toHaveCSS("outline-width", "3px");
  await expect(imported).toHaveCSS("outline-style", "dotted");
  await expect(imported).toHaveCSS("outline-color", "rgb(147, 51, 234)");
});
