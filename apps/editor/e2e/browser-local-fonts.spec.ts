import { text } from "node:stream/consumers";
import { LayerId, LocalFamily, newLayer, typographyOf, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { buildNamedTtf } from "../../desktop/src/ttc-test-fixture.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

type FontWindow = Window & {
  queryLocalFonts?: () => Promise<
    readonly {
      readonly family: string;
      readonly style: string;
      readonly postscriptName: string;
      readonly blob: () => Promise<Blob>;
    }[]
  >;
};

const sheet: Sheet = {
  version: 1,
  name: "Specimen",
  layers: [
    {
      ...newLayer(LayerId.make("heading"), "Text", { x: 80, y: 80, width: 320, height: 60 }),
      name: "Heading",
      text: "Harbor",
      fontSize: 32,
      typography: {
        ...typographyOf({ bold: false }),
        family: LocalFamily.make("local:Harbor Foundry"),
        weight: 400,
      },
    },
  ],
};

/** One installed font. The page keeps count of the times the browser was asked for the list. */
async function installFont(page: Page, permission: PermissionState) {
  const font = Buffer.from(await buildNamedTtf("Harbor Foundry")).toString("base64");

  await page.addInitScript(
    ({ data, state }) => {
      const browser: FontWindow = window;
      const query = navigator.permissions.query.bind(navigator.permissions);

      Object.defineProperty(navigator.permissions, "query", {
        value: async (descriptor: PermissionDescriptor) =>
          new Set<string>(["local-fonts"]).has(descriptor.name) ? { state } : query(descriptor),
      });

      browser.queryLocalFonts = async () => {
        document.documentElement.dataset["fontQueries"] = String(
          Number(document.documentElement.dataset["fontQueries"] ?? "0") + 1,
        );

        return [
          {
            family: "Harbor Foundry",
            style: "Regular",
            postscriptName: "HarborFoundry-Regular",
            blob: async () => await (await fetch("data:font/ttf;base64," + data)).blob(),
          },
        ];
      };
    },
    { data: font, state: permission },
  );
}

async function openSheet(page: Page) {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "specimen.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Heading")).toBeVisible();
}

const queries = (page: Page) =>
  page.evaluate(() => Number(document.documentElement.dataset["fontQueries"] ?? "0"));

const registered = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.fonts).some((face) => face.family.includes("Harbor Foundry")),
  );

async function exportHtml(page: Page) {
  await button(page, "Heading").click();
  const download = page.waitForEvent("download");
  await button(page, "Export HTML").click();

  return text(await (await download).createReadStream());
}

const notice = (page: Page) => page.getByText("Missing font · Harbor Foundry");

test("allowed local fonts come back after a reload without a question and go into exports", async ({
  page,
}) => {
  await installFont(page, "granted");
  await openSheet(page);
  await expect.poll(() => registered(page)).toBe(true);
  await page.reload();
  await expect(button(page, "Heading")).toBeVisible();
  await expect.poll(() => registered(page)).toBe(true);
  expect(await queries(page)).toBe(1);
  await expect(notice(page)).toHaveCount(0);

  const html = await exportHtml(page);
  expect(html).toContain("data:font/ttf;base64,");
  await expect(page.locator("header .status")).toContainText("fonts included: Harbor Foundry (");
});

test("without permission the missing font is named, and its button loads it", async ({
  page,
}, info) => {
  await installFont(page, "prompt");
  await openSheet(page);
  await expect(notice(page)).toBeVisible();
  expect(await queries(page)).toBe(0);
  await page.screenshot({ path: info.outputPath("browser-missing-font.png") });

  expect(await exportHtml(page)).not.toContain("data:font");
  await expect(page.locator("header .status")).toContainText("missing fonts: Harbor Foundry");

  await button(page, "Reload fonts").click();
  await expect(notice(page)).toHaveCount(0);
  expect(await registered(page)).toBe(true);
  expect(await exportHtml(page)).toContain("data:font/ttf;base64,");
});

test("a browser that cannot read local fonts still names the missing one", async ({ page }) => {
  await page.addInitScript(() => {
    const browser: FontWindow = window;
    delete browser.queryLocalFonts;
  });
  await openSheet(page);
  await expect(notice(page)).toBeVisible();
  await expect(button(page, "Reload fonts")).toHaveCount(0);
});
