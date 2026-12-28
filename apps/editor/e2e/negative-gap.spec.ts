import { isDeepStrictEqual } from "node:util";
import {
  BreakpointId,
  fromSheet,
  LayerId,
  newLayer,
  type FrameLayout,
  type Layer,
} from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { createE2eDb } from "./collab-fixture.ts";
import { chooseLayer, showTab } from "./menu.ts";
import { enable, inOrder, invoke, openDesign } from "./mcp-client.ts";
import { packed, savedLayers, stackItems, stackLayer, unevenGaps } from "./overlap-fixture.ts";
import { diceOf } from "./placement-cases.ts";
import { openHtml } from "./placement-fixture.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const onCanvas = (page: Page, id: string) => page.locator(`.camera [data-id="${id}"]`);

const circle = { width: 48, height: 48 };

const people = stackLayer("People", { x: 40, y: 40 }, { ...packed, direction: "row", gap: -12 });

const list = stackLayer("List", { x: 40, y: 150 }, { ...packed, direction: "column", gap: -9 });

const tags = stackLayer(
  "Tags",
  { x: 340, y: 150 },
  { ...packed, direction: "row", gap: -7, wrap: { enabled: true, gap: -5, align: "start" } },
  { width: 160, widthSizing: { mode: "fixed", min: null, max: null } },
);

const loose: Layer = {
  ...newLayer(LayerId.make("Loose"), "Rectangle", { x: 420, y: 40, ...circle }),
  name: "Loose",
  fill: "#0f172a",
};

const fileOf = (layers: readonly Layer[]) => fromSheet({ version: 1, name: "Overlaps", layers });

const stacks = fileOf([
  people,
  ...stackItems("People", 5, circle),
  list,
  ...stackItems("List", 4, { width: 120, height: 40 }),
  tags,
  ...stackItems("Tags", 6, { width: 50, height: 36 }),
  loose,
]);

async function centerOf(page: Page, id: string) {
  const box = await onCanvas(page, id).boundingBox();

  if (box === null) throw new Error("Missing " + id);

  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

async function drag(page: Page, id: string, to: { readonly x: number; readonly y: number }) {
  // The left part of a box is never under its neighbor.
  const { box } = await centerOf(page, id);
  await page.mouse.move(box.x + 10, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

const childrenOf = async (page: Page, parent: string) =>
  (await savedLayers(page)).filter((layer) => layer.parent === parent);

const layoutOf = async (page: Page, id: string): Promise<FrameLayout | undefined> =>
  (await savedLayers(page)).find((layer) => layer.id === id)?.layout;

async function setField(page: Page, name: string, value: string) {
  await field(page, name).fill(value);
  await field(page, name).press("Enter");
}

test.use({ viewport: { width: 1484, height: 1066 } });

test("every edit of an overlapping stack keeps the overlap even, in one undo step", async ({
  page,
}, info) => {
  await openDesign(page, stacks);
  await page.keyboard.press("Digit0");
  const first = await savedLayers(page);
  expect(await unevenGaps(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath("overlaps.png") });

  const steps: readonly (readonly [name: string, pick: string, keys: string])[] = [
    ["delete the first", "People 0", "Delete"],
    ["hide the first", "People 0", "Control+Shift+h"],
    ["hide one in the middle", "List 1", "Control+Shift+h"],
    ["lock the first", "List 0", "Control+Shift+l"],
    ["duplicate the first", "People 0", "Control+d"],
    ["duplicate the last", "Tags 5", "Control+d"],
    ["move the first on", "People 0", "ArrowRight"],
    ["move the last back", "List 3", "ArrowUp"],
    ["move the first of some lines to the end", "Tags 0", "Control+]"],
  ];

  await inOrder(steps, async ([name, pick, keys]) => {
    await button(page, pick).click();
    await page.keyboard.press(keys);
    await expect.poll(() => savedLayers(page), name).not.toEqual(first);
    expect.soft(await unevenGaps(page), name).toEqual([]);
    await page.keyboard.press("Control+z");
    await expect.poll(() => savedLayers(page), name + ", undone").toEqual(first);
    expect.soft(await unevenGaps(page), name + ", undone").toEqual([]);
  });
});

test("layers go in and out of an overlapping stack by mouse and clipboard", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openDesign(page, stacks);
  await page.keyboard.press("Digit0");
  const third = await centerOf(page, "People-2");
  await drag(page, "Loose", { x: third.box.x + 6, y: third.y });
  await expect.poll(async () => (await childrenOf(page, "People")).length).toBe(6);
  expect((await childrenOf(page, "People")).map(({ name }) => name).indexOf("Loose")).toBe(2);
  expect(await unevenGaps(page)).toEqual([]);

  await drag(page, "People-0", { x: 900, y: 500 });
  await expect.poll(async () => (await childrenOf(page, "People")).length).toBe(5);
  expect(await unevenGaps(page)).toEqual([]);

  // The layer that left has nothing to move over.
  expect((await savedLayers(page)).find(({ id }) => id === "People-0")?.otherStyles).toBe(
    undefined,
  );

  await button(page, "List 2").click();
  await page.keyboard.press("Control+c");
  await button(page, "People").click();
  await page.keyboard.press("Control+v");
  await expect.poll(async () => (await childrenOf(page, "People")).length).toBe(6);
  expect(await unevenGaps(page)).toEqual([]);
});

test("the field, the arrow keys and the handle go below zero and back", async ({ page }) => {
  await openDesign(page, stacks);
  await page.keyboard.press("Digit0");
  await button(page, "People").click();
  await expect(field(page, "Gap")).toHaveValue("-12");
  await setField(page, "Gap", "2");
  await field(page, "Gap").press("ArrowDown");
  await field(page, "Gap").press("ArrowDown");
  await field(page, "Gap").press("ArrowDown");
  await field(page, "Gap").press("Enter");
  await expect.poll(async () => (await layoutOf(page, "People"))?.gap).toBe(-1);
  expect(await unevenGaps(page)).toEqual([]);

  // Padding stays at zero or more.
  await setField(page, "Padding", "-5");
  await expect
    .poll(async () => (await layoutOf(page, "People"))?.padding)
    .toBeGreaterThanOrEqual(0);

  await button(page, "List").click();
  const handle = await page.locator('[data-spacing-handle="gap"]').first().boundingBox();

  if (handle === null) throw new Error("Missing the gap handle");
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y - 4, { steps: 4 });
  await expect(page.getByTestId("spacing-reading")).toHaveText("Gap · -17px");
  await page.mouse.up();
  await expect.poll(async () => (await layoutOf(page, "List"))?.gap).toBe(-17);
  expect(await unevenGaps(page)).toEqual([]);

  await button(page, "Tags").click();
  await setField(page, "Row gap", "-20");
  await expect.poll(async () => (await layoutOf(page, "Tags"))?.wrap?.gap).toBe(-20);
  expect(await unevenGaps(page)).toEqual([]);
});

test("copied styles, components and agents carry a gap below zero", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openDesign(page, stacks);
  // Copied styles are the look of a layer. They never have its layout, so no overlap comes along.
  await button(page, "People 1").click();
  await page.keyboard.press("Alt+Shift+KeyC");
  await expect(page.locator("output.status")).toHaveText("Copied styles");
  await button(page, "List 0").click();
  await page.keyboard.press("Alt+Shift+KeyV");
  const pasted = async () => (await childrenOf(page, "List"))[0];
  await expect.poll(async () => (await pasted())?.fill).toBe("#228844");
  expect((await pasted())?.otherStyles).toBe(undefined);
  expect(await unevenGaps(page)).toEqual([]);

  await chooseLayer(page, button(page, "People"), "Components");
  await button(page, "Create component").click();
  await expect(page.getByRole("heading", { name: "Main component" })).toBeVisible();
  await button(page, "Create instance").click();
  await expect(button(page, "Detach instance")).toBeVisible();
  await setField(page, "Gap", "-30");
  const instance = async () => (await savedLayers(page)).find(({ instanceOf }) => instanceOf);
  await expect.poll(async () => (await instance())?.layout?.gap).toBe(-30);
  expect((await layoutOf(page, "People"))?.gap).toBe(-12);
  expect(await unevenGaps(page)).toEqual([]);

  await showTab(page, "Design");
  await onTree(page, "People-0").click();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await childrenOf(page, "People")).length).toBe(4);
  expect(await unevenGaps(page)).toEqual([]);

  const { client } = await enable(page, true);

  try {
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["List"], styles: { gap: "-15px" } }],
    });
    await expect.poll(async () => (await layoutOf(page, "List"))?.gap).toBe(-15);
    expect(await unevenGaps(page)).toEqual([]);

    const read = JSON.stringify(
      await invoke(client, "get_computed_styles", { nodeIds: ["List", "List-1", "Tags"] }),
    );

    expect(read).toContain('"gap":"-15px"');
    expect(read).toContain('"rowGap":"-5px","columnGap":"-7px"');
    expect(read).not.toContain('"marginTop":"-15px"');
  } finally {
    await client.close();
  }
});

const markupOf = (name: string, item: (index: number) => string) =>
  `<div layer-name="${name}" style="display:flex;padding:10px;width:max-content">${[0, 1, 2, 3]
    .map(
      (index) =>
        `<div layer-name="${name} ${String(index)}" style="width:40px;height:40px;background:#3366cc;${item(index)}"></div>`,
    )
    .join("")}</div>`;

test("markup of others that overlaps becomes a gap below zero, also after a reload", async ({
  page,
}) => {
  await page.goto("/");
  await openHtml(
    page,
    `<div layer-name="Page" style="display:flex;flex-direction:column;gap:20px;width:400px">${[
      markupOf("After", (index) => (index === 0 ? "" : "margin-left:-8px")),
      markupOf("Uneven", (index) => (index === 0 ? "" : `margin-left:${String(-4 * index)}px`)),
    ].join("")}</div>`,
    "Page",
  );

  const gapOf = async (name: string) =>
    (await savedLayers(page)).find((layer) => layer.name === name)?.layout?.gap;

  const lefts = (name: string) =>
    page
      .locator(`.camera [data-name^="${name} "]`)
      .evaluateAll((nodes) =>
        nodes.map(
          (node) =>
            node.getBoundingClientRect().left - (nodes[0]?.getBoundingClientRect().left ?? 0),
        ),
      );

  const check = async () => {
    expect(await gapOf("After")).toBe(-8);
    expect(await lefts("After")).toEqual([0, 32, 64, 96]);
    // Different margins are no gap. They stay with the layers, and the picture is the same.
    expect(await gapOf("Uneven")).toBe(0);
    expect(await lefts("Uneven")).toEqual([0, 36, 68, 96]);
  };

  await check();
  await expect(page.getByText("Saved locally", { exact: true })).toBeVisible();
  const before = await savedLayers(page);
  await page.reload();
  await expect(onCanvas(page, before[0]?.id ?? "")).toBeVisible();
  await page.keyboard.press("Digit0");
  expect(await savedLayers(page)).toEqual(before);
  await check();
});

test("the preview of every width draws the overlap", async ({ page }, info) => {
  const wide = BreakpointId.make("wide");

  const board: Layer = {
    ...newLayer(LayerId.make("Screen"), "Frame", { x: 0, y: 0, width: 600, height: 200 }),
    name: "Screen",
    fill: "#ffffff",
    layout: { direction: "column", gap: 0, padding: 20, align: "start", justify: "start" },
    breakpoints: [
      { id: BreakpointId.make("narrow"), label: "Narrow", width: 200 },
      { id: wide, label: "Wide", width: 600 },
    ],
    activeBreakpoint: wide,
  };

  const filling: Layer = {
    ...tags,
    parent: board.id,
    widthSizing: { mode: "fill", min: null, max: null },
  };

  await openDesign(
    page,
    fileOf([board, filling, ...stackItems("Tags", 6, { width: 50, height: 36 })]),
  );
  await button(page, "Screen").click();
  await button(page, "Side-by-side preview").click();
  await expect(page.locator('[data-breakpoint-preview="wide"]')).toBeVisible();
  await page.keyboard.press("Shift+1");
  await page.screenshot({ path: info.outputPath("previews.png") });

  const placesIn = (width: string) =>
    page
      .locator(`[data-breakpoint-preview="${width}"] [data-preview-layer^="Tags-"]`)
      .evaluateAll((nodes) => {
        const boxes = nodes.map((node) => node.getBoundingClientRect());
        const [first] = boxes;

        return first === undefined
          ? []
          : boxes.map(({ left, top, width: drawn }) => [
              Math.round(((left - first.left) * 50) / drawn),
              Math.round(((top - first.top) * 50) / drawn),
            ]);
      });

  // On the narrow screen three boxes fit on a line of 140 px, because each covers a part of the next.
  expect(await placesIn("wide")).toEqual([0, 43, 86, 129, 172, 215].map((left) => [left, 0]));
  expect(await placesIn("narrow")).toEqual(
    [0, 31].flatMap((top) => [0, 43, 86].map((left) => [left, top])),
  );
});

for (const seed of [1, 2, 3])
  test(`random edits leave every space as the file says, seed ${String(seed)}`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await openDesign(page, stacks);
    await page.keyboard.press("Digit0");
    const dice = diceOf(seed);
    const before = await savedLayers(page);
    const done: string[] = [];

    await inOrder(
      Array.from({ length: 30 }, (_, index) => index),
      async () => {
        const stack = dice.pick(["People", "List", "Tags"]);
        const items = await childrenOf(page, stack);
        const item = items[dice.int(0, Math.max(0, items.length - 1))];

        const act = dice.pick(["gap", "delete", "copy", "hide", "move", "drag", "undo", "undo"]);
        done.push(`${act} ${item?.id ?? stack}`);

        if (act === "undo") {
          // One step before the first edit the file itself would close again.
          if (!isDeepStrictEqual(await savedLayers(page), before))
            await page.keyboard.press("Control+z");
        } else if (act === "gap" || item === undefined) {
          await onTree(page, stack).click();
          await setField(page, stack === "Tags" ? "Column gap" : "Gap", String(dice.int(-30, 12)));
        } else if (act === "drag" && !item.hidden && items.length > 1) {
          const to = items.find(({ hidden, id }) => !hidden && id !== item.id);

          if (to !== undefined) {
            const { box } = await centerOf(page, to.id);
            await drag(page, item.id, { x: box.x + 3, y: box.y + 3 });
          }
        } else {
          await onTree(page, item.id).click();
          await page.keyboard.press(
            {
              delete: "Delete",
              copy: "Control+d",
              hide: "Control+Shift+h",
              move: stack === "List" ? "ArrowDown" : "ArrowRight",
              drag: "Escape",
            }[act],
          );
        }

        expect.soft(await unevenGaps(page), done.join(", ")).toEqual([]);
      },
    );

    // Every edit was one step, so there are never more steps back than edits.
    await inOrder(done, async () => {
      if (!isDeepStrictEqual(await savedLayers(page), before))
        await page.keyboard.press("Control+z");
    });
    expect(await savedLayers(page)).toEqual(before);
    expect(await unevenGaps(page)).toEqual([]);
  });

const drawnPeople = (page: Page) =>
  page.locator('.camera [data-id="People"] > .contents > [data-id]');

const namesIn = (page: Page) =>
  drawnPeople(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-name")));

/** The space between the drawn people, in pixels of the canvas. */
async function spaceIn(page: Page) {
  const boxes = await drawnPeople(page).evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, width } = node.getBoundingClientRect();

      return { left, right, scale: width / 48 };
    }),
  );

  return boxes
    .slice(1)
    .map(({ left, scale }, index) => Math.round((left - (boxes[index]?.right ?? 0)) / scale));
}

/** The row of one layer in the list, also when a copy has the same name. */
function onTree(page: Page, id: string) {
  return page.locator(`.item[data-row="${id}"]`);
}

test("two people in a room see the same overlap and undo only their own change", async ({
  browser,
}) => {
  const { dbPath, remove } = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });

  try {
    const room = await server.createRoom({ design: stacks });

    const join = async (name: string, token = room.editorToken) => {
      const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
      const page = await context.newPage();

      const params = new URLSearchParams({
        room: room.roomId,
        token: Redacted.value(token),
        server: server.wsUrl,
        name,
        color: "#2563eb",
      });

      await page.goto("/#" + params.toString());
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

      return page;
    };

    const ann = await join("Ann");
    const bob = await join("Bob");

    // Both change the same stack at once: one its gap, the other its children.
    await button(ann, "People").click();
    await button(bob, "People 0").click();
    await Promise.all([setField(ann, "Gap", "-20"), bob.keyboard.press("Delete")]);
    const four = [-20, -20, -20];
    await expect.poll(() => spaceIn(ann)).toEqual(four);
    await expect.poll(() => spaceIn(bob)).toEqual(four);

    await button(ann, "Undo").click();
    await expect.poll(() => spaceIn(bob)).toEqual([-12, -12, -12]);
    await expect.poll(() => namesIn(ann)).toEqual(["People 1", "People 2", "People 3", "People 4"]);

    await button(bob, "Undo").click();
    await expect.poll(() => spaceIn(ann)).toEqual([-12, -12, -12, -12]);

    // Who may only look sees the overlap and cannot change it.
    const guest = await join("Guest", room.viewerToken);
    await button(guest, "People").click();
    expect(await spaceIn(guest)).toEqual([-12, -12, -12, -12]);
    await expect(guest.locator('[data-spacing-handle="gap"]')).toHaveCount(0);
    await expect(field(guest, "Gap")).toHaveCount(0);
    await Promise.all([ann, bob, guest].map((page) => page.context().close()));
  } finally {
    await server.close();
    await remove();
  }
});
