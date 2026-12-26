import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Temporary on-disk SQLite directory helper for server persistence tests. */
export async function createTempDb() {
  const dir = await mkdtemp(join(tmpdir(), "draftroom-collab-test-"));
  const dbPath = join(dir, "collab.sqlite");

  return {
    dbPath,
    readRawBytes: async (): Promise<Buffer> => {
      const main = await readFile(dbPath);
      let wal: Buffer = Buffer.alloc(0);

      try {
        wal = await readFile(dbPath + "-wal");
      } catch {
        // WAL file may be absent or empty after a TRUNCATE checkpoint.
      }

      return Buffer.concat([main, wal]);
    },
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
