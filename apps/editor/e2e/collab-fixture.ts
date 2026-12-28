import { createServer as createHttpServer } from "node:http";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Temporary SQLite path helper for Playwright multiplayer tests. */
export async function createE2eDb() {
  const dir = await mkdtemp(join(tmpdir(), "draftroom-e2e-collab-"));

  return {
    dbPath: join(dir, "collab.sqlite"),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}

/** Make every member a viewer while the server is stopped, as if an admin did so in the meantime. */
export function demoteMembersToViewer(dbPath: string): void {
  const db = new DatabaseSync(dbPath);

  try {
    db.exec("UPDATE team_members SET role = 'viewer'");
  } finally {
    db.close();
  }
}

/** Read a downloaded UTF-8 artifact file in Playwright tests without importing `node:fs` alongside Effect. */
export function readE2eText(path: string): Promise<string> {
  return readFile(path, "utf8");
}

/** Read a binary fixture in Playwright tests without importing `node:fs` alongside Effect. */
export async function readE2eBytes(path: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await readFile(path));
}

/** Create a temporary directory in Playwright tests without importing `node:fs` alongside Effect. */
export async function prepareE2eDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

/** Write a UTF-8 fixture file in Playwright tests without importing `node:fs` alongside Effect. */
export function writeE2eText(path: string, content: string): Promise<void> {
  return writeFile(path, content, "utf8");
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

/** Serve the built web editor from `apps/editor/dist` on a loopback port for browser-vs-desktop E2E tests. */
export async function startStaticEditorServer(): Promise<{
  readonly url: string;
  readonly close: () => Promise<void>;
}> {
  const distDir = resolve(import.meta.dirname, "../dist");

  const mimeTypes = new Map([
    [".html", "text/html; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".css", "text/css; charset=utf-8"],
    [".wasm", "application/wasm"],
    [".woff2", "font/woff2"],
    [".svg", "image/svg+xml"],
    [".png", "image/png"],
  ]);

  const srv = createHttpServer((req, res) => {
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";
    const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");

    if (rel.includes("..")) {
      res.writeHead(404).end();

      return;
    }

    const filePath = join(distDir, rel);

    const contentType =
      mimeTypes.get(extname(filePath).toLowerCase()) ?? "application/octet-stream";

    void readFile(filePath).then(
      (data) => {
        res.writeHead(200, { "Content-Type": contentType }).end(data);

        return undefined;
      },
      () => {
        res.writeHead(404).end();

        return undefined;
      },
    );
  });

  await new Promise<void>((done) => srv.listen(0, "127.0.0.1", () => done()));
  const address = srv.address();

  if (!(address instanceof Object)) {
    throw new Error("Expected TCP address");
  }

  return {
    url: "http://127.0.0.1:" + String(address.port),
    close: () =>
      new Promise<void>((done) => {
        srv.close(() => done());
        srv.closeAllConnections();
      }),
  };
}
