import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Temporary on-disk SQLite directory helper for server persistence tests. */
export async function createTempDb() {
  const dir = await mkdtemp(join(tmpdir(), "draftroom-collab-test-"));

  return {
    dbPath: join(dir, "collab.sqlite"),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
