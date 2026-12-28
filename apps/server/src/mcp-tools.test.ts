import { assert, describe, it } from "vitest";
import { Effect, Schema } from "effect";
import {
  applyPatch,
  changeComponent,
  ClientId,
  defaultShaderFill,
  designToReplica,
  diffReplica,
  EditCall,
  isShaderFill,
  LayerExports,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  PageId,
  ReadCall,
  readDesign,
  ServerSeq,
  typeStyleOf,
  type DesignFile,
  type Layer,
  type LayerExport,
} from "@draftroom/core";
import {
  BrowserRequired,
  executeServerReadTool,
  planServerEditTool,
  RemoteInvalidEdit,
  RemoteInvalidStyle,
} from "./mcp-tools.ts";

const id = (name: string) => LayerId.make(name);

const box = { x: 0, y: 0, width: 100, height: 40 };

const heading = typeStyleOf(newLayer(id("sample"), "Text", box));

/** A token-bound main component `pill` with instance `copy`, plus a flowing frame and a shader. */
const fixture = Effect.gen(function* () {
  const design = yield* readDesign(
    JSON.stringify({
      version: 2,
      name: "Pills",
      activePageId: "main",
      colorTokens: [{ id: "brand", name: "Brand", value: "#114488" }],
      typographyTokens: [{ id: "head", name: "Head", value: heading }],
      numberVariables: [{ id: "space", name: "Space", value: 12 }],
      pages: [
        {
          id: "main",
          name: "Main",
          layers: [
            {
              ...newLayer(id("pill"), "Frame", box),
              fill: "#114488",
              fillToken: "brand",
              radius: 12,
              numberBindings: { radius: "space" },
            },
            {
              ...newLayer(id("label"), "Text", box, id("pill")),
              fill: "#114488",
              fillToken: "brand",
              fontSize: heading.fontSize,
              typographyToken: "head",
            },
            newLayer(id("board"), "Frame", { ...box, x: 200 }),
            {
              ...newLayer(id("flow"), "Frame", { ...box, x: 400 }),
              layout: { direction: "row", gap: 4, padding: 4, align: "start", justify: "start" },
            },
            newLayer(id("chip"), "Rectangle", box, id("flow")),
            {
              ...newLayer(id("shade"), "Rectangle", { ...box, x: 600 }),
              fill: defaultShaderFill("mesh-gradient"),
            },
          ],
        },
      ],
    }),
  );

  const promoted = yield* changeComponent(design, { kind: "promote", id: id("pill") });

  return yield* changeComponent(promoted, {
    kind: "instantiate",
    id: id("copy"),
    source: id("pill"),
    parent: id("board"),
    x: 0,
    y: 0,
  });
});

const decodeEdit = Schema.decodeUnknownEffect(EditCall);

const decodeRead = Schema.decodeUnknownEffect(ReadCall);

/** Edit the document and return what the room stores and later serves. */
const edit = Effect.fnUntraced(function* (design: DesignFile, name: string, args: Schema.Json) {
  const call = yield* decodeEdit({ name, arguments: args });
  assert(call.name !== "set_comment_thread_status");
  const plan = yield* planServerEditTool(call, normalizeReplica(designToReplica(design)));

  assert(plan.kind === "commit");
  const replica = designToReplica(design);

  const patch = diffReplica(replica, plan.design, {
    clientId: ClientId.make("mcp:test"),
    seq: OperationSeq.make(1),
  });

  return normalizeReplica(applyPatch(replica, patch, ServerSeq.make(1)));
});

const style = (nodeId: string, styles: Schema.JsonObject) => ({
  updates: [{ nodeIds: [nodeId], styles }],
});

function layerIn(design: DesignFile, name: string): Layer {
  const found = design.pages.flatMap((page) => page.layers).find((layer) => layer.id === name);
  assert(found !== undefined, "Missing layer " + name);

  return found;
}

const failure = <Success, Failure>(effect: Effect.Effect<Success, Failure>) =>
  Effect.runPromise(Effect.flip(effect));

const attempt = (name: string, args: Schema.Json) =>
  failure(Effect.flatMap(fixture, (design) => edit(design, name, args)));

const readFrom = Effect.fnUntraced(function* (design: DesignFile, name: string, args: Schema.Json) {
  const call = yield* decodeRead({ name, arguments: args });
  assert(
    call.name !== "list_comment_threads" &&
      call.name !== "get_comment_thread" &&
      call.name !== "list_comment_thread_authors",
  );

  return yield* executeServerReadTool(call, design);
});

const read = Effect.fnUntraced(function* (name: string, args: Schema.Json) {
  return yield* readFrom(yield* fixture, name, args);
});

const search = (filter: Schema.JsonObject) => read("find_nodes", { filters: [filter] });

describe("remote edits after the room normalizes them", () => {
  it("keeps an edited value and detaches its token", async () => {
    const design = await Effect.runPromise(
      Effect.gen(function* () {
        const filled = yield* edit(
          yield* fixture,
          "update_styles",
          style("pill", { backgroundColor: "#ff0000", borderRadius: 3 }),
        );

        return yield* edit(filled, "update_styles", style("label", { fontSize: 11 }));
      }),
    );

    const pill = layerIn(design, "pill");
    assert.strictEqual(pill.fill, "#ff0000");
    assert.strictEqual(pill.radius, 3);
    assert.isUndefined(pill.fillToken);
    assert.isUndefined(pill.numberBindings);
    assert.strictEqual(layerIn(design, "label").fontSize, 11);
    assert.strictEqual(layerIn(design, "copy").fill, "#ff0000");
    assert.strictEqual(layerIn(design, "copy/label").fontSize, 11);
  });

  it("stores instance edits as overrides that outlive token and main component edits", async () => {
    const design = await Effect.runPromise(
      Effect.gen(function* () {
        let current = yield* fixture;
        current = yield* edit(current, "update_styles", style("copy", { opacity: 0.5 }));
        current = yield* edit(
          current,
          "update_styles",
          style("copy", { backgroundColor: "#010203" }),
        );
        current = yield* edit(
          current,
          "update_styles",
          style("copy/label", { color: "#0000ff", fontSize: 9 }),
        );
        current = yield* edit(current, "set_text_content", {
          updates: [
            { nodeId: "copy/label", html: "Mine" },
            { nodeId: "label", html: "Theirs" },
          ],
        });

        return yield* edit(current, "set_tokens", {
          updates: [{ kind: "color", id: "brand", value: "#00ff00" }],
        });
      }),
    );

    const copy = layerIn(design, "copy");
    const label = layerIn(design, "copy/label");
    assert.strictEqual(layerIn(design, "pill").fill, "#00ff00");
    assert.strictEqual(copy.fill, "#010203");
    assert.strictEqual(copy.opacity, 0.5);
    assert.strictEqual(label.fill, "#0000ff");
    assert.strictEqual(label.fontSize, 9);
    assert.strictEqual(label.text, "Mine");
    assert.strictEqual(layerIn(design, "label").text, "Theirs");
  });

  describe("duplicate_nodes", () => {
    const pages = Effect.gen(function* () {
      const design = yield* fixture;
      const [first] = design.pages;

      const second = {
        ...first,
        id: PageId.make("second"),
        name: "Second",
        layers: [newLayer(id("shelf"), "Frame", { ...box, width: 300 })],
      };

      return { ...design, pages: [first, second] } satisfies DesignFile;
    });

    const duplicated = Schema.decodeUnknownSync(
      Schema.Struct({
        duplicates: Schema.Array(Schema.Struct({ sourceId: Schema.String, nodeId: Schema.String })),
      }),
    );

    /** Duplicate, store and reload the room, then find each copy where the room keeps it. */
    const copies = (args: Schema.Json) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const design = yield* pages;
          const call = yield* decodeEdit({ name: "duplicate_nodes", arguments: args });
          assert(call.name !== "set_comment_thread_status");
          const plan = yield* planServerEditTool(call, design);
          assert(plan.kind === "commit");
          const stored = normalizeReplica(designToReplica(plan.design));

          return duplicated(plan.data).duplicates.map(({ sourceId, nodeId }) => {
            const page = stored.pages.find(({ layers }) =>
              layers.some((item) => item.id === nodeId),
            );

            const layer = page?.layers.find((item) => item.id === nodeId);

            return {
              sourceId,
              page: page?.name,
              parent: layer?.parent,
              children: page?.layers.filter((item) => item.parent === nodeId).length,
            };
          });
        }),
      );

    it("copies into a frame and onto the canvas of another page", async () => {
      const rootNodeId = await Effect.runPromise(
        pages.pipe(
          Effect.flatMap((design) => readFrom(design, "get_basic_info", { pageId: "second" })),
          Effect.map(
            ({ data }) =>
              Schema.decodeUnknownSync(
                Schema.Struct({ page: Schema.Struct({ rootNodeId: Schema.String }) }),
              )(data).page.rootNodeId,
          ),
        ),
      );

      assert.deepEqual(await copies({ nodeIds: ["flow"], parentId: "shelf" }), [
        { sourceId: "flow", page: "Second", parent: id("shelf"), children: 1 },
      ]);
      assert.deepEqual(await copies({ nodeIds: ["flow", "shelf"], parentId: rootNodeId }), [
        { sourceId: "flow", page: "Second", parent: null, children: 1 },
        { sourceId: "shelf", page: "Second", parent: null, children: 0 },
      ]);
      assert.deepEqual(await copies({ nodeIds: ["flow", "shelf"], parentId: null }), [
        { sourceId: "flow", page: "Main", parent: null, children: 1 },
        { sourceId: "shelf", page: "Main", parent: null, children: 0 },
      ]);
    });

    it("needs a browser to copy a filling layer out of its container, like move_nodes", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const design = yield* pages;
          const [first, ...rest] = design.pages;

          const layers = first.layers.map((layer) =>
            layer.id === "chip"
              ? { ...layer, widthSizing: { mode: "fill" as const, min: null, max: null } }
              : layer,
          );

          const filling: DesignFile = { ...design, pages: [{ ...first, layers }, ...rest] };

          return {
            out: yield* Effect.flip(
              edit(filling, "duplicate_nodes", { nodeIds: ["chip"], parentId: "board" }),
            ),
            moved: yield* Effect.flip(
              edit(filling, "move_nodes", { moves: [{ nodeId: "chip", parentId: "board" }] }),
            ),
            beside: yield* edit(filling, "duplicate_nodes", { nodeIds: ["chip"] }),
          };
        }),
      );

      assert.instanceOf(result.out, BrowserRequired);
      assert.instanceOf(result.moved, BrowserRequired);

      const row = result.beside.pages[0].layers.filter((layer) => layer.parent === "flow");

      assert.deepEqual(
        row.map((layer) => layer.widthSizing?.mode),
        ["fill", "fill"],
      );
    });
  });

  it("reads and updates saved layer exports, propagating main exports and keeping instance overrides", async () => {
    const mainRows: readonly LayerExport[] = [
      { format: "png", size: { kind: "scale", value: 2 }, suffix: "@2x", colorSpace: "srgb" },
      { format: "pdf", quality: "high" },
    ];

    const instanceRows: readonly LayerExport[] = [
      { format: "webp", size: { kind: "width", pixels: 512 }, suffix: "-thumb" },
    ];

    const { design, info } = await Effect.runPromise(
      Effect.gen(function* () {
        let current = yield* fixture;
        current = yield* edit(current, "set_exports", {
          updates: [{ nodeIds: ["pill"], exports: mainRows }],
        });
        current = yield* edit(current, "set_exports", {
          updates: [{ nodeIds: ["copy"], exports: instanceRows }],
        });

        const nodeInfo = yield* readFrom(current, "get_node_info", { nodeIds: ["pill", "copy"] });

        return { design: current, info: nodeInfo };
      }),
    );

    assert.deepEqual(layerIn(design, "pill").exports, mainRows);
    assert.deepEqual(layerIn(design, "copy").exports, instanceRows);

    const decodedNodes = Schema.decodeUnknownSync(
      Schema.Array(Schema.Struct({ exports: Schema.optionalKey(LayerExports) })),
    )(info.data.nodes);

    assert.deepEqual(decodedNodes[0]?.exports, mainRows);
    assert.deepEqual(decodedNodes[1]?.exports, instanceRows);

    const afterReset = await Effect.runPromise(
      edit(design, "reset_overrides", { nodeIds: ["copy"], keys: ["exports"] }),
    );

    assert.deepEqual(layerIn(afterReset, "copy").exports, mainRows);

    const cleared = await Effect.runPromise(
      edit(afterReset, "set_exports", { updates: [{ nodeIds: ["pill"], exports: [] }] }),
    );

    assert.deepEqual(layerIn(cleared, "pill").exports, []);
    assert.deepEqual(layerIn(cleared, "copy").exports, []);
  });
});

describe("remote calls that need a browser", () => {
  it("says so instead of guessing", async () => {
    const results = await Promise.all([
      attempt("move_nodes", { moves: [{ nodeId: "board", parentId: "flow" }] }),
      attempt("update_styles", style("board", { outline: "1px solid hwb(0 0% 0%)" })),
      attempt("set_text_content", { updates: [{ nodeId: "label", html: "&NotEqualTilde;" }] }),
      failure(search({ styleName: "backgroundImage" })),
      failure(search({ styleValue: "hwb(0 0% 0%)" })),
      failure(read("get_font_family_info", { family: "Roboto" })),
    ]);

    for (const error of results) assert.instanceOf(error, BrowserRequired);
  });

  it("reports bundled Paper Mono static weights without a browser", async () => {
    const single = await Effect.runPromise(read("get_font_family_info", { family: "Paper Mono" }));

    assert.deepEqual(single.data, {
      family: "Paper Mono",
      source: "web",
      faces: [100, 200, 300, 400, 500, 600, 700, 800].map((weight) => ({
        style: "normal",
        weight: String(weight),
      })),
      localFontsChecked: false,
    });

    const batch = await Effect.runPromise(
      read("get_font_family_info", { familyNames: ["Paper Mono", "Inter"] }),
    );

    assert.deepEqual(batch.data, {
      fontsPerFamily: {
        "Paper Mono": single.data,
        Inter: {
          family: "Inter Variable",
          source: "web",
          faces: [
            { style: "normal", weight: "100 900" },
            { style: "italic", weight: "100 900" },
          ],
          localFontsChecked: false,
        },
      },
      errors: {},
      localFontsChecked: false,
    });
  });

  it("still rejects an invalid request as invalid", async () => {
    const results = await Promise.all([
      attempt("move_nodes", { moves: [{ nodeId: "flow", parentId: "chip" }] }),
      attempt("update_styles", style("board", { outline: "1px solid nonsense" })),
      attempt("set_text_content", { updates: [{ nodeId: "label", html: "<b>x</b>" }] }),
    ]);

    assert.instanceOf(results[0], RemoteInvalidEdit);
    assert.instanceOf(results[1], RemoteInvalidStyle);
    assert.instanceOf(results[2], RemoteInvalidEdit);
  });

  it("searches other styles in a document that contains shaders", async () => {
    const { data } = await Effect.runPromise(search({ styleValue: "#114488" }));

    assert.strictEqual(data.total, 4);
  });

  it("reads and writes gradient mixing, hints, and radial radii via update_styles, get_node_info, and find_nodes", async () => {
    const updated = await Effect.runPromise(
      Effect.gen(function* () {
        let current = yield* fixture;

        current = yield* edit(
          current,
          "update_styles",
          style("pill", {
            backgroundImage:
              "radial-gradient(25px 20px at 50% 25% in oklab, #112233 0%, 28.91%, #ffd680 100%)",
          }),
        );

        current = yield* edit(current, "create_artboard", {
          name: "GradientBoard",
          styles: {
            width: "120px",
            height: "80px",
            left: "500px",
            backgroundImage: "linear-gradient(90deg in oklch, #ff0000 0%, #0000ff 100%)",
          },
        });

        return current;
      }),
    );

    const pill = layerIn(updated, "pill");

    // pill is 100x40 in fixture, so 25px = 25%, 20px = 50%
    assert.deepStrictEqual(pill.fill, {
      kind: "radial",
      radius: { x: 25, y: 50 },
      x: 50,
      y: 25,
      mix: "oklab",
      stops: [
        { position: 0, color: "#112233", opacity: 1, hint: 28.91 },
        { position: 100, color: "#ffd680", opacity: 1 },
      ],
    });

    const info = await Effect.runPromise(readFrom(updated, "get_node_info", { nodeIds: ["pill"] }));

    const infoNodes = Schema.decodeUnknownSync(
      Schema.Array(Schema.Struct({ fill: Schema.Unknown })),
    )(info.data.nodes);

    assert.deepStrictEqual(infoNodes[0]?.fill, pill.fill);

    const found = await Effect.runPromise(
      readFrom(updated, "find_nodes", {
        nodeId: "pill",
        filters: [
          { styleName: "backgroundImage", styleValue: "*25% 50% at 50% 25% in oklab*28.91%*" },
        ],
      }),
    );

    assert.strictEqual(found.data.total, 1);

    const unsupportedMix = await attempt(
      "update_styles",
      style("pill", { backgroundImage: "linear-gradient(in lab, #ff0000, #0000ff)" }),
    );

    const browserColor = await attempt(
      "update_styles",
      style("pill", { backgroundImage: "linear-gradient(in oklab, hwb(0 0% 0%), #0000ff)" }),
    );

    assert.instanceOf(unsupportedMix, RemoteInvalidStyle);
    assert.instanceOf(browserColor, BrowserRequired);
  });

  it("updates, inspects and searches baseline alignment on flex rows identically to the editor", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;
        const first = yield* edit(base, "update_styles", style("flow", { alignItems: "baseline" }));

        const foundFirst = yield* readFrom(first, "find_nodes", {
          filters: [{ styleName: "alignItems", styleValue: "baseline" }],
        });

        const last = yield* edit(
          first,
          "update_styles",
          style("flow", { "align-items": "last baseline" }),
        );

        const info = yield* readFrom(last, "get_node_info", { nodeIds: ["flow"] });

        const foundLast = yield* readFrom(last, "find_nodes", {
          filters: [{ styleName: "align-items", styleValue: "last baseline" }],
        });

        const normalized = yield* edit(
          last,
          "update_styles",
          style("flow", { alignItems: "first baseline" }),
        );

        const rejected = yield* Effect.flip(
          edit(last, "update_styles", style("board", { alignItems: "baseline" })),
        );

        return { first, foundFirst, last, info, foundLast, normalized, rejected };
      }),
    );

    assert.strictEqual(layerIn(result.first, "flow").layout?.align, "baseline");
    assert.strictEqual(result.foundFirst.data.total, 1);
    assert.strictEqual(layerIn(result.last, "flow").layout?.align, "last baseline");
    assert.strictEqual(result.foundLast.data.total, 1);
    assert.strictEqual(layerIn(result.normalized, "flow").layout?.align, "baseline");
    assert.instanceOf(result.rejected, RemoteInvalidStyle);
    const nodes = result.info.data.nodes;
    assert.isArray(nodes);
    assert.strictEqual(JSON.stringify(nodes).includes('"align":"last baseline"'), true);
  });

  it("lists, creates, updates, deletes, and validates all 11 Tailwind v4 token kinds via MCP", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;

        const created = yield* edit(base, "create_tokens", {
          tokens: [
            { kind: "color", name: "Emerald", value: "#10b981" },
            { kind: "opacity", name: "muted", value: 50 },
            { kind: "radius", name: "md", value: 8 },
            { kind: "spacing", name: "md", value: 16 },
            { kind: "container", name: "md", value: 448 },
            { kind: "breakpoint", name: "md", value: 768 },
            { kind: "fontFamily", name: "sans", value: "Inter Variable" },
            { kind: "fontWeight", name: "semibold", value: 600 },
            { kind: "fontSize", name: "lg", value: 18 },
            { kind: "lineHeight", name: "normal", value: "1.5" },
            { kind: "letterSpacing", name: "tight", value: "-2%" },
          ],
        });

        const readCall = yield* decodeRead({ name: "get_tokens", arguments: {} });
        assert(readCall.name === "get_tokens");
        const listed = yield* executeServerReadTool(readCall, created);

        const opacityToken = created.themeTokens?.find((t) => t.kind === "opacity");
        const bpToken = created.themeTokens?.find((t) => t.kind === "breakpoint");
        assert(opacityToken !== undefined && bpToken !== undefined);

        const updated = yield* edit(created, "set_tokens", {
          updates: [
            { kind: "opacity", id: opacityToken.id, name: "subtle", value: 25 },
            { kind: "breakpoint", id: bpToken.id, delete: true },
          ],
        });

        const badOpacity = yield* Effect.flip(
          decodeEdit({
            name: "create_tokens",
            arguments: { tokens: [{ kind: "opacity", name: "too-high", value: 150 }] },
          }),
        );

        const badWeight = yield* Effect.flip(
          decodeEdit({
            name: "create_tokens",
            arguments: { tokens: [{ kind: "fontWeight", name: "bad", value: 0 }] },
          }),
        );

        const dupName = yield* Effect.flip(
          edit(created, "create_tokens", {
            tokens: [{ kind: "spacing", name: "MD", value: 20 }],
          }),
        );

        return { created, listed, updated, badOpacity, badWeight, dupName };
      }),
    );

    assert.strictEqual(result.created.themeTokens?.length, 10);
    assert.strictEqual(result.created.colorTokens?.length, 2);
    const listedThemeTokens = result.listed.data.themeTokens;
    assert(Array.isArray(listedThemeTokens));
    assert.strictEqual(listedThemeTokens.length, 10);
    assert.strictEqual(result.updated.themeTokens?.length, 9);
    const updatedOpacity = result.updated.themeTokens?.find((t) => t.kind === "opacity");
    assert.strictEqual(updatedOpacity?.name, "subtle");
    assert.strictEqual(updatedOpacity?.value, 25);
    assert.isUndefined(result.updated.themeTokens?.find((t) => t.kind === "breakpoint"));
    assert.isDefined(result.badOpacity);
    assert.isDefined(result.badWeight);
    assert.instanceOf(result.dupName, RemoteInvalidEdit);
  });

  it("updates, inspects and searches per-fill blend modes and per-side border visibility", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;

        const blended = yield* edit(
          base,
          "update_styles",
          style("pill", {
            backgroundImage: "linear-gradient(#ff8080, #ff8080), linear-gradient(#80c0ff, #80c0ff)",
            backgroundBlendMode: "multiply, normal",
            borderTop: "6px solid #112233",
            borderBottom: "4px dashed #445566",
            borderLeft: "2px dotted #778899",
          }),
        );

        const hiddenTop = yield* edit(
          blended,
          "update_styles",
          style("pill", { borderTop: "none" }),
        );

        const foundBlend = yield* readFrom(hiddenTop, "find_nodes", {
          filters: [{ styleName: "backgroundBlendMode", styleValue: "multiply, normal" }],
        });

        const foundTopColor = yield* readFrom(hiddenTop, "find_nodes", {
          filters: [{ styleName: "borderTopColor", styleValue: "#112233" }],
        });

        const foundBottomColor = yield* readFrom(hiddenTop, "find_nodes", {
          filters: [{ styleName: "borderBottomColor", styleValue: "#445566" }],
        });

        return { blended, hiddenTop, foundBlend, foundTopColor, foundBottomColor };
      }),
    );

    const pill = layerIn(result.hiddenTop, "pill");
    const copy = layerIn(result.hiddenTop, "copy");
    assert.strictEqual(pill.fillBlendMode, "multiply");
    assert.strictEqual(copy.fillBlendMode, "multiply");
    assert.strictEqual(pill.border?.visible, false);
    assert.strictEqual(pill.border?.width, 6);
    assert.strictEqual(copy.border?.visible, false);
    assert.strictEqual(result.foundBlend.data.total, 2);
    assert.strictEqual(result.foundTopColor.data.total, 0);
    assert.strictEqual(result.foundBottomColor.data.total, 2);
  });

  it("reads, sets, and resets border, radius, outline, shadows, filters, and layout overrides on instances", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        let current = yield* fixture;

        // Give main component a border, radius, outline, shadow, filter, and flex row layout.
        current = yield* edit(
          current,
          "update_styles",
          style("pill", {
            border: "2px solid #1f2937",
            borderRadius: "12px",
            outline: "1px solid #475569",
            boxShadow: "0px 2px 6px rgba(0, 0, 0, 0.2)",
            filter: "blur(1px)",
            display: "flex",
            flexDirection: "row",
            padding: "8px 14px",
            gap: "6px",
          }),
        );

        // Override styles on the instance via update_styles.
        current = yield* edit(
          current,
          "update_styles",
          style("copy", {
            border: "4px dashed #dc2626",
            borderRadius: "24px",
            outline: "2px solid #2563eb",
            boxShadow:
              "0px 6px 16px rgba(0, 0, 0, 0.4), inset 0px 1px 2px rgba(255, 255, 255, 0.5)",
            filter: "blur(3px)",
            paddingBlock: "16px",
            paddingInline: "24px",
          }),
        );

        // Update main component gap and border: instance keeps its overrides AND follows gap!
        current = yield* edit(
          current,
          "update_styles",
          style("pill", { border: "3px solid #0f766e", gap: "18px" }),
        );

        const afterStyleOverrides = current;
        const info = yield* readFrom(current, "get_node_info", { nodeIds: ["copy"] });

        // Explicitly remove border via update_props overrides: { pill: { border: null } }.
        const removedBorder = yield* edit(current, "update_props", {
          updates: [{ nodeId: "copy", overrides: { pill: { border: null } } }],
        });

        const infoRemoved = yield* readFrom(removedBorder, "get_node_info", { nodeIds: ["copy"] });

        // Reset border and layout overrides, then reset all overrides.
        const resetPartial = yield* edit(removedBorder, "reset_overrides", {
          nodeIds: ["copy"],
          keys: ["border", "layout"],
        });

        const resetAll = yield* edit(resetPartial, "reset_overrides", { nodeIds: ["copy"] });

        return { afterStyleOverrides, info, removedBorder, infoRemoved, resetPartial, resetAll };
      }),
    );

    const copy = layerIn(result.afterStyleOverrides, "copy");
    assert.strictEqual(copy.border?.width, 4);
    assert.strictEqual(copy.border?.style, "dashed");
    assert.strictEqual(copy.border?.color, "#dc2626");
    assert.strictEqual(copy.radius, 24);
    assert.strictEqual(copy.outline?.color, "#2563eb");
    assert.lengthOf(copy.shadows ?? [], 2);
    assert.strictEqual(copy.filters?.[0]?.kind, "blur");
    assert.strictEqual(copy.filters?.[0]?.value, 3);
    assert.strictEqual(copy.layout?.padding, 16);
    assert.deepEqual(copy.layout?.paddingSides, { right: 24, bottom: 16, left: 24 });
    // Unedited gap followed main component update!
    assert.strictEqual(copy.layout?.gap, 18);

    // get_node_info exposes overrides map including explicit null removals.
    assert.strictEqual(JSON.stringify(result.info.data.nodes).includes('"overrides"'), true);
    assert.isUndefined(layerIn(result.removedBorder, "copy").border);
    const pillId = layerIn(result.removedBorder, "pill").id;
    assert.strictEqual(layerIn(result.removedBorder, "copy").overrides?.[pillId]?.border, null);
    assert.strictEqual(
      JSON.stringify(result.infoRemoved.data.nodes).includes('"border":null'),
      true,
    );

    // Partial reset restored main's border and padding while keeping radius/outline/shadows/filters.
    const partial = layerIn(result.resetPartial, "copy");
    assert.strictEqual(partial.border?.color, "#0f766e");
    assert.strictEqual(partial.layout?.padding, 8);
    assert.strictEqual(partial.radius, 24);
    assert.strictEqual(partial.outline?.color, "#2563eb");

    // Full reset restored every field to main.
    const allReset = layerIn(result.resetAll, "copy");
    assert.strictEqual(allReset.radius, 12);
    assert.strictEqual(allReset.outline?.color, "#475569");
    assert.isUndefined(allReset.overrides);
  });
});

const slotProps = (slot: string, value: Schema.JsonObject) => ({
  updates: [{ nodeId: "copy", overrides: { [slot]: value } }],
});

describe("remote edits of a component instance", () => {
  const inert = [
    { border: "none" },
    { borderStyle: "none" },
    { borderWidth: "0px" },
    { outline: "none" },
    { boxShadow: "none" },
    { filter: "none" },
    { flexWrap: "nowrap" },
  ] as const;

  /** The main is a plain flex row, so there is no border, outline, shadow or filter to remove. */
  const flowing = Effect.gen(function* () {
    return yield* edit(yield* fixture, "update_styles", style("pill", { display: "flex" }));
  });

  it.each(inert)("accepts %j when there is nothing to remove", async (styles) => {
    const { alone, batch } = await Effect.runPromise(
      Effect.gen(function* () {
        const design = yield* flowing;

        return {
          alone: yield* edit(design, "update_styles", style("copy", styles)),
          batch: yield* edit(
            design,
            "update_styles",
            style("copy", { ...styles, borderRadius: "20px" }),
          ),
        };
      }),
    );

    assert.isUndefined(layerIn(alone, "copy").overrides);
    assert.strictEqual(layerIn(batch, "copy").radius, 20);
    assert.deepEqual(layerIn(batch, "copy").overrides, { [id("pill")]: { radius: 20 } });
  });

  it("shows the same after update_props as after update_styles", async () => {
    const { styled, slotted, cleared } = await Effect.runPromise(
      Effect.gen(function* () {
        const design = yield* flowing;

        const none = {
          border: null,
          outline: null,
          shadows: { shadows: [] },
          filters: [],
          layout: { wrap: null },
        };

        const byStyles = yield* edit(
          design,
          "update_styles",
          style("copy", {
            border: "none",
            outline: "none",
            boxShadow: "none",
            filter: "none",
            flexWrap: "nowrap",
            borderRadius: "20px",
          }),
        );

        const byProps = yield* edit(
          design,
          "update_props",
          slotProps("copy", { ...none, radius: 20 }),
        );

        const bordered = yield* edit(
          design,
          "update_styles",
          style("pill", { border: "2px solid #ff0000" }),
        );

        return {
          styled: byStyles,
          slotted: byProps,
          cleared: [
            yield* edit(bordered, "update_styles", style("copy", { border: "none" })),
            yield* edit(bordered, "update_props", slotProps("copy", { border: null })),
          ],
        };
      }),
    );

    for (const design of [styled, slotted]) {
      const copy = layerIn(design, "copy");
      assert.isUndefined(copy.border);
      assert.isUndefined(copy.outline);
      assert.lengthOf(copy.shadows ?? [], 0);
      assert.lengthOf(copy.filters ?? [], 0);
      assert.isUndefined(copy.layout?.wrap);
      assert.strictEqual(copy.radius, 20);
    }

    for (const design of cleared) {
      const { border } = layerIn(design, "copy");
      assert.isTrue(border === undefined || border.enabled === false);
      assert.isDefined(layerIn(design, "copy").overrides?.[id("pill")]);
    }
  });

  it("adds to the layout overrides of an earlier call", async () => {
    const design = await Effect.runPromise(
      Effect.gen(function* () {
        const spaced = yield* edit(
          yield* flowing,
          "update_props",
          slotProps("pill", { layout: { gap: 9 } }),
        );

        return yield* edit(
          spaced,
          "update_props",
          slotProps("pill", { layout: { padding: { padding: 7 } } }),
        );
      }),
    );

    assert.deepEqual(layerIn(design, "copy").overrides, {
      [id("pill")]: { layout: { gap: 9, padding: { padding: 7 } } },
    });
  });

  it("follows a variable set through an override, and a changed variable is no override", async () => {
    const { wider, plain } = await Effect.runPromise(
      Effect.gen(function* () {
        const design = yield* flowing;

        const tokens = {
          updates: [{ kind: "number", id: "space", value: 30 }],
        };

        const linked = yield* edit(design, "update_props", {
          updates: [
            {
              nodeId: "copy",
              overrides: { pill: { layout: { gap: 1 }, numberBindings: { gap: "space" } } },
            },
          ],
        });

        return {
          wider: yield* edit(linked, "set_tokens", tokens),
          plain: yield* edit(design, "set_tokens", tokens),
        };
      }),
    );

    assert.strictEqual(layerIn(wider, "copy").layout?.gap, 30);
    assert.strictEqual(layerIn(wider, "copy").numberBindings?.gap, "space");
    assert.strictEqual(layerIn(plain, "copy").radius, 30);
    assert.strictEqual(layerIn(plain, "copy").numberBindings?.radius, "space");
    assert.isUndefined(layerIn(plain, "copy").overrides);
  });

  it("supports relative percentage width/height on child layers in update_styles, find_nodes, get_node_info and move_nodes", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;

        const updated = yield* edit(
          base,
          "update_styles",
          style("chip", { width: "50%", height: "33.5%" }),
        );

        const found = yield* readFrom(updated, "find_nodes", {
          filters: [{ styleName: "width", styleValue: "50%" }],
        });

        const info = yield* readFrom(updated, "get_node_info", { nodeIds: ["chip"] });

        const moveNeedsBrowser = yield* Effect.flip(
          edit(updated, "move_nodes", {
            moves: [{ nodeId: "chip", parentId: null }],
          }),
        );

        const rejectedRoot = yield* Effect.flip(
          edit(base, "update_styles", style("board", { width: "50%" })),
        );

        return { updated, found, info, moveNeedsBrowser, rejectedRoot };
      }),
    );

    assert.deepStrictEqual(layerIn(result.updated, "chip").widthSizing, {
      mode: "relative",
      percent: 50,
      min: null,
      max: null,
    });
    assert.deepStrictEqual(layerIn(result.updated, "chip").heightSizing, {
      mode: "relative",
      percent: 33.5,
      min: null,
      max: null,
    });
    assert.strictEqual(result.found.data.total, 1);
    assert.strictEqual(JSON.stringify(result.info.data.nodes).includes('"mode":"relative"'), true);
    // Reparenting a relative child on the hosted server defers to the browser layout engine.
    assert.instanceOf(result.moveNeedsBrowser, BrowserRequired);
    assert.instanceOf(result.rejectedRoot, RemoteInvalidStyle);
  });

  it("supports proportional scale pins via left/right percentage update_styles and find_nodes", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;

        const updated = yield* edit(
          base,
          "update_styles",
          style("chip", { left: "10%", right: "60%" }),
        );

        const found = yield* readFrom(updated, "find_nodes", {
          filters: [{ styleName: "right", styleValue: "60%" }],
        });

        const rejectedRoot = yield* Effect.flip(
          edit(base, "update_styles", style("board", { left: "10%", right: "60%" })),
        );

        return { updated, found, rejectedRoot };
      }),
    );

    assert.deepStrictEqual(layerIn(result.updated, "chip").pins, {
      horizontal: "scale",
      vertical: "start",
      shares: { horizontal: { start: 10, end: 60 } },
    });
    assert.strictEqual(layerIn(result.updated, "chip").x, 10);
    assert.strictEqual(layerIn(result.updated, "chip").width, 30);
    assert.strictEqual(result.found.data.total, 1);
    assert.instanceOf(result.rejectedRoot, RemoteInvalidStyle);
  });

  it("gives the same result whatever the order of a parent and its child in one call", async () => {
    const [childFirst, parentFirst] = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;
        const child = { nodeIds: ["chip"], styles: { left: "10%", right: "60%" } };
        const parent = { nodeIds: ["flow"], styles: { width: "200px" } };

        return yield* Effect.forEach(
          [
            [child, parent],
            [parent, child],
          ],
          (updates) => edit(base, "update_styles", { updates }),
        );
      }),
    );

    for (const design of [childFirst, parentFirst]) {
      assert.isDefined(design);
      const { x, width } = layerIn(design, "chip");
      assert.deepStrictEqual([x, width], [20, 60]);
    }
  });

  it("fixes a stack that fits its content at the saved size when a child becomes Relative", async () => {
    const stack = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;

        const [first, ...rest] = base.pages;

        const layers = first.layers.map((layer) =>
          layer.id === "flow"
            ? { ...layer, widthSizing: { mode: "hug" as const, min: null, max: null } }
            : layer,
        );

        const fitted: DesignFile = { ...base, pages: [{ ...first, layers }, ...rest] };
        const updated = yield* edit(fitted, "update_styles", style("chip", { width: "50%" }));

        return [layerIn(fitted, "flow"), layerIn(updated, "flow")] as const;
      }),
    );

    assert.strictEqual(stack[0].widthSizing?.mode, "hug");
    assert.strictEqual(stack[1].widthSizing?.mode, "fixed");
    assert.strictEqual(stack[1].width, stack[0].width);
  });

  it("follows a typed token set through an override, and names no token of another kind", async () => {
    const { linked, wrongKind } = await Effect.runPromise(
      Effect.gen(function* () {
        const design = yield* edit(yield* flowing, "create_tokens", {
          tokens: [{ kind: "spacing", name: "roomy", value: 18 }],
        });

        const gap = design.themeTokens?.[0]?.id ?? "";
        const link = (key: string) => slotProps("pill", { tokenBindings: { [key]: gap } });

        return {
          linked: yield* edit(design, "update_props", link("gap")),
          wrongKind: yield* Effect.isFailure(edit(design, "update_props", link("radius"))),
        };
      }),
    );

    assert.strictEqual(layerIn(linked, "copy").layout?.gap, 18);
    assert.isDefined(layerIn(linked, "copy").tokenBindings?.gap);
    assert.isUndefined(layerIn(linked, "pill").tokenBindings);
    assert.isTrue(wrongKind);
  });

  it("reads and sets color token links on borders, outlines, shadows, and page fills via MCP", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;

        const withStyle = yield* edit(base, "update_styles", {
          updates: [
            {
              nodeIds: ["chip"],
              styles: {
                border: "2px solid var(--color-brand)",
                outline: "1px solid var(--color-brand, color(display-p3 1 0 0))",
                boxShadow: "0px 2px 6px var(--color-brand, rgb(17, 68, 136))",
              },
            },
          ],
        });

        const withPage = yield* edit(withStyle, "update_pages", {
          updates: [
            {
              pageId: base.activePageId,
              fill: { color: "#000000", colorToken: "brand", opacity: 1 },
            },
          ],
        });

        const info = yield* readFrom(withPage, "get_node_info", { nodeIds: ["chip"] });
        const found = yield* readFrom(withPage, "find_nodes", { tokenId: "brand" });
        const basic = yield* readFrom(withPage, "get_basic_info", {});

        const badPage = yield* Effect.isFailure(
          edit(withPage, "update_pages", {
            updates: [
              {
                pageId: base.activePageId,
                fill: { color: "#000000", colorToken: "missing", opacity: 1 },
              },
            ],
          }),
        );

        return { withPage, info: info.data, found: found.data, basic: basic.data, badPage };
      }),
    );

    const chip = layerIn(result.withPage, "chip");
    assert.strictEqual(chip.border?.color, "#114488");
    assert.strictEqual(chip.border?.colorToken, "brand");
    assert.strictEqual(chip.outline?.colorToken, "brand");
    assert.strictEqual(chip.shadows?.[0]?.colorToken, "brand");
    assert.strictEqual(result.withPage.pages[0].fill?.color, "#114488");
    assert.strictEqual(result.withPage.pages[0].fill?.colorToken, "brand");
    assert.isTrue(result.badPage);

    const infoJson = JSON.stringify(result.info);
    assert.isTrue(infoJson.includes('"border":{'));
    assert.isTrue(infoJson.includes('"outline":{'));
    assert.isTrue(infoJson.includes('"shadows[0]":{'));

    const foundJson = JSON.stringify(result.found);
    assert.isTrue(foundJson.includes('"tokenProperty":"border"'));
    assert.isTrue(foundJson.includes('"tokenProperty":"outline"'));

    const basicJson = JSON.stringify(result.basic);
    assert.isTrue(basicJson.includes('"fillBinding":{'));
    assert.isTrue(basicJson.includes('"colorToken":"brand"'));
  });

  it("reads and writes Fill, Border, Outline, Shadow, Corners, and Shaders on SVG groups while rejecting ordinary groups", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* fixture;
        const svgId = id("icon-svg");
        const glyphId = id("icon-glyph");
        const plainGroupId = id("plain-group");
        const plainRectId = id("plain-rect");

        const withSvg: DesignFile = {
          ...base,
          pages: [
            {
              ...base.pages[0],
              layers: [
                ...base.pages[0].layers,
                {
                  ...newLayer(svgId, "Frame", { x: 800, y: 0, width: 80, height: 80 }),
                  name: "Icon SVG",
                  group: true,
                  fillEnabled: false,
                  overflow: "hidden",
                },
                {
                  ...newLayer(glyphId, "Path", { x: 10, y: 10, width: 60, height: 60 }, svgId),
                  name: "Glyph",
                  fill: "#112233",
                  path: {
                    width: 60,
                    height: 60,
                    closed: true,
                    nodes: [
                      { x: 0, y: 0 },
                      { x: 60, y: 0 },
                      { x: 30, y: 60 },
                    ],
                  },
                },
                {
                  ...newLayer(plainGroupId, "Frame", { x: 920, y: 0, width: 80, height: 80 }),
                  name: "Plain Group",
                  group: true,
                },
                newLayer(
                  plainRectId,
                  "Rectangle",
                  { x: 0, y: 0, width: 40, height: 40 },
                  plainGroupId,
                ),
              ],
            },
          ],
        };

        const styled = yield* edit(withSvg, "update_styles", {
          updates: [
            {
              nodeIds: ["icon-svg"],
              styles: {
                backgroundColor: "#224466",
                border: "2px solid #cc3300",
                outline: "2px solid #00aa88",
                borderRadius: "10px 6px 4px 2px",
                boxShadow: "0px 4px 10px 0px rgba(0, 0, 0, 0.3)",
              },
            },
          ],
        });

        const found = yield* readFrom(styled, "find_nodes", {
          filters: [{ styleName: "backgroundColor", styleValue: "#224466" }],
        });

        const withShader = yield* edit(styled, "set_shader_fill", {
          nodeId: "icon-svg",
          kind: "mesh-gradient",
        });

        const rejectedPlain = yield* Effect.isFailure(
          edit(withSvg, "update_styles", {
            updates: [{ nodeIds: ["plain-group"], styles: { backgroundColor: "#224466" } }],
          }),
        );

        return { styled, found: found.data, withShader, rejectedPlain };
      }),
    );

    const styledSvg = layerIn(result.styled, "icon-svg");
    assert.strictEqual(styledSvg.fillEnabled, true);
    assert.strictEqual(styledSvg.fill, "#224466");
    assert.strictEqual(styledSvg.border?.width, 2);
    assert.strictEqual(styledSvg.outline?.width, 2);
    assert.strictEqual(styledSvg.shadows?.length, 1);
    assert.deepStrictEqual(styledSvg.radius, {
      topLeft: 10,
      topRight: 6,
      bottomRight: 4,
      bottomLeft: 2,
    });
    assert.isTrue(JSON.stringify(result.found).includes("icon-svg"));

    const shaderSvg = layerIn(result.withShader, "icon-svg");
    assert.isTrue(isShaderFill(shaderSvg.fill));
    assert.isTrue(result.rejectedPlain);
  });

  it("resizes a component instance through update_styles and update_props and resets size", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const base = yield* flowing;
        const styled = yield* edit(base, "update_styles", style("copy", { width: "260px" }));
        const propped = yield* edit(styled, "update_props", slotProps("pill", { height: 92 }));
        const info = yield* readFrom(propped, "get_node_info", { nodeIds: ["copy"] });

        const resetWidth = yield* edit(propped, "reset_overrides", {
          nodeIds: ["copy"],
          keys: ["width", "widthSizing"],
        });

        const resetAllSize = yield* edit(propped, "reset_overrides", {
          nodeIds: ["copy"],
          keys: ["size"],
        });

        return { base, styled, propped, info: info.data, resetWidth, resetAllSize };
      }),
    );

    const mainW = layerIn(result.base, "pill").width;
    const mainH = layerIn(result.base, "pill").height;
    assert.strictEqual(layerIn(result.styled, "copy").width, 260);
    assert.strictEqual(layerIn(result.styled, "pill").width, mainW);
    assert.strictEqual(layerIn(result.propped, "copy").width, 260);
    assert.strictEqual(layerIn(result.propped, "copy").height, 92);
    assert.isTrue(JSON.stringify(result.info).includes('"width":260'));
    assert.isTrue(JSON.stringify(result.info).includes('"height":92'));
    assert.strictEqual(layerIn(result.resetWidth, "copy").width, mainW);
    assert.strictEqual(layerIn(result.resetWidth, "copy").height, 92);
    assert.strictEqual(layerIn(result.resetAllSize, "copy").width, mainW);
    assert.strictEqual(layerIn(result.resetAllSize, "copy").height, mainH);
  });
});

const sizeOfCopy = (design: DesignFile) => {
  const { width, height, widthSizing, overrides } = layerIn(design, "copy");

  return { width, height, mode: widthSizing?.mode ?? "fixed", own: overrides?.[id("pill")] };
};

describe("the own size of an instance", () => {
  it("becomes Fixed with its length when pixels follow a percentage", async () => {
    const sizes = await Effect.runPromise(
      Effect.gen(function* () {
        const half = yield* edit(yield* fixture, "update_styles", style("copy", { width: "50%" }));
        const pixels = yield* edit(half, "update_styles", style("copy", { width: "210px" }));
        // The main component no longer decides the width.
        const wider = yield* edit(pixels, "update_styles", style("pill", { width: "160px" }));

        const prop = yield* edit(half, "update_props", {
          updates: [{ nodeId: "copy", overrides: { pill: { width: 210, height: 70 } } }],
        });

        return [half, pixels, wider, prop].map(sizeOfCopy);
      }),
    );

    assert.strictEqual(sizes[0]?.mode, "relative");
    assert.strictEqual(sizes[0]?.width, 50);

    for (const pixels of sizes.slice(1)) {
      assert.strictEqual(pixels.mode, "fixed");
      assert.strictEqual(pixels.width, 210);
      assert.strictEqual(pixels.own?.width, 210);
    }

    assert.strictEqual(sizes[3]?.height, 70);
  });

  it("goes away with its place when the size is reset", async () => {
    const { moved, reset } = await Effect.runPromise(
      Effect.gen(function* () {
        const sized = yield* edit(yield* fixture, "update_props", {
          updates: [{ nodeId: "copy", overrides: { label: { width: 60, offsetX: 12 } } }],
        });

        return {
          moved: sized,
          reset: yield* edit(sized, "reset_overrides", { nodeIds: ["copy"], keys: ["size"] }),
        };
      }),
    );

    assert.strictEqual(layerIn(moved, "copy/label").width, 60);
    assert.strictEqual(layerIn(moved, "copy/label").x, 12);
    assert.isUndefined(layerIn(reset, "copy").overrides);
    assert.strictEqual(layerIn(reset, "copy/label").width, 100);
    assert.strictEqual(layerIn(reset, "copy/label").x, 0);
  });
});
