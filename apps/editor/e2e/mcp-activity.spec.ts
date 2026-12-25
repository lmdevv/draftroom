import { LayerId, PageId, newLayer, type DesignFile } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { button, enable, invoke } from "./mcp-client.ts";

const finish = "finish_working_on_nodes";

function signal(name: string, x: number, fill: string, ink: string) {
  const id = LayerId.make(name);

  return [
    { ...newLayer(id, "Frame", { x, y: 0, width: 240, height: 144 }), name, fill },
    {
      ...newLayer(
        LayerId.make(name + "-light"),
        "Ellipse",
        { x: 24, y: 24, width: 52, height: 52 },
        id,
      ),
      name: name + " light",
      fill: ink,
    },
    {
      ...newLayer(
        LayerId.make(name + "-label"),
        "Text",
        { x: 24, y: 96, width: 180, height: 24 },
        id,
      ),
      text: name.toUpperCase(),
      fill: ink,
      bold: true,
    },
  ];
}

async function openBeacon(page: Page) {
  const activePageId = PageId.make("day");

  const file: DesignFile = {
    version: 2,
    name: "Beacon",
    activePageId,
    pages: [
      {
        id: activePageId,
        name: "Day",
        layers: [
          ...signal("Amber", 0, "#ffd796", "#532316"),
          ...signal("Moss", 280, "#123b31", "#b5e9cd"),
        ],
      },
      { id: PageId.make("night"), name: "Night", layers: signal("Dusk", 0, "#382a54", "#efd8ff") },
    ],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "beacon.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(button(page, "Amber")).toBeVisible();
}

function activity(page: Page, name: string) {
  return page.getByRole("status", { name: "MCP editing " + name, exact: true });
}

test("finishing one artboard or all keeps artwork, selection and undo history intact", async ({
  page,
}, info) => {
  await openBeacon(page);
  const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const before = await saved();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await page.locator('[data-artboard="Amber"]').click();
    const selection = await invoke(client, "get_selection");
    expect(selection).toMatchObject({ selection: [{ id: "Amber" }] });
    const tools = await client.listTools();
    expect(tools.tools.find((tool) => tool.name === finish)?.annotations?.readOnlyHint).toBe(false);

    const rejected = await client.callTool({
      name: "delete_nodes",
      arguments: { nodeIds: ["Moss-light", "absent"] },
    });

    expect(rejected.isError).toBe(true);
    await expect(activity(page, "Moss")).toHaveCount(0);
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["Amber", "Moss-light"], styles: { opacity: 0.8 } }],
    });
    await expect(activity(page, "Amber")).toBeVisible();
    await expect(activity(page, "Moss")).toBeVisible();
    const edited = await saved();
    const jsx = await invoke(client, "get_jsx", { nodeId: "Amber" });
    expect(edited).not.toEqual(before);
    await page.screenshot({ path: info.outputPath("beacon-both.png") });

    await invoke(client, finish, { nodeIds: ["Amber-light"] });
    await expect(activity(page, "Amber")).toHaveCount(0);
    await expect(activity(page, "Moss")).toBeVisible();
    await page.screenshot({ path: info.outputPath("beacon-one.png") });
    await invoke(client, finish, { nodeIds: ["Amber", "missing"] });
    const empty = await client.callTool({ name: finish, arguments: { nodeIds: [] } });
    expect(empty.isError).toBe(true);
    await expect(activity(page, "Moss")).toBeVisible();

    await invoke(client, finish);
    await expect(activity(page, "Moss")).toHaveCount(0);
    expect(await saved()).toEqual(edited);
    expect(await invoke(client, "get_jsx", { nodeId: "Amber" })).toEqual(jsx);
    expect(await invoke(client, "get_selection")).toEqual(selection);
    await button(page, "Undo").click();
    await expect.poll(saved).toEqual(before);
    await button(page, "Redo").click();
    await expect.poll(saved).toEqual(edited);
    await expect(page.getByRole("status", { name: /MCP editing/ })).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("activity follows the edited page and ends with the writable connection", async ({ page }) => {
  await openBeacon(page);
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await invoke(client, "delete_nodes", { nodeIds: ["Amber-light", "Dusk-light"] });
    await expect(activity(page, "Amber")).toBeVisible();
    await expect(activity(page, "Moss")).toHaveCount(0);
    await button(page, "Switch to Night").click();
    await expect(activity(page, "Dusk")).toBeVisible();
    await invoke(client, finish, { nodeIds: ["Amber"] });
    await expect(activity(page, "Dusk")).toBeVisible();
    await button(page, "Switch to Day").click();
    await expect(activity(page, "Amber")).toHaveCount(0);
    await button(page, "Switch to Night").click();
    await expect(activity(page, "Dusk")).toBeVisible();
    await button(page, "MCP connection").click();
    await button(page, "Disconnect MCP").click();
    await expect(activity(page, "Dusk")).toHaveCount(0);
    await page.keyboard.press("Escape");
  } finally {
    await client.close();
  }

  const reader = await enable(page);

  try {
    expect((await reader.client.listTools()).tools.map((tool) => tool.name)).not.toContain(finish);
    expect((await reader.client.callTool({ name: finish, arguments: {} })).isError).toBe(true);
  } finally {
    await reader.client.close();
  }
});

test("finishing during a title edit keeps the draft and replacing the file clears activity", async ({
  page,
}) => {
  await openBeacon(page);
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await invoke(client, "delete_nodes", { nodeIds: ["Amber-light"] });
    await expect(activity(page, "Amber")).toBeVisible();
    await page.locator('[data-artboard="Amber"]').dblclick();
    const field = page.getByRole("textbox", { name: "Artboard name" });
    await field.fill("Marigold");
    await invoke(client, finish, { nodeIds: ["Amber"] });
    await expect(activity(page, "Amber")).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Marigold");
    await field.press("Escape");
    await invoke(client, "delete_nodes", { nodeIds: ["Moss-light"] });
    await expect(activity(page, "Moss")).toBeVisible();
    await expect(activity(page, "Amber")).toHaveCount(0);
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: ["Moss"], styles: { width: "44px" } }],
    });
    await expect(activity(page, "Moss")).toHaveCSS("width", "7px");
    await button(page, "New document").click();
    await button(page, "Undo").click();
    await expect(button(page, "Moss")).toBeVisible();
    await expect(activity(page, "Moss")).toHaveCount(0);
  } finally {
    await client.close();
  }
});
