import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { expectItems, menuItem, openFiles, pick, savedText, showTab } from "./menu.ts";

const ticket = {
  ...newLayer(LayerId.make("ticket"), "Frame", { x: 0, y: 0, width: 300, height: 180 }),
  name: "Ticket",
  fill: "#fff3dc",
};

const seat = {
  ...newLayer(
    LayerId.make("seat"),
    "Rectangle",
    { x: 30, y: 40, width: 90, height: 90 },
    ticket.id,
  ),
  name: "Seat",
  fill: "#2f7f6b",
};

const berth = {
  ...newLayer(
    LayerId.make("berth"),
    "Rectangle",
    { x: 180, y: 40, width: 90, height: 90 },
    ticket.id,
  ),
  name: "Berth",
  fill: "#e2694a",
};

const lamp = {
  ...newLayer(LayerId.make("lamp"), "Ellipse", { x: 400, y: 40, width: 100, height: 100 }),
  name: "Lamp",
  fill: "#f4b942",
};

const quay = {
  ...newLayer(LayerId.make("quay"), "Frame", { x: 0, y: 300, width: 300, height: 80 }),
  name: "Quay",
};

const sheet: Sheet = { version: 1, name: "Night ferry", layers: [ticket, seat, berth, lamp] };

const order = ["Bring to front", "Send to back", "Move forward", "Move backward"];

const oneLayer = [
  "Copy",
  "Cut",
  "Copy link",
  "Copy as",
  "Paste",
  "Paste on top",
  "Paste to replace",
  "Duplicate",
  "Copy styles",
  "Paste styles",
  "Rename",
  "Frame selection",
  "Wrap in flex",
  "Create component",
  ...order,
  "Show / hide",
  "Lock / unlock",
];

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const node = (page: Page, id: string) => page.locator('.stage [data-id="' + id + '"]');

const menu = (page: Page) => page.getByRole("menu");

async function expectSelected(page: Page, ...names: readonly string[]) {
  await expect(page.locator('[data-row][aria-pressed="true"]')).toHaveText(names);
}

async function open(page: Page, file = sheet) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "ferry.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(node(page, "lamp")).toBeVisible();
}

/** A point of the canvas without layers. */
async function rightClickEmpty(page: Page) {
  const box = await page.getByTestId("canvas").boundingBox();

  if (box === null) throw new Error("Expected a canvas");
  await page.mouse.click(box.x + 60, box.y + 160, { button: "right" });
}

test("the canvas offers commands that fit one layer, several layers and the empty canvas", async ({
  page,
}, info) => {
  await open(page);
  await node(page, "lamp").click({ button: "right" });
  await expectSelected(page, "Lamp");
  await expectItems(page, "Layer menu", oneLayer);
  // Nothing has moved in front of it.
  await expect(menuItem(page, "Bring to front")).toHaveAttribute("aria-disabled", "true");
  await expect(menuItem(page, "Send to back")).not.toHaveAttribute("aria-disabled");
  await menuItem(page, "Copy as").click();
  await expectItems(page, "Copy as", [
    "Copy as PNG",
    "Copy as Tailwind",
    "Copy as React CSS",
    "Copy as CSS",
    "Copy clone tag",
  ]);
  await page.screenshot({ path: info.outputPath("one-layer.png") });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);

  // An unselected layer replaces the selection, and a selected one keeps all of it.
  await button(page, "Ticket").click();
  await button(page, "Lamp").click({ modifiers: ["ControlOrMeta"] });
  await node(page, "lamp").click({ button: "right" });
  await expectSelected(page, "Ticket", "Lamp");
  await expectItems(page, "Layer menu", [
    "Copy 2 layers",
    "Cut",
    "Copy as PNG",
    "Paste",
    "Paste on top",
    "Paste to replace",
    "Duplicate",
    "Copy styles",
    "Paste styles",
    "Frame selection",
    "Wrap in flex",
    "Ungroup",
    ...order,
    "Show / hide",
    "Lock / unlock",
  ]);
  await page.screenshot({ path: info.outputPath("several-layers.png") });
  await page.keyboard.press("Escape");

  await rightClickEmpty(page);
  await expectSelected(page);
  await expectItems(page, "Canvas menu", [
    "Paste",
    "Copy theme",
    "Paste theme",
    "Next artboard",
    "Previous artboard",
    "Cursor chat",
    "Hide interface",
  ]);
  await expect(menuItem(page, "Cursor chat")).toHaveAttribute("aria-disabled", "true");
  await page.screenshot({ path: info.outputPath("empty-canvas.png") });

  // A disabled command keeps the menu open and does nothing.
  await menuItem(page, "Cursor chat").click({ force: true });
  await expect(menu(page)).toBeVisible();
  await pick(page, "Next artboard");
  await expect(menu(page)).toHaveCount(0);
  await expectSelected(page);
});

test("a layer over another can be reached from the menu", async ({ page }) => {
  await open(page);
  await button(page, "Seat").click();
  await node(page, "seat").click({ button: "right" });
  await expectItems(page, "Layer menu", [
    "Select layer",
    "Select parent",
    "Clear selection",
    ...oneLayer,
  ]);
  await menuItem(page, "Select layer").click();
  // From the back to the front, like the rows in Layers.
  await expectItems(page, "Select layer", ["Ticket", "Seat"]);
  await menuItem(page, "Ticket").click();
  await expectSelected(page, "Ticket");

  await button(page, "Seat").click();
  await node(page, "seat").click({ button: "right" });
  await pick(page, "Select parent");
  await expectSelected(page, "Ticket");
  await button(page, "Seat").click();
  await node(page, "seat").click({ button: "right" });
  await pick(page, "Clear selection");
  await expectSelected(page);
});

test("an artboard offers its own commands, such as the picture of the file", async ({ page }) => {
  await open(page, { ...sheet, layers: [quay, ...sheet.layers] });
  await page.locator('[data-artboard="ticket"]').click({ button: "right" });
  await expectSelected(page, "Ticket");
  await expectItems(
    page,
    "Layer menu",
    oneLayer
      .map((name) => (name === "Wrap in flex" ? "Add flex layout" : name))
      .toSpliced(oneLayer.indexOf("Wrap in flex") + 1, 0, "Ungroup")
      .concat("Set as file thumbnail"),
  );
  await pick(page, "Set as file thumbnail");
  await expect(menu(page)).toHaveCount(0);
  await openFiles(page);
  await expect(page.getByLabel("Cover for Night ferry", { exact: true })).toHaveValue("ticket");
});

test("any single layer can become a component in one undo step", async ({ page }) => {
  await open(page);
  const before = await savedText(page);

  // A plain rectangle turns into the frame itself.
  await button(page, "Seat").click();
  await node(page, "seat").click({ button: "right" });
  await pick(page, "Create component");
  await expect(page.getByRole("heading", { name: "Main component" })).toHaveCount(0);
  await expect(node(page, "seat")).toHaveAttribute("data-kind", "Frame");
  await expect(node(page, "seat")).toHaveCSS("background-color", "rgb(47, 127, 107)");
  await showTab(page, "Components");
  await expect(page.getByRole("heading", { name: "Main component" })).toBeVisible();
  await showTab(page, "Design");
  await button(page, "Undo").click();
  expect(await savedText(page)).toBe(before);

  // Other layers get a frame around them.
  await node(page, "lamp").click({ button: "right" });
  const place = await node(page, "lamp").boundingBox();
  await pick(page, "Create component");
  await expect(node(page, "lamp").locator("xpath=ancestor::*[@data-kind='Frame']")).toHaveCount(1);
  expect(await node(page, "lamp").boundingBox()).toEqual(place);
  await button(page, "Undo").click();
  expect(await savedText(page)).toBe(before);
});

test("every edit from the menu is one undo step", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const undo = button(page, "Undo");
  const rows = page.locator("[data-row]");
  const before = await savedText(page);

  async function edit(id: string, name: string) {
    await node(page, id).click({ button: "right" });
    await pick(page, name);
    await expect(menu(page)).toHaveCount(0);
    await expect.poll(() => savedText(page)).not.toBe(before);
  }

  async function revert() {
    await undo.click();
    await expect.poll(() => savedText(page)).toBe(before);
    await expect(rows).toHaveText(["Ticket", "Seat", "Berth", "Lamp"]);
  }

  await edit("lamp", "Send to back");
  await expect(rows).toHaveText(["Lamp", "Ticket", "Seat", "Berth"]);
  await revert();

  await edit("lamp", "Duplicate");
  await expect(rows).toHaveCount(5);
  await revert();

  await edit("lamp", "Frame selection");
  await expect(rows).toHaveCount(5);
  await revert();

  // A plain frame becomes the stack itself.
  await edit("ticket", "Add flex layout");
  await expect(node(page, "ticket").locator("> .contents")).toHaveCSS("display", "flex");
  await revert();

  await edit("ticket", "Create component");
  await page.getByRole("tab", { name: "Components" }).click();
  await expect(page.getByRole("heading", { name: "Main component" })).toBeVisible();
  await page.getByRole("tab", { name: "Design" }).click();
  await revert();

  await edit("lamp", "Show / hide");
  await expect(node(page, "lamp")).toBeHidden();
  await revert();

  await edit("lamp", "Lock / unlock");
  await expect(button(page, "Unlock")).toBeVisible();
  await revert();

  await edit("lamp", "Cut");
  await expect(rows).toHaveCount(3);
  await revert();

  // Rename only moves to the name field. The new name is the edit.
  await node(page, "lamp").click({ button: "right" });
  await pick(page, "Rename");
  await expect(page.getByLabel("Rename layer")).toBeFocused();
  expect(await savedText(page)).toBe(before);
  await page.keyboard.type("Lantern");
  await page.keyboard.press("Enter");
  await expect(button(page, "Lantern")).toBeVisible();
  await revert();
});

test("clipboard commands copy and paste layers and styles", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const rows = page.locator("[data-row]");
  const status = page.locator("output.status");

  await node(page, "lamp").click({ button: "right" });
  await pick(page, "Copy");
  await expect(status).toHaveText("Copied layers");
  await rightClickEmpty(page);
  await pick(page, "Paste");
  await expect(rows).toHaveText(["Ticket", "Seat", "Berth", "Lamp", "Lamp"]);
  await button(page, "Undo").click();
  await expect(rows).toHaveCount(4);

  await node(page, "ticket").click({ button: "right", position: { x: 150, y: 160 } });
  await pick(page, "Paste to replace");
  await expect(rows).toHaveText(["Lamp", "Lamp"]);
  await button(page, "Undo").click();
  await expect(rows).toHaveCount(4);

  await node(page, "lamp").click({ button: "right" });
  await pick(page, "Copy styles");
  await expect(status).toHaveText("Copied styles");
  await node(page, "ticket").click({ button: "right", position: { x: 150, y: 160 } });
  await pick(page, "Paste styles");
  await expect(node(page, "ticket")).toHaveCSS("background-color", "rgb(244, 185, 66)");
  await button(page, "Undo").click();
});

test("copy formats and pictures of several layers", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const rows = page.locator("[data-row]");
  const status = page.locator("output.status");

  await node(page, "lamp").click({ button: "right" });
  await pick(page, "Copy as", "Copy as React CSS");
  await expect(status).toHaveText("Copied React");
  const copiedLamp = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedLamp).toContain("export default function ()");
  expect(copiedLamp).toContain("#F4B942");

  // One image holds both layers and the gap between them.
  await button(page, "Ticket").click();
  await button(page, "Lamp").click({ modifiers: ["ControlOrMeta"] });
  await node(page, "lamp").click({ button: "right" });
  await pick(page, "Copy as PNG");
  await expect(status).toHaveText("Copied PNG");
  await expect(rows).toHaveCount(4);
  await rightClickEmpty(page);
  await pick(page, "Paste");
  await expect(rows).toHaveCount(5);
  await expect(page.getByLabel("width", { exact: true })).toHaveValue("1000");
  await expect(page.getByLabel("height", { exact: true })).toHaveValue("360");

  await page.evaluate(() => navigator.clipboard.writeText("just words"));
  await rightClickEmpty(page);
  await pick(page, "Paste");
  await expect(rows).toHaveCount(6);
  await expect(button(page, "just words")).toHaveAttribute("aria-pressed", "true");

  await page.evaluate(() => navigator.clipboard.writeText(" "));
  await rightClickEmpty(page);
  await pick(page, "Paste");
  await expect(status).toHaveText("Nothing to paste.");
  await expect(rows).toHaveCount(6);
});

test("rows in Layers open the same menu", async ({ page }) => {
  await open(page);
  const before = await savedText(page);
  await button(page, "Seat").click({ button: "right" });
  await expectSelected(page, "Seat");
  await expectItems(page, "Layer menu", [...oneLayer, "Collapse all"]);
  await pick(page, "Collapse all");
  await expect(button(page, "Seat")).toBeVisible();
  await page.keyboard.press("Shift+Escape");
  await page.keyboard.press("Alt+l");
  await expect(button(page, "Seat")).toHaveCount(0);

  await button(page, "Expand all layers").click();
  await button(page, "Seat").click();
  await button(page, "Berth").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Seat").click({ button: "right" });
  await expectSelected(page, "Seat", "Berth");
  await pick(page, "Frame selection");
  await expect(page.locator("[data-row]")).toHaveCount(5);
  await button(page, "Undo").click();
  await expect.poll(() => savedText(page)).toBe(before);
});

test("the menu works from the keyboard alone and returns the focus", async ({ page }) => {
  await open(page);
  await button(page, "Lamp").click();
  await page.keyboard.press("Shift+F10");
  const focused = page.locator("[data-menu-item]:focus");
  await expect(focused).toHaveAccessibleName("Copy");

  await page.keyboard.press("ArrowUp");
  await expect(focused).toHaveAccessibleName("Collapse all");
  await page.keyboard.press("ArrowDown");
  await expect(focused).toHaveAccessibleName("Copy");
  await page.keyboard.press("End");
  await expect(focused).toHaveAccessibleName("Collapse all");
  await page.keyboard.press("Home");
  await expect(focused).toHaveAccessibleName("Copy");

  // Typing finds commands: one letter steps through them, and a word goes to its own.
  await page.keyboard.press("d");
  await expect(focused).toHaveAccessibleName("Duplicate");
  await page.waitForTimeout(650);
  await page.keyboard.type("paste to");
  await expect(focused).toHaveAccessibleName("Paste to replace");
  await page.waitForTimeout(650);
  await page.keyboard.type("copy a");
  await expect(focused).toHaveAccessibleName("Copy as");
  await expect(focused).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await expect(focused).toHaveAccessibleName("Copy as PNG");
  await page.keyboard.press("ArrowLeft");
  await expect(focused).toHaveAccessibleName("Copy as");
  await page.keyboard.press("Enter");
  await expect(focused).toHaveAccessibleName("Copy as PNG");
  // Escape leaves one level at a time, and never changes the selection.
  await page.keyboard.press("Escape");
  await expect(focused).toHaveAccessibleName("Copy as");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(button(page, "Lamp")).toBeFocused();
  await expectSelected(page, "Lamp");

  await page.keyboard.press("ContextMenu");
  await page.waitForTimeout(650);
  await page.keyboard.type("dup");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-row]")).toHaveCount(5);
  await expect(menu(page)).toHaveCount(0);
  await button(page, "Undo").click();

  // Without a selection the keys open the canvas menu.
  await page.keyboard.press("Shift+Escape");
  await button(page, "Undo").evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu", { name: "Canvas menu" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu(page)).toHaveCount(0);

  // A command's own shortcut works with the menu open.
  await node(page, "lamp").click({ button: "right" });
  await page.keyboard.press("Control+d");
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator("[data-row]")).toHaveCount(5);
});

test("clicking the item of an open submenu keeps the focus in the submenu", async ({ page }) => {
  await open(page);
  await node(page, "lamp").click({ button: "right" });
  const copyAs = menuItem(page, "Copy as");
  await copyAs.hover();
  await expect(menuItem(page, "Copy as PNG")).toBeFocused();
  await copyAs.click();
  await expect(menuItem(page, "Copy as PNG")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menuItem(page, "Copy as Tailwind")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menuItem(page, "Copy as PNG")).toHaveCount(0);
  await expect(menu(page)).toBeVisible();
  await expect(copyAs).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expectSelected(page, "Lamp");
});

test("Enter in the menu never starts editing the selected text", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await page.keyboard.press("t");
  const box = await page.getByTestId("canvas").boundingBox();

  if (box === null) throw new Error("Expected a canvas");
  await page.mouse.click(box.x + 60, box.y + 160);
  await page.keyboard.type("Pier 9");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByLabel("Edit on canvas")).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("link");
});

test("a gap inside a multiple selection belongs to it", async ({ page }) => {
  await open(page);
  await button(page, "Seat").click();
  await button(page, "Berth").click({ modifiers: ["ControlOrMeta"] });

  const [left, right] = [
    await node(page, "seat").boundingBox(),
    await node(page, "berth").boundingBox(),
  ];

  if (left === null || right === null) throw new Error("Expected both layers");
  await page.mouse.click((left.x + left.width + right.x) / 2, left.y + 30, { button: "right" });
  await expectSelected(page, "Seat", "Berth");
  await expect(menuItem(page, "Copy 2 layers")).toBeVisible();

  // A click beside the menu only closes it.
  await page.mouse.click(left.x - 60, left.y + 200);
  await expect(menu(page)).toHaveCount(0);
  await expectSelected(page, "Seat", "Berth");
});

test("viewers get only the commands that leave the document alone", async ({ page }, info) => {
  await page.goto("/?mode=view");
  await expect(page.locator(".viewer-bar")).toBeVisible();
  await page.locator('[data-id="poster"]').click({ button: "right", position: { x: 8, y: 8 } });
  await expectItems(page, "Layer menu", ["Copy", "Copy link", "Copy as"]);
  await page.screenshot({ path: info.outputPath("viewer.png") });
  await page.keyboard.press("Escape");
  await rightClickEmpty(page);
  await expectItems(page, "Canvas menu", [
    "Copy theme",
    "Next artboard",
    "Previous artboard",
    "Cursor chat",
    "Hide interface",
  ]);
});
