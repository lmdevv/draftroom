import { app } from "electron";
import { startElectronApp } from "./electron-app.ts";

async function boot() {
  try {
    await startElectronApp();
  } catch (error) {
    process.stderr.write(
      (error instanceof Error ? error.message : "Failed to start Draftroom desktop.") + "\n",
    );
    app.exit(1);
  }
}

void boot();
