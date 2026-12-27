import { expect, test, type Page } from "@playwright/test";
import {
  ColorTokenId,
  defaultShaderFill,
  fromSheet,
  isShaderFill,
  LayerId,
  newLayer,
  withShaderColorToken,
  type DesignFile,
  type Layer,
  type ShaderFill,
} from "@draftroom/core";
import {
  canvasLayer,
  dragSlider,
  enter,
  holdSlider,
  openDesign,
  openPicker,
  picker,
  savedLayer,
  selectLayer,
  valueField,
} from "./color-picker-page.ts";

const ink = ColorTokenId.make("ink");

const area = "Saturation and brightness";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** The panel lists the last color first, so "Shader color 3" is the first one here. */
const mesh: ShaderFill = withShaderColorToken(
  {
    ...defaultShaderFill("mesh-gradient"),
    paused: true,
    colors: ["#0000ff80", "#00ff00", "#ffffff"],
  },
  "colors.0",
  ink,
);

function noise(colorFront: string): ShaderFill {
  const fill = defaultShaderFill("neuro-noise");

  return { ...fill, paused: true, params: { ...fill.params, colorFront } };
}

const rectangle = (name: string, x: number, fill: Layer["fill"]): Layer => ({
  ...newLayer(LayerId.make(name.toLowerCase()), "Rectangle", { x, y: 0, width: 200, height: 150 }),
  name,
  fill,
});

function designOf(...layers: readonly Layer[]): DesignFile {
  const file = fromSheet({ version: 1, name: "Shader colors", layers: [] });

  return {
    ...file,
    pages: [{ ...file.pages[0], layers }],
    colorTokens: [{ id: ink, name: "Ink", value: "#0000ff" }],
  };
}

async function savedShader(page: Page, name: string): Promise<ShaderFill> {
  const { fill } = await savedLayer(page, name);

  if (!isShaderFill(fill)) throw new Error("Expected a shader fill");

  return fill;
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 1484, height: 1066 }));

test("one drag over a shader color is one undo step with a live preview", async ({ page }) => {
  // The canvas centers both layers, so the picker does not cover the left one.
  await openDesign(page, designOf(rectangle("Mesh", 0, mesh), rectangle("Card", 500, "#ffffff")));
  await selectLayer(page, "Mesh");
  await openPicker(page, "Shader color 3");
  const canvas = canvasLayer(page, "Mesh");
  const before = await canvas.screenshot();
  await holdSlider(page, area, [0.9, 0.1], [0.4, 0.6]);
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  expect(await savedShader(page, "Mesh")).toEqual(mesh);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(true);
  await expect(picker(page)).toBeVisible();

  // Another color drops the token link, and keeps its transparency and the other colors.
  await dragSlider(page, area, [0.9, 0.1], [0.4, 0.6]);
  await expect.poll(() => savedShader(page, "Mesh")).not.toEqual(mesh);
  const dragged = await savedShader(page, "Mesh");
  expect(dragged.colorTokens).toBeUndefined();
  expect(dragged.colors?.[0]).toMatch(/^#[0-9a-f]{6}80$/);
  expect(dragged.colors?.slice(1)).toEqual(mesh.colors?.slice(1));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => savedShader(page, "Mesh")).toEqual(mesh);
  await expect(picker(page)).toBeVisible();
});

test("the opacity of a shader color keeps the token link, and Previous brings it back", async ({
  page,
}) => {
  await openDesign(page, designOf(rectangle("Mesh", 0, mesh)));
  await selectLayer(page, "Mesh");
  await openPicker(page, "Shader color 3");
  await dragSlider(page, "Opacity", [0.5, 0.5], [0.5, 0.8]);
  await expect.poll(() => savedShader(page, "Mesh")).not.toEqual(mesh);
  const faded = await savedShader(page, "Mesh");
  expect(faded.colorTokens).toEqual({ "colors.0": ink });
  expect(faded.colors?.[0]).toMatch(/^#0000ff[0-9a-f]{2}$/);

  await enter(valueField(page), "10B981");
  await expect.poll(async () => (await savedShader(page, "Mesh")).colorTokens).toBeUndefined();
  await picker(page)
    .getByRole("button", { name: /previous/i })
    .click();
  await expect.poll(() => savedShader(page, "Mesh")).toEqual(mesh);
});

test("an open picker stays with its shader color when the list changes", async ({ page }) => {
  await openDesign(page, designOf(rectangle("Mesh", 0, mesh)));
  await selectLayer(page, "Mesh");
  await openPicker(page, "Shader color 3");
  await button(page, "Move shader color 3 up").click();
  await expect(picker(page)).toBeVisible();
  await enter(valueField(page), "10B981");
  await expect
    .poll(async () => (await savedShader(page, "Mesh")).colors)
    .toEqual(["#00ff00", "#10b98180", "#ffffff"]);

  await button(page, "Remove shader color 1").click();
  await expect(picker(page)).toBeVisible();
  await enter(valueField(page), "EE572D");
  await expect
    .poll(async () => (await savedShader(page, "Mesh")).colors)
    .toEqual(["#00ff00", "#ee572d80"]);

  // The color itself goes away, and its place belongs to another color.
  await button(page, "Add shader color").click();
  await expect(picker(page)).toBeVisible();
  await button(page, "Remove shader color 2").click();
  await expect(picker(page)).toHaveCount(0);
  await openPicker(page, "Shader color 1");
  await enter(valueField(page), "112233");
  await expect
    .poll(async () => (await savedShader(page, "Mesh")).colors)
    .toEqual(["#00ff00", "#112233"]);
});

test("a shader color parameter of several layers keeps each opacity", async ({ page }) => {
  await openDesign(
    page,
    designOf(rectangle("One", 0, noise("#ff0000")), rectangle("Two", 240, noise("#00ff0080"))),
  );
  await selectLayer(page, "One");
  await selectLayer(page, "Two", true);
  await expect(button(page, "Shader foreground")).toHaveAttribute("data-color", "mixed");
  await openPicker(page, "Shader foreground");
  await enter(valueField(page), "10B981");
  await expect
    .poll(async () => (await savedShader(page, "One")).params["colorFront"])
    .toBe("#10b981");
  expect((await savedShader(page, "Two")).params["colorFront"]).toBe("#10b98180");
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await savedShader(page, "Two")).params["colorFront"])
    .toBe("#00ff0080");
});

test("the picker closes when its shader becomes another one", async ({ page }) => {
  await openDesign(page, designOf(rectangle("One", 0, noise("#ff0000"))));
  await selectLayer(page, "One");
  await openPicker(page, "Shader background");
  await page.getByLabel("Fill type", { exact: true }).selectOption("dithering");
  await expect(button(page, "Shader background")).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
});
