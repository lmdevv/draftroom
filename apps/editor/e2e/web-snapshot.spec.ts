import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { activePage, readDesign, type Layer } from "@draftroom/core";

const pixel =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

// An original landing card styled only through <style> classes, with hostile extras.
const snapshot = `<!doctype html>
<html>
  <head>
    <title>Lumen notes</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; background: #f6f1e7; font-family: Inter, sans-serif; color: #1f2933; }
      .page { padding: 48px; }
      .card {
        width: 560px;
        background: #ffffff;
        border: 2px solid #1f2933;
        border-radius: 20px;
        box-shadow: 0px 12px 32px rgba(31, 41, 51, 0.18);
        overflow: hidden;
      }
      .masthead { display: flex; align-items: center; gap: 16px; padding: 24px; background: #1f2933; }
      .mark { width: 48px; height: 48px; border-radius: 50%; background: #f2b84b; }
      .glyph { width: 24px; height: 24px; }
      .glyph-line { fill: none; stroke: #f2b84b; stroke-width: 3; }
      .title { margin: 0; font-size: 28px; line-height: 34px; font-weight: 700; color: #fdf6e3; }
      .features { display: flex; gap: 12px; padding: 24px; }
      .feature {
        width: 160px;
        height: 96px;
        padding: 16px;
        border: 1px solid #9fc5b8;
        border-radius: 12px;
        background: #e8f1ee;
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        letter-spacing: 0.5px;
        text-transform: uppercase;
      }
      .cta {
        display: block;
        margin: 0 24px 24px;
        padding: 12px 20px;
        border-radius: 999px;
        background: #c2410c;
        color: #ffffff;
        font-size: 16px;
        line-height: 20px;
        font-weight: 600;
        text-align: center;
        text-decoration: none;
      }
      .footer { display: flex; align-items: center; gap: 8px; padding: 0 24px 24px; }
      .swatch { width: 32px; height: 32px; border-radius: 8px; }
      .note { margin: 0; font-size: 13px; line-height: 18px; color: #52606d; font-style: italic; }
      .remote { width: 120px; height: 80px; }
      @media (max-width: 700px) {
        .page { padding: 24px; }
        .card { width: 342px; }
        .features { flex-direction: column; }
        .feature { width: 290px; }
      }
    </style>
    <script>document.title = "Script ran";</script>
  </head>
  <body>
    <main class="page">
      <article class="card">
        <header class="masthead">
          <div class="mark"></div>
          <svg class="glyph" viewBox="0 0 24 24"><path class="glyph-line" d="M4 12 L20 12" /></svg>
          <h1 class="title">Lumen field notes</h1>
        </header>
        <section class="features">
          <div class="feature">Tides</div>
          <div class="feature">Lichens</div>
          <div class="feature">Night sky</div>
        </section>
        <a class="cta" href="https://example.invalid/join" onclick="this.textContent = 'Script ran'">Join the walk</a>
        <footer class="footer">
          <img class="swatch" src="${pixel}" alt="Swatch" />
          <p class="note">Field notes, vol. 3</p>
        </footer>
        <img class="remote" src="https://example.invalid/hero.png" alt="" />
      </article>
    </main>
    <script>document.body.innerHTML = "<p>Script ran</p>";</script>
  </body>
</html>`;

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

function find(layers: readonly Layer[], name: string, within?: Layer) {
  const owners = new Set<string>(within === undefined ? [] : [within.id]);
  const scoped: Layer[] = [];

  for (const layer of layers) {
    if (within === undefined || (layer.parent !== null && owners.has(layer.parent))) {
      owners.add(layer.id);
      scoped.push(layer);
    }
  }

  const match = scoped.find((layer) => layer.name === name);

  if (match === undefined) throw new Error("Missing layer " + name);

  return match;
}

function children(layers: readonly Layer[], parent: Layer) {
  return layers.filter((layer) => layer.parent === parent.id);
}

async function importSnapshot(page: Page, width: string, source: "paste" | "file") {
  await page.getByRole("button", { name: "Import web snapshot" }).click();
  const dialog = page.getByRole("dialog", { name: "Import web snapshot" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Import", exact: true })).toBeDisabled();

  if (source === "paste") await dialog.getByLabel("Snapshot HTML").fill(snapshot);
  else {
    await dialog.getByLabel("Snapshot file").setInputFiles({
      name: "lumen.html",
      mimeType: "text/html",
      buffer: Buffer.from(snapshot),
    });
    await expect(dialog.getByText("Loaded lumen.html")).toBeVisible();
    await expect(dialog.getByLabel("Snapshot HTML")).toHaveValue(snapshot);
  }

  await dialog.getByRole("radio", { name: new RegExp("^" + width) }).check();
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("output.status")).toContainText("Imported web snapshot");
}

test("a styled HTML snapshot becomes editable native layers at the chosen viewport width", async ({
  page,
}, info) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/");
  await page.getByRole("button", { name: "New document" }).click();
  await page.evaluate(() => document.fonts.ready);

  await importSnapshot(page, "1440", "paste");
  await expect(page.locator("output.status")).toHaveText(
    "Imported web snapshot · Omitted 3 scripts, 1 external resource",
  );
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(requests.filter((url) => url.includes("example.invalid"))).toEqual([]);
  await expect(page.getByText("Script ran")).toHaveCount(0);
  await expect(page.getByLabel("Document name")).not.toHaveValue("Script ran");

  const layers = await saved(page);
  const desktop = find(layers, "Lumen notes · 1440");
  expect(desktop).toMatchObject({ parent: null, kind: "Frame", width: 1440, fill: "#f6f1e7" });

  const card = find(layers, "card", desktop);
  expect(card).toMatchObject({
    kind: "Frame",
    x: 48,
    y: 48,
    width: 560,
    radius: 20,
    overflow: "hidden",
    fill: "#ffffff",
    fillEnabled: true,
    border: { width: 2, color: "#1f2933" },
  });
  expect(card.shadows).toEqual([
    {
      x: 0,
      y: 12,
      blur: 32,
      spread: 0,
      color: "#1f2933",
      opacity: 0.18,
      inset: false,
      visible: true,
    },
  ]);

  const masthead = find(layers, "masthead", card);
  expect(masthead).toMatchObject({ x: 0, y: 0, width: 556, fill: "#1f2933" });
  expect(masthead.layout).toEqual({
    direction: "row",
    gap: 16,
    padding: 24,
    align: "center",
    justify: "start",
  });
  expect(children(layers, masthead).map((layer) => [layer.name, layer.kind])).toEqual([
    ["mark", "Ellipse"],
    ["glyph", "Frame"],
    ["Lumen field notes", "Text"],
  ]);
  expect(find(layers, "mark", masthead)).toMatchObject({ width: 48, height: 48, fill: "#f2b84b" });
  const glyph = find(layers, "glyph", masthead);
  const [line] = children(layers, glyph);
  expect(line).toMatchObject({ kind: "Path", border: { color: "#f2b84b", width: 3 } });

  const title = find(layers, "Lumen field notes", masthead);
  expect(title).toMatchObject({
    text: "Lumen field notes",
    fontSize: 28,
    fill: "#fdf6e3",
    bold: true,
    typography: { family: "Inter Variable", weight: 700, lineHeight: "34px" },
  });

  const features = find(layers, "features", card);
  expect(features.layout).toEqual({
    direction: "row",
    gap: 12,
    padding: 24,
    align: "start",
    justify: "start",
  });
  const tiles = children(layers, features);
  expect(tiles.map((tile) => [tile.width, tile.height, tile.radius, tile.fill])).toEqual([
    [160, 96, 12, "#e8f1ee"],
    [160, 96, 12, "#e8f1ee"],
    [160, 96, 12, "#e8f1ee"],
  ]);
  expect(tiles[0]?.border).toMatchObject({ width: 1, color: "#9fc5b8" });
  expect(tiles[0]?.heightSizing?.mode).toBe("fill");
  expect(find(layers, "Night sky", tiles[2])).toMatchObject({
    kind: "Text",
    x: 16,
    y: 16,
    fontSize: 14,
    typography: { weight: 600, letterSpacing: "0.5px", transform: "uppercase" },
  });

  const cta = find(layers, "cta", card);
  expect(cta).toMatchObject({ kind: "Frame", fill: "#c2410c", x: 24, height: 44, width: 508 });
  expect(find(layers, "Join the walk", cta)).toMatchObject({
    fill: "#ffffff",
    x: 20,
    y: 12,
    width: 468,
    typography: { align: "center", weight: 600 },
  });

  const footer = find(layers, "footer", card);
  const swatch = find(layers, "Swatch", footer);
  expect(swatch).toMatchObject({ kind: "Rectangle", width: 32, height: 32, radius: 8 });
  expect(swatch.fill).toMatchObject({
    kind: "image",
    src: pixel,
    width: 1,
    height: 1,
    fit: "fill",
  });
  expect(find(layers, "Field notes, vol. 3", footer)).toMatchObject({
    fill: "#52606d",
    typography: { italic: true },
  });
  expect(layers.some((layer) => layer.name === "remote")).toBe(false);

  await expect(page.locator('[data-name="masthead"] > .contents')).toHaveCSS(
    "flex-direction",
    "row",
  );
  await expect(page.locator('[data-name="Lumen field notes"]')).toHaveText("Lumen field notes");
  await page.screenshot({ path: info.outputPath("desktop.png") });

  // Edit an imported layer, then undo the edit and the whole import as a single entry each.
  await page.getByRole("button", { name: "Join the walk", exact: true }).click();
  const copy = page.getByLabel("Text content");
  await copy.fill("Join the field walk");
  await copy.blur();
  await expect(page.locator('[data-name="Join the walk"]')).toHaveText("Join the field walk");
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-name="Join the walk"]')).toHaveText("Join the walk");
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-name="Lumen notes · 1440"]')).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(page.locator('[data-name="Lumen notes · 1440"]')).toHaveCount(1);
  await expect(page.locator(".camera [data-id]")).toHaveCount(layers.length);

  // A narrow viewport applies the snapshot's media query before measuring.
  await importSnapshot(page, "390", "file");
  const both = await saved(page);
  const phone = find(both, "Lumen notes · 390");
  expect(phone).toMatchObject({ parent: null, width: 390 });
  expect(phone.x).toBeGreaterThanOrEqual(desktop.x + desktop.width);
  const narrow = find(both, "card", phone);
  expect(narrow).toMatchObject({ x: 24, y: 24, width: 342 });
  expect(find(both, "features", narrow).layout).toMatchObject({ direction: "column", gap: 12 });

  await page.reload();
  await expect(page.locator('[data-name="Lumen notes · 390"]')).toHaveCount(1);
  await expect(page.locator('[data-name="Lumen notes · 1440"]')).toHaveCount(1);
  expect(await saved(page)).toEqual(both);
  await page.screenshot({ path: info.outputPath("reloaded.png") });
});

test("the snapshot dialog closes without changes and rejects an empty document", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New document" }).click();
  const before = await saved(page);
  await page.getByRole("button", { name: "Import web snapshot" }).click();
  const dialog = page.getByRole("dialog", { name: "Import web snapshot" });
  await dialog.getByLabel("Snapshot HTML").fill("   ");
  await expect(dialog.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await saved(page)).toEqual(before);
});
