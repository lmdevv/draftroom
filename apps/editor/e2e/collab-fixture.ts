import { mkdtemp, rm } from "node:fs/promises";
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
