import { defineConfig } from "vite";
import { localMcp } from "./server/mcp.ts";

export default defineConfig({
  plugins: [localMcp()],
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@jsquash/avif"] },
});
