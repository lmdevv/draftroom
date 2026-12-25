import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Write a sensitive file with mode `0o600`, creating parent directories with mode `0o700`. */
export async function writeSecureFile(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  await writeFile(filePath, content, { encoding: "utf8", mode: 0o600 });
  await chmod(filePath, 0o600);
}

/** Read all `.json` files in a mail sink directory sorted lexicographically by filename. */
export async function listJsonFiles(
  dir: string,
): Promise<readonly { readonly name: string; readonly content: string }[]> {
  let entries: string[];

  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }

  const names = entries.filter((name) => name.endsWith(".json")).toSorted();

  return await Promise.all(
    names.map(async (name) => ({
      name,
      content: await readFile(join(dir, name), "utf8"),
    })),
  );
}

/** Default local mail sink directory alongside the room database (or temp dir for `:memory:`). */
export function defaultMailSinkDir(dbPath: string): string {
  if (dbPath === ":memory:") return join(tmpdir(), "draftroom-mail-sink-memory");

  return join(dirname(dbPath), "mail-sink");
}

/** Default `0o600` admin credential file path beside the room database. */
export function defaultAdminTokenPath(dbPath: string): string {
  return dbPath + ".admin-token";
}
