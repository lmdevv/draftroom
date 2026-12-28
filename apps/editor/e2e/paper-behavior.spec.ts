import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { addPage, showTab } from "./menu.ts";

// Expected values were read from Paper's editor on 2026-12-26 with the same actions.

const layers = (page: Page) => page.locator(".camera [data-id]");

const field = (page: Page, name: string) => page.getByRole("spinbutton", { name, exact: true });

async function draw(page: Page, key: string, from: [number, number], to: [number, number]) {
  await page.keyboard.press(key);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New document" }).click();
  await expect(layers(page)).toHaveCount(0);
  await page.keyboard.press("Control+0");
});

test("undo and redo restore the selection, and quick nudges share one step", async ({ page }) => {
  await draw(page, "r", [400, 300], [600, 420]);
  const x = Number(await field(page, "x").inputValue());
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(field(page, "x")).toHaveValue(String(x + 9));
  await page.keyboard.press("Control+z");
  await expect(field(page, "x")).toHaveValue(String(x));

  await draw(page, "r", [650, 300], [700, 350]);
  await expect(field(page, "width")).toHaveValue("50");
  await page.keyboard.press("Control+z");
  await expect(field(page, "width")).toHaveValue("200");
  await page.keyboard.press("Control+Shift+z");
  await expect(field(page, "width")).toHaveValue("50");
});

test("nudges more than a second apart undo separately", async ({ page }) => {
  await page.clock.install();
  await draw(page, "r", [400, 300], [600, 420]);
  const x = Number(await field(page, "x").inputValue());
  await page.keyboard.press("ArrowRight");
  await page.clock.fastForward(1500);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+z");
  await expect(field(page, "x")).toHaveValue(String(x + 1));
  await page.keyboard.press("Control+z");
  await expect(field(page, "x")).toHaveValue(String(x));
});

test("duplicate lands on the original, then repeats the move", async ({ page }) => {
  await draw(page, "r", [400, 300], [600, 420]);
  const x = Number(await field(page, "x").inputValue());
  const y = await field(page, "y").inputValue();
  await page.keyboard.press("Control+d");
  await expect(layers(page)).toHaveCount(2);
  await expect(field(page, "x")).toHaveValue(String(x));
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Control+d");
  await expect(layers(page)).toHaveCount(3);
  await expect(field(page, "x")).toHaveValue(String(x + 16));
  await expect(field(page, "y")).toHaveValue(y);
});

test("the text tool types at once, and empty text leaves nothing behind", async ({ page }) => {
  await page.keyboard.press("t");
  await page.mouse.click(700, 500);
  const inline = page.getByRole("textbox", { name: "Edit on canvas" });
  await expect(inline).toBeFocused();
  await page.keyboard.type("Quay");
  await page.keyboard.press("Escape");
  await expect(layers(page)).toHaveCount(1);
  await expect(page.getByLabel("Width sizing")).toHaveValue("hug");
  await expect(page.getByLabel("Fill hex")).toHaveValue("#000000");
  await expect(layers(page).getByText("Quay")).toHaveCSS("font-size", "16px");
  await expect(layers(page).getByText("Quay")).toHaveCSS("font-weight", "600");
  await expect(layers(page).getByText("Quay")).toHaveCSS("line-height", "20px");

  // Adding the layer and its words is one step.
  await page.keyboard.press("Control+z");
  await expect(layers(page)).toHaveCount(0);

  await page.keyboard.press("t");
  await page.mouse.click(700, 500);
  await expect(inline).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(inline).toHaveCount(0);
  await expect(layers(page)).toHaveCount(0);
  // An edit would have dropped the redo step.
  await expect(page.getByRole("button", { name: "Redo", exact: true })).toBeEnabled();
});

test("dragging the text tool sets the size of the box", async ({ page }) => {
  await draw(page, "t", [600, 400], [800, 460]);
  await page.keyboard.type("Pier");
  await page.keyboard.press("Escape");
  await expect(field(page, "width")).toHaveValue("200");
  await expect(field(page, "height")).toHaveValue("60");
});

test("zoom keys double and halve, and Shift+1 enlarges small artwork", async ({ page }) => {
  const zoom = page.getByRole("button", { name: "Actual size" });
  await draw(page, "r", [500, 300], [600, 360]);
  await expect(page.getByLabel("Fill hex")).toHaveValue("#dddddd");
  await page.keyboard.press("+");
  await expect(zoom).toHaveText("200%");
  await page.keyboard.press("-");
  await page.keyboard.press("-");
  await expect(zoom).toHaveText("50%");
  await page.keyboard.press("Shift+1");
  await expect.poll(async () => Number.parseInt(await zoom.innerText(), 10)).toBeGreaterThan(400);
  await page.keyboard.press("-");
  await expect(zoom).toHaveText(/^(?:400|800)%$/);
});

test("a click on one of several selected layers keeps only that layer", async ({ page }) => {
  await page.keyboard.press("r");
  await page.mouse.click(600, 400);
  await page.keyboard.press("r");
  await page.mouse.click(800, 400);

  await page.keyboard.press("Control+a");
  await expect(page.locator(".bounds")).toHaveCount(2);

  // Dragging from one of them still moves both.
  await page.mouse.move(600, 400);
  await page.mouse.down();
  await page.mouse.move(600, 440, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator(".bounds")).toHaveCount(2);

  await page.mouse.click(600, 440);
  await expect(page.locator(".bounds")).toHaveCount(1);
});

test("page and artboard keys travel in order, wrap around and fit the artboard", async ({
  page,
}) => {
  await page.keyboard.press("f");
  await page.mouse.click(600, 300);
  await page.keyboard.press("f");
  await page.mouse.click(900, 600);
  await page.keyboard.press("Shift+Escape");
  const zoom = page.getByRole("button", { name: "Actual size", exact: true });
  await expect(zoom).toHaveText("100%");

  // With nothing selected, the keys only move the view.
  await page.keyboard.press("n");
  await expect(zoom).not.toHaveText("100%");
  await expect(page.locator(".bounds")).toHaveCount(0);
  await page.keyboard.press("Shift+0");
  await expect(zoom).toHaveText("100%");

  await addPage(page);
  await expect(layers(page)).toHaveCount(0);
  await page.keyboard.press("PageUp");
  await expect(layers(page)).toHaveCount(2);
  await page.keyboard.press("PageUp");
  await expect(layers(page)).toHaveCount(0);
  await page.keyboard.press("PageDown");
  await expect(layers(page)).toHaveCount(2);
});

test("a period hides the interface and brings it back", async ({ page }) => {
  await page.keyboard.press(".");
  await expect(page.getByRole("banner")).toHaveCount(0);
  await page.keyboard.press(".");
  await expect(page.getByRole("banner")).toBeVisible();
});

test("keys wrap in a frame, make a component and take a child out of the flow", async ({
  page,
}) => {
  await page.keyboard.press("r");
  await page.mouse.click(700, 400);
  await page.keyboard.press("Control+Alt+g");
  await expect(layers(page)).toHaveCount(2);
  await expect(page.getByLabel("Layer name")).toHaveValue("Frame");
  await page.keyboard.press("Shift+a");
  await page.keyboard.press("Enter");
  const position = page.getByLabel("Position", { exact: true });
  await expect(position).toHaveValue("flow");
  await page.keyboard.press("Alt+p");
  await expect(position).toHaveValue("absolute");
  await page.keyboard.press("Alt+p");
  await expect(position).toHaveValue("flow");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Alt+k");
  await showTab(page, "Components");
  await expect(page.getByRole("button", { name: "Create instance" })).toBeVisible();
});

test("text keys strike through and justify, and the artwork keys choose the format", async ({
  page,
}) => {
  await page.keyboard.press("t");
  await page.mouse.click(700, 500);
  await page.keyboard.type("Quay");
  await page.keyboard.press("Escape");
  const text = layers(page).getByText("Quay");
  await page.keyboard.press("Control+Shift+s");
  await expect(text).toHaveCSS("text-decoration-line", "line-through");
  await page.keyboard.press("Control+Shift+s");
  await expect(text).toHaveCSS("text-decoration-line", "none");
  await page.keyboard.press("Control+Alt+j");
  await expect(text).toHaveCSS("text-align", "justify");

  await page.keyboard.press("Control+Shift+j");
  const dialog = page.getByRole("dialog", { name: "Generate artwork" });
  await expect(dialog.getByRole("button", { name: "Vector" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Control+Shift+i");
  await expect(dialog.getByRole("button", { name: "Image", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("undo brings back the selection that drawing text or a path cleared", async ({ page }) => {
  await draw(page, "r", [400, 300], [600, 420]);
  await page.keyboard.press("t");
  await page.mouse.click(700, 500);
  await page.keyboard.type("Quay");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  await expect(layers(page)).toHaveCount(1);
  await expect(field(page, "width")).toHaveValue("200");

  await page.keyboard.press("p");
  await page.mouse.click(700, 300);
  await page.mouse.click(760, 360);
  await page.keyboard.press("Enter");
  await expect(layers(page)).toHaveCount(3);
  await page.keyboard.press("Control+z");
  await expect(layers(page)).toHaveCount(1);
  await expect(field(page, "width")).toHaveValue("200");
});

test("a page key leaves an unfinished path in place", async ({ page }) => {
  await addPage(page);
  await page.keyboard.press("p");
  await page.mouse.click(700, 300);
  await page.mouse.click(760, 360);
  await page.keyboard.press("PageUp");
  await page.keyboard.press("Enter");
  await expect(layers(page)).toHaveCount(2);
  await page.keyboard.press("PageUp");
  await expect(layers(page)).toHaveCount(0);
});

test("undo from another page returns with the selection", async ({ page }) => {
  await draw(page, "r", [400, 300], [600, 420]);
  const x = Number(await field(page, "x").inputValue());
  await page.keyboard.press("ArrowRight");
  await addPage(page);
  await expect(layers(page)).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(layers(page)).toHaveCount(1);
  await expect(field(page, "x")).toHaveValue(String(x + 1));
});

async function open(page: Page, content: readonly Layer[]) {
  await page.getByLabel("Open file").setInputFiles({
    name: "shapes.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Shapes", layers: content })),
  });
  await expect(layers(page)).toHaveCount(content.length);
}

const board = (name: string, x: number, locked: boolean) => ({
  ...newLayer(LayerId.make(name), "Frame", { x, y: 0, width: 200, height: 100 }),
  name,
  locked,
});

const tile = (id: string, y: number) => ({
  ...newLayer(LayerId.make(id), "Rectangle", { x: 0, y, width: 40, height: 40 }),
  name: "Tile " + id,
});

test("artboard keys move past a locked artboard", async ({ page }) => {
  await open(page, [board("North", 0, true), board("South", 400, false)]);
  const chosen = page.locator('.item[aria-pressed="true"]');
  await page.getByRole("button", { name: "South", exact: true }).click();
  await page.keyboard.press("n");
  await expect(chosen).toHaveText("South");
  await page.keyboard.press("n");
  await expect(chosen).toHaveText("North");
  await page.keyboard.press("n");
  await expect(chosen).toHaveText("South");
});

test("artboard keys follow rows, start at the selected layer and start over after a pan", async ({
  page,
}) => {
  await open(page, [
    { ...board("Below", 0, false), y: 300 },
    board("Right", 400, false),
    { ...board("Left", 0, false), y: 12 },
  ]);
  const chosen = page.locator('.item[aria-pressed="true"]');
  await page.getByRole("button", { name: "Right", exact: true }).click();

  // The first press goes to the selected artboard, in either direction.
  await page.keyboard.press("Shift+n");
  await expect(chosen).toHaveText("Right");
  await page.keyboard.press("Shift+n");
  await expect(chosen).toHaveText("Left");
  await page.keyboard.press("Shift+n");
  await expect(chosen).toHaveText("Below");
  await page.keyboard.press("n");
  await expect(chosen).toHaveText("Left");

  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, 40);
  await page.keyboard.press("n");
  await expect(chosen).toHaveText("Left");
  await page.keyboard.press("n");
  await expect(chosen).toHaveText("Right");
});

test("leaving a text empty removes it in one undo step", async ({ page }) => {
  const words = {
    ...newLayer(LayerId.make("words"), "Text", { x: 0, y: 0, width: 200, height: 40 }),
    name: "Words",
    text: "Words",
  };

  await open(page, [words]);
  await page.getByRole("button", { name: "Words", exact: true }).click();
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Edit on canvas" }).fill("");
  await page.keyboard.press("Escape");
  await expect(layers(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-id="words"]')).toHaveText("Words");
});

test("nudges of different layers never share an undo step", async ({ page }) => {
  await open(page, [tile("a b", 0), tile("a", 60), tile("b", 120)]);
  const row = (id: string) => page.getByRole("button", { name: "Tile " + id, exact: true });
  await row("a b").click();
  await page.keyboard.press("ArrowRight");
  await row("a").click();
  await row("b").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+z");
  await row("a b").click();
  await expect(field(page, "x")).toHaveValue("1");
});

// Paper does the opposite of both. The owner chose this on 2026-12-26.
test("selections are not undo steps, and different quick edits undo one at a time", async ({
  page,
}) => {
  await open(page, [tile("a", 0), tile("b", 120)]);
  const row = (id: string) => page.getByRole("button", { name: "Tile " + id, exact: true });
  await row("a").click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("5");
  await row("b").click();
  await row("a").click();
  await expect(field(page, "opacity")).toHaveValue("50");
  await page.keyboard.press("Control+z");
  await expect(field(page, "opacity")).toHaveValue("100");
  await expect(field(page, "x")).toHaveValue("1");
  await page.keyboard.press("Control+z");
  await expect(field(page, "x")).toHaveValue("0");
});

test("text grows away from the side it is aligned to and names its own layer", async ({
  page,
}, info) => {
  const inline = page.getByRole("textbox", { name: "Edit on canvas" });
  const text = layers(page);

  async function edges() {
    const box = await text.boundingBox();

    if (box === null) throw new Error("Missing text");

    return { left: box.x, middle: box.x + box.width / 2, right: box.x + box.width };
  }

  async function type(words: string) {
    await page.keyboard.press("Enter");
    await inline.fill(words);
    const typing = await edges();
    await inline.press("Escape");
    await expect(inline).toHaveCount(0);
    // Nothing jumps when the edit is committed.
    const { left, right } = await edges();
    expect(left).toBeCloseTo(typing.left, 1);
    expect(right).toBeCloseTo(typing.right, 1);
  }

  async function staysPut(align: string, side: "left" | "middle" | "right") {
    await page.getByLabel("Text align", { exact: true }).selectOption(align);
    await page.getByTestId("canvas").focus();
    const start = await edges();
    await type("The night ferry leaves at ten");
    expect((await edges())[side]).toBeCloseTo(start[side], 1);
    await type("Pier");
    expect((await edges())[side]).toBeCloseTo(start[side], 1);
  }

  await page.keyboard.press("t");
  await page.mouse.click(600, 300);
  await inline.fill("Pier");
  await inline.press("Escape");
  await expect(page.getByRole("button", { name: "Pier", exact: true })).toBeVisible();

  await staysPut("left", "left");
  await staysPut("center", "middle");
  await staysPut("right", "right");
  await type("The night ferry leaves at ten");
  await expect(page.getByRole("button", { name: "The night ferry leav…" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("text-names.png") });
});

test("Shift+F turns one rectangle into a frame and wraps anything else", async ({ page }) => {
  await draw(page, "r", [500, 300], [580, 360]);
  const id = await layers(page).getAttribute("data-id");
  await page.keyboard.press("Shift+f");
  await expect(layers(page)).toHaveCount(1);
  await expect(layers(page)).toHaveAttribute("data-kind", "Frame");
  expect(await layers(page).getAttribute("data-id")).toBe(id);
  await page.keyboard.press("Shift+f");
  await expect(layers(page)).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(layers(page)).toHaveAttribute("data-kind", "Rectangle");
});
