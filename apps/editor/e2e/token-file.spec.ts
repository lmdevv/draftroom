import { expect, test, type Page } from "@playwright/test";
import { Effect, type Schema } from "effect";
import { readDesign } from "@draftroom/core";
import { chooseLayer, showTab } from "./menu.ts";

const tern =
  '<article layer-name="Tern" style="display:flex;gap:20px;padding:24px;width:416px;height:144px;background:#163744;border-radius:16px"><div layer-name="Marker" style="width:40px;height:96px;background:#63dec2;border-radius:8px"></div><p layer-name="Route" style="font-size:26px;color:#e9f6e9">Channel 12</p></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

async function addFrame(page: Page) {
  await field(page, "Open file").setInputFiles({
    name: "tern.html",
    mimeType: "text/html",
    buffer: Buffer.from(tern),
  });
  await expect(page.locator('[data-name="Tern"]')).toBeVisible();
}

async function download(page: Page, name: string) {
  const pending = page.waitForEvent("download");
  await button(page, name).click();

  return pending;
}

test("Tern transfers colors, aliases, spacing, type and theme values using the actual downloads", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();
  await addFrame(page);
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Ocean / Deep");
  await button(page, "Save token").click();
  await button(page, "Create number variable").click();
  await field(page, "Number variable name").fill("Space / Wide");
  await button(page, "Save variable").click();
  await chooseLayer(page, button(page, "Route"), "Theme");
  await button(page, "Create typography token").click();
  await field(page, "Typography token name").fill("Type / Label");
  await button(page, "Save token").click();
  await chooseLayer(page, button(page, "Tern"), "Theme");
  await button(page, "Create theme mode").click();
  await field(page, "Theme mode name").fill("Lagoon");
  await button(page, "Save mode").click();
  const mode = await field(page, "Frame mode").inputValue();
  await button(page, "Edit color token").click();
  await field(page, "Token hex").fill("#115e67");
  await field(page, "Token hex").press("Enter");
  await button(page, "Save token").click();
  const frame = page.locator('[data-name="Tern"]');
  await expect(frame).toHaveCSS("background-color", "rgb(17, 94, 103)");
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Surface");
  await button(page, "Save token").click();
  await button(page, "Edit color token").click();
  await field(page, "Alias of").selectOption({ label: "Ocean / Deep" });
  await field(page, "Alias of").evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("tern-tokens-alias.png") });
  await button(page, "Save token").click();
  await field(page, "Document mode").selectOption(mode);
  const source = await saved(page);
  const json = await download(page, "Export tokens JSON");
  expect(json.suggestedFilename()).toMatch(/\.tokens\.json$/);
  const css = await download(page, "Download theme CSS");
  const [ink, surface] = source.colorTokens ?? [];
  expect(surface?.alias).toBe(ink?.id);
  const preview = await page.context().newPage();
  await preview.setContent('<div style="background:var(--color-' + surface?.id + ')">Sample</div>');
  await preview.addStyleTag({ path: await css.path() });
  await expect(preview.locator("div")).toHaveCSS("background-color", "rgb(17, 94, 103)");
  await preview.locator("div").evaluate((node) => node.setAttribute("data-theme", "base"));
  await expect(preview.locator("div")).toHaveCSS("background-color", "rgb(22, 55, 68)");
  await preview.close();
  await button(page, "New document").click();
  const empty = await saved(page);
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Import tokens JSON").click();
  await (await chooser).setFiles(await json.path());
  await expect(field(page, "Document mode")).toHaveValue(mode);
  const imported = await saved(page);
  expect(imported).toEqual({
    ...empty,
    colorTokens: source.colorTokens,
    typographyTokens: source.typographyTokens,
    numberVariables: source.numberVariables,
    themeModes: source.themeModes,
    themeMode: mode,
  });
  await field(page, "Token JSON file").setInputFiles(await json.path());
  await expect(page.getByText("Tokens already imported", { exact: true })).toBeVisible();
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(empty);
  await button(page, "Redo").click();
  await page.reload();
  await showTab(page, "Theme");
  await expect(field(page, "Document mode")).toHaveValue(mode);
  expect(await saved(page)).toEqual(imported);
  await addFrame(page);
  await button(page, "Fill token").click();
  await page.getByRole("menuitem", { name: "Surface" }).click();
  await expect(frame).toHaveCSS("background-color", "rgb(17, 94, 103)");
  await page.setViewportSize({ width: 900, height: 760 });
  await field(page, "Document mode").evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("tern-tokens-narrow.png") });
  await field(page, "Frame mode").selectOption("base");
  await expect(frame).toHaveCSS("background-color", "rgb(22, 55, 68)");
  await button(page, "Edit color token").click();
  await field(page, "Alias of").selectOption("");
  await button(page, "Save token").click();
  expect((await saved(page)).colorTokens?.[1]?.alias).toBeUndefined();
  await field(page, "Frame mode").selectOption("inherit");
  await expect(frame).toHaveCSS("background-color", "rgb(17, 94, 103)");
});

test("a bad reference rejects the entire external file without adding an undo step", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  await showTab(page, "Theme");
  const empty = await saved(page);
  const input = field(page, "Token JSON file");

  const valid = {
    Palette: { $type: "color", Sea: { $value: { colorSpace: "srgb", components: [0, 0.5, 1] } } },
  };

  const upload = (tokens: Schema.JsonObject) =>
    input.setInputFiles({
      name: "palette.tokens.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(tokens)),
    });

  await upload(valid);
  await expect(button(page, "Export tokens JSON")).toBeVisible();
  const before = await saved(page);
  expect(before.colorTokens?.[0]?.name).toBe("Palette / Sea");
  await upload({
    Space: { $type: "dimension", $value: { value: 8, unit: "px" } },
    Link: { $value: "{missing}" },
  });
  await expect(page.getByText(/missing reference/)).toBeVisible();
  expect(await saved(page)).toEqual(before);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(empty);
});

test("an import names the tokens it could not read and keeps the rest", async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await showTab(page, "Theme");
  await field(page, "Token JSON file").setInputFiles({
    name: "brand.tokens.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        heading: { $type: "fontWeight", $value: 700 },
        brand: { $type: "gradient", $value: [] },
      }),
    ),
  });
  await expect(page.locator("output.status")).toHaveText("Imported tokens. Could not read brand");
  const { themeTokens } = await saved(page);
  expect(themeTokens?.map(({ kind, name, value }) => ({ kind, name, value }))).toEqual([
    { kind: "fontWeight", name: "heading", value: 700 },
  ]);
});
