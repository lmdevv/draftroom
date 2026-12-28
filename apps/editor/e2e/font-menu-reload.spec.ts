import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function openTextLayer(page: Page) {
  const sheet: Sheet = {
    version: 1,
    name: "Specimen",
    layers: [
      {
        ...newLayer(LayerId.make("heading"), "Text", { x: 80, y: 80, width: 240, height: 60 }),
        name: "Heading",
        text: "Harbor",
        fontSize: 32,
      },
    ],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "specimen.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await button(page, "Heading").click();
}

type FakeLocalFont = {
  readonly family: string;
  readonly style: string;
  readonly postscriptName: string;
};

type WindowWithLocalFonts = Window & {
  queryLocalFonts?: () => Promise<readonly FakeLocalFont[]>;
  fakeLocalFonts?: FakeLocalFont[];
};

test("empty font search shows reload hint and reloads newly installed fonts without reloading the page", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.addInitScript(() => {
    const win: WindowWithLocalFonts = window;
    win.fakeLocalFonts = [];
    win.queryLocalFonts = async () => win.fakeLocalFonts ?? [];
  });

  await openTextLayer(page);
  await button(page, "Font family").click();

  const search = page.getByRole("combobox", { name: "Search fonts" });
  await search.fill("Harbor Foundry");

  const empty = page.getByTestId("font-menu-empty");
  await expect(empty).toBeVisible();
  await expect(empty).toContainText("No matching fonts");
  await expect(empty).toContainText(/reload local fonts/i);
  await expect(empty).toContainText(/reload the page or restart your browser/i);

  const reloadButton = button(page, "Reload local fonts");
  await expect(reloadButton).toBeVisible();
  await page.screenshot({ path: info.outputPath("font-menu-empty-hint.png") });

  // Simulate a font installed while the tab is open.
  await page.evaluate(() => {
    const win: WindowWithLocalFonts = window;
    win.fakeLocalFonts = [
      { family: "Harbor Foundry", style: "Regular", postscriptName: "HarborFoundry-Regular" },
    ];
  });

  await reloadButton.click();

  const option = page.getByRole("menuitemradio", { name: /Harbor Foundry/ });
  await expect(option).toBeVisible();
  await option.click();
  await expect(button(page, "Font family")).toContainText("Harbor Foundry");
});

test("browser without Local Font Access explains the limit and hides the reload button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.addInitScript(() => {
    const win: WindowWithLocalFonts = window;
    delete win.queryLocalFonts;
  });

  await openTextLayer(page);
  await button(page, "Font family").click();

  await page.getByRole("combobox", { name: "Search fonts" }).fill("Harbor Foundry");

  const empty = page.getByTestId("font-menu-empty");
  await expect(empty).toBeVisible();
  await expect(empty).toContainText("No matching fonts");
  await expect(empty).toContainText(/cannot read local fonts/i);
  await expect(button(page, "Reload local fonts")).toHaveCount(0);
});
