import { expect, test, type Page } from "@playwright/test";
import { Array as Arr, Effect, Redacted } from "effect";
import {
  activePage,
  changeComponent,
  changeNumberVariable,
  fromSheet,
  LayerId,
  newLayer,
  NumberVariableId,
  readDesign,
  settleEdit,
  ThemeModeId,
  writeDesign,
  type DesignFile,
} from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { enable, invoke } from "./mcp-client.ts";
import { chooseLayer, savedText } from "./menu.ts";

const card = LayerId.make("card");

const dot = LayerId.make("dot");

const holder = LayerId.make("holder");

const one = LayerId.make("one");

const two = LayerId.make("two");

const dark = ThemeModeId.make("dark");

const round = NumberVariableId.make("round");

const corners = { topLeft: 2, topRight: 20, bottomRight: 4, bottomLeft: 30 };

/** A component with two instances. The first sits in a frame that can switch theme mode. */
const design: DesignFile = Effect.runSync(
  Effect.gen(function* () {
    const box = { x: 0, y: 0, width: 160, height: 100 };

    const sheet = fromSheet({
      version: 1,
      name: "Instances",
      layers: [
        { ...newLayer(card, "Frame", box), name: "Card" },
        {
          ...newLayer(dot, "Rectangle", { x: 20, y: 20, width: 60, height: 60 }, card),
          name: "Dot",
          fill: "#0f766e",
          radius: 5,
        },
        { ...newLayer(holder, "Frame", { x: 220, y: 0, width: 240, height: 160 }), name: "Holder" },
      ],
    });

    const themed: DesignFile = {
      ...sheet,
      themeModes: [{ id: dark, name: "Dark" }],
      numberVariables: [
        { id: round, name: "Round", value: 8, overrides: [{ modeId: dark, value: 24 }] },
      ],
    };

    const main = yield* changeComponent(themed, { kind: "promote", id: card });
    const place = { kind: "instantiate", source: card, x: 20, y: 20 } as const;
    const first = yield* changeComponent(main, { ...place, id: one, parent: holder });
    const both = yield* changeComponent(first, { ...place, id: two, parent: null, x: 520 });
    const [page, ...others] = both.pages;

    const names = new Map([
      [one, "One"],
      [two, "Two"],
    ]);

    return {
      ...both,
      pages: [
        {
          ...page,
          layers: Arr.map(page.layers, (layer) => ({
            ...layer,
            name: names.get(layer.id) ?? layer.name,
          })),
        },
        ...others,
      ],
    };
  }),
);

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const layer = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

async function open(page: Page, file: DesignFile) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "instances.json",
    mimeType: "application/json",
    buffer: Buffer.from(Effect.runSync(writeDesign(file))),
  });
  await expect(layer(page, one)).toBeVisible();
}

async function instance(page: Page) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Expected a saved design");
  const file = Effect.runSync(readDesign(raw));

  return activePage(file).layers.find(({ id }) => id === one);
}

test("a main can turn into an ellipse and back without losing an instance's corners", async ({
  page,
}, info) => {
  const custom = Effect.runSync(
    changeComponent(design, { kind: "override", id: one, slot: dot, value: { radius: corners } }),
  );

  await open(page, custom);
  await expect(layer(page, one + "/dot")).toHaveCSS("border-radius", "2px 20px 4px 30px");
  await layer(page, dot).dblclick();
  await field(page, "Shape").selectOption("Ellipse");
  await expect(layer(page, dot)).toHaveCSS("border-radius", "50%");
  await expect(layer(page, one + "/dot")).toHaveCSS("border-radius", "50%");
  await expect(layer(page, two + "/dot")).toHaveCSS("border-radius", "50%");
  expect((await instance(page))?.overrides).toEqual({ [dot]: { radius: corners } });
  await page.screenshot({ path: info.outputPath("ellipse-main.png") });
  await page.reload();
  await layer(page, dot).dblclick();
  await field(page, "Shape").selectOption("Rectangle");
  await expect(layer(page, one + "/dot")).toHaveCSS("border-radius", "2px 20px 4px 30px");
  await expect(layer(page, two + "/dot")).toHaveCSS("border-radius", "5px");
});

test("switching the mode of a frame moves an instance with its variable and stores no override", async ({
  page,
}) => {
  const linked = Effect.runSync(
    changeNumberVariable(design, { kind: "bind", id: round, layerId: card, property: "radius" }),
  );

  await open(page, settleEdit(design, linked, false));
  await expect(layer(page, one)).toHaveCSS("border-radius", "8px");
  await chooseLayer(page, button(page, "Holder"), "Theme");

  const pick = async (mode: string, value: string) => {
    await field(page, "Frame mode").selectOption(mode);
    await expect(layer(page, one)).toHaveCSS("border-radius", value);
    await expect(layer(page, two)).toHaveCSS("border-radius", "8px");
    const saved = await instance(page);
    expect(saved?.overrides).toBeUndefined();
    expect(saved?.numberBindings).toEqual({ radius: round });
  };

  await pick("dark", "24px");
  await pick("base", "8px");
  await pick("dark", "24px");
});

test("a variable bound on an instance's child is followed until it is reset", async ({ page }) => {
  await open(page, design);
  await layer(page, one + "/dot").dblclick();
  await page.getByRole("tab", { name: "Theme", exact: true }).click();
  await field(page, "Property").selectOption("radius");
  await field(page, "Number variable").selectOption(round);
  await expect(layer(page, one + "/dot")).toHaveCSS("border-radius", "8px");
  await expect(layer(page, two + "/dot")).toHaveCSS("border-radius", "5px");
  await button(page, "Edit number variable").click();
  await field(page, "Variable value").fill("16");
  await field(page, "Variable value").press("Enter");
  await button(page, "Save variable").click();
  await expect(layer(page, one + "/dot")).toHaveCSS("border-radius", "16px");

  // Its width can follow a variable of its own too, without affecting the sibling instance.
  await field(page, "Property").selectOption("width");
  await field(page, "Number variable").selectOption(round);
  await expect(layer(page, one + "/dot")).toHaveCSS("width", "16px");
  await expect(layer(page, two + "/dot")).toHaveCSS("width", "60px");

  await page.getByRole("tab", { name: "Components", exact: true }).click();
  await page.getByRole("button", { name: /Reset width/ }).click();
  await expect(layer(page, one + "/dot")).toHaveCSS("width", "60px");
  await page.getByRole("button", { name: /Reset radius/ }).click();
  await expect(layer(page, one + "/dot")).toHaveCSS("border-radius", "5px");
  expect((await instance(page))?.overrides).toBeUndefined();
});

test("an agent can remove a border and effects that an instance does not have", async ({
  page,
}) => {
  await open(page, design);
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const none = { border: "none", outline: "none", boxShadow: "none", filter: "none" };
    const style = (styles: Record<string, string>) => ({ updates: [{ nodeIds: [one], styles }] });
    await invoke(client, "update_styles", style({ border: "none" }));
    expect((await instance(page))?.overrides).toBeUndefined();
    await invoke(client, "update_styles", style({ ...none, borderRadius: "20px" }));
    await expect(layer(page, one)).toHaveCSS("border-radius", "20px");
    expect((await instance(page))?.overrides).toEqual({ [card]: { radius: 20 } });
  } finally {
    await client.close();
  }
});

test("a room keeps its instances when one person rounds a main that another gave corners", async ({
  browser,
}) => {
  const db = await createE2eDb();

  const server = await startCollabServer({
    host: "127.0.0.1",
    port: 0,
    dbPath: db.dbPath,
    heartbeatIntervalMs: 2_000,
    peerTimeoutMs: 6_000,
  });

  const room = await server.createRoom({ design });
  const alice = await browser.newContext();
  const bob = await browser.newContext();

  const join = async (page: Page, name: string) => {
    const link = new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: server.wsUrl,
      name,
      color: "#6346ed",
    });

    await page.goto("/#" + link.toString());
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

    return page;
  };

  try {
    const [a, b] = await Promise.all([
      alice.newPage().then((page) => join(page, "Alice")),
      bob.newPage().then((page) => join(page, "Bob")),
    ]);

    await bob.setOffline(true);
    await expect(b.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });
    await layer(a, one + "/dot").dblclick();
    await button(a, "Independent corners").click();
    await field(a, "Top left radius").fill("30");
    await field(a, "Top left radius").press("Enter");
    await expect(layer(a, one + "/dot")).toHaveCSS("border-top-left-radius", "30px");
    await layer(b, dot).dblclick();
    await field(b, "Shape").selectOption("Ellipse");
    await bob.setOffline(false);

    const linked = async (page: Page) => {
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 20_000 });
      await expect(layer(page, one + "/dot")).toHaveCSS("border-radius", "50%");
      await chooseLayer(page, button(page, "Two"), "Components");
      await expect(button(page, "Detach instance")).toBeVisible();
    };

    await Promise.all([linked(a), linked(b)]);

    // Bob turns the main back, and Alice's corner is still there.
    await b.getByRole("tab", { name: "Design", exact: true }).click();
    await layer(b, dot).dblclick();
    await field(b, "Shape").selectOption("Rectangle");

    await Promise.all(
      [a, b].map((page) =>
        expect(layer(page, one + "/dot")).toHaveCSS("border-top-left-radius", "30px"),
      ),
    );
  } finally {
    await Promise.all([alice.close(), bob.close()]);
    await server.close();
    await db.remove();
  }
});
