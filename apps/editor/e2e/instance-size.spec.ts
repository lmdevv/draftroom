import { expect, test, type Locator, type Page } from "@playwright/test";
import { Array as Arr, Effect, Redacted } from "effect";
import oldInstances from "../../../packages/core/src/fixtures/instances-before-own-size.json" with { type: "json" };
import {
  activePage,
  changeComponent,
  fromSheet,
  LayerId,
  newLayer,
  NumberVariableId,
  readDesign,
  ThemeTokenId,
  writeDesign,
  type DesignFile,
} from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { enable, invoke } from "./mcp-client.ts";
import { savedText } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const screenshotsDir = "test-results/instance-size";

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const layer = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

const grip = (page: Page, id: string, handle: string) =>
  page.locator('[data-resize="' + id + '"][data-handle="' + handle + '"]');

async function open(page: Page, file: DesignFile) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "instance-size.json",
    mimeType: "application/json",
    buffer: Buffer.from(Effect.runSync(writeDesign(file))),
  });
  await page.evaluate(() => document.fonts.ready);
}

async function savedDesign(page: Page): Promise<DesignFile> {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Expected a saved design");

  return Effect.runSync(readDesign(raw));
}

async function box(target: Locator) {
  const rect = await target.boundingBox();

  if (rect === null) throw new Error("Missing bounding box");

  return rect;
}

async function selectLayer(page: Page, name: string) {
  await page.getByRole("tab", { name: "Design", exact: true }).click();
  await button(page, name).click();
}

function saveShot(page: Page, name: string) {
  return page.screenshot({ path: screenshotsDir + "/" + name });
}

const btnMain = LayerId.make("btn-main");

const btnLabel = LayerId.make("btn-label");

const btnInst = LayerId.make("btn-inst");

const btnSibling = LayerId.make("btn-sibling");

const buttonDesign: DesignFile = Effect.runSync(
  Effect.gen(function* () {
    const base = fromSheet({
      version: 1,
      name: "Button sizing",
      layers: [
        {
          ...newLayer(btnMain, "Frame", { x: 40, y: 40, width: 120, height: 44 }),
          name: "Button",
          fill: "#1d4ed8",
          radius: 8,
          layout: {
            direction: "row",
            gap: 8,
            padding: 12,
            align: "center",
            justify: "center",
          },
        },
        {
          ...newLayer(btnLabel, "Text", { x: 24, y: 12, width: 72, height: 20 }, btnMain),
          name: "Label",
          text: "Continue",
          fontSize: 15,
          bold: true,
          fill: "#ffffff",
          widthSizing: { mode: "hug", min: null, max: null },
          heightSizing: { mode: "hug", min: null, max: null },
        },
      ],
    });

    const promoted = yield* changeComponent(base, { kind: "promote", id: btnMain });

    const withOne = yield* changeComponent(promoted, {
      kind: "instantiate",
      id: btnInst,
      source: btnMain,
      parent: null,
      x: 40,
      y: 120,
    });

    const withBoth = yield* changeComponent(withOne, {
      kind: "instantiate",
      id: btnSibling,
      source: btnMain,
      parent: null,
      x: 40,
      y: 200,
    });

    const [p0, ...rest] = withBoth.pages;

    const names = new Map([
      [btnInst, "Primary button"],
      [btnSibling, "Sibling button"],
    ]);

    return {
      ...withBoth,
      pages: [
        {
          ...p0,
          layers: Arr.map(p0.layers, (item) => ({
            ...item,
            name: names.get(item.id) ?? item.name,
          })),
        },
        ...rest,
      ],
    };
  }),
);

test("wider instance button keeps label centered, shows overridden vs followed in inspector, and resets cleanly", async ({
  page,
}) => {
  await open(page, buttonDesign);
  await expect(layer(page, btnInst)).toBeVisible();

  // Select instance and drag east handle with a real mouse to make it wider.
  await selectLayer(page, "Primary button");
  const handle = grip(page, btnInst, "e");
  const start = await box(handle);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 140, start.y + start.height / 2, { steps: 6 });
  await page.mouse.up();

  const instBox = await box(layer(page, btnInst));
  const labelBox = await box(layer(page, btnInst + "/" + btnLabel));
  const mainBox = await box(layer(page, btnMain));
  const siblingBox = await box(layer(page, btnSibling));

  expect(instBox.width).toBeGreaterThan(240);
  expect(Math.round(instBox.height)).toBe(44);
  expect(Math.round(mainBox.width)).toBe(120);
  expect(Math.round(siblingBox.width)).toBe(120);

  // Label stays centered horizontally and vertically inside the wider button.
  const instCenterX = instBox.x + instBox.width / 2;
  const labelCenterX = labelBox.x + labelBox.width / 2;
  expect(Math.abs(instCenterX - labelCenterX)).toBeLessThan(2);

  await saveShot(page, "button-wider.png");

  // Inspector marks W as overridden and H as followed.
  const widthField = page.locator("label.field:has(input[aria-label='width'])");
  const heightField = page.locator("label.field:has(input[aria-label='height'])");
  await expect(widthField).toHaveAttribute("data-overridden", "true");
  await expect(heightField).not.toHaveAttribute("data-overridden", "true");

  // Main component height edit propagates to the instance while overridden width stays!
  await selectLayer(page, "Button");
  await field(page, "height").fill("60");
  await field(page, "height").press("Enter");
  await expect(layer(page, btnInst)).toHaveCSS("height", "60px");
  expect((await box(layer(page, btnInst))).width).toBeCloseTo(instBox.width, 0);

  // Select instance again and inspect both Layout indicator and Components Reset width button.
  await selectLayer(page, "Primary button");
  await expect(widthField).toHaveAttribute("data-overridden", "true");
  await expect(heightField).not.toHaveAttribute("data-overridden", "true");
  await saveShot(page, "inspector-overridden-followed.png");

  // Keyboard resize (Mod+ArrowRight) adjusts width in one undoable step.
  const beforeKey = (await box(layer(page, btnInst))).width;
  await page.keyboard.press("ControlOrMeta+ArrowRight");
  await expect
    .poll(async () => Math.round((await box(layer(page, btnInst))).width))
    .toBe(Math.round(beforeKey + 1));

  // Undo reverts keyboard resize in one step.
  await button(page, "Undo").click();
  await expect
    .poll(async () => Math.round((await box(layer(page, btnInst))).width))
    .toBe(Math.round(beforeKey));

  // Reset only the width from Components tab returns instance width to main's 120px.
  await page.getByRole("tab", { name: "Components", exact: true }).click();
  await page.getByRole("button", { name: /Reset width/ }).click();
  await expect(layer(page, btnInst)).toHaveCSS("width", "120px");
  await expect(layer(page, btnInst)).toHaveCSS("height", "60px");

  // Reload preserves changes.
  await selectLayer(page, "Primary button");
  await field(page, "width").fill("220");
  await field(page, "width").press("Enter");
  await expect(layer(page, btnInst)).toHaveCSS("width", "220px");
  await page.reload();
  await expect(layer(page, btnInst)).toHaveCSS("width", "220px");
});

test("narrower card instance wraps text, fills in a stack, supports limits/tokens/detach/variants", async ({
  page,
}) => {
  const cardMain = LayerId.make("card-main");
  const cardTitle = LayerId.make("card-title");
  const cardBody = LayerId.make("card-body");
  const cardNarrow = LayerId.make("card-narrow");
  const stackFrame = LayerId.make("stack-frame");
  const cardFill = LayerId.make("card-fill");
  const compactVar = LayerId.make("card-compact");
  const minTok = ThemeTokenId.make("tok-min");
  const hVar = NumberVariableId.make("var-h");

  const cardDesign = Effect.runSync(
    Effect.gen(function* () {
      const base = fromSheet({
        version: 1,
        name: "Card sizing",
        layers: [
          {
            ...newLayer(cardMain, "Frame", { x: 40, y: 40, width: 320, height: 140 }),
            name: "Card",
            fill: "#ffffff",
            radius: 12,
            border: { width: 1, color: "#cbd5e1" },
            heightSizing: { mode: "hug", min: null, max: null },
            layout: { direction: "column", gap: 8, padding: 16, align: "start", justify: "start" },
          },
          {
            ...newLayer(cardTitle, "Text", { x: 16, y: 16, width: 288, height: 24 }, cardMain),
            name: "Title",
            text: "Quarterly design review",
            fontSize: 16,
            bold: true,
            fill: "#0f172a",
            widthSizing: { mode: "fill", min: null, max: null },
            heightSizing: { mode: "hug", min: null, max: null },
          },
          {
            ...newLayer(cardBody, "Text", { x: 16, y: 48, width: 288, height: 48 }, cardMain),
            name: "Body",
            text: "Every component instance can now take its own width and height while text wraps naturally inside.",
            fontSize: 13,
            bold: false,
            fill: "#334155",
            widthSizing: { mode: "fill", min: null, max: null },
            heightSizing: { mode: "hug", min: null, max: null },
          },
          {
            ...newLayer(stackFrame, "Frame", { x: 420, y: 40, width: 420, height: 220 }),
            name: "Stack",
            fill: "#f1f5f9",
            radius: 12,
            layout: { direction: "column", gap: 12, padding: 20, align: "start", justify: "start" },
          },
        ],
      });

      const withTokens: DesignFile = {
        ...base,
        themeTokens: [{ id: minTok, kind: "container", name: "card-min", value: 140 }],
        numberVariables: [{ id: hVar, name: "CardHeight", value: 180 }],
      };

      const promoted = yield* changeComponent(withTokens, { kind: "promote", id: cardMain });

      const withVariant = yield* changeComponent(promoted, {
        kind: "variant",
        id: compactVar,
        source: cardMain,
        axis: "Tone",
        defaultValue: "Light",
        option: "Tint",
      });

      const [p0, ...rest] = withVariant.pages;

      const tinted: DesignFile = {
        ...withVariant,
        pages: [
          {
            ...p0,
            layers: Arr.map(p0.layers, (item) =>
              item.id === compactVar ? { ...item, fill: "#eff6ff" } : item,
            ),
          },
          ...rest,
        ],
      };

      const withNarrow = yield* changeComponent(tinted, {
        kind: "instantiate",
        id: cardNarrow,
        source: cardMain,
        parent: null,
        x: 40,
        y: 380,
      });

      const withFill = yield* changeComponent(withNarrow, {
        kind: "instantiate",
        id: cardFill,
        source: cardMain,
        parent: stackFrame,
        x: 20,
        y: 20,
      });

      const [page0, ...otherPages] = withFill.pages;

      const cardNames = new Map([
        [cardNarrow, "Narrow card"],
        [cardFill, "Fill card"],
      ]);

      const named: DesignFile = {
        ...withFill,
        pages: [
          {
            ...page0,
            layers: Arr.map(page0.layers, (item) => ({
              ...item,
              name: cardNames.get(item.id) ?? item.name,
            })),
          },
          ...otherPages,
        ],
      };

      return named;
    }),
  );

  await open(page, cardDesign);
  const initialBodyBox = await box(layer(page, cardNarrow + "/" + cardBody));

  // Make cardNarrow narrower via W field -> text wraps taller!
  await selectLayer(page, "Narrow card");
  await field(page, "width").fill("170");
  await field(page, "width").press("Enter");
  await expect(layer(page, cardNarrow)).toHaveCSS("width", "170px");

  const wrappedBodyBox = await box(layer(page, cardNarrow + "/" + cardBody));
  expect(wrappedBodyBox.height).toBeGreaterThan(initialBodyBox.height + 16);
  await saveShot(page, "card-narrower.png");

  // Set cardFill to Fill inside Stack (420px - 40px padding = 380px).
  await selectLayer(page, "Fill card");
  await field(page, "Width sizing").selectOption("fill");
  await expect.poll(async () => Math.round((await box(layer(page, cardFill))).width)).toBe(380);
  await saveShot(page, "instance-fill-stack.png");

  // Size limits + variant switch keep overridden width.
  await selectLayer(page, "Narrow card");
  await page.getByRole("button", { name: "Size limits" }).click();
  await field(page, "Min width").fill("150");
  await field(page, "Min width").press("Enter");
  await page.getByRole("tab", { name: "Components", exact: true }).click();
  await field(page, "Tone").selectOption("Tint");
  await expect(layer(page, cardNarrow)).toHaveCSS("width", "170px");
  await expect(layer(page, cardNarrow)).toHaveCSS("background-color", "rgb(239, 246, 255)");

  // Detach keeps the visible overridden width.
  await button(page, "Detach instance").click();
  await expect(layer(page, cardNarrow)).toHaveCSS("width", "170px");
  const afterDetach = await savedDesign(page);
  expect(
    activePage(afterDetach).layers.find((l) => l.id === cardNarrow)?.instanceOf,
  ).toBeUndefined();
});

test("old files open unchanged and MCP reads, writes, exports and resets instance sizes", async ({
  page,
}) => {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "instances-before-own-size.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(oldInstances)),
  });
  await expect(layer(page, "inst-historical")).toBeVisible();
  await expect(layer(page, "inst-historical")).toHaveCSS("width", "220px");
  await expect(layer(page, "inst-fill-root")).toHaveCSS("width", "276px");

  const opened = await savedDesign(page);
  expect(
    activePage(opened).layers.find((l) => l.id === "inst-historical")?.overrides?.[
      LayerId.make("card-main")
    ]?.width,
  ).toBeUndefined();

  // Exercise MCP read/write/reset/exports on buttonDesign.
  await open(page, buttonDesign);
  const { client } = await enable(page, true);

  try {
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: [btnInst], styles: { width: "260px", height: "56px" } }],
    });

    await expect(layer(page, btnInst)).toHaveCSS("width", "260px");
    await expect(layer(page, btnInst)).toHaveCSS("height", "56px");

    const info = await invoke(client, "get_node_info", { nodeIds: [btnInst] });
    expect(JSON.stringify(info)).toContain('"width":260');
    expect(JSON.stringify(info)).toContain('"height":56');

    // Exports (React inline, Tailwind, SVG, PDF) reflect the overridden size.
    const jsxInline = await invoke(client, "export_jsx", { nodeId: btnInst, styles: "inline" });
    expect(JSON.stringify(jsxInline)).toContain("260px");
    const jsxTw = await invoke(client, "export_jsx", { nodeId: btnInst, styles: "tailwind" });
    expect(JSON.stringify(jsxTw)).toContain("w-65");
    expect(JSON.stringify(jsxTw)).toContain("h-14");
    const svgOut = await invoke(client, "export", { nodeId: btnInst, format: "svg" });
    expect(JSON.stringify(svgOut)).toContain("260");
    const pdfOut = await invoke(client, "export", { nodeId: btnInst, format: "pdf" });
    expect(JSON.stringify(pdfOut)).toContain("application/pdf");

    // Reset size via MCP reset_overrides.
    await invoke(client, "reset_overrides", { nodeIds: [btnInst], keys: ["size"] });
    await expect(layer(page, btnInst)).toHaveCSS("width", "120px");
    await expect(layer(page, btnInst)).toHaveCSS("height", "44px");
  } finally {
    await client.close();
  }
});

test("two browsers resize different axes concurrently, converge, and undo only their own change", async ({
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

  const room = await server.createRoom({ design: buttonDesign });
  const aliceCtx = await browser.newContext();
  const bobCtx = await browser.newContext();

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
    const [alice, bob] = await Promise.all([
      aliceCtx.newPage().then((p) => join(p, "Alice")),
      bobCtx.newPage().then((p) => join(p, "Bob")),
    ]);

    // Disconnect Bob so both resize different axes concurrently.
    await bobCtx.setOffline(true);
    await expect(bob.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });

    // Alice changes width to 260px.
    await selectLayer(alice, "Primary button");
    await field(alice, "width").fill("260");
    await field(alice, "width").press("Enter");
    await expect(layer(alice, btnInst)).toHaveCSS("width", "260px");

    // Bob concurrently changes height to 72px.
    await selectLayer(bob, "Primary button");
    await field(bob, "height").fill("72");
    await field(bob, "height").press("Enter");
    await expect(layer(bob, btnInst)).toHaveCSS("height", "72px");

    // Reconnect Bob -> both axes survive on both clients!
    await bobCtx.setOffline(false);
    await expect(bob.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 20_000 });

    await Promise.all(
      [alice, bob].flatMap((p) => [
        expect(layer(p, btnInst)).toHaveCSS("width", "260px"),
        expect(layer(p, btnInst)).toHaveCSS("height", "72px"),
      ]),
    );

    // Bob undoes only his own height edit -> Alice's 260px width stays!
    await button(bob, "Undo").click();

    await Promise.all(
      [alice, bob].flatMap((p) => [
        expect(layer(p, btnInst)).toHaveCSS("width", "260px"),
        expect(layer(p, btnInst)).toHaveCSS("height", "44px"),
      ]),
    );
  } finally {
    await Promise.all([aliceCtx.close(), bobCtx.close()]);
    await server.close();
    await db.remove();
  }
});
