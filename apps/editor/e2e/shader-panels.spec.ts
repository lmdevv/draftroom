import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  activePage,
  ColorTokenId,
  defaultShaderFill,
  fromSheet,
  isShaderFill,
  LayerId,
  newLayer,
  readDesign,
  withShaderColorToken,
  writeDesign,
  type DesignFile,
  type Fill,
  type Layer,
  type ShaderFill,
} from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { inOrder } from "./mcp-client.ts";

const ink = ColorTokenId.make("ink");

const stripes = LayerId.make("stripes");

const picture = LayerId.make("picture");

const card = LayerId.make("card");

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const layer = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

const gallery = (page: Page) => page.getByRole("dialog", { name: "Shader library" });

const tile = (page: Page, kind: string) => page.locator('[data-shader-option="' + kind + '"]');

const still = (fill: ShaderFill): ShaderFill => ({ ...fill, paused: true });

const mesh = still({
  ...defaultShaderFill("mesh-gradient"),
  colors: ["#0000ff80", "#00ff00", "#ffffff"],
});

const rectangle = (id: LayerId, name: string, x: number, fill: Fill): Layer => ({
  ...newLayer(id, "Rectangle", { x, y: 0, width: 200, height: 150 }),
  name,
  fill,
});

const recolor = async (page: Page, value: string) => {
  await button(page, "Swatch").click();
  await button(page, "Edit color token").click();
  await field(page, "Token hex").fill(value);
  await field(page, "Token hex").press("Enter");
  await button(page, "Save token").click();
  await button(page, "Stripes").click();
};

function designOf(...layers: readonly Layer[]): DesignFile {
  const file = fromSheet({ version: 1, name: "Panels", layers: [] });

  return {
    ...file,
    pages: [{ ...file.pages[0], layers }],
    colorTokens: [{ id: ink, name: "Ink", value: "#0000ff" }],
  };
}

async function open(page: Page, design: DesignFile, choose?: string) {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "panels.json",
    mimeType: "application/json",
    buffer: Buffer.from(Effect.runSync(writeDesign(design))),
  });

  if (choose !== undefined) await button(page, choose).click();
}

/** The document as the browser saved it. */
const savedText = (page: Page) =>
  page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

async function savedLayer(page: Page, id: LayerId): Promise<Layer> {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Expected a saved design");
  const found = activePage(Effect.runSync(readDesign(raw))).layers.find((item) => item.id === id);

  if (found === undefined) throw new Error("Expected layer " + id);

  return found;
}

async function savedShader(page: Page, id: LayerId): Promise<ShaderFill> {
  const { fill } = await savedLayer(page, id);

  if (!isShaderFill(fill)) throw new Error("Expected a shader fill");

  return fill;
}

async function boxOf(target: Locator) {
  const box = await target.boundingBox();

  if (box === null) throw new Error("Expected a visible element");

  return box;
}

/** Where the thumb of a range input stands for a value. The thumb stays inside the track. */
async function thumbAt(slider: Locator, value: number) {
  await slider.scrollIntoViewIfNeeded();
  const box = await boxOf(slider);

  const range = await slider.evaluate((node) => {
    if (!(node instanceof HTMLInputElement)) throw new Error("Expected a slider");

    return { min: Number(node.min), max: Number(node.max) };
  });

  const thumb = 14;
  const share = (value - range.min) / (range.max - range.min);

  return { x: box.x + thumb / 2 + share * (box.width - thumb), y: box.y + box.height / 2 };
}

/** A picture with an orange left half and a teal right half, drawn in the page. */
const twoColorPicture = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 60;
    const context = canvas.getContext("2d");

    if (context === null) throw new Error("No canvas");
    context.fillStyle = "#ff8800";
    context.fillRect(0, 0, 40, 60);
    context.fillStyle = "#008080";
    context.fillRect(40, 0, 40, 60);

    return canvas.toDataURL("image/png");
  });

const pixels = (page: Page, id: LayerId) =>
  layer(page, id)
    .locator("canvas.shader-fill")
    .evaluate((node) => (node instanceof HTMLCanvasElement ? node.toDataURL() : ""));

test("arrow keys move a slider by one step and a drag snaps only right at its mark", async ({
  page,
}) => {
  await open(page, designOf(rectangle(stripes, "Stripes", 0, mesh)), "Stripes");
  await page.getByText("More transform").click();
  const rotation = field(page, "Shader rotation");
  const slider = field(page, "Shader rotation slider");
  await expect(rotation).toHaveValue("0");
  await slider.focus();

  const steps = [
    { key: "ArrowRight", value: "1" },
    { key: "ArrowRight", value: "2" },
    { key: "ArrowLeft", value: "1" },
    { key: "ArrowLeft", value: "0" },
    { key: "ArrowLeft", value: "-1" },
  ];

  await inOrder(steps, async ({ key, value }) => {
    await page.keyboard.press(key);
    await expect(rotation).toHaveValue(value);
  });

  // Three pixels beside the mark snap to it, eight pixels do not.
  const mark = await thumbAt(slider, 0);
  const start = await thumbAt(slider, -1);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(mark.x + 40, mark.y);
  await page.mouse.move(mark.x + 3, mark.y);
  await expect(rotation).toHaveValue("0");
  await page.mouse.move(mark.x + 8, mark.y);
  await expect(rotation).not.toHaveValue("0");
  const beside = Number(await rotation.inputValue());
  const [low, high] = [await thumbAt(slider, 0), await thumbAt(slider, 100)];
  expect(beside).toBeLessThan((14 * 100) / (high.x - low.x));
  await page.mouse.up();
  await expect(rotation).toHaveValue(String(beside));
});

test("the canvas follows a slider drag, which saves one undo step on release", async ({ page }) => {
  await open(page, designOf(rectangle(stripes, "Stripes", 0, mesh)), "Stripes");
  const distortion = field(page, "Shader distortion");
  const slider = field(page, "Shader distortion slider");
  await expect(layer(page, stripes).locator("canvas.shader-fill")).toBeVisible();
  const before = await pixels(page, stripes);
  const saved = await savedText(page);
  const from = await thumbAt(slider, 0.8);
  const to = await thumbAt(slider, 0.1);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await expect.poll(() => pixels(page, stripes)).not.toBe(before);
  const during = await pixels(page, stripes);
  expect(await savedText(page)).toBe(saved);
  await page.mouse.up();
  await expect
    .poll(async () => (await savedShader(page, stripes)).params.distortion)
    .toBeLessThan(0.2);
  expect(await pixels(page, stripes)).toBe(during);
  await button(page, "Undo").click();
  await expect(distortion).toHaveValue("80");
  await expect.poll(() => pixels(page, stripes)).toBe(before);
});

test("the gallery keeps every key, and arrow keys, Tab, Enter and Escape work in it", async ({
  page,
}) => {
  // The shaders placed at the end stand still, which keeps the test short without a graphics card.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, designOf(rectangle(card, "Card", 0, "#336699")), "Card");
  await page.keyboard.press("s");
  await expect(field(page, "Search shaders")).toBeFocused();
  const saved = await savedText(page);

  // Down from the search enters the list. Arrows follow the grid of four columns.
  const kinds = await gallery(page)
    .locator("[data-shader-option]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-shader-option") ?? ""));

  await page.keyboard.press("ArrowDown");
  await expect(tile(page, kinds[0] ?? "")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tile(page, kinds[1] ?? "")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(tile(page, kinds[5] ?? "")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await expect(tile(page, kinds[0] ?? "")).toBeFocused();
  await page.keyboard.press("End");
  await expect(tile(page, kinds.at(-1) ?? "")).toBeFocused();

  // Nothing pressed on a tile or on the empty part of the window reaches the canvas.
  const press = (key: string) => page.keyboard.press(key);

  await inOrder(
    ["Delete", "Backspace", "r", "t", "s", "Control+d", "Control+x", "Control+a"],
    press,
  );
  await gallery(page).getByRole("heading", { name: "Shaders", exact: true }).click();

  await inOrder(["Delete", "r", "ArrowDown"], press);
  await expect(gallery(page)).toBeVisible();
  await expect(button(page, "Card")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("button.item")).toHaveCount(1);
  expect(await savedText(page)).toBe(saved);

  // One Tab leaves the list, and the focus stays in the window.
  await field(page, "Search shaders").focus();
  await page.keyboard.press("Tab");
  await expect(gallery(page).locator("[data-shader-option]:focus")).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(button(page, "Close shader menu")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(gallery(page).locator("[data-shader-option]:focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(gallery(page)).toHaveCount(0);
  await expect(page.locator("[data-shader-trigger]")).toBeFocused();

  // Enter places the focused shader, and also the only search result.
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await tile(page, "voronoi").focus();
  await page.keyboard.press("Enter");
  await expect(gallery(page)).toHaveCount(0);
  await expect(page.locator("button.item")).toHaveCount(2);
  await page.keyboard.press("s");
  await field(page, "Search shaders").fill("spiral");
  await expect(gallery(page).locator("[data-shader-option]")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(gallery(page)).toHaveCount(0);
  await expect(page.locator("button.item")).toHaveCount(3);
});

test("changing the opacity of a linked shader color keeps the link", async ({ page }) => {
  const linked = withShaderColorToken(mesh, "colors.0", ink);

  const paper = withShaderColorToken(
    {
      ...defaultShaderFill("neuro-noise"),
      paused: true,
      params: { ...defaultShaderFill("neuro-noise").params, colorFront: "#0000ff" },
    },
    "colorFront",
    ink,
  );

  await open(
    page,
    designOf(rectangle(stripes, "Stripes", 0, linked), rectangle(card, "Card", 240, paper)),
    "Stripes",
  );
  await field(page, "Shader color 3 opacity").fill("20");
  await field(page, "Shader color 3 opacity").press("Enter");
  await expect(page.locator(".shader-token-badge")).toContainText("Ink");
  await expect
    .poll(() => savedShader(page, stripes))
    .toMatchObject({
      colors: ["#0000ff33", "#00ff00", "#ffffff"],
      colorTokens: { "colors.0": ink },
    });
  await field(page, "Shader color 3 hex").fill("ff0000");
  await field(page, "Shader color 3 hex").press("Enter");
  await expect(page.locator(".shader-token-badge")).toHaveCount(0);

  await button(page, "Card").click();
  await field(page, "Shader foreground opacity").fill("50");
  await field(page, "Shader foreground opacity").press("Enter");
  await expect(page.locator(".shader-token-badge")).toContainText("Ink");
});

test("the Grain section stays open at zero while its layer stays selected", async ({ page }) => {
  await open(
    page,
    designOf(rectangle(stripes, "Stripes", 0, mesh), rectangle(card, "Card", 240, "#336699")),
    "Stripes",
  );
  await button(page, "Add grain").click();

  await inOrder(["Shader mixing", "Shader overlay"], async (name) => {
    await expect(field(page, name)).toHaveValue("10");
    await field(page, name).fill("0");
    await field(page, name).press("Enter");
    await expect(field(page, name)).toHaveValue("0");
  });

  await expect(field(page, "Shader mixing")).toBeVisible();
  await expect(button(page, "Remove grain")).toBeVisible();
  await button(page, "Card").click();
  await button(page, "Stripes").click();
  await expect(field(page, "Shader mixing")).toHaveCount(0);

  await button(page, "Add grain").click();
  await button(page, "Remove grain").click();
  await expect(field(page, "Shader mixing")).toHaveCount(0);
});

test("the shadow color of Paper Texture and Fluted Glass can be edited", async ({ page }) => {
  await open(
    page,
    designOf(
      rectangle(stripes, "Paper", 0, still(defaultShaderFill("paper-texture"))),
      rectangle(card, "Glass", 240, still(defaultShaderFill("fluted-glass"))),
    ),
  );

  const shadowed = [
    { name: "Paper", id: stripes, section: "Paper" },
    { name: "Glass", id: card, section: "Highlight" },
  ];

  await inOrder(shadowed, async ({ name, id, section }) => {
    await page.locator("button.item", { hasText: name }).click();

    const block = page.locator("aside.right section", {
      has: page.getByRole("heading", { name: section, exact: true }),
    });

    await expect(block.locator(".shader-color-entry").last()).toContainText("%");
    await expect(
      block.locator(".shader-color-entry").last().getByLabel("Shader shadow hex", { exact: true }),
    ).toBeVisible();
    await field(page, "Shader shadow hex").fill("123456");
    await field(page, "Shader shadow hex").press("Enter");
    await expect
      .poll(async () => (await savedShader(page, id)).params.colorShadow)
      .toMatch(/^#123456/);
  });
});

test("Extract colors shows only for shaders that have colors to fill", async ({ page }) => {
  await page.goto("/");
  const image = await twoColorPicture(page);
  await open(
    page,
    designOf(
      rectangle(stripes, "Lens", 0, still(defaultShaderFill("lens-distortion", { image }))),
      rectangle(card, "Dither", 240, still(defaultShaderFill("image-dithering", { image }))),
    ),
    "Lens",
  );
  await expect(button(page, "Clear shader image")).toBeVisible();
  await expect(button(page, "Extract colors from image")).toHaveCount(0);
  await button(page, "Dither").click();
  await button(page, "Extract colors from image").click();
  await expect
    .poll(async () => (await savedShader(page, card)).params.colorFront)
    .toMatch(/^#(ff8800|008080)/);
});

test("the shader dropper takes a palette from a picture or shader and one color elsewhere", async ({
  page,
}, info) => {
  await page.goto("/");
  const image = await twoColorPicture(page);
  const lines = still({ ...defaultShaderFill("neuro-noise") });
  await open(
    page,
    designOf(
      rectangle(stripes, "Stripes", 0, withShaderColorToken(mesh, "colors.0", ink)),
      rectangle(picture, "Picture", 240, {
        kind: "image",
        src: image,
        width: 80,
        height: 60,
        fit: "cover",
      }),
      rectangle(card, "Card", 480, "#336699"),
      rectangle(LayerId.make("lines"), "Lines", 720, lines),
    ),
    "Stripes",
  );

  const pick = async (id: string) => {
    await button(page, "Pick shader colors from the canvas").click();
    const dropper = page.getByRole("dialog", { name: "Eyedropper" });
    await expect(dropper).toHaveAttribute("aria-busy", "false");
    await expect(dropper).toContainText("Click a picture or shader for its colors");
    await page.screenshot({ path: info.outputPath("dropper.png") });
    const box = await boxOf(layer(page, id));
    await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
    await expect(dropper).toHaveCount(0);
  };

  // A picture fills the list with its colors.
  await pick(picture);
  await expect
    .poll(async () => (await savedShader(page, stripes)).colors?.toSorted())
    .toEqual(expect.arrayContaining(["#008080", "#ff8800"]));
  expect((await savedShader(page, stripes)).colorTokens).toBeUndefined();
  await button(page, "Undo").click();
  await expect.poll(async () => (await savedShader(page, stripes)).colors).toEqual(mesh.colors);

  // Another shader does the same.
  await pick("lines");
  await expect.poll(async () => (await savedShader(page, stripes)).colors).not.toEqual(mesh.colors);
  expect((await savedShader(page, stripes)).colors?.length).toBeGreaterThan(1);
  await button(page, "Undo").click();
  await expect.poll(async () => (await savedShader(page, stripes)).colors).toEqual(mesh.colors);

  // A plain color becomes the first color of the list, which shows its last entry on top.
  await pick(card);
  await expect(field(page, "Shader color 1 hex")).toHaveValue("336699");
  await expect
    .poll(() => savedShader(page, stripes))
    .toMatchObject({
      colors: ["#0000ff80", "#00ff00", "#336699"],
      colorTokens: { "colors.0": ink },
    });
  await button(page, "Undo").click();
  await expect.poll(async () => (await savedShader(page, stripes)).colors).toEqual(mesh.colors);

  // A shader without a list takes the color as its front color.
  await button(page, "Lines").click();
  await pick(card);
  await expect(field(page, "Shader foreground hex")).toHaveValue("336699");
});

test("a slow picture does not undo what changed while it loaded", async ({ page }) => {
  await page.addInitScript(() => {
    const held: (() => void)[] = [];
    let holding = false;
    const Original = window.Image;

    class HeldImage extends Original {
      override set src(value: string) {
        const load = () => {
          super.src = value;
        };

        if (holding) held.push(load);
        else load();
      }

      override get src() {
        return super.src;
      }

      override decode() {
        return holding
          ? new Promise<void>((resolve) => {
              held.push(resolve);
            }).then(() => super.decode())
          : super.decode();
      }
    }

    Object.defineProperty(window, "Image", { value: HeldImage });
    window.addEventListener("hold-images", () => {
      holding = true;
    });
    window.addEventListener("release-images", () => {
      holding = false;

      for (const load of held.splice(0)) load();
    });
  });

  const signal = (name: string) =>
    page.evaluate((type) => window.dispatchEvent(new Event(type)), name);

  await page.goto("/");
  const image = await twoColorPicture(page);
  await open(
    page,
    designOf(rectangle(card, "Dither", 0, still(defaultShaderFill("image-dithering", { image })))),
    "Dither",
  );
  const scale = field(page, "Shader scale");
  await expect(scale).toBeVisible();

  const setScale = async (value: string) => {
    await scale.fill(value);
    await scale.press("Enter");
    await expect.poll(async () => (await savedShader(page, card)).scale).toBe(Number(value) / 100);
  };

  // A new picture arrives after another edit.
  await signal("hold-images");
  await field(page, "Shader image file").setInputFiles({
    name: "next.png",
    mimeType: "image/png",
    buffer: Buffer.from(image.slice("data:image/png;base64,".length), "base64"),
  });
  await page.waitForTimeout(200);
  await setScale("150");
  await signal("release-images");
  await expect.poll(async () => (await savedShader(page, card)).image).toBe(image);
  expect((await savedShader(page, card)).scale).toBe(1.5);

  // Extracted colors do not bring back the older scale.
  await signal("hold-images");
  await button(page, "Extract colors from image").click();
  await setScale("120");
  await signal("release-images");
  await expect
    .poll(async () => (await savedShader(page, card)).params.colorFront)
    .toMatch(/^#(ff8800|008080)/);
  expect((await savedShader(page, card)).scale).toBe(1.2);

  // Colors that someone set meanwhile stay.
  await signal("hold-images");
  await button(page, "Extract colors from image").click();
  await field(page, "Shader foreground hex").fill("112233");
  await field(page, "Shader foreground hex").press("Enter");
  await signal("release-images");
  await page.waitForTimeout(300);
  expect((await savedShader(page, card)).params.colorFront).toMatch(/^#112233/);
});

test("two people keep a parameter and a token change of the same linked shader", async ({
  browser,
}) => {
  const db = await createE2eDb();

  const server = await startCollabServer({
    host: "127.0.0.1",
    port: 0,
    dbPath: db.dbPath,
    heartbeatIntervalMs: 2_000,
    peerTimeoutMs: 6_000,
  });

  const design = designOf(
    rectangle(stripes, "Stripes", 0, withShaderColorToken(mesh, "colors.0", ink)),
    { ...rectangle(card, "Swatch", 240, "#0000ff"), fillToken: ink },
  );

  const room = await server.createRoom({ design });
  const alice = await browser.newContext();
  const bob = await browser.newContext();

  const join = async (page: Page, name: string) => {
    const link = new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: server.wsUrl,
      name,
      color: "#6346ed",
    });

    await page.goto("/#" + link.toString());
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
    await button(page, "Stripes").click();

    return page;
  };

  try {
    const [a, b] = await Promise.all([
      alice.newPage().then((page) => join(page, "Alice")),
      bob.newPage().then((page) => join(page, "Bob")),
    ]);

    // Bob is offline while he edits, so his change meets a token that Alice changed.
    await bob.setOffline(true);
    await expect(b.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });
    await field(b, "Shader distortion").fill("30");
    await field(b, "Shader distortion").press("Enter");
    await recolor(a, "#ff0000");
    await bob.setOffline(false);

    await inOrder([a, b], async (page) => {
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 20_000 });
      await expect(field(page, "Shader distortion")).toHaveValue("30");
      await expect(field(page, "Shader color 3 hex")).toHaveValue("FF0000");
      await expect(page.locator(".shader-token-badge")).toContainText("Ink");
      await expect(page.getByText("Edit could not be synced")).toHaveCount(0);
    });

    // The other order: Alice's token change waits while Bob's edit arrives first.
    await alice.setOffline(true);
    await expect(a.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });
    await recolor(a, "#00aa00");
    await field(b, "Shader distortion").fill("45");
    await field(b, "Shader distortion").press("Enter");
    await expect(b.locator('[data-collab-status="synced"]')).toBeVisible();
    await alice.setOffline(false);

    await inOrder([a, b], async (page) => {
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 20_000 });
      await expect(field(page, "Shader color 3 hex")).toHaveValue("00AA00");
      await expect(field(page, "Shader distortion")).toHaveValue("45");
    });
  } finally {
    await Promise.all([alice.close(), bob.close()]);
    await server.close();
    await db.remove();
  }
});

test("clearing a shader image leaves no picture while old files keep their sample picture", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  const image = await twoColorPicture(page);
  const lens = LayerId.make("lens");

  await open(
    page,
    designOf(
      rectangle(stripes, "Cleared Glass", 0, still(defaultShaderFill("fluted-glass", { image }))),
      rectangle(card, "Legacy Glass", 260, still(defaultShaderFill("fluted-glass"))),
      rectangle(lens, "Cleared Lens", 520, still(defaultShaderFill("lens-distortion", { image }))),
    ),
    "Cleared Glass",
  );

  const canvasStats = (layerId: string) =>
    page.locator('[data-id="' + layerId + '"] canvas.shader-fill').evaluate((node) => {
      if (!(node instanceof HTMLCanvasElement)) return { opaque: -1, colorful: -1 };
      const ctx = node.getContext("2d");

      if (ctx === null) return { opaque: -1, colorful: -1 };
      const data = ctx.getImageData(0, 0, node.width, node.height).data;
      let opaque = 0;
      let colorful = 0;

      for (let i = 0; i < data.length; i += 16) {
        const r = data[i] ?? 0;
        const g = data[i + 1] ?? 0;
        const b = data[i + 2] ?? 0;
        const a = data[i + 3] ?? 0;

        if (a > 10) opaque += 1;

        if (a > 10 && Math.max(r, g, b) - Math.min(r, g, b) > 40) colorful += 1;
      }

      return { opaque, colorful };
    });

  // Custom-image shaders and the legacy omitted-image shader all draw colorful image pixels initially.
  await expect.poll(async () => (await canvasStats(stripes)).colorful).toBeGreaterThan(20);
  await expect.poll(async () => (await canvasStats(card)).colorful).toBeGreaterThan(20);
  await expect.poll(async () => (await canvasStats(lens)).opaque).toBeGreaterThan(20);

  // Clear Fluted Glass image: inspector shows No image and the canvas drops all picture colors (no sample fallback).
  await button(page, "Clear shader image").click();
  await expect(page.locator(".shader-image-note")).toHaveText("No image");
  await expect(button(page, "Clear shader image")).toHaveCount(0);
  await expect(button(page, "Upload shader image")).toBeVisible();
  await expect.poll(async () => (await canvasStats(stripes)).colorful).toBe(0);

  // Clear Lens Distortion image: renders completely empty with zero opaque pixels.
  await button(page, "Cleared Lens").click();
  await button(page, "Clear shader image").click();
  await expect(page.locator(".shader-image-note")).toHaveText("No image");
  await expect.poll(async () => (await canvasStats(lens)).opaque).toBe(0);

  // The legacy shader with omitted image keeps rendering the built-in sample picture unchanged.
  await expect.poll(async () => (await canvasStats(card)).colorful).toBeGreaterThan(20);

  await button(page, "Cleared Glass").click();
  await page.screenshot({ path: info.outputPath("shader-cleared-image-1484x1066.png") });

  // Cleared state persists across reload.
  await page.reload();
  await button(page, "Cleared Glass").click();
  await expect(page.locator(".shader-image-note")).toHaveText("No image");
  await expect.poll(async () => (await canvasStats(stripes)).colorful).toBe(0);
  await expect.poll(async () => (await canvasStats(lens)).opaque).toBe(0);
  await expect.poll(async () => (await canvasStats(card)).colorful).toBeGreaterThan(20);

  await button(page, "Legacy Glass").click();
  await expect(page.locator(".shader-image-note")).toHaveText("Sample image");

  // Single-step undo restores the cleared image cleanly.
  await open(
    page,
    designOf(
      rectangle(stripes, "Cleared Glass", 0, still(defaultShaderFill("fluted-glass", { image }))),
    ),
    "Cleared Glass",
  );
  await button(page, "Clear shader image").click();
  await expect(page.locator(".shader-image-note")).toHaveText("No image");
  await expect.poll(async () => (await canvasStats(stripes)).colorful).toBe(0);
  await button(page, "Undo").click();
  await expect(button(page, "Clear shader image")).toBeVisible();
  await expect.poll(async () => (await canvasStats(stripes)).colorful).toBeGreaterThan(20);
});
