import { expect, type Locator, type Page } from "@playwright/test";

/** The part of the left panel that scrolls the layer list. */
export const layerPanel = (page: Page) => page.locator("#left-panel-design");

/**
 * Turn the mouse wheel over the layer list until a row is there. A long list only has the rows
 * near the visible part, so a test finds the others as a person does.
 */
export async function scrollToRow(page: Page, row: Locator): Promise<void> {
  const panel = layerPanel(page);
  await panel.hover({ position: { x: 100, y: 300 } });

  const search = async (step: number): Promise<void> => {
    if ((await row.count()) > 0) return;
    const before = await panel.evaluate((element) => element.scrollTop);
    await page.mouse.wheel(0, step);
    // The wheel scrolls a little later. The list has reached its end when nothing moves.
    await page.waitForTimeout(60);

    if ((await panel.evaluate((element) => element.scrollTop)) !== before) await search(step);
  };

  await search(500);
  await search(-500);
  await expect(row).toBeVisible();
  await row.scrollIntoViewIfNeeded();
}
