import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";
import { renderExtensionIconPng } from "./icons.ts";
import { buildManifest } from "./manifest.ts";
import { buildZipArchive, type ZipEntry } from "./zip.ts";

const root = resolve(import.meta.dirname, "..");

const distDir = resolve(root, "dist");

const unpackedDir = resolve(distDir, "unpacked");

const iconsDir = resolve(unpackedDir, "icons");

const iconSizes = [16, 32, 48, 128] as const;

async function bundleScript(entry: string, fileName: string, format: "es" | "iife"): Promise<void> {
  await build({
    configFile: false,
    logLevel: "warn",
    build: {
      outDir: unpackedDir,
      emptyOutDir: false,
      target: "es2022",
      minify: false,
      sourcemap: false,
      lib: {
        entry: resolve(root, entry),
        formats: [format],
        name: "DraftroomSnapshot",
        fileName: () => fileName,
      },
      rollupOptions: {
        // Without this the whole editor model comes along.
        treeshake: { moduleSideEffects: false },
        output: {
          codeSplitting: false,
        },
      },
    },
  });
}

await rm(distDir, { recursive: true, force: true });

await mkdir(iconsDir, { recursive: true });

await bundleScript("src/background.ts", "background.js", "es");

await bundleScript("src/content.ts", "content.js", "iife");

await bundleScript("src/offscreen.ts", "offscreen.js", "iife");

const offscreenHtml =
  '<!doctype html>\n<html lang="en">\n<meta charset="utf-8" />\n<title>Draftroom Snapshot</title>\n<body><script src="offscreen.js"></script></body>\n</html>\n';

await writeFile(resolve(unpackedDir, "offscreen.html"), offscreenHtml, "utf8");

const manifestJson = JSON.stringify(buildManifest(), null, 2) + "\n";

const manifestPath = resolve(unpackedDir, "manifest.json");

await writeFile(manifestPath, manifestJson, "utf8");

const iconEntries: readonly ZipEntry[] = iconSizes.map((size) => ({
  path: "icons/icon-" + String(size) + ".png",
  data: renderExtensionIconPng(size),
}));

await Promise.all(
  iconEntries.map((entry) => writeFile(resolve(unpackedDir, entry.path), entry.data)),
);

const zipEntries: readonly ZipEntry[] = [
  { path: "manifest.json", data: new TextEncoder().encode(manifestJson) },
  ...(await Promise.all(
    ["background.js", "content.js", "offscreen.html", "offscreen.js"].map(async (path) => ({
      path,
      data: await readFile(resolve(unpackedDir, path)),
    })),
  )),
  ...iconEntries,
];

const zipBytes = buildZipArchive(zipEntries);

await writeFile(resolve(distDir, "draftroom-snapshot-extension.zip"), zipBytes);
