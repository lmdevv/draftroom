import {
  applyPatch,
  changeComponent,
  ClientId,
  ColorTokenId,
  defaultShaderFill,
  designToReplica,
  diffReplica,
  EditCall,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  readDesign,
  ServerSeq,
  ThemeModeId,
  ToolCall,
  typeStyleOf,
  TypographyTokenId,
  writeDesign,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Array as Arr, Effect, Match, Schema, Struct } from "effect";
import { executeServerReadTool, planServerEditTool } from "../../server/src/mcp-tools.ts";
import { button } from "./mcp-client.ts";

type Tool = {
  readonly name: string;
  readonly execute: (args: Schema.JsonObject) => Promise<{
    readonly isError?: boolean;
    readonly structuredContent?: Schema.JsonObject;
  }>;
};

declare global {
  interface Window {
    readonly editorTools: ReadonlyMap<string, Tool>;
  }
}

type Outcome = {
  readonly isError: boolean;
  readonly data: Schema.JsonObject;
  readonly design: DesignFile;
};

type Call = readonly [name: string, args: Schema.JsonObject];

const decodeCall = Schema.decodeUnknownEffect(ToolCall, { onExcessProperty: "error" });

const isEditCall = Schema.is(EditCall);

/** Threads live outside the document, so the server answers these tools elsewhere. */
const isCommentCall = Schema.is(
  Schema.Struct({
    name: Schema.Literals([
      "list_comment_threads",
      "get_comment_thread",
      "list_comment_thread_authors",
      "set_comment_thread_status",
    ]),
  }),
);

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));

const id = (name: string) => LayerId.make(name);

function layer(
  name: string,
  kind: Layer["kind"],
  parent: string | null,
  [x, y, width, height]: readonly [number, number, number, number],
  extra: Partial<Layer> = {},
): Layer {
  const box = { x, y, width, height };

  return {
    ...newLayer(id(name), kind, box, parent === null ? null : id(parent)),
    name,
    ...extra,
  };
}

const brand = { fillToken: ColorTokenId.make("brand") };

const space = { numberBindings: { radius: NumberVariableId.make("space") } };

const heading = typeStyleOf(layer("sample", "Text", null, [0, 0, 1, 1]));

const head = {
  typographyToken: TypographyTokenId.make("head"),
  fontSize: heading.fontSize,
};

/** Rooms store sibling order, so how unrelated branches interleave in the layer list means nothing. */
function inTreeOrder(layers: readonly Layer[]): readonly Layer[] {
  const children = Map.groupBy(layers, (item) => item.parent);
  const ordered: Layer[] = [];

  const visit = (parent: LayerId | null) => {
    for (const item of children.get(parent) ?? []) {
      ordered.push(item);
      visit(item.id);
    }
  };

  visit(null);

  return ordered;
}

const canonical = (file: DesignFile): DesignFile => ({
  ...file,
  pages: Arr.map(file.pages, (page) => Struct.assign(page, { layers: inTreeOrder(page.layers) })),
});

const parityDesign = Effect.gen(function* () {
  const main = [
    layer("board", "Frame", null, [0, 0, 800, 600], { fill: "#f0f0f0" }),
    layer("title", "Text", "board", [20, 90, 200, 40], { ...head, text: "Hello" }),
    layer("rect", "Rectangle", "board", [20, 20, 100, 50], {
      ...brand,
      ...space,
      fill: "#114488",
      radius: 12,
    }),
    layer("ell", "Ellipse", "board", [300, 20, 60.5, 40.25]),
    layer("hid", "Rectangle", "board", [580, 20, 50, 50], { hidden: true }),
    layer("lock", "Rectangle", "board", [640, 20, 50, 50], { locked: true }),
    layer("vault", "Frame", "board", [130, 200, 100, 100]),
    layer("vaultlock", "Rectangle", "vault", [5, 5, 20, 20], { locked: true }),
    layer("rot", "Frame", "board", [400, 200, 120, 80], { rotation: 30 }),
    layer("rotchild", "Rectangle", "rot", [10, 10, 30, 20], { rotation: 15 }),
    layer("flip", "Frame", "board", [560, 200, 120, 80], { flipX: true }),
    layer("bord", "Frame", "board", [20, 340, 120, 80], {
      border: { width: 7, color: "#000000", opacity: 0.5 },
    }),
    layer("bordc", "Frame", "board", [160, 340, 120, 80], {
      border: { width: 5, color: "#000000", placement: "center" },
    }),
    layer("shade", "Rectangle", "board", [600, 450, 80, 80], {
      fill: defaultShaderFill("mesh-gradient"),
    }),
    layer("flow", "Frame", null, [900, 0, 400, 120], {
      layout: { direction: "row", gap: 10, padding: 20, align: "start", justify: "start" },
    }),
    layer("fixed", "Rectangle", "flow", [0, 0, 60, 40]),
    layer("fill", "Rectangle", "flow", [0, 0, 60, 40], {
      widthSizing: { mode: "fill", min: null, max: null },
    }),
    layer("hug", "Text", "flow", [0, 0, 60, 40], {
      text: "Hug",
      widthSizing: { mode: "hug", min: null, max: null },
    }),
    layer("comp", "Frame", null, [0, 700, 220, 64], {
      ...brand,
      ...space,
      fill: "#114488",
      radius: 12,
    }),
    layer("ctitle", "Text", "comp", [16, 16, 140, 28], { ...head, text: "Active" }),
    layer("cdot", "Ellipse", "comp", [176, 20, 16, 16], { fill: "#22aa66" }),
    layer("holder", "Frame", null, [300, 700, 420, 140]),
    layer("dark", "Frame", null, [900, 200, 300, 300], { themeMode: ThemeModeId.make("night") }),
  ];

  let design = yield* readDesign(
    JSON.stringify({
      version: 2,
      name: "Parity",
      activePageId: "main",
      themeModes: [{ id: "night", name: "Night" }],
      colorTokens: [
        {
          id: "brand",
          name: "Brand",
          value: "#114488",
          overrides: [{ modeId: "night", value: "#aabbcc" }],
        },
      ],
      typographyTokens: [{ id: "head", name: "Head", value: heading }],
      numberVariables: [{ id: "space", name: "Space", value: 12 }],
      pages: [
        { id: "main", name: "Main", layers: main },
        {
          id: "two",
          name: "Two",
          layers: [layer("board2", "Frame", null, [50, 60, 420, 300])],
        },
      ],
    }),
  );

  const at = { source: id("comp"), parent: id("holder"), y: 20 };
  design = yield* changeComponent(design, { kind: "promote", id: id("comp") });
  design = yield* changeComponent(design, {
    kind: "variant",
    id: id("compact"),
    source: id("comp"),
    axis: "Size",
    defaultValue: "Regular",
    option: "Compact",
  });
  design = yield* changeComponent(design, { ...at, kind: "instantiate", id: id("one"), x: 0 });
  design = yield* changeComponent(design, { ...at, kind: "instantiate", id: id("two"), x: 200 });

  // Start from the form a room stores, so the first remote edit has nothing else to normalize.
  return normalizeReplica(designToReplica(design), design.activePageId);
});

/** Run a call as the remote server does, through the replica patch that a room commits. */
const callServer = Effect.fnUntraced(
  function* (design: DesignFile, name: string, args: Schema.JsonObject) {
    const call = yield* decodeCall({ name, arguments: args });

    if (isCommentCall(call)) throw new Error("Comment tools do not edit the document");
    const replica = designToReplica(design);
    const current = normalizeReplica(replica, design.activePageId);

    if (!isEditCall(call)) {
      const { data } = yield* executeServerReadTool(call, current);

      return { isError: false, data, design } satisfies Outcome;
    }

    const plan = yield* planServerEditTool(call, current);

    if (plan.kind === "noop") return { isError: false, data: plan.data, design } satisfies Outcome;

    const patch = diffReplica(replica, plan.design, {
      clientId: ClientId.make("mcp:parity"),
      seq: OperationSeq.make(1),
    });

    const next = normalizeReplica(
      applyPatch(replica, patch, ServerSeq.make(1)),
      plan.design.activePageId,
    );

    expect(isDesign(next), "stored document is valid").toBe(true);

    return { isError: false, data: plan.data, design: next } satisfies Outcome;
  },
  (effect, design) =>
    effect.pipe(
      Effect.catch((error) =>
        Effect.succeed({
          isError: true,
          design,
          data: Match.value(error).pipe(
            Match.tagsExhaustive({
              BrowserRequired: ({ requires }) => ({ code: "BrowserRequired", requires }),
              RemoteNodeNotFound: ({ nodeId }) => ({ code: "NodeNotFound", nodeId }),
              NoImageFill: ({ nodeId, reason }) => ({ code: "NoImageFill", nodeId, reason }),
              RemoteSearchScopeNotFound: () => ({ code: "SearchScopeNotFound" }),
              RemoteInvalidEdit: ({ code, reason }) => ({ code, reason }),
              RemoteInvalidStyle: ({ property }) => ({ code: "InvalidStyle", property }),
              SchemaError: () => ({ code: "InvalidEdit" }),
            }),
          ),
        } satisfies Outcome),
      ),
    ),
);

function installTools() {
  const tools = new Map<string, Tool>();

  Object.defineProperty(navigator, "modelContext", {
    configurable: true,
    value: {
      registerTool: (tool: Tool) => tools.set(tool.name, tool),
      unregisterTool: (name: string) => tools.delete(name),
    },
  });
  Object.defineProperty(window, "editorTools", { value: tools });
}

function callEditor(page: Page, name: string, args: Schema.JsonObject) {
  return page.evaluate(
    async (input) => {
      const tool = window.editorTools.get(input.name);

      if (tool === undefined) throw new Error("Tool unavailable " + input.name);
      const { isError = false, structuredContent = {} } = await tool.execute(input.args);

      return { isError, data: structuredContent };
    },
    { name, args },
  );
}

const savedDesign = Effect.fnUntraced(function* (page: Page) {
  const text = yield* Effect.promise(() =>
    page.evaluate(() => localStorage.getItem("draftroom.document.v1")),
  );

  return yield* readDesign(text ?? "");
});

const freshId = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;

/**
 * Compare meaning instead of bytes. Fresh layer IDs become ordinals, the measurement flags go,
 * and coordinates lose the float noise of the two geometry implementations.
 */
function comparable(value: Schema.JsonObject, ignored: ReadonlySet<string>) {
  const seen = new Map<string, string>();

  const text = JSON.stringify(value, (key, entry: Schema.Json) => {
    if (ignored.has(key)) return undefined;

    return Number.isFinite(entry) ? Number(Number(entry).toFixed(4)) : entry;
  });

  return decodeJson(
    text.replace(freshId, (match) => {
      const ordinal = seen.get(match) ?? "fresh-" + String(seen.size + 1);
      seen.set(match, ordinal);

      return ordinal;
    }),
  );
}

const flags = new Set(["measured", "rendered"]);

/** The browser measures flowing layers. The server can only report their saved geometry. */
const flagsAndGeometry = new Set([...flags, "geometry"]);

const style = (nodeId: string, styles: Schema.JsonObject): Call => [
  "update_styles",
  { updates: [{ nodeIds: [nodeId], styles }] },
];

const move = (...moves: readonly Schema.JsonObject[]): Call => ["move_nodes", { moves }];

const text = (nodeId: string, html: string): Call => [
  "set_text_content",
  { updates: [{ nodeId, html }] },
];

const find = (filter: Schema.JsonObject): Call => ["find_nodes", { filters: [filter] }];

const edits: readonly Call[] = [
  // A bound property detaches, an instance edit becomes an override, a main edit reaches instances.
  style("rect", { backgroundColor: "#FF0000", borderRadius: "0 1px" }),
  style("title", { fontSize: "10px", fontFamily: "Roboto", fontWeight: "bold" }),
  style("one", { opacity: 0.25, backgroundColor: "#010203" }),
  text("one/ctitle", "Changed"),
  style("one/ctitle", { color: "#00ff00" }),
  style("ctitle", { opacity: 0.5 }),
  text("ctitle", "Main &mdash; new<br class='x'>line &copy 2026"),
  ["rename_nodes", { updates: [{ nodeId: "cdot", name: "Dot" }] }],
  ["set_shader_fill", { nodeId: "cdot", kind: "mesh-gradient" }],
  ["update_props", { updates: [{ nodeId: "two", props: { Size: "Compact" } }] }],
  ["reset_overrides", { nodeIds: ["one"], slots: ["ctitle"] }],
  [
    "set_component_link",
    { nodeId: "comp", link: { importPath: "@acme/pill", exportName: "Pill" } },
  ],
  [
    "set_exports",
    {
      updates: [
        {
          nodeIds: ["rect"],
          exports: [
            { format: "png", size: { kind: "scale", value: 2 }, suffix: "@2x", colorSpace: "srgb" },
            { format: "pdf", quality: "high" },
          ],
        },
        {
          nodeIds: ["comp"],
          exports: [{ format: "webp", size: { kind: "width", pixels: 512 }, suffix: "-thumb" }],
        },
      ],
    },
  ],
  ["get_node_info", { nodeIds: ["rect", "comp", "one"] }],
  [
    "set_exports",
    {
      updates: [
        {
          nodeIds: ["one"],
          exports: [{ format: "png", size: { kind: "scale", value: 3 }, suffix: "@3x" }],
        },
      ],
    },
  ],
  ["get_node_info", { nodeIds: ["one"] }],
  ["reset_overrides", { nodeIds: ["one"], keys: ["exports"] }],
  ["set_exports", { updates: [{ nodeIds: ["lock"], exports: [] }] }],
  // Values and resets
  style("rect", { outline: "3px" }),
  style("rect", { outline: "2px dashed rgb(1, 2, 3)", outlineOffset: "4px" }),
  style("rect", { outlineColor: "rebeccapurple" }),
  style("rect", { outline: "0px solid red" }),
  style("rect", { borderRadius: "1px 2px 3px 4px", filter: "blur(4px)", transform: "scaleX(-1)" }),
  style("rect", { borderRadius: 0, filter: "none", transform: "none", opacity: "1" }),
  style("title", { textDecoration: "underline", textUnderlineOffset: "3px" }),
  style("title", { textUnderlineOffset: "auto", fontFeatureSettings: "'liga' off" }),
  style("title", { color: "oklch(70% 0.25 145deg)", "text-shadow": "0 1px 2px #000" }),
  style("rect", { outline: "2px solid hsl(120 100% 50% / 25%)", backgroundColor: "#ABCDEF" }),
  style("rect", { cursor: "Pointer", WebkitFontSmoothing: "antialiased", columnCount: 2 }),
  style("rect", { cursor: "", "text-rendering": "OPTIMIZESPEED" }),
  style("one", { userSelect: "none" }),
  ["get_node_info", { nodeIds: ["rect"] }],
  ...["cursor", "text*", "userSelect", "-webkit-font-smoothing", "column-count"].map((styleName) =>
    find({ styleName }),
  ),
  find({ styleValue: "oklch(0.7 0.25 145)" }),
  // Rejected without a change
  style("rect", { cursor: "url(x)" }),
  style("rect", { wordSpacing: "" }),
  style("rect", { cursor: "text", Cursor: "text" }),
  style("title", { color: "oklch(70% 0.25 145 / 50%)" }),
  style("rect", { outline: "+2px solid" }),
  style("rect", { outline: "2px none" }),
  style("rect", { backgroundColor: "red" }),
  style("rect", { borderRadius: "-1px" }),
  style("rect", { width: 0 }),
  style("rect", { width: "-10%" }),
  style("board", { width: "50%" }),
  style("board", { left: "10%", right: "60%" }),
  style("ell", { borderRadius: 4 }),
  style("lock", { opacity: 0.5 }),
  text("title", "<b>Bold</b>"),
  text("rect", "Not text"),
  text("title", "a < b &lt; c </i>&#128;"),
  // Geometry
  move({ nodeId: "rect", parentId: "rot" }),
  move({ nodeId: "rect", parentId: "flip" }, { nodeId: "rect", parentId: "bordc" }),
  move({ nodeId: "rotchild", parentId: "bord", index: 0 }),
  move({ nodeId: "rotchild", parentId: null }),
  move({ nodeId: "title", parentId: "board2" }, { nodeId: "rect", before: "ell" }),
  move({ nodeId: "ell", parentId: "dark" }),
  move({ nodeId: "board", parentId: "rot" }),
  move({ nodeId: "rot", parentId: "vaultlock" }),
  ["create_artboard", { name: "Fresh", styles: { width: 390, height: 844 } }],
  ["create_artboard", { name: "Unsized", styles: { width: 390 } }],
  ["create_page", { name: "Appendix" }],
  ["update_pages", { updates: [{ pageId: "two", name: "Second" }] }],
  // Page and component failures have their own codes.
  ["update_pages", { updates: [{ pageId: "nope", name: "Lost" }] }],
  ["arrange_pages", { order: ["nope"] }],
  ["reset_overrides", { nodeIds: ["one"], slots: ["nope"] }],
  ["update_props", { updates: [{ nodeId: "one", props: { Size: "Huge" } }] }],
  // An instance cannot store these, so both refuse instead of reporting success.
  move({ nodeId: "one/ctitle", parentId: null }),
  move({ nodeId: "one/ctitle", before: "one/cdot" }),
  move({ nodeId: "rect", parentId: "one" }),
  style("one/ctitle", { cursor: "text" }),
  ["rename_nodes", { updates: [{ nodeId: "one/ctitle", name: "Mine" }] }],
  ["delete_nodes", { nodeIds: ["one/ctitle"] }],
  text("one/ctitle", "Longer text that needs a wider box"),
  // Tokens and removal
  ["create_tokens", { tokens: [{ kind: "color", name: "Accent", value: "#ff8800" }] }],
  ["set_tokens", { updates: [{ kind: "color", id: "brand", value: "#0a0b0c" }] }],
  ["set_tokens", { updates: [{ kind: "number", id: "space", delete: true }] }],
  ["delete_nodes", { nodeIds: ["vault"] }],
  ["delete_nodes", { nodeIds: ["hid"] }],
  ["delete_nodes", { nodeIds: ["two"] }],
  ["delete_nodes", { nodeIds: ["comp"] }],
  ["delete_nodes", { nodeIds: ["nope"] }],
];

const flowEdits: readonly Call[] = [
  style("fill", { width: 77 }),
  style("hug", { height: 20 }),
  move({ nodeId: "fixed", after: "hug" }),
  style("rect", { width: "50%", height: "33.5%" }),
  find({ styleName: "width", styleValue: "50%" }),
  style("rect", { width: "100px", height: "50px" }),
  style("fill", { left: "10%", right: "60%" }),
  find({ styleName: "right", styleValue: "60%" }),
];

const reads: readonly Call[] = [
  ["get_tokens", {}],
  ["get_node_info", { nodeIds: ["board", "one", "missing"] }],
  ["get_children", { nodeIds: ["comp", "holder"] }],
  ["get_tree_summary", { nodeIds: ["board"], depth: 2 }],
  ["list_shaders", {}],
  ["get_font_family_info", { family: "serif" }],
  ["find_nodes", { textValue: "*act*" }],
  ["find_nodes", { tokenName: "brand" }],
  find({ styleValue: "#114488" }),
  ...[
    "width",
    "border*",
    "font-size",
    "flex*",
    "position",
    "transform",
    "gap",
    "padding",
    "overflow",
    "min*",
    "color",
    "lineHeight",
  ].map((styleName) => find({ styleName })),
];

test("remote MCP tools change and describe a document exactly as the editor's own tools do", async ({
  page,
}) => {
  await page.addInitScript(installTools);
  await page.goto("/");

  let design = await Effect.runPromise(parityDesign);

  await page.getByLabel("Open file").setInputFiles({
    name: "parity.json",
    mimeType: "application/json",
    buffer: Buffer.from(await Effect.runPromise(writeDesign(design))),
  });
  await expect(button(page, "rect")).toBeVisible();
  await button(page, "MCP connection").click();
  await button(page, "WebMCP").click();
  await page.getByRole("checkbox", { name: "Allow edits to this file" }).check();
  await button(page, "Enable WebMCP edits").click();
  await expect.poll(() => page.evaluate(() => window.editorTools.has("move_nodes"))).toBe(true);

  const runs = [
    ...reads.map((call) => [call, flags] as const),
    ...flowEdits.map((call) => [call, flagsAndGeometry] as const),
    ...edits.map((call) => [call, flags] as const),
    ...reads.slice(0, 3).map((call) => [call, flags] as const),
  ];

  const describe = Effect.fnUntraced(function* (
    data: Schema.JsonObject,
    file: DesignFile,
    ignored: ReadonlySet<string>,
  ) {
    const saved = decodeJson(yield* writeDesign(canonical(file)));

    return {
      design: comparable({ design: saved, data }, flags).design,
      data: comparable({ data, design: saved }, ignored).data,
    };
  });

  const observe = (data: Schema.JsonObject, ignored: ReadonlySet<string>) =>
    Effect.runPromise(
      savedDesign(page).pipe(Effect.flatMap((file) => describe(data, file, ignored))),
    );

  const step = Effect.fnUntraced(function* (
    label: string,
    [name, args]: Call,
    ignored: ReadonlySet<string>,
  ) {
    const server = yield* callServer(design, name, args);
    const editor = yield* Effect.promise(() => callEditor(page, name, args));
    const expected = yield* describe(server.data, server.design, ignored);
    expect(editor.isError, label).toBe(server.isError);

    // The editor autosaves shortly after an edit.
    yield* Effect.promise(() =>
      expect.poll(() => observe(editor.data, ignored), { message: label }).toEqual(expected),
    );
    design = server.design;
  });

  await Effect.runPromise(
    Effect.forEach(
      runs,
      ([call, ignored], index) => step(String(index) + " " + JSON.stringify(call), call, ignored),
      { discard: true },
    ),
  );
});
