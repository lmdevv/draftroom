import { Effect } from "effect";
import {
  activePage,
  ComponentId,
  LayerId,
  newLayer,
  readDesign,
  type Layer,
} from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { inTurn } from "./in-turn.ts";
import { layerPanel, scrollToRow } from "./layer-rows.ts";

const id = (name: string) => LayerId.make(name);

const rowOf = (page: Page, name: string) => page.locator(`[data-row="${name}"]`);

const wholeRow = (page: Page, name: string) =>
  page.locator(".row").filter({ has: rowOf(page, name) });

const renameField = (page: Page) => page.getByLabel("Rename layer", { exact: true });

function tile(name: string, index: number, parent: LayerId | null = null): Layer {
  return {
    ...newLayer(
      id(name),
      "Rectangle",
      { x: (index % 20) * 30, y: Math.floor(index / 20) * 30, width: 20, height: 20 },
      parent,
    ),
    name: "Tile " + name,
    fill: "#cbd5e1",
  };
}

const tiles = (count: number) =>
  Array.from({ length: count }, (_, index) => tile("t" + String(index), index));

const withWideRow = (count: number) => [
  { ...tile("wide", 0), name: "WWW mmm — Überschrift für große Köpfe 漢字 🙂 AVAVA To" },
  ...tiles(count - 1),
];

async function open(page: Page, layers: readonly Layer[]) {
  await page.goto("/");
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "list.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "List", layers })),
  });
  await expect(page.locator("[data-row]").first()).toBeVisible();
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

const offsets = (page: Page) =>
  layerPanel(page).evaluate((panel) => ({
    top: panel.scrollTop,
    left: panel.scrollLeft,
    width: panel.scrollWidth,
    height: panel.scrollHeight,
  }));

/** Scroll like the browser does while someone holds a drag at the edge of the list. */
async function scrollList(page: Page, by: number) {
  await layerPanel(page).evaluate((panel, distance) => {
    panel.scrollTop += distance;
  }, by);
  await page.waitForTimeout(60);
}

async function boxOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();

  if (box === null) throw new Error("Expected " + selector + " to be visible");

  return box;
}

const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    const row = element?.closest(".row")?.querySelector("[data-row]")?.getAttribute("data-row");

    return (row ?? "none") + " " + (element?.getAttribute("aria-label") ?? element?.tagName ?? "");
  });

test.use({ viewport: { width: 1484, height: 1066 } });

// A short list has every row on the page. A long one must not behave in another way.
for (const count of [60, 400]) {
  test.describe(String(count) + " layers", () => {
    for (const end of ["over the canvas", "with Escape"] as const)
      test(
        "a drag that ends " + end + " after the list scrolled leaves nothing behind",
        async ({ page }) => {
          await open(page, tiles(count));
          const panel = await boxOf(page, "#left-panel-design");
          const source = await boxOf(page, '[data-row="t1"]');
          await page.mouse.move(source.x + 30, source.y + 12);
          await page.mouse.down();
          await page.mouse.move(source.x + 34, source.y + 60, { steps: 4 });
          await expect(rowOf(page, "t1")).toHaveAttribute("data-dragging", "true");
          // Safari does not focus a button that is pressed, so the focus must not keep the row.
          await rowOf(page, "t1").evaluate((element) => element.blur());

          await inTurn([0, 1, 0, 1, 0], async (shift) => {
            await scrollList(page, 220);
            await page.mouse.move(source.x + 34 + shift, panel.y + 700);
          });

          await expect(page.locator(".drop-line")).toHaveCount(1);
          await expect(rowOf(page, "t1")).toHaveCount(1);

          if (end === "with Escape") await page.keyboard.press("Escape");
          else await page.mouse.move(panel.x + 900, panel.y + 800, { steps: 3 });
          await page.mouse.up();

          await expect(page.locator("[data-dragging]")).toHaveCount(0);
          await expect(page.locator(".drop-line, .drop-root")).toHaveCount(0);
          expect(await saved(page)).toHaveLength(count);

          // Commands wait for a gesture to end, so one that never ends blocks them all.
          await page.locator('[data-id="t9"]').click();
          await page.keyboard.press("ControlOrMeta+d");
          await expect.poll(async () => (await saved(page)).length).toBe(count + 1);
        },
      );

    test("a row can be dropped far away after its place scrolled out of view", async ({ page }) => {
      await open(page, tiles(count));
      const source = await boxOf(page, '[data-row="t1"]');
      const panel = await boxOf(page, "#left-panel-design");
      await page.mouse.move(source.x + 30, source.y + 12);
      await page.mouse.down();
      await page.mouse.move(source.x + 34, source.y + 60, { steps: 4 });

      await inTurn([0, 1, 0, 1], async (shift) => {
        await scrollList(page, 220);
        await page.mouse.move(source.x + 34 + shift, panel.y + 400);
      });

      await expect(page.locator(".drop-line")).toHaveCount(1);
      await page.mouse.up();
      await expect(page.locator("[data-dragging]")).toHaveCount(0);
      const order = (await saved(page)).map((layer) => layer.id);
      expect(order).toHaveLength(count);
      expect(order.indexOf(id("t1"))).toBeGreaterThan(15);
    });

    test("a rename keeps the typed name and leaves the scrolling to the person", async ({
      page,
    }) => {
      await open(page, tiles(count));
      await rowOf(page, "t2").dblclick();
      await renameField(page).fill("Typed name");
      await layerPanel(page).hover({ position: { x: 100, y: 600 } });

      await inTurn([200, 400, 600, 800, 1000], async (top) => {
        await page.mouse.wheel(0, 200);
        await expect.poll(async () => (await offsets(page)).top).toBe(top);
        // A list that is pulled back moves a moment after the wheel.
        await page.waitForTimeout(60);
        expect((await offsets(page)).top).toBe(top);
      });
      await expect(renameField(page)).toHaveValue("Typed name");
      await expect(renameField(page)).toBeFocused();
      await page.keyboard.type(" kept");
      await page.keyboard.press("Enter");
      await expect
        .poll(async () => (await saved(page)).find((layer) => layer.id === "t2")?.name)
        .toBe("Typed name kept");
    });

    test("a rename in a wide list stays between the icon and the row buttons", async ({ page }) => {
      await open(page, withWideRow(count));
      const name = await boxOf(page, '[data-row="t2"] .layer-label');
      await page.mouse.dblclick(name.x + 10, name.y + name.height / 2);
      await expect(renameField(page)).toBeFocused();
      expect((await offsets(page)).left).toBe(0);
      const field = await boxOf(page, '[aria-label="Rename layer"]');
      const buttons = await boxOf(page, '.row:has([data-row="t2"]) .row-actions');
      expect(field.x).toBeLessThanOrEqual(name.x);
      expect(field.x + field.width).toBeLessThanOrEqual(buttons.x);
      expect(field.width).toBeGreaterThan(80);
    });

    test("Tab renames row after row beyond the visible part", async ({ page }) => {
      await open(page, tiles(count));
      await rowOf(page, "t2").dblclick();

      await inTurn(
        Array.from({ length: 45 }, (_, step) => step + 2),
        async (index) => {
          await expect(renameField(page)).toHaveValue("Tile t" + String(index));
          await page.keyboard.press("Tab");
        },
      );

      await expect(renameField(page)).toBeFocused();
      await expect(renameField(page)).toBeInViewport();
      await renameField(page).fill("Last");
      await page.keyboard.press("Shift+Tab");
      await expect(renameField(page)).toHaveValue("Tile t46");
      await page.keyboard.press("Escape");
      expect((await saved(page)).find((layer) => layer.id === "t47")?.name).toBe("Last");
    });

    for (const [names, layers, typed] of [
      ["short names", tiles(count), "Kept"],
      ["a wide list", withWideRow(count), "Kept"],
      ["a name that makes the list wide", tiles(count), "Kept with a name that is wide ".repeat(2)],
    ] as const)
      test("Lock and Hide stay in place during a rename, with " + names, async ({ page }) => {
        await inTurn(["Lock", "Hide"], async (label) => {
          await open(page, layers);
          const button = wholeRow(page, "t4").getByRole("button", { name: label, exact: true });
          await rowOf(page, "t4").hover({ position: { x: 20, y: 10 } });
          const rest = await button.boundingBox();
          await rowOf(page, "t4").dblclick({ position: { x: 20, y: 10 } });
          await renameField(page).fill(typed);
          expect(await button.boundingBox()).toEqual(rest);
          await button.click();
          await expect(renameField(page)).toHaveCount(0);

          const other = wholeRow(page, "t4").getByRole("button", {
            name: label === "Lock" ? "Unlock" : "Show",
            exact: true,
          });

          await expect(other).toHaveCount(1);
          expect(await other.boundingBox()).toEqual(rest);
          await expect(rowOf(page, "t4")).toHaveText(typed.trim());
        });
      });

    test("the field in a deep row is beside Lock and Hide, not under them", async ({ page }) => {
      const nested = Array.from({ length: 9 }, (_, depth): Layer => ({
        ...newLayer(
          id("d" + String(depth)),
          "Frame",
          { x: 10, y: 10, width: 400 - depth * 20, height: 400 - depth * 20 },
          depth === 0 ? null : id("d" + String(depth - 1)),
        ),
        name: "Deep " + String(depth),
      }));

      await open(page, [...nested, ...tiles(count - 9)]);
      const panel = await layerPanel(page).boundingBox();
      const lock = wholeRow(page, "d8").getByRole("button", { name: "Lock", exact: true });
      await rowOf(page, "d8").dblclick();
      await renameField(page).pressSequentially("Typed");
      const field = await renameField(page).boundingBox();
      const button = await lock.boundingBox();

      if (panel === null || field === null || button === null) throw new Error("Expected a field");
      expect(field.x).toBeGreaterThanOrEqual(panel.x);
      expect(field.width).toBeGreaterThanOrEqual(96);
      expect(field.x + field.width).toBeLessThanOrEqual(button.x);
      await lock.click();
      await expect(rowOf(page, "d8")).toHaveText("Typed");
      const unlock = wholeRow(page, "d8").getByRole("button", { name: "Unlock", exact: true });
      expect(await unlock.boundingBox()).toEqual(button);
    });

    test("a row can be dropped anywhere across the panel", async ({ page }) => {
      await open(page, tiles(count));
      const source = await boxOf(page, '[data-row="t1"]');
      const target = await boxOf(page, '[data-row="t10"]');
      await page.mouse.move(source.x + 30, source.y + 12);
      await page.mouse.down();
      await page.mouse.move(190, source.y + 60, { steps: 4 });
      await page.mouse.move(190, target.y + 24, { steps: 4 });
      await page.mouse.up();
      await expect
        .poll(async () => (await saved(page)).findIndex((layer) => layer.id === "t1"))
        .toBe(10);
    });

    test("rows are there in the frame that shows the new scroll position", async ({ page }) => {
      await open(page, tiles(count));

      const blank = await layerPanel(page).evaluate(async (panel) => {
        const { left, top, height } = panel.getBoundingClientRect();
        const missing: number[] = [];
        const tops = Array.from({ length: 12 }, (_, step) => (step % 2 === 0 ? 1200 : 300));

        const next = (): Promise<readonly number[]> => {
          const scrollTop = tops.pop();

          if (scrollTop === undefined) return Promise.resolve(missing);

          return new Promise((resolve) => {
            panel.addEventListener(
              "scroll",
              () => {
                // The browser paints after this callback.
                requestAnimationFrame(() => {
                  const row = document.elementFromPoint(left + 60, top + height / 2);

                  if (row?.closest("[data-row]") == null) missing.push(scrollTop);
                  resolve(next());
                });
              },
              { once: true },
            );
            panel.scrollTop = scrollTop;
          });
        };

        return next();
      });

      expect(blank).toEqual([]);
    });

    test("a fold in the list leaves the folded row where it is", async ({ page }) => {
      const frames = Array.from({ length: count / 10 }, (_, index) => {
        const frame: Layer = {
          ...newLayer(id("f" + String(index)), "Frame", {
            x: (index % 8) * 130,
            y: Math.floor(index / 8) * 130,
            width: 120,
            height: 120,
          }),
          name: "Frame " + String(index),
        };

        return [
          frame,
          ...Array.from({ length: 9 }, (_box, child) =>
            tile("c" + String(index) + "-" + String(child), child, frame.id),
          ),
        ];
      }).flat();

      const y = async (name: string) => (await boxOf(page, `[data-row="${name}"]`)).y;
      await open(page, frames);

      const fold = (label: string) =>
        wholeRow(page, "f3").getByRole("button", { name: label, exact: true }).click();

      // In the middle of the visible rows, and as the first of them. A list of 60 rows is too short
      // for that: without the folded rows it ends above the place it was scrolled to.
      await inTurn(count > 60 ? [640, 458] : [640], async (distance) => {
        await scrollList(page, distance);
        const start = await y("f3");
        await fold("Collapse");
        expect(await y("f3")).toBe(start);
        await fold("Expand");
        expect(await y("f3")).toBe(start);
      });

      // Folding everything takes the visible rows away. The frame they were in stays in view.
      await scrollList(page, -count * 32);
      await scrollList(page, 672);
      await page.keyboard.press("Alt+l");
      await expect(rowOf(page, "c1-1")).toHaveCount(0);
      await expect(page.locator(".row [aria-label='Collapse']")).toHaveCount(0);
      await expect(rowOf(page, "f2")).toBeInViewport();
    });

    test("the dot of a closed frame counts in the width of the list", async ({ page }) => {
      const frame: Layer = {
        ...newLayer(id("closed"), "Frame", { x: 0, y: 700, width: 200, height: 100 }),
        name: "A closed frame with the widest name in the list",
      };

      await open(page, [frame, tile("inside", 0, frame.id), ...tiles(count)]);
      await rowOf(page, "inside").click();
      await wholeRow(page, "closed").getByRole("button", { name: "Collapse", exact: true }).click();
      await expect(page.locator(".selection-dot")).toHaveCount(1);
      await layerPanel(page).evaluate((panel) => {
        panel.scrollLeft = 9999;
      });
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      const start = await offsets(page);
      await scrollList(page, 900);
      const { left, width } = await offsets(page);
      expect({ left, width }).toEqual({ left: start.left, width: start.width });
    });

    test("Tab renames the next row after many locked ones", async ({ page }) => {
      const last = "t" + String(count - 2);

      const layers = Array.from({ length: count }, (_, index): Layer => ({
        ...tile("t" + String(index), index),
        locked: index > 2 && index < count - 2,
      }));

      await open(page, layers);
      await rowOf(page, "t2").dblclick();
      await renameField(page).fill("Before");
      await page.keyboard.press("Tab");
      await expect(renameField(page)).toHaveValue("Tile " + last);
      await expect(renameField(page)).toBeFocused();
      await expect(renameField(page)).toBeInViewport();
      await page.keyboard.press("Shift+Tab");
      await expect(renameField(page)).toHaveValue("Before");
      await expect(renameField(page)).toBeInViewport();
    });

    test("Space pans the canvas and changes nothing in the list, also with Shift", async ({
      page,
    }) => {
      await open(page, tiles(count));
      await rowOf(page, "t2").click();
      await scrollList(page, 100);
      await rowOf(page, "t9").focus();
      const before = await offsets(page);
      await inTurn(["Space", "Shift+Space"], (key) => page.keyboard.press(key));
      await page.waitForTimeout(100);
      await expect(page.locator('[data-row][aria-pressed="true"]')).toHaveCount(1);
      await expect(rowOf(page, "t2")).toHaveAttribute("aria-pressed", "true");
      expect(await focused(page)).toBe("t9 Tile t9");
      expect(await offsets(page)).toEqual(before);
    });

    test("the focus stays on its row when that scrolls away", async ({ page }) => {
      await open(page, tiles(count));
      await rowOf(page, "t3").click();
      expect(await focused(page)).toBe("t3 Tile t3");
      await scrollList(page, 1200);
      expect(await focused(page)).toBe("t3 Tile t3");
    });

    test("clicking a row that is half visible does not move the list", async ({ page }) => {
      await open(page, tiles(count));
      await scrollList(page, 700);
      const panel = await boxOf(page, "#left-panel-design");

      const cut = await page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest(".row")
            ?.querySelector("[data-row]")
            ?.getAttribute("data-row") ?? "none",
        { x: panel.x + 80, y: panel.y + 2 },
      );

      const before = await offsets(page);
      await page.mouse.click(panel.x + 80, panel.y + 2);
      await expect(rowOf(page, cut)).toHaveAttribute("aria-pressed", "true");
      await page.waitForTimeout(100);
      expect(await offsets(page)).toEqual(before);
    });

    test("a marquee shows its first layer only when it ends", async ({ page }) => {
      await open(page, tiles(count));
      const last = "t" + String(count - 1);
      const target = await boxOf(page, `[data-id="${last}"]`);
      await page.mouse.move(target.x + 32, target.y + 34);
      await page.mouse.down();
      await page.mouse.move(target.x + 10, target.y + 10, { steps: 5 });
      await page.waitForTimeout(100);
      expect((await offsets(page)).top).toBe(0);
      await page.mouse.up();
      await expect(rowOf(page, last)).toBeInViewport();
      await expect(rowOf(page, last)).toHaveAttribute("aria-pressed", "true");
    });

    test("Shift selects every row between two clicks, mounted or not", async ({ page }) => {
      await open(page, tiles(count));
      await rowOf(page, "t1").click();
      await scrollList(page, 800);
      await rowOf(page, "t40").click({ modifiers: ["Shift"] });
      await page.keyboard.press("Delete");
      await expect.poll(async () => (await saved(page)).length).toBe(count - 40);
    });

    test("scrolling down keeps a wide list where it is sideways", async ({ page }) => {
      const frames: Layer[] = [];
      let parent: LayerId | null = null;

      for (let depth = 0; depth < 8; depth += 1) {
        const frame: Layer = {
          ...newLayer(
            id("f" + String(depth)),
            "Frame",
            { x: 5, y: 5, width: 300, height: 300 },
            parent,
          ),
          name: "Frame " + String(depth),
        };

        frames.push(frame);
        parent = frame.id;
      }

      const wide = {
        ...tile("wide", 0, parent),
        name: "MARKETING HOMEPAGE WWW HERO BANNER CALL TO ACTION BUTTON MOBILE",
      };

      await open(page, [...frames, wide, ...tiles(count)]);
      await layerPanel(page).evaluate((panel) => {
        panel.scrollLeft = 9999;
      });
      const start = await offsets(page);
      expect(start.left).toBeGreaterThan(200);
      await scrollList(page, 700);
      await scrollList(page, 700);
      const after = await offsets(page);
      expect(after.top).toBeGreaterThan(900);
      expect(Math.abs(after.left - start.left)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.width - start.width)).toBeLessThanOrEqual(2);
    });

    test("a wide row leaves the headers and the row buttons at the panel edges", async ({
      page,
    }, info) => {
      const wide = { ...tile("wide", 0), name: "A".repeat(120) };
      await open(page, [wide, ...tiles(count)]);

      const edges = () =>
        layerPanel(page).evaluate((panel) => {
          const frame = panel.getBoundingClientRect();

          const edge = (selector: string) => {
            const box = panel.querySelector(selector)?.getBoundingClientRect();

            return box === undefined
              ? undefined
              : [Math.round(box.left - frame.left), Math.round(box.right - frame.left)];
          };

          return {
            width: panel.clientWidth,
            pages: edge(".pages-section"),
            layers: edge(".layers-bar"),
            actions: edge(".row-actions")?.[1],
          };
        });

      const start = await edges();
      expect(start.pages).toEqual([0, start.width]);
      expect(start.layers).toEqual([0, start.width]);
      expect(start.actions).toBe(start.width);
      await rowOf(page, "wide").hover();
      await page.screenshot({ path: info.outputPath("wide-row.png") });
      await layerPanel(page).evaluate((panel) => {
        panel.scrollLeft = 300;
      });
      expect(await edges()).toEqual(start);
    });

    test("each row tells its level, its place and the number of rows", async ({ page }) => {
      const stack: Layer = {
        ...newLayer(id("stack"), "Frame", { x: 0, y: 300, width: 200, height: 100 }),
        name: "Stack",
        layout: { direction: "row", gap: 8, padding: 8, align: "start", justify: "start" },
      };

      const pinned: Layer = {
        ...tile("pinned", 0, stack.id),
        pins: { horizontal: "start", vertical: "start" },
      };

      await open(page, [stack, pinned, ...tiles(count)]);
      const list = page.getByRole("list", { name: "Layers", exact: true });
      await expect(list).toBeVisible();
      const item = list.getByRole("listitem").filter({ has: rowOf(page, "pinned") });
      await expect(item).toHaveAttribute("aria-level", "2");
      await expect(item).toHaveAttribute("aria-posinset", "2");
      await expect(item).toHaveAttribute("aria-setsize", String(count + 2));
      const button = page.getByRole("button", { name: "Tile pinned", exact: true });
      await expect(button).toHaveAccessibleDescription("Absolute position");
      await scrollList(page, 700);
      await expect(list.getByRole("listitem").filter({ has: rowOf(page, "t30") })).toHaveAttribute(
        "aria-posinset",
        "33",
      );
    });

    test("an empty slot takes a layer whose row scrolled away", async ({ page }) => {
      const component = ComponentId.make("card");

      const main: Layer = {
        ...newLayer(id("card"), "Frame", { x: 0, y: 700, width: 200, height: 200 }),
        name: "Card",
        componentId: component,
      };

      const body: Layer = {
        ...newLayer(id("body"), "Frame", { x: 10, y: 10, width: 150, height: 100 }, main.id),
        name: "Body",
        contentSlot: "children",
      };

      const instance: Layer = {
        ...newLayer(id("copy"), "Frame", { x: 300, y: 700, width: 200, height: 200 }),
        name: "Card copy",
        instanceOf: component,
      };

      const slot: Layer = {
        ...newLayer(
          id("copy-body"),
          "Frame",
          { x: 10, y: 10, width: 150, height: 100 },
          instance.id,
        ),
        name: "Body",
        sourceNodeId: body.id,
        contentSlot: "children",
      };

      await open(page, [...tiles(count), main, body, instance, slot, tile("after", 0)]);
      const panel = await boxOf(page, "#left-panel-design");
      const source = await boxOf(page, '[data-row="t1"]');
      await page.mouse.move(source.x + 30, source.y + 12);
      await page.mouse.down();
      await page.mouse.move(source.x + 34, source.y + 60, { steps: 4 });
      await scrollList(page, 100_000);
      const place = page.locator('[data-slot-placeholder="copy-body"]');
      await expect(place).toBeVisible();
      const target = await boxOf(page, '[data-slot-placeholder="copy-body"]');
      await page.mouse.move(panel.x + 90, target.y + target.height / 2, { steps: 4 });
      await expect(place).toHaveAttribute("data-drop-target", "true");
      await page.mouse.up();
      await expect(place).toHaveCount(0);
      expect((await saved(page)).find((layer) => layer.id === "t1")?.parent).toBe("copy-body");
    });
  });
}

for (const [names, list] of [
  ["short names", tiles],
  ["a wide name", withWideRow],
] as const)
  test("the list has the same size with 99 rows and with 100, with " + names, async ({ page }) => {
    const width = () =>
      wholeRow(page, "t1").evaluate((row) => Math.round(row.getBoundingClientRect().width));

    await open(page, list(99));
    await expect(page.locator(".layer-tree[data-virtualized]")).toHaveCount(0);
    const short = { ...(await offsets(page)), row: await width() };
    await open(page, list(100));
    await expect(page.locator(".layer-tree[data-virtualized]")).toHaveCount(1);
    const long = { ...(await offsets(page)), row: await width() };
    expect(long.height - short.height).toBe(32);
    expect(Math.abs(long.width - short.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(long.row - short.row)).toBeLessThanOrEqual(2);
  });

test("a hidden panel keeps a small number of rows", async ({ page }) => {
  await open(page, tiles(1500));
  await page.setViewportSize({ width: 600, height: 700 });
  await expect(layerPanel(page)).toBeHidden();
  await page.waitForTimeout(200);
  expect(await page.locator("[data-row]").count()).toBeLessThan(100);
  await page.setViewportSize({ width: 1484, height: 1066 });
  await scrollToRow(page, rowOf(page, "t80"));
  expect(await page.locator("[data-row]").count()).toBeLessThan(100);
});

for (const scale of [0.67, 1.1, 1.75])
  test.describe("browser zoom " + String(scale), () => {
    test.use({
      deviceScaleFactor: scale,
      viewport: { width: Math.round(1484 / scale), height: Math.round(1066 / scale) },
    });

    test("rows stay at their places in a long list", async ({ page }) => {
      await open(page, tiles(400));
      const start = await boxOf(page, '[data-row="t0"]');
      await scrollList(page, 200 * 32 + 7);
      const { top } = await offsets(page);
      const far = await boxOf(page, '[data-row="t203"]');
      expect(Math.abs(far.y + top - start.y - 203 * 32)).toBeLessThan(1);
      expect((await offsets(page)).height).toBeGreaterThan(400 * 32);
      await rowOf(page, "t203").click();
      await expect(rowOf(page, "t203")).toHaveAttribute("aria-pressed", "true");
      expect((await offsets(page)).top).toBe(top);
    });
  });

test.describe("touch", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("a tap presses no unseen button beside a visible one", async ({ page }) => {
    await open(page, [tile("t0", 0), { ...tile("t1", 1), locked: true }]);

    const button = (label: string) =>
      wholeRow(page, "t1").getByRole("button", { name: label, exact: true });

    const box = await boxOf(page, '.row:has([data-row="t1"]) [aria-label="Hide"]');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(200);
    await expect(button("Hide")).toHaveCSS("opacity", "0");
    expect((await saved(page)).find((layer) => layer.id === "t1")?.hidden).toBe(false);
    await button("Unlock").tap();
    await expect(button("Lock")).toHaveCount(1);
  });

  test("a tap beside a name presses no unseen button, and a chosen row has them", async ({
    page,
  }) => {
    await open(page, tiles(5));
    const hide = wholeRow(page, "t1").getByRole("button", { name: "Hide", exact: true });
    const box = await boxOf(page, '.row:has([data-row="t1"]) [aria-label="Hide"]');
    const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
    const hidden = async () => (await saved(page)).find((layer) => layer.id === "t1")?.hidden;
    await page.touchscreen.tap(...at);
    await expect(hide).toHaveCSS("opacity", "0");
    await page.waitForTimeout(200);
    expect(await hidden()).toBe(false);
    await rowOf(page, "t1").tap();
    await expect(hide).toHaveCSS("opacity", "1");
    await page.touchscreen.tap(...at);
    await expect.poll(hidden).toBe(true);
  });
});
