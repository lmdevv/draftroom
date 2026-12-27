import { pathToFileURL } from "node:url";
import { test, expect, type Page, type Locator } from "@playwright/test";
import { newLayer, LayerId, type Layer, type Sheet } from "@draftroom/core";
import { comparePixels } from "./compare-pixels.ts";

const board = {
  ...newLayer(LayerId.make("reef"), "Frame", { x: 0, y: 0, width: 280, height: 180 }),
  name: "Reef",
  fill: "#102b36",
  radius: 12,
};

const stops = [
  { position: 0, opacity: 1, color: "#ea6d51" },
  { position: 100, opacity: 1, color: "#f8cf72" },
];

const badge: Layer = {
  ...newLayer(
    LayerId.make("badge"),
    "Rectangle",
    { x: 50, y: 45, width: 178, height: 90 },
    board.id,
  ),
  name: "Badge",
  radius: 12,
  rotation: 12,
  opacity: 0.85,
  fill: { kind: "linear", angle: 90, stops },
};

const pearl: Layer = {
  ...newLayer(LayerId.make("pearl"), "Ellipse", { x: 113, y: 63, width: 54, height: 54 }, board.id),
  name: "Pearl",
  fill: "#ffffff",
  border: { width: 4, placement: "center", color: "#2d5063" },
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const canvas = (page: Page) => page.locator(".camera > [data-id]");

async function open(page: Page, layers: readonly Layer[]) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "Reef.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ name: "Lagoon", version: 1, layers } satisfies Sheet)),
  });
  await expect(canvas(page)).toHaveCount(1);
  await expect(button(page, "Reef")).toBeVisible();
}

async function save(page: Page, file: string) {
  await button(page, "Reef").click();
  await field(page, "Export format").selectOption("svg");
  const pending = page.waitForEvent("download");
  await button(page, "Download SVG").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("Reef.svg");
  await download.saveAs(file);
  const offline = await page.context().newPage();
  await offline.goto(pathToFileURL(file).href);
  await expect(offline.locator("parsererror")).toHaveCount(0);

  return offline;
}

async function sample(page: Page, art: Locator, path: string) {
  const buffer = await art.screenshot({ path });

  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const bitmap = document.createElement("canvas");
    bitmap.width = image.width;
    bitmap.height = image.height;
    const ctx = bitmap.getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(image, 0, 0);

    // Sample the frame, both ends of the gradient, the stroke and the disc interior.
    return [
      [24, 24],
      [70, 76],
      [210, 104],
      [113, 90],
      [140, 90],
    ].map(([x = 0, y = 0]) => Array.from(ctx.getImageData(x, y, 1, 1).data));
  }, buffer.toString("base64"));
}

function matches(reference: number[][], actual: number[][]) {
  const expected = reference.flat();
  const pixels = actual.flat();
  expect(pixels).toHaveLength(expected.length);

  for (const [index, value] of expected.entries())
    expect(Math.abs((pixels[index] ?? -255) - value)).toBeLessThanOrEqual(2);
}

test("Reef exports native vector layers and reopens its gradient, stroke, clipping and rotation", async ({
  page,
}, info) => {
  const hidden = { ...pearl, id: LayerId.make("hidden"), name: "Hidden", hidden: true };
  await open(page, [board, badge, pearl, hidden]);
  await page.mouse.move(2, 2);
  const before = await sample(page, canvas(page), info.outputPath("reef-canvas.png"));
  const file = info.outputPath("Reef.svg");
  const offline = await save(page, file);
  const svg = offline.locator("svg");
  await expect(svg).toHaveAttribute("width", "280");
  await expect(svg).toHaveAttribute("height", "180");
  await expect(svg).toHaveAttribute("viewBox", "0 0 280 180");
  await expect(offline.locator("foreignObject,image,[aria-label=Hidden]")).toHaveCount(0);
  await expect(offline.locator("linearGradient stop")).toHaveCount(2);
  await expect(offline.locator("clipPath rect")).toHaveAttribute("rx", "12");
  const emblem = offline.locator("g[aria-label=Badge]");
  await expect(emblem).toHaveAttribute("transform", /rotate\(12 89 45\)/);
  await expect(emblem).toHaveAttribute("opacity", "0.85");
  await expect(emblem.locator("path")).toHaveAttribute("d", /A/i);
  await expect(offline.locator("path[stroke]")).toHaveAttribute("stroke-width", "4");
  matches(before, await sample(page, svg, info.outputPath("reef-svg.png")));
  await offline.close();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(file);
  await expect(page.locator('[data-kind="Path"]')).toHaveCount(4);
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);
  matches(before, await sample(page, canvas(page), info.outputPath("reef-reopened.png")));
  await page.reload();
  await expect(page.locator('[data-kind="Path"]')).toHaveCount(4);
  await expect(page.locator("foreignObject div")).toHaveCSS("background-image", /linear-gradient/);
});

test("radial SVG reopens as a native gradient", async ({ page }, info) => {
  const fill = { kind: "radial", contour: "ellipse", x: 35, y: 60, stops } as const;
  await open(page, [{ ...board, fill }]);
  const file = info.outputPath("Reef.svg");
  const offline = await save(page, file);
  await expect(offline.locator("radialGradient stop")).toHaveCount(2);
  await expect(offline.locator("foreignObject,image")).toHaveCount(0);
  await offline.close();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(file);
  await expect(page.locator("foreignObject div")).toHaveCSS(
    "background-image",
    /radial-gradient\(at 35% 60%|radial-gradient\(ellipse at 35% 60%/,
  );
});

test("CSS-only fills retain their appearance offline in a self-contained SVG", async ({
  page,
}, info) => {
  const fill = { kind: "conic", angle: 90, x: 50, y: 50, stops } as const;
  await open(page, [{ ...board, fill, radius: 0 }]);
  await page.mouse.move(2, 2);
  const before = await canvas(page).screenshot();
  const offline = await save(page, info.outputPath("Reef.svg"));
  await expect(offline.locator("foreignObject main")).toHaveCSS(
    "background-image",
    /conic-gradient/,
  );
  await comparePixels(page, before, await offline.locator("svg").screenshot(), 280, 180);
  await offline.close();
});

test("nested content stays inside the rounded viewport of an exported group", async ({
  page,
}, info) => {
  const edge: Layer = { ...pearl, x: -9, y: -9, width: 60, height: 60 };
  const group: Layer = { ...board, group: true, overflow: "visible", radius: 0 };

  const tile: Layer = {
    ...board,
    id: LayerId.make("tile"),
    name: "Tile",
    parent: group.id,
    x: 30,
    y: 24,
    width: 180,
    height: 110,
    rotation: 0,
    overflow: "hidden",
    radius: 25,
  };

  await open(page, [group, tile, { ...edge, parent: tile.id }]);
  const file = info.outputPath("Reef.svg");
  const offline = await save(page, file);
  const clip = offline.locator("clipPath rect");
  await expect(clip).toHaveAttribute("rx", "25");
  await expect(clip).toHaveAttribute("width", "180");
  await expect(offline.locator("path[stroke]")).toHaveAttribute("stroke", "#2d5063");
  await offline.close();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(file);

  const clipped = page
    .locator(".camera [data-id]")
    .filter({ has: page.locator('[data-kind="Path"]') });

  await expect(
    clipped
      .locator(".contents")
      .filter({ has: page.locator('[data-kind="Path"]') })
      .first(),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  const hit = await canvas(page).evaluate((root) => {
    const box = root.getBoundingClientRect();
    const at = (x: number, y: number) => document.elementFromPoint(box.x + x, box.y + y)?.localName;

    return [at(28, 37), at(32, 26), at(56, 44)];
  });

  expect(hit[0]).not.toBe("path");
  expect(hit[1]).not.toBe("path");
  expect(hit[2]).toBe("path");
});

test("outside borders extend the file viewport and preserve the original outline", async ({
  page,
}, info) => {
  await open(page, [
    { ...board, kind: "Rectangle", border: { width: 6, color: "#ff8800", placement: "outside" } },
  ]);
  const offline = await save(page, info.outputPath("Reef.svg"));
  await expect(offline.locator("svg")).toHaveAttribute("viewBox", "-6 -6 292 192");
  const path = offline.locator("path[stroke]");
  await expect(path).toHaveAttribute("stroke-width", "6");

  const extent = await path.evaluate((element) =>
    element instanceof SVGPathElement ? element.getBBox().width : 0,
  );

  expect(extent).toBeCloseTo(286);
  await offline.close();
});

test("unequal oversized radii match Chromium hit testing on every corner", async ({
  page,
}, info) => {
  const tile: Layer = {
    ...board,
    kind: "Rectangle",
    width: 100,
    height: 60,
    radius: { topLeft: 80, topRight: 40, bottomRight: 20, bottomLeft: 0 },
  };

  await open(page, [tile]);
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);

  const points = [
    [1, 1],
    [15, 15],
    [22, 18],
    [32, 8],
    [60, 2],
    [94, 4],
    [94, 18],
    [99, 59],
    [95, 54],
    [2, 58],
  ];

  const before = await canvas(page).evaluate((node, positions) => {
    const rect = node.getBoundingClientRect();

    return positions.map(([x = 0, y = 0]) =>
      node.contains(document.elementFromPoint(rect.x + x, rect.y + y)),
    );
  }, points);

  expect(before).toContain(true);
  expect(before).toContain(false);
  const offline = await save(page, info.outputPath("Reef.svg"));

  const after = await offline.locator("path").evaluate((path, positions) => {
    if (!(path instanceof SVGPathElement)) throw new Error("Missing outline");

    return positions.map(([x = 0, y = 0]) => path.isPointInFill(new DOMPoint(x, y)));
  }, points);

  expect(after).toEqual(before);
  await offline.close();
});

test("exports OKLAB hints and explicit radial radii natively with accurate sampled stops", async ({
  page,
}, info) => {
  // 1. OKLAB linear gradient matches Chromium pixel-for-pixel across the full 280x180 surface.
  const oklabLinear: Layer = {
    ...board,
    radius: 0,
    fill: {
      kind: "linear",
      angle: 90,
      mix: "oklab",
      stops: [
        { position: 0, color: "#ff2244", opacity: 1 },
        { position: 100, color: "#1166ff", opacity: 1 },
      ],
    },
  };

  await open(page, [oklabLinear]);
  await page.mouse.move(2, 2);
  const linearCanvasShot = await canvas(page).screenshot();
  const linearFile = info.outputPath("Reef.svg");
  const linearOffline = await save(page, linearFile);
  await expect(linearOffline.locator("foreignObject,image")).toHaveCount(0);
  expect(await linearOffline.locator("linearGradient stop").count()).toBeGreaterThan(2);
  await comparePixels(
    page,
    linearCanvasShot,
    await linearOffline.locator("svg").screenshot(),
    280,
    180,
  );
  await linearOffline.close();

  // 2. Explicit radial radii with OKLAB export natively with gradientTransform and match pixels.
  const sizedRadial: Layer = {
    ...board,
    radius: 0,
    fill: {
      kind: "radial",
      radius: { x: 35, y: 50 },
      x: 50,
      y: 30,
      mix: "oklab",
      stops: [
        { position: 0, color: "#ffdd55", opacity: 1 },
        { position: 100, color: "#223366", opacity: 1 },
      ],
    },
  };

  await open(page, [sizedRadial]);
  await page.mouse.move(2, 2);
  const radialCanvasShot = await canvas(page).screenshot();
  const radialFile = info.outputPath("Reef-radial.svg");
  const radialOffline = await save(page, radialFile);
  await expect(radialOffline.locator("foreignObject,image")).toHaveCount(0);
  await expect(radialOffline.locator("radialGradient")).toHaveAttribute(
    "gradientTransform",
    /matrix\(98 0 0 90 140 54\)/,
  );
  expect(await radialOffline.locator("radialGradient stop").count()).toBeGreaterThan(2);
  await comparePixels(
    page,
    radialCanvasShot,
    await radialOffline.locator("svg").screenshot(),
    280,
    180,
  );
  await radialOffline.close();

  // Re-importing the exported SVG recovers the native explicit radial radii.
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(radialFile);
  await expect(page.locator("foreignObject div")).toHaveCSS(
    "background-image",
    /radial-gradient\(35% 50% at 50% 30%/,
  );

  // 3. Hinted OKLAB gradient exports natively and matches Chromium at the hint and midpoint.
  const hintedLinear: Layer = {
    ...board,
    radius: 0,
    fill: {
      kind: "linear",
      angle: 90,
      mix: "oklab",
      stops: [
        { position: 0, color: "#ff2244", opacity: 1, hint: 28.91 },
        { position: 100, color: "#1166ff", opacity: 1 },
      ],
    },
  };

  await open(page, [hintedLinear]);
  await page.mouse.move(2, 2);
  const hintedCanvas = await canvas(page).screenshot();
  const hintedFile = info.outputPath("Reef-hinted.svg");
  const hintedOffline = await save(page, hintedFile);
  await expect(hintedOffline.locator("foreignObject,image")).toHaveCount(0);
  expect(await hintedOffline.locator("linearGradient stop").count()).toBeGreaterThan(8);
  const hintedSvg = await hintedOffline.locator("svg").screenshot();
  await hintedOffline.close();

  const probeDiff = await page.evaluate(
    async ([a64, b64]) => {
      const c = document.createElement("canvas");
      c.width = 280;
      c.height = 180;
      const ctx = c.getContext("2d");

      if (!ctx) throw new Error("Missing canvas");

      const load = async (data: string) => {
        const img = new Image();
        img.src = "data:image/png;base64," + data;
        await img.decode();
        ctx.clearRect(0, 0, 280, 180);
        ctx.drawImage(img, 0, 0);

        return ctx.getImageData(0, 90, 280, 1).data;
      };

      const a = await load(a64);
      const b = await load(b64);

      return [81, 140, 210, 279].reduce((max, x) => {
        const base = x * 4;

        return Math.max(
          max,
          Math.abs((a[base] ?? 0) - (b[base] ?? 0)),
          Math.abs((a[base + 1] ?? 0) - (b[base + 1] ?? 0)),
          Math.abs((a[base + 2] ?? 0) - (b[base + 2] ?? 0)),
        );
      }, 0);
    },
    [hintedCanvas.toString("base64"), hintedSvg.toString("base64")] as const,
  );

  expect(probeDiff).toBeLessThanOrEqual(2);
});

test("see-through, wide and out-of-box gradients look the same in the exported SVG", async ({
  page,
}, info) => {
  const strip = (name: string, y: number, fill: Layer["fill"]): Layer => ({
    ...newLayer(LayerId.make(name), "Rectangle", { x: 0, y, width: 280, height: 45 }, board.id),
    name,
    fill,
  });

  const fade = [
    { position: 0, color: "#ff2244", opacity: 1 },
    { position: 100, color: "#1166ff", opacity: 0 },
  ];

  const layers: readonly Layer[] = [
    { ...board, radius: 0, fill: "#ffffff" },
    strip("Fade", 0, { kind: "linear", angle: 90, stops: fade }),
    strip("Fade OKLAB", 45, { kind: "linear", angle: 90, mix: "oklab", stops: fade }),
    strip("Beyond", 90, {
      kind: "linear",
      angle: 90,
      mix: "oklab",
      stops: [
        { position: -25, color: "#ffff00", opacity: 1 },
        { position: 125, color: "#0000ff", opacity: 1 },
      ],
    }),
    strip("Wide ring", 135, {
      kind: "radial",
      radius: { x: 20, y: 60 },
      x: 50,
      y: 50,
      stops: [
        { position: 0, color: "#ffff00", opacity: 1 },
        { position: 200, color: "#0000ff", opacity: 1 },
      ],
    }),
  ];

  await open(page, layers);
  await page.mouse.move(2, 2);
  const shown = await canvas(page).screenshot({ path: info.outputPath("canvas.png") });
  const offline = await save(page, info.outputPath("Reef.svg"));
  await expect(offline.locator("foreignObject,image")).toHaveCount(0);
  const exported = await offline.locator("svg").screenshot({ path: info.outputPath("svg.png") });
  await comparePixels(page, shown, exported, 280, 180);
  await offline.close();
});
