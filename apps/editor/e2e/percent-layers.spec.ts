import { expect, test, type Page } from "@playwright/test";
import {
  fromSheet,
  LayerId,
  newLayer,
  relativeSizing,
  ThemeTokenId,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { enable, inOrder, invoke } from "./mcp-client.ts";

const hug = { mode: "hug", min: null, max: null } as const;

const fill = { mode: "fill", min: null, max: null } as const;

const row = { direction: "row", gap: 0, padding: 0, align: "start", justify: "start" } as const;

const stretch = { horizontal: "scale", vertical: "start" } as const;

type Box = Pick<Layer, "x" | "y" | "width" | "height">;

function layer(
  name: string,
  kind: Layer["kind"],
  box: Box,
  parent: string | null = null,
  more: Partial<Layer> = {},
): Layer {
  const owner = parent === null ? null : LayerId.make(parent);

  return { ...newLayer(LayerId.make(name), kind, box, owner), name, ...more };
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function field(page: Page, name: string) {
  return page.getByRole("spinbutton", { name, exact: true });
}

async function enter(page: Page, name: string, text: string) {
  await field(page, name).fill(text);
  await field(page, name).press("Enter");
}

async function open(page: Page, layers: readonly Layer[], tokens?: DesignFile["themeTokens"]) {
  const file = fromSheet({ version: 1, name: "Percent", layers });
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "percent.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ ...file, ...(tokens !== undefined && { themeTokens: tokens }) }),
    ),
  });
}

/** The horizontal span on screen, relative to the parent. */
function span(page: Page, name: string) {
  return page.locator('[data-id="' + name + '"]').evaluate((element) => {
    const { left, width } = getComputedStyle(element);

    return [Number.parseFloat(left), Number.parseFloat(width)];
  });
}

async function center(page: Page, name: string) {
  const box = await page.locator('[data-id="' + name + '"]').boundingBox();

  if (box === null) throw new Error("Missing " + name);

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Hold the pointer on the W label. */
async function grabWidth(page: Page) {
  const box = await page.locator(".scrub-label").first().boundingBox();

  if (box === null) throw new Error("Missing label");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();

  return (by: number, steps = 1) => page.mouse.move(start.x + by, start.y, { steps });
}

const board = layer("board", "Frame", { x: 0, y: 0, width: 300, height: 100 });

test("a label drag changes a parent from its starting size, and is one undo step", async ({
  page,
}) => {
  await open(page, [
    board,
    layer("card", "Rectangle", { x: 33, y: 10, width: 51, height: 50 }, "board", { pins: stretch }),
  ]);
  await button(page, "board").click();

  const outAndBack = await grabWidth(page);
  await outAndBack(-150, 150);
  await expect(field(page, "width")).toHaveValue("150");
  await outAndBack(-10, 140);
  await page.mouse.up();
  await expect(field(page, "width")).toHaveValue("290");
  await enter(page, "width", "300");
  expect(await span(page, "card")).toEqual([33, 51]);

  // Edits a second apart are separate undo steps. A drag stays one however long it is held.
  const slow = await grabWidth(page);
  await slow(40, 4);
  await page.waitForTimeout(1200);
  await slow(80, 4);
  expect(await span(page, "board")).toEqual([0, 380]);
  await page.mouse.up();
  await expect(field(page, "width")).toHaveValue("380");
  await button(page, "Undo").click();
  await expect(field(page, "width")).toHaveValue("300");

  // Escape drops the preview and keeps the selection.
  const dropped = await grabWidth(page);
  await dropped(50, 4);
  await expect(field(page, "width")).toHaveValue("350");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(field(page, "width")).toHaveValue("300");
  expect(await span(page, "board")).toEqual([0, 300]);
});

test("a Stretch layer keeps its size after its parent goes through a hundred sizes", async ({
  page,
}) => {
  await open(page, [
    board,
    layer("card", "Rectangle", { x: 33, y: 10, width: 51, height: 50 }, "board", { pins: stretch }),
  ]);
  await button(page, "board").click();
  await field(page, "width").focus();

  const steps = ["ArrowDown", "ArrowUp"].flatMap((key) => Array.from({ length: 50 }, () => key));
  await inOrder(steps, (key) => field(page, "width").press(key));
  await expect(field(page, "width")).toHaveValue("300");
  expect(await span(page, "card")).toEqual([33, 51]);
});

for (const [name, sizing] of [
  ["Relative", relativeSizing(50)],
  ["Fill", fill],
] as const)
  test(
    "choosing Stretch in a " + name + " parent moves nothing, and the layer follows the pointer",
    async ({ page }) => {
      const width = name === "Relative" ? 1000 : 500;
      await open(page, [
        layer("wide", "Frame", { x: 0, y: 0, width, height: 100 }, null, { layout: row }),
        // The saved width is older than the 500px on screen.
        layer("pane", "Frame", { x: 0, y: 0, width: 200, height: 100 }, "wide", {
          widthSizing: sizing,
        }),
        layer("card", "Rectangle", { x: 20, y: 10, width: 100, height: 50 }, "pane"),
      ]);
      expect(await span(page, "pane")).toEqual([0, 500]);
      await button(page, "card").click();
      await page.getByLabel("Horizontal pin").selectOption("scale");
      expect(await span(page, "card")).toEqual([20, 100]);
      await expect(field(page, "x")).toHaveValue("20");
      await expect(field(page, "width")).toHaveValue("20%");
      const from = await center(page, "card");

      const zoom = await page
        .locator('[data-id="card"]')
        .evaluate((element) => element.getBoundingClientRect().width / 100);

      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.keyboard.down("Control");
      await page.mouse.move(from.x + 10 * zoom, from.y, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.up("Control");
      const to = await center(page, "card");
      expect(Math.abs(to.x - from.x - 10 * zoom)).toBeLessThanOrEqual(1);

      const [dragged = 0] = await span(page, "card");
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => span(page, "card")).toEqual([dragged + 1, 100]);
      await expect(field(page, "x")).toHaveValue(String(dragged + 1));
    },
  );

test("choosing Stretch on a Fit text keeps its size and shows it as Fixed", async ({ page }) => {
  await open(page, [
    layer("board", "Frame", { x: 0, y: 0, width: 400, height: 100 }),
    layer("label", "Text", { x: 20, y: 10, width: 160, height: 24 }, "board", {
      text: "Hi",
      widthSizing: hug,
      heightSizing: hug,
    }),
  ]);
  const [left = 0, width = 0] = await span(page, "label");
  expect(width).toBeLessThan(60);
  await button(page, "label").click();
  await page.getByLabel("Horizontal pin").selectOption("scale");
  const [nextLeft, nextWidth = 0] = await span(page, "label");
  expect(nextLeft).toBe(left);
  // Insets draw in half pixels, and the text must not lose room.
  expect(nextWidth).toBeGreaterThanOrEqual(width);
  expect(nextWidth).toBeLessThanOrEqual(width + 0.5);
  await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
  await expect(field(page, "width")).toBeVisible();
});

test("adding a layout keeps a Relative child where it was", async ({ page }) => {
  await open(page, [
    layer("board", "Frame", { x: 0, y: 0, width: 400, height: 300 }),
    layer("half", "Rectangle", { x: 100, y: 20, width: 200, height: 50 }, "board", {
      widthSizing: relativeSizing(50),
    }),
    layer("other", "Rectangle", { x: 100, y: 100, width: 200, height: 50 }, "board"),
  ]);
  const half = page.locator('[data-id="half"]');
  await button(page, "board").click();
  const before = await half.boundingBox();
  await page.keyboard.press("Shift+A");
  await expect(button(page, "Remove flex")).toBeVisible();
  expect(await half.boundingBox()).toEqual(before);
});

test("a Relative or Stretch layer dropped into a Fit stack keeps its size on screen", async ({
  page,
}) => {
  await open(page, [
    layer("board", "Frame", { x: 0, y: 0, width: 400, height: 200 }),
    layer("half", "Rectangle", { x: 10, y: 10, width: 200, height: 50 }, "board", {
      widthSizing: relativeSizing(50),
    }),
    layer("span", "Rectangle", { x: 40, y: 100, width: 120, height: 50 }, "board", {
      pins: stretch,
    }),
    layer("stack", "Frame", { x: 0, y: 300, width: 200, height: 80 }, null, {
      layout: row,
      widthSizing: hug,
      heightSizing: hug,
    }),
    layer("first", "Rectangle", { x: 0, y: 0, width: 100, height: 80 }, "stack"),
    layer("last", "Rectangle", { x: 0, y: 0, width: 100, height: 80 }, "stack"),
  ]);

  await inOrder(["half", "span"], async (name) => {
    const node = page.locator('[data-id="' + name + '"]');
    const before = await node.boundingBox();
    const target = await page.locator('[data-id="last"]').boundingBox();

    if (before === null || target === null) throw new Error("Missing layers");
    await button(page, name).click();
    await page.mouse.move(before.x + 20, before.y + 20);
    await page.mouse.down();
    await page.mouse.move(target.x + 8, target.y + 30, { steps: 8 });
    await expect(page.locator('[data-id="stack"]')).toHaveAttribute("data-drop-target", "true");
    const held = await node.boundingBox();
    expect(held?.width).toBeCloseTo(before.width, 1);
    await page.mouse.up();
    await expect(node).toHaveCSS("position", "relative");
    expect((await node.boundingBox())?.width).toBeCloseTo(before.width, 1);
    await button(page, name).click();
    await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
  });

  expect((await span(page, "stack"))[1]).toBe(520);
  await button(page, "stack").click();
  await expect(page.getByLabel("Width sizing")).toHaveValue("hug");
});

test("a size token and a percentage replace each other", async ({ page }) => {
  await open(
    page,
    [
      layer("board", "Frame", { x: 0, y: 0, width: 400, height: 200 }),
      layer("card", "Rectangle", { x: 40, y: 10, width: 200, height: 50 }, "board", {
        widthSizing: relativeSizing(50),
      }),
      layer("span", "Rectangle", { x: 40, y: 100, width: 120, height: 50 }, "board", {
        pins: stretch,
      }),
    ],
    [{ id: ThemeTokenId.make("wide"), kind: "container", name: "wide", value: 240 }],
  );
  const token = page.getByLabel("Width token", { exact: true });

  await inOrder(
    [
      ["card", 40],
      ["span", 40],
    ] as const,
    async ([name, x]) => {
      await button(page, name).click();
      await token.selectOption({ value: "wide" });
      await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");
      await expect.poll(() => span(page, name)).toEqual([x, 240]);
      await expect(token).toHaveValue("wide");
    },
  );

  await page.getByLabel("Width sizing").selectOption("relative");
  await expect(token).toHaveValue("");
  await expect.poll(() => span(page, "span")).toEqual([40, 240]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await button(page, "span").click();
  await expect(token).toHaveValue("wide");
});

test("agents keep percentages, and a Relative child fixes a Fit stack", async ({ page }) => {
  await open(page, [
    layer("board", "Frame", { x: 0, y: 0, width: 400, height: 300 }),
    layer("card", "Rectangle", { x: 10, y: 10, width: 50, height: 50 }, "board", { pins: stretch }),
    layer("late", "Rectangle", { x: 10, y: 80, width: 50, height: 50 }, "board"),
    // The saved width is older than the 300px that the two children take.
    layer("stack", "Frame", { x: 1000, y: 0, width: 240, height: 100 }, null, {
      layout: row,
      widthSizing: hug,
    }),
    layer("part", "Rectangle", { x: 0, y: 0, width: 100, height: 50 }, "stack"),
    layer("rest", "Rectangle", { x: 0, y: 0, width: 200, height: 50 }, "stack"),
  ]);
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const fragments = [
      ["Flex", "display:flex;width:50%;height:40px"],
      ["Plain", "width:50%;height:40px;background:red"],
    ] as const;

    await inOrder(fragments, async ([name, style]) => {
      await invoke(client, "write_html", {
        targetNodeId: "board",
        mode: "insert-children",
        html: '<div layer-name="' + name + '" style="' + style + '"><p>Hi</p></div>',
      });
      await button(page, name).click();
      await expect(page.getByLabel("Width sizing")).toHaveValue("relative");
      await expect(field(page, "width")).toHaveValue("50%");
      await expect(page.locator(".rendered-size")).toContainText("200 ×");
    });

    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["part"], styles: { width: "50%" } }],
    });
    await expect.poll(() => span(page, "stack")).toEqual([1000, 300]);
    expect((await span(page, "part"))[1]).toBe(150);
    await button(page, "stack").click();
    await expect(page.getByLabel("Width sizing")).toHaveValue("fixed");

    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["card"], styles: { left: "100px", right: "60%" } }],
    });
    await expect.poll(() => span(page, "card")).toEqual([100, 60]);

    await invoke(client, "update_styles", {
      updates: [
        { nodeIds: ["late"], styles: { left: "10%", right: "60%" } },
        { nodeIds: ["board"], styles: { width: "800px" } },
      ],
    });
    await expect.poll(() => span(page, "late")).toEqual([80, 240]);
  } finally {
    await client.close();
  }
});

const document = (css: string, body: string) =>
  "<!doctype html><html><head><style>*{margin:0}" +
  css +
  "</style></head><body>" +
  body +
  "</body></html>";

const blue = "background:#2563eb";

// Each case has the sizes that the browser itself draws for the .q elements.
const imports = [
  {
    name: "a height in a parent without one",
    html: document(
      ".wrap{display:flex;flex-direction:column;width:300px}.a{height:100px;background:red}.q{height:100%;font-size:16px;line-height:18px;" +
        blue +
        "}",
      "<div class='wrap'><div class='a'></div><div class='q'>Hello</div></div>",
    ),
    sizes: [[300, 18]],
  },
  {
    name: "a width that shrinks beside a sibling",
    html: document(
      ".wrap{display:flex;width:300px;height:50px}.i{width:100px;flex-shrink:0;background:red}.q{width:100%;" +
        blue +
        "}",
      "<div class='wrap'><div class='i'></div><div class='q'></div></div>",
    ),
    sizes: [[200, 50]],
  },
  {
    name: "two halves with a gap",
    html: document(
      ".wrap{display:flex;width:300px;height:50px;gap:20px}.q{width:50%;" + blue + "}",
      "<div class='wrap'><div class='q'></div><div class='q'></div></div>",
    ),
    sizes: [
      [140, 50],
      [140, 50],
    ],
  },
  {
    name: "a content box with padding",
    html: document(
      ".wrap{display:flex;width:400px;height:100px}.q{width:50%;padding:20px;" + blue + "}",
      "<div class='wrap'><div class='q'></div></div>",
    ),
    sizes: [[240, 100]],
  },
  {
    // An inline fragment is not laid out before it is imported, so the sibling keeps its 100px.
    name: "a fragment that is wider than its row",
    html:
      '<div style="display:flex;width:300px;height:50px"><div style="width:100px;height:50px;background:red"></div><div style="width:100%;height:50px;' +
      blue +
      '"></div></div>',
    sizes: [[200, 50]],
  },
  {
    name: "a fragment with two halves and a gap",
    html:
      '<div style="display:flex;width:300px;height:50px;gap:20px"><div style="width:50%;height:50px;' +
      blue +
      '"></div><div style="width:50%;height:50px;' +
      blue +
      '"></div></div>',
    sizes: [
      [140, 50],
      [140, 50],
    ],
  },
] as const;

for (const { name, html, sizes } of imports)
  test("pasted HTML keeps the size of " + name, async ({ page }) => {
    await page.goto("/");
    await button(page, "New document").click();
    await page.evaluate((markup) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", markup);
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
    }, html);

    const drawn = () =>
      page.locator("[data-id]").evaluateAll((elements) =>
        elements.flatMap((element) => {
          const { width, height, backgroundColor } = getComputedStyle(element);

          return backgroundColor === "rgb(37, 99, 235)"
            ? [[Number.parseFloat(width), Number.parseFloat(height)]]
            : [];
        }),
      );

    await expect.poll(drawn).toEqual(sizes);
  });
