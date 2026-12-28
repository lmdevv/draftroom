import { assert, describe, it } from "vitest";
import { Effect, Schema } from "effect";
import {
  ColorTokenId,
  ComponentId,
  ComponentPropId,
  LayerId,
  NumberVariableId,
  PageId,
  TypographyTokenId,
  changeComponent,
  fromSheet,
  indexBranches,
  newLayer,
  readDesign,
  typeStyleOf,
  writeDesign,
  type DesignFile,
  type Layer,
  type SlotOverrides,
} from "@draftroom/core";
import { EditCall, ReadCall } from "./mcp-protocol.ts";
import { findNodes } from "./mcp-search.ts";
import { planComponentEdit } from "./mcp-components.ts";

const brandColor = ColorTokenId.make("brand-primary");

const headingType = TypographyTokenId.make("heading-type");

const spaceMd = NumberVariableId.make("space-md");

const cardId = LayerId.make("pill-main");

const titleId = LayerId.make("pill-title");

const dotId = LayerId.make("pill-dot");

const compactId = LayerId.make("pill-compact");

const headerId = LayerId.make("header-board");

const headerInstId = LayerId.make("pill-inst-header");

const screenBoardId = LayerId.make("screen-board");

const screenInstId = LayerId.make("pill-inst-screen");

const plainTextId = LayerId.make("plain-note");

const screenPageId = PageId.make("screens");

const labelPropId = ComponentPropId.make("prop-label");

const showDotPropId = ComponentPropId.make("prop-show-dot");

const sizePropId = ComponentPropId.make("pill-compact");

function validate(file: DesignFile): DesignFile {
  return Effect.runSync(
    Effect.gen(function* () {
      return yield* readDesign(yield* writeDesign(file));
    }),
  );
}

function buildComponentFixture(): DesignFile {
  const pill: Layer = {
    ...newLayer(cardId, "Frame", { x: 0, y: 0, width: 220, height: 64 }),
    name: "Status Pill",
    fill: "#114488",
    fillToken: brandColor,
    radius: 12,
    numberBindings: { radius: spaceMd },
  };

  const baseTitle = newLayer(titleId, "Text", { x: 16, y: 16, width: 140, height: 28 }, cardId);
  const titleStyle = typeStyleOf(baseTitle);

  const title: Layer = {
    ...baseTitle,
    name: "Heading",
    text: "Active",
    fill: "#114488",
    fillToken: brandColor,
    typographyToken: headingType,
  };

  const dot: Layer = {
    ...newLayer(dotId, "Ellipse", { x: 176, y: 20, width: 16, height: 16 }, cardId),
    name: "Dot",
    fill: "#22aa66",
  };

  const header: Layer = {
    ...newLayer(headerId, "Frame", { x: 320, y: 0, width: 420, height: 140 }),
    name: "Header",
  };

  const screenBoard: Layer = {
    ...newLayer(screenBoardId, "Frame", { x: 0, y: 0, width: 420, height: 200 }),
    name: "Dashboard",
  };

  const plainNote: Layer = {
    ...newLayer(plainTextId, "Text", { x: 20, y: 140, width: 180, height: 28 }, screenBoardId),
    name: "Note",
    text: "Summary",
    fill: "#114488",
    fillToken: brandColor,
    typographyToken: headingType,
  };

  const sheet = fromSheet({ version: 1, name: "Components MCP", layers: [] });
  const firstPage = sheet.pages[0];

  const base: DesignFile = {
    ...sheet,
    colorTokens: [{ id: brandColor, name: "Brand Primary", value: "#114488" }],
    typographyTokens: [{ id: headingType, name: "Heading Type", value: titleStyle }],
    numberVariables: [{ id: spaceMd, name: "Space Medium", value: 12 }],
    pages: [
      { ...firstPage, name: "Library", layers: [pill, title, dot, header] },
      { id: screenPageId, name: "Screens", layers: [screenBoard, plainNote] },
    ],
  };

  return Effect.runSync(
    Effect.gen(function* () {
      let current = yield* changeComponent(base, { kind: "promote", id: cardId });

      current = yield* changeComponent(current, {
        kind: "property",
        id: cardId,
        property: { kind: "text", id: labelPropId, name: "Label", slot: titleId },
      });
      current = yield* changeComponent(current, {
        kind: "property",
        id: cardId,
        property: { kind: "boolean", id: showDotPropId, name: "ShowDot", slot: dotId },
      });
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

      const onScreens: DesignFile = { ...current, activePageId: screenPageId };

      const withScreenInst = yield* changeComponent(onScreens, {
        kind: "instantiate",
        id: screenInstId,
        source: cardId,
        parent: screenBoardId,
        x: 24,
        y: 24,
      });

      return validate({ ...withScreenInst, activePageId: firstPage.id });
    }),
  );
}

const searchResultSchema = Schema.Struct({
  data: Schema.Struct({
    total: Schema.Finite,
    nodes: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        pageId: Schema.String,
        componentRole: Schema.optionalKey(Schema.String),
        componentId: Schema.optionalKey(Schema.String),
        componentName: Schema.optionalKey(Schema.String),
        matched: Schema.Array(Schema.JsonObject),
      }),
    ),
  }),
});

function runSearch(
  file: DesignFile,
  query: Extract<ReadCall, { name: "find_nodes" }>["arguments"],
) {
  return Schema.decodeUnknownSync(searchResultSchema)(Effect.runSync(findNodes(file, query))).data;
}

describe("MCP component protocol schemas", () => {
  it("validates extended find_nodes, get_jsx_component and component edit tool arguments", () => {
    const isRead = Schema.is(ReadCall);
    const isEdit = Schema.is(EditCall);

    assert.isFalse(isRead({ name: "find_nodes", arguments: {} }));
    assert.isFalse(isRead({ name: "find_nodes", arguments: { pageId: screenPageId } }));
    assert.isTrue(isRead({ name: "find_nodes", arguments: { role: "instance" } }));
    assert.isTrue(isRead({ name: "find_nodes", arguments: { componentName: "Status*" } }));
    assert.isTrue(isRead({ name: "find_nodes", arguments: { tokenName: "Brand*" } }));
    assert.isTrue(isRead({ name: "find_nodes", arguments: { tokenId: brandColor } }));

    assert.isFalse(isRead({ name: "get_jsx_component", arguments: {} }));
    assert.isTrue(
      isRead({
        name: "get_jsx_component",
        arguments: { componentId: ComponentId.make(cardId), styles: "tailwind" },
      }),
    );
    assert.isTrue(isRead({ name: "get_jsx_component", arguments: { nodeId: cardId } }));

    assert.isTrue(
      isEdit({
        name: "write_jsx_component",
        arguments: { name: "Badge", jsx: "<div>Hi</div>" },
      }),
    );
    assert.isFalse(
      isEdit({
        name: "write_jsx_component",
        arguments: { name: "Badge", html: "<div>Hi</div>", jsx: "<div>Hi</div>" },
      }),
    );
    assert.isFalse(
      isEdit({
        name: "write_jsx_component",
        arguments: { name: "Badge", jsx: "<div>Hi</div>", format: "html" },
      }),
    );

    assert.isTrue(
      isEdit({
        name: "update_props",
        arguments: { updates: [{ nodeId: headerInstId, props: { Label: "Ok", ShowDot: false } }] },
      }),
    );
    assert.isFalse(
      isEdit({
        name: "update_props",
        arguments: { updates: [{ nodeId: headerInstId, props: {} }] },
      }),
    );

    assert.isTrue(
      isEdit({
        name: "reset_overrides",
        arguments: { nodeIds: [headerInstId], slots: [titleId], keys: ["text"] },
      }),
    );
    assert.isTrue(
      isEdit({
        name: "set_component_link",
        arguments: {
          nodeId: cardId,
          link: { importPath: "@acme/ui/pill", exportName: "StatusPill", isDefault: false },
        },
      }),
    );
    assert.isTrue(
      isEdit({
        name: "set_component_link",
        arguments: { nodeId: cardId, link: null },
      }),
    );
    assert.isFalse(
      isEdit({
        name: "set_component_link",
        arguments: {
          nodeId: cardId,
          link: { importPath: "./pill", exportName: "badName" },
        },
      }),
    );
  });
});

describe("find_nodes component and token search", () => {
  it("matches components, variants, instances and tokens across pages with branch overriding pageId", () => {
    const file = buildComponentFixture();
    const compId = ComponentId.make(cardId);

    const byId = runSearch(file, { componentId: compId });
    assert.strictEqual(byId.total, 4);
    assert.deepEqual(
      byId.nodes.map((node) => [node.id, node.componentRole, node.componentName]),
      [
        [cardId, "component", "Status Pill"],
        [compactId, "variant", "Status Pill"],
        [headerInstId, "instance", "Status Pill"],
        [screenInstId, "instance", "Status Pill"],
      ],
    );

    const byWildcard = runSearch(file, { componentName: "status*" });
    assert.strictEqual(byWildcard.total, 4);

    const instancesOnly = runSearch(file, { componentName: "*pill", role: "instance" });
    assert.deepEqual(
      instancesOnly.nodes.map((node) => node.id),
      [headerInstId, screenInstId],
    );

    const onScreens = runSearch(file, { pageId: screenPageId, componentName: "Status Pill" });
    assert.deepEqual(
      onScreens.nodes.map((node) => node.id),
      [screenInstId],
    );

    // nodeId branch overrides pageId even when pageId points to a different page.
    const branchOverridesPage = runSearch(file, {
      pageId: screenPageId,
      nodeId: headerId,
      componentName: "Status*",
    });

    assert.deepEqual(
      branchOverridesPage.nodes.map((node) => node.id),
      [headerInstId],
    );

    const byColorToken = runSearch(file, { tokenId: brandColor, pageId: screenPageId });
    assert.isTrue(byColorToken.nodes.some((node) => node.id === plainTextId));
    assert.isTrue(byColorToken.nodes.some((node) => node.id === screenInstId));

    const byTypeTokenName = runSearch(file, { tokenName: "heading*" });
    assert.isTrue(byTypeTokenName.nodes.some((node) => node.id === titleId));
    assert.isTrue(byTypeTokenName.nodes.some((node) => node.id === plainTextId));

    const byNumberToken = runSearch(file, { tokenName: "*medium", role: "component" });
    assert.deepEqual(
      byNumberToken.nodes.map((node) => node.id),
      [cardId],
    );
    assert.deepEqual(byNumberToken.nodes[0]?.matched, [
      {
        tokenProperty: "radius",
        tokenKind: "number",
        tokenId: spaceMd,
        tokenName: "Space Medium",
      },
    ]);
  });
});

const headerInstance = (file: DesignFile) => indexBranches(file)(headerInstId)?.[0];

describe("planComponentEdit", () => {
  it("updates variant, text and boolean props on one instance without touching siblings, then resets overrides", () => {
    const file = buildComponentFixture();

    const updated = Effect.runSync(
      planComponentEdit(
        {
          name: "update_props",
          arguments: {
            updates: [
              {
                nodeId: headerInstId,
                props: { Size: "Compact", Label: "Paused", ShowDot: false },
              },
            ],
          },
        },
        file,
      ),
    );

    const headerBranch = indexBranches(updated.design)(headerInstId);
    const screenBranch = indexBranches(updated.design)(screenInstId);
    assert.isDefined(headerBranch);
    assert.isDefined(screenBranch);
    assert.strictEqual(headerBranch[0]?.variantProps?.[sizePropId], "Compact");
    assert.strictEqual(headerBranch.find((item) => item.sourceNodeId === titleId)?.text, "Paused");
    assert.strictEqual(headerBranch.find((item) => item.sourceNodeId === dotId)?.hidden, true);
    assert.strictEqual(screenBranch[0]?.variantProps?.[sizePropId], undefined);
    assert.strictEqual(screenBranch.find((item) => item.sourceNodeId === titleId)?.text, "Active");
    assert.strictEqual(screenBranch.find((item) => item.sourceNodeId === dotId)?.hidden, false);

    // Reset only the text slot on headerInstId (preserving ShowDot: false and Compact variant).
    const slotReset = Effect.runSync(
      planComponentEdit(
        {
          name: "reset_overrides",
          arguments: { nodeIds: [headerInstId], slots: [titleId] },
        },
        updated.design,
      ),
    );

    const afterSlotReset = indexBranches(slotReset.design)(headerInstId);
    assert.isDefined(afterSlotReset);
    assert.strictEqual(
      afterSlotReset.find((item) => item.sourceNodeId === titleId)?.text,
      "Active",
    );
    assert.strictEqual(afterSlotReset.find((item) => item.sourceNodeId === dotId)?.hidden, true);
    assert.strictEqual(afterSlotReset[0]?.variantProps?.[sizePropId], "Compact");

    // Full reset clears all overrides and variant selection.
    const fullReset = Effect.runSync(
      planComponentEdit(
        {
          name: "reset_overrides",
          arguments: { nodeIds: [headerInstId] },
        },
        slotReset.design,
      ),
    );

    const afterFullReset = indexBranches(fullReset.design)(headerInstId);
    assert.isDefined(afterFullReset);
    assert.strictEqual(afterFullReset.find((item) => item.sourceNodeId === dotId)?.hidden, false);
    assert.isUndefined(afterFullReset[0]?.variantProps?.[sizePropId]);
  });

  it("associates and clears componentLink on main components and rejects non-main nodes", () => {
    const file = buildComponentFixture();

    const linked = Effect.runSync(
      planComponentEdit(
        {
          name: "set_component_link",
          arguments: {
            nodeId: cardId,
            link: { importPath: "@acme/ui/status-pill", exportName: "StatusPill" },
          },
        },
        file,
      ),
    );

    const mainAfterLink = indexBranches(linked.design)(cardId)?.[0];
    assert.deepEqual(mainAfterLink?.componentLink, {
      importPath: "@acme/ui/status-pill",
      exportName: "StatusPill",
    });

    // Clearing removes componentLink while preserving all visual properties.
    const unlinked = Effect.runSync(
      planComponentEdit(
        {
          name: "set_component_link",
          arguments: { nodeId: cardId, link: null },
        },
        linked.design,
      ),
    );

    const mainAfterUnlink = indexBranches(unlinked.design)(cardId)?.[0];
    assert.isUndefined(mainAfterUnlink?.componentLink);
    assert.strictEqual(mainAfterUnlink?.fill, "#114488");

    // Non-main instance is rejected.
    const rejected = Effect.runSync(
      Effect.isFailure(
        planComponentEdit(
          {
            name: "set_component_link",
            arguments: {
              nodeId: headerInstId,
              link: { importPath: "@acme/ui/status-pill", exportName: "StatusPill" },
            },
          },
          file,
        ),
      ),
    );

    assert.isTrue(rejected);
  });

  it("sets and resets border, radius, outline, shadows, filters, and layout overrides via update_props and reset_overrides", () => {
    const file = buildComponentFixture();

    const updated = Effect.runSync(
      planComponentEdit(
        {
          name: "update_props",
          arguments: {
            updates: [
              {
                nodeId: headerInstId,
                overrides: {
                  [headerInstId]: {
                    border: {
                      width: 3,
                      color: "#dc2626",
                      style: "dashed",
                      enabled: true,
                    },
                    radius: { topLeft: 24, topRight: 8, bottomRight: 24, bottomLeft: 8 },
                    outline: { width: 2, color: "#2563eb", style: "solid", enabled: true },
                    shadows: {
                      shadows: [
                        {
                          inset: false,
                          visible: true,
                          x: 0,
                          y: 6,
                          blur: 16,
                          spread: 0,
                          color: "#000000",
                          opacity: 0.4,
                        },
                      ],
                    },
                    filters: [
                      { kind: "blur", target: "layer", visible: true, value: 2, unit: "px" },
                    ],
                    layout: {
                      direction: "row",
                      padding: { padding: 16, paddingSides: { right: 24, bottom: 16, left: 24 } },
                      gap: 12,
                      align: "baseline",
                    },
                  },
                },
              },
            ],
          },
        },
        file,
      ),
    );

    const inst = indexBranches(updated.design)(headerInstId)?.[0];
    const sibling = indexBranches(updated.design)(screenInstId)?.[0];
    assert.isDefined(inst);
    assert.isDefined(sibling);
    assert.strictEqual(inst.border?.width, 3);
    assert.deepEqual(inst.radius, { topLeft: 24, topRight: 8, bottomRight: 24, bottomLeft: 8 });
    assert.strictEqual(inst.outline?.color, "#2563eb");
    assert.lengthOf(inst.shadows ?? [], 1);
    assert.lengthOf(inst.filters ?? [], 1);
    assert.strictEqual(inst.layout?.padding, 16);
    assert.strictEqual(inst.layout?.gap, 12);
    assert.strictEqual(inst.layout?.align, "baseline");
    assert.isUndefined(sibling.border);
    assert.isUndefined(sibling.outline);

    // Explicit null border override removes inherited border without affecting sibling.
    const removedBorder = Effect.runSync(
      planComponentEdit(
        {
          name: "update_props",
          arguments: {
            updates: [{ nodeId: headerInstId, overrides: { [cardId]: { border: null } } }],
          },
        },
        updated.design,
      ),
    );

    const withoutBorder = indexBranches(removedBorder.design)(headerInstId)?.[0];
    assert.isUndefined(withoutBorder?.border);
    assert.strictEqual(withoutBorder?.overrides?.[cardId]?.border, null);

    // Reset targeted new override keys while leaving others intact.
    const partialReset = Effect.runSync(
      planComponentEdit(
        {
          name: "reset_overrides",
          arguments: {
            nodeIds: [headerInstId],
            keys: ["border", "outline", "shadows", "filters", "layout"],
          },
        },
        removedBorder.design,
      ),
    );

    const afterPartial = indexBranches(partialReset.design)(headerInstId)?.[0];
    assert.deepEqual(afterPartial?.radius, {
      topLeft: 24,
      topRight: 8,
      bottomRight: 24,
      bottomLeft: 8,
    });
    assert.isUndefined(afterPartial?.outline);
    assert.isUndefined(afterPartial?.shadows);
    assert.isUndefined(afterPartial?.filters);
    assert.isUndefined(afterPartial?.overrides?.[cardId]?.border);
    assert.isUndefined(afterPartial?.overrides?.[cardId]?.layout);

    // Schema accepts all new override keys in reset_overrides and overrides-only update_props.
    const isEdit = Schema.is(EditCall);
    assert.isTrue(
      isEdit({
        name: "reset_overrides",
        arguments: {
          nodeIds: [headerInstId],
          keys: ["border", "radius", "outline", "shadows", "filters", "layout"],
        },
      }),
    );
    assert.isTrue(
      isEdit({
        name: "update_props",
        arguments: {
          updates: [{ nodeId: headerInstId, overrides: { [cardId]: { border: null } } }],
        },
      }),
    );
  });

  it("keeps earlier layout overrides and follows a variable set through an override", () => {
    const update = (file: DesignFile, value: SlotOverrides) =>
      Effect.runSync(
        planComponentEdit(
          {
            name: "update_props",
            arguments: { updates: [{ nodeId: headerInstId, overrides: { [cardId]: value } }] },
          },
          file,
        ),
      ).design;

    const file = buildComponentFixture();

    const directed = update(file, { layout: { direction: "row", gap: 9 } });
    const padded = update(directed, { layout: { padding: { padding: 7 } } });
    assert.deepEqual(headerInstance(padded)?.overrides, {
      [cardId]: { layout: { direction: "row", gap: 9, padding: { padding: 7 } } },
    });

    const linked = update(padded, { numberBindings: { gap: spaceMd } });
    assert.strictEqual(headerInstance(linked)?.layout?.gap, 12);
    assert.strictEqual(headerInstance(linked)?.numberBindings?.gap, spaceMd);
  });

  it("sets and resets instance size overrides via update_props and reset_overrides", () => {
    const file = buildComponentFixture();

    const resized = Effect.runSync(
      planComponentEdit(
        {
          name: "update_props",
          arguments: {
            updates: [
              {
                nodeId: headerInstId,
                overrides: {
                  [cardId]: {
                    width: 310,
                    height: 150,
                    widthSizing: { mode: "fixed", min: 180, max: 400 },
                  },
                },
              },
            ],
          },
        },
        file,
      ),
    ).design;

    assert.strictEqual(headerInstance(resized)?.width, 310);
    assert.strictEqual(headerInstance(resized)?.height, 150);
    assert.strictEqual(headerInstance(resized)?.widthSizing?.min, 180);

    const resetWidthOnly = Effect.runSync(
      planComponentEdit(
        {
          name: "reset_overrides",
          arguments: { nodeIds: [headerInstId], slots: [cardId], keys: ["width", "widthSizing"] },
        },
        resized,
      ),
    ).design;

    assert.strictEqual(headerInstance(resetWidthOnly)?.width, 220);
    assert.strictEqual(headerInstance(resetWidthOnly)?.height, 150);

    const resetSize = Effect.runSync(
      planComponentEdit(
        {
          name: "reset_overrides",
          arguments: { nodeIds: [headerInstId], keys: ["size"] },
        },
        resized,
      ),
    ).design;

    assert.strictEqual(headerInstance(resetSize)?.width, 220);
    assert.strictEqual(headerInstance(resetSize)?.height, 64);
    assert.isUndefined(headerInstance(resetSize)?.overrides);
  });
});
