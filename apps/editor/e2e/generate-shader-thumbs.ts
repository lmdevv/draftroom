/**
 * Generates WebP preview thumbnails (256x192, 2x for 128x96 tiles) for all 30 shaders
 * by rendering each shader's Default preset through Draftroom's own WebGL2 shader renderer.
 *
 * Run with: node apps/editor/e2e/generate-shader-thumbs.ts
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "@playwright/test";
import {
  defaultShaderFill,
  LayerId,
  newLayer,
  PageId,
  shaderKinds,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { shaderSampleImage } from "../src/shader-sample.ts";

const PORT = 4892;

const OUT_DIR = path.resolve("apps/editor/src/shader-thumbs");

async function waitForServer(url: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  async function poll(): Promise<void> {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for dev server at " + url);
    }

    try {
      const response = await fetch(url);

      if (response.ok) return;
    } catch {
      // Server still booting.
    }

    await new Promise((resolve) => setTimeout(resolve, 250));

    return poll();
  }

  return poll();
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const server = spawn(
    "pnpm",
    [
      "--filter",
      "@draftroom/editor",
      "exec",
      "vite",
      "--host",
      "127.0.0.1",
      "--port",
      String(PORT),
      "--strictPort",
    ],
    { stdio: "pipe" },
  );

  try {
    const baseUrl = "http://127.0.0.1:" + String(PORT) + "/";
    await waitForServer(baseUrl);

    const systemChromium = "/run/current-system/sw/bin/chromium";

    const browser = await chromium.launch({
      headless: true,
      ...(existsSync(systemChromium) && { executablePath: systemChromium }),
      args: [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--ignore-gpu-blocklist",
      ],
    });

    try {
      const page = await browser.newPage({
        viewport: { width: 1200, height: 900 },
        deviceScaleFactor: 2,
      });

      const activePageId = PageId.make("thumbs");

      const layers: Layer[] = shaderKinds.map((kind, index) => {
        const col = index % 6;
        const row = Math.floor(index / 6);
        const image = shaderSampleImage(kind);

        const fill = {
          ...defaultShaderFill(kind, image !== undefined ? { image } : undefined),
          paused: true,
          frame: 1200,
        };

        return {
          ...newLayer(LayerId.make("thumb-" + kind), "Rectangle", {
            x: 16 + col * 144,
            y: 16 + row * 112,
            width: 128,
            height: 96,
          }),
          name: "Thumb " + kind,
          fill,
        };
      });

      const design: DesignFile = {
        name: "Shader Thumbs",
        version: 2,
        activePageId,
        pages: [{ id: activePageId, name: "Thumbs", layers }],
      };

      await page.goto(baseUrl);
      await page.getByLabel("Open file", { exact: true }).setInputFiles({
        name: "thumbs.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(design)),
      });

      await page
        .locator("canvas.shader-fill")
        .nth(shaderKinds.length - 1)
        .waitFor({ timeout: 30_000 });
      await page.waitForTimeout(2500);

      const captured = await page.evaluate(
        (kinds) => {
          const results: { kind: string; dataUrl: string }[] = [];

          for (const kind of kinds) {
            const canvas = document.querySelector(
              'canvas.shader-fill[data-shader-kind="' + kind + '"]',
            );

            if (!(canvas instanceof HTMLCanvasElement))
              throw new Error("Missing canvas for " + kind);

            const out = document.createElement("canvas");
            out.width = 256;
            out.height = 192;
            const ctx = out.getContext("2d");

            if (ctx === null) throw new Error("2D context unavailable");
            ctx.drawImage(canvas, 0, 0, 256, 192);
            results.push({ kind, dataUrl: out.toDataURL("image/webp", 0.85) });
          }

          return results;
        },
        [...shaderKinds],
      );

      const sizes = await Promise.all(
        captured.map(async ({ kind, dataUrl }) => {
          const prefix = "data:image/webp;base64,";

          if (!dataUrl.startsWith(prefix)) throw new Error("Expected WebP data URL for " + kind);
          const bytes = Buffer.from(dataUrl.slice(prefix.length), "base64");
          await writeFile(path.join(OUT_DIR, kind + ".webp"), bytes);

          return bytes.length;
        }),
      );

      const totalBytes = sizes.reduce((sum, size) => sum + size, 0);

      console.log(
        "Generated",
        captured.length,
        "WebP thumbnails (" + String(Math.round(totalBytes / 1024)) + " KB total)",
      );
    } finally {
      await browser.close();
    }
  } finally {
    server.kill("SIGTERM");
  }
}

void main();
