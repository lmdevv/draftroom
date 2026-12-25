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

/** An isolated Chromium profile keeps the app in its own child process. */
export function launch(binary: string, args: readonly string[]): ChildProcess {
  return spawn(binary, args, { stdio: "ignore" });
}
