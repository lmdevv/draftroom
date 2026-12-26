import { createRequire } from "node:module";
import { resolve } from "node:path";
import { Option, Schema } from "effect";
import { spawnElectron } from "./system.ts";

const decodeBinary = Schema.decodeUnknownOption(Schema.NonEmptyString);

function resolveElectronBinary(): string {
  const override = process.env.DRAFTROOM_ELECTRON;

  if (override !== undefined && override.length > 0) return override;

  const require = createRequire(import.meta.url);
  const resolved = decodeBinary(require("electron"));

  if (Option.isNone(resolved)) {
    throw new Error(
      "Could not resolve the Electron binary. Set ELECTRON_OVERRIDE_DIST_PATH or DRAFTROOM_ELECTRON.",
    );
  }

  return resolved.value;
}

const binary = resolveElectronBinary();

const desktopRoot = resolve(import.meta.dirname, "..");

const env = { ...process.env };

delete env.ELECTRON_RUN_AS_NODE;

const child = spawnElectron(binary, [desktopRoot, ...process.argv.slice(2)], env);

child.once("error", (error) => {
  process.stderr.write(
    "Could not launch Electron (" +
      error.message +
      "). On NixOS enter `nix develop` or set ELECTRON_OVERRIDE_DIST_PATH.\n",
  );
  process.exit(1);
});

child.once("exit", (code, signal) => {
  if (signal !== null) process.exit(1);
  process.exit(code ?? 0);
});
