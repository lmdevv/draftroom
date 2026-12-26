import { createServer as createHttpServer } from "node:http";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** Temporary SQLite path helper for Playwright multiplayer tests. */
export async function createE2eDb() {
  const dir = await mkdtemp(join(tmpdir(), "draftroom-e2e-collab-"));

  return {
    dbPath: join(dir, "collab.sqlite"),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}

/** Read a downloaded UTF-8 artifact file in Playwright tests without importing `node:fs` alongside Effect. */
export function readE2eText(path: string): Promise<string> {
  return readFile(path, "utf8");
}

/** Copy a Playwright screenshot into `cloud-logs/shots/` when running on the cloud VM so it syncs back for inspection. */
export async function mirrorE2eShot(sourcePath: string, filename: string): Promise<void> {
  const cloudLogsDir = resolve(process.cwd(), "../../cloud-logs");

  if (!existsSync(cloudLogsDir)) return;
  const shotsDir = join(cloudLogsDir, "shots");
  await mkdir(shotsDir, { recursive: true });
  await copyFile(sourcePath, join(shotsDir, filename));
}

/** Stand in for the local page an MCP client opens to receive its sign-in code. */
export async function startOAuthCallback(): Promise<{
  readonly url: string;
  readonly close: () => Promise<void>;
}> {
  const server = createHttpServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<p>Signed in. You can close this page.</p>");
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();

  if (!(address instanceof Object)) throw new Error("Expected a TCP address");

  return {
    url: "http://127.0.0.1:" + String(address.port) + "/callback",
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
