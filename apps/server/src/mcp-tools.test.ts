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
  LayerExports,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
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

const read = Effect.fnUntraced(function* (name: string, args: Schema.Json) {
  const call = yield* decodeRead({ name, arguments: args });
  assert(call.name !== "list_comment_threads" && call.name !== "get_comment_thread");

  return yield* executeServerReadTool(call, yield* fixture);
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

        const readCall = yield* decodeRead({
          name: "get_node_info",
          arguments: { nodeIds: ["pill", "copy"] },
        });

        assert(readCall.name !== "list_comment_threads" && readCall.name !== "get_comment_thread");
        const nodeInfo = yield* executeServerReadTool(readCall, current);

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
});
