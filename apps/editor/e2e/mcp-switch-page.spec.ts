import { LayerId, PageId, newLayer, type DesignFile } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { button, enable, invoke } from "./mcp-client.ts";
import { zoomBy } from "./zoom.ts";

function tab(page: Page, name: string) {
  return button(page, "Switch to " + name);
}

async function openMultiPage(page: Page) {
  const day = PageId.make("day");
  const night = PageId.make("night");

  const file: DesignFile = {
    version: 2,
    name: "Compass",
    activePageId: day,
    pages: [
      {
        id: day,
        name: "Day",
        layers: [
          {
            ...newLayer(LayerId.make("amber"), "Frame", { x: 0, y: 0, width: 240, height: 140 }),
            name: "Amber",
            fill: "#ffd796",
          },
        ],
      },
      {
        id: night,
        name: "Night",
        layers: [
          {
            ...newLayer(LayerId.make("dusk"), "Frame", { x: 0, y: 0, width: 240, height: 140 }),
            name: "Dusk",
            fill: "#382a54",
          },
        ],
      },
    ],
  };

  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "compass.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(button(page, "Amber")).toBeVisible();
  await page.reload();
  await expect(button(page, "Amber")).toBeVisible();
  await expect(button(page, "Undo")).toBeDisabled();
}

test("switch_page requires editing permission, keeps each page view and selection, and skips undo", async ({
  page,
}) => {
  await openMultiPage(page);

  const reader = await enable(page);

  try {
    const readTools = await reader.client.listTools();
    expect(readTools.tools.some((item) => item.name === "switch_page")).toBe(false);

    const denied = await reader.client.callTool({
      name: "switch_page",
      arguments: { pageId: "night" },
    });

    expect(denied.isError).toBe(true);
    await expect(tab(page, "Day")).toHaveAttribute("aria-current", "page");
  } finally {
    await reader.client.close();
  }

  await button(page, "Disconnect MCP").click();
  await page.keyboard.press("Escape");
  await zoomBy(page, 1.25);
  await expect(button(page, "Actual size")).toHaveText("125%");
  await button(page, "Amber").click();

  const editor = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const editTools = await editor.client.listTools();
    const switchSpec = editTools.tools.find((item) => item.name === "switch_page");
    expect(switchSpec?.annotations?.readOnlyHint).toBe(false);

    const toNight = await invoke(editor.client, "switch_page", { pageId: "night" });
    expect(toNight).toMatchObject({
      pageId: "night",
      name: "Night",
      switched: true,
      pages: [
        { id: "day", isActive: false },
        { id: "night", isActive: true },
      ],
    });
    await expect(tab(page, "Night")).toHaveAttribute("aria-current", "page");
    await expect(button(page, "Dusk")).toBeVisible();
    await expect(button(page, "Undo")).toBeDisabled();

    await zoomBy(page, 0.8);
    await expect(button(page, "Actual size")).toHaveText("80%");
    await button(page, "Dusk").click();

    const backToDay = await invoke(editor.client, "switch_page", { pageId: "day" });
    expect(backToDay).toMatchObject({ pageId: "day", name: "Day", switched: true });
    await expect(tab(page, "Day")).toHaveAttribute("aria-current", "page");
    await expect(button(page, "Actual size")).toHaveText("125%");
    await expect(button(page, "Amber")).toHaveAttribute("aria-pressed", "true");
    await expect(button(page, "Undo")).toBeDisabled();

    const daySelection = await invoke(editor.client, "get_selection");
    expect(daySelection).toMatchObject({
      page: { id: "day" },
      selection: [{ id: "amber", name: "Amber" }],
      viewport: { zoom: expect.closeTo(1.25) },
    });

    const backToNight = await invoke(editor.client, "switch_page", { pageId: "night" });
    expect(backToNight).toMatchObject({ pageId: "night", name: "Night", switched: true });
    await expect(tab(page, "Night")).toHaveAttribute("aria-current", "page");
    await expect(button(page, "Actual size")).toHaveText("80%");
    await expect(button(page, "Dusk")).toHaveAttribute("aria-pressed", "true");

    const samePage = await invoke(editor.client, "switch_page", { pageId: "night" });
    expect(samePage).toMatchObject({ pageId: "night", name: "Night", switched: false });
    await expect(button(page, "Undo")).toBeDisabled();

    const missing = await editor.client.callTool({
      name: "switch_page",
      arguments: { pageId: "missing" },
    });

    expect(missing.isError).toBe(true);
    expect(missing.structuredContent).toMatchObject({ code: "InvalidPageEdit" });
    await expect(tab(page, "Night")).toHaveAttribute("aria-current", "page");
  } finally {
    await editor.client.close();
  }
});
