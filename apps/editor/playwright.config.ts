import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const system = "/run/current-system/sw/bin/chromium";

const baseURL = "http://127.0.0.1:4175";

export default defineConfig({
  testDir: "e2e",
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    launchOptions: existsSync(system) ? { executablePath: system } : {},
  },
  webServer: { command: "pnpm dev --host 127.0.0.1 --port 4175 --strictPort", url: baseURL },
});
