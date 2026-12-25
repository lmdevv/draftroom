import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
