import { expect, test, type Page, type Locator } from "@playwright/test";
import { Schema } from "effect";
import { button, enable, invoke } from "./mcp-client.ts";

const roots = (page: Page) => page.locator(".camera > [data-id]");

const dialog = (page: Page) => page.getByRole("dialog", { name: "Generate artwork" });

const field = (page: Page, name: string) => dialog(page).getByLabel(name, { exact: true });

const background = (layer: Locator) =>
  layer.evaluate((node) => getComputedStyle(node).backgroundImage);

async function open(page: Page, mode: string, prompt: string) {
  await button(page, "Generate artwork").click();
  await dialog(page).getByRole("button", { name: mode, exact: true }).click();
  await field(page, "Prompt").fill(prompt);
}

async function preview(page: Page) {
  await button(page, "Generate").click();
  const image = dialog(page).getByRole("img", { name: "Generated artwork preview" });
  await expect(image).toBeVisible();

  return image.evaluate(async (node) => {
    if (!(node instanceof HTMLImageElement)) throw new Error("Missing preview");
    await node.decode();

    return { width: node.naturalWidth, height: node.naturalHeight, src: node.src };
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
});

test("preview, cancel and replace a PNG without changing the layer bounds", async ({
  page,
}, info) => {
  await open(page, "Image", "Coral waves at sunset");
  await field(page, "Aspect ratio").selectOption({ label: "Landscape · 16∶9" });
  await field(page, "Seed").fill("8");
  const first = await preview(page);
  expect(first).toMatchObject({
    width: 640,
    height: 360,
    src: expect.stringMatching(/^data:image\/png;base64,iVBOR/),
  });
  await page.screenshot({ path: info.outputPath("poster.png") });
  await page.keyboard.press("Escape");
  await expect(roots(page)).toHaveCount(0);
  await button(page, "Generate artwork").click();
  await expect(field(page, "Prompt")).toHaveValue("Coral waves at sunset");
  expect(await preview(page)).toEqual(first);
  await button(page, "Insert artwork").click();
  const layer = roots(page);
  await expect(layer).toHaveCount(1);
  await expect(button(page, "Coral waves at sunset")).toBeVisible();
  const bounds = await layer.boundingBox();
  const id = await layer.getAttribute("data-id");
  const before = await background(layer);
  expect(before).toContain(first.src);
  await open(page, "Image", "A star badge in a forest");
  await field(page, "Style").selectOption("flat");
  await field(page, "Width").fill("320");
  const next = await preview(page);
  expect(next.src).not.toBe(first.src);
  await button(page, "Replace selected image").click();
  await expect(layer).toHaveCount(1);
  expect(await layer.getAttribute("data-id")).toBe(id);
  expect(await layer.boundingBox()).toEqual(bounds);
  expect(await background(layer)).toContain(next.src);
  await button(page, "Undo").click();
  expect(await background(layer)).toBe(before);
  await button(page, "Undo").click();
  await expect(layer).toHaveCount(0);
});

test("importSvg creates one editable group and an anchor edit survives reload", async ({
  page,
}, info) => {
  await open(page, "Vector", "A gold star badge");
  const output = await preview(page);
  expect(output.src).toMatch(/^data:image\/svg\+xml/);
  await button(page, "Insert artwork").click();
  const group = roots(page);
  await expect(group).toHaveCount(1);
  await expect(group.locator('[data-kind="Path"]')).toHaveCount(5);
  await button(page, "Undo").click();
  await expect(group).toHaveCount(0);
  await button(page, "Redo").click();
  const star = page.locator('[data-name="Star"] path');
  const original = await star.getAttribute("d");
  await button(page, "Star").click();
  await page.keyboard.press("Enter");
  const nodes = page.locator('[data-pen="node"]');
  await expect(nodes).toHaveCount(10);
  const box = await nodes.first().boundingBox();

  if (!box) throw new Error("Missing anchor");
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + 38, box.y + 16, { steps: 4 });
  await page.mouse.up();
  await page.screenshot({ path: info.outputPath("anchor.png") });
  await page.keyboard.press("Escape");
  const edited = await star.getAttribute("d");
  expect(edited).not.toBe(original);
  await page.reload();
  expect(await star.getAttribute("d")).toBe(edited);
});

test("GIF preview plays, persists and reopens from HTML with exact original bytes", async ({
  page,
}, info) => {
  await open(page, "Animated GIF", "Violet orbit");
  await field(page, "Width").fill("192");
  await field(page, "Height").fill("160");
  await field(page, "Frames").fill("9");
  await field(page, "Delay (ms)").fill("90");
  await field(page, "Motion").selectOption("orbit");
  const output = await preview(page);
  expect(output).toMatchObject({ width: 192, height: 160 });
  const gif = Buffer.from(output.src.slice(output.src.indexOf(",") + 1), "base64");
  expect(gif.toString("ascii", 0, 6)).toBe("GIF89a");
  expect(gif.includes("NETSCAPE2.0")).toBe(true);
  await page.screenshot({ path: info.outputPath("motion.png") });
  const image = dialog(page).locator("img");
  const still = await image.screenshot();
  await expect.poll(async () => still.equals(await image.screenshot())).toBe(false);
  await button(page, "Insert artwork").click();
  expect(await background(roots(page))).toContain(output.src);
  await button(page, "Undo").click();
  await expect(roots(page)).toHaveCount(0);
  await button(page, "Redo").click();
  await page.reload();
  expect(await background(roots(page))).toContain(output.src);
  await button(page, "Violet orbit").click();
  const download = page.waitForEvent("download");
  await button(page, "Export HTML").click();
  const path = info.outputPath("orbit.html");
  await (await download).saveAs(path);
  await button(page, "New document").click();
  await page.getByLabel("Open file").setInputFiles(path);
  await expect.poll(() => background(roots(page))).toContain(output.src);
  await button(page, "New document").click();
  await page
    .getByLabel("Image files")
    .setInputFiles({ name: "orbit.gif", mimeType: "image/gif", buffer: gif });
  expect(await background(roots(page))).toContain(output.src);
});

test("an invalid animation leaves prior artwork and history intact", async ({ page }) => {
  await open(page, "Vector", "A teal sunburst");
  await preview(page);
  await button(page, "Insert artwork").click();
  await open(page, "Animated GIF", "Ripple");
  await field(page, "Width").fill("2048");
  await field(page, "Height").fill("2048");
  await button(page, "Generate").click();
  await expect(dialog(page).getByRole("alert")).toContainText("16 megapixels");
  await expect(button(page, "Insert artwork")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(roots(page)).toHaveCount(1);
  await button(page, "Undo").click();
  await expect(roots(page)).toHaveCount(0);
});

const generated = "generate_image";

const nodes = Schema.decodeUnknownSync(
  Schema.Struct({ nodes: Schema.NonEmptyArray(Schema.Struct({ id: Schema.String })) }),
);

test("read-only clients cannot discover or call generate_image", async ({ page }) => {
  const { client } = await enable(page);

  try {
    expect((await client.listTools()).tools.some((tool) => tool.name === generated)).toBe(false);
    const result = await client.callTool({ name: generated, arguments: { prompt: "sunset" } });
    expect(result.isError).toBe(true);
    await expect(roots(page)).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("MCP generates on canvas and in frames, tracks activity and updates images atomically", async ({
  page,
}) => {
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const args = { prompt: "Green circle pattern", width: 180, height: 120, seed: 27 };
    const created = await invoke(client, generated, args);
    expect(created).toMatchObject({
      nodes: [{ kind: "Rectangle", parent: null, geometry: { width: 180, height: 120 } }],
    });
    const id = nodes(created).nodes[0].id;
    const first = await background(roots(page));
    expect(first).toContain("data:image/png");

    const updated = await invoke(client, generated, {
      prompt: "Sunset waves",
      format: "gif",
      targetNodeId: id,
      width: 72,
      height: 72,
    });

    expect(updated).toMatchObject({ nodes: [{ id, geometry: { width: 180, height: 120 } }] });
    expect(await background(roots(page))).toContain("data:image/gif");

    const invalidRequests = [
      { prompt: "  " },
      { width: 1 },
      { targetNodeId: "missing" },
      { format: "svg", targetNodeId: id },
    ];

    const rejected = await Promise.all(
      invalidRequests.map((invalid) =>
        client.callTool({ name: generated, arguments: { ...args, ...invalid } }),
      ),
    );

    for (const reply of rejected) expect(reply.isError).toBe(true);

    await button(page, "Undo").click();
    expect(await background(roots(page))).toBe(first);

    const board = await invoke(client, "create_artboard", {
      name: "Luna",
      styles: { width: 300, height: 200 },
    });

    const targetNodeId = nodes(board).nodes[0].id;
    await invoke(client, "finish_working_on_nodes");
    const activity = page.getByRole("status", { name: "MCP editing Luna" });
    await expect(activity).toHaveCount(0);
    const vector = await invoke(client, generated, { ...args, format: "svg", targetNodeId });
    expect(nodes(vector).nodes.length).toBeGreaterThan(20);
    await expect(activity).toBeVisible();
    const paths = page.locator('[data-name="Luna"] [data-kind="Path"]');
    await expect(paths).toHaveCount(nodes(vector).nodes.length - 1);
    await button(page, "Undo").click();
    await expect(paths).toHaveCount(0);
    await expect(roots(page)).toHaveCount(2);
  } finally {
    await client.close();
  }
});
