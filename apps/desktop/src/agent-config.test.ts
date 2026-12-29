import { dirname, join } from "node:path";
import { Effect, Exit } from "effect";
import { expect, it } from "vitest";
import {
  applyAgentChange,
  inspectAllAgents,
  previewAgentChange,
  type AgentConfigEnvironment,
} from "./agent-config.ts";
import { removeTomlMcpServer } from "./config-toml.ts";
import { atomicWrite, chmodPath, lstatPath, prepareDirectory, readText } from "./disk.ts";
import { makeSymlink, removeTree, tempDir } from "./host-fixture.ts";

async function writeFixtureFile(path: string, content: string) {
  await prepareDirectory(dirname(path));
  await atomicWrite(path, content);
}

it("preserves JSONC comments, indentation, trailing commas, and creates backups on add, update, and remove", async () => {
  const fakeHome = await tempDir("draftroom-agent-home ");

  try {
    const cliPath = join(fakeHome, "Draftroom Profile", "bin", "draftroom");
    const nextCliPath = join(fakeHome, "Draftroom Profile v2", "bin", "draftroom");

    const configEnv: AgentConfigEnvironment = {
      homeDir: fakeHome,
      platform: "linux",
      env: {},
      cliPath,
    };

    // Cursor JSONC with comments, 4-space indentation, and trailing comma.
    const cursorPath = join(fakeHome, ".cursor", "mcp.json");

    const originalCursor = [
      "{",
      "    // Personal MCP configuration",
      '    "mcpServers": {',
      "        /* Keep existing filesystem server intact */",
      '        "filesystem": {',
      '            "command": "npx",',
      '            "args": ["-y", "@modelcontextprotocol/server-filesystem"], // inline comment',
      "        },",
      "    },",
      "}",
      "",
    ].join("\n");

    await writeFixtureFile(cursorPath, originalCursor);

    const preview = await Effect.runPromise(previewAgentChange(configEnv, "cursor", "add"));
    expect(preview.configPath).toBe(cursorPath);
    expect(preview.willCreateBackup).toBe(true);
    expect(preview.changed).toBe(true);
    expect(preview.snippet).toContain(JSON.stringify(cliPath));

    // Preview must never modify the file on disk.
    expect(await readText(cursorPath)).toBe(originalCursor);

    const applied = await Effect.runPromise(
      applyAgentChange(configEnv, "cursor", "add", preview.expectedHash),
    );

    expect(applied.changed).toBe(true);
    expect(applied.backupPath).not.toBeNull();
    expect(await readText(applied.backupPath ?? "")).toBe(originalCursor);

    const updatedCursor = await readText(cursorPath);
    expect(updatedCursor).toContain("// Personal MCP configuration");
    expect(updatedCursor).toContain("/* Keep existing filesystem server intact */");
    expect(updatedCursor).toContain("// inline comment");
    expect(updatedCursor).toContain(JSON.stringify(cliPath));

    // Updating to a new path updates in place while preserving comments.
    const nextEnv: AgentConfigEnvironment = { ...configEnv, cliPath: nextCliPath };
    const afterChange = await Effect.runPromise(inspectAllAgents(nextEnv));
    expect(afterChange.find((entry) => entry.id === "cursor")?.state).toBe("outdated");

    const updatePreview = await Effect.runPromise(previewAgentChange(nextEnv, "cursor", "add"));
    await Effect.runPromise(applyAgentChange(nextEnv, "cursor", "add", updatePreview.expectedHash));
    const reUpdated = await readText(cursorPath);
    expect(reUpdated).toContain(JSON.stringify(nextCliPath));
    expect(reUpdated).not.toContain(JSON.stringify(cliPath));
    expect(reUpdated).toContain("// Personal MCP configuration");

    // Removing restores the existing entry cleanly without deleting comments.
    const removePreview = await Effect.runPromise(previewAgentChange(nextEnv, "cursor", "remove"));
    expect(removePreview.changed).toBe(true);

    const removed = await Effect.runPromise(
      applyAgentChange(nextEnv, "cursor", "remove", removePreview.expectedHash),
    );

    expect(removed.backupPath).not.toBeNull();
    const afterRemove = await readText(cursorPath);
    expect(afterRemove).toContain("// Personal MCP configuration");
    expect(afterRemove).toContain("/* Keep existing filesystem server intact */");
    expect(afterRemove).toContain('"filesystem"');
    expect(afterRemove).not.toContain('"draftroom"');
  } finally {
    await removeTree(fakeHome);
  }
});

it("preserves TOML comments and tables in Codex config.toml across add, update, and remove", async () => {
  const fakeHome = await tempDir("draftroom-codex-home ");

  try {
    const cliPath = join(fakeHome, "my profile", "bin", "draftroom");
    const codexHome = join(fakeHome, "custom-codex");
    const codexPath = join(codexHome, "config.toml");

    const configEnv: AgentConfigEnvironment = {
      homeDir: fakeHome,
      platform: "darwin",
      env: { CODEX_HOME: codexHome },
      cliPath,
    };

    const originalToml = [
      "# Top comment stays untouched",
      'model = "gpt-5"',
      "",
      "[mcp_servers.docs]",
      'url = "https://developers.openai.com/mcp" # inline note',
      "",
    ].join("\n");

    await writeFixtureFile(codexPath, originalToml);

    const addPreview = await Effect.runPromise(previewAgentChange(configEnv, "codex", "add"));
    expect(addPreview.configPath).toBe(codexPath);
    expect(addPreview.snippet).toContain("[mcp_servers.draftroom]");
    expect(addPreview.snippet).toContain("command = " + JSON.stringify(cliPath));
    expect(addPreview.snippet).toContain('args = ["mcp"]');

    const added = await Effect.runPromise(
      applyAgentChange(configEnv, "codex", "add", addPreview.expectedHash),
    );

    expect(added.backupPath).not.toBeNull();
    expect(await readText(added.backupPath ?? "")).toBe(originalToml);

    const written = await readText(codexPath);
    expect(written).toContain("# Top comment stays untouched");
    expect(written).toContain("# inline note");
    expect(written).toContain("[mcp_servers.draftroom]");

    const inspected = await Effect.runPromise(inspectAllAgents(configEnv));
    expect(inspected.find((entry) => entry.id === "codex")?.state).toBe("configured");

    // Preserve user-added keys inside [mcp_servers.draftroom] when updating command.
    const withCustomTimeout = (written ?? "") + "startup_timeout_sec = 30\n";
    await atomicWrite(codexPath, withCustomTimeout);

    const movedCli = join(fakeHome, "moved path", "bin", "draftroom");
    const movedEnv: AgentConfigEnvironment = { ...configEnv, cliPath: movedCli };
    const updPreview = await Effect.runPromise(previewAgentChange(movedEnv, "codex", "add"));
    await Effect.runPromise(applyAgentChange(movedEnv, "codex", "add", updPreview.expectedHash));

    const updatedToml = await readText(codexPath);
    expect(updatedToml).toContain("command = " + JSON.stringify(movedCli));
    expect(updatedToml).toContain("startup_timeout_sec = 30");

    // Remove [mcp_servers.draftroom] cleanly.
    const rmPreview = await Effect.runPromise(previewAgentChange(movedEnv, "codex", "remove"));
    await Effect.runPromise(applyAgentChange(movedEnv, "codex", "remove", rmPreview.expectedHash));
    const afterRemove = await readText(codexPath);
    expect(afterRemove).toContain("# Top comment stays untouched");
    expect(afterRemove).toContain("[mcp_servers.docs]");
    expect(afterRemove).not.toContain("[mcp_servers.draftroom]");
  } finally {
    await removeTree(fakeHome);
  }
});

it("configures Claude Code, Claude Desktop, VS Code Copilot, and OpenCode jsonc, and refuses corrupt or concurrently edited files", async () => {
  const fakeHome = await tempDir("draftroom-all-agents-");

  try {
    const cliPath = join(fakeHome, "bin", "draftroom");
    const copilotHome = join(fakeHome, "copilot-home");

    const configEnv: AgentConfigEnvironment = {
      homeDir: fakeHome,
      platform: "darwin",
      env: { COPILOT_HOME: copilotHome },
      cliPath,
    };

    // OpenCode prefers existing opencode.jsonc with comments.
    const openCodeJsonc = join(fakeHome, ".config", "opencode", "opencode.jsonc");

    await writeFixtureFile(
      openCodeJsonc,
      '{\n  // OpenCode V2\n  "mcp": {\n    "servers": {\n      "existing": { "type": "local", "command": ["echo"] }\n    }\n  }\n}\n',
    );

    await Promise.all(
      (["claude-code", "claude-desktop", "vscode-copilot", "opencode"] as const).map(async (id) => {
        const preview = await Effect.runPromise(previewAgentChange(configEnv, id, "add"));
        expect(preview.changed).toBe(true);
        await Effect.runPromise(applyAgentChange(configEnv, id, "add", preview.expectedHash));
      }),
    );

    const summary = await Effect.runPromise(inspectAllAgents(configEnv));
    expect(summary.find((entry) => entry.id === "claude-code")?.state).toBe("configured");
    expect(summary.find((entry) => entry.id === "claude-desktop")?.configPath).toContain(
      "Library/Application Support/Claude/claude_desktop_config.json",
    );
    expect(summary.find((entry) => entry.id === "claude-desktop")?.state).toBe("configured");
    expect(summary.find((entry) => entry.id === "vscode-copilot")?.configPath).toBe(
      join(copilotHome, "mcp-config.json"),
    );
    expect(summary.find((entry) => entry.id === "vscode-copilot")?.state).toBe("configured");
    expect(summary.find((entry) => entry.id === "opencode")?.configPath).toBe(openCodeJsonc);
    expect(summary.find((entry) => entry.id === "opencode")?.state).toBe("configured");

    const openCodeText = await readText(openCodeJsonc);
    expect(openCodeText).toContain("// OpenCode V2");
    expect(openCodeText).toContain('"type": "local"');
    expect(openCodeText).toContain(JSON.stringify(cliPath));

    // Concurrent modification between preview and apply is refused without overwriting.
    const claudePath = join(fakeHome, ".claude.json");

    const stalePreview = await Effect.runPromise(
      previewAgentChange(configEnv, "claude-code", "remove"),
    );

    const manualContent = '{"theme": "dark"}\n';
    await atomicWrite(claudePath, manualContent);

    const raceCode = await Effect.runPromise(
      applyAgentChange(configEnv, "claude-code", "remove", stalePreview.expectedHash).pipe(
        Effect.match({
          onFailure: (error) => error.code,
          onSuccess: () => "ok" as const,
        }),
      ),
    );

    expect(raceCode).toBe("ConcurrentModification");
    expect(await readText(claudePath)).toBe(manualContent);

    // Corrupt JSON and corrupt TOML files are refused and left completely untouched.
    const corruptJson = "{ not valid json !!!";
    await atomicWrite(claudePath, corruptJson);

    const parseJsonFailure = await Effect.runPromise(
      previewAgentChange(configEnv, "claude-code", "add").pipe(
        Effect.match({
          onFailure: (error) => error.code,
          onSuccess: () => "ok" as const,
        }),
      ),
    );

    expect(parseJsonFailure).toBe("ParseError");
    expect(await readText(claudePath)).toBe(corruptJson);

    const codexPath = join(fakeHome, ".codex", "config.toml");
    const corruptToml = '[mcp_servers.draftroom\ncommand = "unterminated\n';
    await writeFixtureFile(codexPath, corruptToml);

    const parseTomlFailure = await Effect.runPromise(
      previewAgentChange(configEnv, "codex", "add").pipe(
        Effect.match({
          onFailure: (error) => error.code,
          onSuccess: () => "ok" as const,
        }),
      ),
    );

    expect(parseTomlFailure).toBe("ParseError");
    expect(await readText(codexPath)).toBe(corruptToml);
  } finally {
    await removeTree(fakeHome);
  }
});

it.skipIf(process.platform === "win32")(
  "edits the file behind a symbolic link, keeping the link and the file's own permissions",
  async () => {
    const fakeHome = await tempDir("draftroom-agent-links ");

    try {
      const configEnv: AgentConfigEnvironment = {
        homeDir: fakeHome,
        platform: "linux",
        env: {},
        cliPath: join(fakeHome, "bin", "draftroom"),
      };

      // Dotfile managers keep the real file elsewhere and link to it.
      const realPath = join(fakeHome, "dotfiles", "claude.json");
      const linkPath = join(fakeHome, ".claude.json");
      const original = '{\n  "mcpServers": {}\n}\n';
      await writeFixtureFile(realPath, original);
      await chmodPath(realPath, 0o600);
      await makeSymlink(realPath, linkPath);

      const preview = await Effect.runPromise(previewAgentChange(configEnv, "claude-code", "add"));

      const applied = await Effect.runPromise(
        applyAgentChange(configEnv, "claude-code", "add", preview.expectedHash),
      );

      expect((await lstatPath(linkPath))?.isSymbolicLink()).toBe(true);
      expect(await readText(realPath)).toContain('"draftroom"');
      expect(((await lstatPath(realPath))?.mode ?? 0) & 0o777).toBe(0o600);
      expect(await readText(applied.backupPath ?? "")).toBe(original);
      expect(((await lstatPath(applied.backupPath ?? ""))?.mode ?? 0) & 0o777).toBe(0o600);

      // A read-only target, such as one managed by Nix, is left alone.
      await chmodPath(realPath, 0o400);
      const again = await Effect.runPromise(previewAgentChange(configEnv, "claude-code", "remove"));

      const refused = await Effect.runPromiseExit(
        applyAgentChange(configEnv, "claude-code", "remove", again.expectedHash),
      );

      expect(Exit.isFailure(refused)).toBe(true);
      expect(await readText(realPath)).toContain('"draftroom"');

      // A link whose target is missing must not be replaced by a new file either.
      const dangling = join(fakeHome, ".cursor", "mcp.json");
      await prepareDirectory(dirname(dangling));
      await makeSymlink(join(fakeHome, "gone.json"), dangling);
      const broken = await Effect.runPromiseExit(previewAgentChange(configEnv, "cursor", "add"));
      expect(Exit.isFailure(broken)).toBe(true);
    } finally {
      await removeTree(fakeHome);
    }
  },
);

it("removes the Codex server's subtables with it, so no half-defined server is left behind", async () => {
  const before = "[features]\nweb = true\n\n";
  const after = '# Shared tools\n[mcp_servers.files]\ncommand = "files"\n';

  const source =
    before +
    '[mcp_servers.draftroom]\ncommand = "/old/draftroom"\nargs = ["mcp"]\n\n' +
    '[mcp_servers.draftroom.env]\nDRAFTROOM_PROFILE = "/work"\n\n' +
    after;

  const { content, removed } = await Effect.runPromise(removeTomlMcpServer(source, "draftroom"));
  expect(removed).toBe(true);
  expect(content).toBe(before + after);
});

it("sets up Antigravity and fx, and leaves an fx file with its older key alone", async () => {
  const fakeHome = await tempDir("draftroom-new-agents-");

  try {
    const cliPath = join(fakeHome, "bin", "draftroom");

    const configEnv: AgentConfigEnvironment = {
      homeDir: fakeHome,
      platform: "linux",
      env: {},
      cliPath,
    };

    const antigravityPath = join(fakeHome, ".gemini", "config", "mcp_config.json");
    const fxPath = join(fakeHome, ".fx", "mcp.json");

    const existing =
      '{\n  "mcpServers": {\n    "docs": { "serverUrl": "https://example.com/mcp" }\n  }\n}\n';

    await writeFixtureFile(antigravityPath, existing);

    await Promise.all(
      (["antigravity", "fx"] as const).map(async (id) => {
        const preview = await Effect.runPromise(previewAgentChange(configEnv, id, "add"));
        await Effect.runPromise(applyAgentChange(configEnv, id, "add", preview.expectedHash));
      }),
    );

    expect(JSON.parse((await readText(antigravityPath)) ?? "")).toEqual({
      mcpServers: {
        docs: { serverUrl: "https://example.com/mcp" },
        draftroom: { command: cliPath, args: ["mcp"] },
      },
    });

    expect(JSON.parse((await readText(fxPath)) ?? "")).toEqual({
      mcpServers: { draftroom: { type: "stdio", command: [cliPath, "mcp"] } },
    });

    const summary = await Effect.runPromise(inspectAllAgents(configEnv));
    expect(summary.find((entry) => entry.id === "antigravity")?.state).toBe("configured");
    expect(summary.find((entry) => entry.id === "fx")?.state).toBe("configured");

    const older = '{ "mcp": { "docs": { "type": "http", "url": "https://example.com/mcp" } } }\n';
    await writeFixtureFile(fxPath, older);

    const refused = await Effect.runPromise(
      previewAgentChange(configEnv, "fx", "add").pipe(Effect.flip),
    );

    expect(refused.message).toContain('older "mcp" key');
    expect(await readText(fxPath)).toBe(older);
  } finally {
    await removeTree(fakeHome);
  }
});

it("keeps the server layout that an OpenCode file already uses", async () => {
  const fakeHome = await tempDir("draftroom-opencode-");

  try {
    const cliPath = join(fakeHome, "bin", "draftroom");

    const configEnv: AgentConfigEnvironment = {
      homeDir: fakeHome,
      platform: "linux",
      env: {},
      cliPath,
    };

    const path = join(fakeHome, ".config", "opencode", "opencode.json");
    const docs = { type: "local", command: ["docs"], enabled: true };
    const original = JSON.stringify({ mcp: { docs } }, null, 2) + "\n";
    await writeFixtureFile(path, original);

    const add = await Effect.runPromise(previewAgentChange(configEnv, "opencode", "add"));
    await Effect.runPromise(applyAgentChange(configEnv, "opencode", "add", add.expectedHash));

    expect(JSON.parse((await readText(path)) ?? "")).toEqual({
      mcp: { docs, draftroom: { type: "local", command: [cliPath, "mcp"] } },
    });

    const summary = await Effect.runPromise(inspectAllAgents(configEnv));
    expect(summary.find((entry) => entry.id === "opencode")?.state).toBe("configured");

    const remove = await Effect.runPromise(previewAgentChange(configEnv, "opencode", "remove"));
    await Effect.runPromise(applyAgentChange(configEnv, "opencode", "remove", remove.expectedHash));
    expect(JSON.parse((await readText(path)) ?? "")).toEqual({ mcp: { docs } });
  } finally {
    await removeTree(fakeHome);
  }
});
