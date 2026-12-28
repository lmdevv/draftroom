import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  BreakpointId,
  LayerId,
  newLayer,
  type Layer,
  type OtherStyles,
  type Sheet,
} from "@draftroom/core";

const landing: Layer = {
  ...newLayer(LayerId.make("landing"), "Frame", { x: 0, y: 0, width: 1280, height: 520 }),
  name: "Landing",
  fill: "#f8f7fc",
  layout: { direction: "column", gap: 20, padding: 24, align: "start", justify: "start" },
};

const heroRow: Layer = {
  ...newLayer(
    LayerId.make("hero-row"),
    "Frame",
    { x: 0, y: 0, width: 1232, height: 140 },
    landing.id,
  ),
  name: "HeroRow",
  fill: "#ece8ff",
  widthSizing: { mode: "fill", min: null, max: null },
  heightSizing: { mode: "hug", min: null, max: null },
  layout: {
    direction: "row",
    gap: 16,
    padding: 16,
    align: "start",
    justify: "start",
    wrap: { enabled: true, gap: 16, align: "start" },
  },
};

const cardA: Layer = {
  ...newLayer(
    LayerId.make("card-a"),
    "Rectangle",
    { x: 0, y: 0, width: 280, height: 80 },
    heroRow.id,
  ),
  name: "CardA",
  fill: "#6346ed",
  radius: 10,
};

const cardB: Layer = {
  ...newLayer(
    LayerId.make("card-b"),
    "Rectangle",
    { x: 0, y: 0, width: 280, height: 80 },
    heroRow.id,
  ),
  name: "CardB",
  fill: "#2e90fa",
  radius: 10,
};

const featureGrid: Layer = {
  ...newLayer(
    LayerId.make("feature-grid"),
    "Frame",
    { x: 0, y: 0, width: 1232, height: 100 },
    landing.id,
  ),
  name: "FeatureGrid",
  fill: "#eef4ff",
  widthSizing: { mode: "fill", min: null, max: null },
  layout: {
    direction: "grid",
    gap: 16,
    padding: 16,
    align: "start",
    justify: "start",
    grid: {
      columns: "repeat(2, 1fr)",
      rows: "auto",
      rowGap: 16,
      autoFlow: "row",
    },
  },
};

const gridA: Layer = {
  ...newLayer(
    LayerId.make("grid-a"),
    "Rectangle",
    { x: 0, y: 0, width: 100, height: 64 },
    featureGrid.id,
  ),
  name: "GridA",
  fill: "#12b76a",
  widthSizing: { mode: "fill", min: null, max: null },
};

const gridB: Layer = {
  ...newLayer(
    LayerId.make("grid-b"),
    "Rectangle",
    { x: 0, y: 0, width: 100, height: 64 },
    featureGrid.id,
  ),
  name: "GridB",
  fill: "#f79009",
  widthSizing: { mode: "fill", min: null, max: null },
};

const cornerBadge: Layer = {
  ...newLayer(
    LayerId.make("corner-badge"),
    "Ellipse",
    { x: 1200, y: 20, width: 48, height: 48 },
    landing.id,
  ),
  name: "CornerBadge",
  fill: "#f04438",
  pins: { horizontal: "end", vertical: "start" },
};

const footerBar: Layer = {
  ...newLayer(
    LayerId.make("footer-bar"),
    "Rectangle",
    { x: 24, y: 456, width: 1232, height: 40 },
    landing.id,
  ),
  name: "FooterBar",
  fill: "#1d2939",
  pins: { horizontal: "stretch", vertical: "start" },
};

const responsiveSheet: Sheet = {
  version: 1,
  name: "Responsive Study",
  layers: [landing, heroRow, cardA, cardB, featureGrid, gridA, gridB, cornerBadge, footerBar],
};

const configuredSheet: Sheet = {
  ...responsiveSheet,
  layers: [
    {
      ...landing,
      breakpoints: [
        { id: BreakpointId.make("mobile"), label: "Mobile", width: 375 },
        { id: BreakpointId.make("tablet"), label: "Tablet", width: 768 },
        { id: BreakpointId.make("desktop"), label: "Desktop", width: 1280 },
      ],
      activeBreakpoint: BreakpointId.make("desktop"),
    },
    ...responsiveSheet.layers.slice(1),
  ],
};

function layer(page: Page, id: string) {
  return page.locator('[data-id="' + id + '"]');
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();

  if (rect === null) throw new Error("Missing element bounding box");

  return rect;
}

async function openSheet(page: Page, sheet: Sheet) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "responsive.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(layer(page, "landing")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test("adds, edits, switches, undoes, and persists breakpoints with live flex, grid, and pin reflow", async ({
  page,
}, info) => {
  await openSheet(page, responsiveSheet);

  // Nested frames do not expose top-level artboard breakpoints
  await page.getByRole("button", { name: "HeroRow", exact: true }).click();
  await expect(page.getByRole("region", { name: "Breakpoints" })).toHaveCount(0);

  // Select top-level artboard
  await page.getByRole("button", { name: "Landing", exact: true }).click();
  const section = page.getByRole("region", { name: "Breakpoints" });
  await expect(section).toBeVisible();

  // Add Desktop, Tablet, and Mobile presets
  await section.getByRole("button", { name: /Desktop\s*1280/ }).click();
  await section.getByRole("button", { name: /Tablet\s*768/ }).click();
  await section.getByRole("button", { name: /Mobile\s*375/ }).click();

  // Active breakpoint badge renders beside artboard title on canvas
  const mobileBadge = page.locator('[data-breakpoint-badge="mobile"]');
  await expect(mobileBadge).toHaveText("Mobile · 375px");
  await expect(layer(page, "landing")).toHaveCSS("width", "375px");

  // Flex-wrap child wraps vertically at Mobile width
  const mobileCardA = await box(layer(page, "card-a"));
  const mobileCardB = await box(layer(page, "card-b"));
  expect(mobileCardB.y).toBeGreaterThan(mobileCardA.y + mobileCardA.height - 2);

  // Pinned children reflow accurately to Mobile width (delta = 375 - 1280 = -905)
  await expect(layer(page, "corner-badge")).toHaveCSS("left", "295px");
  await expect(layer(page, "footer-bar")).toHaveCSS("width", "327px");

  const mobileGridA = await box(layer(page, "grid-a"));

  // Switch to Desktop breakpoint in one step
  await section.getByRole("button", { name: "Activate Desktop breakpoint" }).click();
  await expect(page.locator('[data-breakpoint-badge="desktop"]')).toHaveText("Desktop · 1280px");
  await expect(layer(page, "landing")).toHaveCSS("width", "1280px");
  await expect(layer(page, "corner-badge")).toHaveCSS("left", "1200px");
  await expect(layer(page, "footer-bar")).toHaveCSS("width", "1232px");

  const desktopCardA = await box(layer(page, "card-a"));
  const desktopCardB = await box(layer(page, "card-b"));
  expect(Math.abs(desktopCardB.y - desktopCardA.y)).toBeLessThan(2);
  expect(desktopCardB.x).toBeGreaterThan(desktopCardA.x);

  const desktopGridA = await box(layer(page, "grid-a"));
  expect(desktopGridA.width).toBeGreaterThan(mobileGridA.width * 2);

  await page.screenshot({ path: info.outputPath("bp-desktop.png") });

  // Single undo restores Mobile width and reflowed pinned children
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-breakpoint-badge="mobile"]')).toHaveText("Mobile · 375px");
  await expect(layer(page, "landing")).toHaveCSS("width", "375px");
  await expect(layer(page, "corner-badge")).toHaveCSS("left", "295px");

  // Single redo returns to Desktop
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.locator('[data-breakpoint-badge="desktop"]')).toHaveText("Desktop · 1280px");
  await expect(layer(page, "landing")).toHaveCSS("width", "1280px");

  // Re-select Landing after undo/redo clears selection
  await page.getByRole("button", { name: "Landing", exact: true }).click();

  // Duplicate custom name is rejected with inline error
  await section.getByLabel("Breakpoint name").fill("Mobile");
  await section.getByLabel("Breakpoint width").fill("400");
  await section.getByRole("button", { name: "Add breakpoint" }).click();
  await expect(section.getByRole("alert")).toContainText("already exists");

  // Add custom breakpoint
  await section.getByLabel("Breakpoint name").fill("Wide");
  await section.getByLabel("Breakpoint width").fill("1440");
  await section.getByRole("button", { name: "Add breakpoint" }).click();
  await expect(layer(page, "landing")).toHaveCSS("width", "1440px");
  await expect(page.locator(".caption-breakpoint")).toHaveText("Wide · 1440px");

  // Edit active custom breakpoint label and width
  const wideLabel = section.getByLabel("Wide label");
  await wideLabel.fill("Ultra");
  await wideLabel.press("Enter");
  await expect(page.locator(".caption-breakpoint")).toHaveText("Ultra · 1440px");

  const ultraWidth = section.getByLabel("Ultra width");
  await ultraWidth.fill("1500");
  await ultraWidth.press("Enter");
  await expect(layer(page, "landing")).toHaveCSS("width", "1500px");
  await expect(page.locator(".caption-breakpoint")).toHaveText("Ultra · 1500px");

  // Remove Ultra clears active badge, then activate Tablet and verify save/reload persistence
  await section.getByRole("button", { name: "Remove Ultra breakpoint" }).click();
  await expect(page.locator(".caption-breakpoint")).toHaveCount(0);

  await section.getByRole("button", { name: "Activate Tablet breakpoint" }).click();
  await expect(page.locator('[data-breakpoint-badge="tablet"]')).toHaveText("Tablet · 768px");
  await expect(layer(page, "landing")).toHaveCSS("width", "768px");

  await page.reload();
  await expect(layer(page, "landing")).toBeVisible();
  await expect(layer(page, "landing")).toHaveCSS("width", "768px");
  await expect(page.locator('[data-breakpoint-badge="tablet"]')).toHaveText("Tablet · 768px");

  await page.getByRole("button", { name: "Landing", exact: true }).click();
  await expect(section.locator("[data-breakpoint-row]")).toHaveCount(3);
});

test("side-by-side preview compares all breakpoints live on canvas without mutating history", async ({
  page,
}, info) => {
  await openSheet(page, configuredSheet);
  const before = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  await page.getByRole("button", { name: "Landing", exact: true }).click();
  const toggle = page.getByRole("button", { name: "Side-by-side preview" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  const strip = page.locator('[data-breakpoint-preview-strip="landing"]');
  await expect(strip).toBeVisible();
  await expect(strip.locator("[data-breakpoint-preview]")).toHaveCount(3);

  const mobileCard = strip.locator('[data-breakpoint-preview="mobile"]');
  const tabletCard = strip.locator('[data-breakpoint-preview="tablet"]');
  const desktopCard = strip.locator('[data-breakpoint-preview="desktop"]');

  const mobileRect = await box(mobileCard);
  const tabletRect = await box(tabletCard);
  const desktopRect = await box(desktopCard);
  expect(mobileRect.x).toBeLessThan(tabletRect.x);
  expect(tabletRect.x).toBeLessThan(desktopRect.x);

  // Mobile preview wraps CardB below CardA, while Desktop preview keeps them side-by-side
  const mobileA = await box(mobileCard.locator('[data-preview-layer="card-a"]'));
  const mobileB = await box(mobileCard.locator('[data-preview-layer="card-b"]'));
  expect(mobileB.y).toBeGreaterThan(mobileA.y + mobileA.height - 2);

  const desktopA = await box(desktopCard.locator('[data-preview-layer="card-a"]'));
  const desktopB = await box(desktopCard.locator('[data-preview-layer="card-b"]'));
  expect(Math.abs(desktopB.y - desktopA.y)).toBeLessThan(2);

  // Pinned children are reflowed independently inside each preview card
  await expect(mobileCard.locator('[data-preview-layer="corner-badge"]')).toHaveCSS(
    "left",
    "295px",
  );
  await expect(tabletCard.locator('[data-preview-layer="corner-badge"]')).toHaveCSS(
    "left",
    "688px",
  );
  await expect(desktopCard.locator('[data-preview-layer="corner-badge"]')).toHaveCSS(
    "left",
    "1200px",
  );

  // Toggling preview does not touch saved document state
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(before);

  await page.keyboard.press("Shift+1");
  await page.screenshot({ path: info.outputPath("bp-side-by-side.png") });

  // Clicking a preview header switches the artboard's active breakpoint
  await tabletCard.getByRole("button", { name: "Preview Tablet (768px)" }).click();
  await expect(page.locator('[data-breakpoint-badge="tablet"]')).toHaveText("Tablet · 768px");
  await expect(layer(page, "landing")).toHaveCSS("width", "768px");

  await toggle.click();
  await expect(strip).toHaveCount(0);
});

test("exported CSS and standalone HTML emit responsive media rules and exclude canvas badges", async ({
  page,
}) => {
  await openSheet(page, configuredSheet);
  await page.getByRole("button", { name: "Landing", exact: true }).click();

  // Inspect CSS emits descending @media rules and pinned overrides
  await page.getByRole("button", { name: "Inspect CSS" }).click();
  const css = await page.getByLabel("Layer CSS").inputValue();
  const desktopIdx = css.indexOf("@media (max-width: 1280px)");
  const tabletIdx = css.indexOf("@media (max-width: 768px)");
  const mobileIdx = css.indexOf("@media (max-width: 375px)");
  expect(desktopIdx).toBeGreaterThan(-1);
  expect(tabletIdx).toBeGreaterThan(desktopIdx);
  expect(mobileIdx).toBeGreaterThan(tabletIdx);
  expect(css).toContain(".layer-landing .layer-cornerbadge");
  expect(css).toContain(".layer-landing .layer-footerbar");
  expect(css).not.toContain("caption-breakpoint");

  // Export standalone HTML and verify live responsive behavior across viewport widths offline
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export HTML", exact: true }).click();
  const file = await downloadPromise;
  const outputPath = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(outputPath);

  const offline = await page
    .context()
    .browser()
    ?.newPage({ offline: true, javaScriptEnabled: false });

  if (offline === undefined) throw new Error("No browser for standalone export");

  try {
    await offline.setViewportSize({ width: 1400, height: 900 });
    await offline.goto(pathToFileURL(outputPath).href);
    const markup = await offline.content();

    expect(markup).toContain('name="viewport"');
    expect(markup).toContain("@media (max-width: 1280px)");
    expect(markup).toContain("@media (max-width: 768px)");
    expect(markup).toContain("@media (max-width: 375px)");
    expect(markup).not.toContain("caption-breakpoint");
    expect(markup).not.toContain("Desktop · 1280px");
    expect(markup).not.toContain("breakpoint-preview");

    const artboard = offline.locator("main.draftroom-artboard");
    const badge = offline.locator('[layer-name="CornerBadge"]');
    const exportedCardA = offline.locator('[layer-name="CardA"]');
    const exportedCardB = offline.locator('[layer-name="CardB"]');

    // Desktop viewport (1400px -> 1280px artboard)
    await expect(artboard).toHaveCSS("width", "1280px");
    await expect(badge).toHaveCSS("left", "1200px");
    const dA = await box(exportedCardA);
    const dB = await box(exportedCardB);
    expect(Math.abs(dB.y - dA.y)).toBeLessThan(2);

    // Tablet viewport (768px -> 768px artboard)
    await offline.setViewportSize({ width: 768, height: 900 });
    await expect(artboard).toHaveCSS("width", "768px");
    await expect(badge).toHaveCSS("left", "688px");

    // Mobile viewport (375px -> 375px artboard, CardB wraps below CardA)
    await offline.setViewportSize({ width: 375, height: 900 });
    await expect(artboard).toHaveCSS("width", "375px");
    await expect(badge).toHaveCSS("left", "295px");
    const mA = await box(exportedCardA);
    const mB = await box(exportedCardB);
    expect(mB.y).toBeGreaterThan(mA.y + mA.height - 2);
  } finally {
    await offline.close();
  }
});

/** Extra placement styles on free layers with pins, on stack items and on grid items. */
const placed = new Map<string, OtherStyles>([
  [cardA.id, { "margin-left": "5%", "flex-grow": "1" }],
  [cardB.id, { "margin-top": "12px", translate: "8px 4px", order: "-1" }],
  [gridA.id, { "margin-left": "10px", "align-self": "end" }],
  [cornerBadge.id, { "margin-left": "-10%", translate: "50% 6px" }],
  [footerBar.id, { "margin-top": "14px", "margin-left": "9px" }],
]);

const placedSheet: Sheet = {
  ...configuredSheet,
  layers: configuredSheet.layers.map((item) => {
    const otherStyles = placed.get(item.id);

    return otherStyles === undefined ? item : Object.assign({}, item, { otherStyles });
  }),
};

test("placement styles are drawn in the same place in the preview and the exported page", async ({
  page,
  browser,
}, info) => {
  await openSheet(page, placedSheet);
  await page.getByRole("button", { name: "Landing", exact: true }).click();
  await page.getByRole("button", { name: "Side-by-side preview" }).click();
  await expect(page.locator("[data-breakpoint-preview]")).toHaveCount(3);

  const names = placedSheet.layers.map(({ name }) => name);

  /** Boxes from the corner of the artboard, without the zoom of the canvas. */
  const boxes = (scope: Locator, attribute: string, width: number) =>
    scope.evaluate(
      (root, wanted) => {
        const find = (name: string) => {
          const element = root.querySelector(`[${wanted.attribute}="${name}"]`);

          if (element === null) throw new Error("Missing layer " + name);

          return element.getBoundingClientRect();
        };

        const from = find("Landing");
        const zoom = from.width / wanted.width;

        return wanted.names.map((name) => {
          const { left, top, width: wide, height } = find(name);

          return [left - from.left, top - from.top, wide, height].map((side) => side / zoom);
        });
      },
      { attribute, width, names },
    );

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export HTML", exact: true }).click();
  const outputPath = info.outputPath("placed.html");
  await (await download).saveAs(outputPath);
  const offline = await browser.newPage({ offline: true, javaScriptEnabled: false });

  const compare = async (id: string, width: number) => {
    await offline.setViewportSize({ width, height: 900 });
    const preview = page.locator(`[data-breakpoint-preview="${id}"]`);
    const want = await boxes(preview, "data-preview-name", width);

    await expect
      .poll(async () => {
        const got = await boxes(offline.locator("body"), "layer-name", width);

        return names.filter(
          (_, at) =>
            want[at]?.every((side, index) => Math.abs(side - (got[at]?.[index] ?? NaN)) <= 0.5) !==
            true,
        );
      })
      .toEqual([]);
  };

  try {
    await offline.goto(pathToFileURL(outputPath).href);
    await compare("desktop", 1280);
    await compare("tablet", 768);
    await compare("mobile", 375);
  } finally {
    await offline.close();
  }
});
