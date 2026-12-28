import { watch, type Stats } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, basename } from "node:path";
import { randomUUID } from "node:crypto";

/** Missing files are distinct from files that exist but cannot be read. */
export async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

/** Publish completed bytes in one same-directory rename, including after interrupted writes. */
export async function atomicWrite(path: string, source: string): Promise<void> {
  const temp = join(dirname(path), "." + randomUUID() + ".tmp");

  try {
    await writeFile(temp, source, { flag: "wx", mode: 0o600, flush: true });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

/** Watch the parent so an atomic replacement does not detach the listener. */
export function watchFile(path: string, changed: () => void, failed: () => void): () => void {
  const watcher = watch(dirname(path), (_event, name) => {
    if (name === null || name === basename(path)) changed();
  });

  watcher.on("error", failed);

  return () => watcher.close();
}

/** The profile contains private state and the Chromium user data directory. */
export async function prepareDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
}

/** Avoid following symbolic links while walking fallback font directories. */
export async function fontFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });

  return entries.flatMap((entry) => (entry.isFile() ? [join(entry.parentPath, entry.name)] : []));
}

/** Read an asset selected from the build or the in-memory font catalog. */
export function bytes(path: string): Promise<Buffer> {
  return readFile(path);
}

/** Open a file to read parts of it. A read that gets fewer bytes than asked for rejects. */
export async function openRead(path: string): Promise<{
  readonly size: number;
  readonly read: (offset: number, length: number) => Promise<Uint8Array>;
  readonly close: () => Promise<void>;
}> {
  const handle = await open(path, "r");

  try {
    const { size } = await handle.stat();

    return {
      size,
      read: async (offset, length) => {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, offset);

        if (bytesRead !== length) throw new Error("The file ended early");

        return buffer;
      },
      close: () => handle.close(),
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Tell one version of a file from the next without reading it. */
export async function fileVersion(path: string): Promise<string> {
  const { size, mtimeMs, ino } = await stat(path);

  return [size, mtimeMs, ino].join(":");
}

/** Tell a file from every other one, also after it was moved on the same disk. */
export async function fileIdentity(path: string): Promise<string> {
  const { dev, ino, birthtimeNs } = await stat(path, { bigint: true });

  return [dev, ino, birthtimeNs].join(":");
}

/** Whether something is at a path. Fails when that cannot be found out. */
export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);

    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

/** Delete a file if present without failing when it does not exist. */
export async function removeFile(path: string): Promise<void> {
  await rm(path, { force: true });
}

/** List direct regular file paths inside a directory, returning empty when missing. */
export async function listFiles(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });

    return entries.flatMap((entry) => (entry.isFile() ? [join(directory, entry.name)] : []));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}

/** Inspect a filesystem entry without following symbolic links, returning null when absent. */
export async function lstatPath(path: string): Promise<Stats | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

/** Follow a symbolic link to the file behind it. A missing path is returned as it is. */
export async function linkTarget(path: string): Promise<string> {
  const stats = await lstatPath(path);

  return stats?.isSymbolicLink() === true ? await realpath(path) : path;
}

/** Set POSIX permission bits on an existing file or directory. */
export async function chmodPath(path: string, mode: number): Promise<void> {
  await chmod(path, mode);
}

/** Atomically copy a file into place using a same-directory temporary file and rename. */
export async function atomicCopyFile(
  source: string,
  destination: string,
  mode = 0o600,
): Promise<void> {
  const temp = join(dirname(destination), "." + randomUUID() + ".tmp");

  try {
    await copyFile(source, temp);
    await chmod(temp, mode);
    await rename(temp, destination);
  } finally {
    await rm(temp, { force: true });
  }
}

/** Write a new file exclusively (`wx`), failing if the target already exists. */
export async function writeExclusiveFile(
  path: string,
  source: string,
  mode = 0o600,
): Promise<void> {
  await writeFile(path, source, { flag: "wx", mode, flush: true });
}

/** Watch one directory for file creation or replacement events. */
export function watchDirectory(
  directory: string,
  onChange: (filename: string | null) => void,
  onError: () => void,
): (() => void) | null {
  try {
    const watcher = watch(directory, (_event, filename) => {
      onChange(filename);
    });

    watcher.on("error", onError);

    return () => watcher.close();
  } catch {
    return null;
  }
}
