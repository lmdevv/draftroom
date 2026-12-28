import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { googleFamilyOf, LayerId, newLayer, typographyOf, type Sheet } from "@draftroom/core";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { renameAxis } from "./woff2-axis.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const serifPath = resolve(
  import.meta.dirname,
  "../node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-normal.woff2",
);

const css = "https://fonts.googleapis.com/css2";

const files = "https://fonts.gstatic.com/";

/**
 * Answer for Google Fonts with a real variable font. Its optical size axis is called GRAD for
 * Roboto Flex, but only when the page asks for that axis, as Google does.
 */
async function serveVariableFonts(page: Page) {
  const serif = await readFile(serifPath);
  const graded = Buffer.from(renameAxis(new Uint8Array(serif), "opsz", "GRAD"));
  const headers = { "Access-Control-Allow-Origin": "*" };

  await page.route(css + "**", async (route) => {
    const spec = new URL(route.request().url()).searchParams.get("family") ?? "";
    const family = spec.split(":")[0]?.replaceAll("+", " ") ?? "";
    const name = family === "Roboto Flex" ? (spec.includes("GRAD") ? "graded" : "plain") : "serif";

    await route.fulfill({
      headers,
      contentType: "text/css",
      body: `@font-face { font-family: '${family}'; font-style: normal; font-weight: 200 900; src: url(${files}${name}.woff2) format('woff2'); }`,
    });
  });
  await page.route(files + "**", (route) =>
    route.fulfill({
      headers,
      contentType: "font/woff2",
      body: route.request().url().includes("graded") ? graded : serif,
    }),
  );
}

function specimen(): Sheet {
  const sourceSerif = googleFamilyOf("Source Serif 4");
  const robotoFlex = googleFamilyOf("Roboto Flex");

  if (sourceSerif === undefined || robotoFlex === undefined)
    throw new Error("Expected catalog families");

  const type = { ...typographyOf({ bold: false }), opticalSizing: "none" } as const;

  return {
    version: 1,
    name: "Axes",
    layers: [
      {
        ...newLayer(LayerId.make("serif"), "Text", { x: 80, y: 80, width: 260, height: 64 }),
        name: "Serif Title",
        text: "Harbor",
        fontSize: 32,
        typography: { ...type, family: sourceSerif },
      },
      {
        ...newLayer(LayerId.make("flex"), "Text", { x: 80, y: 180, width: 260, height: 64 }),
        name: "Flex Title",
        text: "Ag",
        fontSize: 32,
        typography: { ...type, family: robotoFlex },
      },
    ],
  };
}

async function openSpecimen(page: Page) {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "axes.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(specimen())),
  });
  await expect(button(page, "Serif Title")).toBeVisible();
}

/** The width of the sample text, which changes with the shapes of its letters. */
const sampleWidth = (preview: Locator) =>
  preview.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);

    return range.getBoundingClientRect().width;
  });

test("axis sliders show the real font at both ends, and draw nothing when closed or hidden", async ({
  page,
}, info) => {
  await serveVariableFonts(page);
  await openSpecimen(page);
  const previews = page.locator(".axis-preview");
  await expect(previews).toHaveCount(0);

  await button(page, "Serif Title").click();
  const opszMin = page.getByTestId("axis-preview-opsz-min");
  const opszMax = page.getByTestId("axis-preview-opsz-max");
  await expect(opszMin).toHaveText("Har");
  await expect(opszMax).toHaveText("Har");
  await expect(opszMin).toHaveCSS("font-optical-sizing", "none");
  await expect(opszMin).toHaveCSS("font-variation-settings", /"opsz" 8/);
  await expect(opszMax).toHaveCSS("font-variation-settings", /"opsz" 60/);
  // Small sizes have wider letters. With a fallback font both would be the same.
  expect(await sampleWidth(opszMin)).toBeGreaterThan((await sampleWidth(opszMax)) + 0.5);
  await opszMin.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("axis-previews-serif.png") });

  // The page loaded Roboto Flex without its grade, so both ends would look the same.
  await button(page, "Flex Title").click();
  const grade = page.getByRole("slider", { name: "Grade" });
  await expect(grade).toBeVisible();
  await expect(page.getByTestId("axis-preview-GRAD-min")).toHaveCount(0);

  // Using the axis loads it, and then the ends are shown.
  await grade.fill("20");
  const gradeMin = page.getByTestId("axis-preview-GRAD-min");
  const gradeMax = page.getByTestId("axis-preview-GRAD-max");
  await expect(gradeMin).toHaveText("Ag");
  expect(await sampleWidth(gradeMin)).toBeGreaterThan((await sampleWidth(gradeMax)) + 0.5);
  await gradeMin.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("axis-previews-custom.png") });

  // Hidden panels draw no previews, and closed ones neither. A focused slider keeps its own keys.
  await grade.blur();
  await page.keyboard.press("Control+Period");
  await expect(previews).toHaveCount(0);
  await page.keyboard.press("Control+Period");
  await expect(gradeMin).toBeVisible();
  await page.keyboard.press("Shift+Escape");
  await expect(previews).toHaveCount(0);
});

test("a missing font shows its axes without previews", async ({ page }, info) => {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  await openSpecimen(page);
  await expect(page.getByText(/Missing font · .*Source Serif 4/)).toBeVisible();
  await button(page, "Serif Title").click();
  const slider = page.getByRole("slider", { name: "Optical Size" });
  await expect(slider).toBeVisible();
  await expect(page.locator(".axis-preview")).toHaveCount(0);
  await slider.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("axis-previews-missing-font.png") });
});

test("hiding the interface keeps the Inspector and Inspect CSS as they were", async ({ page }) => {
  await serveVariableFonts(page);
  await openSpecimen(page);
  await button(page, "Serif Title").click();
  const panel = page.locator("aside.right");
  await button(page, "Inspect CSS").click();
  const code = page.locator(".css-inspector");
  await expect(code).toContainText("font-size");
  await panel.evaluate((element) => {
    element.scrollTop = 240;
  });
  const scrolled = await panel.evaluate((element) => element.scrollTop);
  expect(scrolled).toBeGreaterThan(0);

  await page.keyboard.press("Control+Period");
  await expect(panel).toBeHidden();
  await page.keyboard.press("Control+Period");
  await expect(panel).toBeVisible();
  await expect(button(page, "Inspect CSS")).toHaveAttribute("aria-expanded", "true");
  await expect(code).toContainText("font-size");
  expect(await panel.evaluate((element) => element.scrollTop)).toBe(scrolled);
});
