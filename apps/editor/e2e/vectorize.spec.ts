import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function makeBadgePng(page: Page) {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 160;
    const ctx = canvas.getContext("2d");

    if (ctx === null) throw new Error("No 2D context");

    // Solid white background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 160, 160);

    // Outer navy ring
    ctx.fillStyle = "#1e3a8a";
    ctx.beginPath();
    ctx.arc(80, 80, 62, 0, Math.PI * 2);
    ctx.fill();

    // Inner white cutout
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(80, 80, 36, 0, Math.PI * 2);
    ctx.fill();

    // Center coral disc
    ctx.fillStyle = "#e11d48";
    ctx.beginPath();
    ctx.arc(80, 80, 18, 0, Math.PI * 2);
    ctx.fill();

    return canvas.toDataURL("image/png");
  });

  return {
    name: "Badge.png",
    mimeType: "image/png",
    buffer: Buffer.from(url.slice(url.indexOf(",") + 1), "base64"),
    dataUrl: url,
  };
}

async function makeSilhouettePng(page: Page) {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 140;
    canvas.height = 140;
    const ctx = canvas.getContext("2d");

    if (ctx === null) throw new Error("No 2D context");

    // Transparent background with a solid emerald ring
    ctx.clearRect(0, 0, 140, 140);
    ctx.fillStyle = "#047857";
    ctx.beginPath();
    ctx.arc(70, 70, 52, 0, Math.PI * 2);
    ctx.arc(70, 70, 22, 0, Math.PI * 2, true);
    ctx.fill("evenodd");

    return canvas.toDataURL("image/png");
  });

  return {
    name: "Ring.png",
    mimeType: "image/png",
    buffer: Buffer.from(url.slice(url.indexOf(",") + 1), "base64"),
    dataUrl: url,
  };
}

test("vectorizes a multi-color image in a worker with preview, cancel, high silhouette overlap, and single-step undo", async ({
  page,
}, info) => {
  const workerRequests: string[] = [];

  page.on("request", (req) => {
    if (req.url().includes("vectorize-worker")) workerRequests.push(req.url());
  });

  await page.goto("/");
  await button(page, "New document").click();

  const badge = await makeBadgePng(page);
  await page.getByLabel("Open file").setInputFiles({
    name: badge.name,
    mimeType: badge.mimeType,
    buffer: badge.buffer,
  });

  await expect(page.locator('[data-name="Badge"]')).toBeVisible();
  await expect(button(page, "Vectorize")).toBeVisible();

  // Open Vectorize dialog, verify worker runs and preview appears
  await button(page, "Vectorize").click();
  const dialog = page.getByRole("dialog", { name: "Vectorize image" });
  await expect(dialog).toBeVisible();
  const previewSvg = dialog.getByLabel("Vectorize preview");
  await expect(previewSvg).toBeVisible();
  expect(workerRequests.length).toBeGreaterThan(0);

  // Adjust colors slider to 2 and verify preview updates with 2 paths
  await dialog.getByLabel("Vectorize colors").fill("2");
  await expect(dialog.getByText(/2 paths · \d+ points/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("vectorize-dialog-preview.png") });

  // Cancel leaves original raster image intact
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-name="Badge"]')).toBeVisible();
  await expect(page.locator('[data-name="Badge (Vector)"]')).toHaveCount(0);

  // Re-open, configure 2 colors, apply replacement
  await button(page, "Vectorize").click();
  await expect(previewSvg).toBeVisible();
  await dialog.getByLabel("Vectorize colors").fill("2");
  await expect(dialog.getByText(/2 paths · \d+ points/)).toBeVisible();
  await dialog.getByRole("button", { name: "Replace with vectors", exact: true }).click();
  await expect(dialog).toBeHidden();

  const vectorFrame = page.locator('[data-name="Badge (Vector)"]');
  await expect(vectorFrame).toBeVisible();
  await expect(page.locator('[data-name="Badge"]')).toHaveCount(0);

  // Verify editable SVG path layers inside the frame
  const pathCount = await vectorFrame.locator("svg path").count();
  expect(pathCount).toBe(2);
  await page.screenshot({ path: info.outputPath("vectorize-applied.png") });

  // Draw the rendered vector SVG paths and compare silhouette IoU against the source raster
  const overlap = await page.evaluate(
    async ({ sourceUrl }) => {
      const container = document.querySelector('[data-name="Badge (Vector)"]');

      if (!(container instanceof HTMLElement)) throw new Error("Missing vectorized frame");
      const frameRect = container.getBoundingClientRect();
      const scaleX = 160 / frameRect.width;
      const scaleY = 160 / frameRect.height;
      const svgs = Array.from(container.querySelectorAll("svg"));

      const pieces: string[] = [];

      for (const svg of svgs) {
        const rect = svg.getBoundingClientRect();
        const ox = (rect.left - frameRect.left) * scaleX;
        const oy = (rect.top - frameRect.top) * scaleY;

        for (const p of svg.querySelectorAll("path")) {
          const d = p.getAttribute("d") ?? "";
          const fill = p.getAttribute("fill") ?? "none";
          const fillRule = p.getAttribute("fill-rule") ?? "evenodd";
          pieces.push(
            '<g transform="translate(' +
              String(ox) +
              "," +
              String(oy) +
              ')"><path d="' +
              d +
              '" fill="' +
              fill +
              '" fill-rule="' +
              fillRule +
              '"/></g>',
          );
        }
      }

      const combinedSvg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">' +
        pieces.join("") +
        "</svg>";

      const vectorUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(combinedSvg);

      const [src, vec] = await Promise.all(
        [sourceUrl, vectorUrl].map(async (url) => {
          const img = new Image();
          img.src = url;
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = 160;
          canvas.height = 160;
          const ctx = canvas.getContext("2d");

          if (ctx === null) throw new Error("No 2D context");
          ctx.clearRect(0, 0, 160, 160);
          ctx.drawImage(img, 0, 0, 160, 160);

          return ctx.getImageData(0, 0, 160, 160).data;
        }),
      );

      if (src === undefined || vec === undefined) throw new Error("Missing raster data");

      let intersection = 0;
      let union = 0;

      for (let i = 0; i < src.length; i += 4) {
        const srcFg =
          (src[i + 3] ?? 0) > 128 &&
          ((src[i] ?? 255) < 235 || (src[i + 1] ?? 255) < 235 || (src[i + 2] ?? 255) < 235);

        const vecFg = (vec[i + 3] ?? 0) > 128;

        if (srcFg && vecFg) intersection += 1;

        if (srcFg || vecFg) union += 1;
      }

      return { intersection, union, iou: intersection / Math.max(1, union) };
    },
    { sourceUrl: badge.dataUrl },
  );

  expect(overlap.iou).toBeGreaterThan(0.9);

  // One Undo restores the original raster image layer completely
  await button(page, "Undo").click();
  await expect(page.locator('[data-name="Badge"]')).toBeVisible();
  await expect(page.locator('[data-name="Badge (Vector)"]')).toHaveCount(0);
  await button(page, "Badge").click();
  await expect(page.getByText("160 × 160 px")).toBeVisible();

  // Redo restores the vectorized frame
  await button(page, "Redo").click();
  await expect(page.locator('[data-name="Badge (Vector)"]')).toBeVisible();
});

test("vectorizes a single-color silhouette into a directly editable path layer that survives reload", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();

  const ring = await makeSilhouettePng(page);
  await page.getByLabel("Open file").setInputFiles({
    name: ring.name,
    mimeType: ring.mimeType,
    buffer: ring.buffer,
  });

  await expect(page.locator('[data-name="Ring"]')).toBeVisible();
  await button(page, "Vectorize").click();

  const dialog = page.getByRole("dialog", { name: "Vectorize image" });
  await expect(dialog.getByLabel("Vectorize preview")).toBeVisible();
  await dialog.getByLabel("Vectorize colors").fill("1");
  await expect(dialog.getByText(/1 path · \d+ points/)).toBeVisible();
  await dialog.getByRole("button", { name: "Replace with vectors", exact: true }).click();
  await expect(dialog).toBeHidden();

  const vectorLayer = page.locator('[data-name="Ring (Vector)"]');
  await expect(vectorLayer).toBeVisible();
  await expect(vectorLayer.locator("svg path")).toHaveCount(1);

  // Confirm the resulting path layer is directly editable (changing solid fill works & survives reload)
  const fillInput = page.getByLabel("Fill hex", { exact: true });
  await expect(fillInput).toBeVisible();
  await fillInput.fill("#2563eb");
  await fillInput.press("Enter");
  await expect(vectorLayer.locator("svg path")).toHaveAttribute("fill", "#2563eb");

  await page.reload();
  await expect(page.locator('[data-name="Ring (Vector)"] svg path')).toHaveAttribute(
    "fill",
    "#2563eb",
  );
});
