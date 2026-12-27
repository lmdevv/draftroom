import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { Scanner } from "@tailwindcss/oxide";
import { compile } from "tailwindcss";

const require = createRequire(import.meta.url);

const tailwindDir = require.resolve("tailwindcss/package.json").replace(/package\.json$/, "");

let cachedBase: string | undefined;

/** Compile real Tailwind v4 CSS (theme + preflight + scanned utilities) from TSX source. */
export async function compileTailwind4(tsx: string): Promise<string> {
  if (cachedBase === undefined) {
    const [theme, preflight] = await Promise.all([
      readFile(tailwindDir + "theme.css", "utf8"),
      readFile(tailwindDir + "preflight.css", "utf8"),
    ]);

    cachedBase = theme + "\n" + preflight + "\n@tailwind utilities;";
  }

  const candidates = new Scanner({ sources: [] }).scanFiles([{ extension: "tsx", content: tsx }]);
  const tw = await compile(cachedBase);

  return tw.build(candidates);
}
