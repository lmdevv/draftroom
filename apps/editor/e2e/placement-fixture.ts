import { expect, type Page } from "@playwright/test";

/** Left, top, width and height of a layer, relative to the sheet it is on. */
export type Box = readonly [left: number, top: number, width: number, height: number];

/** Open HTML as a file in an empty document, at 100% zoom. */
export async function openHtml(page: Page, html: string, root: string) {
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "case.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(page.locator(`.camera [data-name="${root}"]`)).toBeVisible();
  await page.keyboard.press("Digit0");
  await expect(page.locator(".zoom")).toContainText("100%");
}

/** Where the canvas draws a layer on the screen. */
export async function shownBox(page: Page, name: string): Promise<Box> {
  const box = await page.locator(`.camera [data-name="${name}"]`).boundingBox();

  if (box === null) throw new Error("Missing layer " + name);

  return [box.x, box.y, box.width, box.height];
}

/** Check that a layer is drawn in this place, or that it did not move from there. */
export async function expectShown(page: Page, name: string, want: Box) {
  await expect
    .poll(async () => {
      const box = await shownBox(page, name);

      return box.every((value, side) => Math.abs(value - (want[side] ?? Number.NaN)) <= 1)
        ? "in place"
        : `${name}: want ${describeBox(want)}, got ${describeBox(box)}`;
    })
    .toBe("in place");
}

type Boxes = ReadonlyMap<string, Box>;

/** Half a pixel, the most that a drawing may differ from the browser's own layout. */
const tolerance = 0.5;

/** One fragment of HTML. Every `layer-name` in it must be unique on its sheet. */
export type PlacementCase = {
  readonly name: string;
  readonly html: string;
};

/** Put the cases on one sheet, each in a free frame of its own, so that one import draws them all. */
function sheetOf(cases: readonly PlacementCase[]): string {
  // A sheet about as wide as it is high fits on the screen at the largest scale.
  const columns = Math.max(2, Math.ceil(Math.sqrt(cases.length * 0.8)));

  const cells = cases.map(({ name, html }, index) => {
    const left = (index % columns) * 640 + 60;
    const top = Math.floor(index / columns) * 460 + 60;

    return `<div layer-name="case ${name}" style="position:absolute;left:${String(left)}px;top:${String(top)}px;width:520px;height:380px;overflow:visible">${html}</div>`;
  });

  const width = columns * 640 + 20;
  const height = Math.ceil(cases.length / columns) * 460 + 120;

  return `<div layer-name="Sheet" style="position:relative;width:${String(width)}px;height:${String(height)}px;overflow:visible;background:#ffffff;font:16px/20px Arial,sans-serif">${cells.join("")}</div>`;
}

/** Which elements to read, and the attribute with their names. */
type Drawing = { readonly scope: string; readonly attribute: string };

const raw: Drawing = { scope: "body", attribute: "layer-name" };

const canvas: Drawing = { scope: ".camera", attribute: "data-name" };

/** Read every named box in the page, without the zoom of the canvas. */
function readBoxes(page: Page, drawing: Drawing): Promise<Boxes> {
  return page
    .evaluate(({ scope, attribute }) => {
      const all = [...document.querySelectorAll<HTMLElement>(`${scope} [${attribute}]`)];
      const sheet = all.find((element) => element.getAttribute(attribute) === "Sheet");

      if (sheet === undefined) throw new Error("Missing sheet");
      const from = sheet.getBoundingClientRect();
      const scale = from.width / sheet.offsetWidth;

      return all.map((element) => {
        const box = element.getBoundingClientRect();

        return [
          element.getAttribute(attribute) ?? "",
          [
            (box.left - from.left) / scale,
            (box.top - from.top) / scale,
            box.width / scale,
            box.height / scale,
          ],
        ] as const;
      });
    }, drawing)
    .then((entries) => new Map(entries));
}

type Point = readonly [x: number, y: number];

/** The named layers at each point of the sheet, from front to back. */
function readStacks(
  page: Page,
  drawing: Drawing,
  points: readonly Point[],
): Promise<readonly string[]> {
  return page.evaluate(
    ({ scope, attribute, places }) => {
      const sheet = document.querySelector<HTMLElement>(`${scope} [${attribute}="Sheet"]`);

      if (sheet === null) throw new Error("Missing sheet");
      const from = sheet.getBoundingClientRect();
      const scale = from.width / sheet.offsetWidth;

      return places.map(([x, y]) =>
        document
          .elementsFromPoint(from.left + x * scale, from.top + y * scale)
          .flatMap((element) => element.getAttribute(attribute) ?? [])
          .join(" > "),
      );
    },
    { ...drawing, places: points },
  );
}

/** How far a point stays from every edge, because the sheet is smaller on the screen. */
const clearance = 7;

/** The middle of every two layers that overlap, except a layer and its own children. */
function overlaps(boxes: Boxes): readonly Point[] {
  const byCase = Map.groupBy(boxes, ([name]) => name.split(".")[0]);

  return [...byCase.values()].flatMap((layers) =>
    layers.flatMap(([name, [left, top, width, height]], index) =>
      layers.slice(index + 1).flatMap(([other, [x, y, w, h]]): readonly Point[] => {
        const from = [Math.max(left, x), Math.max(top, y)] as const;
        const to = [Math.min(left + width, x + w), Math.min(top + height, y + h)] as const;

        return other.startsWith(name + ".") ||
          Math.min(to[0] - from[0], to[1] - from[1]) < 2 * clearance
          ? []
          : [[(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]];
      }),
    ),
  );
}

/** Keep the points on the screen where the browser paints the same layers all around. */
async function clearPoints(reference: Page, points: readonly Point[]): Promise<readonly Point[]> {
  const around = [
    [0, 0],
    [-clearance, -clearance],
    [clearance, -clearance],
    [-clearance, clearance],
    [clearance, clearance],
  ] as const;

  const stacks = await readStacks(
    reference,
    raw,
    points.flatMap(([x, y]) => around.map(([dx, dy]) => [x + dx, y + dy] as const)),
  );

  return points.filter((_, index) => {
    const from = index * around.length;
    const middle = stacks[from];

    return middle !== "" && new Set(stacks.slice(from, from + around.length)).size === 1;
  });
}

/** Say where the canvas paints overlapping layers in another order than the browser does. */
async function paintDifferences(
  page: Page,
  reference: Page,
  boxes: Boxes,
): Promise<readonly string[]> {
  // Only what is on the screen can be read, and only to a whole pixel. So both pages show the whole
  // sheet, on a screen that is large enough for it.
  const screen = { width: 4320, height: 2700 };
  await Promise.all([page.setViewportSize(screen), reference.setViewportSize(screen)]);
  await reference.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>('[layer-name="Sheet"]');

    if (sheet === null) throw new Error("Missing sheet");
    const scale = Math.min(innerWidth / sheet.offsetWidth, innerHeight / sheet.offsetHeight);
    document.body.style.transformOrigin = "0 0";
    document.body.style.transform = `scale(${String(scale)})`;
  });
  await page.keyboard.press("Shift+1");
  await expect(page.locator('.camera [data-name="Sheet"]')).toBeInViewport({ ratio: 0.99 });

  const points = await clearPoints(reference, overlaps(boxes));
  const want = await readStacks(reference, raw, points);
  const got = await readStacks(page, canvas, points);

  return want.flatMap((stack, index) =>
    stack === got[index] ? [] : [`paint: want ${stack}, got ${String(got[index])}`],
  );
}

/**
 * Every layer on the canvas is a stacking context of its own, so that a `z-index` counts among
 * siblings only, and a text breaks words that do not fit. The browser gets the same rules here. The
 * rest is its own work.
 */
const browserRules =
  "*{box-sizing:border-box}html{font-size:16px}body{margin:0}" +
  "[layer-name]{position:relative;isolation:isolate;overflow-wrap:break-word}";

/** Lay out HTML with nothing but the browser. */
async function measureRaw(page: Page, body: string): Promise<Boxes> {
  await page.setContent(`<!doctype html><style>${browserRules}</style>${body}`);

  return readBoxes(page, raw);
}

/** Open HTML as a file and measure what the canvas draws. */
async function measureCanvas(page: Page, body: string): Promise<Boxes> {
  await openHtml(page, body, "Sheet");

  return readBoxes(page, canvas);
}

function describeBox(box: Box | undefined): string {
  return box === undefined ? "nothing" : box.map((value) => value.toFixed(1)).join(", ");
}

function differences(want: Boxes, got: Boxes): readonly string[] {
  return [...want].flatMap(([name, box]) => {
    const drawn = got.get(name);

    return drawn !== undefined &&
      box.every((value, side) => Math.abs(value - (drawn[side] ?? Number.NaN)) <= tolerance)
      ? []
      : [`${name}: want ${describeBox(box)}, got ${describeBox(drawn)}`];
  });
}

/** Chromium may close an empty box completely. The editor keeps every layer at least 1 px large. */
async function withoutClosedBoxes(
  reference: Page,
  cases: readonly PlacementCase[],
): Promise<readonly PlacementCase[]> {
  await measureRaw(reference, sheetOf(cases));

  const closed = await reference.evaluate(() =>
    [...document.querySelectorAll("[layer-name]")].flatMap((element) => {
      const { width, height } = getComputedStyle(element);

      return Math.min(Number.parseFloat(width), Number.parseFloat(height)) < 1
        ? [element.getAttribute("layer-name")]
        : [];
    }),
  );

  return cases.filter(
    ({ html }) => !closed.some((name) => html.includes(`layer-name="${String(name)}"`)),
  );
}

/** Say where the canvas draws a layer of these cases elsewhere, or in another order. */
export async function placementDifferences(
  page: Page,
  reference: Page,
  cases: readonly PlacementCase[],
): Promise<readonly string[]> {
  const drawn = await withoutClosedBoxes(reference, cases);
  expect(drawn.length, "cases without an empty box").toBeGreaterThan(cases.length / 2);
  const sheet = sheetOf(drawn);
  const want = await measureRaw(reference, sheet);
  const got = await measureCanvas(page, sheet);

  const moved = differences(want, got);

  return moved.length > 0 ? moved : paintDifferences(page, reference, want);
}
