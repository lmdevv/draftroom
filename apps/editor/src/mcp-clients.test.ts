import { Redacted, Schema } from "effect";
import { expect, it } from "vitest";
import { formatClientSetup, mcpClientIds } from "./mcp-clients.ts";

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const endpoint = "http://127.0.0.1:4175/mcp";

const secret = Redacted.make("11111111-2222-3333-4444-555555555555");

it("keeps DOM previews credential-free for every supported client", () => {
  for (const id of mcpClientIds) {
    const preview = formatClientSetup(id, endpoint, null);
    expect(preview).toContain(endpoint);
    expect(preview).toContain("Bearer <token>");
    expect(preview).not.toContain("11111111-2222");
  }
});

it("emits valid JSON configurations for Cursor and VS Code", () => {
  const cursor = decodeJson(formatClientSetup("cursor", endpoint, secret));
  expect(cursor).toEqual({
    mcpServers: {
      draftroom: {
        url: endpoint,
        headers: { Authorization: "Bearer 11111111-2222-3333-4444-555555555555" },
      },
    },
  });

  const vscode = decodeJson(formatClientSetup("vscode", endpoint, secret));
  expect(vscode).toEqual({
    servers: {
      draftroom: {
        type: "http",
        url: endpoint,
        headers: { Authorization: "Bearer 11111111-2222-3333-4444-555555555555" },
      },
    },
  });
});

it("quotes shell and TOML values safely for Claude Code, Codex and Custom HTTP", () => {
  const quoted = "http://127.0.0.1:4175/mcp?tag='a'";
  const claude = formatClientSetup("claude-code", quoted, secret);
  expect(claude).toBe(
    "claude mcp add --transport http draftroom 'http://127.0.0.1:4175/mcp?tag='\"'\"'a'\"'\"'' --header 'Authorization: Bearer 11111111-2222-3333-4444-555555555555'",
  );

  const codex = formatClientSetup("codex", endpoint, secret);
  expect(codex).toBe(
    [
      "[mcp_servers.draftroom]",
      'url = "http://127.0.0.1:4175/mcp"',
      'http_headers = { Authorization = "Bearer 11111111-2222-3333-4444-555555555555" }',
    ].join("\n"),
  );

  const http = formatClientSetup("http", endpoint, secret);
  expect(http).toBe(
    "POST http://127.0.0.1:4175/mcp\nAuthorization: Bearer 11111111-2222-3333-4444-555555555555",
  );
});
