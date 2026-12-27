import { defineConfig } from "vite";
import { aiProviderProxy } from "./server/ai-provider.ts";
import { localMcp } from "./server/mcp.ts";
import { localPrintPdf } from "./server/print-pdf.ts";
import { remoteImageProxy } from "./server/remote-image.ts";

export default defineConfig({
  plugins: [localMcp(), localPrintPdf(), remoteImageProxy(), aiProviderProxy()],
  worker: { format: "es" },
  optimizeDeps: { include: ["pdf-lib"], exclude: ["@jsquash/avif"] },
});
