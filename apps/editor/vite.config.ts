import { localArtwork } from "./server/openrouter.ts";
import { defineConfig } from "vite";
import { localMcp } from "./server/mcp.ts";
import { localPrintPdf } from "./server/print-pdf.ts";
import { remoteImageProxy } from "./server/remote-image.ts";

export default defineConfig({
  plugins: [localArtwork(), localMcp(), localPrintPdf(), remoteImageProxy()],
  worker: { format: "es" },
  optimizeDeps: { include: ["pdf-lib", "fzstd", "kiwi-schema"], exclude: ["@jsquash/avif"] },
});
