import { Schema } from "effect";
import { ToolSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import {
  FileCall,
  ReadCall,
  ToolCall,
  editTools,
  fileTools,
  tools,
  type SessionMode,
} from "./mcp-protocol.ts";

/** Server identity advertised identically by the HTTP bridge and the stdio relay. */
export const mcpServerInfo = {
  name: "draftroom",
  version: "1.0.0",
} as const;

/** Server instructions shared between the in-app HTTP bridge and `draftroom mcp` over stdio. */
export const mcpInstructions = [
  "Draftroom is a local HTML/CSS-aligned design editor with pages, artboards, nested layers, design tokens, theme modes, reusable components, and procedural shaders.",
  "Start by calling get_basic_info and get_selection to inspect the open document, pages, artboards, and current user selection.",
  "Use get_tree_summary, get_node_info, get_computed_styles, get_tokens, get_jsx, get_jsx_component, and get_screenshot to inspect structure, resolved styles, and rendered pixels.",
  "When edit tools are enabled for the active file, make atomic edits, inspect rendered output with get_screenshot to verify your work, and call finish_working_on_nodes when done.",
  "If Draftroom Desktop is closed, ask the user to open Draftroom rather than retrying silently. First-time stdio connections default to read-only after user approval, and editing requires separate per-file approval in Draftroom's MCP panel.",
  "If a mutating call returns OutcomeUnknown after a disconnect, inspect the document before repeating the edit.",
].join(" ");

function describeTool(
  {
    name,
    description,
    args,
  }: (typeof tools)[number] | (typeof editTools)[number] | (typeof fileTools)[number],
  readOnlyHint: boolean,
): Tool {
  return ToolSchema.parse({
    name,
    description,
    annotations: { readOnlyHint, openWorldHint: false },
    inputSchema: Schema.toJsonSchemaDocument(args, { onExcessProperty: "error" }).schema,
  });
}

/** Read-only tool definitions derived directly from `mcp-protocol.ts`. */
export const readOnlyManifest: readonly Tool[] = tools.map((entry) => describeTool(entry, true));

/** Read and write tool definitions derived directly from `mcp-protocol.ts`. */
export const editableManifest: readonly Tool[] = [
  ...readOnlyManifest,
  ...editTools.map((entry) => describeTool(entry, false)),
];

/** Personal file-organization tool definitions derived directly from `mcp-protocol.ts`. */
const fileManifest: readonly Tool[] = fileTools.map((entry) =>
  describeTool(entry, entry.name === "list_files"),
);

const editToolNameSet: ReadonlySet<string> = new Set(editTools.map((entry) => entry.name));

/** Return true when `name` refers to a mutating canvas or token tool. */
export function isEditToolName(name: string): boolean {
  return editToolNameSet.has(name);
}

/** Permission manifest and call decoder lookup shared across MCP server transports. */
export const mcpPermissions = {
  "read-only": { manifest: readOnlyManifest, schema: ReadCall },
  editing: { manifest: editableManifest, schema: ToolCall },
  files: { manifest: fileManifest, schema: FileCall },
} satisfies Record<SessionMode, { manifest: readonly Tool[]; schema: Schema.Constraint }>;

/** Strip control characters and bound untrusted MCP client identity strings. */
export function sanitizeClientField(value: string | undefined, max: number): string | undefined {
  if (value === undefined) return undefined;

  const cleaned = Array.from(value, (char) => {
    const code = char.codePointAt(0) ?? 0;

    return code < 32 || code === 127 ? " " : char;
  })
    .join("")
    .trim()
    .slice(0, max);

  return cleaned.length > 0 ? cleaned : undefined;
}
