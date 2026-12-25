import { expect, test, type Page } from "@playwright/test";

// 2x2 solid indigo PNG data URI for deterministic offline image verification.
const embeddedPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwH4b/M4AAABbCAv1cF64MAAAAAElFTkSuQmCC";

const landingFixture = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Solstice Studio</title>
  <style>
    :root {
      --canvas: #f8fafc;
      --surface: #ffffff;
      --ink: #0f172a;
      --muted: #475569;
      --accent: #6346ed;
      --line: #e2e8f0;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--canvas);
      color: var(--ink);
      font-family: "Inter", sans-serif;
      display: flex;
      flex-direction: column;
      gap: 32px;
      padding: 32px 48px;
    }
    .topbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 16px 24px;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 14px;
    }
    .brand-group {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand-mark {
      width: 24px;
      height: 24px;
    }
    .brand-name {
      font-size: 18px;
      font-weight: 700;
      color: var(--ink);
      margin: 0;
    }
    .cta-btn {
      background: var(--accent);
      color: #ffffff;
      padding: 10px 20px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 600;
      border: 0;
    }
    .hero {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 36px;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 20px;
      box-shadow: 0 12px 28px -6px rgba(15, 23, 42, 0.14);
    }
    .hero-heading {
      margin: 0;
      font-family: "Source Serif 4", serif;
      font-size: 40px;
      font-weight: 700;
      line-height: 48px;
      letter-spacing: -0.5px;
      color: var(--ink);
    }
    .hero-copy {
      margin: 0;
      font-size: 16px;
      line-height: 24px;
      color: var(--muted);
    }
    .hero-thumb {
      width: 160px;
      height: 96px;
      border-radius: 12px;
      object-fit: cover;
    }
    .features {
      display: flex;
      flex-direction: row;
      gap: 20px;
    }
    .feature-card {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 20px 24px;
      background: var(--surface);
      border: 2px solid var(--accent);
      border-radius: 16px;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
    }
    .card-title {
      margin: 0;
      font-size: 18px;
      font-weight: 700;
      color: var(--ink);
    }
    .card-body {
      margin: 0;
      font-size: 14px;
      line-height: 20px;
      color: var(--muted);
    }
    .metrics {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
    }
    .metric-tile {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 16px;
      background: #eef2ff;
      border-radius: 12px;
    }
    .metric-value {
      margin: 0;
      font-size: 24px;
      font-weight: 700;
      color: var(--accent);
    }
    @media (max-width: 600px) {
      body {
        padding: 20px 16px;
      }
      .features {
        flex-direction: column;
      }
      .metrics {
        grid-template-columns: 1fr;
      }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand-group">
      <svg class="brand-mark" width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <circle cx="12" cy="12" r="10" fill="#6346ed" />
      </svg>
      <span class="brand-name">Solstice</span>
    </div>
    <button class="cta-btn">Start free</button>
  </header>
  <section class="hero">
    <h1 class="hero-heading">Capture styled pages cleanly</h1>
    <p class="hero-copy">Every stylesheet selector resolves into native Draftroom frames, stacks, typography, and fills.</p>
    <img class="hero-thumb" src="${embeddedPng}" alt="Hero artwork" />
  </section>
  <section class="features">
    <article class="feature-card" id="card-layout">
      <h2 class="card-title">Auto layout</h2>
      <p class="card-body">Flex rows, columns, gaps, and padding stay editable.</p>
    </article>
    <article class="feature-card" id="card-styles">
      <h2 class="card-title">Rich surfaces</h2>
      <p class="card-body">Borders, corner radii, shadows, and fills map directly.</p>
    </article>
  </section>
  <section class="metrics">
    <div class="metric-tile" id="metric-one"><p class="metric-value">1440px</p></div>
    <div class="metric-tile" id="metric-two"><p class="metric-value">60fps</p></div>
    <div class="metric-tile" id="metric-three"><p class="metric-value">100%</p></div>
  </section>
</body>
</html>`;

async function freshCanvas(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
}

test("imports a stylesheet-styled web snapshot via the dialog with resolved flex, grid, typography, surfaces, editing, reload, and single-step undo/redo", async ({
  page,
}, info) => {
  await freshCanvas(page);
  await page.getByRole("button", { name: "Import web snapshot", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import web snapshot" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /Desktop/ }).click();
  await expect(dialog.getByLabel("Viewport width")).toHaveValue("1440");
  await dialog.getByLabel("HTML snapshot").fill(landingFixture);
  await page.screenshot({ path: info.outputPath("web-snapshot-dialog.png") });
  await dialog.getByRole("button", { name: "Import snapshot", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("output.status")).toHaveText("Saved locally");

  const artboard = page.locator('[data-name="Solstice Studio"]');
  await expect(artboard).toBeVisible();
  await expect(artboard).toHaveCSS("width", "1440px");
  await expect(artboard).toHaveCSS("background-color", "rgb(248, 250, 252)");
  await expect(artboard.locator(":scope > .contents")).toHaveCSS("flex-direction", "column");
  await expect(artboard.locator(":scope > .contents")).toHaveCSS("gap", "32px");
  await expect(artboard.locator(":scope > .contents")).toHaveCSS("padding", "32px 48px");

  const features = page.locator('[data-name="features"]');
  await expect(features.locator(":scope > .contents")).toHaveCSS("display", "flex");
  await expect(features.locator(":scope > .contents")).toHaveCSS("flex-direction", "row");
  await expect(features.locator(":scope > .contents")).toHaveCSS("gap", "20px");

  const metrics = page.locator('[data-name="metrics"]');
  await expect(metrics.locator(":scope > .contents")).toHaveCSS("display", "grid");
  await expect(metrics.locator(":scope > .contents")).toHaveCSS("column-gap", "16px");

  const card = page.locator('[data-name="card-layout"]');
  await expect(card).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(card).toHaveCSS("border-top-width", "2px");
  await expect(card).toHaveCSS("border-top-color", "rgb(99, 70, 237)");
  await expect(card).toHaveCSS("border-radius", "16px");
  await expect(card).toHaveCSS("box-shadow", /rgba\(15, 23, 42, 0\.08\)/);

  const heading = page.locator('[data-name="hero-heading"]');
  await expect(heading).toHaveAttribute("data-kind", "Text");
  await expect(heading).toHaveText("Capture styled pages cleanly");
  await expect(heading).toHaveCSS("font-size", "40px");
  await expect(heading.locator(".copy")).toHaveCSS("font-weight", "700");
  await expect(heading.locator(".copy")).toHaveCSS("letter-spacing", "-0.5px");
  await expect(heading).toHaveCSS("color", "rgb(15, 23, 42)");

  const thumb = page.locator('[data-name="hero-thumb"]');
  await expect(thumb).toHaveAttribute("data-kind", "Rectangle");
  await expect(thumb).toHaveCSS("background-image", /data:image\/png;base64,/);

  const vectorMark = page.locator('[data-name="brand-mark"]');
  await expect(vectorMark).toBeVisible();
  await expect(vectorMark.locator("svg path")).toHaveCount(1);

  await page.screenshot({ path: info.outputPath("web-snapshot-desktop.png") });

  // Edit imported layers natively, reload to confirm persistence, then verify undo/redo.
  await page.getByRole("button", { name: "features", exact: true }).click();
  const gapInput = page.getByLabel("Gap", { exact: true });
  await gapInput.fill("40");
  await gapInput.press("Enter");
  await expect(features.locator(":scope > .contents")).toHaveCSS("gap", "40px");

  await page.getByRole("button", { name: "hero-heading", exact: true }).click();
  await heading.dblclick();
  const inlineEditor = page.getByLabel("Edit on canvas");
  await inlineEditor.fill("Edited snapshot headline");
  await inlineEditor.press("Escape");
  await expect(heading).toHaveText("Edited snapshot headline");

  await page.reload();
  await expect(page.locator('[data-name="hero-heading"]')).toHaveText("Edited snapshot headline");
  await expect(page.locator('[data-name="features"] > .contents')).toHaveCSS("gap", "40px");

  // Fresh import + single-step undo & redo verification.
  await freshCanvas(page);
  await page.getByRole("button", { name: "Import web snapshot", exact: true }).click();
  await page.getByLabel("HTML snapshot").fill(landingFixture);
  await page.getByRole("button", { name: "Import snapshot", exact: true }).click();
  await expect(page.locator('[data-name="Solstice Studio"]')).toBeVisible();

  await page.keyboard.press("Control+z");
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(page.locator('[data-name="Solstice Studio"]')).toBeVisible();
});

test("captures responsive media queries at the Mobile 390px preset from a local .html file", async ({
  page,
}, info) => {
  await freshCanvas(page);
  await page.getByRole("button", { name: "Import web snapshot", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import web snapshot" });
  await dialog.getByLabel("Snapshot HTML file").setInputFiles({
    name: "mobile-landing.html",
    mimeType: "text/html",
    buffer: Buffer.from(landingFixture),
  });
  await dialog.getByRole("button", { name: /Mobile/ }).click();
  await expect(dialog.getByLabel("Viewport width")).toHaveValue("390");
  await dialog.getByRole("button", { name: "Import snapshot", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const artboard = page.locator('[data-name="mobile-landing"]');
  await expect(artboard).toBeVisible();
  await expect(artboard).toHaveCSS("width", "390px");
  // @media (max-width: 600px) switches .features from row to column at 390px.
  await expect(page.locator('[data-name="features"] > .contents')).toHaveCSS(
    "flex-direction",
    "column",
  );
  await page.screenshot({ path: info.outputPath("web-snapshot-mobile.png") });
});

test("blocks scripts, event handlers, and external subresources while reporting omissions", async ({
  page,
}) => {
  const requests: string[] = [];

  await page.route("https://fixture.invalid/**", async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });

  await freshCanvas(page);
  const initialTitle = await page.title();

  const hostileSnapshot = `<!doctype html>
  <html>
    <head>
      <title>Safe Snapshot</title>
      <link rel="stylesheet" href="https://fixture.invalid/ext.css" />
      <style>
        @import url("https://fixture.invalid/imported.css");
        .safe-card {
          background-color: #1e293b;
          background-image: url("https://fixture.invalid/bg.png");
          color: #f8fafc;
          padding: 24px;
          border-radius: 12px;
        }
        .safe-copy {
          margin: 0;
          font-size: 20px;
          font-weight: 600;
        }
      </style>
      <script>window.top.document.title = "COMPROMISED";</script>
    </head>
    <body>
      <iframe src="https://fixture.invalid/frame"></iframe>
      <img src="https://fixture.invalid/tracker.png" onerror="window.top.document.title='COMPROMISED'" />
      <div class="safe-card" onclick="window.top.document.title='COMPROMISED'">
        <p class="safe-copy">Captured safely offline</p>
      </div>
    </body>
  </html>`;

  await page.getByRole("button", { name: "Import web snapshot", exact: true }).click();
  await page.getByLabel("HTML snapshot").fill(hostileSnapshot);
  await page.getByRole("button", { name: "Import snapshot", exact: true }).click();

  await expect(page.locator('[data-name="safe-card"]')).toBeVisible();
  await expect(page.locator('[data-name="safe-card"]')).toHaveCSS(
    "background-color",
    "rgb(30, 41, 59)",
  );
  await expect(page.locator('[data-name="safe-copy"]')).toHaveText("Captured safely offline");
  await expect(page.locator("output.status")).toContainText("Web snapshot omitted");
  await expect(page.locator("main iframe, main script")).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(await page.title()).toBe(initialTitle);
});

test("pasting a stylesheet-backed HTML snapshot directly onto the canvas resolves styles", async ({
  page,
}) => {
  await freshCanvas(page);

  const snippet = `<style>
    .banner {
      display: flex;
      gap: 12px;
      padding: 20px;
      background: #0f172a;
      border-radius: 14px;
    }
    .banner-text {
      margin: 0;
      color: #f8fafc;
      font-size: 22px;
      font-weight: 700;
    }
  </style>
  <section class="banner">
    <h2 class="banner-text">Pasted stylesheet banner</h2>
  </section>`;

  await page.evaluate((markup) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", markup);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, snippet);

  const banner = page.locator('[data-name="banner"]');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveCSS("background-color", "rgb(15, 23, 42)");
  await expect(banner).toHaveCSS("border-radius", "14px");
  await expect(page.locator('[data-name="banner-text"]')).toHaveText("Pasted stylesheet banner");
  await expect(page.locator('[data-name="banner-text"]')).toHaveCSS("color", "rgb(248, 250, 252)");
});
