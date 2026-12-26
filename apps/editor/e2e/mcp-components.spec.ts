import { expect, test, type Page } from "@playwright/test";
import { Effect, Schema } from "effect";
import {
  ColorTokenId,
  LayerId,
  NumberVariableId,
  PageId,
  TypographyTokenId,
  changeComponent,
  fromSheet,
  newLayer,
  typeStyleOf,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { transformWithOxc } from "vite";
import { button, enable, invoke } from "./mcp-client.ts";
import { chooseLayer } from "./menu.ts";

function saved(page: Page) {
  return page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
}

function field(page: Page, name: string) {
  return page.getByLabel(name, { exact: true });
}

const componentWriteSchema = Schema.decodeUnknownSync(
  Schema.Struct({
    componentId: Schema.NonEmptyString,
    nodeId: Schema.NonEmptyString,
    pageId: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
    props: Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        kind: Schema.Literals(["variant", "text", "boolean"]),
      }),
    ),
    nodes: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, name: Schema.String })),
    measured: Schema.Literal(true),
  }),
);

const componentReadSchema = Schema.decodeUnknownSync(
  Schema.Struct({
    componentId: Schema.NonEmptyString,
    nodeId: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
    jsx: Schema.NonEmptyString,
    instanceCount: Schema.Finite,
    props: Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        kind: Schema.Literals(["variant", "text", "boolean"]),
      }),
    ),
  }),
);

const readJsx = Schema.decodeUnknownSync(Schema.Struct({ jsx: Schema.NonEmptyString }));

const changedIds = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, name: Schema.String })),
    measured: Schema.Literal(true),
  }),
);

function buildSearchFixture(): DesignFile {
  const brandColor = ColorTokenId.make("brand-primary");
  const headingType = TypographyTokenId.make("heading-type");
  const spaceMd = NumberVariableId.make("space-md");
  const cardId = LayerId.make("pill-main");
  const titleId = LayerId.make("pill-title");
  const compactId = LayerId.make("pill-compact");
  const headerId = LayerId.make("header-board");
  const headerInstId = LayerId.make("pill-inst-header");
  const screenBoardId = LayerId.make("screen-board");
  const screenInstId = LayerId.make("pill-inst-screen");
  const noteId = LayerId.make("plain-note");
  const screensPageId = PageId.make("screens");

  const pill: Layer = {
    ...newLayer(cardId, "Frame", { x: 0, y: 0, width: 220, height: 64 }),
    name: "Status Pill",
    fill: "#114488",
    fillToken: brandColor,
    radius: 12,
    numberBindings: { radius: spaceMd },
  };

  const baseTitle = newLayer(titleId, "Text", { x: 16, y: 16, width: 160, height: 28 }, cardId);
  const titleStyle = typeStyleOf(baseTitle);

  const title: Layer = {
    ...baseTitle,
    name: "Heading",
    text: "Active",
    fill: "#114488",
    fillToken: brandColor,
    typographyToken: headingType,
  };

  const header: Layer = {
    ...newLayer(headerId, "Frame", { x: 280, y: 0, width: 320, height: 120 }),
    name: "Header",
  };

  const screenBoard: Layer = {
    ...newLayer(screenBoardId, "Frame", { x: 0, y: 0, width: 320, height: 180 }),
    name: "Dashboard",
  };

  const note: Layer = {
    ...newLayer(noteId, "Text", { x: 20, y: 120, width: 180, height: 28 }, screenBoardId),
    name: "Note",
    text: "Summary",
    fill: "#114488",
    fillToken: brandColor,
    typographyToken: headingType,
  };

  const sheet = fromSheet({ version: 1, name: "Search Fixture", layers: [] });
  const firstPage = sheet.pages[0];

  const initial: DesignFile = {
    ...sheet,
    colorTokens: [{ id: brandColor, name: "Brand Primary", value: "#114488" }],
    typographyTokens: [{ id: headingType, name: "Heading Type", value: titleStyle }],
    numberVariables: [{ id: spaceMd, name: "Space Medium", value: 12 }],
    pages: [
      { ...firstPage, name: "Library", layers: [pill, title, header] },
      { id: screensPageId, name: "Screens", layers: [screenBoard, note] },
    ],
  };

  return Effect.runSync(
    Effect.gen(function* () {
      let current = yield* changeComponent(initial, { kind: "promote", id: cardId });

      current = yield* changeComponent(current, {
        kind: "variant",
        id: compactId,
        source: cardId,
        axis: "Size",
        defaultValue: "Regular",
        option: "Compact",
      });
      current = yield* changeComponent(current, {
        kind: "instantiate",
        id: headerInstId,
        source: cardId,
        parent: headerId,
        x: 20,
        y: 20,
      });

      const onScreens: DesignFile = { ...current, activePageId: screensPageId };

      const withScreenInst = yield* changeComponent(onScreens, {
        kind: "instantiate",
        id: screenInstId,
        source: cardId,
        parent: screenBoardId,
        x: 24,
        y: 24,
      });

      return { ...withScreenInst, activePageId: firstPage.id };
    }),
  );
}

test("find_nodes searches across pages by component, role and token bindings with branch scope overriding pageId, and read-only blocks edits", async ({
  page,
}) => {
  const fixture = buildSearchFixture();
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "component-search.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(button(page, "Status Pill")).toBeVisible();

  const { client } = await enable(page, false);

  try {
    await page.keyboard.press("Escape");

    const allComponentNodes = await invoke(client, "find_nodes", {
      componentName: "status*",
    });

    expect(allComponentNodes).toMatchObject({
      total: 4,
      nodes: [
        { id: "pill-main", componentRole: "component", componentName: "Status Pill" },
        { id: "pill-compact", componentRole: "variant", componentName: "Status Pill" },
        { id: "pill-inst-header", componentRole: "instance", componentName: "Status Pill" },
        { id: "pill-inst-screen", componentRole: "instance", componentName: "Status Pill" },
      ],
    });

    const byId = await invoke(client, "find_nodes", { componentId: "pill-main", role: "instance" });
    expect(byId).toMatchObject({
      total: 2,
      nodes: [{ id: "pill-inst-header" }, { id: "pill-inst-screen" }],
    });

    const screensOnly = await invoke(client, "find_nodes", {
      pageId: "screens",
      componentName: "Status Pill",
    });

    expect(screensOnly).toMatchObject({
      total: 1,
      nodes: [{ id: "pill-inst-screen", pageId: "screens" }],
    });

    // Branch nodeId overrides pageId even across pages.
    const branchScope = await invoke(client, "find_nodes", {
      pageId: "screens",
      nodeId: "header-board",
      componentName: "status*",
    });

    expect(branchScope).toMatchObject({
      total: 1,
      nodes: [{ id: "pill-inst-header", pageId: "canvas" }],
    });

    const byColorToken = await invoke(client, "find_nodes", {
      tokenId: "brand-primary",
      pageId: "screens",
    });

    expect(byColorToken).toMatchObject({
      nodes: expect.arrayContaining([
        expect.objectContaining({ id: "plain-note" }),
        expect.objectContaining({ id: "pill-inst-screen" }),
      ]),
    });

    const byTypeToken = await invoke(client, "find_nodes", { tokenName: "heading*" });
    expect(byTypeToken).toMatchObject({
      nodes: expect.arrayContaining([
        expect.objectContaining({ id: "pill-title" }),
        expect.objectContaining({ id: "plain-note" }),
      ]),
    });

    const byNumberVar = await invoke(client, "find_nodes", {
      tokenName: "*medium",
      role: "component",
    });

    expect(byNumberVar).toMatchObject({
      total: 1,
      nodes: [
        {
          id: "pill-main",
          matched: [
            {
              tokenProperty: "radius",
              tokenKind: "number",
              tokenId: "space-md",
              tokenName: "Space Medium",
            },
          ],
        },
      ],
    });

    // Read-only connection rejects every component edit tool.
    await Promise.all(
      [
        {
          name: "write_jsx_component",
          arguments: { name: "Blocked", jsx: "<div style={{width:80,height:40}} />" },
        },
        {
          name: "update_props",
          arguments: { updates: [{ nodeId: "pill-inst-header", props: { Size: "Compact" } }] },
        },
        {
          name: "reset_overrides",
          arguments: { nodeIds: ["pill-inst-header"] },
        },
        {
          name: "set_component_link",
          arguments: {
            nodeId: "pill-main",
            link: { importPath: "@acme/ui/pill", exportName: "StatusPill" },
          },
        },
      ].map(async (call) => {
        const reply = await client.callTool(call);
        expect(reply.isError).toBe(true);
      }),
    );
  } finally {
    await client.close();
  }
});

const metricCardJsx = `<div layer-name="Metric Card" style={{
  display: "flex", alignItems: "center", width: 240, height: 72,
  padding: 16, gap: 12, backgroundColor: "#fff4d6", borderRadius: 12
}}>
  <div layer-name="Dot" style={{ width: 16, height: 16, borderRadius: "50%", backgroundColor: "#1f7a4c" }} />
  <p layer-name="Heading" style={{ flex: 1, height: 28, fontSize: 20, fontWeight: 700, color: "#173347" }}>Revenue</p>
</div>`;

const metricCardUpdatedJsx = `<div layer-name="Metric Card" style={{
  display: "flex", alignItems: "center", width: 240, height: 72,
  padding: 16, gap: 12, backgroundColor: "#e6f4ea", borderRadius: 12
}}>
  <div layer-name="Dot" style={{ width: 16, height: 16, borderRadius: "50%", backgroundColor: "#1f7a4c" }} />
  <p layer-name="Heading" style={{ flex: 1, height: 28, fontSize: 20, fontWeight: 700, color: "#173347" }}>Throughput</p>
</div>`;

test("round-trips component modules with write_jsx_component, get_jsx_component, update_props, reset_overrides and undo", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const created = componentWriteSchema(
      await invoke(client, "write_jsx_component", {
        name: "Metric Card",
        jsx: metricCardJsx,
        props: [
          { kind: "text", name: "Title", slotName: "Heading" },
          { kind: "boolean", name: "ShowBadge", slotName: "Dot" },
        ],
      }),
    );

    expect(created.props).toHaveLength(2);
    const headingNode = created.nodes.find((node) => node.name === "Heading");

    if (headingNode === undefined) throw new Error("Missing Heading slot");

    // Add a Compact variant on the created component via the inspector so update_props exercises variants too.
    await chooseLayer(page, button(page, "Metric Card"), "Components");
    await page.getByText("Add variant", { exact: true }).click();
    await field(page, "Variant axis").fill("Size");
    await field(page, "Default option").fill("Regular");
    await field(page, "New option").fill("Compact");
    await button(page, "Create variant").click();
    await field(page, "width").fill("168");
    await field(page, "width").blur();

    // Instantiate two sibling instances inside a dedicated artboard via MCP write_html clone.
    const board = changedIds(
      await invoke(client, "create_artboard", {
        name: "Showcase",
        styles: { width: 520, height: 220, backgroundColor: "#f7f8fa" },
      }),
    ).nodes[0];

    if (board === undefined) throw new Error("Missing Showcase artboard");

    const cloneTag = '<x-paper-clone node-id="' + created.nodeId + '"></x-paper-clone>';

    const instA = changedIds(
      await invoke(client, "write_html", {
        targetNodeId: board.id,
        mode: "insert-children",
        html: cloneTag,
      }),
    ).nodes[0];

    const instB = changedIds(
      await invoke(client, "write_html", {
        targetNodeId: board.id,
        mode: "insert-children",
        html: cloneTag,
      }),
    ).nodes[0];

    if (instA === undefined || instB === undefined) throw new Error("Missing instances");

    await invoke(client, "update_styles", {
      updates: [
        { nodeIds: [instA.id], styles: { left: 16, top: 20 } },
        { nodeIds: [instB.id], styles: { left: 16, top: 120 } },
      ],
    });

    const readModule = componentReadSchema(
      await invoke(client, "get_jsx_component", { nodeId: instA.id }),
    );

    expect(readModule.componentId).toBe(created.componentId);
    expect(readModule.instanceCount).toBe(2);
    expect(readModule.jsx).toContain('"Size"?: "Regular" | "Compact"');
    expect(readModule.jsx).toContain('"Title"?: string');
    expect(readModule.jsx).toContain('"ShowBadge"?: boolean');

    const compiled = await transformWithOxc(readModule.jsx, "MetricCard.tsx", {
      jsx: { runtime: "automatic" },
    });

    expect(compiled.code).toContain("DraftroomLayer");

    // Update props on instA only; instB must remain untouched.
    await invoke(client, "update_props", {
      updates: [
        {
          nodeId: instA.id,
          props: { Size: "Compact", Title: "Latency", ShowBadge: false },
        },
      ],
    });

    const firstEl = page.locator('[data-id="' + instA.id + '"]');
    const secondEl = page.locator('[data-id="' + instB.id + '"]');
    await expect(firstEl).toHaveCSS("width", "168px");
    await expect(firstEl.locator(".copy")).toHaveText("Latency");
    await expect(firstEl.locator('[data-name="Dot"]')).toHaveCount(0);
    await expect(secondEl).toHaveCSS("width", "240px");
    await expect(secondEl.locator(".copy")).toHaveText("Revenue");
    await expect(secondEl.locator('[data-name="Dot"]')).toHaveCount(1);

    // Update the main component via write_jsx_component and verify propagation in one undo step.
    const beforeMainUpdate = await saved(page);

    await invoke(client, "write_jsx_component", {
      componentId: created.componentId,
      name: "Metric Card",
      jsx: metricCardUpdatedJsx,
    });

    await expect(secondEl).toHaveCSS("background-color", "rgb(230, 244, 234)");
    await expect(secondEl.locator(".copy")).toHaveText("Throughput");
    // Explicit override on instA survives main component update.
    await expect(firstEl.locator(".copy")).toHaveText("Latency");

    await button(page, "Undo").click();
    await expect.poll(() => saved(page)).toBe(beforeMainUpdate);
    await expect(secondEl.locator(".copy")).toHaveText("Revenue");
    await button(page, "Redo").click();
    await expect(secondEl.locator(".copy")).toHaveText("Throughput");

    // Reset only the Heading slot on instA; it reverts to the Compact variant's default while ShowBadge & Compact remain.
    await invoke(client, "reset_overrides", {
      nodeIds: [instA.id],
      slots: [headingNode.id],
    });
    await expect(firstEl.locator(".copy")).toHaveText("Revenue");
    await expect(firstEl.locator('[data-name="Dot"]')).toHaveCount(0);
    await expect(firstEl).toHaveCSS("width", "168px");
    await expect(secondEl.locator('[data-name="Dot"]')).toHaveCount(1);

    // Full override reset on instA returns it to the updated main component and single-step undo restores overrides.
    const beforeFullReset = await saved(page);
    await invoke(client, "reset_overrides", { nodeIds: [instA.id] });
    await expect(firstEl).toHaveCSS("width", "240px");
    await expect(firstEl).toHaveCSS("background-color", "rgb(230, 244, 234)");
    await expect(firstEl.locator(".copy")).toHaveText("Throughput");
    await expect(firstEl.locator('[data-name="Dot"]')).toHaveCount(1);
    await button(page, "Undo").click();
    await expect.poll(() => saved(page)).toBe(beforeFullReset);
    await expect(firstEl).toHaveCSS("width", "168px");
    await expect(firstEl.locator('[data-name="Dot"]')).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("set_component_link emits linked imports and props in get_jsx and clearing reverts markup without changing canvas appearance", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const pill = componentWriteSchema(
      await invoke(client, "write_jsx_component", {
        name: "Alert Pill",
        jsx: `<div layer-name="Alert Pill" style={{
          display: "flex", alignItems: "center", width: 200, height: 48,
          padding: 12, gap: 8, backgroundColor: "#143547", borderRadius: 24
        }}>
          <div layer-name="Icon" style={{ width: 12, height: 12, borderRadius: "50%", backgroundColor: "#ff9944" }} />
          <p layer-name="Text" style={{ flex: 1, height: 22, fontSize: 16, fontWeight: 600, color: "#ffffff" }}>Notice</p>
        </div>`,
        props: [
          { kind: "text", name: "label", slotName: "Text" },
          { kind: "boolean", name: "showIcon", slotName: "Icon" },
        ],
      }),
    );

    const banner = changedIds(
      await invoke(client, "create_artboard", {
        name: "Banner",
        styles: { width: 460, height: 140, backgroundColor: "#f0f4f8" },
      }),
    ).nodes[0];

    if (banner === undefined) throw new Error("Missing Banner artboard");

    const clone = '<x-paper-clone node-id="' + pill.nodeId + '"></x-paper-clone>';

    const inst1 = changedIds(
      await invoke(client, "write_html", {
        targetNodeId: banner.id,
        mode: "insert-children",
        html: clone,
      }),
    ).nodes[0];

    const inst2 = changedIds(
      await invoke(client, "write_html", {
        targetNodeId: banner.id,
        mode: "insert-children",
        html: clone,
      }),
    ).nodes[0];

    if (inst1 === undefined || inst2 === undefined) throw new Error("Missing pill instances");

    await invoke(client, "update_styles", {
      updates: [
        { nodeIds: [inst1.id], styles: { left: 20, top: 20 } },
        { nodeIds: [inst2.id], styles: { left: 240, top: 20 } },
      ],
    });
    await invoke(client, "update_props", {
      updates: [{ nodeId: inst1.id, props: { label: "Saved", showIcon: false } }],
    });

    // Clear selection/hover and capture live Banner appearance before linking.
    await page.locator(".stage").click({ position: { x: 10, y: 10 } });
    await page.mouse.move(4, 4);
    await page.evaluate(() => document.fonts.ready);
    const bannerEl = page.locator('[data-id="' + banner.id + '"]');
    const beforeCanvas = await bannerEl.screenshot({ path: info.outputPath("banner-before.png") });

    const unlinkedJsx = readJsx(await invoke(client, "get_jsx", { nodeId: banner.id })).jsx;
    expect(unlinkedJsx).not.toContain("import ");
    expect(unlinkedJsx).not.toContain("<AlertPill");
    expect(unlinkedJsx).toContain("Saved");

    // Link component with a named export.
    await invoke(client, "set_component_link", {
      nodeId: pill.nodeId,
      link: { importPath: "@acme/ui/alert-pill", exportName: "AlertPill" },
    });

    const linkedJsx = readJsx(await invoke(client, "get_jsx", { nodeId: banner.id })).jsx;
    expect(linkedJsx).toContain('import { AlertPill } from "@acme/ui/alert-pill";');
    expect(linkedJsx.match(/import \{ AlertPill \}/g)).toHaveLength(1);
    expect(linkedJsx).toContain('<AlertPill label={"Saved"} showIcon={false} />');
    expect(linkedJsx).toContain('<AlertPill label={"Notice"} showIcon={true} />');

    const compiledLinked = await transformWithOxc(linkedJsx, "Banner.tsx", {
      jsx: { runtime: "automatic" },
    });

    expect(compiledLinked.code).toContain("@acme/ui/alert-pill");
    expect(compiledLinked.code).toContain("AlertPill");

    // Switch to default export.
    await invoke(client, "set_component_link", {
      nodeId: pill.nodeId,
      link: { importPath: "@/components/AlertPill", exportName: "AlertPill", isDefault: true },
    });

    const defaultLinkedJsx = readJsx(await invoke(client, "get_jsx", { nodeId: banner.id })).jsx;
    expect(defaultLinkedJsx).toContain('import AlertPill from "@/components/AlertPill";');

    // Clear link: JSX reverts to inline markup while canvas appearance stays identical.
    await invoke(client, "set_component_link", {
      nodeId: pill.nodeId,
      link: null,
    });

    const revertedJsx = readJsx(await invoke(client, "get_jsx", { nodeId: banner.id })).jsx;
    expect(revertedJsx).toBe(unlinkedJsx);

    const afterCanvas = await bannerEl.screenshot({ path: info.outputPath("banner-after.png") });
    expect(afterCanvas.equals(beforeCanvas)).toBe(true);

    // Undo restores the link in one step.
    await button(page, "Undo").click();
    const restoredJsx = readJsx(await invoke(client, "get_jsx", { nodeId: banner.id })).jsx;
    expect(restoredJsx).toContain('import AlertPill from "@/components/AlertPill";');
  } finally {
    await client.close();
  }
});
