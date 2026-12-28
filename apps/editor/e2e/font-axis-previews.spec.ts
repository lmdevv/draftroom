import { googleFamilyOf, LayerId, newLayer, typographyOf, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("variable and custom font axis sliders show min and max previews and draw nothing when closed", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  const sourceSerif = googleFamilyOf("Source Serif 4");
  const robotoFlex = googleFamilyOf("Roboto Flex");

  if (sourceSerif === undefined || robotoFlex === undefined) {
    throw new Error("Expected catalog families");
  }

  const sheet: Sheet = {
    version: 1,
    name: "Axes",
    layers: [
      {
        ...newLayer(LayerId.make("serif"), "Text", { x: 80, y: 80, width: 260, height: 64 }),
        name: "Serif Title",
        text: "Harbor",
        fontSize: 32,
        typography: {
          ...typographyOf({ bold: false }),
          family: sourceSerif,
          opticalSizing: "none",
        },
      },
      {
        ...newLayer(LayerId.make("flex"), "Text", { x: 80, y: 180, width: 260, height: 64 }),
        name: "Flex Title",
        text: "",
        fontSize: 32,
        typography: {
          ...typographyOf({ bold: false }),
          family: robotoFlex,
          opticalSizing: "none",
        },
      },
    ],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "axes.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });

  // With nothing selected (panel closed), zero axis previews are drawn.
  await expect(page.locator(".axis-preview")).toHaveCount(0);

  // Bundled Source Serif 4 Variable shows selected text prefix at min and max opsz.
  await button(page, "Serif Title").click();
  const opszMin = page.getByTestId("axis-preview-opsz-min");
  const opszMax = page.getByTestId("axis-preview-opsz-max");
  await expect(opszMin).toBeVisible();
  await expect(opszMax).toBeVisible();
  await expect(opszMin).toHaveText("Har");
  await expect(opszMax).toHaveText("Har");
  await expect(opszMin).toHaveCSS("font-family", /Source Serif 4/);
  await expect(opszMin).toHaveCSS("font-optical-sizing", "none");
  await expect(opszMin).toHaveCSS("font-variation-settings", /"opsz" 8/);
  await expect(opszMax).toHaveCSS("font-variation-settings", /"opsz" 60/);

  await opszMin.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("axis-previews-serif.png") });

  // Custom axes (e.g. GRAD on Roboto Flex) show "Ag" fallback when text is empty.
  await button(page, "Flex Title").click();
  const gradMin = page.getByTestId("axis-preview-GRAD-min");
  const gradMax = page.getByTestId("axis-preview-GRAD-max");
  await expect(gradMin).toBeVisible();
  await expect(gradMax).toBeVisible();
  await expect(gradMin).toHaveText("Ag");
  await expect(gradMax).toHaveText("Ag");
  await expect(gradMin).toHaveCSS("font-family", /Roboto Flex/);
  await expect(gradMin).toHaveCSS("font-variation-settings", /"GRAD" -200/);
  await expect(gradMax).toHaveCSS("font-variation-settings", /"GRAD" 150/);

  await gradMin.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("axis-previews-custom.png") });

  // Hiding the interface stops drawing previews immediately.
  await page.keyboard.press("Control+Period");
  await expect(page.locator(".axis-preview")).toHaveCount(0);

  // Restoring the interface brings previews back, and deselecting removes them again.
  await page.keyboard.press("Control+Period");
  await expect(gradMin).toBeVisible();
  await page.keyboard.press("Shift+Escape");
  await expect(page.locator(".axis-preview")).toHaveCount(0);
});
