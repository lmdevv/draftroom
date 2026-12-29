import { LayerId, newLayer, PageId, type DesignFile, type Layer } from "@draftroom/core";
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

const photo: Layer = {
  ...newLayer(id("photo"), "Rectangle", { x: 16, y: 148, width: 80, height: 56 }, board.id),
  name: "Photo",
};

const row: Layer = {
  ...newLayer(id("row"), "Frame", { x: 0, y: 300, width: 300, height: 60 }),
  name: "Row",
  layout: { direction: "row", gap: 8, padding: 0, align: "start", justify: "start" },
};

const fixed: Layer = {
  ...newLayer(id("fixed"), "Rectangle", { x: 0, y: 0, width: 92, height: 40 }, row.id),
  name: "Fixed",
};

// The saved width is stale on purpose: the stack shows it at 300 - 92 - 8 = 200.
const flexible: Layer = {
  ...newLayer(id("flexible"), "Rectangle", { x: 0, y: 0, width: 10, height: 40 }, row.id),
  name: "Flexible",
  widthSizing: { mode: "fill", min: null, max: null },
};

const shelf: Layer = {
  ...newLayer(id("shelf"), "Frame", { x: 0, y: 0, width: 200, height: 200 }),
  name: "Shelf",
  fill: "#ddeeff",
};

const fixture: DesignFile = {
  version: 2,
  name: "Atlas",
  activePageId: PageId.make("one"),
  pages: [
    { id: PageId.make("one"), name: "One", layers: [board, photo, row, fixed, flexible] },
    { id: PageId.make("two"), name: "Two", layers: [shelf] },
  ],
};

const duplicated = Schema.decodeUnknownSync(
  Schema.Struct({
    duplicates: Schema.Array(Schema.Struct({ sourceId: Schema.String, nodeId: Schema.String })),
  }),
);

const basicInfo = Schema.decodeUnknownSync(
  Schema.Struct({
    pages: Schema.Array(Schema.Struct({ id: Schema.String, rootNodeId: Schema.String })),
  }),
);

function layersOn(design: DesignFile, page: string) {
  return design.pages.find((item) => item.id === page)?.layers ?? [];
}

test("copies land on the page of their target in one undo step", async ({ page }) => {
  await openDesign(page, fixture);
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const before = await savedText(page);

    const info = basicInfo(await invoke(client, "get_basic_info"));
    const root = info.pages.find((item) => item.id === "two")?.rootNodeId;

    if (root === undefined) throw new Error("Missing the root of page two");

    const cases = [
      { sources: ["photo"], parentId: "shelf", parent: "shelf", pages: ["two"] },
      { sources: ["board"], parentId: root, parent: null, pages: ["two"] },
      { sources: ["board", "shelf"], parentId: null, parent: null, pages: ["one", "one"] },
      { sources: ["board", "shelf"], parentId: undefined, parent: null, pages: ["one", "two"] },
    ];

    await inOrder(cases, async ({ sources, parentId, parent, pages }) => {
      const reply = duplicated(
        await invoke(client, "duplicate_nodes", {
          nodeIds: sources,
          ...(parentId !== undefined && { parentId }),
        }),
      );

      expect(reply.duplicates.map(({ sourceId }) => sourceId)).toEqual(sources);
      const design = await savedDesign(page);

      for (const [index, { nodeId, sourceId }] of reply.duplicates.entries()) {
        const owner = pages[index] ?? "";
        const copy = layersOn(design, owner).find((layer) => layer.id === nodeId);
        const source = [board, photo, shelf].find((layer) => layer.id === sourceId);
        expect(copy).toMatchObject({ parent, name: source?.name, width: source?.width });

        // The branch comes along: a copied board still holds a photo.
        const inside = layersOn(design, owner).filter((layer) => layer.parent === nodeId);
        expect(inside.map((layer) => layer.name)).toEqual(sourceId === "board" ? ["Photo"] : []);
      }

      // Nothing else moved, and the sources are still in place.
      for (const { id: pageId, layers } of fixture.pages)
        expect(
          layersOn(design, pageId).filter((layer) => layers.some((item) => item.id === layer.id)),
        ).toHaveLength(layers.length);

      await button(page, "Undo").click();
      await expect.poll(() => savedText(page)).toBe(before);
    });
  } finally {
    await client.close();
  }
});

test("a copy of a layer that fills its stack keeps the size it was shown at elsewhere", async ({
  page,
}) => {
  await openDesign(page, fixture);
  const { client } = await enable(page, true);

  async function copyInto(parentId?: string | null) {
    const reply = duplicated(
      await invoke(client, "duplicate_nodes", {
        nodeIds: ["flexible"],
        ...(parentId !== undefined && { parentId }),
      }),
    );

    const design = await savedDesign(page);
    const copyId = reply.duplicates[0]?.nodeId;

    const copy = design.pages.flatMap(({ layers }) => layers).find((layer) => layer.id === copyId);

    if (copy === undefined) throw new Error("The copy was not saved");
    await button(page, "Undo").click();

    return copy;
  }

  try {
    await page.keyboard.press("Escape");

    await inOrder([null, "board", "shelf"], async (parentId) => {
      const copy = await copyInto(parentId);
      expect(copy.parent).toBe(parentId);
      expect(copy.width).toBeCloseTo(200, 1);
      expect(copy.widthSizing?.mode ?? "fixed").toBe("fixed");
    });

    // Beside its source the copy fills the same stack.
    expect(await copyInto()).toMatchObject({ parent: "row", widthSizing: { mode: "fill" } });
    expect(await copyInto("row")).toMatchObject({ parent: "row", widthSizing: { mode: "fill" } });
  } finally {
    await client.close();
  }
});
