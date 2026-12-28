import { expect, test, type Page, type Locator } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const pennant =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 120 80" width="240" height="160"><title>Pennant</title><g transform="translate(14 24)" fill="#087970"><path id="Banner" d="M0 0H112L76 30L112 62H0Z"/><path id="Stitch" d="M10 11Q42 4 69 24" fill="none" stroke="#ffcd72" stroke-width="3" opacity=".7"/></g></svg>';

const broken = '<svg><path d="M0 0L9 9"/><path d="M6 2Q"/></svg>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const paths = (page: Page) => page.locator('[data-kind="Path"]');

const root = (page: Page) => page.locator(".camera > [data-id]");

const file = (svg: string, name = "Flag.svg") => ({
  name,
  mimeType: "image/svg+xml",
  buffer: Buffer.from(svg),
});

async function paste(page: Page, text: string, type = "text/plain") {
  await page.evaluate(
    (payload) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData(payload.type, payload.text);
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
    },
    { text, type },
  );
}

async function drop(page: Page, source: string) {
  const stage = page.getByTestId("canvas");

  const dataTransfer = await page.evaluateHandle((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], "Pennant.svg", { type: "image/svg+xml" }));

    return transfer;
  }, source);

  await stage.dispatchEvent("drop", { dataTransfer, clientX: 630, clientY: 380 });
  await dataTransfer.dispose();
}

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();

  if (!box) throw new Error("Missing artwork");

  return box;
}

async function samples(container: Locator) {
  return container.evaluate((el) => {
    const viewport = el.getBoundingClientRect();

    return Array.from(el.querySelectorAll("path"), (curve) => {
      const matrix = curve.getScreenCTM();

      if (!matrix) throw new Error("Missing transform");

      return [0, 0.25, 0.5, 0.75, 1].map((t) => {
        const p = curve.getPointAtLength(curve.getTotalLength() * t).matrixTransform(matrix);

        return [Math.round((p.x - viewport.x) * 10), Math.round((p.y - viewport.y) * 10)];
      });
    });
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
});

test("Pennant paste matches native SVG samples, paint and viewport and stays editable through reload", async ({
  page,
}, info) => {
  const native = await page.context().newPage();
  await native.setContent(pennant);
  const reference = await samples(native.locator("svg"));
  await native.close();
  await paste(page, '<?xml version="1.0"?>' + pennant);
  await expect(paths(page)).toHaveCount(2);
  const stage = await bounds(page.getByTestId("canvas"));
  expect(await bounds(root(page))).toEqual({
    x: stage.x + stage.width / 2 - 120,
    y: stage.y + stage.height / 2 - 80,
    width: 240,
    height: 160,
  });
  expect(await samples(root(page))).toEqual(reference);

  const banner = paths(page).first(),
    stitch = paths(page).last();

  await expect(banner.locator("path")).toHaveAttribute("fill", "#087970");
  await expect(stitch.locator("path")).toHaveAttribute("fill", "none");
  await expect(stitch.locator("path")).toHaveAttribute("stroke", "#ffcd72");
  await expect(stitch.locator("path")).toHaveAttribute("stroke-width", "6");
  await expect(stitch.locator("path")).toHaveAttribute("stroke-linecap", "butt");
  await expect(stitch).toHaveCSS("opacity", "0.7");
  await page.keyboard.press("Control+z");
  await expect(root(page)).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(paths(page)).toHaveCount(2);
  await button(page, "Stitch").click();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-pen="node"]')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("pennant-import.png") });
  await page.keyboard.press("Escape");
  await field(page, "Stroke width").fill("9");
  await field(page, "Stroke width").press("Enter");
  await page.reload();
  await expect(stitch.locator("path")).toHaveAttribute("stroke-width", "9");
  expect(await samples(root(page))).toEqual(reference);
});

// Unequal scales change arc length. Compare coverage at the same screen positions.
const coverage = (container: Locator) =>
  container.evaluate((el) => {
    const origin = el.getBoundingClientRect();
    const curve = el.querySelector("path");
    const inverse = curve?.getScreenCTM()?.inverse();

    if (!curve || !inverse) throw new Error("Missing path");
    const inside = [];

    for (let y = 1.25; y < 120; y += 3) {
      for (let x = 1.25; x < 240; x += 3) {
        const point = new DOMPoint(origin.x + x, origin.y + y).matrixTransform(inverse);

        if (curve.isPointInFill(point)) inside.push([x, y]);
      }
    }

    return inside;
  });

test("root translation wraps the viewBox before nested transforms and inherited color", async ({
  page,
}) => {
  const source =
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 80 60" preserveAspectRatio="none" transform="translate(8 4)" color="#324657"><g transform="matrix(1 0 0 1 10 6)" fill="currentColor" fill-opacity="65%"><path transform="rotate(90 14 14)" d="M0 4H24L20 24Z"/></g></svg>';

  const native = await page.context().newPage();
  await native.setContent("<div>" + source + "</div>");

  const reference = await coverage(native.locator("div"));
  expect(reference.length).toBeGreaterThan(0);
  await native.close();
  await paste(page, "<!-- badge -->" + source);
  await expect(paths(page)).toHaveCount(1);
  expect(await coverage(root(page))).toEqual(reference);
  const path = paths(page).locator("path");
  await expect(path).toHaveAttribute("fill", "#324657");
  await expect(path).toHaveAttribute("fill-opacity", "0.65");
});

test("drop at the pointer after zoom, including native circles, rounded rectangles and a rotated line", async ({
  page,
}, info) => {
  const source =
    '<svg width="200" height="120" viewBox="0 0 100 100"><g opacity=".8" style="fill:#dd5127" transform="translate(50,50) rotate(30) scale(.8)"><rect x="-50" y="-50" rx="8" width="100" height="100"/><circle r="30" fill="white"/><line x1="-15" x2="15" stroke="black" stroke-width="5"/></g></svg>';

  await zoomBy(page, 1.25);
  await drop(page, source);
  await expect(paths(page)).toHaveCount(3);
  const frame = await bounds(root(page));
  expect(frame.width).toBe(250);
  expect(frame.height).toBe(150);
  expect(frame.x + frame.width / 2).toBeCloseTo(630, 1);
  expect(frame.y + frame.height / 2).toBeCloseTo(380, 1);
  const disc = await bounds(paths(page).nth(1));
  expect(disc.width).toBeCloseTo(72, 0);
  expect(disc.x + disc.width / 2).toBeCloseTo(630, 0);
  await expect(paths(page).first().locator("path")).toHaveAttribute("fill", "#dd5127");
  await expect(paths(page).first().locator("path")).toHaveAttribute("d", /C.*Z/);
  await expect(paths(page).nth(1).locator("path")).toHaveAttribute("fill", "#ffffff");
  const line = paths(page).last().locator("path");
  expect(Number(await line.getAttribute("stroke-width"))).toBeCloseTo(4.8, 5);
  await page.screenshot({ path: info.outputPath("pennant-drop.png") });
  await page.keyboard.press("Control+z");
  await expect(root(page)).toHaveCount(0);
});

test("a compound path keeps its transparent opening while its inner contour is edited", async ({
  page,
}, info) => {
  const ring =
    '<svg width="180" height="160"><path id="Window" fill-rule="evenodd" fill="#276877" d="M10 10H170V150H10ZM50 50H130V110H50Z"/></svg>';

  await paste(page, ring, "image/svg+xml");
  await expect(paths(page)).toHaveCount(1);
  const path = paths(page).locator("path");
  await expect(path).toHaveAttribute("fill-rule", "evenodd");

  const hit = (x: number, y: number) =>
    root(page).evaluate(
      (el, offset) => {
        const box = el.getBoundingClientRect();

        return document.elementFromPoint(box.x + offset.x, box.y + offset.y)?.localName;
      },
      { x, y },
    );

  expect(await hit(90, 80)).not.toBe("path");
  expect(await hit(90, 30)).toBe("path");
  await button(page, "Window").click();
  await page.keyboard.press("Enter");
  const anchors = page.locator('[data-contour="1"] [data-pen="node"]');
  await expect(anchors).toHaveCount(4);
  const corner = await bounds(anchors.first());
  await page.mouse.move(corner.x + 4, corner.y + 4);
  await page.mouse.down();
  await page.mouse.move(corner.x + 14, corner.y + 14, { steps: 4 });
  await page.mouse.up();
  await expect(path).toHaveAttribute(
    "d",
    "M 0 0 L 160 0 L 160 140 L 0 140 Z M 50 50 L 120 40 L 120 100 L 40 100 Z",
  );
  await page.screenshot({ path: info.outputPath("pennant-compound.png") });
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(path).toHaveAttribute("fill-rule", "evenodd");
  expect(await hit(90, 80)).not.toBe("path");
  await button(page, "Window").click();
  await field(page, "Export format").selectOption("svg");
  const pending = page.waitForEvent("download");
  await button(page, "Download SVG").click();
  const exported = info.outputPath("Window.svg");
  await (await pending).saveAs(exported);
  const before = await samples(root(page));
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(exported);
  await expect(path).toHaveAttribute("fill-rule", "evenodd");
  const after = await samples(root(page));
  expect(after[0]?.map(([x = 0, y = 0]) => [x + 100, y + 100])).toEqual(before[0]);
  await expect(path).toHaveAttribute("d", /Z M 50 50/);
});

test("pasting an SVG with text and bitmap alternatives keeps editable vectors", async ({
  page,
}) => {
  await page.evaluate((source) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "Pennant");
    clipboardData.setData("image/svg+xml", source);
    clipboardData.items.add(new File(["preview"], "preview.png", { type: "image/png" }));
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, pennant);
  await expect(paths(page)).toHaveCount(2);
  await expect(root(page)).toHaveCount(1);
});

test("a vector and a raster share one insertion, selection and undo", async ({ page }) => {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 60;
    canvas.height = 20;

    return canvas.toDataURL().split(",")[1] ?? "";
  });

  await field(page, "Image files").setInputFiles([
    file(pennant),
    { name: "Ribbon.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") },
  ]);
  await expect(root(page)).toHaveCount(2);
  const first = await bounds(root(page).first());
  const second = await bounds(root(page).last());
  expect(second.x).toBe(first.x + first.width + 24);
  expect(second.y + second.height / 2).toBe(first.y + first.height / 2);
  await expect(button(page, "Pennant")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Ribbon")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Banner")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Control+z");
  await expect(root(page)).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(root(page)).toHaveCount(2);
  await expect(paths(page)).toHaveCount(2);
});

test("rejected SVGs preserve selection, history and the existing document", async ({ page }) => {
  await paste(page, pennant);
  await expect(paths(page)).toHaveCount(2);
  const original = await samples(root(page));
  const message = page.locator("output.status");
  await field(page, "Image files").setInputFiles([file(broken, "Bad.svg")]);
  await expect(message).toContainText("Invalid or unsupported SVG");
  await expect(button(page, "Pennant")).toHaveAttribute("aria-pressed", "true");
  await field(page, "Image files").setInputFiles([
    file('<svg><path d="M0 0L9 9">', "Open.svg"),
    file(broken, "Bad.svg"),
  ]);
  await expect(message).toContainText("Could not read Open.svg, Bad.svg");
  await expect(paths(page)).toHaveCount(2);
  await expect(button(page, "Pennant")).toHaveAttribute("aria-pressed", "true");
  expect(await samples(root(page))).toEqual(original);
  await page.keyboard.press("Control+z");
  await expect(root(page)).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(paths(page)).toHaveCount(2);
});

test("a mixed batch places the readable SVG in one undo step and names the other", async ({
  page,
}) => {
  await paste(page, pennant);
  await expect(paths(page)).toHaveCount(2);
  const original = await samples(root(page));
  const message = page.locator("output.status");
  await field(page, "Image files").setInputFiles([file(pennant), file(broken, "Bad.svg")]);
  await expect(message).toContainText("Bad.svg: Invalid or unsupported SVG");
  await expect(root(page)).toHaveCount(2);
  await expect(paths(page)).toHaveCount(4);
  await page.keyboard.press("Control+z");
  await expect(root(page)).toHaveCount(1);
  expect(await samples(root(page))).toEqual(original);
  await page.keyboard.press("Control+Shift+z");
  await expect(paths(page)).toHaveCount(4);
});

for (const [label, markup] of [
  ["incomplete XML", '<svg><path d="M0 0L9 9">'],
  ["invalid viewBox", '<svg viewBox="1 2 3 0"><path d="M0 0L9 9"/></svg>'],
  ["invalid transform", '<svg><path transform="scale(4) bad" d="M0 0L9 9"/></svg>'],
  [
    "unsupported nested content",
    '<svg><path d="M0 0L9 9"><animate attributeName="d"/></path></svg>',
  ],
  ["unsupported inline effect", '<svg><path style="filter:blur(2px)" d="M0 0L9 9"/></svg>'],
  ["malformed opacity", '<svg><path opacity="%" d="M0 0L9 9"/></svg>'],
  ["active content", '<svg onload="window.name=123"><path d="M0 0L9 9"/></svg>'],
  ["unresolved local paint", '<svg><path fill="url(#missing)" d="M0 0L10 10"/></svg>'],
  ["unresolved local clip", '<svg><g clip-path="url(#missing)"><path d="M0 0L10 10"/></g></svg>'],
  [
    "incomplete gradient",
    '<svg><defs><linearGradient id="bad"><stop offset="30%" stop-color="red"/></linearGradient></defs><rect width="12" height="30" fill="url(#bad)"/></svg>',
  ],
  ["external paint", '<svg><path fill="url(https://pennant.invalid/file)" d="M0 0L9 9"/></svg>'],
] as const) {
  test("reject " + label + " before creating any layers", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("pennant.invalid")) requests.push(request.url());
    });
    await paste(page, markup);
    await expect(page.locator("output.status")).toContainText("Invalid or unsupported SVG");
    await expect(root(page)).toHaveCount(0);
    expect(requests).toEqual([]);
    expect(await page.evaluate(() => window.name)).not.toBe("123");
  });
}
