import { LayerId, newLayer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { button, enable, invoke } from "./mcp-client.ts";

const lookup = "get_font_family_info";

async function specimen(page: Page) {
  const layer = {
    ...newLayer(LayerId.make("sample"), "Text", { x: 0, y: 0, width: 480, height: 88 }),
    name: "Specimen",
    fontSize: 52,
    text: "SPECIMEN 01",
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "specimen.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Specimen", layers: [layer] })),
  });
  await button(page, "Specimen").click();
}

test("a read-only client distinguishes variable web fonts, CSS generics and unknown names", async ({
  page,
}) => {
  await specimen(page);
  const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const before = await saved();
  const { client } = await enable(page);

  try {
    const tools = await client.listTools();
    expect(tools.tools.find((tool) => tool.name === lookup)?.annotations?.readOnlyHint).toBe(true);
    const selection = await invoke(client, "get_selection");
    const inter = await invoke(client, lookup, { family: "Inter" });
    expect(inter).toEqual({
      family: "Inter Variable",
      source: "web",
      localFontsChecked: false,
      faces: expect.arrayContaining([
        { style: "normal", weight: "100 900" },
        { style: "italic", weight: "100 900" },
      ]),
    });
    expect(await invoke(client, lookup, { family: " inter variable " })).toEqual(inter);
    expect(await invoke(client, lookup, { family: "Source Serif 4" })).toEqual({
      family: "Source Serif 4 Variable",
      source: "web",
      localFontsChecked: false,
      faces: expect.arrayContaining([
        { style: "normal", weight: "200 900" },
        { style: "italic", weight: "200 900" },
      ]),
    });
    expect(await invoke(client, lookup, { family: "JetBrains Mono" })).toEqual({
      family: "JetBrains Mono Variable",
      source: "web",
      localFontsChecked: false,
      faces: expect.arrayContaining([
        { style: "normal", weight: "100 800" },
        { style: "italic", weight: "100 800" },
      ]),
    });
    expect(await invoke(client, lookup, { family: "system-ui" })).toMatchObject({
      source: "generic",
      faces: [],
    });
    expect(await invoke(client, lookup, { family: "Playfair Display" })).toMatchObject({
      family: "Playfair Display",
      source: "google",
      category: "serif",
      license: "OFL",
      localFontsChecked: false,
    });
    expect(await invoke(client, lookup, { family: "Draftroom Absent 527" })).toMatchObject({
      source: "missing",
      faces: [],
      localFontsChecked: false,
    });
    const invalid = await client.callTool({ name: lookup, arguments: { family: "  " } });
    expect(invalid.isError).toBe(true);
    expect(await invoke(client, "get_selection")).toEqual(selection);
    expect(await saved()).toEqual(before);
    await page.keyboard.press("Escape");
    await button(page, "Undo").click();
    await expect(button(page, "Specimen")).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("local font access needs explicit consent for each connection and can be revoked", async ({
  page,
  context,
}, info) => {
  await specimen(page);
  const { client } = await enable(page);
  const access = page.getByRole("checkbox", { name: "Allow local font lookup" });

  try {
    await expect(access).not.toBeChecked();
    await access.click();
    await expect(page.getByText(/Local fonts unavailable/)).toBeVisible();
    await expect(access).not.toBeChecked();
    await context.grantPermissions(["clipboard-read", "clipboard-write", "local-fonts"]);

    const sample = await page.evaluate(async () => {
      const browser: Window & {
        queryLocalFonts?: () => Promise<readonly { family: string; style: string }[]>;
      } = window;

      const fonts = await browser.queryLocalFonts?.();

      const excluded = [
        "Inter",
        "Source Serif 4",
        "JetBrains Mono",
        "Ubuntu",
        "Noto",
        "Roboto",
        "Open Sans",
        "Lato",
        "Arimo",
        "Tinos",
        "Cousine",
      ];

      const font = fonts?.find(
        (face) =>
          face.style === "Regular" && !excluded.some((name) => face.family.startsWith(name)),
      );

      return font?.family;
    });

    if (sample === undefined) throw new Error("Expected a regular local face in Chromium");
    const local = () => invoke(client, lookup, { family: sample });
    expect(await local()).toMatchObject({ source: "missing", localFontsChecked: false });
    await access.click();
    await expect(access).toBeChecked();
    await page.screenshot({ path: info.outputPath("specimen-local.png") });
    expect(await local()).toMatchObject({
      source: "local",
      family: sample,
      localFontsChecked: true,
      faces: expect.arrayContaining([{ style: "Regular", weight: "400" }]),
    });
    expect(await invoke(client, lookup, { family: "Draftroom Absent 527" })).toMatchObject({
      source: "missing",
      localFontsChecked: true,
    });
    await access.uncheck();
    expect(await local()).toMatchObject({ source: "missing", localFontsChecked: false });
    await access.click();
    await expect(access).toBeChecked();
    await button(page, "Disconnect MCP").click();
    await page.keyboard.press("Escape");
  } finally {
    await client.close();
  }

  const writer = await enable(page, true);

  try {
    await expect(access).not.toBeChecked();
    expect(await invoke(writer.client, lookup, { family: "Inter" })).toMatchObject({
      source: "web",
      localFontsChecked: false,
    });
  } finally {
    await writer.client.close();
  }
});
