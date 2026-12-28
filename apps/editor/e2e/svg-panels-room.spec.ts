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
import { createE2eDb } from "./collab-fixture.ts";
import { canvasLayer, selectLayer } from "./color-picker-page.ts";
import { showTab } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const brand = ColorTokenId.make("brand");

const night = ThemeModeId.make("night");

function pathChild(id: string, parent: LayerId, fill = "#0f172a"): Layer {
  return {
    ...newLayer(LayerId.make(id), "Path", { x: 16, y: 16, width: 48, height: 48 }, parent),
    name: "Glyph " + id,
    fill,
    path: {
      width: 48,
      height: 48,
      closed: true,
      nodes: [
        { x: 24, y: 0 },
        { x: 48, y: 48 },
        { x: 0, y: 48 },
      ],
    },
  };
}

function designOf(layers: readonly Layer[]): DesignFile {
  const empty = fromSheet({ version: 1, name: "SVG Rooms", layers: [] });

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

type Guest = { readonly name: string; readonly version?: number; readonly waitSynced?: boolean };

async function openRoom(browser: Browser, layers: readonly Layer[], guests: readonly Guest[]) {
  const room = await server.createRoom({ design: designOf(layers) });

  const pages = guests.map(async ({ name, version, waitSynced = true }) => {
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

    if (waitSynced) {
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });
    }

    return page;
  });

  return Promise.all(pages);
}

test("two browsers edit SVG group styles and color token links concurrently and undo only their own change", async ({
  browser,
}) => {
  const cardId = LayerId.make("card");
  const iconId = LayerId.make("icon");
  const hostId = LayerId.make("host");
  const copyId = LayerId.make("copy");
  const copyIconId = LayerId.make("copy-icon");
  const soloId = LayerId.make("solo");

  const card: Layer = {
    ...newLayer(cardId, "Frame", { x: 20, y: 20, width: 160, height: 120 }),
    name: "Card",
    componentId: ComponentId.make("card"),
  };

  const icon: Layer = {
    ...newLayer(iconId, "Frame", { x: 20, y: 20, width: 80, height: 80 }, cardId),
    name: "Main Icon",
    group: true,
    fillEnabled: true,
    fill: "#2563eb",
    fillToken: brand,
    overflow: "hidden",
  };

  const host: Layer = {
    ...newLayer(hostId, "Frame", { x: 220, y: 20, width: 180, height: 140 }),
    name: "Night Host",
    fill: "#111827",
    themeMode: night,
  };

  const copy: Layer = {
    ...newLayer(copyId, "Frame", { x: 10, y: 10, width: 160, height: 120 }, hostId),
    name: "Copy",
    instanceOf: ComponentId.make("card"),
  };

  const copyIcon: Layer = {
    ...icon,
    id: copyIconId,
    parent: copyId,
    sourceNodeId: iconId,
    name: "Copy Icon",
    fill: "#fbbf24",
  };

  const solo: Layer = {
    ...newLayer(soloId, "Frame", { x: 20, y: 200, width: 80, height: 80 }),
    name: "Solo Icon",
    group: true,
    fillEnabled: false,
    overflow: "hidden",
  };

  const layers: readonly Layer[] = [
    card,
    icon,
    pathChild("main-p", iconId),
    host,
    copy,
    copyIcon,
    { ...pathChild("copy-p", copyIconId), sourceNodeId: LayerId.make("main-p") },
    solo,
    pathChild("solo-p", soloId),
  ];

  const [ann, bob] = await openRoom(browser, layers, [{ name: "Ann" }, { name: "Bob" }]);

  if (ann === undefined || bob === undefined) throw new Error("Expected two pages");

  try {
    // Ann enables Solo Icon fill + border; Bob adds an outline on Solo Icon.
    await selectLayer(ann, "Solo Icon");
    await button(ann, "Show fill").click();
    await field(ann, "Border width").fill("4");
    await field(ann, "Border width").press("Enter");

    await selectLayer(bob, "Solo Icon");
    await field(bob, "Outline width").fill("3");
    await field(bob, "Outline width").press("Enter");

    await expect(canvasLayer(bob, "Solo Icon")).toHaveCSS("border-top-width", "4px", {
      timeout: 10_000,
    });
    await expect(canvasLayer(ann, "Solo Icon")).toHaveCSS("outline-width", "3px", {
      timeout: 10_000,
    });

    // Bob undoes his outline -> Ann's border stays intact!
    await button(bob, "Undo").click();
    await expect(canvasLayer(ann, "Solo Icon")).toHaveCSS("outline-style", "none", {
      timeout: 10_000,
    });
    await expect(canvasLayer(ann, "Solo Icon")).toHaveCSS("border-top-width", "4px");

    // Ann recolors Brand token -> Main Icon updates to red, Night Copy Icon stays amber.
    await selectLayer(ann, "Main Icon");
    await button(ann, "Edit fill token").click();
    await field(ann, "Token hex").fill("#e11d48");
    await field(ann, "Token hex").press("Enter");
    await button(ann, "Save token").click();

    await expect(canvasLayer(bob, "Main Icon")).toHaveCSS("background-color", "rgb(225, 29, 72)", {
      timeout: 10_000,
    });
    const bobCopyIcon = canvasLayer(bob, "Copy").locator('[data-name="Main Icon"]').first();
    const annCopyIcon = canvasLayer(ann, "Copy").locator('[data-name="Main Icon"]').first();
    await expect(bobCopyIcon).toHaveCSS("background-color", "rgb(251, 191, 36)", {
      timeout: 10_000,
    });

    // Bob deletes Brand token -> Main Icon keeps red and Night Copy Icon keeps amber!
    await selectLayer(bob, "Main Icon");
    await button(bob, "Edit fill token").click();
    await button(bob, "Delete color token").click();

    await expect(canvasLayer(ann, "Main Icon")).toHaveCSS("background-color", "rgb(225, 29, 72)", {
      timeout: 10_000,
    });
    await expect(annCopyIcon).toHaveCSS("background-color", "rgb(251, 191, 36)", {
      timeout: 10_000,
    });

    // Switch Night Host mode back and verify theme tab still works cleanly.
    await selectLayer(ann, "Night Host");
    await showTab(ann, "Theme");
    await expect(field(ann, "Frame mode")).toHaveValue(night);
  } finally {
    await ann.context().close();
    await bob.context().close();
  }
});

test("an older app joins a legacy SVG room, gets an update notice when SVG styles are added, and never loses values", async ({
  browser,
}) => {
  // Legacy SVG group (omitted fillEnabled, placeholder "#ffffff", numeric radius 6).
  const legacyId = LayerId.make("legacy");

  const legacySvg: Layer = {
    ...newLayer(legacyId, "Frame", { x: 40, y: 40, width: 100, height: 100 }),
    name: "Legacy Icon",
    group: true,
    radius: 6,
    overflow: "hidden",
  };

  const [current, older] = await openRoom(
    browser,
    [legacySvg, pathChild("legacy-p", legacyId)],
    [{ name: "Current" }, { name: "Older", version: 8 }],
  );

  if (current === undefined || older === undefined) throw new Error("Expected two pages");

  try {
    // Both connect and render Legacy Icon with transparent background (not white!).
    await expect(canvasLayer(current, "Legacy Icon")).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    await expect(canvasLayer(older, "Legacy Icon")).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );

    // Current app enables fill and border on Legacy Icon.
    await selectLayer(current, "Legacy Icon");
    await button(current, "Show fill").click();
    await field(current, "Border width").fill("3");
    await field(current, "Border width").press("Enter");

    // Older app receives an update notice mentioning SVG styles (and stops syncing so it never drops values).
    await expect(older.locator("body")).toContainText(/SVG styles|update|reload/i, {
      timeout: 10_000,
    });

    // Current app keeps its SVG styles intact!
    await expect(canvasLayer(current, "Legacy Icon")).toHaveCSS(
      "background-color",
      "rgb(255, 255, 255)",
    );
    await expect(canvasLayer(current, "Legacy Icon")).toHaveCSS("border-top-width", "3px");
  } finally {
    await current.context().close();
    await older.context().close();
  }
});

test("two people see an SVG's styles hide and come back, and undo only their own change", async ({
  browser,
}) => {
  const badgeId = LayerId.make("badge");

  const badge: Layer = {
    ...newLayer(badgeId, "Frame", { x: 40, y: 40, width: 200, height: 160 }),
    name: "Badge",
    group: true,
    fillEnabled: true,
    fill: "#ffeecc",
    radius: 16,
    overflow: "hidden",
  };

  const [ann, bob] = await openRoom(
    browser,
    [badge, pathChild("one", badgeId), { ...pathChild("two", badgeId), x: 100, y: 80 }],
    [{ name: "Ann" }, { name: "Bob" }],
  );

  if (ann === undefined || bob === undefined) throw new Error("Expected two pages");

  const expectFill = async (color: string) => {
    await Promise.all(
      [ann, bob].map((page) =>
        expect(canvasLayer(page, "Badge")).toHaveCSS("background-color", color, {
          timeout: 10_000,
        }),
      ),
    );
  };

  try {
    await expectFill("rgb(255, 238, 204)");
    await selectLayer(ann, "Glyph one");
    await ann.keyboard.press("Shift+a");
    await expectFill("rgba(0, 0, 0, 0)");
    await expect(ann.locator("output.status")).toContainText("shows its own styles again once");
    await expect(bob.locator("output.status")).not.toContainText("shows its own styles again");

    // Bob moves another path in the meantime, which Ann's undo leaves alone.
    await selectLayer(bob, "Glyph two");
    await bob.keyboard.press("Shift+ArrowRight");
    const moved = await canvasLayer(bob, "Glyph two").getAttribute("style");
    await expect(canvasLayer(ann, "Glyph two")).toHaveAttribute("style", moved ?? "");
    await button(ann, "Undo").click();
    await expectFill("rgb(255, 238, 204)");
    await expect(canvasLayer(ann, "Glyph two")).toHaveAttribute("style", moved ?? "");

    await button(ann, "Redo").click();
    await expectFill("rgba(0, 0, 0, 0)");

    // Bob removes the frame, so only a path is left, and the styles that Ann knows are back.
    await selectLayer(bob, "Glyph one");
    await bob.keyboard.press("Shift+Enter");
    await bob.keyboard.press("Delete");
    await expectFill("rgb(255, 238, 204)");
    await button(bob, "Undo").click();
    await expectFill("rgba(0, 0, 0, 0)");
  } finally {
    await ann.context().close();
    await bob.context().close();
  }
});
