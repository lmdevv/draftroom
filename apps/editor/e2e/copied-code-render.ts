import { inflateSync } from "node:zlib";
import { expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { build } from "vite";
import { compileTailwind4 } from "./tailwind-helper.ts";

type Copied = { readonly react: string; readonly tailwind: string };

async function bundleCopiedComponent(source: string, name: string): Promise<string> {
  const virtualSource = "/virtual/" + name + ".tsx";
  const virtualEntry = "/virtual/" + name + "-entry.ts";

  const built = await build({
    configFile: false,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "error",
    plugins: [
      {
        name: "virtual-copied-code",
        resolveId(id) {
          if (id === virtualEntry || id === virtualSource) return id;

          return null;
        },
        load(id) {
          if (id === virtualSource) return source;

          if (id === virtualEntry) {
            return [
              'import { createRoot } from "react-dom/client";',
              'import { createElement } from "react";',
              "import Component from " + JSON.stringify(virtualSource) + ";",
              "createRoot(document.body).render(createElement(Component));",
            ].join("\n");
          }

          return null;
        },
      },
    ],
    build: { write: false, lib: { entry: virtualEntry, name: "CopiedMount", formats: ["iife"] } },
  });

  const result = Array.isArray(built) ? built[0] : built;

  if (result === undefined || !("output" in result)) throw new Error("Missing bundle output");

  return result.output[0].code;
}

async function captureRendered(
  browser: Browser,
  bundleCode: string,
  extraCss: string,
  offset: { readonly x: number; readonly y: number },
  fontFaceCss: string,
  screenshotPath: string,
) {
  const isolated = await browser.newPage({
    offline: true,
    viewport: { width: 1440, height: 900 },
  });

  try {
    await isolated.addStyleTag({ content: fontFaceCss + "\n" + extraCss });
    await isolated.addScriptTag({ content: bundleCode });
    const root = isolated.locator("body > *").first();
    await expect(root).toBeVisible();
    await isolated.evaluate(({ x, y }) => {
      document.body.style.margin = "0";
      document.body.style.padding = String(y) + "px 0 0 " + String(x) + "px";
      document.body.style.background = "#ffffff";
    }, offset);
    await isolated.evaluate(() => document.fonts.ready);

    return await root.screenshot({ path: screenshotPath });
  } finally {
    await isolated.close();
  }
}

async function extractCanvasFontCss(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const sheets: string[] = [];

    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules)) {
          if (rule instanceof CSSFontFaceRule) sheets.push(rule.cssText);
        }
      } catch {
        // Ignore inaccessible stylesheets
      }
    }

    // Inline font URLs as data URLs so the offline page loads the exact same Inter Variable binary.
    const resolved = await Promise.all(
      sheets.map(async (rule) => {
        const urls = Array.from(rule.matchAll(/url\((["']?)([^"')]+)\1\)/g))
          .map((match) => match[2])
          .filter(
            (rawUrl): rawUrl is string => rawUrl !== undefined && !rawUrl.startsWith("data:"),
          );

        const replacements = await Promise.all(
          urls.map(async (rawUrl) => {
            try {
              const resp = await fetch(rawUrl);
              const buf = await resp.arrayBuffer();
              const bytes = new Uint8Array(buf);
              let binary = "";

              for (const byte of bytes) binary += String.fromCharCode(byte);
              const mime = resp.headers.get("content-type") ?? "font/woff2";

              return [rawUrl, "data:" + mime + ";base64," + btoa(binary)] as const;
            } catch {
              return undefined;
            }
          }),
        );

        let next = rule;

        for (const entry of replacements) {
          if (entry !== undefined) next = next.replace(entry[0], entry[1]);
        }

        return next;
      }),
    );

    return resolved.join("\n");
  });
}

function decodePng(png: Buffer) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const colorType = png[25];
  const bpp = colorType === 6 ? 4 : 3;
  const chunks: Buffer[] = [];
  let pos = 8;

  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.subarray(pos + 4, pos + 8).toString("ascii");

    if (type === "IDAT") chunks.push(png.subarray(pos + 8, pos + 8 + len));
    pos += 12 + len;
  }

  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];

    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x] ?? 0;
      const a = x >= bpp ? (out[y * stride + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (out[(y - 1) * stride + x] ?? 0) : 0;
      const c = x >= bpp && y > 0 ? (out[(y - 1) * stride + x - bpp] ?? 0) : 0;
      let predictor = 0;

      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }

      out[y * stride + x] = (value + predictor) & 255;
    }
  }

  return { width, height, bpp, data: out };
}

/** Verify identical dimensions and <= 1/255 channel delta (8-bit hex alpha quantization). */
export function expectPixelParity(actual: Buffer, expected: Buffer, label: string) {
  if (actual.equals(expected)) return;
  const a = decodePng(actual);
  const b = decodePng(expected);
  expect({ width: a.width, height: a.height }, label + " dimensions").toEqual({
    width: b.width,
    height: b.height,
  });

  let maxDelta = 0;
  let diffPixels = 0;
  const total = a.width * a.height;

  for (let i = 0; i < total; i++) {
    const offA = i * a.bpp;
    const offB = i * b.bpp;

    const delta = Math.max(
      Math.abs((a.data[offA] ?? 0) - (b.data[offB] ?? 0)),
      Math.abs((a.data[offA + 1] ?? 0) - (b.data[offB + 1] ?? 0)),
      Math.abs((a.data[offA + 2] ?? 0) - (b.data[offB + 2] ?? 0)),
    );

    if (delta > 0) {
      diffPixels += 1;

      if (delta > maxDelta) maxDelta = delta;
    }
  }

  expect(
    maxDelta,
    label + " max channel delta (diffPixels=" + String(diffPixels) + ")",
  ).toBeLessThanOrEqual(1);
}

/** Copy the named board as React and as Tailwind with the keyboard. */
export async function copyBoard(page: Page, name: string): Promise<Copied> {
  await page.getByRole("button", { name, exact: true }).click();
  await page.keyboard.press("Alt+r");
  await expect(page.locator("output.status")).toHaveText("Copied React");
  const react = await page.evaluate(() => navigator.clipboard.readText());
  await page.keyboard.press("Alt+t");
  await expect(page.locator("output.status")).toHaveText("Copied Tailwind");
  const tailwind = await page.evaluate(() => navigator.clipboard.readText());

  return { react, tailwind };
}

/** Run both kinds of copied code in an empty page and compare them with the canvas. */
export async function expectCanvasParity(
  { page, browser, info }: { page: Page; browser: Browser; info: TestInfo },
  board: { readonly id: string; readonly name: string },
  { react, tailwind }: Copied,
) {
  const fontFaceCss = await extractCanvasFontCss(page);

  // Center on the selected board, then zoom to 100% so canvas pixels are exact 1:1 CSS pixels.
  await page.keyboard.press("Shift+Digit2");
  await page.keyboard.press("Shift+Digit0");
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

  // Deselect on canvas before capturing canvas screenshot
  await page.keyboard.press("Escape");
  const original = page.locator('[data-id="' + board.id + '"]');
  await expect(original).toBeVisible();
  const bounds = await original.boundingBox();

  if (bounds === null) throw new Error("Missing board bounds for " + board.name);

  const canvasShot = await original.screenshot({
    path: info.outputPath(board.id + "-canvas.png"),
  });

  const [reactBundle, twBundle, twCss] = await Promise.all([
    bundleCopiedComponent(react, board.id + "-react"),
    bundleCopiedComponent(tailwind, board.id + "-tw"),
    compileTailwind4(tailwind),
  ]);

  const [reactShot, twShot] = await Promise.all([
    captureRendered(
      browser,
      reactBundle,
      "",
      bounds,
      fontFaceCss,
      info.outputPath(board.id + "-react.png"),
    ),
    captureRendered(
      browser,
      twBundle,
      twCss,
      bounds,
      fontFaceCss,
      info.outputPath(board.id + "-tw.png"),
    ),
  ]);

  expectPixelParity(reactShot, canvasShot, board.name + " React CSS pixel parity");
  expectPixelParity(twShot, canvasShot, board.name + " Tailwind 4 pixel parity");
  expect(reactShot.equals(twShot), board.name + " React CSS === Tailwind 4").toBe(true);
}
