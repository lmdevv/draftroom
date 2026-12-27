import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { fromSheet, LayerId, newLayer, type Layer } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import {
  canvasLayer,
  dragSlider,
  openPicker,
  picker,
  selectLayer,
  slider,
  valueField,
} from "./color-picker-page.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const editor = (page: Page) => page.getByLabel("Edit on canvas", { exact: true });

const dropper = (page: Page) => page.getByRole("dialog", { name: "Eyedropper" });

async function centerOf(page: Page, layerName: string) {
  const box = await canvasLayer(page, layerName).boundingBox();

  if (box === null) throw new Error("Missing layer bounds for " + layerName);

  return { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2) };
}

const box = (id: string, x: number, patch: Partial<Layer>, y = 0): Layer => ({
  ...newLayer(LayerId.make(id), "Rectangle", { x, y, width: 120, height: 100 }),
  name: id,
  ...patch,
});

const design = fromSheet({
  version: 1,
  name: "FillRoom",
  layers: [
    box("Stack", 20, {
      fill: "#00aa00",
      fillOpacity: 1,
      fillEnabled: true,
      fillStack: {
        above: [{ fill: "#ff0000", fillOpacity: 1, fillEnabled: true }],
        below: [{ fill: "#0000ff", fillOpacity: 1, fillEnabled: true }],
      },
    }),
    box("Other", 170, { fill: "#445566" }),
    box("ChipRed", 20, { fill: "#d62828" }, 230),
    box("ChipTeal", 170, { fill: "#2a9d8f" }, 230),
    {
      ...newLayer(LayerId.make("words"), "Text", { x: 20, y: 150, width: 320, height: 50 }),
      name: "Words",
      text: "Shared opacity",
      fontSize: 30,
      fill: "#22222a",
    },
  ],
});

let removeDb: (() => Promise<void>) | undefined;

let server: CollabServer;

let ann: Page;

let bob: Page;

test.beforeAll(async () => {
  const { dbPath, remove } = await createE2eDb();
  removeDb = remove;
  server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
});

test.afterAll(async () => {
  await server.close();
  await removeDb?.();
});

test.beforeEach(async ({ browser }) => {
  const room = await server.createRoom({ design });

  const join = async (name: string) => {
    const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
    const page = await context.newPage();

    const invite = new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: server.wsUrl,
      name,
      color: "#6346ed",
    });

    await page.goto("/#" + invite.toString());
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

    return page;
  };

  [ann, bob] = await Promise.all([join("Ann"), join("Bob")]);
});

test.afterEach(async () => {
  await Promise.all([ann.context().close(), bob.context().close()]);
});

const fillRowLabels = (page: Page) => page.locator(".fill-rows .fill-label").allTextContents();

test("two browsers keep concurrent fill drag-reorder and color edit without whole-list replacement, and open picker follows by ID", async ({
  page: _unused,
}, info) => {
  await selectLayer(ann, "Stack");
  await selectLayer(bob, "Stack");

  // Ann opens the color picker on Fill 1 (#FF0000).
  await button(ann, "Edit fill 1").click();
  await openPicker(ann, "Color");

  // Bob drags Fill 1 (#FF0000) down to Fill 3.
  await button(bob, "Reorder fill 1").dragTo(bob.locator('[data-fill-index="2"]'), {
    targetPosition: { x: 40, y: 26 },
  });

  // Both peers see the reordered fills, and Ann's open picker follows her fill to position 3.
  await expect.poll(() => fillRowLabels(ann)).toEqual(["#00AA00", "#0000FF", "#FF0000"]);
  await expect(picker(ann)).toBeVisible();
  await expect(button(ann, "Edit fill 3")).toHaveAttribute("aria-pressed", "true");
  await expect(field(ann, "Fill hex")).toHaveValue("#ff0000");

  // Ann edits her fill's color in the open picker -> only Fill 3 changes on both browsers.
  await valueField(ann).fill("EEAA00");
  await valueField(ann).press("Enter");
  await ann.keyboard.press("Escape");

  await expect.poll(() => fillRowLabels(ann)).toEqual(["#00AA00", "#0000FF", "#EEAA00"]);
  await expect.poll(() => fillRowLabels(bob)).toEqual(["#00AA00", "#0000FF", "#EEAA00"]);

  // Concurrent offline race: Bob goes offline, Bob drags Fill 3 (#EEAA00) up to Fill 1,
  // while Ann edits Fill 3's color to #9933FF. Reconnecting keeps BOTH changes.
  await bob.context().setOffline(true);
  await expect(bob.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });

  await button(bob, "Reorder fill 3").dragTo(bob.locator('[data-fill-index="0"]'), {
    targetPosition: { x: 40, y: 4 },
  });
  await expect.poll(() => fillRowLabels(bob)).toEqual(["#EEAA00", "#00AA00", "#0000FF"]);

  await button(ann, "Edit fill 3").click();
  await field(ann, "Fill hex").fill("#9933ff");
  await field(ann, "Fill hex").press("Enter");
  await expect.poll(() => fillRowLabels(ann)).toEqual(["#00AA00", "#0000FF", "#9933FF"]);

  await bob.context().setOffline(false);
  await expect(bob.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

  await expect.poll(() => fillRowLabels(ann)).toEqual(["#9933FF", "#00AA00", "#0000FF"]);
  await expect.poll(() => fillRowLabels(bob)).toEqual(["#9933FF", "#00AA00", "#0000FF"]);
  await ann.screenshot({ path: info.outputPath("room-fill-reorder-converged.png") });

  // Ann's Undo reverts only her color change, preserving Bob's reorder!
  await button(ann, "Undo").click();
  await expect.poll(() => fillRowLabels(ann)).toEqual(["#EEAA00", "#00AA00", "#0000FF"]);
  await expect.poll(() => fillRowLabels(bob)).toEqual(["#EEAA00", "#00AA00", "#0000FF"]);
});

test("text range color opacity syncs across two browsers in a shared room and undoes cleanly", async () => {
  await canvasLayer(ann, "Words").dblclick();
  await expect(editor(ann)).toBeFocused();
  await editor(ann).evaluate((element) => {
    if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing text editor");
    element.setSelectionRange(0, 6);
  });
  await openPicker(ann, "Range color");
  await dragSlider(ann, "Opacity", [0.5, 0.05], [0.5, 0.55]);
  await expect(slider(ann, "Opacity")).toBeVisible();

  const stage = await ann.getByTestId("canvas").boundingBox();

  if (stage === null) throw new Error("Missing canvas");
  await ann.mouse.click(stage.x + stage.width - 100, stage.y + 300);
  await expect(editor(ann)).toHaveCount(0);

  const bobWord = canvasLayer(bob, "Words").locator(".copy span").first();
  await expect(bobWord).toHaveCSS("color", /rgba\(34, 34, 42, 0\.\d+\)/);

  await button(ann, "Undo").click();
  await expect(canvasLayer(bob, "Words").locator(".copy > span")).toHaveCount(0);
});

test("Shift-eyedropper in a room survives edits to other layers, undoes only its own colors, and closes with a notice if its target changes or is deleted", async ({
  page: _unused,
}, info) => {
  await selectLayer(ann, "Other");
  const red = await centerOf(ann, "ChipRed");
  const teal = await centerOf(ann, "ChipTeal");

  // Ann starts Shift-sampling on "Other" (#445566) and adds red.
  await ann.keyboard.press("i");
  await expect(dropper(ann)).toHaveAttribute("aria-busy", "false");
  await ann.keyboard.down("Shift");
  await ann.mouse.click(red.x, red.y);
  await expect(dropper(ann)).toBeVisible();

  // While Ann is still sampling, Bob edits an UNRELATED layer ("ChipTeal" -> #228833).
  await selectLayer(bob, "ChipTeal");
  await field(bob, "Fill hex").fill("#228833");
  await field(bob, "Fill hex").press("Enter");
  await expect(canvasLayer(ann, "ChipTeal")).toHaveCSS("background-color", "rgb(34, 136, 51)");

  // Ann's eyedropper stays open and adds a second stop cleanly.
  await expect(dropper(ann)).toBeVisible();
  await ann.mouse.click(teal.x, teal.y);
  await expect(dropper(ann)).toBeVisible();
  await ann.keyboard.up("Shift");
  await ann.keyboard.press("Escape");
  await expect(dropper(ann)).toHaveCount(0);

  await expect(field(ann, "Fill type")).toHaveValue("linear");
  await expect(field(ann, "Stop 1 hex")).toHaveValue("#445566");
  await expect(field(ann, "Stop 2 hex")).toHaveValue("#d62828");
  await expect(field(ann, "Stop 3 hex")).toHaveValue("#2a9d8f");
  await ann.screenshot({ path: info.outputPath("room-shift-dropper-other-edit.png") });

  // One undo from Ann removes ONLY Ann's sampled gradient on "Other", keeping Bob's edit on "ChipTeal".
  await button(ann, "Undo").click();
  await expect(field(ann, "Fill type")).toHaveValue("solid");
  await expect(field(ann, "Fill hex")).toHaveValue("#445566");
  await expect(canvasLayer(ann, "ChipTeal")).toHaveCSS("background-color", "rgb(34, 136, 51)");
  await expect(canvasLayer(bob, "ChipTeal")).toHaveCSS("background-color", "rgb(34, 136, 51)");

  // Now Bob edits Ann's target layer ("Other") while Ann is Shift-sampling -> closes with notice.
  await ann.keyboard.press("i");
  await expect(dropper(ann)).toHaveAttribute("aria-busy", "false");
  await ann.keyboard.down("Shift");
  await ann.mouse.click(red.x, red.y);
  await expect(dropper(ann)).toBeVisible();

  await selectLayer(bob, "Other");
  await expect(field(bob, "Fill type")).toHaveValue("linear");
  await field(bob, "Fill type").selectOption("solid");
  await field(bob, "Fill hex").fill("#9944cc");
  await field(bob, "Fill hex").press("Enter");

  await expect(dropper(ann)).toHaveCount(0);
  await expect(ann.locator(".status")).toContainText("The target fill changed meanwhile.");
  await ann.keyboard.up("Shift");
  await expect(canvasLayer(ann, "Other")).toHaveCSS("background-color", "rgb(153, 68, 204)");

  // Ann pressing Undo does not clobber Bob's fill edit on "Other".
  await button(ann, "Undo").click();
  await expect(canvasLayer(ann, "Other")).toHaveCSS("background-color", "rgb(153, 68, 204)");
  await expect(canvasLayer(bob, "Other")).toHaveCSS("background-color", "rgb(153, 68, 204)");

  // Deleting Ann's target layer while sampling closes the eyedropper with a deletion notice.
  await selectLayer(ann, "Other");
  await ann.keyboard.press("i");
  await expect(dropper(ann)).toHaveAttribute("aria-busy", "false");

  await selectLayer(bob, "Other");
  await bob.keyboard.press("Delete");
  await expect(dropper(ann)).toHaveCount(0);
  await expect(ann.locator(".status")).toContainText("The target layer was deleted.");
});
