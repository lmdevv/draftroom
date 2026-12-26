import { createRequire } from "node:module";
import { resolve } from "node:path";
import { _electron as electron, type ElectronApplication } from "@playwright/test";
import { Option, Schema } from "effect";
import { spawnElectron } from "../../desktop/src/system.ts";

const decodeBinary = Schema.decodeUnknownOption(Schema.NonEmptyString);

/** Resolve the Electron executable for macOS, standard Linux, and NixOS (`ELECTRON_OVERRIDE_DIST_PATH`). */
function resolveElectronExecutable(desktopDir: string): string {
  const override = process.env.DRAFTROOM_ELECTRON;

  if (override !== undefined && override.length > 0) return override;

  const require = createRequire(resolve(desktopDir, "package.json"));
  const electronModulePath = resolve(desktopDir, "node_modules/electron/index.js");
  const resolved = decodeBinary(require(electronModulePath));

  if (Option.isNone(resolved)) {
    throw new Error(
      "Could not resolve Electron executable. Set ELECTRON_OVERRIDE_DIST_PATH or DRAFTROOM_ELECTRON.",
    );
  }

  return resolved.value;
}

export type LaunchDesktopOptions = {
  readonly profileDir: string;
  readonly entry?: string;
  readonly extraArgs?: readonly string[];
  readonly extraEnv?: Readonly<Record<string, string>>;
};

/** Sanitized environment for an isolated profile. */
function desktopEnv(options: LaunchDesktopOptions) {
  const env: Record<string, string> = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (key === "ELECTRON_RUN_AS_NODE" || value === undefined) continue;
    env[key] = value;
  }

  env.DRAFTROOM_PROFILE = options.profileDir;
  // Saved rooms belong to the app's port, so apps in parallel workers must not compete for one.
  env.DRAFTROOM_PORT = String(41_800 + Number(process.env.TEST_PARALLEL_INDEX ?? 0));

  if (options.extraEnv !== undefined) {
    for (const [key, value] of Object.entries(options.extraEnv)) {
      env[key] = value;
    }
  }

  return env;
}

/** Launch the real Electron shell with an isolated profile directory and sanitized env. */
export async function launchDesktop(options: LaunchDesktopOptions): Promise<ElectronApplication> {
  const desktopDir = resolve(import.meta.dirname, "../../desktop");
  const executablePath = resolveElectronExecutable(desktopDir);
  const env = desktopEnv(options);
  const entry = options.entry ?? desktopDir;

  return await electron.launch({
    executablePath,
    args: ["--no-sandbox", "--disable-gpu", entry, ...(options.extraArgs ?? [])],
    env,
  });
}

/** Spawn a second Electron process sharing `profileDir` to test single-instance handoff. */
export function spawnSecondaryDesktop(options: LaunchDesktopOptions): Promise<number> {
  const desktopDir = resolve(import.meta.dirname, "../../desktop");
  const executablePath = resolveElectronExecutable(desktopDir);
  const env = desktopEnv(options);
  const entry = options.entry ?? desktopDir;

  return new Promise((done, reject) => {
    const child = spawnElectron(
      executablePath,
      ["--no-sandbox", "--disable-gpu", entry, ...(options.extraArgs ?? [])],
      env,
      "ignore",
    );

    child.once("error", reject);
    child.once("exit", (code) => done(code ?? 1));
  });
}
