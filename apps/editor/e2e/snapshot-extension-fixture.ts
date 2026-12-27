import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";

/** Built unpacked Chromium MV3 extension folder produced by `pnpm build`. */
export const unpackedExtensionDir = resolve(import.meta.dirname, "../../extension/dist/unpacked");

/** Read the built content script bundle that `background.js` injects via `chrome.scripting`. */
export function readBuiltContentScript(): Promise<string> {
  return readFile(resolve(unpackedExtensionDir, "content.js"), "utf8");
}

/** Resolve the Chromium binary path on cloud Linux VMs or NixOS hosts. */
export function resolveChromiumExecutable(): string | undefined {
  for (const candidate of ["/usr/local/bin/chromium", "/run/current-system/sw/bin/chromium"]) {
    if (existsSync(candidate)) return candidate;
  }

  return undefined;
}

/** Create a temporary user data directory for a persistent Chromium context loading an extension. */
export async function createExtensionProfileDir(): Promise<{
  readonly dir: string;
  readonly remove: () => Promise<void>;
}> {
  const dir = await mkdtemp(join(tmpdir(), "draftroom-ext-profile-"));

  return {
    dir,
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}

function makeFixtureGradientPng(width: number, height: number): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);

  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;

    for (let x = 0; x < width; x += 1) {
      const tx = x / Math.max(1, width - 1);
      const ty = y / Math.max(1, height - 1);
      const idx = y * (stride + 1) + 1 + x * 4;
      raw[idx] = Math.round(79 + tx * 150);
      raw[idx + 1] = Math.round(70 + ty * 130);
      raw[idx + 2] = Math.round(229 - tx * 60);
      raw[idx + 3] = 255;
    }
  }

  const crcTable = new Uint32Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;

    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }

  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, "ascii");
    data.copy(out, 8);
    let crc = 0xffffffff;

    for (let i = 4; i < 8 + data.length; i += 1)
      crc = (crcTable[(crc ^ (out[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);

    return out;
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Deterministic colorful gradient PNG served as a same-origin image to verify canvas rasterization.
const localPhotoPng = makeFixtureGradientPng(96, 36);

const galleryHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Draftroom Snapshot Fixture Gallery</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px;
      background: #f1f5f9;
      color: #0f172a;
      font-family: "Inter", system-ui, sans-serif;
      display: flex;
      flex-direction: column;
      gap: 32px;
      align-items: flex-start;
    }

    /* 1. Card fixture */
    #fixture-card {
      position: relative;
      width: 420px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 16px;
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      box-shadow: 0 12px 24px -8px rgba(15, 23, 42, 0.14);
    }
    .card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .card-tag {
      position: relative;
      display: inline-flex;
      align-items: center;
      padding: 4px 10px 4px 22px;
      border-radius: 999px;
      background: #eef2ff;
      color: #4338ca;
      font-size: 12px;
      font-weight: 600;
    }
    .card-tag::before {
      content: "";
      position: absolute;
      left: 9px;
      top: 9px;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #4f46e5;
    }
    .card-thumb {
      width: 372px;
      height: 112px;
      border-radius: 10px;
      object-fit: cover;
      display: block;
    }
    .card-title {
      margin: 0;
      font-size: 22px;
      font-weight: 700;
      line-height: 28px;
      color: #0f172a;
      text-wrap: balance;
    }
    .card-copy {
      margin: 0;
      font-size: 14px;
      line-height: 22px;
      color: #475569;
    }
    .card-copy strong {
      font-weight: 700;
      color: #0f172a;
    }
    .card-copy a {
      color: #4f46e5;
      text-decoration: underline;
    }
    .card-price {
      margin: 0;
      font-size: 24px;
      font-weight: 700;
      color: #0f172a;
      font-variant-numeric: tabular-nums;
    }

    /* 2. Navigation bar fixture */
    #fixture-navbar {
      width: 820px;
      background: #0f172a;
      color: #f8fafc;
      border-radius: 14px;
      padding: 14px 22px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
      box-shadow: 0 8px 20px rgba(15, 23, 42, 0.22);
    }
    .nav-brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .nav-brand-name {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: #f8fafc;
    }
    .nav-links {
      display: flex;
      align-items: center;
      gap: 20px;
    }
    .nav-link {
      color: #cbd5e1;
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
    }
    .nav-link.active {
      color: #ffffff;
      background: #1e293b;
      padding: 6px 12px;
      border-radius: 8px;
    }
    .nav-cta {
      background: #6366f1;
      color: #ffffff;
      border: 0;
      border-radius: 8px;
      padding: 8px 16px;
      font-size: 14px;
      font-weight: 600;
    }

    /* 3. Form fixture */
    #fixture-form {
      width: 440px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 14px;
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .form-heading {
      margin: 0;
      font-size: 18px;
      font-weight: 700;
      color: #0f172a;
    }
    .field-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .field-label {
      font-size: 13px;
      font-weight: 600;
      color: #334155;
    }
    .text-input, .select-input, .textarea-input {
      width: 100%;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 9px 12px;
      font-family: inherit;
      font-size: 14px;
      color: #0f172a;
      background: #f8fafc;
    }
    .textarea-input {
      height: 76px;
      resize: none;
    }
    .checkbox-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .checkbox-box {
      width: 16px;
      height: 16px;
      margin: 0;
    }
    .submit-btn {
      background: #0f172a;
      color: #ffffff;
      border: 0;
      border-radius: 8px;
      padding: 10px 16px;
      font-size: 14px;
      font-weight: 600;
      text-align: center;
    }

    /* 4. Table fixture */
    #fixture-table {
      width: 620px;
      border-collapse: separate;
      border-spacing: 0;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      overflow: hidden;
    }
    #fixture-table th {
      background: #f8fafc;
      color: #475569;
      font-size: 12px;
      font-weight: 700;
      text-align: left;
      padding: 12px 16px;
      border-bottom: 1px solid #cbd5e1;
    }
    #fixture-table td {
      padding: 12px 16px;
      font-size: 14px;
      color: #0f172a;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: middle;
    }
    #fixture-table tr.alt td {
      background: #f8fafc;
    }
    #fixture-table tr:last-child td {
      border-bottom: 0;
    }
    .num-cell {
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
  </style>
</head>
<body>
  <article id="fixture-card" data-ga-id="track-123">
    <div class="card-header">
      <span class="card-tag">Featured</span>
      <svg class="card-icon" width="22" height="22" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <rect x="3" y="3" width="18" height="18" rx="4" fill="#6366f1" />
        <circle cx="12" cy="12" r="4" fill="#ffffff" />
      </svg>
    </div>
    <img class="card-thumb" src="/fixtures/photo.png" alt="Studio preview" />
    <h2 class="card-title">Studio Design System</h2>
    <p class="card-copy">Build with <strong>native layers</strong> and review <a href="https://example.test/guide?utm_source=card&amp;ref=1">the guide</a>.</p>
    <p class="card-price">$149.00</p>
  </article>

  <nav id="fixture-navbar" aria-label="Primary navigation">
    <div class="nav-brand">
      <svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <circle cx="12" cy="12" r="10" fill="#818cf8" />
      </svg>
      <span class="nav-brand-name">Northstar</span>
    </div>
    <div class="nav-links">
      <a class="nav-link active" href="https://example.test/overview">Overview</a>
      <a class="nav-link" href="https://example.test/components">Components</a>
      <a class="nav-link" href="https://example.test/tokens">Tokens</a>
    </div>
    <button class="nav-cta" type="button">Get started</button>
  </nav>

  <form id="fixture-form">
    <h3 class="form-heading">Workspace access</h3>
    <input type="hidden" name="csrf" value="csrf-secret-999" />
    <div class="field-group">
      <label class="field-label" for="form-email">Work email</label>
      <input id="form-email" class="text-input" type="email" placeholder="name@company.com" />
    </div>
    <div class="field-group">
      <label class="field-label" for="form-password">Password</label>
      <input id="form-password" class="text-input" type="password" placeholder="Enter password" />
    </div>
    <div class="field-group">
      <label class="field-label" for="form-role">Role</label>
      <select id="form-role" class="select-input">
        <option selected>Designer</option>
        <option>Engineer</option>
      </select>
    </div>
    <div class="field-group">
      <label class="field-label" for="form-notes">Notes</label>
      <textarea id="form-notes" class="textarea-input" placeholder="Project notes"></textarea>
    </div>
    <div class="checkbox-row">
      <input id="form-opt" class="checkbox-box" type="checkbox" checked />
      <label class="field-label" for="form-opt">Enable weekly summary</label>
    </div>
    <input class="submit-btn" type="submit" value="Send invite" />
  </form>

  <table id="fixture-table">
    <thead>
      <tr>
        <th>Component</th>
        <th>Status</th>
        <th style="text-align: right;">Layers</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Hero Banner</td>
        <td>Ready</td>
        <td class="num-cell">18</td>
      </tr>
      <tr class="alt">
        <td>Pricing Grid</td>
        <td>In review</td>
        <td class="num-cell">42</td>
      </tr>
      <tr>
        <td>Checkout Form</td>
        <td>Ready</td>
        <td class="num-cell">27</td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

const embedFrameHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Embedded Summary</title>
  <style>
    body {
      margin: 0;
      padding: 14px 16px;
      background: #eef2ff;
      color: #312e81;
      font-family: "Inter", sans-serif;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .embed-title { margin: 0; font-size: 14px; font-weight: 700; }
    .embed-pill {
      padding: 4px 10px;
      border-radius: 999px;
      background: #4f46e5;
      color: #ffffff;
      font-size: 12px;
      font-weight: 600;
    }
  </style>
</head>
<body>
  <p class="embed-title">Same-origin frame</p>
  <span class="embed-pill">Synced</span>
</body>
</html>`;

const showcaseHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Aurora Type &amp; Gradients</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 1320px;
      padding: 36px 44px;
      background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 52%, #312e81 100%);
      color: #f8fafc;
      font-family: "Inter", sans-serif;
      display: flex;
      flex-direction: column;
      gap: 28px;
    }
    .hero-panel {
      width: 960px;
      padding: 36px 40px;
      border-radius: 24px;
      background: radial-gradient(circle at 18% 20%, rgba(129, 140, 248, 0.35), rgba(15, 23, 42, 0.72));
      border: 1px solid rgba(199, 210, 254, 0.28);
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .display-title {
      margin: 0;
      font-family: "Source Serif 4", Georgia, serif;
      font-size: 44px;
      font-weight: 700;
      line-height: 52px;
      color: #ffffff;
      text-wrap: balance;
    }
    .display-sub {
      margin: 0;
      font-size: 17px;
      line-height: 26px;
      color: #cbd5e1;
      font-feature-settings: "ss01" 1, "tnum" 1;
    }
    .overlap-stage {
      position: relative;
      width: 520px;
      height: 150px;
    }
    .overlap-front {
      position: absolute;
      left: 110px;
      top: 18px;
      z-index: 10;
      width: 240px;
      height: 88px;
      border-radius: 14px;
      background: linear-gradient(90deg, #6366f1 0%, #ec4899 100%);
      padding: 16px 20px;
      color: #ffffff;
      font-weight: 700;
      font-size: 16px;
      box-shadow: 0 12px 24px rgba(15, 23, 42, 0.36);
    }
    .overlap-back {
      position: absolute;
      left: 0;
      top: 44px;
      z-index: 1;
      width: 240px;
      height: 88px;
      border-radius: 14px;
      background: #1e293b;
      border: 1px solid #475569;
      padding: 16px 20px;
      color: #e2e8f0;
      font-size: 14px;
    }
    .frame-embed {
      width: 420px;
      height: 60px;
      border: 1px solid rgba(199, 210, 254, 0.4);
      border-radius: 12px;
      display: block;
    }
    .below-fold-footer {
      margin-top: 900px;
      width: 960px;
      padding: 24px 32px;
      border-radius: 16px;
      background: #1e293b;
      border: 1px solid #334155;
      color: #e2e8f0;
      font-size: 16px;
      font-weight: 600;
    }
  </style>
</head>
<body>
  <section class="hero-panel" id="showcase-hero">
    <h1 class="display-title">Editorial Typography &amp; Gradients</h1>
    <p class="display-sub">Captures named fonts, multi-stop gradients, overlapping layers, Shadow DOM, and same-origin frames.</p>
    <div id="shadow-badge-host"></div>
    <div class="overlap-stage" id="overlap-stage">
      <div class="overlap-front" id="front-card">Front z-index 10</div>
      <div class="overlap-back" id="back-card">Back z-index 1</div>
    </div>
    <iframe class="frame-embed" id="local-embed" src="/fixtures/embed.html" title="Embedded Summary"></iframe>
  </section>
  <footer class="below-fold-footer" id="below-fold-footer">Below-the-fold full-page footer</footer>
  <script>
    const host = document.getElementById("shadow-badge-host");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = '<div id="shadow-chip" style="display:inline-flex;padding:6px 12px;border-radius:999px;background:#312e81;color:#e0e7ff;font-size:13px;font-weight:600;">Shadow DOM chip</div>';
  </script>
</body>
</html>`;

/** Start an offline local fixture server for Chromium extension capture tests. */
export async function startSnapshotFixtureServer(): Promise<{
  readonly baseUrl: string;
  readonly close: () => Promise<void>;
}> {
  const server = createHttpServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

    if (pathname === "/fixtures/photo.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(localPhotoPng);

      return;
    }

    if (pathname === "/fixtures/embed.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(embedFrameHtml);

      return;
    }

    if (pathname === "/fixtures/showcase.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(showcaseHtml);

      return;
    }

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(galleryHtml);
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();

  if (!(address instanceof Object)) throw new Error("Expected TCP fixture server address");

  return {
    baseUrl: "http://127.0.0.1:" + String(address.port),
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
