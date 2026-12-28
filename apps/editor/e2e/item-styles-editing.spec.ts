import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectShown, openHtml, shownBox, type Box } from "./placement-fixture.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const panel = (page: Page) => page.getByRole("region", { name: "Other styles" });

const listItem = (page: Page, name: string) =>
  page.locator(".left .item").filter({ hasText: new RegExp(`^${name}$`) });

const item = (name: string, css: string) =>
  `<div layer-name="${name}" style="width:80px;height:50px;flex-shrink:0;background:#ef4444;${css}"></div>`;

/** A row with children, above an empty free frame. */
const board = (children: string, row = "") =>
  `<div layer-name="Board" style="position:relative;width:900px;height:560px;background:#ffffff">
    <div layer-name="Row" style="position:absolute;left:20px;top:20px;display:flex;align-items:flex-start;gap:10px;width:500px;height:150px;padding:10px;background:#e0e7ff;${row}">${children}</div>
    <div layer-name="Free" style="position:absolute;left:20px;top:300px;width:400px;height:200px;background:#dcfce7"></div>
  </div>`;

const free = (children: string) =>
  `<div layer-name="Board" style="position:relative;width:900px;height:420px;background:#ffffff">${children}</div>`;

const absolute = (name: string, left: number, top: number, css = "") =>
  item(name, `position:absolute;left:${String(left)}px;top:${String(top)}px;${css}`);

const middle = ([x, y, width, height]: Box) => ({ x: x + width / 2, y: y + height / 2 });

const moved = ([x, y, width, height]: Box, dx: number, dy: number): Box => [
  x + dx,
  y + dy,
  width,
  height,
];

async function select(page: Page, name: string) {
  await listItem(page, name).click();
  await expect(page.locator(".left .row.chosen")).toContainText(name);
}

/** Press on the middle of a layer and move, without letting go. */
async function dragBy(page: Page, name: string, dx: number, dy: number) {
  await select(page, name);
  const from = middle(await shownBox(page, name));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
}

/** Check the left side of a layer to a tenth of a pixel. */
async function expectLeft(page: Page, name: string, left: number) {
  await expect.poll(async () => (await shownBox(page, name))[0]).toBeCloseTo(left, 1);
}

/** Names from left to right, as they are drawn. */
async function drawnOrder(page: Page, names: readonly string[]) {
  const boxes = await Promise.all(
    names.map(async (name) => ({ name, x: (await shownBox(page, name))[0] })),
  );

  return boxes
    .toSorted((a, b) => a.x - b.x)
    .map(({ name }) => name)
    .join("");
}

const level = (locator: Locator) =>
  locator.evaluate((element) => Number(getComputedStyle(element).zIndex));

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

const placedStyles = [
  ["a margin", "margin-left:40px;margin-top:20px"],
  ["a negative margin", "margin-left:-20px;margin-top:-5px"],
  ["an automatic margin", "margin-left:auto"],
  ["translate", "translate:30px 20px"],
  ["a percentage in transform", "transform:translateX(50%)"],
  ["translate before a turn", "transform:translate(30px, 10px) rotate(90deg)"],
] as const;

for (const [label, css] of placedStyles)
  test(`a child with ${label} stays under the pointer when it leaves a stack`, async ({ page }) => {
    await openHtml(page, board(item("A", "") + item("B", css)), "Board");
    const before = await shownBox(page, "B");
    const from = middle(before);
    const to = middle(await shownBox(page, "Free"));
    await dragBy(page, "B", to.x - from.x, to.y - from.y);
    const want = moved(before, to.x - from.x, to.y - from.y);
    await expectShown(page, "B", want);
    await page.mouse.up();
    await expectShown(page, "B", want);
    await expect(panel(page)).toHaveCount(0);

    await button(page, "Undo").click();
    await expectShown(page, "B", before);
  });

for (const css of ["margin:12px 0 0 16px", "translate:-50% 20%", "margin-left:10%;translate:1em 0"])
  test(`a free layer with ${css} moves with the pointer`, async ({ page }) => {
    await openHtml(page, free(absolute("B", 200, 90, css) + absolute("Z", 40, 300)), "Board");
    const before = await shownBox(page, "B");
    await dragBy(page, "B", 120, 47);
    await expectShown(page, "B", moved(before, 120, 47));
    await page.mouse.up();
    await expectShown(page, "B", moved(before, 120, 47));

    await page.keyboard.press("ArrowRight");
    await expectShown(page, "B", moved(before, 121, 47));
  });

test("a drop lands where the marker shows it when a sibling has its own order", async ({
  page,
}) => {
  const names = ["A", "B", "C", "D"];
  const children = item("A", "order:1") + item("B", "") + item("C", "") + item("D", "");
  await openHtml(page, board(children), "Board");
  expect(await drawnOrder(page, names)).toBe("BCDA");

  const from = middle(await shownBox(page, "B"));
  const to = middle(await shownBox(page, "D"));
  await dragBy(page, "B", to.x + 20 - from.x, 0);
  await expect(page.locator(".object[data-insertion]")).toHaveAttribute("data-name", "B");
  await expect.poll(() => drawnOrder(page, names)).toBe("CDBA");
  await page.mouse.up();
  await expect.poll(() => drawnOrder(page, names)).toBe("CDBA");

  // A comes last because of its order, so nothing can move past it, and no marker may say so.
  const [aLeft] = await shownBox(page, "A");
  const again = middle(await shownBox(page, "C"));
  await dragBy(page, "C", aLeft + 70 - again.x, 0);
  await expect(page.locator(".object[data-insertion]")).toHaveCount(0);
  await page.mouse.up();
  await expect.poll(() => drawnOrder(page, names)).toBe("CDBA");
});

/** A row in which `flex-grow` makes B much wider than its own 80 px, and `order` draws it first. */
async function openGrown(page: Page) {
  const styles = "margin-left:20px;margin-top:15px;flex-grow:1;order:-1";
  await openHtml(page, board(item("A", "") + item("B", styles)), "Board");
  const a = await shownBox(page, "A");
  const b = await shownBox(page, "B");
  expect(b[2]).toBeGreaterThan(300);

  return { a, b };
}

test("Absolute keeps the size and place that flex sizing gave", async ({ page }) => {
  const { b } = await openGrown(page);
  await select(page, "B");
  await page.getByLabel("Position", { exact: true }).selectOption("absolute");
  await expect(panel(page)).toHaveCount(0);
  await expectShown(page, "B", b);
});

test("Remove flex keeps the size and place that flex sizing gave", async ({ page }) => {
  const { a, b } = await openGrown(page);
  await select(page, "Row");
  await button(page, "Remove flex").click();
  await expect(button(page, "Remove flex")).toHaveCount(0);
  await expectShown(page, "A", a);
  await expectShown(page, "B", b);
});

for (const [action, keys] of [
  ["Wrap in flex", "Shift+KeyA"],
  ["Frame selection", "ControlOrMeta+Alt+KeyG"],
] as const)
  test(action + " hands the placement styles to the new frame", async ({ page }) => {
    const { a, b } = await openGrown(page);
    await select(page, "B");
    await page.keyboard.press(keys);
    await expect(page.locator(".left .row.chosen")).not.toHaveText("B");
    await expectShown(page, "A", a);
    await expectShown(page, "B", b);
    await expect(panel(page)).toContainText("margin-left");
    await select(page, "B");
    await expect(panel(page)).toHaveCount(0);
  });

test("a frame around two children of a stack stands where they stood", async ({ page }) => {
  const { a, b } = await openGrown(page);
  await select(page, "A");
  await listItem(page, "B").click({ modifiers: ["Shift"] });
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(page.locator(".left .row.chosen")).toHaveCount(1);
  await expectShown(page, "A", a);
  await expectShown(page, "B", b);
});

for (const css of ["flex-grow:1", "flex:2 1 0px", "flex-basis:120px"])
  test(`a width set by hand replaces ${css}`, async ({ page }) => {
    await openHtml(page, board(item("A", "") + item("B", css)), "Board");
    const [x, y, width, height] = await shownBox(page, "B");
    await select(page, "B");
    await page.mouse.move(x + width, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width + 30, y + height / 2, { steps: 5 });
    await expectShown(page, "B", [x, y, width + 30, height]);
    await page.mouse.up();
    await expectShown(page, "B", [x, y, width + 30, height]);

    await button(page, "Undo").click();
    await expectShown(page, "B", [x, y, width, height]);
    const input = page.getByRole("spinbutton", { name: "width", exact: true });
    await input.fill("200");
    await input.press("Enter");
    await expectShown(page, "B", [x, y, 200, height]);
  });

for (const css of ["margin-left:200px", "translate:200px 0", "transform:translateX(250%)"])
  test(`tools measure a free layer with ${css} where it is drawn`, async ({ page }) => {
    await openHtml(page, free(absolute("B", 40, 40, css) + absolute("Z", 40, 240)), "Board");
    const b = await shownBox(page, "B");
    const z = await shownBox(page, "Z");
    expect(b[0] - z[0]).toBeCloseTo(200, 0);

    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.down("Control");
    await page.mouse.move(b[0] - 12, b[1] - 12);
    await page.mouse.down();
    await page.mouse.move(b[0] + 92, b[1] + 62, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up("Control");
    await expect(page.locator(".left .row.chosen")).toHaveText(["B"]);

    await listItem(page, "Z").click({ modifiers: ["Shift"] });
    const group = await page.locator(".group-bounds").boundingBox();
    expect(group?.x).toBeCloseTo(z[0], 0);
    expect(group?.width).toBeCloseTo(280, 0);

    await page.keyboard.press("Alt+KeyA");
    await expectShown(page, "B", [z[0], b[1], b[2], b[3]]);
  });

test("copied styles leave placement alone", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const children =
    item("A", "background:#00aa00;clip-path:inset(2px)") +
    item("B", "margin-left:40px;flex-grow:1;order:-1;cursor:pointer");

  await openHtml(page, board(children), "Board");
  const a = await shownBox(page, "A");
  const b = await shownBox(page, "B");
  await select(page, "A");
  await page.keyboard.press("Alt+Shift+KeyC");
  await select(page, "B");
  await page.keyboard.press("Alt+Shift+KeyV");
  await expect(page.locator('.camera [data-name="B"]')).toHaveCSS(
    "background-color",
    "rgb(0, 170, 0)",
  );
  await expect(panel(page)).toContainText("clip-path");
  await expect(panel(page)).toContainText("margin-left");
  await expect(panel(page)).not.toContainText("cursor");
  await expectShown(page, "A", a);
  await expectShown(page, "B", b);
});

test("a high z-index stays below the pen preview", async ({ page }) => {
  await openHtml(
    page,
    free(absolute("B", 40, 40, "z-index:9999;width:400px;height:300px")),
    "Board",
  );
  const [x, y] = await shownBox(page, "B");
  await page.keyboard.press("Escape");
  await page.keyboard.press("KeyP");
  await page.mouse.click(x + 60, y + 60);
  await page.mouse.click(x + 200, y + 100);
  await page.mouse.move(x + 260, y + 60);

  const overlay = page.locator(".pen-overlay");
  await expect(overlay).toBeVisible();

  const layer = page.locator('.camera [data-name="B"]');
  expect(await level(overlay)).toBeGreaterThan(await level(layer));
});

test("a dragged layer snaps by the place where its placement styles draw it", async ({ page }) => {
  await openHtml(
    page,
    free(
      absolute("Mark", 300, 40) + absolute("Loose", 40, 200, "margin-left:33px;translate:14px 7px"),
    ),
    "Board",
  );
  const mark = await shownBox(page, "Mark");
  const loose = await shownBox(page, "Loose");

  // Two pixels short of the left side of Mark, which is near enough to snap.
  await dragBy(page, "Loose", mark[0] - loose[0] - 2, 41);
  await expectLeft(page, "Loose", mark[0]);
  await page.mouse.up();
  await expectLeft(page, "Loose", mark[0]);
});

const names = ["A", "B", "C"] as const;

const shownBoxes = (page: Page) => Promise.all(names.map((name) => shownBox(page, name)));

const rounded = (boxes: readonly Box[]) => boxes.map((box) => box.map(Math.round));

/** Check that A, B and C are all drawn in these places. */
async function expectAll(page: Page, want: readonly Box[]) {
  await expect.poll(async () => rounded(await shownBoxes(page))).toEqual(rounded(want));
}

const grid = "display:grid;grid-template-columns:1fr 1fr";

const percentLimits = [
  ["row", "", "min-width:40%"],
  ["row", "", "max-width:12%"],
  ["grid", grid, "min-width:40%"],
  ["grid", grid, "max-width:12%"],
  ["grid", grid, "min-height:60%"],
] as const;

for (const [flow, css, limit] of percentLimits) {
  const open = async (page: Page) => {
    await openHtml(page, board(item("A", "") + item("B", limit) + item("C", ""), css), "Board");

    return shownBoxes(page);
  };

  test(`Absolute keeps the size that ${limit} gives in a ${flow}`, async ({ page }) => {
    const [, b] = await open(page);

    if (b === undefined) throw new Error("Missing layer B");
    await select(page, "B");
    await page.getByLabel("Position", { exact: true }).selectOption("absolute");
    await expect(panel(page)).toHaveCount(0);
    await expectShown(page, "B", b);
  });

  test(`removing a ${flow} keeps the size that ${limit} gives`, async ({ page }) => {
    const before = await open(page);
    await select(page, "Row");
    await button(page, "Remove " + (flow === "row" ? "flex" : "grid")).click();
    await expect(page.locator(".wrap-remove")).toHaveCount(0);
    await expectAll(page, before);
  });

  for (const keys of ["Shift+KeyA", "ControlOrMeta+Alt+KeyG"])
    test(`${keys} around a layer with ${limit} in a ${flow} moves nothing`, async ({ page }) => {
      const before = await open(page);
      await select(page, "B");
      await page.keyboard.press(keys);
      await expect(page.locator(".left .row.chosen")).not.toHaveText("B");
      await expectAll(page, before);
      await page.keyboard.press("ControlOrMeta+Shift+KeyG");
      await expect(page.locator(".left .row.chosen")).toHaveText("B");
      await expectAll(page, before);
    });
}

for (const [turn, title] of [
  ["rotate(180deg) translate(20px, 10%)", "turned"],
  ["scaleX(-1) translate(30px, 5px)", "mirrored"],
] as const)
  test(`a frame around a ${title} layer with a translation moves nothing`, async ({ page }) => {
    await openHtml(
      page,
      board(item("A", "") + item("B", `transform:${turn};translate:0 20%`) + item("C", "")),
      "Board",
    );
    const before = await shownBoxes(page);
    const [, b] = before;

    if (b === undefined) throw new Error("Missing layer B");
    await select(page, "B");
    await page.keyboard.press("ControlOrMeta+Alt+KeyG");
    await expect(page.locator(".left .row.chosen")).not.toHaveText("B");
    await expectShown(page, "B", b);
    await page.keyboard.press("ControlOrMeta+Shift+KeyG");
    await expect(page.locator(".left .row.chosen")).toHaveText("B");
    await expectAll(page, before);
  });

test("removing a layout keeps a stack open that shrank to its content", async ({ page }) => {
  const stack =
    '<div layer-name="B" style="display:flex;width:300px;height:60px;flex-shrink:1;background:#bfdbfe"><div layer-name="C" style="flex-shrink:0;width:150px;height:30px;background:#3b82f6"></div></div>';

  await openHtml(page, board(item("A", "width:400px") + stack), "Board");
  const before = await shownBoxes(page);
  await select(page, "B");
  await button(page, "Remove flex").click();
  await expect(button(page, "Remove flex")).toHaveCount(0);
  await expectAll(page, before);
});

test("a frame around a text that shrank to its content stays as high", async ({ page }) => {
  const text =
    '<div layer-name="B" style="width:73px;height:112px;flex-shrink:3;line-height:24px">Three short words</div>';

  await openHtml(
    page,
    board(item("A", "") + text + item("C", ""), "flex-direction:column"),
    "Board",
  );
  const before = await shownBoxes(page);
  await select(page, "B");
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(page.locator(".left .row.chosen")).not.toHaveText("B");
  await expectAll(page, before);
});

/** Layers that divide the room of their row together. */
const flexing = {
  "two growing layers": ["flex-grow:1", "width:160px;flex-grow:1", ""],
  "a growing layer at its limit": ["flex-grow:1", "flex-grow:1;max-width:100px", ""],
  "two shrinking layers": ["width:300px;flex-shrink:1", "width:200px;flex-shrink:1", ""],
  "a shrinking layer at its limit": [
    "width:300px;flex-shrink:1",
    "width:200px;flex-shrink:1;min-width:180px",
    "",
  ],
  "a basis below the limit": ["", "flex-basis:10%;min-width:90px", "flex-grow:1"],
} as const;

for (const [title, [a, b, c]] of Object.entries(flexing))
  for (const keys of ["Shift+KeyA", "ControlOrMeta+Alt+KeyG"])
    test(`${keys} around one of ${title} moves nothing`, async ({ page }) => {
      await openHtml(page, board(item("A", a) + item("B", b) + item("C", c)), "Board");
      const before = await shownBoxes(page);
      await select(page, "B");
      await page.keyboard.press(keys);
      await expect(page.locator(".left .row.chosen")).not.toHaveText("B");
      await expectAll(page, before);
      await page.keyboard.press("ControlOrMeta+Shift+KeyG");
      await expect(page.locator(".left .row.chosen")).toHaveText("B");
      await expectAll(page, before);
    });

const styledChildren =
  item("A", "margin-left:20px;order:1") +
  item("B", "flex-grow:1;margin-top:12px") +
  item("C", "align-self:flex-end;max-width:10%;z-index:2");

for (const keys of ["Shift+KeyF", "ControlOrMeta+Alt+KeyG"])
  test(`${keys} around a stack leaves the styles of its children alone`, async ({ page }) => {
    await openHtml(page, board(styledChildren), "Board");
    const before = await shownBoxes(page);
    await select(page, "Row");
    await page.keyboard.press(keys);
    await expect(page.locator(".left .row.chosen")).not.toHaveText("Row");
    await expectAll(page, before);
    await select(page, "B");
    await expect(panel(page)).toContainText("flex-grow");
    await expect(panel(page)).toContainText("margin-top");
  });

const sizing = (page: Page) => page.getByLabel("Width sizing", { exact: true });

for (const [css, shown] of [
  ["flex-grow:1", "Fill"],
  ["flex-basis:120px", "Flex"],
  ["flex-shrink:1;width:700px", "Flex"],
] as const)
  test(`the sizing menu says ${shown} for ${css}, and Fixed keeps that size`, async ({ page }) => {
    await openHtml(page, board(item("A", "") + item("B", css) + item("C", "")), "Board");
    const before = await shownBoxes(page);
    await select(page, "B");
    await expect(sizing(page).locator("option:checked")).toHaveText(shown);
    await sizing(page).selectOption("fixed");
    await expect(sizing(page).locator("option:checked")).toHaveText("Fixed");
    await expect(panel(page)).toHaveCount(0);
    await expectAll(page, before);
    await button(page, "Undo").click();
    await expect(sizing(page).locator("option:checked")).toHaveText(shown);
    await expectAll(page, before);
  });

test("pasting a growing layer into its own row shares the room like Duplicate", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openHtml(page, board(item("A", "") + item("B", "flex-grow:1") + item("C", "")), "Board");

  const widths = () =>
    page
      .locator('.camera [data-name="B"]')
      .evaluateAll((all) => all.map((element) => element.getBoundingClientRect().width));

  await select(page, "B");
  await page.keyboard.press("ControlOrMeta+KeyD");
  await expect.poll(async () => (await widths()).length).toBe(2);
  const duplicated = await widths();
  expect(duplicated[0]).toBeCloseTo(duplicated[1] ?? 0, 1);
  await button(page, "Undo").click();
  await expect.poll(async () => (await widths()).length).toBe(1);
  await select(page, "B");
  await page.keyboard.press("ControlOrMeta+KeyC");
  await expect(page.getByText("Copied layers")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+KeyV");
  await expect.poll(widths).toEqual(duplicated);
});
