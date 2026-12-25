import { defineConfig } from "vite";
import { localMcp } from "./server/mcp.ts";
import { remoteImageProxy } from "./server/remote-image.ts";

export default defineConfig({
  plugins: [localMcp(), remoteImageProxy()],
  worker: { format: "es" },
  optimizeDeps: { include: ["pdf-lib"], exclude: ["@jsquash/avif", "libheif-js"] },
});
