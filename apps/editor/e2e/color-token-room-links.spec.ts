import { expect, test, type Browser, type Page } from "@playwright/test";
import { Redacted } from "effect";
import {
  ColorTokenId,
  ComponentId,
  fromSheet,
  LayerId,
  newLayer,
  ThemeModeId,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb, mirrorE2eShot } from "./collab-fixture.ts";
import { canvasLayer, selectLayer } from "./color-picker-page.ts";
import { showTab } from "./menu.ts";

/** Two people and one color token. What a room stores beside a link must never show up again. */

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const brand = ColorTokenId.make("brand");

const night = ThemeModeId.make("night");

const link = { fill: "#2563eb", fillToken: brand };

const box = { x: 20, y: 20, width: 160, height: 100 };

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Frame", box),
  name: "Card",
  componentId: ComponentId.make("card"),
  ...link,
};

const host: Layer = {
  ...newLayer(LayerId.make("host"), "Frame", { x: 240, y: 20, width: 260, height: 200 }),
  name: "Host",
  fill: "#ffffff",
};

const copy: Layer = {
  ...card,
  id: LayerId.make("copy"),
  parent: host.id,
  name: "Copy",
  instanceOf: ComponentId.make("card"),
};

const tile: Layer = {
  ...newLayer(LayerId.make("tile"), "Rectangle", { ...box, y: 260 }),
  name: "Tile",
  ...link,
  fillStack: { above: [], below: [{ ...link, fillEnabled: true, fillOpacity: 1 }] },
};

const plain: Layer = {
  ...newLayer(LayerId.make("plain"), "Rectangle", { ...box, x: 240, y: 260 }),
  name: "Plain",
  ...link,
};

/** Without its main fill, the linked one below shows. */
const crate: Layer = {
  ...newLayer(LayerId.make("crate"), "Rectangle", { ...box, y: 400 }),
  name: "Crate",
  fill: "#16a34a",
  fillStack: { above: [], below: [{ ...link, fillEnabled: true, fillOpacity: 1 }] },
};

const panel: Layer = {
  ...newLayer(LayerId.make("panel"), "Frame", { ...box, x: 240, y: 400 }),
  name: "Panel",
  fill: "#ffffff",
  border: { width: 2, color: "#2563eb", colorToken: brand },
};

const { componentId: _main, ...instance } = copy;

/** This one has the theme mode of its main component, so it stores no color of its own. */
const twin: Layer = {
  ...instance,
  id: LayerId.make("twin"),
  parent: null,
  name: "Twin",
  x: 520,
  y: 260,
};

function designOf(layers: readonly Layer[]): DesignFile {
  const empty = fromSheet({ version: 1, name: "Links", layers: [] });

  return {
    ...empty,
    pages: [{ ...empty.pages[0], layers }],
    themeModes: [{ id: night, name: "Night" }],
    colorTokens: [
      {
        id: brand,
        name: "Brand",
        value: "#2563eb",
        overrides: [{ modeId: night, value: "#fbbf24" }],
      },
    ],
  };
}

const red = "rgb(225, 29, 72)";

const amber = "rgb(251, 191, 36)";

const green = "rgb(22, 163, 74)";

let removeDb: (() => Promise<void>) | undefined;

let server: CollabServer;

test.beforeAll(async () => {
  const { dbPath, remove } = await createE2eDb();
  removeDb = remove;
  server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
});

test.afterAll(async () => {
  await server.close();
  await removeDb?.();
});

type Guest = { readonly name: string; readonly version?: number };

/** Open one room in a browser for each person. */
async function openRoom(browser: Browser, layers: readonly Layer[], guests: readonly Guest[]) {
  const room = await server.createRoom({ design: designOf(layers) });

  const pages = guests.map(async ({ name, version }) => {
    const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
    const page = await context.newPage();

    if (version !== undefined) {
      await page.addInitScript((stated) => {
        const Socket = window.WebSocket;

        window.WebSocket = class extends Socket {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(
              String(url).replace(/roomVersion=\d+/, "roomVersion=" + String(stated)),
              protocols,
            );
          }
        };
      }, version);
    }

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
  });

  return Promise.all(pages);
}

/** Lets a test keep what one person sends for a while, as a slow connection does. */
async function slowConnection(page: Page) {
  const waiting: (() => void)[] = [];
  let isHeld = false;

  await page.routeWebSocket(/\/ws\?/, (socket) => {
    const room = socket.connectToServer();

    socket.onMessage((message) => {
      if (isHeld) waiting.push(() => room.send(message));
      else room.send(message);
    });
  });
  await page.reload();
  await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

  return {
    hold: () => {
      isHeld = true;
    },
    release: () => {
      isHeld = false;

      for (const send of waiting.splice(0)) send();
    },
  };
}

async function enter(page: Page, name: string, value: string) {
  await field(page, name).fill(value);
  await field(page, name).press("Enter");
}

/** Change the token on purpose while a layer that follows it is selected. */
async function recolorTo(page: Page, layer: string, hex: string) {
  await selectLayer(page, layer);
  await button(page, "Edit fill token").click();
  await field(page, "Token hex").fill(hex);
  await field(page, "Token hex").press("Enter");
  await button(page, "Save token").click();
}

async function deleteToken(page: Page, layer: string) {
  await selectLayer(page, layer);
  await button(page, "Edit fill token").click();
  await button(page, "Delete color token").click();
}

/** Everybody has to see these fills, by layer name. */
async function expectFills(pages: readonly Page[], fills: Readonly<Record<string, string>>) {
  await Promise.all(
    pages.flatMap((page) =>
      Object.entries(fills).map(([name, color]) =>
        expect(canvasLayer(page, name)).toHaveCSS("background-color", color, { timeout: 10_000 }),
      ),
    ),
  );
}

async function nudge(page: Page, layer: string) {
  await selectLayer(page, layer);
  await page.keyboard.press("ArrowRight");
}

test("a deleted token leaves every instance the color it had after a recolor and a mode switch", async ({
  browser,
}) => {
  const layers = [card, host, instance, twin, plain];
  const pages = await openRoom(browser, layers, [{ name: "Ann" }, { name: "Bob" }]);
  const [ann, bob] = pages;

  if (ann === undefined || bob === undefined) throw new Error("Two people are needed");
  await recolorTo(ann, "Plain", "#e11d48");
  await expectFills(pages, { Card: red, Copy: red, Twin: red, Plain: red });
  await selectLayer(ann, "Host");
  await showTab(ann, "Theme");
  await field(ann, "Frame mode").selectOption(night);
  await showTab(ann, "Design");
  await expectFills(pages, { Card: red, Copy: amber, Twin: red, Plain: red });

  await deleteToken(bob, "Plain");
  await expect(button(bob, "Fill token")).not.toHaveAttribute("data-token-id");
  await expectFills(pages, { Card: red, Copy: amber, Twin: red, Plain: red });

  // The next edit of either person settles all instances again.
  await nudge(ann, "Plain");
  await nudge(bob, "Host");
  await expectFills(pages, { Card: red, Copy: amber, Twin: red, Plain: red });
  await bob.screenshot({ path: "test-results/token-room-deleted.png" });
  await mirrorE2eShot("test-results/token-room-deleted.png", "token-room-deleted.png");

  await button(bob, "Undo").click();
  await button(bob, "Undo").click();
  await selectLayer(ann, "Plain");
  await expect(button(ann, "Fill token")).toHaveAttribute("data-token-id", brand);
  await expectFills(pages, { Card: red, Copy: amber, Twin: red, Plain: red });
});

test("a detached color stays what it was for everyone after a recolor", async ({ browser }) => {
  const pages = await openRoom(browser, [tile, plain], [{ name: "Ann" }, { name: "Bob" }]);
  const [ann, bob] = pages;

  if (ann === undefined || bob === undefined) throw new Error("Two people are needed");
  await recolorTo(ann, "Plain", "#e11d48");
  await expectFills(pages, { Plain: red });
  await selectLayer(bob, "Plain");
  await button(bob, "Detach fill token").click();
  await selectLayer(ann, "Plain");
  await expect(button(ann, "Fill token")).not.toHaveAttribute("data-token-id");
  await expectFills(pages, { Plain: red });

  // The same for the second fill of a layer.
  await selectLayer(bob, "Tile");
  await button(bob, "Edit fill 2").click();
  await button(bob, "Detach fill token").click();
  await selectLayer(ann, "Tile");
  await button(ann, "Edit fill 2").click();
  await expect(button(ann, "Fill token")).not.toHaveAttribute("data-token-id");

  await Promise.all(
    pages.map((page) =>
      expect(page.locator(".fill-rows .fill-label").nth(1)).toHaveText("#E11D48"),
    ),
  );
});

test("a fill takes a new color after its token was deleted, and keeps it in another mode", async ({
  browser,
}) => {
  const pages = await openRoom(browser, [plain, tile], [{ name: "Ann" }, { name: "Bob" }]);
  const [ann, bob] = pages;

  if (ann === undefined || bob === undefined) throw new Error("Two people are needed");
  await deleteToken(ann, "Plain");
  await selectLayer(bob, "Plain");
  await expect(button(bob, "Fill token")).not.toHaveAttribute("data-token-id");
  await field(bob, "Fill hex").fill("#16a34a");
  await field(bob, "Fill hex").press("Enter");
  await expectFills(pages, { Plain: green });

  await ann.keyboard.press("Escape");
  await showTab(ann, "Theme");
  await field(ann, "Document mode").selectOption(night);
  await bob.keyboard.press("Escape");
  await showTab(bob, "Theme");
  await expect(field(bob, "Document mode")).toHaveValue(night);
  await expectFills(pages, { Plain: green });
});

test("a removed main fill returns without undoing what someone else did to the other one", async ({
  browser,
}) => {
  const pages = await openRoom(browser, [crate, plain], [{ name: "Ann" }, { name: "Bob" }]);
  const [ann, bob] = pages;

  if (ann === undefined || bob === undefined) throw new Error("Two people are needed");
  const connection = await slowConnection(ann);
  await selectLayer(ann, "Crate");
  await button(ann, "Remove fill 1").click();
  await expectFills(pages, { Crate: "rgb(37, 99, 235)" });

  // Bob fades the fill that is left while the undo is still on its way.
  connection.hold();
  await button(ann, "Undo").click();
  await expect(ann.locator(".fill-row")).toHaveCount(2);
  await selectLayer(bob, "Crate");
  await enter(bob, "Fill opacity", "50");
  await expectFills([bob], { Crate: "rgba(37, 99, 235, 0.5)" });
  connection.release();

  await Promise.all(
    pages.map(async (page) => {
      await expect(page.locator(".fill-row .fill-label")).toHaveText(["#16A34A", "#2563EB"]);
      await expect(page.locator(".fill-row small")).toHaveText(["100%", "50%"]);
    }),
  );
  await bob.screenshot({ path: "test-results/token-room-main-fill.png" });
  await mirrorE2eShot("test-results/token-room-main-fill.png", "token-room-main-fill.png");
});

test("undo of a deleted token brings back only the links, and redo keeps the colors shown", async ({
  browser,
}) => {
  const pages = await openRoom(browser, [plain, panel], [{ name: "Ann" }, { name: "Bob" }]);
  const [ann, bob] = pages;

  if (ann === undefined || bob === undefined) throw new Error("Two people are needed");

  const borders = (color: string) =>
    Promise.all(
      pages.map(async (page) => {
        await expect(canvasLayer(page, "Panel")).toHaveCSS("border-top-color", color);
        await expect(canvasLayer(page, "Panel")).toHaveCSS("border-top-width", "7px");
      }),
    );

  const connection = await slowConnection(ann);
  await deleteToken(ann, "Plain");
  await selectLayer(bob, "Panel");
  await expect(button(bob, "Border token")).not.toHaveAttribute("data-token-id");

  // Bob changes the border while the undo is still on its way.
  connection.hold();
  await button(ann, "Undo").click();
  await enter(bob, "Border width", "7");
  connection.release();
  await expect(button(bob, "Border token")).toHaveAttribute("data-token-id", brand);
  await borders("rgb(37, 99, 235)");

  await recolorTo(bob, "Plain", "#e11d48");
  await expectFills(pages, { Plain: red });
  await borders(red);
  await selectLayer(bob, "Panel");
  await bob.screenshot({ path: "test-results/token-room-undo.png" });
  await mirrorE2eShot("test-results/token-room-undo.png", "token-room-undo.png");

  await button(ann, "Redo").click();
  await expect(button(bob, "Border token")).not.toHaveAttribute("data-token-id");
  await expectFills(pages, { Plain: red });
  await borders(red);
});

for (const version of [6, 5, 3])
  test(
    "a version " + String(version) + " app is told the color that a deleted token leaves",
    async ({ browser }) => {
      const pages = await openRoom(
        browser,
        [plain, { ...tile, fillStack: { above: [], below: [] } }],
        [{ name: "Ann" }, { name: "Old", version }],
      );

      const [ann, old] = pages;

      if (ann === undefined || old === undefined) throw new Error("Two people are needed");
      // The page runs this version of the app. What an older one shows depends on what it is sent.
      const messages: string[] = [];
      old.on("websocket", (socket) =>
        socket.on("framereceived", ({ payload }) => messages.push(payload.toString())),
      );
      const last = (kind: string) => messages.findLast((text) => text.includes(kind)) ?? "";
      await old.reload();
      await expect(old.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
      await recolorTo(ann, "Plain", "#e11d48");
      await expectFills(pages, { Plain: red, Tile: red });
      await deleteToken(ann, "Plain");
      await expectFills(pages, { Plain: red, Tile: red });
      await expect.poll(() => last('"colorToken.alive"')).toContain('"value":"#e11d48"');

      // One nudge in the older app must not write a former color for everyone.
      await nudge(old, "Plain");
      await expectFills(pages, { Plain: red, Tile: red });
      await old.reload();
      await expect(old.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
      await expectFills(pages, { Plain: red, Tile: red });
    },
  );
