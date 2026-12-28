import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  googleFamilyOf,
  LayerId,
  newLayer,
  PageId,
  typographyOf,
  type DesignFile,
  type Sheet,
} from "@draftroom/core";
import { button, enable, invoke } from "./mcp-client.ts";
import { savedText } from "./menu.ts";

type RecordedRequest = {
  readonly url: string;
  readonly referer: string | undefined;
  readonly cookie: string | undefined;
};

type FakeGoogleServer = {
  readonly baseUrl: string;
  readonly requests: RecordedRequest[];
  setFailMode: (fail: boolean) => void;
  close: () => Promise<void>;
};

const fontRoot = fileURLToPath(new URL("../node_modules", import.meta.url));

function readUIntBase128(bytes: Uint8Array, start: number) {
  let accum = 0;

  for (let i = 0; i < 5; i += 1) {
    const b = bytes[start + i];

    if (b === undefined) return undefined;
    accum = (accum << 7) | (b & 0x7f);

    if ((b & 0x80) === 0) return { value: accum, next: start + i + 1 };
  }

  return undefined;
}

/** Flip the `flags` hidden bit (0x0001) on one axis inside a real WOFF2 file's `fvar` table. */
function hideAxisInWoff2(woff2: Uint8Array, targetTag: string): Uint8Array {
  const view = new DataView(woff2.buffer, woff2.byteOffset, woff2.byteLength);
  const numTables = view.getUint16(12, false);
  const totalComp = view.getUint32(20, false);

  const entries: { readonly tagIdx: number; readonly len: number }[] = [];
  let offset = 48;

  for (let i = 0; i < numTables; i += 1) {
    const flags = woff2[offset] ?? 0;
    offset += 1;
    const tagIdx = flags & 0x3f;

    if (tagIdx === 63) offset += 4;
    const orig = readUIntBase128(woff2, offset);

    if (orig === undefined) throw new Error("Invalid WOFF2 directory");
    offset = orig.next;
    let streamLen = orig.value;
    const tv = (flags >>> 6) & 3;
    const isTransformed = tagIdx === 10 || tagIdx === 11 ? tv !== 3 : tagIdx === 3 && tv === 1;

    if (isTransformed) {
      const tr = readUIntBase128(woff2, offset);

      if (tr === undefined) throw new Error("Invalid transformed WOFF2 length");
      offset = tr.next;
      streamLen = tr.value;
    }

    entries.push({ tagIdx, len: streamLen });
  }

  const dirEnd = offset;
  const raw = new Uint8Array(brotliDecompressSync(woff2.subarray(dirEnd, dirEnd + totalComp)));

  let cursor = 0;

  for (const entry of entries) {
    // Known WOFF2 tag index 47 is `fvar`.
    if (entry.tagIdx === 47) {
      const fvarView = new DataView(raw.buffer, raw.byteOffset + cursor, entry.len);
      const axesOffset = fvarView.getUint16(4, false);
      const axisCount = fvarView.getUint16(8, false);
      const axisSize = fvarView.getUint16(10, false);

      for (let i = 0; i < axisCount; i += 1) {
        const rec = cursor + axesOffset + i * axisSize;

        const tag = String.fromCharCode(
          raw[rec] ?? 0,
          raw[rec + 1] ?? 0,
          raw[rec + 2] ?? 0,
          raw[rec + 3] ?? 0,
        );

        if (tag === targetTag) {
          const flags = fvarView.getUint16(axesOffset + i * axisSize + 16, false);
          fvarView.setUint16(axesOffset + i * axisSize + 16, flags | 0x0001, false);
        }
      }
    }

    cursor += entry.len;
  }

  const recompressed = new Uint8Array(
    brotliCompressSync(raw, {
      params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT },
    }),
  );

  const paddedLen = (dirEnd + recompressed.byteLength + 3) & ~3;
  const out = new Uint8Array(paddedLen);
  out.set(woff2.subarray(0, dirEnd), 0);
  out.set(recompressed, dirEnd);

  const outView = new DataView(out.buffer);
  outView.setUint32(8, out.byteLength, false);
  outView.setUint32(20, recompressed.byteLength, false);

  return out;
}

function isTcpAddress(value: AddressInfo | string | null): value is AddressInfo {
  return value !== null && Object.prototype.toString.call(value) === "[object Object]";
}

async function startFakeGoogleServer(): Promise<FakeGoogleServer> {
  const [serifNormal, serifItalic, monoNormal] = await Promise.all([
    readFile(
      resolve(
        fontRoot,
        "@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-normal.woff2",
      ),
    ),
    readFile(
      resolve(
        fontRoot,
        "@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-italic.woff2",
      ),
    ),
    readFile(
      resolve(
        fontRoot,
        "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
      ),
    ),
  ]);

  const hiddenOpszNormal = hideAxisInWoff2(new Uint8Array(serifNormal), "opsz");

  const requests: RecordedRequest[] = [];
  let failMode = false;

  let baseUrl = "";

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? "/";

    requests.push({
      url,
      referer: req.headers.referer,
      cookie: req.headers.cookie,
    });

    res.setHeader("Access-Control-Allow-Origin", "*");

    if (failMode) {
      res.statusCode = 503;
      res.end("Unavailable");

      return;
    }

    const parsed = new URL(url, baseUrl);

    if (parsed.pathname === "/css2") {
      const familySpec = parsed.searchParams.get("family") ?? "";
      const [rawName, axisSpec = ""] = familySpec.split(":");
      const family = (rawName ?? "").replaceAll("+", " ").trim();
      const isItalic = axisSpec.includes("ital@1") || axisSpec.includes("ital,");
      const slug = encodeURIComponent(family.toLowerCase().replaceAll(" ", "-"));
      const style = isItalic ? "italic" : "normal";
      const staticWeightMatch = /wght@(?:1,)?(\d+)$/.exec(axisSpec);

      const weight =
        staticWeightMatch?.[1] ??
        (family === "Aclonica" || family === "Ubuntu" ? "400" : "200 900");

      const weightSuffix = staticWeightMatch?.[1] !== undefined ? "-w" + staticWeightMatch[1] : "";
      const preview = parsed.searchParams.has("text");

      const blocks = preview
        ? [
            `@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: ${weight};
  font-display: swap;
  src: url(${baseUrl}/fonts/${slug}-preview.woff2) format('woff2');
}`,
          ]
        : [
            `@font-face {
  font-family: '${family}';
  font-style: ${style};
  font-weight: ${weight};
  font-display: swap;
  src: url(${baseUrl}/fonts/${slug}-${style}${weightSuffix}-cyrillic.woff2) format('woff2');
  unicode-range: U+0400-04FF;
}`,
            `@font-face {
  font-family: '${family}';
  font-style: ${style};
  font-weight: ${weight};
  font-display: swap;
  src: url(${baseUrl}/fonts/${slug}-${style}${weightSuffix}-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}`,
          ];

      res.statusCode = 200;
      res.setHeader("Content-Type", "text/css; charset=utf-8");
      res.end(blocks.join("\n"));

      return;
    }

    if (parsed.pathname.startsWith("/fonts/")) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "font/woff2");

      if (parsed.pathname.includes("newsreader")) {
        res.end(Buffer.from(hiddenOpszNormal));

        return;
      }

      if (parsed.pathname.includes("ubuntu") || parsed.pathname.includes("aclonica")) {
        res.end(monoNormal);

        return;
      }

      res.end(parsed.pathname.includes("-italic-") ? serifItalic : serifNormal);

      return;
    }

    res.statusCode = 404;
    res.end("Not found");
  });

  await new Promise<void>((resolveReady) => {
    server.listen(0, "127.0.0.1", () => resolveReady());
  });

  const address = server.address();

  if (!isTcpAddress(address)) {
    throw new Error("Expected TCP address for fake Google Fonts server");
  }

  baseUrl = "http://127.0.0.1:" + String(address.port);

  return {
    baseUrl,
    requests,
    setFailMode: (next) => {
      failMode = next;
    },
    close: () =>
      new Promise<void>((resolveClose) => {
        server.closeAllConnections();
        server.close(() => resolveClose());
      }),
  };
}

async function blockRealGoogle(page: Page) {
  await page.route(/fonts\.google(?:apis)?\.com|fonts\.gstatic\.com/i, async (route) => {
    await route.abort();
    throw new Error("Unexpected real Google Fonts network request: " + route.request().url());
  });
}

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) throw new Error("Expected visible element bounds");

  return box;
}

const hug = { mode: "hug", min: null, max: null } as const;

const card = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 320, height: 140 }),
  name: "Poster",
  fill: "#fff9eb",
  widthSizing: hug,
  heightSizing: hug,
  layout: { direction: "column", gap: 8, padding: 24, align: "start", justify: "start" } as const,
};

const headline = {
  ...newLayer(LayerId.make("headline"), "Text", { x: 0, y: 0, width: 220, height: 50 }, card.id),
  name: "Headline",
  text: "Editorial Specimen 1234",
  bold: false,
  fontSize: 36,
  fill: "#173f37",
  widthSizing: hug,
  heightSizing: hug,
};

test("offline catalog search, favourites, lazy previews, on-demand loading, hug re-measurement and offline cache", async ({
  page,
}, info) => {
  const server = await startFakeGoogleServer();

  try {
    await blockRealGoogle(page);
    await page.goto("/?googleFontsBase=" + encodeURIComponent(server.baseUrl));

    const sheet: Sheet = { version: 1, name: "Google study", layers: [card, headline] };
    await page.getByLabel("Open file").setInputFiles({
      name: "google-study.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(sheet)),
    });
    await button(page, "Headline").click();
    await page.evaluate(() => document.fonts.ready);

    // Default Inter makes zero requests to Google Fonts.
    expect(server.requests).toHaveLength(0);

    const frame = page.locator('[data-id="card"]');
    const beforeWidth = (await bounds(frame)).width;

    // Open Font Menu combobox, search offline, verify keyboard navigation and star a favourite.
    await page.getByRole("button", { name: "Font family", exact: true }).click();
    const search = page.getByRole("combobox", { name: "Search fonts" });
    await expect(search).toBeFocused();
    await search.fill("Playfair Display");

    const playfairOption = page
      .locator('[role="menuitemradio"][data-family="google:Playfair Display"]')
      .first();

    await expect(playfairOption).toBeVisible();

    // Wait briefly for the lazy preview request and assert strict privacy headers.
    await expect
      .poll(() => server.requests.some((req) => req.url.includes("&text=Playfair")))
      .toBe(true);

    for (const req of server.requests) {
      expect(req.referer).toBeUndefined();
      expect(req.cookie).toBeUndefined();
    }

    // Favourite persists per browser, NOT in the saved document JSON.
    await page.getByRole("button", { name: "Add Playfair Display favourite" }).click();
    await search.fill("");
    await expect(page.locator(".font-menu-header", { hasText: "Favourites" })).toBeVisible();
    await expect(page.locator(".font-menu-header", { hasText: "In this file" })).toBeVisible();
    await expect(page.locator(".font-menu-header", { hasText: "Google" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("font-menu-favourites.png") });

    // Select via keyboard navigation.
    await search.fill("Playfair Display");
    await search.press("Enter");

    // Verify only normal latin subset woff2 is fetched (no italic, no cyrillic).
    await expect
      .poll(() =>
        server.requests.some((req) =>
          req.url.includes("/fonts/playfair-display-normal-latin.woff2"),
        ),
      )
      .toBe(true);

    expect(server.requests.some((req) => req.url.includes("-italic-"))).toBe(false);
    expect(server.requests.some((req) => req.url.includes("-cyrillic."))).toBe(false);

    // Verify face loaded and auto-sized hug parent re-measured cleanly.
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from(document.fonts).some(
            (face) =>
              face.family.replace(/^["']|["']$/g, "") === "Playfair Display" &&
              face.status === "loaded",
          ),
        ),
      )
      .toBe(true);

    const afterWidth = (await bounds(frame)).width;
    expect(afterWidth).not.toBe(beforeWidth);

    // Document JSON stores family-only reference, never a URL and never favourites.
    const saved = await savedText(page).then((text) => text ?? "");
    expect(saved).toContain('"google:Playfair Display"');
    expect(saved).not.toContain("127.0.0.1");
    expect(saved).not.toContain("favourites");

    // Offline cache reuse: fail the fake server and reload; cached face still loads with 0 new font fetches.
    server.setFailMode(true);
    const beforeReloadCount = server.requests.length;
    await page.reload();
    await button(page, "Headline").click();

    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from(document.fonts).some(
            (face) =>
              face.family.replace(/^["']|["']$/g, "") === "Playfair Display" &&
              face.status === "loaded",
          ),
        ),
      )
      .toBe(true);

    expect(server.requests.length).toBe(beforeReloadCount);
    await expect(page.locator(".font-notices")).toHaveCount(0);

    // Favourite survived reload in browser storage.
    await page.getByRole("button", { name: "Font family", exact: true }).click();
    await expect(page.locator(".font-menu-header", { hasText: "Favourites" })).toBeVisible();
  } finally {
    await server.close();
  }
});

test("handles offline missing-font indicator with retry, active-page loading and privacy toggle", async ({
  page,
}) => {
  const server = await startFakeGoogleServer();

  try {
    await blockRealGoogle(page);
    server.setFailMode(true);
    await page.goto("/?googleFontsBase=" + encodeURIComponent(server.baseUrl));

    const aclonica = googleFamilyOf("Aclonica");
    const ubuntu = googleFamilyOf("Ubuntu");

    if (aclonica === undefined || ubuntu === undefined) throw new Error("Expected GoogleFamily");

    const file: DesignFile = {
      version: 2,
      name: "Pages study",
      activePageId: PageId.make("page-1"),
      pages: [
        {
          id: PageId.make("page-1"),
          name: "Cover",
          layers: [
            {
              ...headline,
              id: LayerId.make("p1-text"),
              parent: null,
              name: "Cover Title",
              typography: { ...typographyOf(headline), family: aclonica },
            },
          ],
        },
        {
          id: PageId.make("page-2"),
          name: "Notes",
          layers: [
            {
              ...headline,
              id: LayerId.make("p2-text"),
              parent: null,
              name: "Notes Title",
              typography: { ...typographyOf(headline), family: ubuntu },
            },
          ],
        },
      ],
    };

    await page.getByLabel("Open file").setInputFiles({
      name: "pages.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(file)),
    });

    // Only Page 1's font is requested on open; missing-font notice + Retry appear.
    await expect(page.locator(".font-notices")).toContainText("Aclonica");
    expect(server.requests.some((req) => req.url.includes("Aclonica"))).toBe(true);
    expect(server.requests.some((req) => req.url.includes("Ubuntu"))).toBe(false);

    // Re-enable server and click Retry -> loads cleanly and clears indicator.
    server.setFailMode(false);
    await page.locator(".font-notices").getByRole("button", { name: "Retry" }).click();
    await expect(page.locator(".font-notices")).toHaveCount(0);
    await expect
      .poll(() =>
        server.requests.some((req) => req.url.includes("/fonts/aclonica-normal-latin.woff2")),
      )
      .toBe(true);

    // Switch to Page 2 -> Page 2's Google font loads on activation.
    await page.getByRole("button", { name: "Switch to Notes", exact: true }).click();
    await expect
      .poll(() =>
        server.requests.some((req) => req.url.includes("/fonts/ubuntu-normal-latin.woff2")),
      )
      .toBe(true);

    // Privacy toggle: turn Google Fonts off and pick Lora -> 0 network requests for Lora.
    const toggle = page.getByRole("checkbox", { name: "Allow Google Fonts" });
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(toggle).not.toBeChecked();

    await button(page, "Notes Title").click();
    await page.getByRole("button", { name: "Font family", exact: true }).click();
    const search = page.getByRole("combobox", { name: "Search fonts" });
    await search.fill("Lora");
    await page.locator('[role="menuitemradio"][data-family="google:Lora"]').first().click();

    await expect(page.locator(".font-notices")).toContainText("Google Fonts disabled");
    expect(server.requests.some((req) => req.url.includes("Lora"))).toBe(false);

    // With Google Fonts disabled, HTML, PNG and MCP exports of uncached Lora make 0 requests
    // and report the missing family in both UI status and MCP results.
    const countBeforeExports = server.requests.length;
    const htmlPending = page.waitForEvent("download");
    await button(page, "Export HTML").click();
    await htmlPending;
    await expect(page.locator("output.status")).toContainText("missing fonts: Lora");

    const pngPending = page.waitForEvent("download");
    await button(page, "Download PNG").click();
    await pngPending;
    await expect(page.locator("output.status")).toContainText("missing fonts: Lora");

    const { client } = await enable(page, false);

    try {
      const shot = await invoke(client, "get_screenshot", { nodeId: "p2-text" });
      expect(shot).toMatchObject({ missingFonts: ["Lora"] });
    } finally {
      await client.close();
    }

    expect(server.requests.length).toBe(countBeforeExports);
  } finally {
    await server.close();
  }
});

test("text details axes, hidden axis suppression, OpenType features surviving weight change and underline panel", async ({
  page,
}, info) => {
  const server = await startFakeGoogleServer();

  try {
    await blockRealGoogle(page);
    await page.goto("/?googleFontsBase=" + encodeURIComponent(server.baseUrl));

    const fraunces = googleFamilyOf("Fraunces");
    const newsreader = googleFamilyOf("Newsreader");

    if (fraunces === undefined || newsreader === undefined)
      throw new Error("Expected GoogleFamily");

    const sheet: Sheet = {
      version: 1,
      name: "Details study",
      layers: [
        card,
        {
          ...headline,
          typography: { ...typographyOf(headline), family: fraunces, weight: 400 },
        },
        {
          ...headline,
          id: LayerId.make("hidden-axis"),
          name: "Hidden Axis",
          typography: { ...typographyOf(headline), family: newsreader, weight: 400 },
        },
      ],
    };

    await page.getByLabel("Open file").setInputFiles({
      name: "details.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(sheet)),
    });

    await button(page, "Headline").click();
    await expect
      .poll(() =>
        server.requests.some((req) => req.url.includes("/fonts/fraunces-normal-latin.woff2")),
      )
      .toBe(true);

    const copy = page.locator('[data-id="headline"] .copy');

    // Automatic optical size toggle -> uncheck reveals Optical Size slider -> 1 undo step.
    const autoOptical = page.getByRole("checkbox", { name: "Automatic optical size" });
    await expect(autoOptical).toBeChecked();
    await autoOptical.uncheck();
    await expect(copy).toHaveCSS("font-optical-sizing", "none");

    const opszSlider = page.getByRole("slider", { name: "Optical Size" });
    await expect(opszSlider).toBeVisible();
    await opszSlider.fill("48");
    await expect(copy).toHaveCSS("font-variation-settings", /"opsz" 48/);
    await button(page, "Undo").click();
    await expect(copy).not.toHaveCSS("font-variation-settings", /"opsz" 48/);
    await button(page, "Headline").click();

    // OpenType features read from actual GSUB/GPOS tables survive a weight change.
    const tnumToggle = page.getByRole("checkbox", { name: "Tabular figures (tnum)" });
    await expect(tnumToggle).toBeVisible();
    await expect(tnumToggle).not.toBeChecked();
    await tnumToggle.check();
    await expect(copy).toHaveCSS("font-feature-settings", /"tnum"/);

    await page.getByLabel("Font weight").selectOption("700");
    await expect(copy).toHaveCSS("font-weight", "700");
    await expect(copy).toHaveCSS("font-feature-settings", /"tnum"/);

    // Separate Underline section: color, thickness, offset, style, 1 undo step each.
    const hexInput = page.getByLabel("Underline color hex");
    await hexInput.fill("#e11d48");
    await hexInput.press("Enter");
    await expect(copy).toHaveCSS("text-decoration-line", "underline");
    await expect(copy).toHaveCSS("text-decoration-color", "rgb(225, 29, 72)");

    const thickness = page.getByLabel("Underline thickness");
    await thickness.fill("3");
    await thickness.press("Enter");
    await expect(copy).toHaveCSS("text-decoration-thickness", "3px");

    const offset = page.getByLabel("Underline offset");
    await offset.fill("5");
    await offset.press("Enter");
    await expect(copy).toHaveCSS("text-underline-offset", "5px");

    await page.getByLabel("Underline style").selectOption("wavy");
    await expect(copy).toHaveCSS("text-decoration-style", "wavy");
    await page.screenshot({ path: info.outputPath("text-details-underline.png") });

    // One undo step reverts wavy -> solid while preserving offset/thickness/color.
    await button(page, "Undo").click();
    await expect(copy).toHaveCSS("text-decoration-style", "solid");
    await expect(copy).toHaveCSS("text-underline-offset", "5px");

    // Hidden axis in real loaded WOFF2 (`Newsreader` has `opsz` flags=0x0001) is NOT shown.
    await button(page, "Hidden Axis").click();
    await expect
      .poll(() =>
        server.requests.some((req) => req.url.includes("/fonts/newsreader-normal-latin.woff2")),
      )
      .toBe(true);
    await expect(page.getByRole("checkbox", { name: "Tabular figures (tnum)" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Automatic optical size" })).toHaveCount(0);
    await expect(page.getByRole("slider", { name: "Optical Size" })).toHaveCount(0);

    // Axes, features and the underline are still there after a reload.
    await button(page, "Headline").click();
    await opszSlider.fill("48");
    await expect(copy).toHaveCSS("font-variation-settings", /"opsz" 48/);
    await page.reload();
    await expect(copy).toHaveCSS("font-variation-settings", /"opsz" 48/);
    await expect(copy).toHaveCSS("font-feature-settings", /"tnum"/);
    await expect(copy).toHaveCSS("text-decoration-color", "rgb(225, 29, 72)");
    await expect(copy).toHaveCSS("text-decoration-thickness", "3px");
  } finally {
    await server.close();
  }
});

test("HTML export embeds only used faces with catalog license and MCP reads/writes new typography properties", async ({
  page,
}, info) => {
  const server = await startFakeGoogleServer();

  try {
    await blockRealGoogle(page);
    await page.goto("/?googleFontsBase=" + encodeURIComponent(server.baseUrl));

    const playfair = googleFamilyOf("Playfair Display");
    const ubuntu = googleFamilyOf("Ubuntu");
    const aclonica = googleFamilyOf("Aclonica");

    if (playfair === undefined || ubuntu === undefined || aclonica === undefined)
      throw new Error("Expected GoogleFamily");

    const oflFrame = { ...card, id: LayerId.make("ofl"), name: "OFL Card", x: 0, y: 0 };
    const uflFrame = { ...card, id: LayerId.make("ufl"), name: "UFL Card", x: 0, y: 200 };
    const apacheFrame = { ...card, id: LayerId.make("apache"), name: "Apache Card", x: 0, y: 400 };

    const sheet: Sheet = {
      version: 1,
      name: "Export study",
      layers: [
        oflFrame,
        {
          ...headline,
          id: LayerId.make("ofl-text"),
          parent: oflFrame.id,
          name: "OFL Title",
          text: "OFL Specimen",
          typography: { ...typographyOf(headline), family: playfair },
        },
        uflFrame,
        {
          ...headline,
          id: LayerId.make("ufl-text"),
          parent: uflFrame.id,
          name: "UFL Title",
          text: "Zebra Bold",
          typography: { ...typographyOf(headline), family: ubuntu, weight: 400 },
          runs: [{ start: 6, end: 10, bold: true }],
        },
        apacheFrame,
        {
          ...headline,
          id: LayerId.make("apache-text"),
          parent: apacheFrame.id,
          name: "Apache Title",
          text: "Apache Specimen",
          typography: { ...typographyOf(headline), family: aclonica },
        },
      ],
    };

    await page.getByLabel("Open file").setInputFiles({
      name: "export-study.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(sheet)),
    });

    await expect
      .poll(
        () =>
          server.requests.some((r) =>
            r.url.includes("/fonts/playfair-display-normal-latin.woff2"),
          ) &&
          server.requests.some((r) => r.url.includes("/fonts/ubuntu-normal-latin.woff2")) &&
          server.requests.some((r) => r.url.includes("/fonts/ubuntu-normal-w700-latin.woff2")) &&
          server.requests.some((r) => r.url.includes("/fonts/aclonica-normal-latin.woff2")),
      )
      .toBe(true);

    async function exportAndCheck(frameName: string, expectedLicense: string, familyLabel: string) {
      await button(page, frameName).click();
      const pending = page.waitForEvent("download");
      await button(page, "Export HTML").click();
      const file = await pending;
      const path = info.outputPath(frameName.replaceAll(" ", "-").toLowerCase() + ".html");
      await file.saveAs(path);

      const offline = await page
        .context()
        .browser()
        ?.newPage({ offline: true, javaScriptEnabled: false });

      if (offline === undefined) throw new Error("No offline browser page");

      try {
        await offline.goto(pathToFileURL(path).href);
        await offline.evaluate(() => document.fonts.ready);
        const html = await offline.content();
        expect(html).toContain(expectedLicense);
        expect(html).toContain("data:font/woff2;base64,");
        expect(html).toContain(familyLabel);
        expect(html).not.toContain("font-style: italic");
        expect(html).not.toContain("U+0400-04FF");

        return html;
      } finally {
        await offline.close();
      }
    }

    await exportAndCheck("OFL Card", "SIL OPEN FONT LICENSE", "Playfair Display");
    const uflHtml = await exportAndCheck("UFL Card", "UBUNTU FONT LICENCE", "Ubuntu");
    expect(uflHtml).toContain("font-weight: 400;");
    expect(uflHtml).toContain("font-weight: 700;");
    await exportAndCheck("Apache Card", "Apache License, Version 2.0", "Aclonica");

    // MCP lookup, style read/write and JSX/Tailwind export of axes, features and underline.
    const { client } = await enable(page, true);

    try {
      expect(
        await invoke(client, "get_font_family_info", { family: "Playfair Display" }),
      ).toMatchObject({
        family: "Playfair Display",
        source: "google",
        license: "OFL",
        category: "serif",
      });
      expect(await invoke(client, "get_font_family_info", { family: "Ubuntu" })).toMatchObject({
        family: "Ubuntu",
        source: "google",
        license: "UFL",
      });
      expect(await invoke(client, "get_font_family_info", { family: "Aclonica" })).toMatchObject({
        family: "Aclonica",
        source: "google",
        license: "Apache",
      });

      await invoke(client, "update_styles", {
        updates: [
          {
            nodeIds: ["ofl-text"],
            styles: {
              fontOpticalSizing: "none",
              fontVariationSettings: '"opsz" 32',
              fontFeatureSettings: '"tnum" 1, "smcp" 1',
              textDecoration: "underline",
              textDecorationColor: "#e11d48",
              textDecorationThickness: "2px",
              textUnderlineOffset: "4px",
              textDecorationStyle: "wavy",
            },
          },
        ],
      });

      const computed = await invoke(client, "get_computed_styles", { nodeIds: ["ofl-text"] });
      expect(JSON.stringify(computed)).toContain('"fontOpticalSizing":"none"');
      expect(JSON.stringify(computed)).toContain('\\"opsz\\" 32');
      expect(JSON.stringify(computed)).toContain('\\"tnum\\"');
      expect(JSON.stringify(computed)).toContain('"textDecorationStyle":"wavy"');
      expect(JSON.stringify(computed)).toContain('"textUnderlineOffset":"4px"');

      const inlineJsx = await invoke(client, "get_jsx", { nodeId: "ofl-text", styles: "inline" });
      expect(JSON.stringify(inlineJsx)).toContain("fontVariationSettings");
      expect(JSON.stringify(inlineJsx)).toContain("fontFeatureSettings");
      expect(JSON.stringify(inlineJsx)).toContain("textDecorationStyle");

      const tailwindJsx = await invoke(client, "get_jsx", {
        nodeId: "ofl-text",
        styles: "tailwind",
      });

      expect(JSON.stringify(tailwindJsx)).toContain("decoration-wavy");
      expect(JSON.stringify(tailwindJsx)).toContain("underline-offset-[4px]");
      expect(JSON.stringify(tailwindJsx)).toContain("[font-feature-settings:");
      expect(JSON.stringify(tailwindJsx)).toContain("[font-variation-settings:");
    } finally {
      await client.close();
    }
  } finally {
    await server.close();
  }
});

test("dragging a mixed optical size keeps the difference between the selected layers", async ({
  page,
}) => {
  const server = await startFakeGoogleServer();

  try {
    await blockRealGoogle(page);
    await page.goto("/?googleFontsBase=" + encodeURIComponent(server.baseUrl));
    const family = googleFamilyOf("Fraunces");

    if (family === undefined) throw new Error("Expected GoogleFamily");

    const specimen = (opsz: number) => ({
      ...headline,
      id: LayerId.make("size-" + String(opsz)),
      name: "Size " + String(opsz),
      typography: {
        ...typographyOf(headline),
        family,
        opticalSizing: "none" as const,
        axes: { opsz },
      },
    });

    const sheet: Sheet = {
      version: 1,
      name: "Mixed axes",
      layers: [card, specimen(20), specimen(29)],
    };

    await page.getByLabel("Open file").setInputFiles({
      name: "axes.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(sheet)),
    });
    await button(page, "Size 20").click();
    await button(page, "Size 29").click({ modifiers: ["ControlOrMeta"] });
    const slider = page.getByRole("slider", { name: "Optical Size" });
    await expect(slider).toHaveAccessibleDescription("Mixed");
    await slider.scrollIntoViewIfNeeded();
    const box = await bounds(slider);
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    const first = page.locator('[data-id="size-20"] .copy');
    const second = page.locator('[data-id="size-29"] .copy');
    const changed = Number(await slider.inputValue());
    expect(changed).toBeGreaterThan(20);
    await expect(first).toHaveCSS("font-variation-settings", '"opsz" ' + String(changed));
    await expect(second).toHaveCSS("font-variation-settings", '"opsz" ' + String(changed + 9));
    await button(page, "Undo").click();
    await expect(first).toHaveCSS("font-variation-settings", '"opsz" 20');
    await expect(second).toHaveCSS("font-variation-settings", '"opsz" 29');
  } finally {
    await server.close();
  }
});
