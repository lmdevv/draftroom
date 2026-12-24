import { Schema } from "effect";
import { LayerId } from "@draftroom/core";

const empty = Schema.Record(Schema.String, Schema.Never);

const nodes = { nodeIds: Schema.NonEmptyArray(LayerId) };

const batch = Schema.Struct(nodes);

const positive = Schema.Finite.check(Schema.isGreaterThan(0));

const origin = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

const screenshot = Schema.Struct({
  nodeId: LayerId,
  scale: Schema.optionalKey(positive),
  region: Schema.optionalKey(
    Schema.Struct({ x: origin, y: origin, width: positive, height: positive }),
  ),
});

const tree = Schema.Struct({
  ...nodes,
  depth: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});

function tool<const Name extends string, Args extends Schema.Constraint>(
  name: Name,
  description: string,
  args: Args,
) {
  return {
    name,
    description,
    args,
    call: Schema.Struct({ name: Schema.Literal(name), arguments: args }),
  };
}

/** The MCP manifest and both ends of the editor connection use the same argument schemas. */
export const tools = [
  tool(
    "get_basic_info",
    "List the active document, current page, root layers and artboards.",
    empty,
  ),
  tool("get_selection", "Read selected layers and the viewport in canvas coordinates.", empty),
  tool(
    "get_node_info",
    "Inspect saved properties, rendered geometry and complete descendant trees.",
    batch,
  ),
  tool("get_children", "List direct children in painting order for each given node.", batch),
  tool(
    "get_tree_summary",
    "Summarize layer names, types and sizes. Depth zero returns just the requested roots.",
    tree,
  ),
  tool(
    "get_screenshot",
    "Render a visible node as a PNG at a positive scale. An optional region uses local pixel coordinates.",
    screenshot,
  ),
  tool(
    "get_jsx",
    "Read React JSX with layer IDs and inline styles (default) or Tailwind CSS classes.",
    Schema.Struct({
      nodeId: LayerId,
      styles: Schema.optionalKey(Schema.Literals(["inline", "tailwind"])),
    }),
  ),
  tool("get_computed_styles", "Read rendered CSS values and dimensions before camera zoom.", batch),
] as const;

export const ToolCall = Schema.Union(tools.map((entry) => entry.call));

export type ToolCall = typeof ToolCall.Type;

export const Query = Schema.Struct({ id: Schema.String, call: ToolCall });

export const Reply = Schema.Struct({
  id: Schema.String,
  isError: Schema.Boolean,
  data: Schema.JsonObject,
  png: Schema.optionalKey(Schema.NonEmptyString),
});

export type Reply = typeof Reply.Type;

export const Greeting = Schema.Struct({
  token: Schema.RedactedFromValue(Schema.NonEmptyString, { disallowEncode: true }),
});
