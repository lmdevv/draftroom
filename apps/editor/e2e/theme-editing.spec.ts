import { text } from "node:stream/consumers";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { compile } from "tailwindcss";
import {
  changeComponent,
  LayerId,
  newLayer,
  NumberVariableId,
  PageId,
  readDesign,
  ThemeModeId,
  ThemeTokenId,
  type DesignFile,
} from "@draftroom/core";
import { chooseLayer, savedText, showTab } from "./menu.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const row = (page: Page, kind: string) =>
  page.locator('[data-token-kind="' + kind + '"].theme-token-row');

const night = ThemeModeId.make("night");

const gap = ThemeTokenId.make("gap");

const canvas = PageId.make("canvas");

const card = LayerId.make("card");

const title = LayerId.make("title");

const box = { x: 0, y: 0, width: 320, height: 200 };

function file(fields: Partial<DesignFile>): DesignFile {
  return {
    version: 2,
    name: "Tokens",
    activePageId: canvas,
    pages: [
      {
        id: canvas,
        name: "Canvas",
        layers: [
          {
            ...newLayer(card, "Frame", box),
            name: "Card",
            layout: { direction: "column", gap: 8, padding: 20, align: "start", justify: "start" },
          },
          { ...newLayer(title, "Text", { ...box, height: 40 }, card), name: "Title", text: "Hi" },
        ],
      },
    ],
    ...fields,
  };
}

async function open(page: Page, design: DesignFile) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "tokens.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await expect(page.locator('[data-id="card"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await showTab(page, "Theme");
}

async function saved(page: Page) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

async function fillNumber(page: Page, value: string) {
  await field(page, "Token value").fill(value);
  await field(page, "Token value").press("Tab");
}

const nightly = file({
  themeModes: [{ id: night, name: "Night" }],
  themeMode: night,
  themeTokens: [
    {
      id: gap,
      kind: "spacing",
      name: "gap",
      value: 8,
      overrides: [{ modeId: night, value: 20 }],
    },
  ],
});

test("saving a token writes only the change, to the mode whose value is shown", async ({
  page,
}, info) => {
  await open(page, nightly);
  await expect(row(page, "spacing")).toContainText("20 px");
  await row(page, "spacing").click();
  await expect(page.getByText("Editing value for Night.")).toBeVisible();
  await expect(field(page, "Token value")).toHaveValue("20");
  await page.screenshot({ path: info.outputPath("night-editor.png") });
  await field(page, "Token name").fill("room");
  await button(page, "Close token editor").click();
  await expect(row(page, "spacing")).toContainText("room");

  const [renamed] = (await saved(page)).themeTokens ?? [];
  expect(renamed).toMatchObject({ value: 8, overrides: [{ modeId: night, value: 20 }] });

  await row(page, "spacing").click();
  await fillNumber(page, "24");
  await button(page, "Close token editor").click();
  await expect(row(page, "spacing")).toContainText("24 px");
  const [edited] = (await saved(page)).themeTokens ?? [];
  expect(edited).toMatchObject({ value: 8, overrides: [{ modeId: night, value: 24 }] });

  await row(page, "spacing").click();
  await button(page, "Reset to Base").click();
  await expect(row(page, "spacing")).toContainText("8 px");
});

test("a frame that opts out of the document's mode edits Base", async ({ page }) => {
  await open(page, nightly);
  await chooseLayer(page, button(page, "Card"), "Theme");
  await field(page, "Frame mode").selectOption("base");
  await expect(row(page, "spacing")).toContainText("8 px");
  await row(page, "spacing").click();
  await expect(field(page, "Token value")).toHaveValue("8");
  await fillNumber(page, "12");
  await button(page, "Close token editor").click();
  await expect(row(page, "spacing")).toContainText("12 px");
  const [token] = (await saved(page)).themeTokens ?? [];
  expect(token).toMatchObject({ value: 12, overrides: [{ modeId: night, value: 20 }] });
});

const pad = NumberVariableId.make("pad");

const inset = NumberVariableId.make("inset");

const numbered = file({
  numberVariables: [
    { id: pad, name: "Pad", value: 24 },
    { id: inset, name: "Inset", value: 24, alias: pad },
  ],
});

test("a linked number variable can be renamed and unlinked", async ({ page }) => {
  await open(page, numbered);
  await row(page, "number").filter({ hasText: "Inset" }).click();
  await field(page, "Token name").fill("Inner");
  await button(page, "Close token editor").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect((await saved(page)).numberVariables?.[1]).toEqual({
    id: inset,
    name: "Inner",
    value: 24,
    alias: pad,
  });

  await row(page, "number").filter({ hasText: "Inner" }).click();
  await field(page, "Alias of").selectOption({ label: "Independent" });
  await button(page, "Close token editor").click();
  await expect(field(page, "Token name")).toHaveCount(0);
  expect((await saved(page)).numberVariables?.[1]).toEqual({
    id: inset,
    name: "Inner",
    value: 24,
  });
});

test("changing a variable's kind keeps the other edits and names the links that end", async ({
  page,
}, info) => {
  await open(page, numbered);
  await row(page, "number").filter({ hasText: "Pad" }).click();
  await field(page, "Token name").fill("Card inset");
  await fillNumber(page, "40");
  await field(page, "Token kind").selectOption("spacing");
  await expect(field(page, "Token value")).toHaveValue("40");
  await expect(
    page.getByText("These variables stop following it and keep their values: Inset."),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("convert.png") });
  await button(page, "Close token editor").click();
  await expect(row(page, "spacing")).toContainText("Card inset");
  const converted = await saved(page);
  expect(converted.themeTokens).toMatchObject([{ kind: "spacing", name: "Card inset", value: 40 }]);
  expect(converted.numberVariables).toEqual([{ id: inset, name: "Inset", value: 40 }]);
  await button(page, "Undo").click();
  expect((await saved(page)).numberVariables).toEqual(numbered.numberVariables);
});

test("the token kind menu works with the keyboard", async ({ page }, info) => {
  await open(page, nightly);
  const add = button(page, "Add token");
  const menu = page.getByRole("menu", { name: "Token kinds" });
  const item = (name: string) => menu.getByRole("menuitem", { name, exact: true });

  await add.focus();
  await page.keyboard.press("ArrowDown");
  await expect(item("Color")).toBeFocused();
  await page.screenshot({ path: info.outputPath("kind-menu.png") });
  await page.keyboard.press("ArrowDown");
  await expect(item("Opacity")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item("Use starter theme")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(item("Color")).toBeFocused();
  await page.keyboard.type("rad");
  await expect(item("Radius")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field(page, "Token name")).toBeFocused();
  await expect(page.getByText("New Radius")).toBeVisible();
});

test("downloads a theme that Tailwind builds utilities and breakpoints from", async ({
  page,
}, info) => {
  const wide = ThemeTokenId.make("wide");

  await open(
    page,
    file({
      themeModes: [{ id: night, name: "Night" }],
      themeMode: night,
      themeTokens: [
        { id: wide, kind: "breakpoint", name: "wide", value: 900 },
        {
          id: ThemeTokenId.make("board"),
          kind: "breakpoint",
          name: "board",
          value: 900,
          alias: wide,
        },
        { id: ThemeTokenId.make("card"), kind: "radius", name: "card", value: 14 },
      ],
    }),
  );
  await expect(button(page, "Create theme mode")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("theme-actions.png") });
  const pending = page.waitForEvent("download");
  await button(page, "Download Tailwind theme CSS").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("Tokens.tailwind.css");
  await expect(page.locator("output.status")).toHaveText("Downloaded Tailwind theme CSS");
  const theme = await text(await download.createReadStream());

  const css = (await compile(theme + "\n@tailwind utilities;")).build([
    "rounded-card",
    "board:hidden",
  ]);

  expect(css).toContain("--radius-card: 14px");
  expect(css).toContain("border-radius: var(--radius-card)");
  expect(css).toMatch(/@media \(width >= 900px\)/);
});

test("a token linked on a component instance stays linked", async ({ page }) => {
  const large = ThemeTokenId.make("large");

  const base = file({
    themeTokens: [{ id: large, kind: "fontSize", name: "large", value: 40 }],
  });

  const design = await Effect.runPromise(
    changeComponent(base, { kind: "promote", id: card }).pipe(
      Effect.flatMap((promoted) =>
        changeComponent(promoted, {
          kind: "instantiate",
          id: LayerId.make("copy"),
          source: card,
          parent: null,
          x: 420,
          y: 0,
        }),
      ),
    ),
  );

  await open(page, design);
  await showTab(page, "Design");
  const inner = page.locator('[data-id="copy/title"]');
  await button(page, "Title").last().click();
  const select = field(page, "Font size token");
  await select.selectOption({ label: "large · 40 px" });
  await expect(select).toHaveValue(large);
  await expect(inner.locator(".copy")).toHaveCSS("font-size", "40px");
  await select.selectOption({ index: 0 });
  await expect(select).toHaveValue("");
  await expect(inner.locator(".copy")).toHaveCSS("font-size", "40px");
  await page.reload();
  await expect(inner.locator(".copy")).toHaveCSS("font-size", "40px");
  await expect(page.locator('[data-id="title"] .copy')).not.toHaveCSS("font-size", "40px");
});

test("an instance binds a size token, updates its size, keeps other links and resets width", async ({
  page,
}) => {
  const narrow = ThemeTokenId.make("narrow");
  const soft = ThemeTokenId.make("soft");

  const base = file({
    themeTokens: [
      { id: narrow, kind: "container", name: "narrow", value: 150 },
      { id: soft, kind: "opacity", name: "soft", value: 40 },
    ],
  });

  const design = await Effect.runPromise(
    changeComponent(base, { kind: "promote", id: card }).pipe(
      Effect.flatMap((promoted) =>
        changeComponent(promoted, {
          kind: "instantiate",
          id: LayerId.make("copy"),
          source: card,
          parent: null,
          x: 420,
          y: 0,
        }),
      ),
    ),
  );

  await open(page, design);
  await showTab(page, "Design");
  await button(page, "Card instance").click();
  await field(page, "Layer opacity token").selectOption({ label: "soft · 40%" });
  const copy = page.locator('[data-id="copy"]');
  await expect(copy).toHaveCSS("opacity", "0.4");

  await field(page, "Width token").selectOption({ label: "narrow · 150 px" });
  await expect(copy).toHaveCSS("width", "150px");
  await expect(page.locator('[data-id="card"]')).toHaveCSS("width", "320px");
  await expect(field(page, "Width token")).toHaveValue(narrow);

  await showTab(page, "Components");
  await page.getByRole("button", { name: /Reset width/ }).click();
  await expect(copy).toHaveCSS("width", "320px");
  await page.getByRole("button", { name: /Reset opacity/ }).click();
  await expect(copy).toHaveCSS("opacity", "1");
});
