import { expect, test, type Page } from "@playwright/test";
import { Array as Arr, Effect } from "effect";
import {
  activePage,
  changeComponent,
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  relativeSizing,
  writeDesign,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { inTurn } from "./in-turn.ts";
import { enable, invoke } from "./mcp-client.ts";
import { savedText } from "./menu.ts";

test.describe.configure({ mode: "parallel" });

test.use({ viewport: { width: 1484, height: 1066 } });

const id = (name: string) => LayerId.make(name);

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const node = (page: Page, name: string) => page.locator('[data-id="' + name + '"]');

const notice = "Edit the main component to change its structure.";

function layer(
  name: string,
  kind: "Frame" | "Rectangle" | "Text",
  [x, y, width, height]: readonly [number, number, number, number],
  parent: string | null,
  more: Partial<Layer> = {},
): Layer {
  const owner = parent === null ? null : id(parent);

  return { ...newLayer(id(name), kind, { x, y, width, height }, owner), name, ...more };
}

/** A card with one part for every way to hold its place, and three frames that look the same. */
const cards: DesignFile = Effect.runSync(
  Effect.gen(function* () {
    let file = fromSheet({
      version: 1,
      name: "Cards",
      layers: [
        layer("Board", "Frame", [20, 260, 900, 420], null, { fill: "#e2e8f0" }),
        layer("Card", "Frame", [20, 20, 200, 160], null, { fill: "#ffffff" }),
        layer("Banner", "Rectangle", [16, 12, 168, 24], "Card", {
          fill: "#fca5a5",
          pins: { horizontal: "stretch", vertical: "start" },
        }),
        layer("Close", "Rectangle", [170, 44, 16, 16], "Card", {
          fill: "#111827",
          pins: { horizontal: "end", vertical: "start" },
        }),
        layer("Middle", "Rectangle", [80, 70, 40, 24], "Card", {
          fill: "#93c5fd",
          pins: { horizontal: "center", vertical: "center" },
        }),
        layer("Half", "Rectangle", [100, 104, 100, 16], "Card", {
          fill: "#86efac",
          widthSizing: relativeSizing(50),
          pins: { horizontal: "end", vertical: "start" },
        }),
        layer("Foot", "Rectangle", [16, 132, 168, 16], "Card", {
          fill: "#fcd34d",
          pins: { horizontal: "stretch", vertical: "end" },
        }),
      ],
    });

    file = yield* changeComponent(file, { kind: "promote", id: id("Card") });

    for (const [name, x] of [
      ["Sized", 10],
      ["Loose", 460],
    ] as const)
      file = yield* changeComponent(file, {
        kind: "instantiate",
        id: id(name),
        source: id("Card"),
        parent: id("Board"),
        x,
        y: 10,
      });

    const named = Arr.map(file.pages, (page) => ({
      ...page,
      layers: Arr.map(page.layers, (item) =>
        item.id === "Sized" || item.id === "Loose" ? { ...item, name: item.id } : item,
      ),
    }));

    return yield* changeComponent({ ...file, pages: named }, { kind: "detach", id: id("Loose") });
  }),
);

const partNames = ["Banner", "Close", "Middle", "Half", "Foot"] as const;

async function open(page: Page, file: DesignFile) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "cards.json",
    mimeType: "application/json",
    buffer: Buffer.from(Effect.runSync(writeDesign(file))),
  });
  await expect(node(page, "Sized")).toBeVisible();
}

async function saved(page: Page): Promise<DesignFile> {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Expected a saved design");

  return Effect.runSync(readDesign(raw));
}

const own = async (page: Page, part = "Card") => {
  const layers = activePage(await saved(page)).layers;

  return layers.find((item) => item.id === "Sized")?.overrides?.[id(part)];
};

async function select(page: Page, name: string) {
  await page.getByRole("tab", { name: "Design", exact: true }).click();
  await button(page, name).click();
}

async function box(page: Page, name: string) {
  const rect = await node(page, name).boundingBox();

  if (rect === null) throw new Error("Missing " + name);

  return rect;
}

async function selectPart(page: Page, name: string) {
  const rect = await box(page, name);

  await page.keyboard.down("ControlOrMeta");
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.keyboard.up("ControlOrMeta");
}

async function type(page: Page, name: string, value: string) {
  await field(page, name).fill(value);
  await field(page, name).press("Enter");
}

/** Drag a handle and look at the canvas just before the release. */
async function dragHandle<T>(
  page: Page,
  [name, handle]: readonly [string, string],
  [dx, dy]: readonly [number, number],
  look: () => Promise<T>,
): Promise<T> {
  const grip = page.locator('[data-resize="' + name + '"][data-handle="' + handle + '"]');
  const rect = await grip.boundingBox();

  if (rect === null) throw new Error("Missing handle " + handle);

  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  const seen = await look();
  await page.mouse.up();

  return seen;
}

/** Boxes of a card and its parts, measured from the corner of the card. */
async function picture(page: Page, root: string) {
  const around = await box(page, root);

  const parts = await Promise.all(
    partNames.map(async (part) => {
      const rect = await box(page, root + "/" + part);

      const place = [rect.x - around.x, rect.y - around.y, rect.width, rect.height];

      return [part, place.map((value) => Math.round(value * 10) / 10 + 0)] as const;
    }),
  );

  return {
    width: Math.round(around.width),
    height: Math.round(around.height),
    parts: Object.fromEntries(parts),
  };
}

const axes = [
  { length: "width", rule: "Width sizing", typed: "300", main: "260" },
  { length: "height", rule: "Height sizing", typed: "220", main: "190" },
] as const;

for (const { length, rule, typed, main } of axes)
  test(
    "a " + length + " that becomes Fixed again no longer follows the main component",
    async ({ page }) => {
      await open(page, cards);
      await select(page, "Sized");
      await type(page, length, typed);
      await field(page, rule).selectOption("relative");
      const shown = (await box(page, "Sized"))[length];
      await field(page, rule).selectOption("fixed");
      await expect.poll(async () => (await own(page))?.[length]).toBe(shown);

      await select(page, "Card");
      await type(page, length, main);
      await expect(node(page, "Card")).toHaveCSS(length, main + "px");
      expect((await box(page, "Sized"))[length]).toBe(shown);

      await page.reload();
      await expect(node(page, "Sized")).toHaveCSS(length, shown + "px");
    },
  );

test("a resized instance looks like a resized frame, during the drag and after it", async ({
  page,
}) => {
  await open(page, cards);
  await selectPart(page, "Sized/Banner");
  await type(page, "width", "104");
  await selectPart(page, "Sized/Close");
  await type(page, "height", "30");
  await select(page, "Loose");
  await selectPart(page, "Loose/Banner");
  await type(page, "width", "104");
  await selectPart(page, "Loose/Close");
  await type(page, "height", "30");
  expect(await picture(page, "Sized")).toEqual(await picture(page, "Loose"));

  const before = await picture(page, "Sized");
  await select(page, "Sized");

  const dragged = await dragHandle(page, ["Sized", "se"], [96, 58], async () => {
    await page.screenshot({ path: "test-results/instance-size/own-during-drag.png" });

    return picture(page, "Sized");
  });

  expect(dragged.parts["Banner"]).not.toEqual(before.parts["Banner"]);
  await expect.poll(async () => (await own(page))?.width).toBe(dragged.width);
  expect(await picture(page, "Sized")).toEqual(dragged);

  await select(page, "Loose");
  await type(page, "width", String(dragged.width));
  await type(page, "height", String(dragged.height));
  expect(await picture(page, "Loose")).toEqual(dragged);
  await page.screenshot({ path: "test-results/instance-size/own-after-drag.png" });

  // One step for the instance and everything in it.
  await inTurn(["height", "width", "drag"], () => button(page, "Undo").click());
  expect(await picture(page, "Sized")).toEqual(before);
});

const handles = [
  ["w", [-23, 0]],
  ["n", [0, -11]],
  ["nw", [-23, -11]],
  ["e", [17, 0]],
  ["se", [17, 13]],
] as const;

for (const part of ["Close", "Middle", "Banner", "Foot"])
  test("every handle of " + part + " leaves it where the drag showed it", async ({ page }) => {
    await open(page, cards);
    const before = await picture(page, "Sized");
    const name = "Sized/" + part;

    await inTurn(handles, async ([handle, by]) => {
      await selectPart(page, name);
      const shown = await dragHandle(page, [name, handle], by, () => picture(page, "Sized"));
      expect(shown.parts[part], handle).not.toEqual(before.parts[part]);
      await expect.poll(() => own(page, part), handle).toBeDefined();
      expect(await picture(page, "Sized"), handle).toEqual(shown);

      if (part === "Close" && handle === "nw")
        await page.screenshot({ path: "test-results/instance-size/own-inner-handle.png" });

      await button(page, "Undo").click();
      expect(await picture(page, "Sized"), handle).toEqual(before);
    });
  });

test("fitting an instance to its content changes nothing and says why", async ({ page }) => {
  await open(page, cards);
  const before = await saved(page);
  await select(page, "Sized");
  await expect(button(page, "Fit content")).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyR");
  await expect(page.getByText(notice)).toBeVisible();
  await page.screenshot({ path: "test-results/instance-size/own-fit.png" });
  expect(await saved(page)).toEqual(before);
});

test("an instance that fills its container keeps its last size for pinned content", async ({
  page,
}) => {
  await open(page, cards);

  await inTurn(["Loose", "Sized"], async (name) => {
    await select(page, name);
    await type(page, "width", "300");
    await field(page, "Width sizing").selectOption("fill");
  });

  expect(await picture(page, "Sized")).toEqual(await picture(page, "Loose"));
  await page.screenshot({ path: "test-results/instance-size/own-fill.png" });
});

test("agents hear which sizes an instance did not take and which the code leaves out", async ({
  page,
}) => {
  const linked = {
    ...cards,
    pages: Arr.map(cards.pages, (item) => ({
      ...item,
      layers: Arr.map(item.layers, (part) =>
        part.id === "Card"
          ? { ...part, componentLink: { importPath: "./ui/card", exportName: "Card" } }
          : part,
      ),
    })),
  };

  await open(page, linked);
  const { client } = await enable(page, true);

  try {
    const written = await invoke(client, "write_jsx", {
      targetNodeId: "Board",
      mode: "insert-children",
      jsx: '<Card style={{ width: "calc(100% - 20px)", height: 210, minHeight: 300, maxHeight: 100, color: "red" }} />',
    });

    const told = JSON.stringify(written);

    for (const name of ["width", "min-height", "max-height", "color"]) expect(told).toContain(name);
    expect(told).toContain("Not applied to the instance of Card");

    const plain = await invoke(client, "export_jsx", { nodeId: "Board", styles: "inline" });
    expect(JSON.stringify(plain)).toContain("does not have the own size of Card");
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["Sized"], styles: { width: "300px" } }],
    });

    const calls = ["inline", "tailwind"].flatMap((styles) => [
      { tool: "export_jsx", styles },
      { tool: "get_jsx", styles },
    ]);

    await inTurn(calls, async ({ tool, styles }) => {
      const code = await invoke(client, tool, { nodeId: "Board", styles });
      expect(JSON.stringify(code)).toMatch(/does not have the own size of [^"]*Sized/);
    });
  } finally {
    await client.close();
  }
});
