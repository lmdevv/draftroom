import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  activePage,
  changeComponent,
  ComponentId,
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { pick, savedText, showTab } from "./menu.ts";

const viewport = { width: 1484, height: 1066 } as const;

const chip = ComponentId.make("chip");

function frame(
  id: string,
  box: { x: number; y: number; width: number; height: number },
  extra: Partial<Layer> = {},
): Layer {
  return { ...newLayer(LayerId.make(id), "Frame", box), name: id, fill: "#dbeafe", ...extra };
}

/** Three components, of which `holder` contains a chip, and a plain frame and a stack. */
function design(): DesignFile {
  const main = frame("chip", { x: 20, y: 20, width: 80, height: 40 });

  let file = fromSheet({
    version: 1,
    name: "Placing",
    layers: [
      main,
      {
        ...newLayer(LayerId.make("word"), "Text", { x: 8, y: 8, width: 64, height: 24 }, main.id),
        name: "word",
        text: "Chip",
      },
      frame("holder", { x: 20, y: 120, width: 200, height: 120 }),
      frame("last", { x: 20, y: 300, width: 100, height: 60 }),
      frame("board", { x: 300, y: 20, width: 300, height: 200 }),
      frame(
        "stack",
        { x: 300, y: 260, width: 300, height: 100 },
        { layout: { direction: "row", gap: 10, padding: 10, align: "start", justify: "start" } },
      ),
    ],
  });

  for (const id of ["chip", "holder", "last"])
    file = Effect.runSync(changeComponent(file, { kind: "promote", id: LayerId.make(id) }));

  return Effect.runSync(
    changeComponent(file, {
      kind: "instantiate",
      id: LayerId.make("chip-in-holder"),
      source: main.id,
      parent: LayerId.make("holder"),
      x: 10,
      y: 10,
    }),
  );
}

async function open(page: Page) {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "placing.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design())),
  });
  await expect(page.locator('.camera [data-id="board"]')).toBeVisible();
  await showTab(page, "Components");
}

const row = (page: Page, name: string) => page.locator('[data-component-layer="' + name + '"]');

const canvasLayer = (page: Page, id: string) => page.locator('.camera [data-id="' + id + '"]');

/** Instances of the chip, apart from the one inside the holder. */
async function chips(page: Page): Promise<readonly Layer[]> {
  const raw = await savedText(page);

  if (raw === null) return [];
  const file = await Effect.runPromise(readDesign(raw));

  return activePage(file).layers.filter(
    (layer) => layer.instanceOf === chip && layer.id !== "chip-in-holder",
  );
}

async function centerOf(target: Locator) {
  const box = await target.boundingBox();

  if (box === null) throw new Error("Expected a visible element");

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Press a row and move over a target without letting go. */
async function dragTo(page: Page, name: string, to: { x: number; y: number }) {
  const from = await centerOf(row(page, name));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await expect(page.getByTestId("component-drag-ghost")).toBeVisible();

  return from;
}

test("a cancelled drag adds nothing, wherever the button is released", async ({ page }) => {
  await open(page);
  const ghost = page.getByTestId("component-drag-ghost");
  const target = page.locator('.camera [data-drop-target="true"]');
  const board = await centerOf(canvasLayer(page, "board"));

  // Escape, then a release over the row where the drag began.
  const from = await dragTo(page, "chip", board);
  await expect(target).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(ghost).toHaveCount(0);
  await expect(target).toHaveCount(0);
  await page.mouse.move(from.x, from.y, { steps: 3 });
  await page.mouse.up();
  expect(await chips(page)).toHaveLength(0);

  // The system takes the pointer away.
  await dragTo(page, "chip", board);
  await page.evaluate(() =>
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, bubbles: true })),
  );
  await expect(ghost).toHaveCount(0);
  await expect(target).toHaveCount(0);
  await page.mouse.up();
  expect(await chips(page)).toHaveLength(0);

  // The page missed the release, and the pointer comes back without a button.
  await dragTo(page, "chip", board);
  await page.evaluate(
    ({ x, y }) =>
      window.dispatchEvent(
        new PointerEvent("pointermove", { pointerId: 1, buttons: 0, clientX: x, clientY: y }),
      ),
    board,
  );
  await expect(ghost).toHaveCount(0);
  await expect(target).toHaveCount(0);
  await page.mouse.up();
  expect(await chips(page)).toHaveLength(0);

  // The row still works, with the keyboard and with a click.
  await row(page, "chip").focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await chips(page)).length).toBe(1);
  await row(page, "chip").click();
  await expect.poll(async () => (await chips(page)).length).toBe(2);
});

test("the keyboard stays in the list after a rename and after Delete", async ({ page }) => {
  await open(page);

  await row(page, "chip").focus();
  await page.keyboard.press("F2");
  await page.keyboard.type("Tag");
  await page.keyboard.press("Enter");
  await expect(row(page, "chip").locator(".component-row-name")).toHaveText("Tag");
  await expect(row(page, "chip")).toBeFocused();

  await page.keyboard.press("F2");
  await page.keyboard.type("Other");
  await page.keyboard.press("Escape");
  await expect(row(page, "chip").locator(".component-row-name")).toHaveText("Tag");
  await expect(row(page, "chip")).toBeFocused();

  const remove = async (name: string) => {
    await row(page, name).click({ button: "right" });
    await pick(page, "Delete");
    await expect(row(page, name)).toHaveCount(0);
  };

  await remove("holder");
  await expect(row(page, "last")).toBeFocused();
  await remove("last");
  await expect(row(page, "chip")).toBeFocused();
  await remove("chip");
  await expect(page.getByRole("button", { name: "Search components", exact: true })).toBeFocused();
});

test("in a small window the panel is no part of the canvas", async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 700, height: 900 });
  const panel = await page.locator(".left").boundingBox();
  const canvas = await page.getByTestId("canvas").boundingBox();

  if (panel === null || canvas === null) throw new Error("Expected the panel and the canvas");
  const covered = panel.x + panel.width;
  expect(covered).toBeGreaterThan(canvas.x);

  await dragTo(page, "chip", { x: covered / 2, y: 780 });
  await expect(page.locator('.camera [data-drop-target="true"]')).toHaveCount(0);
  await page.mouse.up();
  expect(await chips(page)).toHaveLength(0);

  await row(page, "chip").click();
  await expect.poll(async () => (await chips(page)).length).toBe(1);
  const [added] = await chips(page);
  const middle = await centerOf(canvasLayer(page, added?.id ?? ""));
  expect(Math.abs(middle.x - (covered + canvas.x + canvas.width) / 2)).toBeLessThan(2);
});

test("a frame that would contain itself is no target", async ({ page }) => {
  await open(page);
  const target = page.locator('.camera [data-drop-target="true"]');

  await dragTo(page, "holder", await centerOf(canvasLayer(page, "chip")));
  await expect(target).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.up();

  await dragTo(page, "holder", await centerOf(canvasLayer(page, "last")));
  await expect(target).toHaveAttribute("data-id", "last");
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("Shift+Enter and the menu add an instance to the selected frame", async ({ page }) => {
  await open(page);
  const alert = page.locator(".components-error");

  await row(page, "chip").focus();
  await page.keyboard.press("Shift+Enter");
  await expect(alert).toHaveText("Select a frame that can hold this component.");
  expect(await chips(page)).toHaveLength(0);

  await showTab(page, "Design");
  await page.locator('[data-row="board"]').click();
  await showTab(page, "Components");
  await row(page, "chip").focus();
  await page.keyboard.press("Shift+Enter");
  await expect.poll(async () => (await chips(page)).length).toBe(1);
  await expect(alert).toHaveCount(0);
  const [first] = await chips(page);
  expect(first).toMatchObject({ parent: "board", x: 110, y: 80 });

  // The new instance is selected now, and the next one goes beside it.
  await expect(row(page, "chip")).toBeFocused();
  await page.keyboard.press("Shift+Enter");
  await expect
    .poll(async () => (await chips(page)).map(({ parent }) => parent))
    .toEqual(["board", "board"]);

  await showTab(page, "Design");
  await page.locator('[data-row="stack"]').click();
  await showTab(page, "Components");
  await row(page, "chip").click({ button: "right" });
  await pick(page, "Add to selected frame");
  await expect
    .poll(async () => (await chips(page)).filter(({ parent }) => parent === "stack").length)
    .toBe(1);

  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await chips(page)).length).toBe(2);
});

test("undoing Delete in a shared room keeps what someone else typed", async ({ browser }) => {
  const db = await createE2eDb();
  const server = await startCollabServer({ dbPath: db.dbPath, port: 0, host: "127.0.0.1" });
  const contexts = await Promise.all([browser.newContext({ viewport }), browser.newContext()]);

  try {
    const placed = LayerId.make("placed");

    const room = await server.createRoom({
      design: Effect.runSync(
        changeComponent(design(), {
          kind: "instantiate",
          id: placed,
          source: LayerId.make("chip"),
          parent: null,
          x: 650,
          y: 20,
        }),
      ),
    });

    const join = async (context: (typeof contexts)[number], name: string) => {
      const page = await context.newPage();

      const params = new URLSearchParams({
        room: room.roomId,
        token: Redacted.value(room.editorToken),
        server: server.wsUrl,
        name,
        color: "#6346ed",
      });

      await page.goto("/#" + params.toString());
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });

      return page;
    };

    const [ann, bob] = await Promise.all([join(contexts[0], "Ann"), join(contexts[1], "Bob")]);
    await showTab(ann, "Components");
    await row(ann, "chip").click({ button: "right" });
    await pick(ann, "Delete");
    await expect(ann.locator(".components-count")).toHaveText("2 components");
    await expect(bob.locator('[data-row="placed"] svg.lucide-hexagon')).toHaveCount(0);

    await canvasLayer(bob, placed + "/word").dblclick();
    const words = bob.getByLabel("Text content", { exact: true });
    await words.fill("Bob was here");
    await words.blur();
    await expect(canvasLayer(ann, placed + "/word")).toHaveText("Bob was here");

    await ann.keyboard.press("Control+z");
    await expect(ann.locator(".components-count")).toHaveText("3 components");

    await Promise.all(
      [ann, bob].map(async (page) => {
        await expect(page.locator('[data-row="placed"] svg.lucide-hexagon')).toHaveCount(1);
        await expect(canvasLayer(page, placed + "/word")).toHaveText("Bob was here");
      }),
    );
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await server.close();
    await db.remove();
  }
});
