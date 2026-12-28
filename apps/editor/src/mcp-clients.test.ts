import { Redacted, Schema } from "effect";
import { expect, it } from "vitest";
import {
  formatClientInstallLink,
  formatClientSetup,
  formatStdioInstallLink,
  mcpClientIds,
} from "./mcp-clients.ts";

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

it("builds documented one-click install links for VS Code and Cursor without embedding real secrets", () => {
  const vscodeLink = formatClientInstallLink("vscode", endpoint);
  expect(vscodeLink?.label).toBe("Install in VS Code");
  expect(vscodeLink?.href.startsWith("vscode:mcp/install?")).toBe(true);

  const vscodePayload = decodeJson(
    decodeURIComponent((vscodeLink?.href ?? "").slice("vscode:mcp/install?".length)),
  );

  expect(vscodePayload).toEqual({
    name: "draftroom",
    type: "http",
    url: endpoint,
    headers: { Authorization: "Bearer <token>" },
  });

  const cursorLink = formatClientInstallLink("cursor", endpoint);
  expect(cursorLink?.label).toBe("Install in Cursor");

  const cursorUrl = new URL(cursorLink?.href ?? "");
  expect(cursorUrl.protocol).toBe("cursor:");
  expect(cursorUrl.hostname).toBe("anysphere.cursor-deeplink");
  expect(cursorUrl.pathname).toBe("/mcp/install");
  expect(cursorUrl.searchParams.get("name")).toBe("draftroom");

  const cursorPayload = decodeJson(
    Buffer.from(cursorUrl.searchParams.get("config") ?? "", "base64").toString("utf8"),
  );

  expect(cursorPayload).toEqual({
    url: endpoint,
    headers: { Authorization: "Bearer <token>" },
  });

  expect(formatClientInstallLink("claude-code", endpoint)).toBeUndefined();
  expect(formatClientInstallLink("codex", endpoint)).toBeUndefined();
  expect(formatClientInstallLink("http", endpoint)).toBeUndefined();

  const stdioVscode = formatStdioInstallLink("vscode", "/usr/local/bin/draftroom");

  expect(
    decodeJson(decodeURIComponent(stdioVscode.href.slice("vscode:mcp/install?".length))),
  ).toEqual({
    name: "draftroom",
    type: "stdio",
    command: "/usr/local/bin/draftroom",
    args: ["mcp"],
  });
});
