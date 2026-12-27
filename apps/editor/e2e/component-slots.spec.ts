import { resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Effect, Schema } from "effect";
import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { enable, invoke } from "./mcp-client.ts";
import { chooseLayer, menuItem, pick, showTab } from "./menu.ts";
import { typecheckModules } from "./typecheck-modules.ts";

const id = (value: string) => LayerId.make(value);

const screenshotDir = resolve(process.cwd(), "test-results", "slot-screenshots");

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function field(page: Page, name: string) {
  return page.getByLabel(name, { exact: true });
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Expected a saved design");

  return Effect.runPromise(readDesign(raw));
}

async function boxOf(locator: Locator) {
  const rect = await locator.boundingBox();

  if (rect === null) throw new Error("Expected visible element");

  return rect;
}

function buildStarterSheet(): Sheet {
  const card: Layer = {
    ...newLayer(id("card"), "Frame", { x: 40, y: 60, width: 260, height: 220 }),
    name: "Card",
    fill: "#ffffff",
    radius: 14,
    border: { width: 1, color: "#cbd5e1" },
    layout: { direction: "column", gap: 10, padding: 16, align: "start", justify: "start" },
  };

  const header: Layer = {
    ...newLayer(id("header"), "Frame", { x: 0, y: 0, width: 228, height: 34 }, card.id),
    name: "Header",
    fill: "#f1f5f9",
    radius: 8,
    layout: { direction: "row", gap: 8, padding: 8, align: "center", justify: "start" },
  };

  const title: Layer = {
    ...newLayer(id("title"), "Text", { x: 0, y: 0, width: 160, height: 18 }, header.id),
    name: "Title",
    text: "Card Heading",
    fill: "#0f172a",
    fontSize: 14,
    bold: true,
  };

  const body: Layer = {
    ...newLayer(id("body"), "Frame", { x: 0, y: 0, width: 228, height: 136 }, card.id),
    name: "Body",
    fill: "#f8fafc",
    radius: 8,
    layout: { direction: "column", gap: 8, padding: 10, align: "start", justify: "start" },
  };

  const looseChip: Layer = {
    ...newLayer(id("chip"), "Rectangle", { x: 640, y: 80, width: 180, height: 42 }),
    name: "Hero Chip",
    fill: "#2563eb",
    radius: 8,
  };

  const looseNote: Layer = {
    ...newLayer(id("note"), "Text", { x: 640, y: 150, width: 180, height: 24 }),
    name: "Promo Note",
    text: "Limited edition",
    fill: "#0f172a",
    fontSize: 14,
  };

  return {
    version: 1,
    name: "Component Slots",
    layers: [card, header, title, body, looseChip, looseNote],
  };
}

test("slots show dimmed rows and placeholder, accept layer-list drag and paste, reset, undo, and rescue on stop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");

  await field(page, "Open file").setInputFiles({
    name: "slots.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(buildStarterSheet())),
  });

  // Promote Card to a main component.
  await chooseLayer(page, page.locator('[data-row="card"]'), "Components");
  await button(page, "Create component").click();
  await expect(page.getByRole("heading", { name: "Main component" })).toBeVisible();

  // Right-click Body inside the main component and choose "Use as slot".
  await showTab(page, "Design");
  await page.locator('[data-row="body"]').click({ button: "right" });
  await expect(menuItem(page, "Use as slot")).toBeVisible();
  await pick(page, "Use as slot");

  await expect(page.locator('[data-row="body"]')).toHaveAttribute("data-content-slot", "children");

  // Create an instance of Card.
  await chooseLayer(page, page.locator('[data-row="card"]'), "Components");
  await button(page, "Create instance").click();
  await showTab(page, "Design");

  const afterInstance = activePage(await saved(page)).layers;
  const inst = afterInstance.find((layer) => layer.instanceOf !== undefined);

  if (inst === undefined) throw new Error("Expected Card instance");

  const instSlot = afterInstance.find(
    (layer) => layer.parent === inst.id && layer.contentSlot === "children",
  );

  const instHeader = afterInstance.find(
    (layer) => layer.parent === inst.id && layer.sourceNodeId === id("header"),
  );

  if (instSlot === undefined || instHeader === undefined)
    throw new Error("Expected instance slot and header");

  // Non-slot instance rows are dimmed; slot row is NOT dimmed; empty slot shows placeholder row.
  await expect(page.locator(`[data-row="${instHeader.id}"]`)).toHaveAttribute(
    "data-dimmed",
    "true",
  );
  await expect(page.locator(`[data-row="${instSlot.id}"]`)).not.toHaveAttribute(
    "data-dimmed",
    "true",
  );
  await expect(page.locator(`[data-row="${instSlot.id}"]`)).toHaveAttribute(
    "data-content-slot",
    "children",
  );

  const placeholder = page.locator(`[data-slot-placeholder="${instSlot.id}"]`);
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toContainText("Empty slot");

  // "Reset slots" must NOT appear in the slot or instance menu when untouched/empty.
  await page.locator(`[data-row="${instSlot.id}"]`).click({ button: "right" });
  await expect(menuItem(page, "Reset slots")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.locator(`[data-row="${inst.id}"]`).click({ button: "right" });
  await expect(menuItem(page, "Reset slots")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Capture screenshot 1: empty slot + dimmed rows + placeholder at 1484x1066.
  await page.locator(`[data-row="${instSlot.id}"]`).click();
  await page.screenshot({ path: resolve(screenshotDir, "01-empty-slot-and-dimmed-rows.png") });

  // Drag Hero Chip from the layer list onto the empty slot placeholder row.
  const chipRow = page.locator('[data-row="chip"]');
  const chipBox = await boxOf(chipRow);
  const placeBox = await boxOf(placeholder);

  await page.mouse.move(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(placeBox.x + placeBox.width / 2, placeBox.y + placeBox.height / 2, {
    steps: 8,
  });

  // Capture screenshot 2: mid-drag highlight over the empty slot placeholder at 1484x1066.
  await expect(placeholder).toHaveAttribute("data-drop-target", "true");
  await page.screenshot({ path: resolve(screenshotDir, "02-drag-into-slot.png") });

  await page.mouse.up();

  // Verify Hero Chip landed inside the slot and placeholder disappeared.
  await expect(placeholder).toHaveCount(0);
  const afterDrag = activePage(await saved(page)).layers;
  const movedChip = afterDrag.find((layer) => layer.id === id("chip"));
  expect(movedChip?.parent).toBe(instSlot.id);
  expect(movedChip?.sourceNodeId).toBeUndefined();
  await expect(page.locator('[data-row="chip"]')).not.toHaveAttribute("data-dimmed", "true");

  // Copy Promo Note and paste it into the filled slot (Ctrl+C -> select Hero Chip -> Ctrl+V).
  await page.locator('[data-row="note"]').click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.locator('[data-row="chip"]').click();
  await page.keyboard.press("ControlOrMeta+v");

  await expect
    .poll(async () => {
      const layers = activePage(await saved(page)).layers;

      return layers.filter((layer) => layer.parent === instSlot.id).length;
    })
    .toBe(2);

  // Capture screenshot 3: filled slot with custom layers + dimmed instance rows at 1484x1066.
  await page.screenshot({ path: resolve(screenshotDir, "03-filled-slot.png") });

  // Update main component title -> instance header updates while filled slot content stays untouched.
  await page.locator('[data-row="title"]').click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Updated Card");
  await page.keyboard.press("Escape");

  const afterMainUpdate = activePage(await saved(page)).layers;

  const instTitle = afterMainUpdate.find(
    (layer) => layer.parent === instHeader.id && layer.sourceNodeId === id("title"),
  );

  expect(instTitle?.text).toBe("Updated Card");
  expect(afterMainUpdate.filter((layer) => layer.parent === instSlot.id).length).toBe(2);

  // "Reset slots" now appears in the menu of the slot and resets it back to the placeholder; Undo restores it!
  await page.locator(`[data-row="${instSlot.id}"]`).click({ button: "right" });
  await expect(menuItem(page, "Reset slots")).toBeVisible();
  await pick(page, "Reset slots");
  await expect(page.locator(`[data-slot-placeholder="${instSlot.id}"]`)).toBeVisible();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(`[data-slot-placeholder="${instSlot.id}"]`)).toHaveCount(0);
  expect(
    activePage(await saved(page)).layers.filter((layer) => layer.parent === instSlot.id).length,
  ).toBe(2);

  // Verify dropping onto a non-slot instance header row keeps today's rule (does NOT enter Header).
  const noteRow = page.locator('[data-row="note"]');
  const headerRow = page.locator(`[data-row="${instHeader.id}"]`);
  const noteBox = await boxOf(noteRow);
  const headerBox = await boxOf(headerRow);

  await page.mouse.move(noteBox.x + noteBox.width / 2, noteBox.y + noteBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(headerBox.x + headerBox.width / 2, headerBox.y + headerBox.height / 2, {
    steps: 6,
  });

  await page.mouse.up();

  const afterHeaderDrop = activePage(await saved(page)).layers;
  expect(afterHeaderDrop.find((layer) => layer.id === id("note"))?.parent).not.toBe(instHeader.id);

  // Right-click Body in main component -> "Stop using as slot" rescues filled layers instead of dropping them.
  await page.locator('[data-row="body"]').click({ button: "right" });
  await expect(menuItem(page, "Stop using as slot")).toBeVisible();
  await pick(page, "Stop using as slot");

  const afterStop = activePage(await saved(page)).layers;
  const rescuedChip = afterStop.find((layer) => layer.id === id("chip"));
  expect(rescuedChip).toBeDefined();
  expect(rescuedChip?.parent).toBeNull();
});

const componentWriteSchema = Schema.decodeUnknownSync(
  Schema.Struct({
    componentId: Schema.NonEmptyString,
    nodeId: Schema.NonEmptyString,
    slots: Schema.Array(
      Schema.Struct({
        name: Schema.NonEmptyString,
        nodeId: Schema.NonEmptyString,
        layerName: Schema.String,
      }),
    ),
  }),
);

const componentReadSchema = Schema.decodeUnknownSync(
  Schema.Struct({
    jsx: Schema.NonEmptyString,
    slots: Schema.Array(
      Schema.Struct({
        name: Schema.NonEmptyString,
        hasDefaultContent: Schema.Boolean,
      }),
    ),
  }),
);

const jsxResult = Schema.decodeUnknownSync(Schema.Struct({ jsx: Schema.NonEmptyString }));

const guideResult = Schema.decodeUnknownSync(Schema.Struct({ content: Schema.NonEmptyString }));

test("MCP tools round-trip component slots, write_jsx/write_html slot modes, linked JSX, and guides", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "mcp-slots.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        version: 1,
        name: "MCP Slots",
        layers: [
          {
            ...newLayer(id("board"), "Frame", { x: 0, y: 0, width: 420, height: 320 }),
            name: "Board",
            fill: "#f8fafc",
          },
        ],
      }),
    ),
  });

  const { client } = await enable(page, true);

  try {
    // 1. Author a component with both a named slot (`header`, with default text) and default `children` slot.
    const created = componentWriteSchema(
      await invoke(client, "write_jsx_component", {
        name: "Panel",
        jsx: `export default function Panel(props) {
          return (
            <div layer-name="Panel" style={{ width: 280, height: 180, display: "flex", flexDirection: "column", gap: 8, padding: 12, backgroundColor: "#ffffff" }}>
              <div layer-name="HeaderSlot" style={{ width: 256, height: 36, display: "flex", alignItems: "center", backgroundColor: "#f1f5f9" }}>
                {props.header ?? (<p layer-name="DefaultHeader" style={{ fontSize: 14, color: "#0f172a" }}>Default Header</p>)}
              </div>
              <div layer-name="BodySlot" style={{ width: 256, height: 100, display: "flex", flexDirection: "column", gap: 6, backgroundColor: "#f8fafc" }}>
                {props.children}
              </div>
            </div>
          );
        }`,
      }),
    );

    expect(created.slots.map((slot) => slot.name)).toEqual(["header", "children"]);

    // 2. Link the component so get_jsx / export_jsx emit component calls with slot props & children.
    await invoke(client, "set_component_link", {
      nodeId: created.nodeId,
      link: { importPath: "./Panel", exportName: "Panel" },
    });

    // 3. Export component TSX and verify it compiles with tsc AND round-trips back through write_jsx_component!
    const exportedModule = componentReadSchema(
      await invoke(client, "export_jsx_component", { componentId: created.componentId }),
    );

    expect(exportedModule.jsx).toContain('import type { ReactNode } from "react";');
    expect(exportedModule.jsx).toContain("header?: ReactNode;");
    expect(exportedModule.jsx).toContain("children?: ReactNode;");
    expect(exportedModule.jsx).toContain("props.header === undefined ? (");
    expect(exportedModule.jsx).toContain("{props.children}");

    const rawModule = componentReadSchema(
      await invoke(client, "get_jsx_component", { componentId: created.componentId }),
    );

    expect(rawModule.jsx).toContain("header?: ReactNode;");
    expect(rawModule.jsx).toContain("children?: ReactNode;");

    const typecheckErrors = await typecheckModules(
      info.outputPath(),
      new Map([["Panel", exportedModule.jsx]]),
    );

    expect(typecheckErrors).toBe("");

    // Round-trip the exported component TSX back into write_jsx_component.
    const roundTripped = componentWriteSchema(
      await invoke(client, "write_jsx_component", {
        name: "Panel",
        componentId: created.componentId,
        jsx: exportedModule.jsx,
      }),
    );

    expect(roundTripped.slots.map((slot) => slot.name)).toEqual(["header", "children"]);

    // 4. Instantiate Panel inside Board with both named slot prop (`header`) and JSX `children`.
    await invoke(client, "write_jsx", {
      targetNodeId: "board",
      mode: "insert-children",
      jsx: `<Panel header={<p style={{ fontSize: 15, color: "#1d4ed8" }}>Custom Header</p>}>
        <div style={{ width: 120, height: 32, backgroundColor: "#22c55e" }} />
      </Panel>`,
    });

    const boardLayers = activePage(await saved(page)).layers;
    const panelInst = boardLayers.find((layer) => layer.instanceOf === created.componentId);

    if (panelInst === undefined) throw new Error("Expected Panel instance");

    // 5. Read back linked JSX on Board: should emit <Panel header={...}>...</Panel>.
    const boardJsx = jsxResult(await invoke(client, "get_jsx", { nodeId: "board" }));
    expect(boardJsx.jsx).toContain('import { Panel } from "./Panel";');
    expect(boardJsx.jsx).toContain("<Panel header={");
    expect(boardJsx.jsx).toContain("Custom Header");
    expect(boardJsx.jsx).toContain("</Panel>");

    // 6. Use write_jsx with slot + mode: "insert-children" and mode: "replace" on the instance.
    await invoke(client, "write_jsx", {
      targetNodeId: panelInst.id,
      slot: "children",
      mode: "insert-children",
      jsx: '<p style={{ fontSize: 13, color: "#0f172a" }}>Second item</p>',
    });

    const bodySlotFrame = activePage(await saved(page)).layers.find(
      (layer) => layer.parent === panelInst.id && layer.contentSlot === "children",
    );

    if (bodySlotFrame === undefined) throw new Error("Expected children slot frame");
    expect(
      activePage(await saved(page)).layers.filter((layer) => layer.parent === bodySlotFrame.id)
        .length,
    ).toBe(2);

    await invoke(client, "write_jsx", {
      targetNodeId: panelInst.id,
      slot: "header",
      mode: "replace",
      jsx: '<p style={{ fontSize: 16, color: "#9333ea" }}>Replaced Header</p>',
    });

    const headerSlotFrame = activePage(await saved(page)).layers.find(
      (layer) => layer.parent === panelInst.id && layer.contentSlot === "header",
    );

    if (headerSlotFrame === undefined) throw new Error("Expected header slot frame");

    const headerChildren = activePage(await saved(page)).layers.filter(
      (layer) => layer.parent === headerSlotFrame.id,
    );

    expect(headerChildren.length).toBe(1);
    expect(headerChildren[0]?.text).toBe("Replaced Header");

    // Also test write_html with slot + mode: "replace".
    await invoke(client, "write_html", {
      targetNodeId: panelInst.id,
      slot: "children",
      mode: "replace",
      html: '<p style="font-size:14px;color:#0f172a">HTML Replaced Body</p>',
    });

    const bodyChildrenAfterHtml = activePage(await saved(page)).layers.filter(
      (layer) => layer.parent === bodySlotFrame.id,
    );

    expect(bodyChildrenAfterHtml.length).toBe(1);
    expect(bodyChildrenAfterHtml[0]?.text).toBe("HTML Replaced Body");

    // 7. Verify get_guide covers component slots across components/* guides.
    const guides = await Promise.all(
      (
        [
          "components/using",
          "components/creating",
          "components/extracting",
          "components/breaking-changes",
        ] as const
      ).map((topic) => invoke(client, "get_guide", { topic })),
    );

    for (const rawGuide of guides) {
      const guide = guideResult(rawGuide);
      expect(guide.content.toLowerCase()).toContain("slot");
    }
  } finally {
    await client.close();
  }
});
