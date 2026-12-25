import { defineConfig } from "vite";
import { localMcp } from "./server/mcp.ts";
import { localPrintPdf } from "./server/print-pdf.ts";

export default defineConfig({
  plugins: [localMcp(), localPrintPdf()],
  worker: { format: "es" },
  optimizeDeps: { include: ["pdf-lib"], exclude: ["@jsquash/avif"] },
});
