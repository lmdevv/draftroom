import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Fontconfig supplies family and face metadata even for fonts outside standard directories. */
export async function fontconfig(): Promise<string> {
  const result = await run("fc-list", ["-f", "%{family[0]}\\t%{style[0]}\\t%{file}\\n"], {
    maxBuffer: 16 * 1024 * 1024,
  });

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

/** Resolve the `node` executable on the current PATH when running inside Electron. */
export async function locateNodeBinary(): Promise<string | undefined> {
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
