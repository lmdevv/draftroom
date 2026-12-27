import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const fixturesDir = resolve(import.meta.dirname, "../e2e/fixtures");

/** Read a real ffmpeg-encoded HEIC/HEIF test fixture from disk for unit tests. */
export async function readHeicFixture(name: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(resolve(fixturesDir, name)));
}
