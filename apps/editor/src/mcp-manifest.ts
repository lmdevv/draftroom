import type { Schema } from "effect";
import { ToolSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import {
  describeMcpToolSpec,
  FileCall,
  isEditToolName,
  mcpInstructions,
  mcpServerInfo,
  ReadCall,
  sanitizeClientField,
  ToolCall,
  editTools,
  fileTools,
  tools,
  type SessionMode,
} from "@draftroom/core";

export { isEditToolName, mcpInstructions, mcpServerInfo, sanitizeClientField };

function describeTool(
  entry: (typeof tools)[number] | (typeof editTools)[number] | (typeof fileTools)[number],
  readOnlyHint: boolean,
): Tool {
  return ToolSchema.parse(describeMcpToolSpec(entry, readOnlyHint));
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
  describeTool(entry, entry.name === "list_files" || entry.name === "list_resources"),
);

/** Permission manifest and call decoder lookup shared across MCP server transports. */
export const mcpPermissions = {
  "read-only": { manifest: readOnlyManifest, schema: ReadCall },
  editing: { manifest: editableManifest, schema: ToolCall },
  files: { manifest: fileManifest, schema: FileCall },
} satisfies Record<SessionMode, { manifest: readonly Tool[]; schema: Schema.Constraint }>;
