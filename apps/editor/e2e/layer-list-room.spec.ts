import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, type Layer } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { expect, test, type Page } from "@playwright/test";
import { createE2eDb } from "./collab-fixture.ts";
import { layerPanel } from "./layer-rows.ts";

const rowOf = (page: Page, name: string) => page.locator(`[data-row="${name}"]`);

const renameField = (page: Page) => page.getByLabel("Rename layer", { exact: true });

const dragState = (page: Page) => page.locator(".layer-tree[data-row-drag]");

function tile(name: string, index: number, parent: LayerId | null = null): Layer {
  const place = { x: (index % 20) * 30, y: Math.floor(index / 20) * 30, width: 20, height: 20 };

  return {
    ...newLayer(LayerId.make(name), "Rectangle", place, parent),
    name: "Tile " + name,
    fill: "#cbd5e1",
  };
}

async function yOf(page: Page, name: string) {
  const box = await rowOf(page, name).boundingBox();

  if (box === null) throw new Error("Expected row " + name);

  return box.y;
}

async function scrollTo(page: Page, top: number) {
  await layerPanel(page).evaluate((panel, value) => {
    panel.scrollTop = value;
  }, top);
  await page.waitForTimeout(100);
}

/** Press on a row and move, so that the browser starts a drag. */
async function startDrag(page: Page, name: string) {
  const box = await rowOf(page, name).boundingBox();

  if (box === null) throw new Error("Expected row " + name);
  await page.mouse.move(box.x + 30, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 34, box.y + 50, { steps: 4 });
  await expect(dragState(page)).toHaveCount(1);

  return box;
}

test.use({ viewport: { width: 1484, height: 1066 } });

let server: CollabServer;

let stop: () => Promise<void>;

test.beforeAll(async () => {
  const { dbPath, remove } = await createE2eDb();
  server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
  stop = async () => {
    await server.close();
    await remove();
  };
});

test.afterAll(() => stop());

for (const count of [90, 300])
  test.describe(String(count) + " layers and a second person", () => {
    let alice: Page;
    let bob: Page;

    test.beforeEach(async ({ page, context }) => {
      const frame: Layer = {
        ...newLayer(LayerId.make("group"), "Frame", { x: 0, y: 600, width: 200, height: 100 }),
        name: "Group",
      };

      const layers = Array.from({ length: count }, (_, index) => tile("t" + String(index), index));

      const room = await server.createRoom({
        design: fromSheet({
          version: 1,
          name: "Long",
          layers: [frame, tile("inside", 0, frame.id), ...layers],
        }),
      });

      const hash = new URLSearchParams({
        room: room.roomId,
        token: Redacted.value(room.editorToken),
        server: server.wsUrl,
      });

      alice = page;
      bob = await context.newPage();
      await Promise.all(
        [alice, bob].map(async (person) => {
          await person.goto("/#" + hash.toString());
          await expect(person.locator('[data-collab-status="synced"]')).toBeVisible();
        }),
      );
      await alice.bringToFront();
    });

    /** Bob deletes five rows near the top. */
    async function deleteFive() {
      await rowOf(bob, "t2").click();
      await rowOf(bob, "t6").click({ modifiers: ["Shift"] });
      await bob.keyboard.press("Delete");
    }

    /** Bob deletes one row that both people see. */
    async function deleteVisible(name: string) {
      await scrollTo(bob, 1400);
      await rowOf(bob, name).click();
      await bob.keyboard.press("Delete");
    }

    const expectRows = (total: number) =>
      expect(alice.locator("[aria-setsize]").first()).toHaveAttribute(
        "aria-setsize",
        String(total),
      );

    test("changes above the visible rows do not move them", async () => {
      await scrollTo(alice, 1400);
      const before = await yOf(alice, "t50");
      await deleteFive();
      await expectRows(count - 3);
      expect(await yOf(alice, "t50")).toBe(before);
      await bob.keyboard.press("ControlOrMeta+z");
      await expectRows(count + 2);
      expect(await yOf(alice, "t50")).toBe(before);
      // Nothing moves later either.
      await alice.waitForTimeout(200);
      expect(await yOf(alice, "t50")).toBe(before);
    });

    test("a rename keeps its place and its text", async () => {
      await scrollTo(alice, 1400);
      await rowOf(alice, "t50").dblclick();
      await renameField(alice).fill("Typed");
      const before = await renameField(alice).boundingBox();
      await deleteFive();
      await expectRows(count - 3);
      expect(await renameField(alice).boundingBox()).toEqual(before);
      await bob.keyboard.press("ControlOrMeta+z");
      await expectRows(count + 2);
      expect(await renameField(alice).boundingBox()).toEqual(before);
      // The rows above the field move, and the field does not.
      await deleteVisible("t47");
      await expectRows(count + 1);
      expect(await renameField(alice).boundingBox()).toEqual(before);
      await expect(renameField(alice)).toHaveValue("Typed");
      await expect(renameField(alice)).toBeFocused();
      await alice.keyboard.press("Enter");
      await expect(bob.locator('[data-id="t50"]')).toHaveAttribute("data-name", "Typed");
    });

    test("a drag keeps the row under the pointer", async () => {
      await scrollTo(alice, 1400);
      const start = await startDrag(alice, "t45");
      const target = await rowOf(alice, "t52").boundingBox();

      if (target === null) throw new Error("Expected a row");
      await alice.mouse.move(start.x + 34, target.y + 24, { steps: 3 });
      await deleteFive();
      await expectRows(count - 3);
      expect(await yOf(alice, "t52")).toBe(target.y);
      await deleteVisible("t49");
      await expectRows(count - 4);
      expect(await yOf(alice, "t52")).toBe(target.y);
      await alice.mouse.up();
      await expect(dragState(alice)).toHaveCount(0);
      const order = alice.locator('.row:has([data-row="t52"]) + .row [data-row]');
      await expect(order).toHaveAttribute("data-row", "t45");
    });

    test("a drag ends when its layer is deleted, and does not come back with it", async () => {
      const start = await startDrag(alice, "t10");
      await rowOf(bob, "t10").click();
      await bob.keyboard.press("Delete");
      await expect(rowOf(alice, "t10")).toHaveCount(0);
      await expect(dragState(alice)).toHaveCount(0);
      await alice.mouse.move(start.x + 40, start.y + 100);
      await alice.mouse.up();
      await bob.keyboard.press("ControlOrMeta+z");
      await expect(rowOf(alice, "t10")).toBeVisible();
      await expect(dragState(alice)).toHaveCount(0);
      await expect(alice.locator(".drop-root, .drop-line")).toHaveCount(0);
    });

    test("a drag ends when its layer goes into a closed frame", async () => {
      await alice
        .locator(".row")
        .filter({ has: rowOf(alice, "group") })
        .getByRole("button", { name: "Collapse", exact: true })
        .click();
      await startDrag(alice, "t10");
      const frame = await rowOf(bob, "group").boundingBox();

      if (frame === null) throw new Error("Expected the frame");
      const start = await startDrag(bob, "t10");
      await bob.mouse.move(start.x + 40, frame.y + frame.height / 2, { steps: 6 });
      await expect(bob.locator('.drop-line[data-depth="1"]')).toHaveCount(1);
      await bob.mouse.up();
      await expect(rowOf(alice, "t10")).toHaveCount(0);
      await expect(dragState(alice)).toHaveCount(0);
      await alice.mouse.up();
    });
  });
