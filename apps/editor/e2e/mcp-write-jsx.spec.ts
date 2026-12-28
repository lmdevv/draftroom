import {
  ComponentId,
  ComponentPropId,
  defaultShaderFill,
  isShaderFill,
  LayerId,
  newLayer,
  PageId,
  ThemeTokenId,
  VariantId,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { expect, test } from "@playwright/test";
import { Schema } from "effect";
import {
  button,
  enable,
  inOrder,
  invoke,
  openDesign,
  savedDesign,
  savedText,
} from "./mcp-client.ts";

function id(value: string) {
  return LayerId.make(value);
}

const board: Layer = {
  ...newLayer(id("board"), "Frame", { x: 0, y: 0, width: 320, height: 220 }),
  name: "Board",
  fill: "#f8fafc",
};

function slot(name: string, x: number): Layer {
  return {
    ...newLayer(
      id(name.toLowerCase().replace(" ", "-")),
      "Frame",
      { x, y: 10, width: 40, height: 40 },
      board.id,
    ),
    name: name.slice(0, -2),
  };
}

const badge: Layer = {
  ...newLayer(id("badge"), "Frame", { x: 700, y: 0, width: 140, height: 40 }),
  name: "Badge",
  componentId: ComponentId.make("badge"),
  componentProps: [
    { kind: "variant", id: ComponentPropId.make("tone"), name: "tone", defaultValue: "Light" },
    { kind: "text", id: ComponentPropId.make("label"), name: "label", slot: id("badge-label") },
    { kind: "boolean", id: ComponentPropId.make("dot"), name: "Show dot", slot: id("badge-dot") },
  ],
};

const badgeLabel: Layer = {
  ...newLayer(id("badge-label"), "Text", { x: 20, y: 8, width: 100, height: 20 }, badge.id),
  name: "Label",
  text: "Ready",
};

const badgeDot: Layer = {
  ...newLayer(id("badge-dot"), "Ellipse", { x: 4, y: 12, width: 10, height: 10 }, badge.id),
  name: "Dot",
};

const dark: Layer = {
  ...newLayer(id("dark"), "Frame", { x: 700, y: 80, width: 140, height: 40 }),
  name: "Badge dark",
  variantOf: ComponentId.make("badge"),
  variantId: VariantId.make("dark"),
  variantProps: { [ComponentPropId.make("tone")]: "Dark" },
  fill: "#111111",
};

const darkLabel: Layer = {
  ...badgeLabel,
  id: id("dark-label"),
  parent: dark.id,
  slotId: badgeLabel.id,
};

const darkDot: Layer = { ...badgeDot, id: id("dark-dot"), parent: dark.id, slotId: badgeDot.id };

const linked: Layer = {
  ...newLayer(id("pill"), "Frame", { x: 700, y: 160, width: 90, height: 30 }),
  name: "Pill",
  componentId: ComponentId.make("pill"),
  componentLink: { importPath: "@/ui/pill", exportName: "Pill" },
};

const curve: Layer = {
  ...newLayer(id("curve"), "Path", { x: 700, y: 300, width: 40, height: 40 }),
  name: "Curve",
  path: {
    width: 40,
    height: 40,
    closed: false,
    nodes: [
      { x: 0, y: 0 },
      { x: 40, y: 40 },
    ],
  },
};

const shader: Layer = {
  ...newLayer(id("glow"), "Frame", { x: 700, y: 220, width: 60, height: 60 }),
  name: "Glow",
  fill: defaultShaderFill("mesh-gradient"),
};

const fixture: DesignFile = {
  version: 2,
  name: "Labels",
  activePageId: PageId.make("main"),
  pages: [
    {
      id: PageId.make("main"),
      name: "Main",
      layers: [
        board,
        slot("Body 1", 10),
        slot("Body 2", 60),
        slot("Footer 1", 110),
        badge,
        badgeLabel,
        badgeDot,
        dark,
        darkLabel,
        darkDot,
        linked,
        shader,
        curve,
      ],
    },
  ],
};

const written = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.NonEmptyArray(Schema.Struct({ id: Schema.String, name: Schema.String })),
    note: Schema.optionalKey(Schema.String),
  }),
);

const jsxOutput = Schema.decodeUnknownSync(Schema.Struct({ jsx: Schema.NonEmptyString }));

test("write_jsx keeps components inside inline tags and applies every property it accepts", async ({
  page,
}) => {
  await openDesign(page, fixture);
  const { client } = await enable(page, true);
  const originals = new Set(fixture.pages.flatMap(({ layers }) => layers.map((layer) => layer.id)));

  /** Write one branch, read what was saved, and take it back with a single undo. */
  async function write(jsx: string) {
    const before = await savedText(page);

    const reply = written(
      await invoke(client, "write_jsx", { targetNodeId: "board", mode: "insert-children", jsx }),
    );

    const design = await savedDesign(page);

    const added = design.pages
      .flatMap(({ layers }) => layers)
      .filter((layer) => !originals.has(layer.id));

    await button(page, "Undo").click();
    await expect.poll(() => savedText(page)).toBe(before);

    return {
      note: reply.note,
      instance: added.find((layer) => layer.instanceOf === "badge" && layer.parent !== null),
      label: added.find((layer) => layer.name === "Label"),
      dot: added.find((layer) => layer.name === "Dot"),
      added,
    };
  }

  try {
    await page.keyboard.press("Escape");

    await test.step("inside a span", async () => {
      await inOrder(["span", "strong", "a"], async (tag) => {
        const { label } = await write(`<div><${tag}><Badge label="Kept" /></${tag}></div>`);
        expect(label, tag).toMatchObject({ text: "Kept" });
      });

      const { added } = await write(
        '<div><span>Before <Badge label="Kept" /> after</span><p>Plain <b>bold</b></p></div>',
      );

      expect(added.map((layer) => layer.text).filter((text) => text !== "")).toEqual(
        expect.arrayContaining(["Kept", "Plain bold"]),
      );
    });

    await test.step("a property name with a space", async () => {
      expect((await write("<Badge />")).dot).toMatchObject({ hidden: false });
      expect((await write("<Badge showDot={false} />")).dot).toMatchObject({ hidden: true });

      expect((await write('<Badge tone="Dark" {...{"Show dot": false}} />')).dot).toMatchObject({
        hidden: true,
      });
    });

    await test.step("named entities", async () => {
      const { label } = await write('<Badge label="&copy; caf&eacute; &#169; &amp;lt;" />');
      expect(label).toMatchObject({ text: "© café © &lt;" });
      const { added } = await write("<p>&hellip;&nbsp;&rarr; A&amp;B</p>");
      expect(added[0]).toMatchObject({ text: "…\u00a0→ A&B" });
    });

    await test.step("own styles", async () => {
      const { instance, note } = await write(
        "<Badge style={{ width: 300, height: 90, opacity: 0.5 }} />",
      );

      expect(instance).toMatchObject({ opacity: 0.5, width: 300, height: 90 });
      expect(instance?.overrides?.[badge.id]).toMatchObject({
        opacity: 0.5,
        width: 300,
        height: 90,
      });
      expect(note).toBeUndefined();

      const skipped = await write(
        '<Badge style={{ backgroundColor: "#ff0000", opacity: "0.5" }} />',
      );

      expect(skipped.instance).toMatchObject({ opacity: 0.5, width: 140, height: 40 });
      expect(skipped.note).toContain("Not applied to the instance of Badge: background-color.");
    });
  } finally {
    await client.close();
  }
});

test("write_jsx refuses a slot name that several layers share", async ({ page }) => {
  await openDesign(page, fixture);
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const before = await savedText(page);
    const args = { targetNodeId: "board", mode: "insert-children", jsx: "<div />" };

    const shared = await client.callTool({
      name: "write_jsx",
      arguments: { ...args, slot: "Body" },
    });

    expect(shared.isError).toBe(true);
    expect(shared.structuredContent).toMatchObject({
      code: "InvalidEdit",
      reason: expect.stringMatching(/named Body.*body-1.*body-2/),
    });
    expect(await savedText(page)).toBe(before);

    expect(await invoke(client, "write_jsx", { ...args, slot: "body-2" })).toMatchObject({
      nodes: [{ parent: "body-2" }],
    });
    expect(await invoke(client, "write_jsx", { ...args, slot: "Footer" })).toMatchObject({
      nodes: [{ parent: "footer-1" }],
    });
  } finally {
    await client.close();
  }
});

test("write_jsx answers very deep markup with an error and keeps serving", async ({ page }) => {
  await openDesign(page, fixture);
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const deep = "<div>".repeat(20_000) + "x" + "</div>".repeat(20_000);

    const target = { targetNodeId: "board", mode: "insert-children" };

    const calls = [
      { name: "write_jsx", arguments: { ...target, jsx: deep } },
      { name: "write_html", arguments: { ...target, html: deep, format: "jsx" } },
      { name: "write_jsx_component", arguments: { name: "Deep", jsx: deep } },
    ];

    await inOrder(calls, async (call) => {
      const reply = await client.callTool(call);
      expect(reply.isError, call.name).toBe(true);
      expect(reply.structuredContent, call.name).toMatchObject({ code: "InvalidJSX" });
    });

    await invoke(client, "write_jsx", {
      targetNodeId: "board",
      mode: "insert-children",
      jsx: "<div />",
    });
  } finally {
    await client.close();
  }
});

test("exported JSX goes back into write_jsx exactly where the guide says so", async ({ page }) => {
  await openDesign(page, fixture);
  const { client } = await enable(page, true);

  async function isRefused(tool: string, args: Readonly<Record<string, string | boolean>>) {
    const { jsx } = jsxOutput(await invoke(client, tool, args));

    const reply = await client.callTool({
      name: "write_jsx",
      arguments: { targetNodeId: "board", mode: "insert-children", jsx },
    });

    return reply.isError;
  }

  try {
    await page.keyboard.press("Escape");

    expect(await invoke(client, "get_guide", { topic: "components/extracting" })).toMatchObject({
      content: expect.stringContaining("`write_jsx` accepts the output of `export_jsx`"),
    });
    await invoke(client, "write_jsx", {
      targetNodeId: "footer-1",
      mode: "insert-children",
      jsx: "<Pill />",
    });

    const copies = ["badge", "glow", "curve", "footer-1"].flatMap((nodeId) =>
      ["inline", "tailwind"].map((styles) => ({ nodeId, styles })),
    );

    await inOrder(copies, async (copy) => {
      expect(await isRefused("export_jsx", copy), JSON.stringify(copy)).toBe(false);
    });
    const saved = (await savedDesign(page)).pages[0].layers;
    const kinds = saved.map((layer) => layer.kind);
    // The original, and one from each style.
    expect(kinds.filter((kind) => kind === "Path")).toHaveLength(3);

    expect(await isRefused("get_jsx", { nodeId: "badge" })).toBe(false);
    expect(await isRefused("get_jsx", { nodeId: "badge", styles: "tailwind" })).toBe(false);
    expect(await isRefused("get_jsx", { nodeId: "glow" })).toBe(false);

    // A written shader keeps its settings instead of becoming a picture.
    const { layers } = (await savedDesign(page)).pages[0];

    const shaders = layers.flatMap(({ fill }) => (isShaderFill(fill) ? [fill] : []));
    expect(shaders).toHaveLength(4);
    expect(new Set(shaders.map((fill) => JSON.stringify(fill))).size).toBe(1);

    const refused = [
      { nodeId: "glow", liveShaders: true },
      { nodeId: "curve" },
      { nodeId: "footer-1" },
    ];

    await inOrder(refused, async (args) => {
      expect(await isRefused("get_jsx", args), JSON.stringify(args)).toBe(true);
    });
    expect(await isRefused("export_jsx", { nodeId: "glow", liveShaders: true })).toBe(true);
    expect(await isRefused("get_jsx_component", { nodeId: "badge" })).toBe(true);
  } finally {
    await client.close();
  }
});

test("written markup keeps the values and the tokens of the layer it came from", async ({
  page,
}) => {
  const soft = ThemeTokenId.make("soft");
  const near = ThemeTokenId.make("near");

  const card: Layer = {
    ...newLayer(id("card"), "Frame", { x: 400, y: 0, width: 120, height: 80 }),
    name: "Card",
    fill: "#ddeeff",
    radius: 14,
    layout: { direction: "row", align: "start", justify: "start", gap: 6, padding: 6 },
    tokenBindings: { radius: soft, gap: near, padding: near },
  };

  const child: Layer = {
    ...newLayer(id("child"), "Rectangle", { x: 6, y: 6, width: 20, height: 20 }),
    parent: card.id,
  };

  await openDesign(page, {
    version: 2,
    name: "Tokens",
    activePageId: PageId.make("main"),
    themeTokens: [
      { id: soft, name: "Soft", kind: "radius", value: 14 },
      { id: near, name: "Near", kind: "spacing", value: 6 },
    ],
    pages: [{ id: PageId.make("main"), name: "Main", layers: [board, card, child] }],
  });
  const { client } = await enable(page, true);

  try {
    const sources = [
      { tool: "export_jsx", styles: "inline" },
      { tool: "export_jsx", styles: "tailwind" },
      { tool: "get_jsx", styles: "inline" },
    ];

    await inOrder(sources, async ({ tool, styles }) => {
      const { jsx } = jsxOutput(await invoke(client, tool, { nodeId: "card", styles }));
      await invoke(client, "write_jsx", { targetNodeId: "board", mode: "insert-children", jsx });
      const { layers } = (await savedDesign(page)).pages[0];
      const copy = layers.findLast((layer) => layer.parent === "board");

      expect(copy, tool + " " + styles).toMatchObject({
        radius: 14,
        layout: { gap: 6, padding: 6 },
      });
      // `get_jsx` names no tokens.
      expect(copy?.tokenBindings).toEqual(tool === "get_jsx" ? undefined : card.tokenBindings);
    });
  } finally {
    await client.close();
  }
});
