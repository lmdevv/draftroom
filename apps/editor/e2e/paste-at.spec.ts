import { activePage, readDesign, LayerId, newLayer, type Sheet, type Layer } from "@draftroom/core";
import { Effect } from "effect";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";
import { menuItem, pick, savedText } from "./menu.ts";

const seal = {
  ...newLayer(LayerId.make("seal"), "Frame", { x: 0, y: 65, width: 80, height: 60 }),
  name: "Stamp",
  fill: "#fa8053",
  radius: 10,
};

const letter = {
  ...newLayer(LayerId.make("letter"), "Text", { x: 13, y: 12, width: 62, height: 38 }, seal.id),
  name: "Code",
  text: "AM",
  fontSize: 28,
  bold: true,
  fill: "#402538",
};

const board = {
  ...newLayer(LayerId.make("board"), "Frame", { x: 190, y: 0, width: 388, height: 240 }),
  name: "Postcard",
  fill: "#e5ede3",
  border: { color: "#a6c3c2", width: 5 },
  radius: 18,
};

const slot = {
  ...newLayer(LayerId.make("slot"), "Frame", { x: 55, y: 70, width: 116, height: 96 }, board.id),
  name: "Window",
  fill: "#33535b",
  radius: 14,
};

const inside = {
  ...newLayer(LayerId.make("core"), "Ellipse", { x: 23, y: 12, width: 70, height: 70 }, slot.id),
  name: "Disk",
  fill: "#83b7bf",
};

const other = {
  ...newLayer(
    LayerId.make("other"),
    "Rectangle",
    { x: 216, y: 70, width: 116, height: 96 },
    board.id,
  ),
  name: "Square",
  fill: "#e8c975",
  radius: 12,
};

const stripe = {
  ...other,
  id: LayerId.make("stripe"),
  name: "Stripe",
  x: 18,
  y: 28,
  width: 338,
  height: 12,
  fill: "#43837e",
};

const initial = [seal, letter, board, slot, other, inside, stripe];

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const node = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

const saved = (page: Page) => savedText(page);

const status = (page: Page) => page.locator("output.status");

const outlines = (page: Page) => page.locator(".bounds");

async function layers(page: Page) {
  const raw = await saved(page);

  if (raw === null) throw new Error("Missing saved fixture");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function open(page: Page, items: readonly Layer[] = initial) {
  const sheet: Sheet = { name: "Mail room", version: 1, layers: items };
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "mail.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await button(page, "Stamp").click();
  await page.keyboard.press("Control+c");
  await expect(status(page)).toHaveText("Copied layers");
}

async function center(item: Locator) {
  const b = await item.boundingBox();

  if (b === null) throw new Error("Missing layer bounds");

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function corner(item: Locator) {
  const b = await item.boundingBox();

  if (b === null) throw new Error("Missing layer bounds");

  return { x: b.x, y: b.y };
}

function stamps(page: Page) {
  return node(page, "board").locator(':scope > .contents > [data-name="Stamp"]');
}

test("paste on top repeats above the selection without disturbing sibling order", async ({
  page,
}, info) => {
  await open(page);
  const before = await saved(page);
  await button(page, "Window").click();
  await page.keyboard.press("Control+Shift+v");
  const placed = stamps(page);
  await expect(placed).toHaveCount(1);
  expect(await corner(placed)).toEqual(await corner(node(page, "slot")));
  await expect(outlines(page)).toHaveCount(1);
  await expect(node(page, "core")).toHaveCount(1);
  const first = await placed.getAttribute("data-id");
  await page.keyboard.press("Meta+Shift+v");
  await expect(placed).toHaveCount(2);
  await expect(outlines(page)).toHaveAttribute(
    "data-bounds",
    (await placed.last().getAttribute("data-id")) ?? "",
  );
  expect(await corner(placed.last())).toEqual(await corner(node(page, "slot")));
  const twice = await layers(page);
  const siblings = twice.filter((layer) => layer.parent === board.id);
  expect(siblings.map((item) => item.name)).toEqual([
    "Window",
    "Stamp",
    "Stamp",
    "Square",
    "Stripe",
  ]);
  expect(siblings[1]?.id).toBe(first);
  expect(siblings[2]?.id).not.toBe(first);
  expect(new Set(twice.map((item) => item.id)).size).toBe(11);
  await page.screenshot({ path: info.outputPath("at-overlay.png") });
  await page.keyboard.press("Control+z");
  await expect(placed).toHaveCount(1);
  await page.keyboard.press("Control+z");
  expect(await saved(page)).toBe(before);
  await page.keyboard.press("Control+Shift+z");
  await expect(placed).toHaveCount(1);
});

test("paste to replace honors each slot, ignores selected descendants and removes each old subtree once", async ({
  page,
}, info) => {
  await open(page);
  const before = await saved(page);
  await button(page, "Square").click();
  await button(page, "Window").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Disk").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Control+Shift+r");
  const placed = stamps(page);
  await expect(placed).toHaveCount(2);
  await expect(node(page, "slot")).toHaveCount(0);
  await expect(node(page, "other")).toHaveCount(0);
  await expect(node(page, "core")).toHaveCount(0);
  await expect(outlines(page)).toHaveCount(2);
  const after = await layers(page);
  const siblings = after.filter((item) => item.parent === board.id);
  expect(siblings.map((item) => item.name)).toEqual(["Stamp", "Stamp", "Stripe"]);
  expect(siblings[0]).toMatchObject({ x: 55, y: 70 });
  expect(siblings[1]).toMatchObject({ x: 216, y: 70 });
  expect(after.filter((item) => item.name === "Code").map((item) => item.parent)).toEqual([
    seal.id,
    siblings[0]?.id,
    siblings[1]?.id,
  ]);
  await page.screenshot({ path: info.outputPath("at-replace.png") });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Redo").click();
  await page.reload();
  expect(await layers(page)).toEqual(after);
});

test("context commands work at 125% under a rotated, scrolled frame with a border", async ({
  page,
}, info) => {
  await open(page, [
    seal,
    letter,
    { ...board, rotation: 18, overflow: "scroll" },
    { ...slot, y: 344, pins: { horizontal: "end", vertical: "center" } },
    inside,
    stripe,
  ]);
  await zoomBy(page, 1.25);
  await node(page, "board")
    .locator(":scope > .contents")
    .evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  await button(page, "Window").click();
  await node(page, "slot").click({ button: "right" });
  await expect(menuItem(page, "Paste on top")).toBeVisible();
  await page.screenshot({ path: info.outputPath("at-menu.png") });
  await pick(page, "Paste on top");
  const placed = stamps(page);
  await expect(placed).toHaveCount(1);

  const copy = (await layers(page)).find(
    (item) => item.parent === board.id && item.name === "Stamp",
  );

  expect(copy).toMatchObject({ x: 55, y: 344, pins: { horizontal: "end", vertical: "center" } });
  await page.screenshot({ path: info.outputPath("at-rotated.png") });
  await button(page, "Undo").click();
  await button(page, "Window").click();
  await node(page, "slot").click({ button: "right" });
  await pick(page, "Paste to replace");
  await expect(placed).toHaveCount(1);
  expect(
    (await layers(page)).find((item) => item.parent === board.id && item.name === "Stamp"),
  ).toMatchObject({ x: 55, y: 344, pins: { horizontal: "end", vertical: "center" } });
});

test("a row overlay stays out of flow while replacement occupies the target slot", async ({
  page,
}, info) => {
  await open(page, [
    seal,
    letter,
    {
      ...board,
      layout: { direction: "row", align: "center", justify: "start", gap: 16, padding: 14 },
    },
    slot,
    inside,
    other,
  ]);
  const before = await saved(page);
  const at = await corner(node(page, "slot"));
  const next = await center(node(page, "other"));
  await button(page, "Window").click();
  await page.keyboard.press("Control+Shift+v");
  await expect(stamps(page)).toHaveCount(1);
  expect(await corner(stamps(page))).toEqual(at);
  expect(await center(node(page, "other"))).toEqual(next);

  const pasted = () =>
    layers(page).then((items) =>
      items.find((item) => item.name === "Stamp" && item.parent === board.id),
    );

  expect(await pasted()).toMatchObject({ pins: { horizontal: "start", vertical: "start" } });
  await page.screenshot({ path: info.outputPath("at-flow.png") });
  await button(page, "Undo").click();
  await button(page, "Window").click();
  await page.keyboard.press("Meta+Shift+r");
  await expect(node(page, "slot")).toHaveCount(0);
  await expect(stamps(page)).toHaveCount(1);
  expect((await pasted())?.pins).toBeNull();
  expect(await center(node(page, "other"))).toEqual({
    ...next,
    x: next.x - (slot.width - seal.width),
  });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("denied clipboard access preserves both the document and the undo stack", async ({ page }) => {
  await page.route("/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "permissions-policy": "clipboard-read=()" },
    });
  });
  await open(page);
  const before = await saved(page);
  await button(page, "Square").click();
  await page.keyboard.press("Control+Shift+r");
  await expect(status(page)).toHaveText("Clipboard unavailable. Nothing pasted.");
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("an outstanding read cannot replace a later selection or the old one", async ({ page }) => {
  await open(page);
  const before = await saved(page);
  await button(page, "Window").click();
  await page.evaluate(() => {
    const read = navigator.clipboard.read.bind(navigator.clipboard);
    Object.defineProperty(navigator.clipboard, "read", {
      configurable: true,
      value: async () => {
        const items = await read();
        document.body.dataset.read = "pending";
        await new Promise<void>((resolve) =>
          window.addEventListener("release-read", () => resolve(), { once: true }),
        );

        return items;
      },
    });
  });
  await page.keyboard.press("Control+Shift+r");
  await expect(page.locator("body")).toHaveAttribute("data-read", "pending");
  await button(page, "Square").click();
  await page.evaluate(() => window.dispatchEvent(new Event("release-read")));
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(button(page, "Square")).toHaveAttribute("aria-pressed", "true");
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("replacement rejects partial input and accepts the HTML clipboard rendition", async ({
  page,
}) => {
  await open(page);
  const before = await saved(page);
  await button(page, "Square").click();

  async function reject(value: string, message: string) {
    await page.evaluate((text) => navigator.clipboard.writeText(text), value);
    await page.keyboard.press("Control+Shift+r");
    await expect(status(page)).toHaveText(message);
    await expect(button(page, "Square")).toHaveAttribute("aria-pressed", "true");
    expect(await saved(page)).toBe(before);
  }

  await reject("Parcel", "Copy layers, HTML or SVG before pasting.");
  await reject('<svg><path d="M0 0Q"/></svg>', "Invalid or unsupported SVG. No layers changed.");
  await reject("Draftroom layers v1\n[]", "Invalid Draftroom layers. Nothing pasted.");
  await reject(
    "<div>Parcel<canvas></canvas></div>",
    "Cannot paste incomplete or protected markup here.",
  );

  await page.evaluate(() =>
    navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob(["Parcel"], { type: "text/plain" }),
        "text/html": new Blob(
          ['<div layer-name="Badge" style="width:44px;height:36px;background:#efac26"></div>'],
          { type: "text/html" },
        ),
      }),
    ]),
  );
  await page.keyboard.press("Control+Shift+r");
  await expect(button(page, "Badge")).toHaveAttribute("aria-pressed", "true");
  expect((await layers(page)).find((item) => item.name === "Badge")).toMatchObject({
    x: 216,
    y: 70,
    width: 44,
    height: 36,
    parent: board.id,
  });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("paste as plain text remains native while editing a layer name", async ({ page }) => {
  await open(page);
  await button(page, "Square").click();
  const before = await saved(page);
  const name = page.getByLabel("Layer name", { exact: true });
  await page.evaluate(() => navigator.clipboard.writeText("Envelope"));
  await name.selectText();

  if (process.platform === "darwin") {
    // Headless macOS Chromium binds native input paste to Meta+v; verify Meta+Shift+v never triggers canvas paste-on-top either.
    await name.press("Meta+Shift+v");
    await expect(stamps(page)).toHaveCount(0);
    await name.press("Meta+v");
  } else {
    await name.press("Control+Shift+v");
  }

  await expect(name).toHaveValue("Envelope");
  await name.press("Escape");
  expect(await saved(page)).toBe(before);
  await expect(stamps(page)).toHaveCount(0);
});

test("two copied roots keep their relative positions from the corner they replace", async ({
  page,
}) => {
  await open(page);
  await button(page, "Square").click();
  await button(page, "Window").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Control+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("Square");
  await button(page, "Stamp").click();
  await page.keyboard.press("Control+Shift+r");
  await expect(node(page, "seal")).toHaveCount(0);
  const roots = (await layers(page)).filter((item) => item.parent === null);
  expect(roots.map((item) => item.name)).toEqual(["Window", "Square", "Postcard"]);
  expect(roots[0]).toMatchObject({ x: 0, y: 65 });
  expect(roots[1]).toMatchObject({ x: 161, y: 65 });
  await expect(outlines(page)).toHaveCount(2);
});

test("protected content blocks the entire replacement but allows a sibling overlay", async ({
  page,
}) => {
  await open(page, [seal, letter, board, slot, other, { ...inside, locked: true }, stripe]);
  const before = await saved(page);
  await button(page, "Square").click();
  await button(page, "Window").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Control+Shift+r");
  await expect(status(page)).toHaveText(
    "Cannot replace a layer containing locked or hidden descendants",
  );
  expect(await saved(page)).toBe(before);
  await page.keyboard.press("Control+Shift+v");
  await expect(stamps(page)).toHaveCount(2);
  await expect(node(page, "core")).toBeVisible();
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("a clipboard with only readText can still paste a native branch", async ({ page }) => {
  await open(page);
  await button(page, "Square").click();
  await page.evaluate(() =>
    Object.defineProperty(navigator.clipboard, "read", { configurable: true, value: undefined }),
  );
  await page.keyboard.press("Control+Shift+v");
  await expect(stamps(page)).toHaveCount(1);
  expect(await corner(stamps(page))).toEqual(await corner(node(page, "other")));
});

test("paste to replace loads images and leaves the target alone when one cannot load", async ({
  page,
}) => {
  await open(page);
  const before = await saved(page);

  async function replaceWith(html: string) {
    await page.evaluate(
      (markup) =>
        navigator.clipboard.write([
          new ClipboardItem({ "text/html": new Blob([markup], { type: "text/html" }) }),
        ]),
      html,
    );
    await button(page, "Window").click();
    await page.keyboard.press("Control+Shift+r");
  }

  await replaceWith('<img layer-name="Absent" src="http://127.0.0.1:9/absent.png">');
  await expect(status(page)).toHaveText(
    "Could not load 1 image (Absent) because its local server did not answer or does not allow access; start the server and let it send an Access-Control-Allow-Origin header, or upload the image file.",
  );
  expect(await saved(page)).toBe(before);

  const badge = '<span style="padding:2px 6px;background:#dbeafe">New</span>';
  await replaceWith(`<p style="width:120px;margin:0">Some words ${badge} that go on and on</p>`);
  await expect(status(page)).toContainText(
    "Wrapped text around inline boxes was split into editable lines",
  );
  await page.keyboard.press("Control+z");
  expect(await saved(page)).toBe(before);

  await replaceWith(
    '<img layer-name="Dot" style="width:40px;height:40px" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==">',
  );
  await expect(page.locator('[data-name="Dot"]')).toHaveCSS(
    "background-image",
    /data:image\/png;base64,/,
  );
  await expect(node(page, "slot")).toHaveCount(0);
});
