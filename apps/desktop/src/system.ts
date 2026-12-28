import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Fontconfig supplies family, style, path and collection face index even outside standard directories. */
export async function fontconfig(): Promise<string> {
  const result = await run(
    "fc-list",
    ["-f", "%{family[0]}\\t%{style[0]}\\t%{file}\\t%{index}\\n"],
    {
      maxBuffer: 16 * 1024 * 1024,
    },
  );

  return result.stdout;
}

/** Spawn Electron with a sanitized environment. */
export function spawnElectron(
  binary: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  stdio: "inherit" | "ignore" = "inherit",
): ChildProcess {
  return spawn(binary, args, { stdio, env });
}

/**
 * Resolve the `node` executable on the current PATH when running inside Electron.
 *
 * Node reports its own path, because PATH may hold a version manager's wrapper that fails in the
 * bare environment an agent starts with.
 */
export async function locateNodeBinary(): Promise<string | undefined> {
  try {
    const { stdout } = await run("node", ["-p", "process.execPath"], { timeout: 2000 });
    const path = stdout.trim();

    if (path.length > 0) return path;
  } catch {
    // Windows can start only `node.exe` this way, so look the command up instead.
  }

  const lookup = process.platform === "win32" ? "where" : "which";

  try {
    const { stdout } = await run(lookup, ["node"], { timeout: 2000 });

    const first = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0);

    return first;
  } catch {
    return undefined;
  }
}
