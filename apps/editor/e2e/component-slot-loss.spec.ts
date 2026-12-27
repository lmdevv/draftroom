import { expect, test, type Browser, type Page } from "@playwright/test";
import { Effect, Redacted, Schema } from "effect";
import {
  changeComponent,
  fromSheet,
  LayerId,
  newLayer,
  type ComponentCommand,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { enable, invoke, openDesign, savedDesign } from "./mcp-client.ts";
import { pick } from "./menu.ts";

const id = (value: string) => LayerId.make(value);

const frame = (
  name: string,
  [x, y, width, height]: readonly [number, number, number, number],
  parent?: string,
  extra: Partial<Layer> = {},
): Layer => ({
  ...newLayer(id(name), "Frame", { x, y, width, height }, parent === undefined ? null : id(parent)),
  name,
  ...extra,
});

const words = (name: string, text: string, parent: string): Layer => ({
  ...newLayer(id(name), "Text", { x: 8, y: 6, width: 90, height: 18 }, id(parent)),
  name,
  text,
  fontSize: 13,
});

const column = {
  layout: { direction: "column", gap: 10, padding: 12, align: "start", justify: "start" },
} as const;

/** An instance `one` in a stack, with a Button instance and a chip in its slot. */
function filledCard(): DesignFile {
  const layers = [
    frame("card", [0, 0, 260, 220], undefined, { fill: "#ffffff", ...column }),
    words("title", "Heading", "card"),
    frame("body", [0, 0, 236, 120], "card", { fill: "#e0e7ff", ...column }),
    words("default", "Default copy", "body"),
    frame("button", [0, 300, 90, 32], undefined, { fill: "#2563eb" }),
    words("label", "Save", "button"),
    frame("stack", [340, 0, 300, 520], undefined, { fill: "#f1f5f9", ...column }),
    frame("banner", [0, 0, 240, 40], "stack", { fill: "#fde68a" }),
  ];

  const chip: Layer = {
    ...newLayer(id("chip"), "Rectangle", { x: 0, y: 0, width: 60, height: 30 }, id("one/body")),
    name: "chip",
    fill: "#16a34a",
  };

  const instance = (name: string, source: string, parent: string, x: number) =>
    ({
      kind: "instantiate",
      id: id(name),
      source: id(source),
      parent: id(parent),
      x,
      y: 0,
    }) as const;

  const commands: readonly ComponentCommand[] = [
    { kind: "promote", id: id("card") },
    { kind: "promote", id: id("button") },
    { kind: "setContentSlot", id: id("body"), name: "children" },
    instance("one", "card", "stack", 0),
    instance("save", "button", "one/body", 0),
  ];

  const file = commands.reduce(
    (current, command) => Effect.runSync(changeComponent(current, command)),
    fromSheet({ version: 1, name: "Slot loss", layers }),
  );

  const [page, ...rest] = file.pages;
  const at = page.layers.findIndex((layer) => layer.id === "save/label") + 1;

  return {
    ...file,
    pages: [{ ...page, layers: page.layers.toSpliced(at, 0, chip) }, ...rest],
  };
}

const drawn = (page: Page, name: string) => page.locator(`[data-id="${name}"]`).first();

const row = (page: Page, name: string) => page.locator(`[data-row="${name}"]`);

async function placeOf(page: Page, name: string) {
  const box = await drawn(page, name).boundingBox();

  if (box === null) throw new Error("Expected " + name + " on the canvas");

  return { x: Math.round(box.x), y: Math.round(box.y) };
}

async function layerOf(page: Page, name: string) {
  const { pages } = await savedDesign(page);

  return pages.flatMap(({ layers }) => layers).find((layer) => layer.id === name);
}

const losses: readonly (readonly [string, (page: Page) => Promise<void>])[] = [
  [
    "deleted",
    async (page) => {
      await row(page, "body").click();
      await page.keyboard.press("Delete");
    },
  ],
  [
    "stopped",
    async (page) => {
      await row(page, "body").click({ button: "right" });
      await pick(page, "Stop using as slot");
    },
  ],
];

for (const [name, lose] of losses) {
  test(`content stays where it was drawn when its slot is ${name}, also after a reload`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openDesign(page, filledCard());
    const before = { save: await placeOf(page, "save"), chip: await placeOf(page, "chip") };

    await lose(page);
    await expect.poll(async () => (await layerOf(page, "save"))?.parent).toBe("stack");
    expect({ save: await placeOf(page, "save"), chip: await placeOf(page, "chip") }).toEqual(
      before,
    );
    await page.screenshot({ path: info.outputPath("rescued.png") });
    expect((await layerOf(page, "save"))?.instanceOf).toBe("button");

    await page.reload();
    await expect(drawn(page, "save")).toBeVisible();
    expect((await layerOf(page, "chip"))?.parent).toBe("stack");

    // The file still takes edits, and the rescued instance still follows its component.
    await row(page, "label").click();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Buy");
    await page.keyboard.press("Escape");
    await expect(drawn(page, "save")).toContainText("Buy");
  });
}

test("a slot frame can be copied, cut and dragged out of its component", async ({ page }, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openDesign(page, filledCard());
  const chip = await placeOf(page, "chip");

  await row(page, "body").click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByText("Copied layers")).toBeVisible();

  // Drop it on the empty canvas below the component.
  const from = await placeOf(page, "body");
  const button = await placeOf(page, "button");
  await page.mouse.move(from.x + 200, from.y + 100);
  await page.mouse.down();
  await page.mouse.move(from.x + 200, from.y + 130, { steps: 4 });
  await page.mouse.move(button.x + 200, button.y + 260, { steps: 10 });
  await page.mouse.up();

  await expect.poll(async () => (await layerOf(page, "body"))?.parent).toBeNull();
  expect((await layerOf(page, "body"))?.contentSlot).toBeUndefined();
  expect(await placeOf(page, "chip")).toEqual(chip);
  await page.screenshot({ path: info.outputPath("dragged-out.png") });

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await layerOf(page, "body"))?.contentSlot).toBe("children");
  expect((await layerOf(page, "chip"))?.parent).toBe("one/body");

  await row(page, "body").click();
  await page.keyboard.press("ControlOrMeta+x");
  await expect(row(page, "body")).toHaveCount(0);
  expect(await placeOf(page, "chip")).toEqual(chip);
});

const joinRoom = async (browser: Browser, hash: string, name: string) => {
  const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
  const page = await context.newPage();
  const connections = new Set<{ close: () => void }>();
  let away = false;

  await page.routeWebSocket(/\/ws\?/, (socket) => {
    if (away) {
      void socket.close();

      return;
    }

    const server = socket.connectToServer();

    const connection = {
      close: () => {
        void socket.close();
        void server.close();
      },
    };

    connections.add(connection);
    socket.onClose(() => connections.delete(connection));
    server.onClose(() => connections.delete(connection));
  });
  await page.goto("/#" + hash + "&name=" + name);
  await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });

  return {
    page,
    leave: async () => {
      away = true;

      for (const connection of connections) connection.close();
      await context.setOffline(true);
      await expect(page.locator('[data-collab-status="offline"]')).toBeVisible();
    },
    comeBack: async () => {
      away = false;
      await context.setOffline(false);
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 20_000 });
    },
  };
};

test("offline slot content stays in place when another person deletes the slot", async ({
  browser,
}, info) => {
  test.slow();
  const db = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });

  try {
    const { roomId, editorToken } = await server.createRoom({ design: filledCard() });

    const hash = new URLSearchParams({
      room: roomId,
      token: Redacted.value(editorToken),
      server: server.wsUrl,
    }).toString();

    const ana = await joinRoom(browser, hash, "Ana");
    const ben = await joinRoom(browser, hash, "Ben");

    await ben.leave();
    await row(ben.page, "chip").click();
    await ben.page.keyboard.press("ControlOrMeta+d");
    await expect(ben.page.locator('[data-row][aria-pressed="true"]')).toHaveCount(1);

    const added = await ben.page
      .locator('[data-row][aria-pressed="true"]')
      .getAttribute("data-row");

    if (added === null) throw new Error("Expected a new row");
    expect(added).not.toBe("chip");
    const place = await placeOf(ben.page, added);

    await row(ana.page, "body").click();
    await ana.page.keyboard.press("Delete");
    await expect(row(ana.page, "one/body")).toHaveCount(0);
    await ben.comeBack();

    await expect(row(ana.page, added)).toBeVisible();
    await expect(row(ben.page, "one/body")).toHaveCount(0);

    // Both see it below the layers that Ana's own edit took out of the slot, where it was.
    expect(await placeOf(ana.page, added)).toEqual(place);
    expect(await placeOf(ben.page, added)).toEqual(place);
    await expect(drawn(ana.page, "save")).toBeVisible();
    await expect(drawn(ben.page, "save")).toBeVisible();
    await ana.page.screenshot({ path: info.outputPath("room.png") });
  } finally {
    await server.close();
    await db.remove();
  }
});

const box = (inner: string) => `<div style={{ width: 90, height: 90 }}>${inner}</div>`;

const jsxOf = Schema.decodeUnknownSync(Schema.Struct({ jsx: Schema.String }));

test("agents hear what is wrong with a slot, and exports hold what the slot shows", async ({
  page,
}) => {
  await openDesign(page, filledCard());
  const { client } = await enable(page, true);

  const refusal = async (markup: string) => {
    const reply = await client.callTool({
      name: "write_jsx_component",
      arguments: {
        name: "Panel",
        jsx: `export default function Panel(props) { return (${markup}); }`,
      },
    });

    expect(reply.isError).toBe(true);

    return JSON.stringify(reply.structuredContent);
  };

  try {
    expect(await refusal(box("<p>Title</p>{props.children}"))).toContain("an element of its own");
    expect(await refusal(box("{props.children}"))).toContain("The outermost element");
    expect(await refusal(box(box("{props.a}") + box("{props.A}")))).toContain("a slot with that");
    expect(await refusal(box(box("{props.key}")))).toContain("Invalid content slot name");

    await invoke(client, "set_component_link", {
      nodeId: "card",
      link: { importPath: "./Card", exportName: "Card" },
    });
    await row(page, "chip").click();
    await page.keyboard.press("Delete");
    await row(page, "save").click();
    await page.keyboard.press("ControlOrMeta+Shift+h");
    await expect.poll(async () => (await layerOf(page, "save"))?.hidden).toBe(true);

    const hidden = jsxOf(await invoke(client, "export_jsx", { nodeId: "stack" }));
    expect(hidden.jsx).toContain("<Card>{null}</Card>");
    const source = jsxOf(await invoke(client, "get_jsx", { nodeId: "stack" }));
    expect(source.jsx).toContain("<Card>{null}</Card>");
  } finally {
    await client.close();
  }
});
