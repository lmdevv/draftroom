import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const root = resolve(import.meta.dirname, "..");

const outDir = resolve(root, "dist");

const relayExternal = [
  ...builtinModules,
  ...builtinModules.map((name) => "node:" + name),
  "bufferutil",
  "utf-8-validate",
];

const nodeExternal = [...relayExternal, "electron", "oxc-parser"];

async function bundleEntry(
  entry: string,
  fileName: string,
  format: "es" | "cjs",
  emptyOutDir: boolean,
  external: readonly string[] = nodeExternal,
) {
  await build({
    configFile: false,
    logLevel: "warn",
    ssr: { noExternal: true },
    build: {
      ssr: resolve(root, entry),
      outDir,
      emptyOutDir,
      target: "node22",
      minify: false,
      sourcemap: false,
      rollupOptions: {
        external: [...external],
        output: {
          format,
          entryFileNames: fileName,
          codeSplitting: false,
        },
      },
    },
  });
}

await bundleEntry("src/electron-main.ts", "main.mjs", "es", true);

await bundleEntry("src/test-entry.ts", "test-entry.mjs", "es", false);

await bundleEntry("src/mcp-relay-cli.ts", "mcp-relay.mjs", "es", false, relayExternal);

await bundleEntry("src/preload.ts", "preload.cjs", "cjs", false);

await bundleEntry("src/preload-shell.ts", "preload-shell.cjs", "cjs", false);
