#!/usr/bin/env node
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpRelayServer } from "./mcp-relay-server.ts";
import { RELAY_MAX_PAYLOAD_BYTES } from "./mcp-relay-wire.ts";

function resolveProfileDirectory(): string {
  const fromEnv = process.env.DRAFTROOM_PROFILE;

  if (fromEnv !== undefined && fromEnv.length > 0) return resolve(fromEnv);

  return resolve(join(homedir(), ".draftroom"));
}

function usage() {
  process.stderr.write("Usage: draftroom mcp\n");
}

async function main() {
  const args = process.argv.slice(2);
  const subcommand = args[0];

  if (subcommand === "--help" || subcommand === "-h") {
    usage();
    process.exit(0);
  }

  if (subcommand !== "mcp" || args.length > 1) {
    usage();
    process.exit(2);
  }

  const relay = createMcpRelayServer({
    profileDirectory: resolveProfileDirectory(),
  });

  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: RELAY_MAX_PAYLOAD_BYTES,
  });

  let shuttingDown = false;

  const shutdown = (code: number) => {
    if (shuttingDown) return;
    shuttingDown = true;
    void relay.close().finally(() => {
      process.exit(code);
    });
  };

  process.stdin.once("end", () => shutdown(0));
  process.stdin.once("close", () => shutdown(0));
  process.stdout.once("error", () => shutdown(0));
  process.once("SIGINT", () => shutdown(0));
  process.once("SIGTERM", () => shutdown(0));

  try {
    await relay.connect(transport);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to start Draftroom MCP relay.";
    process.stderr.write(message + "\n");
    process.exit(1);
  }
}

void main();
