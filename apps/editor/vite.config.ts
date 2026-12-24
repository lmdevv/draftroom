import { defineConfig } from "vite";
import { localMcp } from "./server/mcp.ts";

export default defineConfig({ plugins: [localMcp()] });
