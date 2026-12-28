import { mkdir, mkdtemp, rename, rm, symlink, writeFile, stat, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A minimal build tree keeps host tests independent of Vite build order. */
export async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "draftroom-test-"));
  const dist = join(root, "dist");
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(join(dist, "index.html"), "<head></head><main>Editor</main>");
  await writeFile(join(dist, "assets", "editor.js"), "document.title='Offline'");

  return {
    root,
    dist,
    remove: () => rm(root, { recursive: true, force: true }),
    inode: async (path: string) => (await stat(path)).ino,
    entries: () => readdir(root),
  };
}

/** Create a temporary test directory with a custom prefix (including spaces when testing quoting). */
export function tempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

/** Recursively remove a temporary test directory. */
export function removeTree(path: string): Promise<void> {
  return rm(path, { recursive: true, force: true });
}

/** Move a file or folder, as a file manager does. */
export function moveTree(from: string, to: string): Promise<void> {
  return rename(from, to);
}

/** Create a symbolic link inside a temporary test directory. */
export function makeSymlink(target: string, linkPath: string): Promise<void> {
  return symlink(target, linkPath);
}

/** Ensure a directory exists inside a test fixture tree. */
export async function makeDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

/** Write UTF-8 or binary bytes to a file inside a test fixture tree. */
export function writeFixture(path: string, data: string | Uint8Array): Promise<void> {
  return writeFile(path, data);
}
