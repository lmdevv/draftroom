import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { connect as netConnect } from "node:net";
import type { Duplex } from "node:stream";
import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { Option, Predicate, Redacted, Schema } from "effect";
import {
  createAiProviderHandler,
  createMemoryAiKeyStore,
  isAiProviderPath,
} from "../server/ai-provider.ts";
import { defaultModelCapabilities } from "../src/ai-models.ts";
import { enable, invoke } from "./mcp-client.ts";

const testApiKey = "sk-or-v1-e2e-fake-secret-do-not-expose-777";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function roots(page: Page) {
  return page.locator(".camera > [data-id]");
}

const FakeImageRequest = Schema.Struct({
  model: Schema.String,
  prompt: Schema.optionalKey(Schema.String),
  aspect_ratio: Schema.optionalKey(Schema.String),
  output_format: Schema.optionalKey(Schema.String),
  response_format: Schema.optionalKey(Schema.String),
  frame_count: Schema.optionalKey(Schema.Finite),
  frame_duration_ms: Schema.optionalKey(Schema.Finite),
  input_references: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        type: Schema.Literal("image_url"),
        image_url: Schema.Struct({ url: Schema.String }),
      }),
    ),
  ),
});

type FakeImageRequest = typeof FakeImageRequest.Type;

const decodeFakeRequest = Schema.decodeUnknownOption(Schema.fromJsonString(FakeImageRequest));

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (const byte of bytes) {
    crc ^= byte;

    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  Buffer.from(data).copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  chunk.writeUInt32BE(crc, 8 + data.length);

  return chunk;
}

/** Generate a valid RGBA PNG buffer with exact pixel dimensions and solid or patterned colors. */
function makePng(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => readonly [number, number, number, number],
): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0;

    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelAt(x, y);
      const offset = rowStart + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }

  const idat = deflateSync(raw);

  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}

/** Minimal valid 4x4 animated GIF89a with NETSCAPE2.0 looping extension. */
const sampleGifBuffer = Buffer.from(
  "R0lGODlhBAAEAIAAAP///2NG7SH/C05FVFNDQVBFMi4wAwEAAAAh+QQBCgAAACwAAAAABAAEAAACA4SPBQoAIfkEAQoAAAAsAAAAAAQABAAAAgOEkwUKADs=",
  "base64",
);

const sampleVectorSvg = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180" viewBox="0 0 240 180">',
  '<rect x="12" y="12" width="216" height="156" rx="18" fill="#1e3a8a"/>',
  '<circle cx="120" cy="90" r="46" fill="#f97316"/>',
  "</svg>",
].join("");

type RecordedOpenRouterRequest = {
  readonly method: string;
  readonly url: string;
  readonly auth: string | undefined;
  readonly body: FakeImageRequest | undefined;
};

type FakeOpenRouterConfig = {
  readonly omitModels?: readonly string[];
  readonly failModels?: Readonly<
    Record<string, { readonly status: number; readonly message?: string }>
  >;
  readonly delayMs?: number;
  readonly returnSvg?: string;
};

function dimensionsForRatio(ratio: string): readonly [number, number] {
  if (ratio === "16:9") return [320, 180];

  if (ratio === "3:2") return [300, 200];

  if (ratio === "9:16") return [180, 320];

  return [240, 240];
}

function startServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ readonly server: Server; readonly port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (address === null || Predicate.isString(address)) {
        reject(new Error("Missing port"));

        return;
      }

      resolve({ server, port: address.port });
    });
  });
}

function stopServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

async function startFixture(
  baseURL: string,
  options?: { readonly envKey?: string; readonly initialConfig?: FakeOpenRouterConfig },
) {
  const upstreamUrl = new URL(baseURL);
  const requests: RecordedOpenRouterRequest[] = [];
  let config: FakeOpenRouterConfig = options?.initialConfig ?? {};

  const fakeOpenRouter = await startServer((req, res) => {
    if (req.method === "GET" && req.url === "/api/v1/images/models") {
      requests.push({
        method: "GET",
        url: req.url,
        auth: req.headers.authorization,
        body: undefined,
      });

      const omitted = new Set(config.omitModels ?? []);

      const data = Object.values(defaultModelCapabilities).flatMap((item) =>
        omitted.has(item.id)
          ? []
          : [
              {
                id: item.id,
                name: item.id,
                architecture: {
                  input_modalities: item.acceptsText ? ["text", "image"] : ["image"],
                  output_modalities: ["image"],
                },
                supported_parameters: item.supportedParameters,
              },
            ],
      );

      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data }));

      return;
    }

    if (req.method === "POST" && req.url === "/api/v1/images") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const decoded = decodeFakeRequest(raw);

        if (Option.isNone(decoded)) {
          res.writeHead(400, { "Content-Type": "application/json" }).end('{"error":{"code":400}}');

          return;
        }

        const parsed = decoded.value;

        requests.push({
          method: "POST",
          url: req.url ?? "",
          auth: req.headers.authorization,
          body: parsed,
        });

        const respond = () => {
          if (res.writableEnded || req.destroyed) return;

          const model = parsed.model;
          const failure = config.failModels?.[model];

          if (failure !== undefined) {
            res.writeHead(failure.status, { "Content-Type": "application/json" }).end(
              JSON.stringify({
                error: {
                  code: failure.status,
                  message: failure.message ?? "Upstream error echoing " + testApiKey,
                },
              }),
            );

            return;
          }

          if (parsed.output_format === "svg") {
            const svg = config.returnSvg ?? sampleVectorSvg;
            res.writeHead(200, { "Content-Type": "application/json" }).end(
              JSON.stringify({
                created: 1748372400,
                data: [
                  {
                    b64_json: Buffer.from(svg, "utf8").toString("base64"),
                    media_type: "image/svg+xml",
                  },
                ],
              }),
            );

            return;
          }

          if (parsed.output_format === "gif") {
            res.writeHead(200, { "Content-Type": "application/json" }).end(
              JSON.stringify({
                created: 1748372400,
                data: [
                  {
                    b64_json: sampleGifBuffer.toString("base64"),
                    media_type: "image/gif",
                  },
                ],
              }),
            );

            return;
          }

          if (model === "recraft/remove-background") {
            const png = makePng(280, 220, (x, y) => {
              const dx = x - 140;
              const dy = y - 110;

              return dx * dx + dy * dy < 60 * 60 ? [16, 185, 129, 255] : [0, 0, 0, 0];
            });

            res.writeHead(200, { "Content-Type": "application/json" }).end(
              JSON.stringify({
                created: 1748372400,
                data: [{ b64_json: png.toString("base64"), media_type: "image/png" }],
              }),
            );

            return;
          }

          const dims = dimensionsForRatio(parsed.aspect_ratio ?? "1:1");

          const color: readonly [number, number, number, number] = model.includes("gemini")
            ? [37, 99, 235, 255]
            : model.includes("grok")
              ? [234, 88, 12, 255]
              : model.includes("seedream")
                ? [16, 185, 129, 255]
                : [99, 70, 237, 255];

          const png = makePng(dims[0], dims[1], (x, y) =>
            x < dims[0] / 2 && y < dims[1] / 2 ? color : [245, 243, 255, 255],
          );

          res.writeHead(200, { "Content-Type": "application/json" }).end(
            JSON.stringify({
              created: 1748372400,
              data: [{ b64_json: png.toString("base64"), media_type: "image/png" }],
            }),
          );
        };

        const delay = config.delayMs ?? 0;

        if (delay > 0) {
          const timer = setTimeout(respond, delay);
          req.once("close", () => clearTimeout(timer));
        } else {
          respond();
        }
      });

      return;
    }

    res.writeHead(404).end();
  });

  const aiHandler = createAiProviderHandler({
    keyStore: createMemoryAiKeyStore({
      envKey: options?.envKey !== undefined ? Redacted.make(options.envKey) : undefined,
    }),
    baseUrl: "http://127.0.0.1:" + String(fakeOpenRouter.port) + "/api/v1",
  });

  const hostProxy = await startServer((req, res) => {
    if (isAiProviderPath(req.url)) {
      aiHandler(req, res);

      return;
    }

    const forwardedHeaders = { ...req.headers, host: upstreamUrl.host };

    if (forwardedHeaders.origin !== undefined) {
      forwardedHeaders.origin = upstreamUrl.origin;
    }

    const forward = httpRequest(
      {
        hostname: upstreamUrl.hostname,
        port: Number(upstreamUrl.port),
        path: req.url,
        method: req.method,
        headers: forwardedHeaders,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );

    forward.on("error", () => {
      if (!res.headersSent) res.writeHead(502).end();
    });

    req.pipe(forward);
  });

  const upgradedSockets = new Set<Duplex>();

  // Tunnel WebSocket upgrades (for MCP / Vite HMR) to the underlying Vite server.
  hostProxy.server.on("upgrade", (req, socket, head) => {
    upgradedSockets.add(socket);
    socket.once("close", () => upgradedSockets.delete(socket));

    const upstream = netConnect(Number(upstreamUrl.port), upstreamUrl.hostname, () => {
      upgradedSockets.add(upstream);
      upstream.once("close", () => upgradedSockets.delete(upstream));

      const lines = [
        (req.method ?? "GET") + " " + (req.url ?? "/") + " HTTP/1.1",
        "Host: " + upstreamUrl.host,
      ];

      for (const [key, value] of Object.entries(req.headers)) {
        const lower = key.toLowerCase();

        if (lower === "host" || value === undefined) continue;

        if (lower === "origin") {
          lines.push("Origin: " + upstreamUrl.origin);
          continue;
        }

        if (Array.isArray(value)) {
          for (const item of value) lines.push(key + ": " + item);
        } else {
          lines.push(key + ": " + value);
        }
      }

      upstream.write(lines.join("\r\n") + "\r\n\r\n");

      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });

    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });

  return {
    appOrigin: "http://127.0.0.1:" + String(hostProxy.port),
    requests,
    setConfig(next: FakeOpenRouterConfig) {
      config = next;
    },
    async close() {
      for (const socket of upgradedSockets) socket.destroy();
      upgradedSockets.clear();
      await stopServer(hostProxy.server);
      await stopServer(fakeOpenRouter.server);
    },
  };
}

function lastPost(
  requests: readonly RecordedOpenRouterRequest[],
): RecordedOpenRouterRequest | undefined {
  for (let i = requests.length - 1; i >= 0; i -= 1) {
    const entry = requests[i];

    if (entry?.method === "POST") return entry;
  }

  return undefined;
}

async function assertKeyNeverInBrowser(page: Page, secret: string) {
  const leaked = await page.evaluate(async (needle) => {
    if (document.documentElement.outerHTML.includes(needle)) return "dom";

    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);

      if (k !== null && (k.includes(needle) || (localStorage.getItem(k) ?? "").includes(needle))) {
        return "localStorage:" + k;
      }
    }

    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);

      if (
        k !== null &&
        (k.includes(needle) || (sessionStorage.getItem(k) ?? "").includes(needle))
      ) {
        return "sessionStorage:" + k;
      }
    }

    const idb = globalThis.indexedDB;

    if ("databases" in idb) {
      const dbs = await idb.databases();

      const results = await Promise.all(
        dbs.map(
          (dbInfo) =>
            new Promise<string | null>((resolve) => {
              const name = dbInfo.name;

              if (name === undefined) {
                resolve(null);

                return;
              }

              const req = idb.open(name);
              req.addEventListener("error", () => resolve(null));
              req.addEventListener("success", () => {
                const db = req.result;
                const storeNames = Array.from(db.objectStoreNames);

                if (storeNames.length === 0) {
                  db.close();
                  resolve(null);

                  return;
                }

                try {
                  const tx = db.transaction(storeNames, "readonly");
                  let matched = false;
                  let pending = storeNames.length;

                  const done = () => {
                    pending -= 1;

                    if (pending === 0) {
                      db.close();
                      resolve(matched ? "indexedDB:" + name : null);
                    }
                  };

                  for (const storeName of storeNames) {
                    const getAll = tx.objectStore(storeName).getAll();

                    getAll.addEventListener("success", () => {
                      if (JSON.stringify(getAll.result).includes(needle)) matched = true;
                      done();
                    });
                    getAll.addEventListener("error", done);
                  }
                } catch {
                  db.close();
                  resolve(null);
                }
              });
            }),
        ),
      );

      const hit = results.find((entry) => entry !== null);

      if (hit !== undefined) return hit;
    }

    return null;
  }, secret);

  expect(leaked).toBeNull();
}

async function connectKeyViaDialog(page: Page, secret: string) {
  await page.getByRole("button", { name: "OpenRouter settings" }).click();
  const dialog = page.getByRole("dialog", { name: "OpenRouter API key" });
  await expect(dialog).toBeVisible();
  const input = dialog.locator('input[type="password"]');
  await input.fill(secret);
  await dialog.getByRole("button", { name: "Save key" }).click();
  await expect(dialog.getByText(/Connected/)).toBeVisible();
  await expect(input).toHaveValue("");
  await dialog.getByRole("button", { name: "Close AI settings" }).click();
}

test("creates images, 4-model pack with one failure, GIF, SVG, references, undo, reload, and keeps key off the page", async ({
  page,
  baseURL,
}, info) => {
  if (baseURL === undefined) throw new Error("Missing baseURL");

  const fixture = await startFixture(baseURL, {
    initialConfig: {
      omitModels: ["black-forest-labs/flux.2-pro"],
    },
  });

  try {
    await page.goto(fixture.appOrigin + "/");
    await button(page, "New document").click();

    // Open Create image via Shift+Ctrl+I; verify unconfigured notice and no automatic generation
    await page.keyboard.press("ControlOrMeta+Shift+I");
    const imageBar = page.locator('[data-ai-bar="image"]');
    await expect(imageBar).toBeVisible();
    await expect(imageBar.getByText(/Connect your OpenRouter API key/i)).toBeVisible();
    expect(fixture.requests.filter((r) => r.method === "POST")).toHaveLength(0);

    // Connect key through the small settings dialog
    await connectKeyViaDialog(page, testApiKey);
    await assertKeyNeverInBrowser(page, testApiKey);

    // Inspect model menu: default is 4-Model Pack, missing catalog model is marked Unavailable
    await imageBar.getByRole("button", { name: "Model" }).click();
    const modelMenu = imageBar.getByRole("menu", { name: "Choose model" });
    await expect(modelMenu).toBeVisible();
    await expect(modelMenu.getByRole("menuitemradio", { name: /FLUX\.2 Pro/ })).toBeDisabled();
    await expect(modelMenu.getByRole("menuitemradio", { name: /FLUX\.2 Pro/ })).toContainText(
      "Unavailable",
    );

    // Pick single model GPT Image 2.6 Flare and 16:9 aspect ratio
    await modelMenu.getByRole("menuitemradio", { name: /GPT Image 2\.6 Flare/ }).click();
    await imageBar.getByLabel("Aspect ratio").selectOption("16:9");
    await imageBar.getByLabel("Image prompt").fill("Coastal lighthouse at blue hour");
    await imageBar.getByRole("button", { name: "Create", exact: true }).click();

    // First-send disclosure appears BEFORE any POST is sent
    const consent = imageBar.getByRole("region", { name: "OpenRouter disclosure" });
    await expect(consent).toBeVisible();
    await expect(consent).toContainText(/OpenRouter/);
    await expect(consent).toContainText(/charged/);
    expect(fixture.requests.filter((r) => r.method === "POST")).toHaveLength(0);

    // Confirm first send -> places 320x180 PNG with real dimensions
    await consent.getByRole("button", { name: "Continue & send" }).click();
    await expect(roots(page)).toHaveCount(1);
    await expect(roots(page).first()).toHaveCSS("width", "320px");
    await expect(roots(page).first()).toHaveCSS("height", "180px");
    const firstPost = fixture.requests.find((r) => r.method === "POST");
    expect(firstPost?.auth).toBe("Bearer " + testApiKey);
    expect(firstPost?.body).toMatchObject({
      model: "openai/gpt-image-2.6-flare",
      response_format: "b64_json",
      aspect_ratio: "16:9",
      prompt: "Coastal lighthouse at blue hour",
    });

    // Undo removes it cleanly
    await button(page, "Undo").click();
    await expect(roots(page)).toHaveCount(0);

    // Test 4-Model Pack with one model failing (429): 3 succeed and are placed in 1 undo step, 1 failure reported by model
    fixture.setConfig({
      failModels: {
        "x-ai/grok-imagine-image-2.0": { status: 429 },
      },
    });
    await imageBar.getByRole("button", { name: "Model" }).click();
    await imageBar.getByRole("menuitemradio", { name: /4-Model Pack/ }).click();
    await imageBar.getByLabel("Aspect ratio").selectOption("3:2");
    await imageBar.getByLabel("Image prompt").fill("Minimal ceramic vase");
    await imageBar.getByRole("button", { name: "Create", exact: true }).click();

    await expect(roots(page)).toHaveCount(3);
    const packAlert = imageBar.getByRole("alert");
    await expect(packAlert).toContainText("Placed 3 of 4");
    await expect(packAlert).toContainText("Grok Imagine 2.0");
    await expect(packAlert).not.toContainText(testApiKey);

    // Single undo removes all 3 placed pack images at once
    await button(page, "Undo").click();
    await expect(roots(page)).toHaveCount(0);

    // Test animated GIF generation
    fixture.setConfig({});
    await imageBar.getByRole("button", { name: "Model" }).click();
    await imageBar.getByRole("menuitemradio", { name: /GPT Image 2\.6 GIF/ }).click();
    await imageBar.getByLabel("Image prompt").fill("Spinning geometric compass");
    await imageBar.getByRole("button", { name: "Create", exact: true }).click();
    await expect(roots(page)).toHaveCount(1);

    const gifBg = await roots(page)
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundImage);

    expect(gifBg).toContain("data:image/gif;base64,");
    const gifPost = lastPost(fixture.requests);
    expect(gifPost?.body).toMatchObject({
      model: "openai/gpt-image-2.6-flare",
      output_format: "gif",
      response_format: "b64_json",
    });

    // Reload persists the generated GIF artwork and still contains zero secret key
    await page.reload();
    await expect(roots(page)).toHaveCount(1);
    await assertKeyNeverInBrowser(page, testApiKey);

    // Create a text layer to test selected artwork + text references
    await button(page, "New document").click();
    await button(page, "Text").click();
    await page.mouse.click(420, 320);
    await expect(roots(page)).toHaveCount(1);
    await roots(page).first().dblclick();
    const inlineEditor = page.getByLabel("Edit on canvas");
    await inlineEditor.fill("Harbor Club");
    await inlineEditor.press("Escape");
    await button(page, "Text").first().click();

    // Open Create SVG via Shift+Ctrl+J (independent prompt & Recraft vector model)
    await page.keyboard.press("ControlOrMeta+Shift+J");
    const svgBar = page.locator('[data-ai-bar="svg"]');
    await expect(svgBar).toBeVisible();
    await expect(svgBar.getByLabel("SVG prompt")).toHaveValue("");
    await expect(svgBar.getByText(/1 ref \(1 text\)/)).toBeVisible();

    await svgBar.getByLabel("SVG prompt").fill("Vintage emblem");
    await svgBar.getByRole("button", { name: "Create", exact: true }).click();
    await svgBar.getByRole("button", { name: "Continue & send" }).click();

    await expect(roots(page)).toHaveCount(2);
    const svgGroup = page.locator('[data-name="Recraft V4.1 Vector"]');
    await expect(svgGroup).toBeVisible();
    await expect(svgGroup.locator('[data-kind="Path"]')).toHaveCount(2);

    const svgPost = lastPost(fixture.requests);
    expect(svgPost?.body).toMatchObject({
      model: "recraft/recraft-v4.1-vector",
      output_format: "svg",
      response_format: "b64_json",
    });
    expect(svgPost?.body?.prompt ?? "").toContain("Harbor Club");
    expect(svgPost?.body?.input_references?.length).toBe(1);

    // Desktop light screenshot with floating bar visible
    await page.screenshot({ path: info.outputPath("desktop-light-ai-bar.png") });

    // Malicious SVG from provider is rejected by importSvg and leaves document unchanged
    fixture.setConfig({
      returnSvg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    });
    await svgBar.getByLabel("SVG prompt").fill("Bad svg");
    await svgBar.getByRole("button", { name: "Create", exact: true }).click();
    await expect(svgBar.getByRole("alert")).toBeVisible();
    await expect(roots(page)).toHaveCount(2);

    await assertKeyNeverInBrowser(page, testApiKey);
  } finally {
    await fixture.close();
  }
});

test("supports remove background, local extract colors with zero network, vectorize link, cancel, file-switch guard, and provider errors", async ({
  page,
  baseURL,
}, info) => {
  if (baseURL === undefined) throw new Error("Missing baseURL");
  const fixture = await startFixture(baseURL, { envKey: testApiKey });

  try {
    await page.goto(fixture.appOrigin + "/");
    await button(page, "New document").click();

    // Import a colorful PNG image
    const sourcePng = makePng(160, 160, (x, y) => {
      if (x < 80) return [30, 58, 138, 255];

      if (y < 80) return [225, 29, 72, 255];

      return [16, 185, 129, 255];
    });

    await page.getByLabel("Image files").setInputFiles({
      name: "Poster.png",
      mimeType: "image/png",
      buffer: sourcePng,
    });

    const imageLayer = roots(page).first();
    await expect(imageLayer).toBeVisible();
    const beforeBg = await imageLayer.evaluate((el) => getComputedStyle(el).backgroundImage);

    // Open Create image bar -> Image actions menu has Vectorize, Extract colors, Remove background
    await page.keyboard.press("ControlOrMeta+Shift+I");
    const bar = page.locator('[data-ai-bar="image"]');
    await expect(bar).toBeVisible();
    await bar.getByRole("button", { name: "Image actions" }).click();
    const menu = bar.getByRole("menu", { name: "Selected image actions" });
    await expect(menu.getByRole("menuitem", { name: "Vectorize" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Extract colors" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Remove background" })).toBeVisible();

    // Extract colors locally: assert ZERO API or external network requests during extraction
    const requestsBeforeExtract = fixture.requests.length;
    const networkDuringExtract: string[] = [];
    const onRequest = (req: { url: () => string }) => networkDuringExtract.push(req.url());
    page.on("request", onRequest);
    await menu.getByRole("menuitem", { name: "Extract colors" }).click();
    const colorsDialog = page.getByRole("dialog", { name: "Extract colors" });
    await expect(colorsDialog).toBeVisible();
    await expect(colorsDialog.locator("[data-extracted-color]")).toHaveCount(3);
    expect(fixture.requests.length).toBe(requestsBeforeExtract);
    expect(networkDuringExtract.filter((url) => !url.endsWith(".woff2"))).toHaveLength(0);
    page.off("request", onRequest);

    // Add palette swatches to canvas in 1 undo step
    await colorsDialog.getByRole("button", { name: "Add swatches to canvas" }).click();
    await expect(colorsDialog).toBeHidden();
    await expect(roots(page)).toHaveCount(2);
    await button(page, "Undo").click();
    await expect(roots(page)).toHaveCount(1);

    // Reselect image and verify Vectorize link opens existing VectorizeDialog
    await button(page, "Poster").click();
    await bar.getByRole("button", { name: "Image actions" }).click();
    await bar.getByRole("menuitem", { name: "Vectorize" }).click();
    const vecDialog = page.getByRole("dialog", { name: "Vectorize image" });
    await expect(vecDialog).toBeVisible();
    await vecDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(vecDialog).toBeHidden();

    // Remove background through recraft/remove-background (gated by consent, no prompt sent, 1 undo step)
    await bar.getByRole("button", { name: "Image actions" }).click();
    await bar.getByRole("menuitem", { name: "Remove background" }).click();
    await bar.getByRole("button", { name: "Continue & send" }).click();

    await expect
      .poll(() => imageLayer.evaluate((el) => getComputedStyle(el).backgroundImage))
      .not.toBe(beforeBg);

    const removeBgPost = lastPost(fixture.requests);
    expect(removeBgPost?.body?.model).toBe("recraft/remove-background");
    expect(removeBgPost?.body?.prompt).toBeUndefined();
    expect(removeBgPost?.body?.input_references?.length).toBe(1);

    // Undo restores original image
    await button(page, "Undo").click();
    expect(await imageLayer.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe(beforeBg);

    // Provider error (402) shows plain message without echoing key and leaves document unchanged
    fixture.setConfig({
      failModels: {
        "openai/gpt-image-2.6-flare": {
          status: 402,
          message: "Key " + testApiKey + " out of credits",
        },
      },
    });
    await bar.getByRole("button", { name: "Model" }).click();
    await bar.getByRole("menuitemradio", { name: /GPT Image 2\.6 Flare/ }).click();
    await bar.getByLabel("Image prompt").fill("Mountain peak");
    await bar.getByRole("button", { name: "Create", exact: true }).click();
    await expect(bar.getByRole("alert")).toContainText(/Insufficient OpenRouter credits/);
    await expect(bar.getByRole("alert")).not.toContainText(testApiKey);
    await expect(roots(page)).toHaveCount(1);

    // Slow generation shows ephemeral placeholder NOT saved in localStorage, and Cancel places nothing
    fixture.setConfig({ delayMs: 2500 });
    await bar.getByLabel("Image prompt").fill("Slow sunrise");
    await bar.getByRole("button", { name: "Create", exact: true }).click();
    const placeholder = page.locator("[data-ai-placeholder]");
    await expect(placeholder).toHaveCount(1);

    const savedDuringWait = await page.evaluate(() =>
      localStorage.getItem("draftroom.document.v1"),
    );

    expect(savedDuringWait).not.toContain("Slow sunrise");
    expect(savedDuringWait).not.toContain("ai-placeholder");

    await bar.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(placeholder).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(roots(page)).toHaveCount(1);

    // Switching files while waiting aborts placement so the new document stays empty
    await bar.getByLabel("Image prompt").fill("Aborted by file switch");
    await bar.getByRole("button", { name: "Create", exact: true }).click();
    await expect(placeholder).toHaveCount(1);
    await button(page, "New document").click();
    await expect(placeholder).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(roots(page)).toHaveCount(0);

    // Screenshots in light & dark at desktop and narrow viewports
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: info.outputPath("desktop-dark-ai-bar.png") });

    await page.setViewportSize({ width: 430, height: 844 });
    await page.screenshot({ path: info.outputPath("narrow-dark-ai-bar.png") });

    await page.emulateMedia({ colorScheme: "light" });
    await page.screenshot({ path: info.outputPath("narrow-light-ai-bar.png") });

    await assertKeyNeverInBrowser(page, testApiKey);
  } finally {
    await fixture.close();
  }
});

test("MCP generate_image uses live OpenRouter when a key is set and a model is named, and keeps offline behavior otherwise", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("Missing baseURL");
  const fixture = await startFixture(baseURL, { envKey: testApiKey });

  try {
    await page.goto(fixture.appOrigin + "/");
    await button(page, "New document").click();
    const { client } = await enable(page, true);

    try {
      // Without model -> existing offline generator runs, zero OpenRouter calls
      const offline = await invoke(client, "generate_image", {
        prompt: "Coral waves",
        width: 160,
        height: 120,
      });

      expect(offline).toMatchObject({
        nodes: [{ kind: "Rectangle", geometry: { width: 160, height: 120 } }],
      });
      expect(fixture.requests.filter((r) => r.method === "POST")).toHaveLength(0);

      // With model -> live OpenRouter provider runs with real decoded dimensions, never leaking key
      const live = await invoke(client, "generate_image", {
        prompt: "Editorial lantern",
        model: "openai/gpt-image-2.6-flare",
        aspectRatio: "16:9",
      });

      expect(JSON.stringify(live)).not.toContain(testApiKey);
      expect(live).toMatchObject({
        nodes: [{ kind: "Rectangle", geometry: { width: 320, height: 180 } }],
      });
      expect(fixture.requests.filter((r) => r.method === "POST")).toHaveLength(1);
    } finally {
      await client.close();
    }
  } finally {
    await fixture.close();
  }
});
