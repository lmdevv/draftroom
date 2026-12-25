import { Redacted } from "effect";

/** Supported local MCP client presets offered by the connection panel. */
export const mcpClientIds = ["claude-code", "cursor", "codex", "vscode", "http"] as const;

export type McpClientId = (typeof mcpClientIds)[number];

type McpClientSpec = {
  readonly id: McpClientId;
  readonly label: string;
  readonly hint: string;
  readonly format: (endpoint: string, bearer: string) => string;
};

function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

function jsonConfig(rootKey: "mcpServers" | "servers", endpoint: string, bearer: string) {
  const entry =
    rootKey === "servers"
      ? { type: "http", url: endpoint, headers: { Authorization: bearer } }
      : { url: endpoint, headers: { Authorization: bearer } };

  return JSON.stringify({ [rootKey]: { draftroom: entry } }, null, 2);
}

/** Client-specific setup templates for Streamable HTTP MCP connections. */
export const mcpClients: Readonly<Record<McpClientId, McpClientSpec>> = {
  "claude-code": {
    id: "claude-code",
    label: "Claude Code",
    hint: "Run this command in your terminal to connect Claude Code.",
    format: (endpoint, bearer) =>
      [
        "claude mcp add --transport http draftroom",
        shellQuote(endpoint),
        "--header",
        shellQuote("Authorization: " + bearer),
      ].join(" "),
  },
  cursor: {
    id: "cursor",
    label: "Cursor",
    hint: "Add to .cursor/mcp.json or ~/.cursor/mcp.json.",
    format: (endpoint, bearer) => jsonConfig("mcpServers", endpoint, bearer),
  },
  codex: {
    id: "codex",
    label: "Codex",
    hint: "Add to ~/.codex/config.toml.",
    format: (endpoint, bearer) =>
      [
        "[mcp_servers.draftroom]",
        "url = " + JSON.stringify(endpoint),
        "http_headers = { Authorization = " + JSON.stringify(bearer) + " }",
      ].join("\n"),
  },
  vscode: {
    id: "vscode",
    label: "VS Code",
    hint: "Add to .vscode/mcp.json.",
    format: (endpoint, bearer) => jsonConfig("servers", endpoint, bearer),
  },
  http: {
    id: "http",
    label: "Custom HTTP",
    hint: "Use Streamable HTTP with this endpoint and bearer header.",
    format: (endpoint, bearer) => "POST " + endpoint + "\nAuthorization: " + bearer,
  },
};

/**
 * Format setup instructions for one client.
 *
 * Pass `null` for DOM previews so credentials never enter rendered markup. Pass a `Redacted`
 * token only inside the clipboard copy handler.
 */
export function formatClientSetup(
  client: McpClientId,
  endpoint: string,
  token: Redacted.Redacted | null,
): string {
  const bearer = "Bearer " + (token === null ? "<token>" : Redacted.value(token));

  return mcpClients[client].format(endpoint, bearer);
}
