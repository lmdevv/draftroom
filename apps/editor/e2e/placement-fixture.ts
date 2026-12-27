import { expect, type Page } from "@playwright/test";

/** Left, top, width and height of a layer, relative to the sheet it is on. */
type Box = readonly [left: number, top: number, width: number, height: number];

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
  const cells = cases.map(({ name, html }, index) => {
    const left = (index % 2) * 640 + 60;
    const top = Math.floor(index / 2) * 460 + 60;

    return `<div layer-name="case ${name}" style="position:absolute;left:${String(left)}px;top:${String(top)}px;width:520px;height:380px;overflow:visible">${html}</div>`;
  });

  const height = Math.ceil(cases.length / 2) * 460 + 120;

  return `<div layer-name="Sheet" style="position:relative;width:1300px;height:${String(height)}px;overflow:visible;background:#ffffff">${cells.join("")}</div>`;
}

/** Read every named box in the page, without the zoom of the canvas. */
function readBoxes(page: Page, scope: string, attribute: string): Promise<Boxes> {
  return page
    .evaluate(
      ({ within, name }) => {
        const all = [...document.querySelectorAll(`${within} [${name}]`)];
        const sheet = all.find((element) => element.getAttribute(name) === "Sheet");

        if (sheet === undefined) throw new Error("Missing sheet");
        const from = sheet.getBoundingClientRect();
        const camera = document.querySelector(".camera");

        const zoom =
          camera === null ? 1 : new DOMMatrixReadOnly(getComputedStyle(camera).transform).a;

        return all.map((element) => {
          const box = element.getBoundingClientRect();

          return [
            element.getAttribute(name) ?? "",
            [
              (box.left - from.left) / zoom,
              (box.top - from.top) / zoom,
              box.width / zoom,
              box.height / zoom,
            ],
          ] as const;
        });
      },
      { within: scope, name: attribute },
    )
    .then((entries) => new Map(entries));
}

/** Lay out HTML with nothing but the browser. */
async function measureRaw(page: Page, body: string): Promise<Boxes> {
  await page.setContent(
    `<!doctype html><style>*{box-sizing:border-box}html{font-size:16px}body{margin:0;font-size:16px}</style>${body}`,
  );

  return readBoxes(page, "body", "layer-name");
}

/** Open HTML as a file and measure what the canvas draws. */
async function measureCanvas(page: Page, body: string): Promise<Boxes> {
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "sheet.html",
    mimeType: "text/html",
    buffer: Buffer.from(body),
  });
  await expect(page.locator('.camera [data-name="Sheet"]')).toBeVisible();

  return readBoxes(page, ".camera", "data-name");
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

/** Say where the canvas draws a layer of these cases elsewhere than the browser does. */
export async function placementDifferences(
  page: Page,
  reference: Page,
  cases: readonly PlacementCase[],
): Promise<readonly string[]> {
  const sheet = sheetOf(cases);
  const want = await measureRaw(reference, sheet);
  const got = await measureCanvas(page, sheet);

  return differences(want, got);
}
