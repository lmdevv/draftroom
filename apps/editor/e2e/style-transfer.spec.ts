import {
  activePage,
  ColorTokenId,
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  ThemeModeId,
  type DesignFile,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { Effect } from "effect";
import { expect, test, type Page } from "@playwright/test";
import { menuItem, pick } from "./menu.ts";

const poster = {
  ...newLayer(LayerId.make("poster"), "Frame", { x: 0, y: 0, width: 554, height: 340 }),
  name: "Studio",
  fill: "#fbf2dc",
  radius: 20,
};

const title: Layer = {
  ...newLayer(
    LayerId.make("headline"),
    "Text",
    { x: 28, y: 38, width: 230, height: 65 },
    poster.id,
  ),
  name: "Slogan",
  text: "Folio",
  fontSize: 42,
  bold: true,
  fill: "#124541",
  opacity: 0.82,
  typography: {
    family: "serif",
    weight: 700,
    italic: true,
    align: "center",
    lineHeight: "1.2",
    letterSpacing: "2px",
    transform: "uppercase",
    decoration: "none",
    overflow: "visible",
    lines: 2,
  },
  textStroke: { width: 1, color: "#27655a" },
  border: { width: 2, color: "#ce7144" },
};

const price: Layer = {
  ...newLayer(LayerId.make("price"), "Text", { x: 286, y: 38, width: 236, height: 68 }, poster.id),
  name: "City",
  text: "Lima",
  fill: "#934424",
  fontSize: 28,
  bold: false,
  border: { width: 1, color: "#d0bb93" },
};

const cover = {
  ...newLayer(
    LayerId.make("cover"),
    "Rectangle",
    { x: 28, y: 140, width: 148, height: 156 },
    poster.id,
  ),
  name: "Cover",
  radius: 24,
  fill: "#f88a54",
  border: { width: 5, color: "#124541" },
  opacity: 0.9,
};

const spine = {
  ...newLayer(
    LayerId.make("spine"),
    "Rectangle",
    { x: 204, y: 140, width: 130, height: 156 },
    poster.id,
  ),
  name: "Spine",
  radius: 5,
  fill: "#619c9a",
  rotation: 4,
};

const dot = {
  ...newLayer(
    LayerId.make("dot"),
    "Ellipse",
    { x: 364, y: 140, width: 154, height: 154 },
    poster.id,
  ),
  name: "Seal",
  fill: "#e6c278",
};

const items = [poster, title, price, cover, spine, dot];

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const node = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

const status = (page: Page) => page.locator("output.status");

const saved = (page: Page) => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

const copyKey = "Meta+Alt+c";

const pasteKey = "Meta+Alt+v";

async function open(page: Page, artwork: readonly Layer[] = items) {
  const sheet: Sheet = { name: "Edition", version: 1, layers: artwork };
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "edition.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Studio")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function layers(page: Page) {
  const raw = await saved(page);

  if (raw === null) throw new Error("Missing autosave");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

/** A document with these layers on one page. */
function fileOf(name: string, artwork: readonly Layer[]): DesignFile {
  const blank = fromSheet({ version: 1, name, layers: [] });

  return { ...blank, pages: [{ ...blank.pages[0], layers: artwork }] };
}

/** One linked color on the fill, the border and the shadow. */
const onAllThree = (color: string, token?: ColorTokenId) => [0, 1, 2].map(() => [color, token]);

async function copy(page: Page, name: string, key = copyKey) {
  await button(page, name).click();
  await page.keyboard.press(key);
  await expect(status(page)).toHaveText("Copied styles");
}

test("text styles travel as a snapshot without copying content, names, IDs or dimensions", async ({
  page,
}, info) => {
  await open(page);
  const before = await saved(page);
  await copy(page, "Slogan");
  const payload = await clipboard(page);
  expect(payload).toMatch(/^Draftroom styles v1\r?\n/);
  expect(payload).not.toMatch(/Folio|headline|Slogan|Studio|"widthSizing"|"x"|"parent"/);
  await button(page, "City").click();
  await page.screenshot({ path: info.outputPath("st-before.png") });
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Pasted styles");
  const styled = node(page, "price");
  await expect(styled).toHaveText(price.text);
  await expect(styled).toHaveCSS("font-size", "42px");
  await expect(styled.locator(".copy")).toHaveCSS("font-style", "italic");
  await expect(styled).toHaveCSS("-webkit-text-stroke-width", "1px");
  await expect(styled).toHaveCSS("border-top-width", "2px");
  await expect(button(page, "City")).toHaveAttribute("aria-pressed", "true");
  expect((await layers(page))[2]).toEqual({
    ...price,
    bold: title.bold,
    fontSize: title.fontSize,
    typography: title.typography,
    fill: title.fill,
    opacity: title.opacity,
    border: title.border,
    textStroke: title.textStroke,
  });
  await page.screenshot({ path: info.outputPath("st-after.png") });
  const after = await saved(page);
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Styles already match");
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Redo").click();
  await page.reload();
  expect(await saved(page)).toBe(after);
  await expect(styled).toHaveText("Lima");
});

test("one mixed paste crosses shape and text kinds without changing geometry or a locked target", async ({
  page,
}, info) => {
  const locked = { ...title, locked: true };
  await open(page, [poster, locked, price, cover, spine, dot]);
  const before = await saved(page);
  await copy(page, "Cover", "Alt+Shift+c");
  await button(page, "City").click();
  await button(page, "Spine").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Seal").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Slogan").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Alt+Shift+v");
  await expect(status(page)).toHaveText("Pasted styles");
  const common = { fill: cover.fill, opacity: cover.opacity };
  expect(await layers(page)).toEqual([
    poster,
    locked,
    { ...price, ...common, textStroke: cover.border },
    cover,
    { ...spine, ...common, border: cover.border, radius: cover.radius },
    { ...dot, ...common, border: cover.border },
  ]);
  await expect(node(page, "price")).toHaveCSS("font-size", "28px");
  await expect(node(page, "price").locator(".copy")).toHaveCSS("paint-order", "stroke");
  await expect(node(page, "price")).toHaveCSS("-webkit-text-stroke-width", "5px");
  await expect(node(page, "price")).toHaveCSS("border-top-width", "1px");
  await expect(node(page, "spine")).toHaveCSS("border-radius", "24px");
  await expect(node(page, "dot")).toHaveCSS("border-radius", "50%");
  await page.screenshot({ path: info.outputPath("st-mixed.png") });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("copy and paste are available in the selected layer menu", async ({ page }, info) => {
  await open(page);
  const menu = page.getByRole("menu", { name: "Layer menu" });
  await button(page, "Slogan").click();
  await node(page, "headline").click({ button: "right" });
  await expect(menuItem(page, "Copy styles")).toBeVisible();
  await page.screenshot({ path: info.outputPath("st-menu.png") });
  await pick(page, "Copy styles");
  await expect(status(page)).toHaveText("Copied styles");
  await button(page, "Spine").click();
  await node(page, "spine").click({ button: "right" });
  await pick(page, "Paste styles");
  await expect(menu).toHaveCount(0);
  await expect(status(page)).toHaveText("Pasted styles");
  expect((await layers(page))[4]).toEqual({
    ...spine,
    fill: title.fill,
    opacity: title.opacity,
    border: title.textStroke,
  });
});

test("inspector styles survive deletion and paste across documents without replacing layout or text", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Cover").click();
  await button(page, "Copy styles").click();
  await expect(status(page)).toHaveText("Copied styles");
  await button(page, "Delete").click();
  await expect(button(page, "Cover")).toHaveCount(0);

  const destination: Layer = {
    ...poster,
    id: LayerId.make("ticket"),
    name: "Ticket",
    width: 410,
    height: 164,
    widthSizing: { mode: "fixed", min: 230, max: 540 },
    layout: { direction: "row", gap: 10, padding: 20, align: "center", justify: "start" },
    overflow: "scroll",
  };

  const child: Layer = {
    ...price,
    parent: destination.id,
    widthSizing: { mode: "fill", min: 20, max: null },
  };

  const sheet: Sheet = { name: "Second edition", version: 1, layers: [destination, child] };
  await page.getByLabel("Open file").setInputFiles({
    name: "second.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await button(page, "Ticket").click();
  const before = await saved(page);
  await button(page, "Paste styles").click();
  await expect(status(page)).toHaveText("Pasted styles");
  expect(await layers(page)).toEqual([
    {
      ...destination,
      fill: cover.fill,
      opacity: cover.opacity,
      border: cover.border,
      radius: cover.radius,
    },
    child,
  ]);
  await expect(node(page, "price")).toHaveText("Lima");
  await page.screenshot({ path: info.outputPath("st-frame.png") });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("copied styles keep their color tokens in one file and only the colors in another", async ({
  page,
}, info) => {
  const sea = ColorTokenId.make("sea");
  const night = ThemeModeId.make("night");
  const box = { x: 40, y: 40, width: 120, height: 80 };
  const link = { color: "#22646f", colorToken: sea };

  const source: Layer = {
    ...newLayer(LayerId.make("source"), "Rectangle", box),
    name: "Source",
    fill: link.color,
    fillToken: sea,
    border: { width: 4, ...link },
    shadows: [
      { ...link, inset: false, visible: true, x: 0, y: 6, blur: 0, spread: 0, opacity: 0.5 },
    ],
  };

  const day: Layer = {
    ...newLayer(LayerId.make("day"), "Ellipse", { ...box, x: 200 }),
    name: "Day",
  };

  const room: Layer = {
    ...newLayer(LayerId.make("room"), "Frame", { ...box, x: 360, width: 200, height: 160 }),
    name: "Room",
    themeMode: night,
  };

  const lamp: Layer = {
    ...newLayer(LayerId.make("lamp"), "Rectangle", box, room.id),
    name: "Lamp",
  };

  const tinted: DesignFile = {
    ...fileOf("Tinted", [source, day, room, lamp]),
    themeModes: [{ id: night, name: "Night" }],
    colorTokens: [
      {
        id: sea,
        name: "Sea",
        value: "#22646f",
        overrides: [{ modeId: night, value: "#9fe0ea" }],
      },
    ],
  };

  const load = async (design: DesignFile, shown: string) => {
    await page.getByLabel("Open file").setInputFiles({
      name: "design.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(design)),
    });
    await expect(button(page, shown)).toBeVisible();
  };

  const paints = async (id: string) => {
    const found = (await layers(page)).find((layer) => layer.id === id);

    return [
      [found?.fill, found?.fillToken],
      [found?.border?.color, found?.border?.colorToken],
      [found?.shadows?.[0]?.color, found?.shadows?.[0]?.colorToken],
    ];
  };

  await open(page);
  await load(tinted, "Lamp");
  await copy(page, "Source");
  const before = await saved(page);
  await button(page, "Day").click();
  await button(page, "Lamp").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Pasted styles");
  expect(await paints("day")).toEqual(onAllThree("#22646f", sea));
  expect(await paints("lamp")).toEqual(onAllThree("#9fe0ea", sea));
  await page.screenshot({ path: info.outputPath("st-tokens.png") });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);

  await load(fileOf("Elsewhere", [day]), "Day");
  await button(page, "Day").click();
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Pasted styles");
  expect(await paints("day")).toEqual(onAllThree("#22646f"));
});

test("an invalid or unrelated payload cannot replace styles or consume undo", async ({ page }) => {
  await open(page);
  const before = await saved(page);
  await copy(page, "Cover");
  const valid = await clipboard(page);
  await button(page, "Spine").click();
  await page.evaluate(
    (value) => navigator.clipboard.writeText(value),
    valid.replace("{", '{"text":"Injected",'),
  );
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Copy valid Draftroom styles before pasting.");
  expect(await saved(page)).toBe(before);
  await page.keyboard.press("Control+c");
  await expect(status(page)).toHaveText("Copied layers");
  await button(page, "Paste styles").click();
  await expect(status(page)).toHaveText("Copy valid Draftroom styles before pasting.");
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("clipboard denial reports each failed action without changing artwork", async ({ page }) => {
  await page.route("/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        "permissions-policy": "clipboard-read=(), clipboard-write=()",
      },
    });
  });
  await open(page);
  const before = await saved(page);
  await button(page, "Cover").click();
  await page.keyboard.press(copyKey);
  await expect(status(page)).toHaveText("Clipboard unavailable. Layers unchanged.");
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Clipboard unavailable. Nothing pasted.");
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("a delayed paste cannot change an abandoned selection or the new one", async ({ page }) => {
  await open(page);
  await copy(page, "Cover");
  await button(page, "Spine").click();
  const before = await saved(page);
  await page.evaluate(() => {
    const read = navigator.clipboard.readText.bind(navigator.clipboard);
    Object.defineProperty(navigator.clipboard, "readText", {
      configurable: true,
      value: async () => {
        const text = await read();
        document.body.dataset.styles = "pending";
        await new Promise<void>((resolve) =>
          window.addEventListener("release-styles", () => resolve(), { once: true }),
        );
        document.body.dataset.styles = "done";

        return text;
      },
    });
  });
  await page.keyboard.press(pasteKey);
  await expect(page.locator("body")).toHaveAttribute("data-styles", "pending");
  await button(page, "City").click();
  await page.evaluate(() => window.dispatchEvent(new Event("release-styles")));
  await expect(page.locator("body")).toHaveAttribute("data-styles", "done");
  await expect(button(page, "City")).toHaveAttribute("aria-pressed", "true");
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("a multi-selection accepts styles in the inspector and Ctrl Alt V still distributes", async ({
  page,
}, info) => {
  const first = { ...cover, y: 5, height: 44 };
  const second = { ...spine, rotation: 0, y: 72, height: 44 };
  const third = { ...dot, y: 243, height: 44 };
  await open(page, [poster, first, second, third, title]);
  await copy(page, "Slogan");
  const payload = await clipboard(page);
  const before = await saved(page);
  await button(page, "Cover").click();
  await button(page, "Spine").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Seal").click({ modifiers: ["ControlOrMeta"] });
  await expect(button(page, "Copy styles")).toBeDisabled();
  await page.keyboard.press(copyKey);
  expect(await clipboard(page)).toBe(payload);
  await page.keyboard.press("Control+Alt+v");
  expect((await layers(page))[2]).toEqual({ ...second, y: 124 });
  await button(page, "Paste styles").click();
  await expect(status(page)).toHaveText("Pasted styles");
  expect((await layers(page))[2]).toEqual({
    ...second,
    y: 124,
    fill: title.fill,
    opacity: title.opacity,
    border: title.textStroke,
  });
  await page.screenshot({ path: info.outputPath("st-distribute.png") });
  await button(page, "Undo").click();
  expect((await layers(page))[2]).toEqual({ ...second, y: 124 });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("style transfer leaves name fields, inline text, repeated keys and active canvas gestures alone", async ({
  page,
}) => {
  await open(page);
  await copy(page, "Cover");
  const before = await saved(page);
  const payload = await clipboard(page);
  await button(page, "City").click();
  const name = page.getByLabel("Layer name", { exact: true });
  await name.focus();
  await name.press(pasteKey);
  await name.press(copyKey);
  await name.press("Escape");
  await node(page, "price").dblclick();
  const input = page.getByLabel("Edit on canvas");
  await input.press(pasteKey);
  await expect(input).toHaveValue("Lima");
  await input.press("Escape");
  await page.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "v",
        code: "KeyV",
        altKey: true,
        metaKey: true,
        cancelable: true,
        repeat: true,
      }),
    ),
  );
  await node(page, "price").hover();
  await page.mouse.down();
  await page.keyboard.press(copyKey);
  await page.keyboard.press(pasteKey);
  await page.mouse.up();
  expect(await clipboard(page)).toBe(payload);
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("a menu shortcut pastes disabled paints while preserving editable settings", async ({
  page,
}) => {
  const muted = { ...cover, fillEnabled: false, border: { ...cover.border, enabled: false } };
  await open(page, [poster, muted, spine]);
  const before = await saved(page);
  await copy(page, "Cover");
  await button(page, "Spine").click();
  await node(page, "spine").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Layer menu" });
  await expect(menu).toBeVisible();
  await page.keyboard.press(pasteKey);
  await expect(menu).toHaveCount(0);
  await expect(status(page)).toHaveText("Pasted styles");
  const target = node(page, "spine");
  await expect(target).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(target).toHaveCSS("border-top-width", "0px");
  await button(page, "Show fill").click();
  await button(page, "Show border").click();
  await expect(target).toHaveCSS("background-color", "rgb(248, 138, 84)");
  await expect(target).toHaveCSS("border-top-width", "5px");
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("unstyled text clears an old outline and typography without clearing its words", async ({
  page,
}) => {
  const plain = {
    ...newLayer(
      LayerId.make("plain"),
      "Text",
      { x: 290, y: 40, width: 180, height: 68 },
      poster.id,
    ),
    name: "Plain",
    text: "Book",
    fontSize: 27,
    fill: "#92321a",
  };

  await open(page, [poster, title, plain]);
  const before = await saved(page);
  await copy(page, "Plain");
  await button(page, "Slogan").click();
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Pasted styles");
  const target = node(page, "headline");
  await expect(target).toHaveCSS("border-top-width", "0px");
  await expect(target).toHaveCSS("-webkit-text-stroke-width", "0px");
  await expect(target.locator(".copy")).toHaveCSS("font-style", "normal");
  await expect(target).toHaveText("Folio");
  expect((await layers(page))[1]).toEqual({
    ...plain,
    id: title.id,
    text: title.text,
    name: title.name,
    x: title.x,
    y: title.y,
    width: title.width,
    height: title.height,
  });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("a protected branch and a group cannot provide styles or change the clipboard", async ({
  page,
}) => {
  const folder: Layer = {
    ...poster,
    id: LayerId.make("group"),
    name: "Bundle",
    group: true,
    x: 590,
    width: 120,
    height: 150,
  };

  const child = {
    ...spine,
    id: LayerId.make("wrapped"),
    parent: folder.id,
    name: "Divider",
    x: 20,
    y: 18,
    width: 40,
    height: 90,
  };

  const hidden = { ...dot, hidden: true };
  await open(page, [
    { ...poster, locked: true },
    price,
    hidden,
    folder,
    child,
    { ...cover, parent: null, x: 740 },
  ]);
  await copy(page, "Cover");
  const payload = await clipboard(page);
  const before = await saved(page);
  await button(page, "City").click();
  await page.keyboard.press(copyKey);
  await button(page, "Seal").click();
  await page.keyboard.press(pasteKey);
  await button(page, "Bundle").click();
  await page.keyboard.press(copyKey);
  await page.keyboard.press(pasteKey);
  await expect(button(page, "Copy styles")).toHaveCount(0);
  expect(await clipboard(page)).toBe(payload);
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("transfers dashed border, shadow, filters, opacity and blend across box-to-box, box-to-text and text-to-box without geometry or flex layout", async ({
  page,
}) => {
  const boxFilters = [
    {
      kind: "blur" as const,
      target: "layer" as const,
      visible: true,
      value: 4,
      unit: "px" as const,
    },
    {
      kind: "contrast" as const,
      target: "layer" as const,
      visible: true,
      value: 120,
      unit: "%" as const,
    },
  ];

  const boxShadows = [
    {
      x: 0,
      y: 6,
      blur: 14,
      spread: 0,
      inset: false,
      visible: true,
      color: "#102030",
      opacity: 0.35,
    },
  ];

  const sourceBox: Layer = {
    ...newLayer(LayerId.make("src-box"), "Frame", { x: 20, y: 20, width: 280, height: 180 }),
    name: "Studio",
    fill: "#f88a54",
    border: { width: 4, style: "dashed", color: "#124541", enabled: true },
    radius: 18,
    shadows: boxShadows,
    filters: boxFilters,
    opacity: 0.8,
    blendMode: "multiply",
    layout: { direction: "column", gap: 12, padding: 10, align: "start", justify: "start" },
    overflow: "hidden",
  };

  const targetBox: Layer = {
    ...newLayer(LayerId.make("dst-box"), "Frame", { x: 340, y: 40, width: 160, height: 90 }),
    name: "Card",
    fill: "#ffffff",
    radius: 4,
    layout: { direction: "row", gap: 6, padding: 16, align: "center", justify: "space-between" },
    overflow: "visible",
  };

  const targetText: Layer = {
    ...newLayer(LayerId.make("dst-text"), "Text", { x: 340, y: 160, width: 190, height: 50 }),
    name: "Label",
    text: "Keep words",
    fill: "#22222a",
    fontSize: 24,
    bold: false,
    border: { width: 1, color: "#cccccc", enabled: true },
  };

  const textFilters = [
    {
      kind: "hue-rotate" as const,
      target: "layer" as const,
      visible: true,
      value: 60,
      unit: "deg" as const,
    },
  ];

  const sourceText: Layer = {
    ...newLayer(LayerId.make("src-text"), "Text", { x: 20, y: 230, width: 240, height: 60 }),
    name: "Quote",
    text: "Source",
    fill: "#184f45",
    opacity: 0.85,
    blendMode: "screen",
    filters: textFilters,
    shadows: boxShadows,
    textStroke: { width: 2, color: "#e6b85c", enabled: true },
    fontSize: 36,
    bold: true,
  };

  await open(page, [sourceBox, targetBox, targetText, sourceText]);
  const initial = await saved(page);

  // Box -> Box
  await copy(page, "Studio");
  await button(page, "Card").click();
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Pasted styles");

  const cardNode = node(page, "dst-box");
  await expect(cardNode).toHaveCSS("background-color", "rgb(248, 138, 84)");
  await expect(cardNode).toHaveCSS("border-top-width", "4px");
  await expect(cardNode).toHaveCSS("border-top-style", "dashed");
  await expect(cardNode).toHaveCSS("border-top-color", "rgb(18, 69, 65)");
  await expect(cardNode).toHaveCSS("border-radius", "18px");
  await expect(cardNode).toHaveCSS("opacity", "0.8");
  await expect(cardNode).toHaveCSS("mix-blend-mode", "multiply");
  await expect(cardNode).toHaveCSS("filter", "blur(4px) contrast(1.2)");
  await expect(cardNode).toHaveCSS("width", "160px");
  await expect(cardNode).toHaveCSS("height", "90px");
  await expect(cardNode).toHaveCSS("left", "340px");
  await expect(cardNode).toHaveCSS("top", "40px");
  await expect(cardNode.locator(":scope > .contents")).toHaveCSS("flex-direction", "row");
  await expect(cardNode.locator(":scope > .contents")).toHaveCSS("gap", "6px");
  await expect(cardNode.locator(":scope > .contents")).toHaveCSS("padding", "16px");
  await expect(cardNode.locator(":scope > .contents")).toHaveCSS("overflow", "visible");

  expect((await layers(page))[1]).toEqual({
    ...targetBox,
    fill: sourceBox.fill,
    border: sourceBox.border,
    radius: 18,
    shadows: boxShadows,
    filters: boxFilters,
    opacity: 0.8,
    blendMode: "multiply",
  });

  // Box -> Text
  await button(page, "Label").click();
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Pasted styles");
  const labelNode = node(page, "dst-text");
  await expect(labelNode).toHaveText("Keep words");
  await expect(labelNode).toHaveCSS("color", "rgb(248, 138, 84)");
  await expect(labelNode).toHaveCSS("opacity", "0.8");
  await expect(labelNode).toHaveCSS("mix-blend-mode", "multiply");
  await expect(labelNode).toHaveCSS("filter", "blur(4px) contrast(1.2)");
  await expect(labelNode).toHaveCSS("-webkit-text-stroke-width", "4px");
  await expect(labelNode).toHaveCSS("font-size", "24px");

  expect((await layers(page))[2]).toEqual({
    ...targetText,
    fill: sourceBox.fill,
    opacity: 0.8,
    blendMode: "multiply",
    filters: boxFilters,
    shadows: boxShadows,
    textStroke: { width: 4, color: "#124541", enabled: true },
  });

  // Undo back to initial state (two pastes -> two undos)
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(initial);

  // Text -> Box
  await copy(page, "Quote");
  await button(page, "Card").click();
  await page.keyboard.press(pasteKey);
  await expect(status(page)).toHaveText("Pasted styles");
  await expect(cardNode).toHaveCSS("background-color", "rgb(24, 79, 69)");
  await expect(cardNode).toHaveCSS("opacity", "0.85");
  await expect(cardNode).toHaveCSS("mix-blend-mode", "screen");
  await expect(cardNode).toHaveCSS("filter", "hue-rotate(60deg)");
  await expect(cardNode).toHaveCSS("border-top-width", "2px");
  await expect(cardNode).toHaveCSS("border-radius", "4px");
  await expect(cardNode).toHaveCSS("width", "160px");
  await expect(cardNode.locator(":scope > .contents")).toHaveCSS("flex-direction", "row");

  expect((await layers(page))[1]).toEqual({
    ...targetBox,
    fill: sourceText.fill,
    opacity: 0.85,
    blendMode: "screen",
    filters: textFilters,
    shadows: boxShadows,
    border: sourceText.textStroke,
  });
});
