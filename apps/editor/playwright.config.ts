import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { defineConfig } from "@playwright/test";

const system = "/run/current-system/sw/bin/chromium";

// Set DRAFTROOM_E2E_PORT to run suites from several checkouts at once.
const port = process.env.DRAFTROOM_E2E_PORT ?? "4175";

const baseURL = "http://127.0.0.1:" + port;

// Disable RGB subpixel LCD text masks so screenshots match grayscale coverage in exported PNGs.
const launchArgs = ["--disable-lcd-text"];

export default defineConfig({
  testDir: "e2e",
  // Long scenarios need more than 30 seconds when several suites share one machine.
  timeout: 60_000,
  // Sixteen concurrent browsers caused heavy swapping on a 32 GB development host.
  workers: Math.min(8, Math.ceil(availableParallelism() / 2)),
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    // A failure that only happens in CI leaves its steps behind.
    trace: process.env.CI === undefined ? "off" : "retain-on-failure",
    launchOptions: existsSync(system)
      ? { args: launchArgs, executablePath: system }
      : { args: launchArgs },
  },
  webServer: process.argv.some(
    (arg) => arg.endsWith("desktop.spec.ts") || arg.endsWith("desktop-protocol.spec.ts"),
  )
    ? []
    : { command: "pnpm dev --host 127.0.0.1 --port " + port + " --strictPort", url: baseURL },
});
